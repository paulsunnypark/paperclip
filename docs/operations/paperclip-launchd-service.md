# Paperclip launchd Service

This local Paperclip instance is operated as a macOS user service.

## Access URLs

- Local gateway: `http://127.0.0.1:3100`
- Tailscale: `http://100.71.248.32:3100`

## Install or Refresh

```sh
scripts/install-paperclip-launchd.sh
```

The installer stops any manual `pnpm dev` runner, writes the LaunchAgent plist, loads it, and starts Paperclip.

## Status

```sh
launchctl print gui/$(id -u)/com.${USER}.paperclip
lsof -nP -iTCP:3100 -sTCP:LISTEN
curl -fsS http://127.0.0.1:3100/api/health
curl -fsS http://100.71.248.32:3100/api/health
```

## Logs

```sh
tail -f ~/.paperclip/instances/default/logs/launchd.out.log
tail -f ~/.paperclip/instances/default/logs/launchd.err.log
tail -f ~/.paperclip/instances/default/logs/server.log
```

## Restart

```sh
launchctl kickstart -k gui/$(id -u)/com.${USER}.paperclip
```

## Stop and Remove

```sh
scripts/uninstall-paperclip-launchd.sh
```

## OpenRouter Key

Use the interactive helper. Input is hidden, the key file is set to mode `0600`, and Paperclip restarts automatically:

```sh
scripts/configure-paperclip-openrouter-key.sh
```

The runner reads `~/.paperclip/instances/default/secrets/service.env`. The adapter UI intentionally has no plaintext API key field.

At startup it creates a persistent, random `PAPERCLIP_AGENT_JWT_SECRET` in that file when missing. Existing values are retained, so normal restarts do not invalidate agent credentials. The repository `.env` and service secret file are restricted to mode `0600`.

Without this key, cloud-first agents immediately use the local Bonsai fallback. Local-first agents continue normally; only their DeepSeek recovery route is unavailable.

## Model Routes

- High-difficulty agents: OpenRouter `deepseek/deepseek-v4-pro` then local Bonsai.
- QA, summary, and repetitive agents: local `Ternary-Bonsai-27B-Q2_0.gguf` then DeepSeek.
- Bonsai endpoint: `http://127.0.0.1:18767/v1`.
- Bonsai service: `com.${USER}.bonsai-llama-server`.

## Notes

- The service runs `pnpm dev:once -- --bind lan`.
- `--bind lan` binds to `0.0.0.0:3100`, which allows both loopback and Tailscale access.
- The runner detects the current Tailscale IPv4 with `tailscale ip -4`. If Tailscale is unavailable, it uses localhost without retaining a stale address.
- Repository path, pnpm path, instance root, and Tailscale binary can be overridden with `PAPERCLIP_REPO_ROOT`, `PAPERCLIP_PNPM_BIN`, `PAPERCLIP_INSTANCE_ROOT`, and `PAPERCLIP_TAILSCALE_BIN`.
- Portal and homepage UI links are generated from the detected public host. Set `PAPERCLIP_VOICE_URL` only when the voice service is running; otherwise Paperclip hides the voice link.
- The deployment mode remains authenticated/private.
