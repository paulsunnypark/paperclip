import { afterEach, describe, expect, it, vi } from "vitest";
import { BONSAI_BASE_URL, BONSAI_MODEL, DEEPSEEK_V4_PRO_MODEL, getConfigSchema, modelProfiles } from "../index.js";
import { execute } from "./execute.js";

function jsonResponse(payload: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function buildContext(config: Record<string, unknown> = {}) {
  const logs: Array<{ stream: string; text: string }> = [];
  const meta: unknown[] = [];
  return {
    ctx: {
      runId: "run-1",
      agent: {
        id: "agent-1",
        companyId: "company-1",
        name: "HAHA",
      },
      runtime: {},
      config: {
        apiFormat: "ollama",
        baseUrl: "http://127.0.0.1:11434",
        model: "qwen3:14b-q4_K_M",
        fallbackModel: "",
        ...config,
      },
      context: { issue: { title: "HAHA 소개자료 요약" } },
      onLog: async (stream: "stdout" | "stderr", text: string) => {
        logs.push({ stream, text });
      },
      onMeta: async (payload: unknown) => {
        meta.push(payload);
      },
    } as never,
    logs,
    meta,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("ollama_local execute", () => {
  it("sends an explicit output budget for HAHA chatbot answers", async () => {
    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return jsonResponse({ model: "qwen3:14b-q4_K_M", message: { content: "완료된 답변입니다." }, done_reason: "stop" });
    }));

    const { ctx } = buildContext();
    const result = await execute(ctx);

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe("완료된 답변입니다.");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.model).toBe("qwen3:14b-q4_K_M");
    expect(calls[0]?.options).toMatchObject({
      num_ctx: 8192,
      num_predict: 1024,
    });
  });

  it("continues bounded generation when Ollama stops because of length", async () => {
    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      if (calls.length === 1) {
        return jsonResponse({
          model: "qwen3:14b-q4_K_M",
          message: { content: "첫 부분" },
          done_reason: "length",
          eval_count: 1024,
        });
      }
      if (calls.length === 2) {
        return jsonResponse({
          model: "qwen3:14b-q4_K_M",
          message: { content: "두 번째" },
          done_reason: "length",
          eval_count: 1024,
        });
      }
      return jsonResponse({
        model: "qwen3:14b-q4_K_M",
        message: { content: "마지막입니다." },
        done_reason: "stop",
        eval_count: 12,
      });
    }));

    const { ctx } = buildContext({ continuationAttempts: 2 });
    const result = await execute(ctx);

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe("첫 부분 두 번째 마지막입니다.");
    expect(result.usage?.outputTokens).toBe(2060);
    expect(calls).toHaveLength(3);
    expect((calls[1]?.messages as Array<Record<string, unknown>>).at(-1)?.content).toContain("Continue");
    expect(result.resultJson).toMatchObject({ continuationAttempts: 2 });
  });

  it("falls back to OpenRouter when Ollama is unreachable", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    const urls: string[] = [];
    const headers: Array<Record<string, string>> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      urls.push(String(url));
      headers.push(Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>)));
      if (String(url).includes("11434")) {
        throw new Error("fetch failed: connection refused");
      }
      return jsonResponse({
        model: "deepseek/deepseek-v4-pro",
        choices: [{ message: { content: "폴백 응답입니다." } }],
        usage: { prompt_tokens: 42, completion_tokens: 7 },
      });
    }));

    const { ctx } = buildContext({
      fallbackModel: "deepseek/deepseek-v4-pro",
    });
    const result = await execute(ctx);

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe("폴백 응답입니다.");
    expect(result.provider).toBe("openrouter");
    expect(result.model).toBe("deepseek/deepseek-v4-pro");
    expect(result.usage).toEqual({ inputTokens: 42, outputTokens: 7 });
    expect(result.resultJson).toMatchObject({ fallback: true, fallbackReason: "ollama_unreachable" });
    expect(urls.some((url) => url.includes("openrouter.ai/api/v1/chat/completions"))).toBe(true);
    expect(headers.at(-1)?.authorization).toBe("Bearer test-key");
  });

  it("falls back when Ollama reports a missing model", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("11434")) {
        return jsonResponse({ error: 'model "qwen3:14b-q4_K_M" not found' }, 404);
      }
      return jsonResponse({
        choices: [{ message: { content: "대체 모델 응답" } }],
        usage: { prompt_tokens: 5, completion_tokens: 3 },
      });
    }));

    const { ctx } = buildContext({ fallbackModel: "deepseek/deepseek-v4-pro" });
    const result = await execute(ctx);

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe("대체 모델 응답");
    expect(result.resultJson).toMatchObject({ fallback: true, fallbackReason: "ollama_http_404" });
  });

  it("keeps the original error when no fallback is configured", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("fetch failed: connection refused");
    }));

    const { ctx } = buildContext();
    const result = await execute(ctx);

    expect(result.exitCode).toBe(1);
    expect(result.errorMessage).toContain("connection refused");
    expect(result.provider).toBe("ollama");
  });

  it("reads the fallback key from OPENROUTER_API_KEY when config has none", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "env-key");
    const headers: Array<Record<string, string>> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).includes("11434")) {
        throw new Error("fetch failed: connection refused");
      }
      headers.push(Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>)));
      return jsonResponse({
        choices: [{ message: { content: "환경변수 키 사용" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      });
    }));

    const { ctx } = buildContext({ fallbackModel: "deepseek/deepseek-v4-pro" });
    const result = await execute(ctx);

    expect(result.exitCode).toBe(0);
    expect(headers.at(-1)?.authorization).toBe("Bearer env-key");
  });

  it("talks to an OpenAI-compatible local server when apiFormat is openai", async () => {
    const urls: string[] = [];
    const headerSets: Array<Record<string, string>> = [];
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      urls.push(String(url));
      headerSets.push(Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>)));
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return jsonResponse({
        model: "Ternary-Bonsai-27B-Q2_0.gguf",
        choices: [{ message: { content: "본사이 응답입니다." }, finish_reason: "stop" }],
        usage: { prompt_tokens: 21, completion_tokens: 9 },
      });
    }));

    const { ctx } = buildContext({
      apiFormat: "openai",
      baseUrl: "http://127.0.0.1:18767/v1",
      model: "Ternary-Bonsai-27B-Q2_0.gguf",
    });
    const result = await execute(ctx);

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe("본사이 응답입니다.");
    expect(result.provider).toBe("openai_compat_local");
    expect(result.model).toBe("Ternary-Bonsai-27B-Q2_0.gguf");
    expect(result.usage).toEqual({ inputTokens: 21, outputTokens: 9 });
    expect(urls[0]).toBe("http://127.0.0.1:18767/v1/chat/completions");
    expect(headerSets[0]?.authorization).toBeUndefined();
    expect(bodies[0]?.model).toBe("Ternary-Bonsai-27B-Q2_0.gguf");
  });

  it("continues openai-format generation when it stops because of length", async () => {
    let call = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      call += 1;
      if (call === 1) {
        return jsonResponse({
          choices: [{ message: { content: "앞부분" }, finish_reason: "length" }],
          usage: { prompt_tokens: 10, completion_tokens: 1024 },
        });
      }
      return jsonResponse({
        choices: [{ message: { content: "마무리입니다." }, finish_reason: "stop" }],
        usage: { prompt_tokens: 12, completion_tokens: 8 },
      });
    }));

    const { ctx } = buildContext({
      apiFormat: "openai",
      baseUrl: "http://127.0.0.1:18767/v1",
      model: "Ternary-Bonsai-27B-Q2_0.gguf",
      continuationAttempts: 2,
    });
    const result = await execute(ctx);

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe("앞부분 마무리입니다.");
    expect(result.usage?.outputTokens).toBe(1032);
    expect(result.resultJson).toMatchObject({ openaiCompat: true, continuationAttempts: 1 });
  });

  it("falls back to OpenRouter when the openai-format local server fails", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("18767")) {
        throw new Error("fetch failed: connection refused");
      }
      return jsonResponse({
        model: "deepseek/deepseek-v4-pro",
        choices: [{ message: { content: "폴백 딥시크 응답" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 30, completion_tokens: 5 },
      });
    }));

    const { ctx } = buildContext({
      apiFormat: "openai",
      baseUrl: "http://127.0.0.1:18767/v1",
      model: "Ternary-Bonsai-27B-Q2_0.gguf",
      fallbackModel: "deepseek/deepseek-v4-pro",
    });
    const result = await execute(ctx);

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe("폴백 딥시크 응답");
    expect(result.provider).toBe("openrouter");
    expect(result.resultJson).toMatchObject({ fallback: true, fallbackReason: "local_openai_error" });
  });

  it("runs cloud-first against OpenRouter with the configured key", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
    const headerSets: Array<Record<string, string>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      headerSets.push(Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>)));
      return jsonResponse({
        model: "deepseek/deepseek-v4-pro",
        choices: [{ message: { content: "클라우드 응답" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 50, completion_tokens: 10 },
      });
    }));

    const { ctx } = buildContext({
      apiFormat: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "deepseek/deepseek-v4-pro",
    });
    const result = await execute(ctx);

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe("클라우드 응답");
    expect(result.provider).toBe("openrouter");
    expect(result.billingType).toBe("api");
    expect(result.costUsd).toBeUndefined();
    expect(headerSets[0]?.authorization).toBe("Bearer sk-or-test");
  });

  it("falls back from a failing cloud primary to a keyless local llama-server", async () => {
    const headerSets: Array<Record<string, string>> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).includes("openrouter.ai")) {
        return jsonResponse({ error: { message: "No auth credentials found" } }, 401);
      }
      headerSets.push(Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>)));
      return jsonResponse({
        model: "Ternary-Bonsai-27B-Q2_0.gguf",
        choices: [{ message: { content: "로컬 본사이 폴백 응답" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 20, completion_tokens: 6 },
      });
    }));

    const { ctx } = buildContext({
      apiFormat: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "deepseek/deepseek-v4-pro",
      fallbackModel: "Ternary-Bonsai-27B-Q2_0.gguf",
      fallbackBaseUrl: "http://127.0.0.1:18767/v1",
    });
    const result = await execute(ctx);

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe("로컬 본사이 폴백 응답");
    expect(result.provider).toBe("openai_compat_local");
    expect(result.billingType).toBe("fixed");
    expect(result.costUsd).toBe(0);
    expect(result.resultJson).toMatchObject({ fallback: true, fallbackReason: "remote_openai_error" });
    expect(headerSets[0]?.authorization).toBeUndefined();
  });

  it("returns the primary error when the fallback also fails", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "bad-key");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("11434")) {
        throw new Error("fetch failed: connection refused");
      }
      return jsonResponse({ error: { message: "Invalid API key" } }, 401);
    }));

    const { ctx } = buildContext({ fallbackModel: "deepseek/deepseek-v4-pro" });
    const result = await execute(ctx);

    expect(result.exitCode).toBe(1);
    expect(result.errorMessage).toContain("connection refused");
    expect(result.provider).toBe("ollama");
  });

  it("falls back to local Bonsai immediately when the cloud key is missing", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(String(url));
      return jsonResponse({
        model: BONSAI_MODEL,
        choices: [{ message: { content: "키 없이도 로컬 복구" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 7, completion_tokens: 5 },
      });
    }));

    const { ctx } = buildContext({
      apiFormat: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
      model: DEEPSEEK_V4_PRO_MODEL,
      fallbackBaseUrl: BONSAI_BASE_URL,
      fallbackModel: BONSAI_MODEL,
    });
    const result = await execute(ctx);

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe("키 없이도 로컬 복구");
    expect(urls).toEqual([`${BONSAI_BASE_URL}/chat/completions`]);
    expect(result.resultJson).toMatchObject({ fallback: true, fallbackReason: "remote_openai_error" });
  });

  it("uses a fresh request to reach Bonsai after the cloud primary times out", async () => {
    vi.useFakeTimers();
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      signals.push(init.signal as AbortSignal);
      if (String(url).includes("openrouter.ai")) {
        return await new Promise<Response>((_resolve, reject) => {
          (init.signal as AbortSignal).addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        });
      }
      return jsonResponse({
        model: BONSAI_MODEL,
        choices: [{ message: { content: "시간 초과 후 로컬 복구" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 4, completion_tokens: 6 },
      });
    }));

    const { ctx } = buildContext({
      apiFormat: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
      model: DEEPSEEK_V4_PRO_MODEL,
      fallbackBaseUrl: BONSAI_BASE_URL,
      fallbackModel: BONSAI_MODEL,
      timeoutSec: 1,
    });
    const pending = execute(ctx);
    await vi.advanceTimersByTimeAsync(1_000);
    const result = await pending;

    expect(result.exitCode).toBe(0);
    expect(result.summary).toBe("시간 초과 후 로컬 복구");
    expect(result.resultJson).toMatchObject({ fallback: true, fallbackReason: "openai_timeout" });
    expect(signals).toHaveLength(2);
    expect(signals[0]).not.toBe(signals[1]);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
  });

  it("does not expose plaintext API key fields in the adapter schema", () => {
    const keys = getConfigSchema().fields.map((field) => field.key);
    expect(keys).not.toContain("apiKey");
    expect(keys).not.toContain("fallbackApiKey");
  });

  it("switches the entire cheap route to Bonsai with DeepSeek fallback", () => {
    expect(modelProfiles[0]?.adapterConfig).toMatchObject({
      apiFormat: "openai",
      baseUrl: BONSAI_BASE_URL,
      model: BONSAI_MODEL,
      fallbackBaseUrl: "https://openrouter.ai/api/v1",
      fallbackModel: DEEPSEEK_V4_PRO_MODEL,
    });
  });
});
