# Paperclip Current Work Completion Plan

## 1. State Machine

```mermaid
stateDiagram-v2
    [*] --> Inventory
    Inventory --> Decisions: 변경 범위와 운영 정책 확정
    Decisions --> AdapterReady: 모델·보안 정책 확정
    Decisions --> RecoveryReady: 복구 규칙 확정
    Decisions --> OperationsReady: 접속·서비스 정책 확정
    AdapterReady --> Integrated
    RecoveryReady --> Integrated
    OperationsReady --> Integrated
    Integrated --> VoiceE2E: 핵심 플랫폼 검증 통과
    VoiceE2E --> ReleaseCandidate: 실제 Paperclip 연동 통과
    ReleaseCandidate --> Operational: 전체 검증·문서·롤백 준비
    AdapterReady --> Decisions: 설정 또는 보안 실패
    RecoveryReady --> Decisions: 상태 머신 회귀
    OperationsReady --> Decisions: 재부팅·원격 접속 실패
    VoiceE2E --> Integrated: 인증·브라우저 E2E 실패
```

## 2. 목적

현재 작업 트리에 혼재한 모델 어댑터, 실행 복구, 상시 서비스, UI 링크, 음성 인터페이스 작업을 독립적으로 검증·배포·롤백 가능한 단위로 완성한다.

완료 기준은 기능 존재가 아니다. 다음 조건을 모두 만족해야 한다.

- 비밀값이 코드와 일반 설정 필드에 평문으로 저장되지 않는다.
- 사용자 경로, localhost 포트, Tailscale 주소가 제품 코드에 고정되지 않는다.
- 실행 복구 규칙이 중복 실행과 무한 재시도를 만들지 않는다.
- 모델 기본값과 폴백 정책이 운영 의도와 문서에서 일치한다.
- 음성 인터페이스가 실제 Paperclip 임원 에이전트와 인증된 E2E를 통과한다.
- 변경이 리뷰 가능한 커밋으로 분리되고 전체 검증을 통과한다.

## 3. 현재 상태

| 작업 흐름 | 현재 상태 | 확인된 강점 | 남은 문제 |
|---|---|---|---|
| Ollama Local 어댑터 | 기능 구현·단위 테스트 통과 | OpenAI 호환 호출, OpenRouter 폴백, 출력 예산, 연속 생성 구현 | 기본 모델이 기존 운영 의도와 다름, API 키가 일반 텍스트 필드, 로컬·원격 책임 경계 불명확, 패키지 test 스크립트 없음 |
| Heartbeat·Recovery | 구현·집중 테스트 통과 | stale todo 재실행, 재시도 상한, 완료 후 생산성 검토 억제 | 고위험 상태 전이 변경이 별도 스펙 없이 혼재, 동시성·중복 wake·환경값 경계 검증 보강 필요 |
| launchd 상시 서비스 | 스크립트·문법 검증 완료 | 재부팅 자동 시작, health check, localhost/Tailscale 바인딩 의도 명확 | 사용자 홈·Homebrew 경로와 주소 의존, 설치·삭제·롤백 실기기 검증 기록 부족 |
| Auth·Dashboard 링크 | 타입 검사 통과 | 로컬 서비스 진입 링크 제공 | `127.0.0.1` 및 포트 하드코딩으로 원격 브라우저와 배포 환경에서 오동작 가능 |
| 음성 임원 인터페이스 | 외부 MVP·모의 E2E 통과 | 브라우저 음성 흐름과 에이전트 선택 구조 존재 | 구현이 저장소 밖에 있음, 실제 Board 인증 E2E 미완료, Google STT/TTS 사용 정책과 현재 스펙 불일치 |
| 성능 개선 프로그램 | Archi 계획만 존재 | 측정·부하·관측 범위가 체계적 | 현재 안정화 작업과 함께 진행하면 범위와 회귀 위험이 과도해짐 |

## 4. 핵심 결정

구현 전에 아래 네 가지를 명시적으로 고정한다.

1. **모델 정책**
   - 임원·고난도 개발: 운영 가능한 클라우드 DeepSeek 모델.
   - 저비용·반복 작업 폴백: 로컬 `gemma4-agent:e4b`.
   - `qwen3:14b-q4_K_M`를 새 기본값으로 유지할지는 성능·메모리 측정 후 결정한다.
   - 어댑터 기본값, 회사 에이전트 설정, 운영 문서가 하나의 정책을 가리켜야 한다.
