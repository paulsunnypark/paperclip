# Paperclip 포크 CI와 효과적인 업무 운영

## 한눈에 보기

이 저장소는 GitHub에 코드를 올릴 때 다음 네 가지를 자동 검사합니다.

1. API 키나 개인키 패턴이 코드에 들어갔는지 확인합니다.
2. TypeScript 타입 오류를 확인합니다.
3. 전체 자동 테스트를 실행합니다.
4. 실제 배포용 빌드가 만들어지는지 확인합니다.

검사가 모두 녹색이면 "현재 코드가 기본 품질 기준을 통과했다"는 뜻입니다. 서비스 배포와 실제 AI 응답 품질은 별도 운영 점검이 필요합니다.

## CI 실행 과정

```mermaid
flowchart LR
  A[코드 변경] --> B[GitHub Push]
  B --> C[의존성 설치]
  C --> D[커밋된 비밀값 검사]
  D --> E[타입 검사]
  E --> F[전체 테스트]
  F --> G[프로덕션 빌드]
  G --> H[CI 통과]
```

- 자동 실행: `master`, `codex/**` 브랜치에 push
- 수동 실행: GitHub Actions의 **Fork CI**에서 `Run workflow`
- 설정 파일: `.github/workflows/fork-ci.yml`
- 비용 제어: 브랜치별로 새 실행이 시작되면 이전 실행을 취소합니다.
- AI 비용: CI에서는 OpenRouter, Ollama, Google API를 호출하지 않습니다.

## Paperclip이 가장 효과적인 업무

Paperclip의 강점은 단순 채팅이 아니라, **이슈를 책임자에게 배정하고 실행·검토·복구 기록을 남기는 장기 업무**입니다.

| 추천 업무 | 효과적인 이유 | HAHA 예시 |
| --- | --- | --- |
| 제품 기능 개발 | CEO→CTO→Dev→QA 책임과 증적을 연결 | 음성 임원 인터페이스 개발 |
| 운영 장애 처리 | 실패 실행, 원인, corrective run을 추적 | Paperclip 중단 및 모델 폴백 복구 |
| 기술 조사와 의사결정 | 조사 결과를 이슈와 문서로 남김 | 무료 STT/TTS 후보 비교 |
| 반복 품질 작업 | 완료 기준과 QA를 표준화 | 릴리스 전 회귀 테스트 |
| 배포 준비 | 승인, 위험, 롤백을 명시 | Cloudflare Tunnel 배포 준비 |

단순 질문 한 번, 즉시 끝나는 문장 요약, 승인 없는 결제·외부 변경은 Paperclip 이슈로 만들 실익이 작거나 위험합니다.

## 좋은 업무지시 작성법

아래 다섯 항목을 포함하면 에이전트가 중간에 멈추거나 엉뚱한 결론을 내릴 가능성이 줄어듭니다.

```text
목표: 사용자가 얻어야 할 최종 결과
범위: 이번 이슈에서 변경할 것과 변경하지 않을 것
완료 기준: 테스트, 화면, 문서 등 확인 가능한 조건
제약: 비용, 보안, 기술, 승인 조건
증적: 코드 경로, 테스트 결과, 실행 URL, 보고서
```

### HAHA 권장 지시 예시

```text
목표: HAHA 임원과 한국어 음성으로 대화하는 MVP를 만든다.
범위: Google STT/TTS, Paperclip 임원 선택, 대화 기록, 오류 표시까지 구현한다.
완료 기준: CEO와 한국어 음성 왕복 3회, 실패 복구, QA 보고서, 실행 문서가 있다.
제약: 유료 인프라를 만들지 않는다. API 키는 저장소에 넣지 않는다. 외부 공개는 승인 후 진행한다.
증적: 변경 파일, 테스트 결과, 브라우저 화면, 비용 추정, 롤백 방법을 이슈에 남긴다.
```

## 모델 배치 원칙

- 기본 고난도 판단: OpenRouter `deepseek/deepseek-v4-pro`
- 로컬 폴백과 저비용 작업: Ollama의 Bonsai 27B
- 운영 원칙: 클라우드 실패 시 로컬 폴백, 키는 `~/.paperclip/instances/default/secrets/service.env`에서만 주입
- 제한: 현재 `ollama_local` 어댑터는 텍스트 완성 중심입니다. 파일 편집이나 셸 실행이 필요한 업무는 도구 실행이 가능한 에이전트 어댑터가 맡아야 합니다.

## 실패했을 때

1. 이슈의 **Runs**에서 첫 실패 원인을 확인합니다.
2. 설정 오류면 모델명, 어댑터, 실행 파일 경로, 키 주입 상태를 고칩니다.
3. 이미 끝난 실행을 억지로 이어가지 말고, 이슈를 `todo`로 돌리거나 corrective run을 만듭니다.
4. 목표가 바뀌었다면 기존 실행을 중단하고 새 지시를 댓글 또는 새 이슈로 명확히 기록합니다.
5. 같은 오류가 반복되면 QA 이슈로 분리해 재현 조건과 로그를 먼저 고정합니다.

## 운영 확인

```sh
curl http://127.0.0.1:3100/api/health
curl http://100.71.248.32:3100/api/health
gh run list --repo "$(gh repo view --json nameWithOwner --jq .nameWithOwner)" --workflow "Fork CI"
```

서비스 상시 실행은 [paperclip-launchd-service.md](./paperclip-launchd-service.md), 상세 CI 계약은 `specs/fork-ci-and-operations-doc-spec.md`를 참고합니다.
