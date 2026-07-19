# Paperclip Performance Improvement Spec

Status: Archi plan, implementation not started
Date: 2026-06-07
Scope: server, db, realtime, runtime service, storage

## 1. Objective

Paperclip의 보드 응답성, agent 실행 가시성, 동시 실행 안정성을 높인다. 목표는 단순한 마이크로 최적화가 아니라 다음 사용자 체감 지표를 개선하는 것이다.

- Issues/Inbox/Dashboard 초기 로드 지연 감소
- authenticated/cloud 배포에서 요청당 DB round-trip 감소
- 장시간 agent 실행 중 서버 이벤트 루프 블로킹과 메모리 누적 위험 감소
- WebSocket fan-out과 DB pool 병목 완화
- 대용량 파일/스토리지 실패의 운영 리스크 감소

구현 전제: 기존 TypeScript/Express/Drizzle/Postgres/React 구조를 유지한다. V1의 핵심 불변식인 company scoping, single-assignee issue, atomic checkout, activity logging, budget hard stop은 변경하지 않는다.

## 2. Source Analysis Review

첨부 분석은 방향성은 타당하지만, 일부 항목은 현재 코드 기준으로 표현과 우선순위를 조정해야 한다.

| Item | Verdict | Evidence | Plan Adjustment |
|---|---|---|---|
| 인증 미들웨어 DB round-trip 과다 | Partially confirmed | `server/src/middleware/auth.ts`는 `local_trusted`에서 DB를 거의 타지 않는다. 하지만 `authenticated` session, board key, agent key, cloud tenant 경로는 반복 조회/쓰기 비용이 있다. | "모든 요청 10회"가 아니라 "authenticated/cloud/token 경로 최적화"로 정의한다. |
| Cloud tenant 요청마다 4회 upsert | Confirmed | `resolveCloudTenantActor()`가 auth user, role, company, membership을 매 요청 upsert한다. | 가장 먼저 TTL 캐시와 provisioning-on-change 전략을 설계한다. |
| Issues 목록 API 다중 조회 | Confirmed | `list()`가 base page 이후 labels, active run, comment/read/activity, blocker/productivity/inbox attention을 별도 조회한다. 일부는 조건부다. | 단번에 CQRS로 가지 않고, 계측 -> 부분 통합 -> read model 순서로 진행한다. |
| workspace-runtime 동기 I/O | Confirmed with nuance | `readFileSync`, `existsSync`, `readdirSync`가 workspace link 검사 경로에 있다. 호출 지점은 runtime 준비/서비스 시작 경로다. | async 전환과 per-root 캐시를 함께 설계한다. |
| WebSocket stringify N회 | Confirmed | `live-events-ws.ts`에서 client callback마다 `JSON.stringify(event)`를 수행한다. | event bus 레벨에서 serialized payload를 공유한다. |
| Agent cycle N+1 query | Confirmed | `assertNoCycle()`가 `getById()`를 반복 호출하고, `getById()`는 spend hydration도 수행한다. | recursive CTE 또는 lean parent-chain query로 교체한다. |
| Agent list pagination 없음 | Confirmed | `agentService.list()`는 company agents 전체를 반환한다. | API 호환을 유지하며 limit/offset/search 옵션을 추가한다. |
| DB pool max 기본 10 | Confirmed by default behavior | `createDb()`는 `postgres(url)` 기본값을 쓴다. | env 기반 pool config와 local/prod 기본값을 분리한다. |
| DB index missing | Partially confirmed | 기본 인덱스와 trigram 인덱스는 이미 있다. `agents(companyId,name)`은 없다. `issues(companyId,hiddenAt,status)`는 없다. | 실제 query plan 기반으로 보강한다. "누락"이 아니라 "조회 패턴 맞춤 인덱스"다. |
| runtime Map unbounded | Partially confirmed | Map은 있고 release/stop 경로도 있다. 하지만 orphan/adopted/stopped record eviction 정책은 명시적이지 않다. | lifecycle invariant와 janitor를 추가한다. |
| S3 multipart/retry | Confirmed | `PutObjectCommand`, default `S3Client` config를 사용한다. | 파일 크기 임계값, retry config, multipart helper 도입을 별도 storage hardening으로 둔다. |

## 3. Requirements

### Functional Requirements

1. Auth middleware는 deployment mode별로 동일한 actor 결과를 유지해야 한다.
2. Cloud tenant provisioning은 첫 요청 또는 tenant header 변경 시에만 DB write를 수행해야 한다.
3. Board/agent/tenant auth cache는 revoke, role change, membership change를 안전하게 반영해야 한다.
4. Issues list API의 응답 shape는 기존 UI와 호환되어야 한다.
5. Issues list 보조 정보는 필요한 view에서만 계산되어야 한다.
6. Agent org cycle 검사는 company boundary를 보존해야 한다.
7. Runtime service registry는 active lease와 idle service를 구분해 제거 가능해야 한다.
8. WebSocket live events는 기존 subscription semantics를 유지해야 한다.
9. DB pool 설정은 환경변수로 조정 가능해야 하며, 기존 기본 동작을 깨지 않아야 한다.
10. S3 업로드는 기존 provider interface를 유지해야 한다.

