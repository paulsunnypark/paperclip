import type {
  AdapterEnvironmentCheck,
  AdapterEnvironmentTestContext,
  AdapterEnvironmentTestResult,
} from "@paperclipai/adapter-utils";
import { asNumber, asString } from "@paperclipai/adapter-utils/server-utils";
import {
  BONSAI_BASE_URL,
  BONSAI_MODEL,
  DEFAULT_ADAPTER_API_FORMAT,
  DEFAULT_ADAPTER_BASE_URL,
  DEFAULT_ADAPTER_MODEL,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  HIGH_PERFORMANCE_OLLAMA_MODEL,
} from "../index.js";
import { DEFAULT_OPENROUTER_BASE_URL, isLocalEndpoint } from "./fallback.js";
import { hasModel, listOllamaModels } from "./models.js";

type ProbeResult = {
  reachable: boolean;
  modelAvailable: boolean;
  models: string[];
  error?: string;
};

function finalStatus(checks: AdapterEnvironmentCheck[]): "pass" | "warn" | "fail" {
  if (checks.some((check) => check.level === "error")) return "fail";
  if (checks.some((check) => check.level === "warn")) return "warn";
  return "pass";
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

function openAiModelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  const entries = Array.isArray(record.data)
    ? record.data
    : (Array.isArray(record.models) ? record.models : []);
  const ids: string[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const id = asString(item.id ?? item.model ?? item.name, "").trim();
    if (id) ids.push(id);
  }
  return ids;
}

async function probeOpenAiEndpoint(input: {
  baseUrl: string;
  model: string;
  timeoutSec: number;
}): Promise<ProbeResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.min(input.timeoutSec, 10) * 1000);
  try {
    const response = await fetch(`${input.baseUrl}/models`, { signal: controller.signal });
    if (!response.ok) {
      return {
        reachable: false,
        modelAvailable: false,
        models: [],
        error: `GET /models failed (${response.status})`,
      };
    }
    const models = openAiModelIds(await response.json());
    return {
      reachable: true,
      modelAvailable: models.includes(input.model),
      models,
    };
  } catch (err) {
    return {
      reachable: false,
      modelAvailable: false,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function testEnvironment(
  ctx: AdapterEnvironmentTestContext,
): Promise<AdapterEnvironmentTestResult> {
  const checks: AdapterEnvironmentCheck[] = [];
  const apiFormat = asString(ctx.config.apiFormat, DEFAULT_ADAPTER_API_FORMAT).trim();
  const baseUrl = normalizeBaseUrl(asString(
    ctx.config.baseUrl,
    apiFormat === "ollama" ? DEFAULT_OLLAMA_BASE_URL : DEFAULT_ADAPTER_BASE_URL,
  ));
  const model = asString(
    ctx.config.model,
    apiFormat === "ollama" ? DEFAULT_OLLAMA_MODEL : DEFAULT_ADAPTER_MODEL,
  ).trim();
  const timeoutSec = Math.max(1, asNumber(ctx.config.timeoutSec, 300));
  const fallbackModel = asString(ctx.config.fallbackModel, BONSAI_MODEL).trim();
  const fallbackBaseUrl = normalizeBaseUrl(asString(
    ctx.config.fallbackBaseUrl,
    fallbackModel.includes("/") ? DEFAULT_OPENROUTER_BASE_URL : BONSAI_BASE_URL,
  ));
  const openRouterKeyAvailable = Boolean((process.env.OPENROUTER_API_KEY ?? "").trim());

  let primaryUsable = false;
  let primaryFailure = "";
  let primaryModels: string[] = [];

  if (!model) {
    primaryFailure = "Primary model is required.";
  } else if (apiFormat === "ollama") {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), Math.min(timeoutSec, 10) * 1000);
      const models = await listOllamaModels({ baseUrl, signal: controller.signal });
      clearTimeout(timeout);
      primaryModels = models.map((entry) => entry.id);
      primaryUsable = hasModel(models, model);
      if (!primaryUsable) primaryFailure = `Configured Ollama model is not installed: ${model}`;
    } catch (err) {
      primaryFailure = err instanceof Error ? err.message : String(err);
    }
  } else if (isLocalEndpoint(baseUrl)) {
    const probe = await probeOpenAiEndpoint({ baseUrl, model, timeoutSec });
    primaryUsable = probe.reachable && probe.modelAvailable;
    primaryModels = probe.models;
    primaryFailure = probe.error ?? (probe.reachable ? `Configured local model is not available: ${model}` : "Local endpoint is unavailable.");
  } else {
    primaryUsable = openRouterKeyAvailable;
    if (!primaryUsable) primaryFailure = "OPENROUTER_API_KEY is not configured.";
  }

  let fallbackUsable = false;
  let fallbackFailure = "";
  let fallbackModels: string[] = [];
  if (fallbackModel) {
    if (isLocalEndpoint(fallbackBaseUrl)) {
      const probe = await probeOpenAiEndpoint({ baseUrl: fallbackBaseUrl, model: fallbackModel, timeoutSec });
      fallbackUsable = probe.reachable && probe.modelAvailable;
      fallbackModels = probe.models;
      fallbackFailure = probe.error ?? (probe.reachable ? `Configured fallback model is not available: ${fallbackModel}` : "Local fallback is unavailable.");
    } else {
      fallbackUsable = openRouterKeyAvailable;
      if (!fallbackUsable) fallbackFailure = "OPENROUTER_API_KEY is not configured for the remote fallback.";
    }
  }

  if (primaryUsable) {
    checks.push({
      code: "primary_ready",
      level: "info",
      message: `Primary route is ready: ${model}`,
      detail: `${apiFormat} at ${baseUrl}`,
    });
  } else {
    checks.push({
      code: "primary_unavailable",
      level: fallbackUsable ? "warn" : "error",
      message: `Primary route is unavailable: ${model || "<empty>"}`,
      detail: primaryFailure,
      hint: apiFormat === "ollama" && model === HIGH_PERFORMANCE_OLLAMA_MODEL
        ? `Install or create the Ollama tag "${HIGH_PERFORMANCE_OLLAMA_MODEL}".`
        : (isLocalEndpoint(baseUrl)
            ? `Start the local model server and verify ${baseUrl}/models.`
            : "Store OPENROUTER_API_KEY in the Paperclip service secret environment file."),
    });
  }

  if (fallbackModel && fallbackUsable) {
    checks.push({
      code: "fallback_ready",
      level: "info",
      message: `Fallback route is ready: ${fallbackModel}`,
      detail: `openai at ${fallbackBaseUrl}`,
    });
  } else if (fallbackModel) {
    checks.push({
      code: "fallback_unavailable",
      level: primaryUsable ? "warn" : "error",
      message: `Fallback route is unavailable: ${fallbackModel}`,
      detail: fallbackFailure,
      hint: isLocalEndpoint(fallbackBaseUrl)
        ? `Start the local model server and verify ${fallbackBaseUrl}/models.`
        : "Store OPENROUTER_API_KEY in the Paperclip service secret environment file.",
    });
  } else {
    checks.push({
      code: "fallback_disabled",
      level: "warn",
      message: "No fallback model is configured.",
    });
  }

  const visibleModels = [...new Set([...primaryModels, ...fallbackModels])];
  if (visibleModels.length > 0) {
    checks.push({
      code: "local_models_detected",
      level: "info",
      message: `${visibleModels.length} local model(s) detected.`,
      detail: visibleModels.join(", "),
    });
  }

  return {
    adapterType: ctx.adapterType,
    status: finalStatus(checks),
    checks,
    testedAt: new Date().toISOString(),
  };
}
