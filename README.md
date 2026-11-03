# Workmate 내부 검증 UI Shell

M0.4에서 Workmate의 5개 Skill, Schema, Workflow 결과를 직접 검증하기 위한
내부 UI Shell입니다. [vinext](https://github.com/cloudflare/vinext) starter를
기반으로 하며, 6개 화면(오늘 브리핑·주간 업무보고·할 일 관리·회의 녹음·회의
관리·회의록 검색) 모두 `workmate-agent`의 실제 `/api/v1/*`에 연결돼 있습니다.
디자인은 초기 목업 그대로 유지했고 데이터만 실데이터로 교체했습니다.

이 저장소는 최종 제품 UI가 아닙니다. 1차로 이 저장소를 완성하며, 완성본은
이후 개인용으로 계속 보관합니다. 2차로 완성된 화면과 로직을 팀 공통
Orchestrator UI 양식에 맞게 조정해 M5에서 그쪽에 반영합니다 — 처음부터
새로 만드는 대신 여기서 완성한 것을 이식하는 방식입니다. 이 저장소의
D1·Drizzle 파일은 선택형 starter 예제일 뿐 Task·Meeting 등 업무 데이터의
원장이 아니며, 업무 데이터는 Workmate PostgreSQL에 저장하고 UI는 Workmate
API를 호출합니다.

## Workmate 백엔드 연결

### 1. 백엔드 실행

```powershell
cd ..\workmate-agent
$env:WORKMATE_SERVICE_TOKEN = 'local-development-token'
$env:WORKMATE_INTERNAL_CHAT_ENABLED = 'true'   # 5개 Skill 실행에 필요
$env:WORKMATE_OIDC_ISSUER = 'https://accounts.google.com'
$env:WORKMATE_OIDC_AUDIENCE = '<Google OAuth Client ID>'
$env:WORKMATE_OIDC_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
uv run python -m app.server
```

CORS는 기본으로 `http://localhost:3000`·`3001`·`5175`만 허용합니다. 다른
포트로 이 앱을 띄우면 `WORKMATE_STANDALONE_UI_ORIGINS`에 콤마로 추가하세요.

### 2. Bearer Token 준비

오른쪽 사이드바 하단 프로필의 `•••`(또는 상단 종 아이콘)를 누르면 API Base
URL과 OIDC Bearer Token을 입력하는 설정 창이 열립니다. Token은 어떤
storage에도 저장하지 않습니다(새로고침하면 다시 입력) — API Base URL만
`localStorage`에 남습니다. 저장소 루트의 `Get-FreshIdToken.ps1`로 Google ID
Token을 발급받을 수 있습니다.

### 3. 화면 ↔ 백엔드 매핑

| 화면 | 백엔드 |
| --- | --- |
| 오늘 브리핑 | `daily_briefing` + `rank_priorities` Skill (순위 변동은 `rank_priorities`만 제공) |
| 주간 업무보고 | `weekly_report` Skill + Markdown 복사 |
| 할 일 관리 | `/api/v1/tasks` CRUD |
| 회의 녹음 | `/api/v1/meetings` 생성, 녹음 파일 업로드, **실시간 녹음**(WebSocket) |
| 회의 관리 | `/api/v1/meetings` 목록, `analyze_meeting` Skill, Action Item 승인 |
| 회의록 검색 | `search_meetings` Skill (근거 인용 포함) |

### 알려진 한계

- **실시간 녹음(WebSocket)**: 브라우저 `WebSocket` API는 Handshake에 커스텀
  헤더(Authorization)를 설정할 수 없습니다. 그래서 `Sec-WebSocket-Protocol`에
  `bearer.<token>`/`user.<user_id>`를 실어 보내고,
  `workmate-agent/app/recording_stream.py`가 이 값을 대체 자격 증명으로
  인식하도록 수정했습니다(헤더가 있으면 헤더가 항상 우선합니다). STT
  Provider는 아직 연결되지 않아 실시간 자막 텍스트는 항상 빈 문자열입니다.
- **회의 분석 필수 조건**: `analyze_meeting`은 최종 확정 Transcript가 있는
  회의에서만 성공합니다.
- **알림 배지**: 상단 종 아이콘의 미확인 알림 수는 표시하지 않습니다. 실제
  집계 소스가 아직 없어 임의의 숫자를 보여주지 않습니다.
- **`npm run dev`(vinext dev)**: 이 Windows 환경에서 의존성 최적화 단계에서
  `Error: write EOF`로 죽는 문제가 재현됐습니다(제 코드 변경과 무관 — 최초
  starter 상태에서도 같은 workerd/miniflare 구동 방식을 씁니다). `npm run
  build && npm run start`(정적 빌드 후 production preview 서버, 포트
  3000)는 이 환경에서 정상 동작을 확인했습니다.

## Prerequisites

- Node.js `>=22.13.0`

## Quick Start

```bash
npm install
npm run dev
npm run build
```

This starter does not use `wrangler.jsonc`.

## 현재 Starter 구성

- edit site code under `app/`
- `.openai/hosting.json` declares optional Sites D1 and R2 bindings; Workmate 업무 저장소 계약이 아님
- `vite.config.ts` simulates declared bindings for local development
- `db/schema.ts` starts intentionally empty
- `examples/d1/` contains an optional D1 example surface; 제품 데이터 구현에 사용하지 않음
- `drizzle.config.ts` supports local example migration generation when needed

## Workspace Auth Headers

OpenAI workspace sites can read the current user's email from
`oai-authenticated-user-email`.

SIWC-authenticated workspace sites may also receive
`oai-authenticated-user-full-name` when the user's SIWC profile has a non-empty
`name` claim. The full-name value is percent-encoded UTF-8 and is accompanied by
`oai-authenticated-user-full-name-encoding: percent-encoded-utf-8`.

Treat the full name as optional and fall back to email when it is absent:

```tsx
import { headers } from "next/headers";

export default async function Home() {
  const requestHeaders = await headers();
  const email = requestHeaders.get("oai-authenticated-user-email");
  const encodedFullName = requestHeaders.get("oai-authenticated-user-full-name");
  const fullName =
    encodedFullName &&
    requestHeaders.get("oai-authenticated-user-full-name-encoding") ===
      "percent-encoded-utf-8"
      ? decodeURIComponent(encodedFullName)
      : null;

  const displayName = fullName ?? email;
  // ...
}
```

## Optional Dispatch-Owned ChatGPT Sign-In

Import the ready-to-use helpers from `app/chatgpt-auth.ts` when the site needs
optional or required ChatGPT sign-in:

- Use `getChatGPTUser()` for optional signed-in UI.
- Use `requireChatGPTUser(returnTo)` for server-rendered pages that should send
  anonymous visitors through Sign in with ChatGPT.
- Use `chatGPTSignInPath(returnTo)` and `chatGPTSignOutPath(returnTo)` for
  browser links or actions.
- Pass a same-origin relative `returnTo` path for the destination after sign-in
  or sign-out. The helper validates and safely encodes it.
- Mark protected pages with `export const dynamic = "force-dynamic"` because
  they depend on per-request identity headers.

Dispatch owns `/signin-with-chatgpt`, `/signout-with-chatgpt`, `/callback`, the
OAuth cookies, and identity header injection. Do not implement app routes for
those reserved paths. Routes that do not import and call the helper remain
anonymous-compatible.

SIWC establishes identity only; it does not prove workspace membership. Use the
Sites hosting platform's access policy controls for workspace-wide restrictions,
or enforce explicit server-side membership or allowlist checks.

Use SIWC for account pages, user-specific dashboards, saved records, and write
actions tied to the current ChatGPT user. Leave public content anonymous.

## Useful Commands

- `npm run dev`: start local development
- `npm run build`: verify the vinext build output
- `npm test`: build the starter and verify its rendered loading skeleton
- `npm run db:generate`: generate Drizzle migrations after schema changes

## Learn More

- [vinext Documentation](https://github.com/cloudflare/vinext)
- [Drizzle D1 Guide](https://orm.drizzle.team/docs/get-started/d1-new)
