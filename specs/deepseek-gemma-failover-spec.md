# DeepSeek Primary / Gemma Fallback Spec

Date: 2026-05-31

## Goal

Use the available cloud DeepSeek route as the primary high-capability model and use local `gemma4-agent:e4b` as the low-cost fallback path.

## Current Meaning of "Nvidia DeepSeek Fallback"

`nvidia/deepseek-ai/deepseek-v4-pro` is a cloud model exposed through the currently authenticated OpenCode Nvidia provider.

It is called a fallback only relative to the originally requested exact OpenRouter route:

- Requested exact route: OpenRouter `deepseek/deepseek-v4-pro`
- Currently available route: OpenCode/Nvidia `nvidia/deepseek-ai/deepseek-v4-pro`

It is not local. It is an external cloud model.

## Current Paperclip Capability

Paperclip supports a single `adapterType` per agent run.

The existing `runtimeConfig.modelProfiles.cheap` mechanism only merges adapter config for the same adapter. It can switch model names inside an adapter, but it cannot switch:

- from `opencode_local`
- to `ollama_local`

Therefore, automatic cross-adapter fallback from cloud DeepSeek to local Ollama Gemma is not available as a pure configuration change.

## Practical Configuration Now

| Lane | Adapter | Model | Status |
| --- | --- | --- | --- |
| CEO / CTO / FoundingEngineer | `opencode_local` | `nvidia/deepseek-ai/deepseek-v4-pro` | Primary cloud model |
| CMO / UXDesigner / UXDesigner 2 / QAWorker | `ollama_local` | `gemma4-agent:e4b` | Local low-cost worker lane |
| KimiWorker | `opencode_local` | `opencode/kimi-k2.6` | Paused, payment setup needed |

## Options

### Option A: Operational Routing Only

Keep DeepSeek on high-capability agents and assign low-cost/retry/summary work to Gemma agents manually or by issue assignment policy.

Pros:
- No code change.
- Safe now.
- Matches current adapter boundaries.

Cons:
- Not automatic on DeepSeek failure.

### Option B: Add Cross-Adapter Failover

Add a heartbeat failure policy that, on selected DeepSeek failures, enqueues a follow-up run on a configured fallback agent such as `QAWorker` or a new `GemmaFallbackWorker`.

Pros:
- True automatic fallback.
- Can preserve the issue context and add a failure summary.

Cons:
- Requires code change in heartbeat/recovery routing.
- Gemma local adapter is chat/completion only and cannot perform the same coding/tool execution work as OpenCode.
- Needs guardrails to avoid loops and avoid assigning high-risk tasks to a non-tooling local model.

## Recommendation

Use Option A immediately:

- Treat `nvidia/deepseek-ai/deepseek-v4-pro` as the primary cloud model.
- Treat `gemma4-agent:e4b` workers as the local low-cost lane.
- Do not call this automatic failover until a cross-adapter routing feature is implemented.

Implement Option B only if the operator wants automatic failure rerouting and accepts that local Gemma may be suitable for analysis/summary/retry planning, not full tool-using development execution.
