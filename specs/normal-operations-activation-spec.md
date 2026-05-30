# Paperclip Normal Operations Activation Spec

Date: 2026-05-30

## Goal

Bring this Paperclip workspace to a locally runnable operating state with:

- Board/API reachable over local host and Tailscale.
- External `ollama_local` adapter registered.
- Local low-cost worker model set to `gemma4-agent:e4b`.
- OpenCode available for high-capability hosted/code-agent model routing.
- Missing secrets or unavailable models called out explicitly.

## Current Facts

- Tailscale host IP is `100.71.248.32`.
- Ollama is reachable and has `gemma4-agent:e4b`, `gemma4-agent:26b`, `gemma4:e4b`, and `gemma4:26b`.
- OpenCode CLI is installed at `/Users/paulsunny/.opencode/bin/opencode`.
- Pi CLI is installed at `/Users/paulsunny/.npm-global/bin/pi`.
- `OPENROUTER_API_KEY` is not present in the current shell environment.
- OpenCode credentials currently include OpenCode Zen, OpenAI, Google, and Nvidia. OpenRouter is not configured.
- `opencode models` lists `opencode/kimi-k2.6` and `nvidia/deepseek-ai/deepseek-v4-pro`.
- `pi --list-models` lists `openjarvis-ollama / gemma4-agent:e4b` and one MLX Qwen model, but not DeepSeek/OpenRouter.

## Target Routing

| Work lane | Adapter | Model | Status |
| --- | --- | --- | --- |
| CEO / Architect / hard Dev | `opencode_local` | `deepseek/deepseek-v4-pro` via OpenRouter | Blocked on OpenRouter credential |
| CEO / Architect / hard Dev fallback | `opencode_local` | `nvidia/deepseek-ai/deepseek-v4-pro` | Available in OpenCode model list |
| QA / summary / repetitive low-cost worker | `ollama_local` | `gemma4-agent:e4b` | Available |
| Local high-performance worker | `opencode_local` | `opencode/kimi-k2.6` | Available in OpenCode model list |
| Local Ollama high-performance worker | `ollama_local` | `kimi-k2.6` | Not installed in Ollama |

## State Machine

```mermaid
stateDiagram-v2
  [*] --> InspectRuntime
  InspectRuntime --> RegisterOllamaAdapter
  RegisterOllamaAdapter --> StartPaperclip
  StartPaperclip --> VerifyApi
  VerifyApi --> VerifyAdapters
  VerifyAdapters --> ConfigureAgents
  ConfigureAgents --> Operational
  VerifyAdapters --> NeedsSecret: OpenRouter key missing
  ConfigureAgents --> NeedsModel: Kimi Ollama tag missing
  NeedsSecret --> OperationalWithFallback: use Nvidia DeepSeek or OpenCode Kimi
  NeedsModel --> OperationalWithFallback: use OpenCode Kimi
```

## Implementation Steps

1. Build and typecheck `@paperclipai/adapter-ollama-local`.
2. Register the local adapter package in Paperclip's external adapter plugin store.
3. Start Paperclip dev server bound for local/Tailnet access.
4. Verify `/api/health` and adapter inventory.
5. Verify `ollama_local` environment against `gemma4-agent:e4b`.
6. Verify OpenCode can list/select `opencode/kimi-k2.6` and DeepSeek fallback.
7. If OpenRouter key is provided, configure OpenCode/OpenRouter and switch high-capability model to `openrouter/deepseek/deepseek-v4-pro` or the exact OpenCode provider syntax confirmed by `opencode models`.

## Risks

- OpenRouter exact model cannot be runtime-tested without an API key.
- `ollama_local` is a chat/completion adapter, not a tool-running coding agent.
- `kimi-k2.6` is not installed in Ollama; current Kimi route is OpenCode-hosted.
- Existing full `pnpm test` has host-dependent Tailscale test failures when Tailscale IP is present.

## 2026-05-31 Activation Notes

- Board bootstrap claim is complete.
- Paperclip dev server is running in authenticated/private mode on `http://100.71.248.32:3100`.
- Root `.env` is loaded by `scripts/dev-runner.ts` before spawning the server, so `BETTER_AUTH_SECRET` no longer needs to be injected manually for `pnpm dev`.
- `ollama_local` is registered as an external adapter plugin and validated against `gemma4-agent:e4b`.
- CEO, CTO, and FoundingEngineer are configured with `opencode_local` and `nvidia/deepseek-ai/deepseek-v4-pro` as the active DeepSeek fallback route.
- Their `cheap` model profile is also pinned to `nvidia/deepseek-ai/deepseek-v4-pro` to prevent accidental fallback to unsupported `gpt-5.1-codex-mini`.
- CMO, UXDesigner, UXDesigner 2, and QAWorker are configured with `ollama_local` and `gemma4-agent:e4b`.
- KimiWorker exists but remains paused because `opencode/kimi-k2.6` requires OpenCode Zen billing/payment setup in the current account.
- Exact OpenRouter routing to `deepseek/deepseek-v4-pro` remains blocked until OpenRouter credentials are configured in OpenCode or an adapter provider.

## 2026-05-31 Cost Policy Update

- Continuous high-capability agents were switched from `nvidia/deepseek-ai/deepseek-v4-pro` to `opencode/deepseek-v4-flash-free`.
- Their `cheap` model profile was also switched to `opencode/deepseek-v4-flash-free`.
- Local `gemma4-agent:e4b` workers remain the fallback/low-cost lane.
- `nvidia/deepseek-ai/deepseek-v4-pro` is reserved for explicit high-difficulty escalation rather than default continuous operation.
