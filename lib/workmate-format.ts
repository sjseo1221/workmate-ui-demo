// 화면 렌더링에 쓰는 순수 함수만 모은다. React/DOM에 의존하지 않아
// `tests/workmate-format.test.mts`에서 그대로 테스트한다.

import type { TaskProposal, TaskStatus } from "./workmate-types";

/** ISO 문자열을 `YYYY-MM-DD HH:mm`으로 표시한다. 값이 없으면 대시를 반환한다. */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `YYYY-MM-DD`를 `days`만큼 옮긴다. 백엔드 `week_of`는 그 날짜가 속한 ISO
 * 주간(월요일~다음 월요일 전) 전체를 그대로 조회 범위로 쓴다(03 §5) — ±7일만
 * 옮기면 항상 같은 요일의 다음/이전 주로 이동한다(14번 갭 문서 #35).
 *
 * 반환값은 로컬 날짜 필드로 직접 조합한다 — 예전엔 `.toISOString()`(UTC
 * 변환)을 썼는데, UTC보다 시간대가 앞선(한국 등) 사용자는 로컬 자정이 이미
 * 전날 UTC 오후라 날짜가 하루 밀렸다(2026-08-17, 새 회귀 테스트로 발견 —
 * "주간 업무보고" 화면의 기존 "이전 주"·"다음 주" 이동 버튼도 이 문제를
 * 그대로 갖고 있었다). */
export function shiftIsoDate(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00`);
  date.setDate(date.getDate() + days);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** `now`의 로컬 날짜를 `YYYY-MM-DD`로 만든다. `now.toISOString()`은 UTC로
 * 바꾸므로, UTC보다 시간대가 앞선(한국 등) 사용자의 자정 근처에서는 날짜가
 * 하루 밀릴 수 있다 — 로컬 날짜 필드만 읽어 직접 조합한다. */
export function todayIsoDate(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** "주간 업무보고" 화면이 날짜를 따로 고르지 않았을 때 보여줄 기본 기간의
 * 시작일 — 오늘 기준 지난 1주("오늘-7일")다. "주간보고"는 관행적으로 지난
 * 한 주를 되짚는 보고이지 앞으로 일주일을 미리 보는 게 아니다(2026-08-17,
 * 사용자 요청 — 챗봇 자연어 Router의 기본값을 먼저 같은 방향으로 고친 것과
 * 짝을 이룬다). 서버(`weekly_report` Skill) 자체의 기본값(수신일이 속한
 * 이번 주)은 그대로 둔다 — 이 값을 화면이 명시적으로 채워 보내 화면
 * 기본값만 바꾼다. */
export function defaultWeeklyReportWeekOf(now: Date = new Date()): string {
  return shiftIsoDate(todayIsoDate(now), -7);
}

/** ISO 문자열을 `M월 D일`로 표시한다(브리핑/보고서 상단 문구용). */
export function formatKoreanDate(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return `${date.getMonth() + 1}월 ${date.getDate()}일`;
}

/**
 * JWT payload를 서명 검증 없이 화면 표시용으로만 디코딩한다.
 *
 * 실제 인증은 언제나 서버(`WORKMATE_OIDC_*`)가 수행한다. 이 함수는 입력한
 * 토큰의 `sub`를 화면에 미리 보여주는 용도로만 쓰고, 권한 판단에는 쓰지 않는다.
 */
export function decodeJwtSubject(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(parts[1].length / 4) * 4, "=");
    const json = typeof atob === "function" ? atob(base64) : Buffer.from(base64, "base64").toString("utf-8");
    const payload = JSON.parse(decodeURIComponent(Array.from(json).map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`).join(""))) as { sub?: unknown };
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

