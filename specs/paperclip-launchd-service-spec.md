# Paperclip launchd Service Spec

## Goal

Run the local Paperclip instance as a persistent macOS user service so it can serve as a long-running agent platform.

## Requirements

- Start automatically when the user session loads.
- Restart automatically if the Paperclip process exits.
- Keep both local gateway and Tailscale access working:
  - `http://127.0.0.1:3100`
  - `http://100.71.248.32:3100`
- Preserve authenticated/private deployment mode.
- Preserve existing embedded PostgreSQL data under `~/.paperclip/instances/default/db`.
- Preserve external adapter loading, including `ollama_local`.
- Write launchd stdout/stderr logs under `~/.paperclip/instances/default/logs`.

## Runtime Model

```mermaid
stateDiagram-v2
  [*] --> LaunchdLoaded
  LaunchdLoaded --> Starting: RunAtLoad or KeepAlive restart
  Starting --> PaperclipReady: health OK on 127.0.0.1 and Tailscale
  PaperclipReady --> Restarting: process exits
  Restarting --> Starting: launchd KeepAlive
  PaperclipReady --> Stopped: operator unloads service
  Stopped --> [*]
```

## Interface

- Service label: `com.${USER}.paperclip`
- Runner: `scripts/paperclip-service-run.sh`
- Installer: `scripts/install-paperclip-launchd.sh`
- Uninstaller: `scripts/uninstall-paperclip-launchd.sh`
- launchd plist path: `~/Library/LaunchAgents/com.${USER}.paperclip.plist`

## Environment

The runner sets:

- `PAPERCLIP_ALLOWED_HOSTNAMES=<tailscale-ip>,127.0.0.1,localhost`
- `PAPERCLIP_PUBLIC_URL=http://<tailscale-ip>:3100`
- `PAPERCLIP_AUTH_PUBLIC_BASE_URL=http://<tailscale-ip>:3100`
- `BETTER_AUTH_URL=http://<tailscale-ip>:3100`
- `BETTER_AUTH_BASE_URL=http://<tailscale-ip>:3100`

The Tailscale IP is detected with `tailscale ip -4`; it falls back to loopback when Tailscale is unavailable. Operators can set `PAPERCLIP_TAILSCALE_IP` when a fixed address is required.

## Implementation Steps

1. Add a durable runner script that starts `pnpm dev:once -- --bind lan`.
2. Add an installer that stops any manual dev runner, writes the launchd plist, loads it, and kickstarts it.
3. Add an uninstaller for clean rollback.
4. Add operator documentation.
5. Verify health on both access URLs.

## Risks

- `launchd` inherits a minimal shell environment, so the runner must set `PATH` explicitly.
- If Tailscale is down at boot, Paperclip remains available on loopback. Operators can override with `PAPERCLIP_TAILSCALE_IP` after confirming the address.
- Dev-source execution uses `tsx`; this matches the current local fork workflow but depends on installed node modules.
