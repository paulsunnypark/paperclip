# Ollama Local Adapter Spec

Date: 2026-05-30
Status: Implemented

## Goal

Add an external Paperclip adapter package for locally hosted Ollama models.

Initial target routing:

- CEO / architect / hard Dev: OpenRouter `deepseek/deepseek-v4-pro` through `opencode_local` or `pi_local`.
- QA / summary / repetitive low-cost worker: Ollama `gemma4-agent:e4b`.
- Local high-performance worker: local Ollama Kimi K2.6 tag, expected as `kimi-k2.6` unless the operator names it differently.

## Scope

Create `@paperclipai/adapter-ollama-local` as a local-path external adapter package.

The adapter must:

- expose external adapter entrypoint `createServerAdapter()`
- use adapter type `ollama_local`
- call Ollama HTTP API at `/api/chat`
- discover local models from `/api/tags`
- provide config schema for Paperclip UI
- provide a self-contained UI parser for run transcript output
- report local model usage counts where Ollama returns them
- return `costUsd: 0`, `provider: ollama`, `biller: local`
- retain a bounded message session between heartbeats

## Non-Goals

- This adapter does not provide coding-agent tools.
- This adapter does not edit files, run shell commands, or call Paperclip APIs on the model's behalf.
- This adapter does not run OpenRouter models. DeepSeek remains routed through `opencode_local` or `pi_local`.
- This adapter does not install Kimi automatically.

## State Machine

```mermaid
stateDiagram-v2
  [*] --> Configured
  Configured --> TestEnvironment
  TestEnvironment --> Ready: Ollama reachable and model installed
  TestEnvironment --> Blocked: Ollama unreachable or model missing
  Ready --> Execute
  Execute --> Succeeded: /api/chat returned assistant message
  Execute --> Failed: HTTP error or Ollama error
  Execute --> TimedOut: AbortController timeout
  Succeeded --> PersistSession: retain bounded user/assistant messages
```

## Config Contract

- `baseUrl`: Ollama base URL, default `http://127.0.0.1:11434`
- `model`: Ollama model tag, default `gemma4-agent:e4b`
- `systemPrompt`: system message
- `promptTemplate`: Paperclip wake prompt
- `includeContextJson`: include Paperclip runtime context in user prompt
- `contextMessages`: retained session message count
- `temperature`, `topP`, `numCtx`, `keepAlive`: Ollama request options
- `timeoutSec`: request timeout

## Expected Local Models

Detected from the operator's Ollama instance:

- `gemma4-agent:26b`
- `gemma4-agent:e4b`
- `gemma4:26b`
- `gemma4:e4b`

`kimi-k2.6` is configured as the high-performance target label but is not currently installed.

## Verification

Required checks:

- `pnpm --filter @paperclipai/adapter-ollama-local typecheck`
- `pnpm --filter @paperclipai/adapter-ollama-local build`
- adapter dynamic import and environment test
- real short `/api/chat` call against `gemma4-agent:e4b`

## Installation

After Paperclip is running, install as a local external adapter from:

```sh
packages/adapters/ollama-local
```

Through the board:

- Adapter manager -> Install local path -> absolute path to this package

Or through the API:

```sh
POST /api/adapters/install
{
  "packageName": "/Users/paulsunny/workspace/paperclip/packages/adapters/ollama-local",
  "isLocalPath": true
}
```

## Risks

- `ollama_local` is chat-only. It is suitable for summarization, QA notes, triage, and local text reasoning, not autonomous code edits.
- Kimi K2.6 must be pulled or created in Ollama before that worker can pass environment tests.
- `gemma4-agent:e4b` produced a correct short Korean response but reported high output token count for a short sentence; cost is local, but throughput should be observed.