// 실제 Task 상태(5종)를 기존 목업 디자인의 배지 문구로 매핑한다.
// `.status.지연` CSS 선택자가 한글 문구를 그대로 클래스명으로 쓰므로
// blocked를 "지연"으로 매핑해 기존 강조색을 그대로 재사용한다.
const TASK_STATUS_BADGE: Record<TaskStatus, string> = {
  todo: "할 일",
  in_progress: "진행 중",
  blocked: "지연",
  done: "완료",
  cancelled: "취소",
};

export function taskStatusBadge(status: TaskStatus): string {
  return TASK_STATUS_BADGE[status] ?? status;
}

export function summarizeTaskCounts(tasks: { status: TaskStatus }[]): Record<TaskStatus, number> {
  const counts: Record<TaskStatus, number> = { todo: 0, in_progress: 0, blocked: 0, done: 0, cancelled: 0 };
  for (const task of tasks) {
    if (task.status in counts) counts[task.status] += 1;
  }
  return counts;
}

/** Skill Chat `input` 공통 필드. 이 데모 UI는 별도 설정 화면이 없어 항상 같은 기본값을 쓴다. */
function baseSkillInput(skillId: string) {
  return { schema_version: "1.0" as const, skill_id: skillId, timezone: "Asia/Seoul", locale: "ko-KR" };
}

export function dailyBriefingInput() {
  return baseSkillInput("daily_briefing");
}

export function rankPrioritiesInput() {
  return { ...baseSkillInput("rank_priorities"), compare_with_previous: true };
}

// `week_of`(YYYY-MM-DD)를 생략하면 서버가 수신일이 속한 주간을 쓴다(02
// §2.3) — 지정하면 그 날짜가 속한 ISO 주간을 대신 조회한다(14번 갭 문서 #35).
export function weeklyReportInput(weekOf?: string) {
  return { ...baseSkillInput("weekly_report"), ...(weekOf ? { week_of: weekOf } : {}) };
}

export function analyzeMeetingInput(meetingId: string) {
  return { ...baseSkillInput("analyze_meeting"), meeting_id: meetingId };
}

export type SearchMeetingsFilters = { date_from?: string; date_to?: string; meeting_ids?: string[] };

// `filters`는 백엔드가 이미 지원하는 값만 보낸다 — `participants`는
// `MeetingParticipant` 모델 자체가 없어 Workflow가 거부한다(14번 갭 문서
// #28). 빈 값(빈 문자열·빈 배열)은 아예 필드에서 빼 요청을 깔끔하게 유지한다.
export function searchMeetingsInput(query: string, limit = 5, filters?: SearchMeetingsFilters) {
  const cleaned = filters
    ? Object.fromEntries(Object.entries(filters).filter(([, value]) => (Array.isArray(value) ? value.length > 0 : Boolean(value))))
    : undefined;
  return {
    ...baseSkillInput("search_meetings"),
    query,
    limit,
    ...(cleaned && Object.keys(cleaned).length > 0 ? { filters: cleaned } : {}),
  };
}

// --- Workmate 어시스턴트(Drawer) 전용 내부 Skill 입력 — Orchestrator 공개 5개
// Skill과 달리 Agent Card에는 없다(2026-08-17, 18번 문서 핵심 설계 결정 #1).

export function getMeetingAnalysisInput(meetingId: string) {
  return { ...baseSkillInput("get_meeting_analysis"), meeting_id: meetingId };
}

export type ActionItemDecisionInput = { action_item_id: string; decision: "approve" | "edit" | "reject"; changes?: Record<string, unknown> };

export function reviewActionItemsInput(meetingId: string, decisions: ActionItemDecisionInput[]) {
  return { ...baseSkillInput("review_action_items"), meeting_id: meetingId, decisions };
}

export type ReviewProposalParams = {
  source_type: "email" | "calendar";
  decision: "approve" | "ignore";
  message_id?: string;
  calendar_id?: string;
  event_id?: string;
  task?: Record<string, unknown>;
  allow_similar_duplicate?: boolean;
};

