import { afterEach, describe, expect, it, vi } from "vitest";
import { BONSAI_BASE_URL, BONSAI_MODEL, DEEPSEEK_V4_PRO_MODEL } from "../index.js";
import { testEnvironment } from "./test.js";

function jsonResponse(payload: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function context(config: Record<string, unknown>) {
  return { adapterType: "ollama_local", config } as never;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("ollama_local environment test", () => {
  it("warns about a missing cloud key but passes the local Bonsai fallback", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({
      data: [{ id: BONSAI_MODEL }],
    })));

    const result = await testEnvironment(context({
      apiFormat: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
      model: DEEPSEEK_V4_PRO_MODEL,
      fallbackBaseUrl: BONSAI_BASE_URL,
      fallbackModel: BONSAI_MODEL,
    }));

    expect(result.status).toBe("warn");
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "primary_unavailable", level: "warn" }),
      expect.objectContaining({ code: "fallback_ready", level: "info" }),
    ]));
  });

  it("reports a fully ready cloud-first route when the key and Bonsai are available", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({
      data: [{ id: BONSAI_MODEL }],
    })));

    const result = await testEnvironment(context({
      apiFormat: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
      model: DEEPSEEK_V4_PRO_MODEL,
      fallbackBaseUrl: BONSAI_BASE_URL,
      fallbackModel: BONSAI_MODEL,
    }));

    expect(result.status).toBe("pass");
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "primary_ready" }),
      expect.objectContaining({ code: "fallback_ready" }),
    ]));
  });

  it("keeps local-first operation available while warning that cloud recovery needs a key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({
      models: [{ model: BONSAI_MODEL }],
    })));

    const result = await testEnvironment(context({
      apiFormat: "openai",
      baseUrl: BONSAI_BASE_URL,
      model: BONSAI_MODEL,
      fallbackBaseUrl: "https://openrouter.ai/api/v1",
      fallbackModel: DEEPSEEK_V4_PRO_MODEL,
    }));

    expect(result.status).toBe("warn");
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "primary_ready" }),
      expect.objectContaining({ code: "fallback_unavailable", level: "warn" }),
    ]));
  });
});