2. **비밀값 정책**
   - OpenRouter·Google API 키는 Paperclip secret reference 또는 환경변수로만 주입한다.
   - UI schema의 API 키 입력은 일반 `text` 저장을 금지한다.
3. **배포 주소 정책**
   - Paperclip 내부 링크는 상대 URL 또는 런타임 설정으로 생성한다.
   - localhost, Tailscale, Cloudflare 주소를 코드가 아니라 배포 설정으로 관리한다.
4. **음성 제품 소유권**
   - 외부 MVP를 이 저장소의 정식 패키지/플러그인으로 편입하거나 별도 저장소로 명확히 분리한다.
   - 어느 경우든 버전, 설치법, API 계약, E2E 증거를 추적 가능하게 만든다.

## 5. 구현 순서

### P0. 작업 보존과 범위 분리

- 현재 dirty worktree를 파일군별로 분류한다.
- 사용자 변경을 삭제하거나 되돌리지 않는다.
- 아래 단위로 커밋 또는 전용 브랜치를 나눈다.
  1. Ollama/OpenRouter 어댑터
  2. Heartbeat/Recovery 정책
  3. launchd 운영 서비스
  4. Auth/Dashboard 런타임 링크
  5. 음성 임원 인터페이스
- `.serena`, 실행 로그, 일회성 보고서의 Git 추적 여부를 정리한다.

### P1. Ollama/OpenRouter 어댑터 완성

- 모델 기본값을 운영 정책과 일치시킨다.
- API 키 필드를 secret reference 방식으로 변경한다.
- 로컬 호출과 원격 OpenAI 호환 호출의 설정·오류 메시지를 구분한다.
- 폴백 발동 조건을 네트워크 오류, 인증 오류, rate limit, timeout별로 명시한다.
- timeout에서 로컬 폴백을 막는 현재 정책을 문서화하거나 운영 의도에 맞게 변경한다.
- `packages/adapters/ollama-local/package.json`에 재현 가능한 test 스크립트를 추가한다.
- 설정 검증, 응답 중단 감지, 연속 생성 중복 제거, 폴백 실패 테스트를 보강한다.

완료 조건:

- 평문 API 키 저장 없음.
- 로컬 Gemma와 지정 클라우드 DeepSeek 각각 smoke test 통과.
- 클라우드 실패 시 로컬 폴백 E2E 통과.
- typecheck와 패키지 테스트 통과.

### P2. Heartbeat/Recovery 정책 완성

- stale todo 재실행과 완료 후 생산성 검토 억제를 별도 행동 스펙으로 고정한다.
- 상태 전이를 `todo -> running -> done/blocked` 기준으로 검증한다.
- 동일 이슈 중복 queue, 다중 worker 경합, 프로세스 재시작, 재시도 상한, 잘못된 환경값을 테스트한다.
- recovery activity log에 원인, 시도 횟수, 최종 disposition이 남는지 확인한다.
- 운영자가 UI에서 재실행·중단·복구 근거를 식별할 수 있는지 확인한다.

완료 조건:

- 집중 테스트와 전체 server 테스트 통과.
- 무한 재시도 및 완료 이슈 재기동 없음.
- recovery 이벤트가 회사·이슈 범위와 actor 권한을 지킨다.

### P3. 상시 서비스와 접속 경로 완성

- launchd 스크립트에서 저장소 경로, pnpm 경로, 포트, bind host를 인자로 받는다.
- Tailscale IP 자동 감지가 실패하면 명확한 오류 또는 localhost-only 모드로 전환한다.
- Auth/Dashboard 링크를 현재 origin 또는 런타임 설정에서 생성한다.
- 설치, 재부팅, 비정상 종료 자동 복구, 삭제, 로그 회전 절차를 실기기에서 검증한다.
- `127.0.0.1:3100`과 Tailscale 주소 모두에서 health/API/UI를 확인한다.

완료 조건:

- 하드코딩된 사용자 홈·보조 서비스 포트 없음.
- 재부팅 후 자동 시작 및 장애 후 자동 복구 통과.
- 운영 문서에 상태 확인, 로그, 재시작, 롤백 명령 존재.

### P4. 음성 임원 인터페이스 제품화