export function reviewProposalInput(params: ReviewProposalParams) {
  return { ...baseSkillInput("review_proposal"), ...params };
}

export type ManageTasksParams = {
  action: "list" | "create" | "update" | "delete";
  task_id?: string;
  title?: string;
  status?: string;
  priority_hint?: number | null;
  due_at?: string | null;
  due_before?: string;
  include_deleted?: boolean;
};

export function manageTasksInput(params: ManageTasksParams) {
  return { ...baseSkillInput("manage_tasks"), ...params };
}

export type AssistantAskContextMeeting = { meeting_id: string; title: string; has_analysis?: boolean };
export type AssistantAskContextProposal = {
  proposal_id: string;
  title: string;
  source_type: "email" | "calendar";
  message_id?: string | null;
  calendar_id?: string | null;
  event_id?: string | null;
  // Calendar 제안의 일정 시각 — "언제인지 찾아줘" 같은 조회 질문에 Router가
  // 직접 답할 수 있게 한다(2026-08-17, 실사용 중 이 값이 없어 review_proposal을
  // 잘못 고르는 오류를 발견해 추가).
  due_at?: string | null;
};

// 방금 "이 Action Item을 할 일로 추가할까요?" 확인 배너를 띄운 review_action_items
// 제안의 action_item_id를 순서대로 담는다. 사용자가 배너 버튼 대신 "1번만
// 할일에 추가해"처럼 자유 문장으로 답하면, Router는 action_item_id를 모르는
// 채로 이 문장을 해석해야 한다 — 실제로 이 값이 없어 review_action_items 대신
// manage_tasks(수동 할 일 생성)로 잘못 빠지면서 회의 근거 링크(meeting_evidence)가
// 통째로 끊기는 버그가 실사용 중 발견됐다(2026-08-17). 순서만 있으면 Router가
// "1번"·"두 번째" 같은 서수 표현을 정확한 action_item_id로 옮길 수 있다.
export type AssistantAskContextPendingActionItem = { meeting_id: string; action_item_id: string };

export type AssistantAskHistoryTurn = { role: "user" | "assistant"; text: string };

// 자연어 Router(2026-08-17, Skill 드롭다운 대체) 입력. `context`는 회의 ID·제안
// ID처럼 사용자 문장에 없는 값을 LLM이 지어내지 않도록 프론트가 이미 아는
// 최근 회의·대기 제안 목록을 함께 실어 보낸다(백엔드엔 "대기 중인 제안"
// 저장소가 없다 — 제안은 SSE로만 흘러 프론트 상태에만 있다). `history`는
// 이전 턴을 실어 보낸다 — 없으면 "신입사원 환영회 언제?" 다음에 짧게
// "신입사원"만 다시 보내는 식의 후속 메시지를, 그 이전 턴 없이 LLM이 새
// 대화로 오해해 엉뚱하게 답했다(2026-08-17, 실사용 중 발견).
export function assistantAskInput(
  text: string,
  options?: {
    context?: {
      meetings?: AssistantAskContextMeeting[];
      proposals?: AssistantAskContextProposal[];
      pending_action_items?: AssistantAskContextPendingActionItem[];
    };
    history?: AssistantAskHistoryTurn[];
    confirmedSkillId?: string;
    confirmedArguments?: Record<string, unknown>;
  },
) {
  return {
    ...baseSkillInput("assistant_ask"),
    text,
    ...(options?.context ? { context: options.context } : {}),
    ...(options?.history && options.history.length > 0 ? { history: options.history } : {}),
    ...(options?.confirmedSkillId ? { confirmed_skill_id: options.confirmedSkillId, confirmed_arguments: options.confirmedArguments ?? {} } : {}),
  };
}

export type AssistantPendingAction = { skill_id: string; arguments: Record<string, unknown> };
export type AssistantReply = { reply: string; executed_skill_id: string | null; pending_action: AssistantPendingAction | null };

