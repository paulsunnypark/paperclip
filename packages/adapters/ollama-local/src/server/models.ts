import type { AdapterModel } from "@paperclipai/adapter-utils";

type OllamaTag = {
  name?: unknown;
  model?: unknown;
};

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function readModelName(tag: OllamaTag): string | null {
  const raw = typeof tag.name === "string" ? tag.name : typeof tag.model === "string" ? tag.model : "";
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function listOllamaModels(input: {
  baseUrl: string;
  signal?: AbortSignal;
}): Promise<AdapterModel[]> {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  const response = await fetch(`${baseUrl}/api/tags`, {
    method: "GET",
    signal: input.signal,
  });
  if (!response.ok) {
    throw new Error(`Ollama tags request failed (${response.status})`);
  }

  const payload = await response.json() as { models?: unknown };
  const tags = Array.isArray(payload.models) ? payload.models as OllamaTag[] : [];
  const seen = new Set<string>();
  const result: AdapterModel[] = [];
  for (const tag of tags) {
    const name = readModelName(tag);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    result.push({ id: name, label: name });
  }
  return result.sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
}

export function hasModel(models: AdapterModel[], model: string): boolean {
  return models.some((entry) => entry.id === model);
}
