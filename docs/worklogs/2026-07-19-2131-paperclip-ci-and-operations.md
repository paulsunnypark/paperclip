# Paperclip CI 및 운영 문서 작업 기록

## 요청

- Paperclip 포크에 CI 구성
- 쉬운 운영 설명과 효과적인 업무 유형 소개
- 프로젝트 문서와 Obsidian 기록
- GitHub 커밋, 푸시, 원격 CI 확인

## 구현

- 포크 전용 `.github/workflows/fork-ci.yml` 추가
- CI 및 효과적인 업무 운영 안내서 추가
- Archi 사양과 시각 보고서 추가
- Obsidian `금고1`의 Paperclip 프로젝트 노트 작성

## 검증 결과

- workflow YAML 구문: Pass
- `pnpm install --frozen-lockfile`: Pass
- `pnpm run check:tokens`: Pass
- `pnpm typecheck`: Pass
- `pnpm test:run`: Pass
- `pnpm build`: Pass
- `git diff --check`: Pass
- staged diff 비밀값 검사: 커밋 전 수행
- GitHub Actions 원격 실행: push 후 확인

## 보안

CI는 AI 모델을 호출하지 않으며 API 키를 요구하지 않습니다. 로컬 `.env`, 서비스 secret 파일, `.serena/`는 커밋 대상에서 제외합니다.