/** `assistant_ask` Skill이 Task Artifact의 `text`에 담아 보낸 답변 Envelope(JSON)을 읽는다.
 * `app/workflows/assistant_router.py`의 `assistant_ask_workflow`가 만드는 모양과 맞춘다 —
 * 이 Skill은 Task Polling 경로(`_ASYNC_SKILLS`)를 타 `data`/`markdown`이 저장되지 않으므로
 * `text` 하나로 승부한다. 모양이 어긋나면(다른 Skill 응답이 섞였다든지) 원문을 그대로 답으로 쓴다. */
export function parseAssistantReply(text: string): AssistantReply {
  try {
    const parsed = JSON.parse(text) as { type?: string; data?: Partial<AssistantReply> };
    if (parsed?.type === "assistant_reply" && parsed.data && typeof parsed.data.reply === "string") {
      return {
        reply: parsed.data.reply,
        executed_skill_id: parsed.data.executed_skill_id ?? null,
        pending_action: parsed.data.pending_action ?? null,
      };
    }
  } catch {
    // JSON이 아니면(예: 오류 메시지 원문) 아래에서 그대로 답으로 쓴다.
  }
  return { reply: text, executed_skill_id: null, pending_action: null };
}

/** Drawer 대화 로그에 보여줄 사람이 읽을 수 있는 요약을 만든다(2026-08-17
 * 사용자 요청 — 원문 그대로 쓰면 `artifact.text`가 JSON 원문이라 읽을 수 없다).
 *
 * `markdown`이 있으면 그대로 쓴다(`weekly_report`·신규 어시스턴트 Skill 4개는
 * 이미 사람이 읽기 좋은 Markdown을 만들어 준다). 없는 나머지 5개 기존 Skill은
 * `type`별로 구조화된 `data`에서 직접 요약 문장을 뽑는다 — 각 화면
 * (`Briefing.tsx`/`Report.tsx`/`Search.tsx`/`Archive.tsx`)이 이미 하는 것과
 * 같은 일을 텍스트 버전으로 한 것뿐이다. 어느 쪽도 없으면 원문(`fallbackText`)을
 * 그대로 보여준다 — 무엇이든 표시는 되게 한다.
 */
export function summarizeSkillResult(type: string | undefined, data: unknown, markdown: string | null | undefined, fallbackText: string): string {
  if (markdown && markdown.trim()) return markdown.trim();
  const record = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  if (!record) return fallbackText;

  const priorityLines = (value: unknown): string =>
    Array.isArray(value)
      ? value.map((item, index) => `${index + 1}. ${String((item as { title?: unknown }).title ?? "")} (${String((item as { score?: unknown }).score ?? "-")}점)`).join("\n")
      : "";

  switch (type) {
    case "daily_briefing": {
      const events = Array.isArray(record.calendar_events) ? record.calendar_events.length : 0;
      const signals = Array.isArray(record.important_signals) ? record.important_signals.length : 0;
      const priorities = priorityLines(record.priorities);
      return `오늘 일정 ${events}건, 중요 업무 신호 ${signals}건${priorities ? `\n\n우선순위 Top 3\n${priorities}` : ""}`;
    }
    case "priority_ranking": {
      const priorities = priorityLines(record.priorities);
      return priorities || "우선순위 계산 결과가 없습니다.";
    }
    case "grounded_answer": {
      const answer = typeof record.answer === "string" ? record.answer : "";
      const sources = Array.isArray(record.sources) ? record.sources : [];
      const sourceLines = sources
        .map((source) => {
          const item = source as { meeting_title?: unknown; quote?: unknown };
          return `- ${String(item.meeting_title ?? "")}: "${String(item.quote ?? "")}"`;
        })
        .join("\n");
      return `${answer}${sourceLines ? `\n\n출처\n${sourceLines}` : ""}`;
    }
    case "meeting_analysis": {
      const summary = typeof record.summary === "string" ? record.summary : "";
      const actionItems = Array.isArray(record.action_items) ? record.action_items.length : 0;
      return `${summary}${summary ? "\n\n" : ""}Action Item ${actionItems}건`;
    }
    default:
      return fallbackText;
  }
}

