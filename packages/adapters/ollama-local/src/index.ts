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
export const label = "Ollama (local)";

export const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";
export const DEFAULT_OLLAMA_MODEL = "gemma4-agent:e4b";
export const HIGH_PERFORMANCE_OLLAMA_MODEL = "kimi-k2.6";

export const models: AdapterModel[] = [
  { id: "gemma4-agent:e4b", label: "Gemma 4 Agent e4b" },
  { id: "gemma4-agent:26b", label: "Gemma 4 Agent 26b" },
  { id: "gemma4:e4b", label: "Gemma 4 e4b" },
  { id: "gemma4:26b", label: "Gemma 4 26b" },
  { id: HIGH_PERFORMANCE_OLLAMA_MODEL, label: "Kimi K2.6 (local Ollama tag)" },
];

export const modelProfiles: AdapterModelProfileDefinition[] = [
  {
    key: "cheap",
    label: "Cheap",
    description: "Use the local Gemma e4b agent model for low-cost QA, summarization, and repetitive work.",
    adapterConfig: {
      model: DEFAULT_OLLAMA_MODEL,
    },
    source: "adapter_default",
  },
];

export const agentConfigurationDoc = `# ollama_local agent configuration

Adapter: ollama_local

Use when:
- You want Paperclip to call a locally running Ollama model over HTTP.
- You need low-cost local QA, summarization, triage, or repetitive text work.
- You want local model routing such as gemma4-agent:e4b or a local Kimi tag.

Don't use when:
- The agent must edit files or run shell tools by itself. This adapter is a chat/completion bridge, not a coding-tool runtime.
- You need OpenRouter-hosted models such as deepseek/deepseek-v4-pro. Use opencode_local or pi_local for those.
- Ollama is not running on the host or reachable through baseUrl.

Core fields:
- baseUrl (string, optional): Ollama base URL. Defaults to ${DEFAULT_OLLAMA_BASE_URL}.
- model (string, required): Ollama model tag. Defaults to ${DEFAULT_OLLAMA_MODEL}.
- systemPrompt (string, optional): system instruction sent to Ollama.
- promptTemplate (string, optional): Paperclip wake prompt template.
- temperature (number, optional): Ollama generation temperature.
- topP (number, optional): Ollama top_p option.
- numCtx (number, optional): Ollama context size option.
- keepAlive (string, optional): Ollama keep_alive value, for example "10m".
- contextMessages (number, optional): number of prior session messages to retain. Defaults to 8.
- includeContextJson (boolean, optional): include Paperclip runtime context JSON in the prompt. Defaults to true.
- timeoutSec (number, optional): request timeout in seconds. Defaults to 300.

Recommended routing:
- QA / summary / repetitive low-cost worker: model = "gemma4-agent:e4b"
- Local high-performance worker: model = your local Kimi K2.6 Ollama tag, for example "kimi-k2.6"
- CEO / architect / hard Dev with OpenRouter DeepSeek: use opencode_local with the OpenRouter model, not this adapter.
`;

export function getConfigSchema(): AdapterConfigSchema {
  return {
    fields: [
      {
        key: "baseUrl",
        label: "Ollama base URL",
        type: "text",
        default: DEFAULT_OLLAMA_BASE_URL,
        hint: "Usually http://127.0.0.1:11434 on the Paperclip host.",
      },
      {
        key: "model",
        label: "Model",
        type: "combobox",
        default: DEFAULT_OLLAMA_MODEL,
        required: true,
        options: models.map((model) => ({ label: model.label, value: model.id })),
        hint: "Use an installed Ollama tag. The environment test checks /api/tags.",
      },
      {
        key: "systemPrompt",
        label: "System prompt",
        type: "textarea",
        default: "You are a local Paperclip worker. Be concise, concrete, and update the board through your final response.",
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
      { key: "numCtx", label: "Context size", type: "number", default: 0 },
      { key: "keepAlive", label: "Keep alive", type: "text", default: "10m" },
      { key: "timeoutSec", label: "Timeout seconds", type: "number", default: 300 },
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
