# Paperclip Fork CI and Operations Documentation Spec

## Goal

Add a low-cost GitHub Actions pipeline for the operator fork and publish one clear operating guide that explains where Paperclip is most effective.

## Scope

- Run CI automatically on `master` and `codex/**` pushes in the fork.
- Keep the upstream pull-request workflow unchanged.
- Validate secrets policy, types, tests, and production builds without calling paid AI APIs.
- Document the CI flow, model routing, recovery path, and effective HAHA work patterns.
- Mirror the durable operating knowledge into the Obsidian `금고1` vault.

## Non-goals

- No deployment to production hosting.
- No pull request to upstream Paperclip.
- No model API key in GitHub Actions.
- No scheduled AI-agent run from CI.

## State Model

```mermaid
stateDiagram-v2
  [*] --> LocalChange
  LocalChange --> Pushed: git push
  Pushed --> Installing: workflow starts
  Installing --> StaticChecks: frozen install succeeds
  StaticChecks --> Tests: token and type checks pass
  Tests --> Build: test suite passes
  Build --> Verified: build passes
  Installing --> Failed: dependency failure
  StaticChecks --> Failed: policy or type failure
  Tests --> Failed: regression
  Build --> Failed: packaging failure
  Failed --> LocalChange: fix and repush
  Verified --> [*]
```

## CI Contract

| Item | Contract |
| --- | --- |
| Workflow | `.github/workflows/fork-ci.yml` |
| Trigger | push to `master` or `codex/**`; manual dispatch |
| Runtime | Ubuntu, Node.js 24, pnpm 9.15.4 |
| Install | `pnpm install --frozen-lockfile` |
| Policy | scan tracked files for provider API key and private-key patterns |
| Types | `pnpm typecheck` |
| Tests | `pnpm test:run` |
| Build | `pnpm build` |
| Secrets | none |
| Concurrency | cancel older run for the same ref |

## Implementation Order

1. Add the fork workflow without modifying upstream PR policy.
2. Add the easy operating guide and worklog.
3. Write the matching Obsidian project note.
4. Validate YAML, diff hygiene, types, tests, and build.
5. Selectively stage coherent changes, scan for secrets, commit, and push.
6. Confirm the GitHub Actions run succeeds.

## Risks and Controls

- **CI minutes:** use one sequential job and cancel superseded runs.
- **Secret exposure:** make no external model calls and require no repository secrets.
- **Fork/upstream drift:** keep this policy in a separate fork workflow.
- **Long monorepo runtime:** set a 45-minute hard timeout and retain dependency caching.
- **Dirty worktree:** stage an explicit file list and leave `.serena/` and historical unrelated reports out.

## Acceptance Criteria

- The workflow parses and appears in the pushed branch.
- A push to the current `codex/**` branch starts CI.
- Frozen install, token scan, typecheck, full tests, and build pass locally or remotely.
- The operating guide explains the checks and gives practical HAHA task templates.
- The Obsidian note has valid frontmatter and links back to repository artifacts.
- No secret file or API key is committed.
