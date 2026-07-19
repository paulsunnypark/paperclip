# DeepSeek V4 Pro / Bonsai 27B Failover Spec

Date: 2026-07-19
Status: Implemented and active

## 1. State Machine

```mermaid
stateDiagram-v2
  [*] --> SelectLane
  SelectLane --> CloudPrimary: executive / architecture / hard development
  SelectLane --> LocalPrimary: QA / summary / repetitive work
  CloudPrimary --> Completed: DeepSeek succeeds
  CloudPrimary --> LocalFallback: provider error / network error / timeout
  LocalFallback --> Completed: Bonsai succeeds
  LocalFallback --> Failed: Bonsai unavailable or times out
  LocalPrimary --> Completed: Bonsai succeeds
  LocalPrimary --> CloudFallback: Bonsai error / network error / timeout
  CloudFallback --> Completed: DeepSeek succeeds
  CloudFallback --> Failed: key missing or provider unavailable
```

## 2. Goal

Paperclip HAHA agents use the most reliable model for difficult work while retaining a local, no-token-cost recovery path.

## 3. Verified Runtime

- Cloud model: OpenRouter `deepseek/deepseek-v4-pro`.
- Cloud endpoint: `https://openrouter.ai/api/v1`.
- Local model: `Ternary-Bonsai-27B-Q2_0.gguf`.
- Local endpoint: `http://127.0.0.1:18767/v1`.
- Local runtime: persistent `com.${USER}.bonsai-llama-server` launchd service.
- Hardware: Apple M4 Mac mini, 32GB memory.
- Bonsai direct smoke result: exact instruction response in about 4.3 seconds, about 11.9 generated tokens/second.
- Built adapter failover smoke result: `BONSAI_FALLBACK_OK` through `openai_compat_local` when the OpenRouter key is absent.
- OpenRouter adapter smoke result: `DEEPSEEK_OPENROUTER_OK` from `deepseek/deepseek-v4-pro` without fallback.
- Paperclip health: both `127.0.0.1:3100` and `100.71.248.32:3100` return authenticated-mode `ok`.

## 4. Routing Policy

| Lane | Primary | Fallback |
| --- | --- | --- |
| CEO / CTO / FoundingEngineer / DeepseekWorker | OpenRouter DeepSeek V4 Pro | Local Bonsai 27B |
| CMO / QAWorker / UXDesigner / UXDesigner 2 | Local Bonsai 27B | OpenRouter DeepSeek V4 Pro |
| `cheap` model profile | Local Bonsai 27B | OpenRouter DeepSeek V4 Pro |

The local adapter is a completion bridge. It does not gain shell or file-editing tools by changing the model.

## 5. Configuration Contract

### Cloud primary

```json
{
  "apiFormat": "openai",
  "baseUrl": "https://openrouter.ai/api/v1",
  "model": "deepseek/deepseek-v4-pro",
  "fallbackBaseUrl": "http://127.0.0.1:18767/v1",
  "fallbackModel": "Ternary-Bonsai-27B-Q2_0.gguf"
}
```

### Local primary

```json
{
  "apiFormat": "openai",
  "baseUrl": "http://127.0.0.1:18767/v1",
  "model": "Ternary-Bonsai-27B-Q2_0.gguf",
  "fallbackBaseUrl": "https://openrouter.ai/api/v1",
  "fallbackModel": "deepseek/deepseek-v4-pro"
}
```

## 6. Secret Policy

- `OPENROUTER_API_KEY` is the only supported OpenRouter credential input.
- The adapter configuration UI does not store `apiKey` or `fallbackApiKey` plaintext fields.
- The launchd service loads the key from `~/.paperclip/instances/default/secrets/service.env`.
- The secret file must have mode `0600` and must never be committed.
- Logs and result JSON must never contain the key.

## 7. Failure Rules

- Fallback runs on HTTP errors, provider errors, network errors, empty responses, and timeout.
- Primary and fallback use separate timeout controllers. A primary timeout must not cancel the fallback request.
- Only one fallback attempt is made per adapter run.
- The original primary error is returned if fallback also fails.
- A missing OpenRouter key is a warning when local Bonsai is usable, and a failure when no usable local route exists.

## 8. Environment Test

The adapter environment test must:

1. Identify whether the primary endpoint is Ollama, local OpenAI-compatible, or remote OpenAI-compatible.
2. Verify local model inventory through `/api/tags` or `/v1/models`.
3. Verify that `OPENROUTER_API_KEY` exists for a remote route without exposing it.
4. Test the configured local fallback independently from the remote primary.
5. Return `warn` rather than `fail` when DeepSeek is unavailable but Bonsai is ready.

## 9. Acceptance Criteria

- Default adapter profile is cloud-first DeepSeek with Bonsai fallback.
- Cheap profile is Bonsai-first with DeepSeek fallback.
- HAHA agents are assigned according to the routing table.
- Cloud failure, cloud timeout, local failure, and fallback failure tests pass.
- Local Bonsai smoke test passes against the live endpoint.
- No plaintext OpenRouter key exists in tracked files or adapter config.
- Adapter typecheck, tests, server typecheck, and relevant recovery tests pass.

## 10. Rollback

- Revert HAHA agent `adapterConfig` to the previous model route.
- Keep `ollama_local` type unchanged for stored configuration compatibility.
- Disable cloud routing by removing `OPENROUTER_API_KEY`; local-first agents continue on Bonsai.
- If Bonsai is unavailable, stop automatic heartbeats and restore the previous installed Ollama model profile.