- CEO, CTO 등 대상 임원 목록과 Paperclip agent ID 매핑을 API에서 조회한다.
- 음성 입력을 Google STT, 응답 출력을 Google TTS로 처리하되 무료 할당량과 과금 경계를 표시한다.
- 브라우저에서 API 키를 직접 보유하지 않고 서버 측 secret reference를 사용한다.
- 음성 대화는 Paperclip의 issue/comment/run 기록과 연결해 감사 가능하게 만든다.
- 연결 중, 듣는 중, 처리 중, 말하는 중, 실패, 재시도 상태를 구현한다.
- 외부 MVP 코드를 버전 관리 가능한 위치로 편입하고 현재 스펙의 과장된 완료 상태를 수정한다.

완료 조건:

- 실제 HAHA 회사의 임원 에이전트 2명 이상과 한국어 왕복 대화 E2E 통과.
- STT 실패, TTS 실패, 에이전트 timeout, 인증 만료 복구 검증.
- 대화 기록과 비용/호출량을 운영자가 확인 가능.

### P5. 전체 검증과 릴리스 준비

- `pnpm -r typecheck`
- `pnpm test:run`
- `pnpm build`
- 변경 범위에 해당하는 브라우저 E2E와 launchd smoke test
- secret scan, `git diff --check`, 문서 링크 검사
- 각 작업 단위별 롤백 절차와 운영 체크리스트 작성
- 성능 개선 프로그램은 위 안정화 완료 후 별도 마일스톤으로 시작

## 6. 인터페이스 계약

### Model Adapter

- 입력: prompt, model, endpoint, timeout, output budget, secret reference.
- 출력: normalized text, usage, stop reason, fallback metadata.
- 불변조건: secret 미노출, fallback 횟수 제한, 취소 신호 전파, 회사/에이전트 설정 격리.

### Recovery Service

- 입력: issue 상태, run 결과, retry count, wake source.
- 출력: 명시적 disposition과 activity event.
- 불변조건: 원자적 checkout, 단일 assignee, 완료 이슈 미재기동, retry cap.

### Voice Gateway

- 입력: authenticated company/agent selection, audio stream.
- 출력: transcript, Paperclip response, synthesized audio, audit identifiers.
- 불변조건: 브라우저 secret 미보유, 사용자 승인 없는 유료 전환 금지, 대화와 run 추적 가능.

## 7. 위험과 대응

| 위험 | 영향 | 대응 |
|---|---|---|
| 혼합 변경을 한 번에 병합 | 회귀 원인과 롤백 단위 불명확 | 작업 흐름별 커밋·검증·릴리스 |
| 모델 기본값 임의 변경 | 품질·메모리·비용 예측 실패 | 운영 정책과 benchmark로 결정 |
| 평문 API 키 | 자격증명 유출 | secret reference, 로그 마스킹, 키 회전 |
| recovery 중복 실행 | 비용 증가·상태 오염 | 원자성·idempotency·동시성 테스트 |
| localhost 하드코딩 | Tailscale/Cloudflare 접속 실패 | origin 기반 URL과 런타임 설정 |
| 무료 API 오해 | 예기치 않은 과금·중단 | quota 관측, hard limit, 승인 게이트 |
| 외부 MVP 미버전 관리 | 재현·복구 불가 | 저장소 편입 또는 명시적 별도 저장소 |

## 8. 검증 기준

현재 기준선에서 확인한 결과:

- Ollama adapter typecheck: Pass
- Ollama adapter Vitest: 12 tests Pass
- UI typecheck: Pass
- Server typecheck: Pass
- Heartbeat/recovery focused tests: 56 tests Pass
- `git diff --check`: Pass
- launchd shell syntax: Pass

아직 확인하지 않은 항목:

- 전체 monorepo typecheck/test/build
- 실제 OpenRouter/DeepSeek와 로컬 Gemma 폴백 E2E
- 재부팅을 포함한 launchd 실기기 검증
- 실제 Paperclip Board 인증을 사용한 음성 E2E
- Google STT/TTS quota·오류·과금 경계 검증

## 9. 권장 완료 순서

`P0 범위 분리 -> P1 모델 어댑터 -> P2 복구 정책 -> P3 상시 서비스 -> P4 음성 제품 -> P5 전체 릴리스 검증`

성능 개선 대규모 작업은 이 순서가 끝난 뒤 시작한다. 현재 안정화와 섞지 않는다.
