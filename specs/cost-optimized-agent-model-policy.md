# Cost-Optimized Agent Model Policy

Date: 2026-05-31

## Goal

Run Paperclip agents continuously with the lowest practical cost while preserving enough capability for autonomous operation.

## Policy

1. Prefer verified free cloud models when they are materially stronger than local `gemma4-agent:e4b`.
2. Use paid cloud models only for explicitly high-difficulty work or when free models fail quality checks.
3. Keep local Ollama `gemma4-agent:e4b` as the no-network fallback and low-cost worker lane.
4. Keep exact OpenRouter routing as a future option because OpenRouter supports model/provider fallback and spend controls, but it requires account/API-key setup.

## Current Evidence

- OpenRouter free plan advertises 25+ free models, 4 free providers, and 50 requests/day on the free plan.
- OpenRouter DeepSeek V4 Pro is not free: listed price is `$0.435/M` input and `$0.87/M` output.
- Local OpenCode model inventory exposes verified free candidates:
  - `opencode/deepseek-v4-flash-free`
  - `opencode/nemotron-3-super-free`
  - `opencode/mimo-v2.5-free`
- All three free candidates returned a successful probe with `cost: 0`.

## Active Configuration

| Agent lane | Adapter | Model | Cost policy |
| --- | --- | --- | --- |
| CEO / CTO / FoundingEngineer | `opencode_local` | `opencode/deepseek-v4-flash-free` | Primary free cloud |
| Cheap profile for high agents | `opencode_local` | `opencode/deepseek-v4-flash-free` | Same free cloud, avoids paid/unsupported mini fallback |
| CMO / UXDesigner / UXDesigner 2 / QAWorker | `ollama_local` | `gemma4-agent:e4b` | Local fallback / low-cost work |
| KimiWorker | `opencode_local` | `opencode/kimi-k2.6` | Paused until payment or a local Kimi model exists |

## Escalation Ladder

1. Default: `opencode/deepseek-v4-flash-free`
2. Local fallback: `ollama_local` + `gemma4-agent:e4b`
3. Paid high-difficulty cloud: `nvidia/deepseek-ai/deepseek-v4-pro`
4. Future paid best-value cloud: OpenRouter route after API key setup and provider price comparison

## Known Limitation

Paperclip does not currently perform automatic cross-adapter failover from `opencode_local` to `ollama_local` inside one run. Local fallback is implemented as a separate worker lane unless a dedicated failover feature is added.
