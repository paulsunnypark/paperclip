import type {
  AdapterEnvironmentCheck,
  AdapterEnvironmentTestContext,
  AdapterEnvironmentTestResult,
} from "@paperclipai/adapter-utils";
import { asNumber, asString } from "@paperclipai/adapter-utils/server-utils";
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  HIGH_PERFORMANCE_OLLAMA_MODEL,
} from "../index.js";
import { hasModel, listOllamaModels } from "./models.js";

function finalStatus(checks: AdapterEnvironmentCheck[]): "pass" | "warn" | "fail" {
  if (checks.some((check) => check.level === "error")) return "fail";
  if (checks.some((check) => check.level === "warn")) return "warn";
  return "pass";
}

export async function testEnvironment(
  ctx: AdapterEnvironmentTestContext,
): Promise<AdapterEnvironmentTestResult> {
  const checks: AdapterEnvironmentCheck[] = [];
  const baseUrl = asString(ctx.config.baseUrl, DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, "");
  const model = asString(ctx.config.model, DEFAULT_OLLAMA_MODEL).trim();
  const timeoutSec = Math.max(1, asNumber(ctx.config.timeoutSec, 300));

  if (!model) {
    checks.push({
      code: "ollama_model_required",
      level: "error",
      message: "Ollama model is required.",
      hint: "Use an installed Ollama tag such as gemma4-agent:e4b.",
    });
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.min(timeoutSec, 10) * 1000);
    const models = await listOllamaModels({ baseUrl, signal: controller.signal });
    clearTimeout(timeout);
    checks.push({
      code: "ollama_reachable",
      level: "info",
      message: `Ollama is reachable at ${baseUrl}.`,
      detail: `${models.length} model(s) reported by /api/tags.`,
    });

    if (model && hasModel(models, model)) {
      checks.push({
        code: "ollama_model_available",
        level: "info",
        message: `Configured Ollama model is installed: ${model}`,
      });
    } else if (model) {
      checks.push({
        code: "ollama_model_missing",
        level: "error",
        message: `Configured Ollama model is not installed: ${model}`,
        detail: models.map((entry) => entry.id).join(", "),
        hint: model === HIGH_PERFORMANCE_OLLAMA_MODEL
          ? `Install or create the Kimi K2.6 Ollama tag as "${HIGH_PERFORMANCE_OLLAMA_MODEL}", or change the adapter model to the actual local tag.`
          : `Run "ollama pull ${model}" or choose a model from "ollama list".`,
      });
    }
  } catch (err) {
    checks.push({
      code: "ollama_unreachable",
      level: "error",
      message: `Ollama is not reachable at ${baseUrl}.`,
      detail: err instanceof Error ? err.message : String(err),
      hint: "Start Ollama with `ollama serve` or set adapterConfig.baseUrl to the reachable Ollama endpoint.",
    });
  }

  return {
    adapterType: ctx.adapterType,
    status: finalStatus(checks),
    checks,
    testedAt: new Date().toISOString(),
  };
}
