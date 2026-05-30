import { randomUUID } from "node:crypto";
import type {
  AdapterExecutionContext,
  AdapterExecutionResult,
  UsageSummary,
} from "@paperclipai/adapter-utils";
import {
  asBoolean,
  asNumber,
  asString,
  buildPaperclipEnv,
  parseObject,
  renderTemplate,
} from "@paperclipai/adapter-utils/server-utils";
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
} from "../index.js";

type OllamaMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type OllamaChatResponse = {
  model?: string;
  message?: {
    role?: string;
    content?: string;
  };
  prompt_eval_count?: number;
  eval_count?: number;
  done?: boolean;
  error?: string;
};

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function readSessionMessages(raw: unknown): OllamaMessage[] {
  const record = parseObject(raw);
  const messages = Array.isArray(record.messages) ? record.messages : [];
  const parsed: OllamaMessage[] = [];
  for (const item of messages) {
    const message = parseObject(item);
    const role = asString(message.role, "");
    const content = asString(message.content, "");
    if ((role === "user" || role === "assistant") && content.trim()) {
      parsed.push({ role, content });
    }
  }
  return parsed;
}

function capMessages(messages: OllamaMessage[], maxMessages: number): OllamaMessage[] {
  const effectiveMax = Math.max(0, Math.floor(maxMessages));
  if (effectiveMax === 0) return [];
  return messages.slice(-effectiveMax);
}

function contextToPromptSection(context: Record<string, unknown>): string {
  try {
    return `Paperclip runtime context JSON:\n${JSON.stringify(context, null, 2)}`;
  } catch {
    return "";
  }
}

function buildPrompt(ctx: AdapterExecutionContext, includeContextJson: boolean): string {
  const template = asString(
    ctx.config.promptTemplate,
    "Continue your Paperclip work for agent {{agent.id}} ({{agent.name}}).",
  );
  const rendered = renderTemplate(template, {
    agentId: ctx.agent.id,
    companyId: ctx.agent.companyId,
    runId: ctx.runId,
    agent: ctx.agent,
    run: { id: ctx.runId },
    context: ctx.context,
  }).trim();
  if (!includeContextJson) return rendered;
  const contextSection = contextToPromptSection(ctx.context);
  return [rendered, contextSection].filter(Boolean).join("\n\n");
}

function buildOptions(config: Record<string, unknown>): Record<string, unknown> {
  const options: Record<string, unknown> = {};
  const temperature = asNumber(config.temperature, Number.NaN);
  const topP = asNumber(config.topP, Number.NaN);
  const numCtx = asNumber(config.numCtx, 0);
  if (Number.isFinite(temperature)) options.temperature = temperature;
  if (Number.isFinite(topP)) options.top_p = topP;
  if (numCtx > 0) options.num_ctx = Math.floor(numCtx);
  return options;
}

async function logJson(ctx: AdapterExecutionContext, event: Record<string, unknown>) {
  await ctx.onLog("stdout", `${JSON.stringify(event)}\n`);
}

function usageFromResponse(response: OllamaChatResponse): UsageSummary {
  return {
    inputTokens: typeof response.prompt_eval_count === "number" ? response.prompt_eval_count : 0,
    outputTokens: typeof response.eval_count === "number" ? response.eval_count : 0,
  };
}

export async function execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult> {
  const baseUrl = normalizeBaseUrl(asString(ctx.config.baseUrl, DEFAULT_OLLAMA_BASE_URL));
  const model = asString(ctx.config.model, DEFAULT_OLLAMA_MODEL).trim();
  const timeoutSec = Math.max(1, asNumber(ctx.config.timeoutSec, 300));
  const contextMessages = Math.max(0, Math.floor(asNumber(ctx.config.contextMessages, 8)));
  const includeContextJson = asBoolean(ctx.config.includeContextJson, true);
  const keepAlive = asString(ctx.config.keepAlive, "10m").trim();
  const systemPrompt = asString(
    ctx.config.systemPrompt,
    "You are a local Paperclip worker. Be concise and concrete.",
  ).trim();
  const prompt = buildPrompt(ctx, includeContextJson);
  const priorMessages = capMessages(readSessionMessages(ctx.runtime.sessionParams), contextMessages);
  const messages: OllamaMessage[] = [
    ...(systemPrompt ? [{ role: "system" as const, content: systemPrompt }] : []),
    ...priorMessages,
    { role: "user", content: prompt },
  ];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutSec * 1000);
  const sessionId = asString(ctx.runtime.sessionDisplayId, "") || `ollama-${randomUUID().slice(0, 8)}`;

  const env = {
    ...buildPaperclipEnv(ctx.agent),
    PAPERCLIP_RUN_ID: ctx.runId,
    ...(ctx.authToken ? { PAPERCLIP_API_KEY: ctx.authToken } : {}),
  };
  await ctx.onMeta?.({
    adapterType: "ollama_local",
    command: "ollama-chat",
    cwd: asString(ctx.config.cwd, process.cwd()),
    commandArgs: [model],
    commandNotes: [`POST ${baseUrl}/api/chat`, "Ollama local HTTP adapter; no tool execution is provided by this adapter."],
    env,
    prompt,
    context: {
      model,
      baseUrl,
      sessionId,
      retainedMessages: priorMessages.length,
    },
  });

  await logJson(ctx, { type: "init", model, baseUrl, sessionId });

  try {
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        options: buildOptions(ctx.config),
        ...(keepAlive ? { keep_alive: keepAlive } : {}),
      }),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      await logJson(ctx, { type: "error", status: response.status, message: text });
      return {
        exitCode: 1,
        signal: null,
        timedOut: false,
        errorMessage: `Ollama request failed (${response.status}): ${text.slice(0, 500)}`,
        provider: "ollama",
        biller: "local",
        billingType: "fixed",
        model,
        sessionDisplayId: sessionId,
      };
    }

    const payload = JSON.parse(text) as OllamaChatResponse;
    if (payload.error) {
      await logJson(ctx, { type: "error", message: payload.error });
      return {
        exitCode: 1,
        signal: null,
        timedOut: false,
        errorMessage: payload.error,
        provider: "ollama",
        biller: "local",
        billingType: "fixed",
        model,
        sessionDisplayId: sessionId,
      };
    }

    const content = payload.message?.content?.trim() ?? "";
    const usage = usageFromResponse(payload);
    const nextMessages = capMessages([
      ...priorMessages,
      { role: "user", content: prompt },
      { role: "assistant", content },
    ], contextMessages);
    await logJson(ctx, { type: "assistant", content });
    await logJson(ctx, { type: "result", model, usage, summary: content.slice(0, 1000) });

    return {
      exitCode: 0,
      signal: null,
      timedOut: false,
      usage,
      sessionParams: { messages: nextMessages },
      sessionDisplayId: sessionId,
      provider: "ollama",
      biller: "local",
      billingType: "fixed",
      model: payload.model ?? model,
      costUsd: 0,
      resultJson: { ollama: payload },
      summary: content,
    };
  } catch (err) {
    const timedOut = controller.signal.aborted;
    const message = err instanceof Error ? err.message : String(err);
    await logJson(ctx, { type: "error", message, timedOut });
    return {
      exitCode: timedOut ? null : 1,
      signal: timedOut ? "SIGTERM" : null,
      timedOut,
      errorMessage: timedOut ? `Ollama request timed out after ${timeoutSec}s` : message,
      provider: "ollama",
      biller: "local",
      billingType: "fixed",
      model,
      sessionDisplayId: sessionId,
    };
  } finally {
    clearTimeout(timeout);
  }
}