### Non-Functional Requirements

- Auth hot path p95 DB query count: token/session 경로 0-2회 목표
- Issues list p95: 현재 대비 30% 이상 감소를 1차 목표로 설정
- WebSocket event stringify count: event당 company room 기준 1회
- Runtime service in-memory registry: idle TTL과 max records 정책 보유
- All DB changes: migration + rollback note + targeted query plan evidence

## 4. Architecture State Machine

```mermaid
stateDiagram-v2
    [*] --> BaselineMeasured
    BaselineMeasured --> AuthCacheEnabled: auth metrics confirm hot path
    AuthCacheEnabled --> IssueListSlimmed: actor semantics verified
    IssueListSlimmed --> QueryPlanIndexed: list query metrics collected
    QueryPlanIndexed --> RuntimeAsyncHardened: DB plans stable
    RuntimeAsyncHardened --> RealtimeOptimized: runtime tests pass
    RealtimeOptimized --> StoragePoolHardened: websocket regression pass
    StoragePoolHardened --> RolloutReady: full verification pass
    RolloutReady --> [*]

    AuthCacheEnabled --> BaselineMeasured: cache invalidation defect
    IssueListSlimmed --> BaselineMeasured: response contract regression
    QueryPlanIndexed --> IssueListSlimmed: index bloat or plan regression
    RuntimeAsyncHardened --> QueryPlanIndexed: runtime lifecycle regression
```

## 5. Implementation Workstreams

### WS0: Baseline Instrumentation

Purpose: 추정이 아니라 측정 기반으로 우선순위를 고정한다.

Tasks:
- Add optional per-request DB query count/timing instrumentation around Drizzle/postgres client in dev/test mode.
- Add route timing logs for `/api/issues`, `/api/agents`, auth middleware, and websocket broadcast counts.
- Add synthetic fixtures or seed script for medium company: 100 agents, 2,000 issues, labels, comments, blockers, active runs.
- Capture baseline in `reports/<ts>-performance-baseline.html`.

Acceptance:
- No production log spam by default.
- Baseline report includes query count, p50/p95 route latency, and fixture size.

Tests:
- Unit test instrumentation disabled by default.
- Smoke test server starts without metrics env.

### WS1: Auth Hot Path Optimization

Purpose: authenticated/cloud/token 경로의 반복 DB 조회와 write-on-read를 줄인다.

Design:
- Add `server/src/services/auth-cache.ts`.
- Use small in-memory TTL caches first. Redis는 cloud scale 이후 option으로 둔다.
- Cache keys:
  - `sessionActor:<sessionUserId>`
  - `boardKey:<sha256(token)>`
  - `agentKey:<sha256(token)>`
  - `agentJwt:<agentId>:<companyId>:<statusVersion?>`
  - `cloudTenant:<stackId>:<userId>:<role>:<companyId>`
- Add explicit invalidation hooks in board key revoke/update, company membership mutation, agent status update, API key revoke.
- Replace per-request `lastUsedAt` update with throttled touch, e.g. only if older than 5 minutes.
- For cloud tenant, cache successful provisioning for a short TTL and only upsert again if header fingerprint changes.

Risks:
- Stale auth grants are security-sensitive. TTL should be short initially, e.g. 30-60 seconds.
- Revocation must invalidate immediately where mutation occurs in-process.

Acceptance:
- `local_trusted` behavior unchanged.
- Board key and agent key revoke tests prove cache invalidation.
- Cloud tenant request after first hit does not execute four upserts inside TTL.

### WS2: Issues List Read Path Optimization

Purpose: Issues/Inbox/Dashboard page load를 줄인다.

Design:
- Split `server/src/services/issues.ts` read helpers into `issue-list-read-model.ts` without behavior changes first.
- Add a `listMode` or internal option set:
  - `compact`: base fields + labels + active run only
  - `board`: compact + last activity + user context
  - `blocked`: board + blockers + blocked inbox attention
  - `review`: board + productivity review
- Push optional calculations behind explicit route/UI needs.
- Combine comment/read/activity stats into a single query per issue chunk where safe.
- Avoid full-company graph loading in blocked inbox attention for non-blocked modes.
- Defer CQRS table until after query plan evidence. If still slow, introduce `issue_list_snapshots` or materialized read model maintained by mutation hooks.

Indexes to evaluate with EXPLAIN:
- `issues(company_id, hidden_at, status, updated_at desc)`
- Partial open issue index where `hidden_at is null and status not in ('done','cancelled')`
- `agents(company_id, name)` only if shortname/search path justifies it
- Existing trigram indexes should be retained, not duplicated.

Acceptance:
- Existing `/api/issues` response contract preserved.
- Query count reduced for default issue list.
- Tests cover label, unread, blocker, productivity review, and search modes.

### WS3: Runtime Service I/O and Registry Hardening

Purpose: agent runs and preview/runtime services under load에서 event loop blocking과 memory drift를 줄인다.

