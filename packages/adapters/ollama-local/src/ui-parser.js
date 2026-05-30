function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function asString(value, fallback) {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

exports.parseStdoutLine = function parseStdoutLine(line, ts) {
  const parsed = safeJsonParse(line);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return [{ kind: "stdout", ts, text: line }];
  }

  const type = asString(parsed.type, "");
  if (type === "init") {
    return [{
      kind: "init",
      ts,
      model: asString(parsed.model, "ollama"),
      sessionId: asString(parsed.sessionId, undefined),
      text: "Ollama run initialized",
    }];
  }
  if (type === "assistant") {
    return [{
      kind: "assistant",
      ts,
      text: asString(parsed.content, ""),
    }];
  }
  if (type === "result") {
    const usage = parsed.usage && typeof parsed.usage === "object" ? parsed.usage : {};
    return [{
      kind: "result",
      ts,
      text: asString(parsed.summary, ""),
      usage: {
        inputTokens: asNumber(usage.inputTokens, 0),
        outputTokens: asNumber(usage.outputTokens, 0),
        cachedInputTokens: asNumber(usage.cachedInputTokens, 0),
      },
    }];
  }
  if (type === "error") {
    return [{
      kind: "system",
      ts,
      text: asString(parsed.message, "Ollama adapter error"),
    }];
  }

  return [{ kind: "stdout", ts, text: line }];
};
