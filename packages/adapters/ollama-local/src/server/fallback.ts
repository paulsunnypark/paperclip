import type { UsageSummary } from "@paperclipai/adapter-utils";
import { asString } from "@paperclipai/adapter-utils/server-utils";

export const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const DEFAULT_BONSAI_BASE_URL = "http://127.0.0.1:18767/v1";
export const RECOMMENDED_FALLBACK_MODEL = "Ternary-Bonsai-27B-Q2_0.gguf";

export type FallbackConfig = {
  baseUrl: string;
  model: string;
  apiKey: string;
};

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type OpenAiChatResponse = {
  model?: string;
  choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string } | string;
};

export type OpenAiCompatCallResult =
  | { ok: true; content: string; usage: UsageSummary; model: string; finishReason: string }
  | { ok: false; error: string };

export type FallbackCallResult = OpenAiCompatCallResult;

/** True for loopback, private LAN, or Tailnet endpoints that carry no per-token cost. */
export function isLocalEndpoint(baseUrl: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(baseUrl.trim()).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (hostname === "localhost" || hostname === "0.0.0.0" || hostname === "::1") return true;
  if (hostname.startsWith("127.") || hostname.startsWith("10.") || hostname.startsWith("192.168.")) return true;
  const octets = hostname.split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part))) return false;
  if (octets[0] === 172 && octets[1]! >= 16 && octets[1]! <= 31) return true;
  return octets[0] === 100 && octets[1]! >= 64 && octets[1]! <= 127;
}

/**
 * Fallback is enabled when a fallback model is configured. The API key comes
 * from the server process env (`OPENROUTER_API_KEY`); it is never logged or
 * stored in adapter configuration. A key is only required for
 * remote endpoints — a local llama-server fallback needs none.
 */
export function readFallbackConfig(config: Record<string, unknown>): FallbackConfig | null {
  const model = asString(config.fallbackModel, "").trim();
  if (!model) return null;
  const apiKey = (process.env.OPENROUTER_API_KEY ?? "").trim();
  const inferredBaseUrl = model.includes("/") ? DEFAULT_OPENROUTER_BASE_URL : DEFAULT_BONSAI_BASE_URL;
  const baseUrl = asString(config.fallbackBaseUrl, inferredBaseUrl).trim().replace(/\/+$/, "");
  if (!apiKey && !isLocalEndpoint(baseUrl)) return null;
  return { baseUrl, model, apiKey };
}

function readResponseError(payload: OpenAiChatResponse): string | null {
  if (!payload.error) return null;
  if (typeof payload.error === "string") return payload.error;
  return payload.error.message ?? "Unknown fallback provider error";
}

/**
 * Calls any OpenAI-compatible chat-completions endpoint (`{baseUrl}/chat/completions`).
 * Used both for the OpenRouter fallback and as the primary path when the
 * adapter runs in `apiFormat: "openai"` mode against a local llama-server.
 */
export async function callOpenAiCompatChat(input: {
  baseUrl: string;
  model: string;
  apiKey?: string;
  messages: ChatMessage[];
  maxTokens: number;
  temperature: number | null;
  signal: AbortSignal;
}): Promise<OpenAiCompatCallResult> {
  let response: Response;
  try {
    response = await fetch(`${input.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(input.apiKey ? { authorization: `Bearer ${input.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: input.model,
        messages: input.messages,
        stream: false,
        ...(input.maxTokens > 0 ? { max_tokens: Math.floor(input.maxTokens) } : {}),
        ...(input.temperature !== null ? { temperature: input.temperature } : {}),
      }),
      signal: input.signal,
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const text = await response.text();
  if (!response.ok) {
    return { ok: false, error: `OpenAI-compatible request failed (${response.status}): ${text.slice(0, 500)}` };
  }
  let payload: OpenAiChatResponse;
  try {
    payload = JSON.parse(text) as OpenAiChatResponse;
  } catch {
    return { ok: false, error: `OpenAI-compatible endpoint returned non-JSON response: ${text.slice(0, 200)}` };
  }
  const responseError = readResponseError(payload);
  if (responseError) return { ok: false, error: responseError };
  const choice = payload.choices?.[0];
  const content = choice?.message?.content?.trim() ?? "";
  if (!content) return { ok: false, error: "OpenAI-compatible endpoint returned an empty response" };
  return {
    ok: true,
    content,
    usage: {
      inputTokens: payload.usage?.prompt_tokens ?? 0,
      outputTokens: payload.usage?.completion_tokens ?? 0,
    },
    model: payload.model ?? input.model,
    finishReason: choice?.finish_reason ?? "",
  };
}

export async function callFallbackChat(input: {
  fallback: FallbackConfig;
  messages: ChatMessage[];
  maxTokens: number;
  temperature: number | null;
  signal: AbortSignal;
}): Promise<FallbackCallResult> {
  return callOpenAiCompatChat({
    baseUrl: input.fallback.baseUrl,
    model: input.fallback.model,
    apiKey: input.fallback.apiKey,
    messages: input.messages,
    maxTokens: input.maxTokens,
    temperature: input.temperature,
    signal: input.signal,
  });
}