Design:
- Convert workspace root/package discovery helpers to async `fs.promises`.
- Add per-workspace-root package discovery cache with mtime/fingerprint invalidation.
- Define runtime registry lifecycle:
  - `starting`
  - `running`
  - `leased`
  - `idle`
  - `stopping`
  - `stopped`
  - `evicted`
- Add janitor interval for stopped/failed records, stale leases, and oversized map guard.
- Persist enough DB state to reconstruct active local services after restart.

Acceptance:
- Existing workspace-runtime tests pass.
- New tests prove idle eviction and stale lease cleanup.
- Synchronous filesystem calls removed from recursive discovery path.

### WS4: Realtime Broadcast Optimization

Purpose: 많은 board client가 붙어도 동일 이벤트 직렬화 비용을 반복하지 않는다.

Design:
- Move serialization to event publisher or company room dispatcher.
- Subscription callback receives `{ event, serialized }` or only serialized payload plus parsed event for local handlers.
- Preserve current event type validation.

Acceptance:
- For N sockets, JSON serialization count is 1 per event per company room.
- Existing websocket tests pass.

### WS5: Agent Service Scaling

Purpose: agent org와 list 경로의 선형 DB 비용을 줄인다.

Design:
- Replace `assertNoCycle()` with a lean recursive CTE that selects only `id`, `reports_to`, `company_id`.
- Avoid spend hydration in cycle checking.
- Add optional pagination to `agentService.list(companyId, { limit, offset, includeTerminated })`.
- Keep existing API default compatible, but UI should request bounded lists where possible.
- Optimize deduplicateAgentName by precomputing normalized shortname Set.

Acceptance:
- Cycle creation still rejected.
- Cross-company manager still rejected.
- Agent list supports bounded query without breaking current callers.

### WS6: DB Pool and Index Tuning

Purpose: 운영 배포에서 동시 요청, websocket, background jobs가 DB pool 10에 막히지 않게 한다.

Design:
- Add env variables:
  - `PAPERCLIP_DB_POOL_MAX`
  - `PAPERCLIP_DB_IDLE_TIMEOUT_SECONDS`
  - `PAPERCLIP_DB_CONNECT_TIMEOUT_SECONDS`
- In local embedded mode keep conservative default.
- In external Postgres mode default to 20 unless env overrides.
- Add query-plan based migrations only after WS0/WS2 baseline.

Acceptance:
- Invalid env values fail clearly or fall back with warning.
- DB client tests cover config parsing.

### WS7: S3 Storage Hardening

Purpose: cloud/object storage mode에서 대용량 upload와 transient failure 안정성을 높인다.

Design:
- Configure AWS SDK retry strategy/max attempts from env.
- Introduce multipart upload for streams/files above threshold, using `@aws-sdk/lib-storage` if dependency policy permits.
- Add content-length threshold checks and clear error messages.
- Keep `StorageProvider` interface stable.

Acceptance:
- Existing storage tests pass.
- New tests mock multipart threshold and retry config.

## 6. Delivery Order

1. WS0 baseline instrumentation
2. WS1 auth cache and throttled touch
3. WS4 websocket serialization optimization
4. WS5 agent cycle/list scaling
5. WS2 issue list mode split and query consolidation
6. WS6 DB pool config and measured indexes
7. WS3 runtime async/registry hardening
8. WS7 S3 hardening

Rationale:
- WS1/WS4/WS5 are relatively low blast radius with high confidence.
- WS2 is high impact but high risk; it needs measurements and contract tests first.
- WS3 touches long-running execution behavior, so it should follow smaller wins.
- WS7 is important for cloud but not the main cause of current board latency.

## 7. Verification Plan

Targeted checks per workstream:

- Auth: `pnpm --filter server test -- auth` or matching Vitest subset
- Issues: issue service tests plus API route tests for list modes
- Runtime: `server/src/__tests__/workspace-runtime.test.ts`
- WebSocket: live event websocket tests or new focused test
- DB: migration generation and `pnpm -r typecheck`
- Full PR-ready gate: `pnpm -r typecheck`, `pnpm test:run`, `pnpm build`

Performance evidence:

- Before/after query count for `/api/issues`
- Before/after route latency on seeded company
- Before/after websocket serialization counter
- Before/after auth DB query count for board key, agent key, session, cloud tenant

## 8. Open Decisions

1. Cache backend: start with process-local LRU/TTL, or introduce Redis-compatible cache now?
   - Recommendation: process-local first. Current V1 deployment is server-process centric.
2. Issue read model: incremental query consolidation first, or CQRS table now?
   - Recommendation: consolidate first. CQRS adds invalidation complexity.
3. Agent list pagination: preserve unbounded default or enforce default limit?
   - Recommendation: preserve API compatibility, update UI to bounded requests.
4. S3 multipart dependency: add `@aws-sdk/lib-storage` or implement manually?
   - Recommendation: use official helper if package policy allows.

## 9. Definition of Done

- Baseline and after reports exist.
- Each workstream has targeted tests.
- DB migrations are generated only for measured index/config changes.
- No V1 invariants are weakened.
- Docs mention new env variables and rollout notes.
- PR description includes performance evidence and rollback posture.