/** priority_ranking의 `changes`에서 특정 Task의 순위 이동 배지 문구를 만든다. */
export function movementLabel(changeType: string | undefined, previousRank: number | null | undefined, currentRank: number | null | undefined): string | null {
  if (changeType === "moved_up" && previousRank && currentRank) return `↑ ${previousRank - currentRank}단계 상승`;
  if (changeType === "moved_down" && previousRank && currentRank) return `↓ ${currentRank - previousRank}단계 하락`;
  if (changeType === "entered") return "신규 진입";
  return null;
}

/** 자유 텍스트 검색 필터. Task 제목에 검색어가 포함되는지만 본다(대소문자 무시). */
export function matchesQuery(title: string, query: string): boolean {
  if (!query.trim()) return true;
  return title.toLowerCase().includes(query.trim().toLowerCase());
}

/**
 * `text/event-stream` 조각(빈 줄로 끝나는 하나의 이벤트 블록)을
 * `{event, data}`로 파싱한다. 여러 줄 `data:`는 줄바꿈으로 합친다.
 */
export function parseSseBlock(block: string): { event: string; data: unknown } | null {
  const lines = block.split("\n");
  let event = "message";
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }
  if (!dataLines.length) return null;
  const raw = dataLines.join("\n");
  try {
    return { event, data: JSON.parse(raw) };
  } catch {
    return { event, data: raw };
  }
}

/** Calendar 제안의 `due_at`(일정 시작 시각)이 브라우저 로컬 날짜 기준 오늘인지
 * 확인한다. `due_at`이 없으면(옛 백엔드 응답 등) 안전하게 `false`를 반환한다. */
export function isCalendarProposalToday(proposal: Pick<TaskProposal, "due_at">, now: Date = new Date()): boolean {
  if (!proposal.due_at) return false;
  const eventDate = new Date(proposal.due_at);
  if (Number.isNaN(eventDate.getTime())) return false;
  return (
    eventDate.getFullYear() === now.getFullYear() &&
    eventDate.getMonth() === now.getMonth() &&
    eventDate.getDate() === now.getDate()
  );
}

/** Toast·데스크톱 알림을 띄울지 결정한다 — 출처별로 기준이 다르다: 이메일은
 * "마지막 동기화 이후 새로 온 것만"(`received_at`이 `lastSyncAt`보다 늦은 것만),
 * Calendar는 "당일 일정만".
 *
 * (2026-08-18 변경) 원래는 "마운트 직후 첫 동기화 사이클에 온 것만 적체분으로
 * 취급"(Boolean `isInitialSync`)이었는데, 이 앱은 로그인 Token을 어떤 storage에도
 * 저장하지 않아(`lib/workmate-auth.tsx`) 새로고침·Google 계정 연결 팝업 왕복마다
 * Provider가 다시 마운트된다 — 그때마다 "첫 사이클"이 새로 시작된 걸로 보여, 방금
 * 도착한 진짜 새 메일도 "적체분"으로 오분류돼 다시는 Toast가 뜨지 않는 문제가
 * 있었다(같은 `proposal_id`는 `notifiedIds`에 한 번 기록되면 다시 안 뜨므로).
 * `lastSyncAt`(직전에 동기화를 마친 시각, `localStorage`에 남겨 재마운트에도
 * 살아남음)과 메일 자체의 수신 시각을 비교하는 방식으로 바꿔 이 문제를 없앴다.
 * `lastSyncAt`이 아직 없으면(이 브라우저에서 첫 실행) 적체분으로 보고 `false`. */
