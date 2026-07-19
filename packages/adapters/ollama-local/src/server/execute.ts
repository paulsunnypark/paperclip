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
  DEFAULT_ADAPTER_API_FORMAT,
  DEFAULT_ADAPTER_BASE_URL,
  DEFAULT_ADAPTER_MODEL,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
} from "../index.js";
import { callFallbackChat, callOpenAiCompatChat, isLocalEndpoint, readFallbackConfig } from "./fallback.js";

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
  done_reason?: string;
  done?: boolean;
  error?: string;
};

type OllamaChatCallResult =
  | {
      ok: true;
      payload: OllamaChatResponse;
    }
  | {
      ok: false;
      status: number;
      text: string;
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
  const topK = asNumber(config.topK, Number.NaN);
  const repeatPenalty = asNumber(config.repeatPenalty, Number.NaN);
  const numCtx = asNumber(config.numCtx, 8192);
  const numPredict = asNumber(config.numPredict ?? config.num_predict, 1024);
  if (Number.isFinite(temperature)) options.temperature = temperature;
  if (Number.isFinite(topP)) options.top_p = topP;
  if (Number.isFinite(topK)) options.top_k = Math.floor(topK);
  if (Number.isFinite(repeatPenalty)) options.repeat_penalty = repeatPenalty;
  if (numCtx > 0) options.num_ctx = Math.floor(numCtx);
  if (numPredict > 0) options.num_predict = Math.floor(numPredict);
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

function addUsage(left: UsageSummary, right: UsageSummary): UsageSummary {
  return {
    inputTokens: (left.inputTokens ?? 0) + (right.inputTokens ?? 0),
    outputTokens: (left.outputTokens ?? 0) + (right.outputTokens ?? 0),
  };
}

function needsContinuation(response: OllamaChatResponse, content: string): boolean {
  if (!content.trim()) return false;
  if (response.done_reason === "length") return true;
  const stripped = content.trimEnd();
  return stripped.endsWith("`")
    || stripped.endsWith("**")
    || stripped.endsWith("*")
    || stripped.endsWith(":")
    || stripped.endsWith("-")
    || stripped.endsWith("•")
    || stripped.endsWith("##");
}

function continuationPrompt(): string {
  return [
    "Continue from the exact point where the previous answer stopped.",
    "Do not repeat earlier content.",
    "Finish the answer in Korean with complete sentences.",
  ].join(" ");
}

async function postOllamaChat(input: {
  baseUrl: string;
  model: string;
  messages: OllamaMessage[];
  options: Record<string, unknown>;
  keepAlive: string;
  signal: AbortSignal;
}): Promise<OllamaChatCallResult> {
  const response = await fetch(`${input.baseUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: input.model,
      messages: input.messages,
      stream: false,
      options: input.options,
      ...(input.keepAlive ? { keep_alive: input.keepAlive } : {}),
    }),
    signal: input.signal,
  });
  const text = await response.text();
  if (!response.ok) return { ok: false, status: response.status, text };
  return { ok: true, payload: JSON.parse(text) as OllamaChatResponse };
}

export async function execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult> {
  const apiFormat = asString(ctx.config.apiFormat, DEFAULT_ADAPTER_API_FORMAT).trim();
  const baseUrl = normalizeBaseUrl(asString(
    ctx.config.baseUrl,
    apiFormat === "ollama" ? DEFAULT_OLLAMA_BASE_URL : DEFAULT_ADAPTER_BASE_URL,
  ));
  const model = asString(
    ctx.config.model,
    apiFormat === "ollama" ? DEFAULT_OLLAMA_MODEL : DEFAULT_ADAPTER_MODEL,
  ).trim();
  const timeoutSec = Math.max(1, asNumber(ctx.config.timeoutSec, 600));
  const fallbackTimeoutSec = Math.max(1, asNumber(ctx.config.fallbackTimeoutSec, 900));
  const contextMessages = Math.max(0, Math.floor(asNumber(ctx.config.contextMessages, 8)));
  const continuationAttempts = Math.max(0, Math.floor(asNumber(ctx.config.continuationAttempts, 2)));
  const includeContextJson = asBoolean(ctx.config.includeContextJson, true);
  const keepAlive = asString(ctx.config.keepAlive, "4h").trim();
  const systemPrompt = asString(
    ctx.config.systemPrompt,
    "You are a local Paperclip worker. Be concrete and complete. Do not stop mid-sentence; finish the final response.",
  ).trim();
  const prompt = buildPrompt(ctx, includeContextJson);
  const priorMessages = capMessages(readSessionMessages(ctx.runtime.sessionParams), contextMessages);
  const messages: OllamaMessage[] = [
    ...(systemPrompt ? [{ role: "system" as const, content: systemPrompt }] : []),
    ...priorMessages,
    { role: "user", content: prompt },
  ];
  const primaryController = new AbortController();
  const timeout = setTimeout(() => primaryController.abort(), timeoutSec * 1000);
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
    commandNotes: [
      `POST ${baseUrl}${apiFormat === "ollama" ? "/api/chat" : "/chat/completions"}`,
      "Completion adapter with one bounded fallback; no shell or file tools are provided.",
    ],
    env,
    prompt,
    context: {
      model,
      baseUrl,
      sessionId,
      retainedMessages: priorMessages.length,
      continuationAttempts,
      fallbackTimeoutSec,
    },
  });

  await logJson(ctx, { type: "init", model, baseUrl, sessionId });

  const fallback = readFallbackConfig(ctx.config);
  const temperature = asNumber(ctx.config.temperature, Number.NaN);
  const numPredict = asNumber(ctx.config.numPredict ?? ctx.config.num_predict, 1024);

  async function tryFallback(reason: string): Promise<AdapterExecutionResult | null> {
    if (!fallback) return null;
    await logJson(ctx, { type: "fallback", reason, model: fallback.model, baseUrl: fallback.baseUrl });
    const fallbackController = new AbortController();
    const fallbackTimeout = setTimeout(() => fallbackController.abort(), fallbackTimeoutSec * 1000);
    const result = await callFallbackChat({
      fallback,
      messages,
      maxTokens: numPredict,
      temperature: Number.isFinite(temperature) ? temperature : null,
      signal: fallbackController.signal,
    }).finally(() => clearTimeout(fallbackTimeout));
    if (!result.ok) {
      await logJson(ctx, { type: "fallback_error", message: result.error });
      return null;
    }
    const fallbackLocal = isLocalEndpoint(fallback.baseUrl);
    const nextMessages = capMessages([
      ...priorMessages,
      { role: "user", content: prompt },
      { role: "assistant", content: result.content },
    ], contextMessages);
    await logJson(ctx, { type: "assistant", content: result.content });
    await logJson(ctx, { type: "result", model: result.model, usage: result.usage, fallback: true, summary: result.content.slice(0, 1000) });
    return {
      exitCode: 0,
      signal: null,
      timedOut: false,
      usage: result.usage,
      sessionParams: { messages: nextMessages },
      sessionDisplayId: sessionId,
      provider: fallbackLocal ? "openai_compat_local" : "openrouter",
      biller: fallbackLocal ? "local" : "openrouter",
      billingType: fallbackLocal ? "fixed" : "api",
      ...(fallbackLocal ? { costUsd: 0 } : {}),
      model: result.model,
      resultJson: { fallback: true, fallbackReason: reason },
      summary: result.content,
    };
  }

  try {
    if (apiFormat === "openai") {
      const primaryLocal = isLocalEndpoint(baseUrl);
      const primaryApiKey = primaryLocal ? "" : (process.env.OPENROUTER_API_KEY ?? "").trim();
      const primaryProvider = primaryLocal ? "openai_compat_local" : "openrouter";
      const first = !primaryLocal && !primaryApiKey
        ? { ok: false as const, error: "OPENROUTER_API_KEY is not configured" }
        : await callOpenAiCompatChat({
            baseUrl,
            model,
            apiKey: primaryApiKey || undefined,
            messages,
            maxTokens: numPredict,
            temperature: Number.isFinite(temperature) ? temperature : null,
            signal: primaryController.signal,
          });
      if (!first.ok) {
        await logJson(ctx, { type: "error", message: first.error });
        const primaryTimedOut = primaryController.signal.aborted;
        const recovered = await tryFallback(
          primaryTimedOut ? "openai_timeout" : (primaryLocal ? "local_openai_error" : "remote_openai_error"),
        );
        if (recovered) return recovered;
        return {
          exitCode: primaryTimedOut ? null : 1,
          signal: primaryTimedOut ? "SIGTERM" : null,
          timedOut: primaryTimedOut,
          errorMessage: primaryTimedOut ? `Primary request timed out after ${timeoutSec}s` : first.error,
          provider: primaryProvider,
          biller: primaryLocal ? "local" : "openrouter",
          billingType: primaryLocal ? "fixed" : "api",
          model,
          sessionDisplayId: sessionId,
        };
      }

      let content = first.content;
      let usage = first.usage;
      let finishReason = first.finishReason;
      let attemptsUsed = 0;
      while (attemptsUsed < continuationAttempts && finishReason === "length") {
        const next = await callOpenAiCompatChat({
          baseUrl,
          model,
          apiKey: primaryApiKey || undefined,
          messages: [
            ...messages,
            { role: "assistant", content },
            { role: "user", content: continuationPrompt() },
          ],
          maxTokens: numPredict,
          temperature: Number.isFinite(temperature) ? temperature : null,
          signal: primaryController.signal,
        });
        if (!next.ok) break;
        attemptsUsed += 1;
        usage = addUsage(usage, next.usage);
        content = `${content.trimEnd()} ${next.content.trimStart()}`.trim();
        finishReason = next.finishReason;
        await logJson(ctx, { type: "continuation", attempt: attemptsUsed, finishReason });
      }

      const nextMessages = capMessages([
        ...priorMessages,
        { role: "user", content: prompt },
        { role: "assistant", content },
      ], contextMessages);
      await logJson(ctx, { type: "assistant", content });
      await logJson(ctx, { type: "result", model: first.model, usage, continuationAttempts: attemptsUsed, summary: content.slice(0, 1000) });
      return {
        exitCode: 0,
        signal: null,
        timedOut: false,
        usage,
        sessionParams: { messages: nextMessages },
        sessionDisplayId: sessionId,
        provider: primaryProvider,
        biller: primaryLocal ? "local" : "openrouter",
        billingType: primaryLocal ? "fixed" : "api",
        ...(primaryLocal ? { costUsd: 0 } : {}),
        model: first.model,
        resultJson: { openaiCompat: true, finishReason, continuationAttempts: attemptsUsed },
        summary: content,
      };
    }

    const options = buildOptions(ctx.config);
    const first = await postOllamaChat({
      baseUrl,
      model,
      messages,
      options,
      keepAlive,
      signal: primaryController.signal,
    });
    if (!first.ok) {
      await logJson(ctx, { type: "error", status: first.status, message: first.text });
      const recovered = await tryFallback(`ollama_http_${first.status}`);
      if (recovered) return recovered;
      return {
        exitCode: 1,
        signal: null,
        timedOut: false,
        errorMessage: `Ollama request failed (${first.status}): ${first.text.slice(0, 500)}`,
        provider: "ollama",
        biller: "local",
        billingType: "fixed",
        model,
        sessionDisplayId: sessionId,
      };
    }

    let payload = first.payload;
    if (payload.error) {
      await logJson(ctx, { type: "error", message: payload.error });
      const recovered = await tryFallback("ollama_response_error");
      if (recovered) return recovered;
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

    let content = payload.message?.content?.trim() ?? "";
    let usage = usageFromResponse(payload);
    let attemptsUsed = 0;
    while (attemptsUsed < continuationAttempts && needsContinuation(payload, content)) {
      const continuationMessages: OllamaMessage[] = [
        ...messages,
        { role: "assistant", content },
        { role: "user", content: continuationPrompt() },
      ];
      const next = await postOllamaChat({
        baseUrl,
        model,
        messages: continuationMessages,
        options,
        keepAlive,
        signal: primaryController.signal,
      });
      if (!next.ok) {
        await logJson(ctx, { type: "error", status: next.status, message: next.text });
        return {
          exitCode: 1,
          signal: null,
          timedOut: false,
          errorMessage: `Ollama continuation failed (${next.status}): ${next.text.slice(0, 500)}`,
          provider: "ollama",
          biller: "local",
          billingType: "fixed",
          model,
          sessionDisplayId: sessionId,
        };
      }
      payload = next.payload;
      if (payload.error) {
        await logJson(ctx, { type: "error", message: payload.error });
        break;
      }
      const continuation = payload.message?.content?.trim() ?? "";
      if (!continuation) break;
      attemptsUsed += 1;
      usage = addUsage(usage, usageFromResponse(payload));
      content = `${content.trimEnd()} ${continuation.trimStart()}`.trim();
      await logJson(ctx, { type: "continuation", attempt: attemptsUsed, doneReason: payload.done_reason ?? "" });
    }

    const nextMessages = capMessages([
      ...priorMessages,
      { role: "user", content: prompt },
      { role: "assistant", content },
    ], contextMessages);
    await logJson(ctx, { type: "assistant", content });
    await logJson(ctx, { type: "result", model, usage, continuationAttempts: attemptsUsed, summary: content.slice(0, 1000) });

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
      resultJson: { ollama: payload, continuationAttempts: attemptsUsed },
      summary: content,
    };
  } catch (err) {
    const timedOut = primaryController.signal.aborted;
    const message = err instanceof Error ? err.message : String(err);
    await logJson(ctx, { type: "error", message, timedOut });
    const recovered = await tryFallback(timedOut ? `${apiFormat}_timeout` : `${apiFormat}_unreachable`);
    if (recovered) return recovered;
    return {
      exitCode: timedOut ? null : 1,
      signal: timedOut ? "SIGTERM" : null,
      timedOut,
      errorMessage: timedOut ? `Primary request timed out after ${timeoutSec}s` : message,
      provider: apiFormat === "ollama" ? "ollama" : (isLocalEndpoint(baseUrl) ? "openai_compat_local" : "openrouter"),
      biller: isLocalEndpoint(baseUrl) ? "local" : "openrouter",
      billingType: isLocalEndpoint(baseUrl) ? "fixed" : "api",
      model,
      sessionDisplayId: sessionId,
    };
  } finally {
    clearTimeout(timeout);
  }
}
