import type {
  AdapterConfigSchema,
  AdapterModel,
  AdapterModelProfileDefinition,
  ServerAdapterModule,
} from "@paperclipai/adapter-utils";
import { execute } from "./server/execute.js";
import { listOllamaModels } from "./server/models.js";
import { testEnvironment } from "./server/test.js";

export const type = "ollama_local";
export const label = "Local / Cloud failover";

export const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";
export const DEFAULT_OLLAMA_MODEL = "qwen3:14b-q4_K_M";
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const DEEPSEEK_V4_PRO_MODEL = "deepseek/deepseek-v4-pro";
export const BONSAI_BASE_URL = "http://127.0.0.1:18767/v1";
export const BONSAI_MODEL = "Ternary-Bonsai-27B-Q2_0.gguf";
export const DEFAULT_ADAPTER_BASE_URL = OPENROUTER_BASE_URL;
export const DEFAULT_ADAPTER_API_FORMAT = "openai";
export const DEFAULT_ADAPTER_MODEL = DEEPSEEK_V4_PRO_MODEL;
export const HIGH_PERFORMANCE_OLLAMA_MODEL = "kimi-k2.6";

export const models: AdapterModel[] = [
  { id: DEEPSEEK_V4_PRO_MODEL, label: "DeepSeek V4 Pro (OpenRouter)" },
  { id: BONSAI_MODEL, label: "Ternary Bonsai 27B Q2 (local llama-server)" },
  { id: "qwen3:14b-q4_K_M", label: "Qwen3 14B Q4_K_M" },
  { id: HIGH_PERFORMANCE_OLLAMA_MODEL, label: "Kimi K2.6 (local Ollama tag)" },
];

export const modelProfiles: AdapterModelProfileDefinition[] = [
  {
    key: "cheap",
    label: "Cheap",
    description: "Use local Bonsai 27B first, with DeepSeek V4 Pro as the recovery route.",
    adapterConfig: {
      apiFormat: "openai",
      baseUrl: BONSAI_BASE_URL,
      model: BONSAI_MODEL,
      fallbackBaseUrl: OPENROUTER_BASE_URL,
      fallbackModel: DEEPSEEK_V4_PRO_MODEL,
    },
    source: "adapter_default",
  },
];

export const agentConfigurationDoc = `# ollama_local agent configuration

Adapter: ollama_local

Use when:
- You want reliable cloud-first routing with a local model fallback.
- You need low-cost local QA, summarization, triage, or repetitive text work through Bonsai.
- You want a locally running Ollama or OpenAI-compatible llama-server model.

Don't use when:
- The agent must edit files or run shell tools by itself. This adapter is a chat/completion bridge, not a coding-tool runtime.
- Ollama is not running on the host or reachable through baseUrl.

Core fields:
- baseUrl (string, optional): primary endpoint. Defaults to ${DEFAULT_ADAPTER_BASE_URL}.
- apiFormat ("ollama" | "openai", optional): protocol of the primary endpoint. Defaults to "${DEFAULT_ADAPTER_API_FORMAT}".
- model (string, required): model tag/id understood by the primary endpoint. Defaults to ${DEFAULT_ADAPTER_MODEL}.
- systemPrompt (string, optional): system instruction sent to Ollama.
- promptTemplate (string, optional): Paperclip wake prompt template.
- temperature (number, optional): Ollama generation temperature.
- topP (number, optional): Ollama top_p option.
- numCtx (number, optional): Ollama context size option.
- numPredict (number, optional): Ollama generated token budget. Defaults to 1024.
- continuationAttempts (number, optional): bounded continuation calls when Ollama stops because of length. Defaults to 2.
- keepAlive (string, optional): Ollama keep_alive value, for example "10m".
- contextMessages (number, optional): number of prior session messages to retain. Defaults to 8.
- includeContextJson (boolean, optional): include Paperclip runtime context JSON in the prompt. Defaults to true.
- timeoutSec (number, optional): primary request timeout in seconds. Defaults to 600.
- fallbackTimeoutSec (number, optional): fallback request timeout in seconds. Defaults to 900.

Remote credential:
- OPENROUTER_API_KEY must be supplied by the Paperclip server environment. Plaintext adapter config fields are intentionally unsupported.

Fallback fields (used on provider, network, model, empty response, or timeout failure):
- fallbackModel (string, optional): model id on the fallback OpenAI-compatible endpoint.
- fallbackBaseUrl (string, optional): fallback OpenAI-compatible base URL.

Recommended routing:
- CEO / architect / hard Dev: ${DEEPSEEK_V4_PRO_MODEL} at ${OPENROUTER_BASE_URL}; fallback ${BONSAI_MODEL} at ${BONSAI_BASE_URL}.
- QA / summary / repetitive worker: ${BONSAI_MODEL} at ${BONSAI_BASE_URL}; fallback ${DEEPSEEK_V4_PRO_MODEL} at ${OPENROUTER_BASE_URL}.
`;