export function shouldToastProposal(
  proposal: Pick<TaskProposal, "source_type" | "due_at" | "metadata">,
  lastSyncAt: string | null,
  now: Date = new Date(),
): boolean {
  if (proposal.source_type === "calendar") return isCalendarProposalToday(proposal, now);
  if (proposal.source_type === "email") {
    if (!lastSyncAt) return false;
    const receivedAt = getProposalDisplayDate(proposal);
    if (!receivedAt) return false;
    const receivedTime = new Date(receivedAt).getTime();
    const cutoffTime = new Date(lastSyncAt).getTime();
    if (Number.isNaN(receivedTime) || Number.isNaN(cutoffTime)) return false;
    return receivedTime > cutoffTime;
  }
  return true;
}

/** 제안 카드에 보여줄 날짜 — 출처별로 값이 다른 곳에서 온다(2026-08-17 요청):
 * 이메일은 `metadata.received_at`(수신 시각, `due_at`은 email 제안에서 항상
 * `null`이라 못 씀), Calendar는 `due_at`(일정 시작 시각). 둘 다 없으면 `null`. */
export function getProposalDisplayDate(proposal: Pick<TaskProposal, "source_type" | "due_at" | "metadata">): string | null {
  if (proposal.source_type === "email") {
    const receivedAt = (proposal.metadata as Record<string, unknown> | null)?.received_at;
    return typeof receivedAt === "string" ? receivedAt : null;
  }
  return proposal.due_at;
}

/** 제안 카드 목록을 정렬한다(2026-08-17 요청) — 1순위: 이메일 먼저, Calendar
 * 나중. 2순위: 이메일은 수신 날짜 내림차순(최신 먼저), Calendar는 일정
 * 날짜 오름차순(임박한 순). 날짜가 없는 항목(파싱 실패 포함)은 그 출처
 * 그룹 안에서 맨 뒤로 보낸다 — 목록 맨 앞으로 잘못 끼어들지 않게. */
export function sortProposals<T extends Pick<TaskProposal, "source_type" | "due_at" | "metadata">>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    if (a.source_type !== b.source_type) return a.source_type === "email" ? -1 : 1;
    const aDate = getProposalDisplayDate(a);
    const bDate = getProposalDisplayDate(b);
    const aTime = aDate ? new Date(aDate).getTime() : NaN;
    const bTime = bDate ? new Date(bDate).getTime() : NaN;
    const aMissing = Number.isNaN(aTime);
    const bMissing = Number.isNaN(bTime);
    if (aMissing && bMissing) return 0;
    if (aMissing) return 1;
    if (bMissing) return -1;
    return a.source_type === "email" ? bTime - aTime : aTime - bTime;
  });
}

// 이름 있는 Entity: HTML 표준의 극히 일부 — 메일 Snippet에서 실제로 보이는
// 것들만 다룬다. 나머지는 숫자 Entity(&#39; · &#x27; 등) 처리로 커버된다.
const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/**
 * Gmail Snippet 등 서버가 원문 그대로 준 텍스트에 남은 HTML Entity(예:
 * `&#39;`)를 사람이 읽기 좋은 문자로 되돌린다. `<script>` 실행 경로가 없는
 * 순수 문자열 치환이라 `dangerouslySetInnerHTML` 없이도 안전하다.
 */
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity[0] === "#") {
      const codePoint = entity[1]?.toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isNaN(codePoint) ? match : String.fromCodePoint(codePoint);
    }
    return NAMED_HTML_ENTITIES[entity] ?? match;
  });
}

/**
 * `daily_briefing`의 `important_signals[].summary` 같이 서버가 최대 500자까지
 * 그대로 줄 수 있는 값을 카드 한두 줄 미리보기로 줄인다(14번 갭 문서 —
 * 실제 Gmail 제목+Snippet을 쓰기 시작하며 카드가 본문 길이만큼 늘어나 보이던
 * 문제). 공백에서 자연스럽게 끊어 단어 중간이 잘리지 않게 한다.
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
