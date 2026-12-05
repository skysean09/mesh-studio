# Codex 전달용 프로젝트 안내

## 프로젝트명
MESH Codex Studio

## 목적
Unity 등 개발 업무를 지시하는 **노드 기반 AI 개발 조직 대시보드**. 사용자가 프로젝트 폴더를 선택해 개발 요청을 입력하면, 총괄 AI가 작업을 분배하고 실제 Codex CLI가 소스 파일을 수정한다. 화면에서는 각 작업 노드와 명령 흐름, 진행 상태, 실행 로그를 확인할 수 있다.

## 현재 파일

| 파일 | 역할 |
| --- | --- |
| `server.js` | 로컬 HTTP/SSE 서버, 작업 큐, 역할별 프롬프트, Codex CLI 실행, 상태 저장 |
| `public/index.html` | 앱 화면 마크업 |
| `public/style.css` | 다크 테마/노드 스타일 |
| `public/app.js` | 노드/연결선/업무 보드/로그 UI 및 서버 통신 |
| `package.json` | 실행 및 테스트 스크립트 |
| `tests/core.test.js` | 계획 파싱, 역할, 환경 변수 테스트 |
| `tests/integration.test.js` | 로컬 서버와 모의 Codex 통합 테스트 |
| `시작하기.bat` | Windows 앱 실행 |
| `Codex_설치_로그인.bat` | Codex CLI 설치 및 ChatGPT 로그인 |
| `AGENTS.md` | Codex가 이 폴더에서 작업할 때 지켜야 할 규칙 |

## 사용자 요구사항

- 동물의 숲 UI 대신 Linear/Raycast 스타일의 미니멀 다크 노드 그래프.
- 누가 누구에게 명령을 내렸는지, 무엇을 수행 중인지, 작업 결과가 무엇인지 시각화.
- CTO/PM/설계/Unity/기능/UI/검수/테스트 등 대규모 개발 조직의 분업 수준을 지향하되 사용량 최적화 필수.
- 기본 실행은 ChatGPT 계정 로그인 기반 Codex. 별도 OpenAI API 크레딧 청구 경로를 사용하지 않을 것.
- 작업이 없는 역할은 AI를 실행하지 않고, 중복 검수나 불필요한 호출도 최소화할 것.
- Unity 프로젝트 파일 수정, Git, 자동 테스트까지 확장 가능한 구조.

## v0.1 현재 구현 범위

- 7개 기본 역할/노드, 팀 자동 분업 또는 단일 에이전트 실행.
- 한 번에 1개의 Codex 작업만 실행, 진행 기록 스트리밍, 중단 기능.
- 프로젝트 경로 직접 입력, 로컬 상태 저장.
- 테스트 6개(`npm test`) 통과 확인.

## 향후 확장 후보 (아직 구현 안 됨)

- 역할 및 모델 설정 UI; 사용 가능한 Codex 모델을 실제 설치/계정 기준으로 확인.
- Git worktree 작업 격리 후 안전한 병렬 개발, 단계별 병합 및 승인.
- 보다 견고한 실행/재개 기능과 사용량 제한 모니터링.
- 자동 테스트/Unity 빌드 파이프라인, CI 연결, 프로젝트별 대시보드.
- 사용자가 승인한 작업만 외부 네트워크/민감 파일/파괴적 명령에 접근하도록 승인 장치.

## 개발 환경

- Node.js 20+
- Windows PC (Codex CLI 로그인)
- `npm test` : 유닛/모의 통합 테스트
- `npm start` : `http://127.0.0.1:4177`

## Codex에 보낼 첫 요청 (예시)

이 프로젝트의 `README.md`, `AGENTS.md`, `CODEX_HANDOFF.md`, `server.js`, `public/`와 `tests/`를 읽어 현재 구조를 먼저 파악해 줘. 기존 동작과 Windows 실행을 유지하면서, 오류와 설계 문제를 점검하고 가장 중요한 개선 3개를 우선순위별로 제시해. 내가 하나를 고르면 구현하고 `npm test`로 검증해 줘. 별도 유료 API를 연결하지 마.


## v0.2 적용 사항

- `git-guard.js`를 통해 Git worktree를 사용하며 작업 후 사용자 승인에 따라 fast-forward 반영한다.
- `GET /api/review-diff`, `POST /api/review`, `POST /api/agent-chat` 추가.
- `POST /api/jobs`의 `allowUnsafe` 기본값은 `false`이고, 명시적 직접 수정 모드 이외에는 Git repo/clean working tree가 필요하다.
- `POST /api/agent-chat`의 `askOnly`는 기본 `true`; read-only 설명을 요청할 때 사용한다.
- 기존 v0.1 작업 흐름에서 기본 실행은 승인 대기(status=review)로 종료된다.