export function getConfigSchema(): AdapterConfigSchema {
  return {
    fields: [
      {
        key: "baseUrl",
        label: "Primary base URL",
        type: "text",
        default: DEFAULT_ADAPTER_BASE_URL,
        hint: `Cloud default: ${OPENROUTER_BASE_URL}. Local Bonsai: ${BONSAI_BASE_URL}. Ollama: ${DEFAULT_OLLAMA_BASE_URL}.`,
      },
      {
        key: "apiFormat",
        label: "API format",
        type: "select",
        default: DEFAULT_ADAPTER_API_FORMAT,
        options: [
          { label: "Ollama (/api/chat)", value: "ollama" },
          { label: "OpenAI-compatible (/chat/completions)", value: "openai" },
        ],
        hint: "Use openai for OpenRouter or llama.cpp llama-server. Use ollama only for /api/chat.",
      },
      {
        key: "model",
        label: "Model",
        type: "combobox",
        default: DEFAULT_ADAPTER_MODEL,
        required: true,
        options: models.map((model) => ({ label: model.label, value: model.id })),
        hint: "Cloud model ID or a model exposed by the configured local endpoint.",
      },
      {
        key: "systemPrompt",
        label: "System prompt",
        type: "textarea",
        default: "You are a local Paperclip worker. Be concrete and complete. Do not stop mid-sentence; finish the final response.",
      },
      {
        key: "promptTemplate",
        label: "Prompt template",
        type: "textarea",
        default: "Continue your Paperclip work for agent {{agent.id}} ({{agent.name}}).",
      },
      {
        key: "includeContextJson",
        label: "Include context JSON",
        type: "toggle",
        default: true,
        hint: "Adds the Paperclip run context to the prompt so the model can see issue/run metadata.",
      },
      {
        key: "contextMessages",
        label: "Session messages",
        type: "number",
        default: 8,
        hint: "Number of prior user/assistant messages retained between heartbeats.",
      },
      { key: "temperature", label: "Temperature", type: "number", default: 0.2 },
      { key: "topP", label: "Top P", type: "number", default: 0.9 },
      { key: "numCtx", label: "Context size", type: "number", default: 8192 },
      { key: "numPredict", label: "Output token budget", type: "number", default: 1024 },
      { key: "continuationAttempts", label: "Continuation attempts", type: "number", default: 2 },
      { key: "keepAlive", label: "Keep alive", type: "text", default: "4h" },
      { key: "timeoutSec", label: "Timeout seconds", type: "number", default: 600 },
      {
        key: "fallbackModel",
        label: "Fallback model",
        type: "text",
        default: BONSAI_MODEL,
        hint: "Local Bonsai is the cloud-first default fallback. Empty disables fallback.",
      },
      {
        key: "fallbackBaseUrl",
        label: "Fallback base URL",
        type: "text",
        default: BONSAI_BASE_URL,
        hint: "OpenAI-compatible endpoint for the fallback provider.",
      },
      {
        key: "fallbackTimeoutSec",
        label: "Fallback timeout seconds",
        type: "number",
        default: 900,
        hint: "The fallback gets its own timeout so a primary timeout cannot cancel recovery.",
      },
    ],
  };
}

export async function listModels(): Promise<AdapterModel[]> {
  const live = await listOllamaModels({ baseUrl: DEFAULT_OLLAMA_BASE_URL }).catch(() => []);
  const byId = new Map<string, AdapterModel>();
  for (const model of models) byId.set(model.id, model);
  for (const model of live) byId.set(model.id, model);
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
}

export async function refreshModels(): Promise<AdapterModel[]> {
  return listModels();
}

export function createServerAdapter(): ServerAdapterModule {
  return {
    type,
    execute,
    testEnvironment,
    models,
    listModels,
    refreshModels,
    modelProfiles,
    supportsLocalAgentJwt: true,
    agentConfigurationDoc,
    getConfigSchema,
  };
}

export { execute, testEnvironment };
