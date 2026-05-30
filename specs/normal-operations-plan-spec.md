# Normal Operations Plan Spec

Date: 2026-05-30
Status: Draft operating plan
Owner: Archi

## Purpose

Define the work needed to run Paperclip reliably as a local-first, cloud-ready
control plane for AI-agent companies.

This is an analysis artifact only. No production code changes are included.

## Current Baseline

Paperclip is a TypeScript monorepo with these main surfaces:

- `server/`: Express API, auth, scheduler, heartbeats, adapters, plugins, storage
- `ui/`: React + Vite board UI
- `packages/db/`: Drizzle schema, migrations, PostgreSQL clients
- `packages/shared/`: shared constants, validators, types, network binding logic
- `packages/adapters/`: built-in local and gateway adapters
- `packages/plugins/`: plugin SDK, runtime examples, plugin scaffold
- `cli/`: onboarding, doctor, run, control-plane commands, worktree helpers

Operational defaults are mature enough for local use:

- `pnpm dev` starts API and UI on the same origin.
- `DATABASE_URL` unset uses embedded PostgreSQL under the Paperclip instance root.
- `local_disk` storage and `local_encrypted` secrets are the local defaults.
- `local_trusted` is loopback-only and has no human login friction.
- `authenticated/private` supports LAN/Tailscale/private-network use.
- `authenticated/public` requires explicit public URL and real PostgreSQL.
- Startup reconciles orphaned runs, queued work, scheduled retries, issue liveness,
  active-run watchdog state, productivity reviews, plugin workers, and runtime services.

## Observed Verification

Commands run:

- `pnpm dev:list`: passed under escalated sandbox; no dev services registered.
- `pnpm test`: failed under default sandbox due `tsx` IPC `EPERM`; rerun under
  escalated sandbox.
- `pnpm test` under escalated sandbox: failed with two environment-dependent tests.

Failed tests:

- `cli/src/__tests__/network-bind.test.ts`
- `cli/src/__tests__/onboard.test.ts`

Both failures expected loopback when no Tailscale address is available, but this
machine detected `100.71.248.32`. The tests delete `PAPERCLIP_TAILNET_BIND_HOST`
but still allow `tailscale ip -4` detection. That makes local test results depend
on host Tailscale state.

Other warnings observed:

- repeated `--localstorage-file` warning in UI tests
- React `act(...)` warnings in search/scheduled retry tests
- Radix dialog accessibility warning in routines test
- React unknown prop warnings for issue quicklook props

## Operating State Machine

```mermaid
stateDiagram-v2
  [*] --> Install
  Install --> Onboard
  Onboard --> Configured
  Configured --> Start
  Start --> Healthy: migrations ok, DB reachable, auth ready
  Start --> Blocked: stale schema, invalid bind, missing public URL, DB unreachable
  Healthy --> Running
  Running --> Degraded: adapter auth missing, quota exhausted, plugin failed, backup failed
  Degraded --> Running: operator fixes dependency or config
  Running --> Maintenance: upgrade, migration, backup, plugin install
  Maintenance --> Healthy: verify checks pass
  Running --> Recovery: orphaned runs or stale locks found
  Recovery --> Running: reconciliation completed
  Blocked --> Configured: config or dependency repaired
```

## Target Operating Model

### Local Developer

- Use Node 24 or an explicitly supported Node 20+ version.
- Use pnpm 9.15.4.
- Run `pnpm dev` or `pnpm dev --bind tailnet`.
- Use embedded PostgreSQL unless testing external database behavior.
- Use `pnpm dev:list` and `pnpm dev:stop` for managed dev runner state.
- Use `pnpm test` for cheap baseline verification.

### Private Operator

- Run `authenticated/private` for LAN or Tailscale access.
- Set `PAPERCLIP_PUBLIC_URL` when browser/auth URLs must be stable.
- Back up the full instance root, not only PostgreSQL.
- Store model/provider keys through secrets surfaces or instance env, not inline
  agent/project config values.
- Use health endpoint and board settings to monitor bootstrap status, auth, DB,
  backup, and dev-server state.

### Public/Cloud Operator

- Run `authenticated/public`.
- Use external PostgreSQL via `DATABASE_URL`.
- Set explicit public URL/auth base URL.
- Use S3-compatible object storage for uploaded assets.
- Use managed secret provider where available; otherwise secure local encrypted key
  backup separately.
- Put the Node server behind a reverse proxy; prefer loopback bind.
- Treat adapter CLI auth and API keys as explicit deployment dependencies.

## Work Plan

### P0 - Establish Reproducible Baseline

1. Pin and document the supported local Node version used by CI.
2. Make tailnet tests deterministic by mocking Tailscale detection or disabling
   real `tailscale ip -4` lookup in tests unless explicitly enabled.
3. Add an operator smoke checklist:
   - `pnpm dev:list`
   - `pnpm test`
   - `pnpm -r typecheck`
   - `pnpm build`
   - `curl /api/health`
4. Document sandbox caveat: `tsx` may need non-sandbox IPC permissions on macOS.

### P1 - Stabilize Local Operations

1. Verify one-command `pnpm paperclipai run` from a clean `--data-dir`.
2. Verify embedded PostgreSQL first boot, restart, backup, and manual migration.
3. Verify `local_trusted` refuses non-loopback bind.
4. Verify `authenticated/private` onboarding, bootstrap invite, and board claim.
5. Verify adapter prerequisites for Codex, Claude, OpenCode, Gemini, Cursor, Pi,
   and OpenClaw gateway.

### P2 - Production Readiness

1. Build a minimal production runbook for `authenticated/public`.
2. Define required environment variables for DB, auth, storage, secrets, and model
   provider credentials.
3. Add backup and restore drill documentation:
   - database dump
   - storage files
   - local encrypted secrets master key
   - workspaces if execution continuity matters
4. Verify Docker quickstart and full-stack Compose paths.
5. Verify health endpoint behavior with unauthenticated and authenticated actors.

### P3 - Observability And Incident Response

1. Standardize log locations for local, Docker, and hosted deployments.
2. Document common degraded states:
   - adapter CLI missing
   - model auth missing
   - quota/rate limit
   - stale migrations
   - plugin worker load failure
   - orphaned heartbeat run
   - stuck runtime service
3. Add runbook steps for `dev:stop`, process cleanup, database backup, restore,
   and board claim recovery.
4. Decide whether warnings from UI tests are acceptable noise or tracked quality
   debt.

## Risks

- Host-dependent tests can hide real regressions and break local confidence.
- Production/public mode has more moving parts than local defaults: auth URL,
  database, reverse proxy, storage, secrets, and adapter credentials.
- Backing up only PostgreSQL is insufficient because uploaded assets, workspace
  files, and local secrets key live outside the DB.
- Local adapter operations depend on external CLIs and provider quotas.
- Current worktree contains an unrelated modification in
  `server/src/services/productivity-review.ts`; operations analysis did not modify
  or revert it.

## Immediate Recommendation

Fix deterministic Tailscale tests first. Then run the full PR-ready gate:

```sh
pnpm -r typecheck
pnpm test:run
pnpm build
```

After that, validate runtime by starting `pnpm dev`, checking `/api/health`, and
creating one local company/agent/issue heartbeat loop.
