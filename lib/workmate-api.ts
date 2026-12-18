// workmate-agent `/api/v1/*` 호출 경계. React 컴포넌트는 이 모듈만 거쳐
// Fetch를 호출하고, 인증 헤더 조립과 오류 정규화는 여기서 끝낸다.
//
// 모듈 전역 상태를 두지 않고 매 호출마다 { apiBase, token }을 인자로
// 받는다 — 이 값은 `WorkmateAuthProvider`(lib/workmate-auth.tsx)가 React
// state로 들고 있으며, 어떤 storage에도 저장하지 않는다.

import type {
  ActionItem,
  CalendarSyncResponse,
  GmailSyncResponse,
  GoogleConnectionStart,
  GoogleConnectionStatus,
  Meeting,
  MeetingAnalysisResult,
  ProposalReviewResult,
  RecordingMeta,
  SkillChatResponse,
  SkillChatTaskSnapshot,
  Task,
  TaskStatus,
  TranscriptRow,
} from "./workmate-types";

export type WorkmateConfig = { apiBase: string; token: string };

export class ApiError extends Error {
  status: number;
  detail: unknown;
  constructor(message: string, status: number, detail: unknown) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

/** 토큰 입력 없이 쓰는 로컬 개발 모드를 나타내는 표식 접두사. 뒤에 담당자 이름이 붙는다. */
export const DEV_ASSIGNEE_PREFIX = "dev-assignee:";

function authHeaders(config: WorkmateConfig, extra: Record<string, string> = {}): Record<string, string> {
  const token = config.token.trim();
  if (!token) {
    throw new ApiError("Bearer Token을 입력하세요.", 0, null);
  }
  if (token.startsWith(DEV_ASSIGNEE_PREFIX)) {
    // 백엔드 `_authenticated_user_or_assignee`는 Authorization이 없을 때만 담당자 헤더를
    // 신뢰한다. 한글은 헤더에 그대로 못 싣으므로 percent-encode한다.
    const name = token.slice(DEV_ASSIGNEE_PREFIX.length);
    return { "X-Workmate-Assignee": encodeURIComponent(name), ...extra };
  }
  return { Authorization: `Bearer ${token}`, ...extra };
}

async function readJson(response: Response) {
  const raw = await response.text();
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = raw;
  }
  if (!response.ok) {
    const detail = parsed && typeof parsed === "object" ? (parsed as { detail?: unknown }).detail ?? parsed : parsed;
    const message = typeof detail === "string" ? detail : JSON.stringify(detail);
    throw new ApiError(`HTTP ${response.status}: ${message}`, response.status, detail);
  }
  return parsed;
}

async function apiFetch<T>(
  config: WorkmateConfig,
  path: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const response = await fetch(`${config.apiBase}${path}`, {
    method: options.method ?? "GET",
    headers: {
      ...authHeaders(config, options.headers),
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  return readJson(response) as Promise<T>;
}

async function apiUpload<T>(config: WorkmateConfig, path: string, formData: FormData): Promise<T> {
  const response = await fetch(`${config.apiBase}${path}`, {
    method: "POST",
    headers: authHeaders(config),
    body: formData,
  });
  return readJson(response) as Promise<T>;
}

export async function checkHealth(apiBase: string): Promise<{ ok: boolean; status: number }> {
  const response = await fetch(`${apiBase}/health/ready`);
  return { ok: response.ok, status: response.status };
}

/**
 * `text/event-stream` 응답을 직접 읽는다.
 *
 * 브라우저 표준 `EventSource`는 커스텀 헤더(Authorization)를 보낼 수 없어
 * OIDC Bearer Token이 필요한 `/api/v1/notifications/stream`에는 쓸 수
 * 없다. 대신 `fetch` + `ReadableStream`으로 SSE 프레이밍을 직접 파싱한다.
 */
export async function streamSse(
  config: WorkmateConfig,
  path: string,
  onBlock: (block: string) => void,
  signal: AbortSignal,
  onOpen?: () => void,
): Promise<void> {
  const response = await fetch(`${config.apiBase}${path}`, { headers: authHeaders(config), signal });
  if (!response.ok || !response.body) {
    throw new ApiError(`HTTP ${response.status}: SSE 연결 실패`, response.status, null);
  }
  // 호출자가 재연결 시도 간격(Backoff)을 관리할 때, 연결이 실제로 한 번이라도
  // 열렸었는지 구분할 수 있게 알려준다 — 즉시 실패(예: 인증 오류)와 한동안
  // 잘 받다가 끊긴 경우를 같은 속도로 재시도하면 전자는 서버를 불필요하게
  // 두드리고 후자는 복구가 느려진다.
  onOpen?.();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let boundary: number;
    while ((boundary = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      if (block.trim()) onBlock(block);
    }
  }
}

export const proposalsApi = {
  reviewEmail: (config: WorkmateConfig, payload: { message_id: string; decision: "approve" | "ignore"; task?: unknown; allow_similar_duplicate?: boolean }, idempotencyKey: string) =>
    apiFetch<ProposalReviewResult>(config, "/api/v1/email-task-proposals:review", { method: "POST", body: payload, headers: { "Idempotency-Key": idempotencyKey } }),
  reviewCalendar: (config: WorkmateConfig, payload: { calendar_id: string; event_id: string; decision: "approve" | "ignore"; task?: unknown; allow_similar_duplicate?: boolean }, idempotencyKey: string) =>
    apiFetch<ProposalReviewResult>(config, "/api/v1/calendar-task-proposals:review", { method: "POST", body: payload, headers: { "Idempotency-Key": idempotencyKey } }),
};

export const devGmailSyncApi = {
  trigger: (config: WorkmateConfig, limit = 5) => apiFetch<GmailSyncResponse>(config, `/api/v1/dev/gmail-sync?limit=${limit}`, { method: "POST" }),
};

export const devCalendarSyncApi = {
  trigger: (config: WorkmateConfig) => apiFetch<CalendarSyncResponse>(config, "/api/v1/dev/calendar-sync", { method: "POST" }),
};

// 사용자가 "제안함" 화면에서 직접 자기 Google 계정을 연결하는 웹 OAuth 흐름
// (app/google_oauth_web.py, 2026-08-18). `start()`가 돌려주는 `authorization_url`로
// 컴포넌트가 직접 `window.location.href`를 옮긴다 — 이동 자체엔 Bearer Token이
// 필요 없어서(Google이 그 헤더를 받을 수 없다), 이 조회 단계에서만 인증한다.
export const googleAuthApi = {
  status: (config: WorkmateConfig) => apiFetch<GoogleConnectionStatus>(config, "/api/v1/auth/google/status"),
  start: (config: WorkmateConfig) => apiFetch<GoogleConnectionStart>(config, "/api/v1/auth/google/start"),
  disconnect: (config: WorkmateConfig) => apiFetch<GoogleConnectionStatus>(config, "/api/v1/auth/google/disconnect", { method: "POST" }),
};

export const skillChatApi = {
  send: (config: WorkmateConfig, skillId: string, input: Record<string, unknown>) =>
    apiFetch<SkillChatResponse>(config, "/api/v1/internal/skill-chat/messages", { method: "POST", body: { skill_id: skillId, input } }),
  // `analyze_meeting`처럼 `state: "submitted"`로 즉시 응답하는 Skill의 진행 상태를
  // 확인한다 — A2A `Task` Snapshot 원형 그대로 돌아온다(2026-08-16, 17번 갭 문서 #7).
  getTask: (config: WorkmateConfig, taskId: string) =>
    apiFetch<SkillChatTaskSnapshot>(config, `/api/v1/internal/skill-chat/tasks/${encodeURIComponent(taskId)}`),
};

export const tasksApi = {
  list: (config: WorkmateConfig, params: { status?: TaskStatus; due_before?: string; include_deleted?: boolean } = {}) => {
    const query = new URLSearchParams();
    if (params.status) query.set("status", params.status);
    if (params.due_before) query.set("due_before", params.due_before);
    if (params.include_deleted) query.set("include_deleted", "true");
    const qs = query.toString();
    return apiFetch<Task[]>(config, `/api/v1/tasks${qs ? `?${qs}` : ""}`);
  },
  create: (
    config: WorkmateConfig,
    payload: { title: string; status?: TaskStatus; priority_hint?: number | null; due_at?: string | null },
  ) => apiFetch<Task>(config, "/api/v1/tasks", { method: "POST", body: { ...payload, source_type: "manual" } }),
  update: (config: WorkmateConfig, taskId: string, payload: Partial<Pick<Task, "title" | "status" | "priority_hint" | "due_at">>) =>
    apiFetch<Task>(config, `/api/v1/tasks/${encodeURIComponent(taskId)}`, { method: "PATCH", body: payload }),
  remove: (config: WorkmateConfig, taskId: string) =>
    apiFetch<void>(config, `/api/v1/tasks/${encodeURIComponent(taskId)}`, { method: "DELETE" }),
};

export const meetingsApi = {
  list: (config: WorkmateConfig) => apiFetch<Meeting[]>(config, "/api/v1/meetings"),
  get: (config: WorkmateConfig, meetingId: string) => apiFetch<Meeting>(config, `/api/v1/meetings/${encodeURIComponent(meetingId)}`),
  create: (config: WorkmateConfig, payload: { title: string; started_at?: string | null; meeting_id?: string }) =>
    apiFetch<Meeting>(config, "/api/v1/meetings", { method: "POST", body: payload }),
  // Soft Delete — 목록·상세 조회에서 더는 보이지 않는다(2026-08-17, 사용자 요청).
  delete: (config: WorkmateConfig, meetingId: string) =>
    apiFetch<void>(config, `/api/v1/meetings/${encodeURIComponent(meetingId)}`, { method: "DELETE" }),
  transcript: (config: WorkmateConfig, meetingId: string) =>
    apiFetch<TranscriptRow[]>(config, `/api/v1/meetings/${encodeURIComponent(meetingId)}/transcript`),
  uploadRecording: (config: WorkmateConfig, meetingId: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return apiUpload<RecordingMeta>(config, `/api/v1/meetings/${encodeURIComponent(meetingId)}/recordings`, form);
  },
  approveAction: (config: WorkmateConfig, meetingId: string, actionItemId: string, payload: { title: string; evidence_text: string }) =>
    apiFetch<{ action_item_id: string; approval_status: string; task_id: string; idempotent: boolean }>(
      config,
      `/api/v1/meetings/${encodeURIComponent(meetingId)}/actions/${encodeURIComponent(actionItemId)}/approve`,
      { method: "POST", body: payload },
    ),
  // `analyze_meeting`이 저장해 둔 요약·Action Item을 재조회한다 — 다시 분석을
  // 돌리지 않는다(2026-08-16, 17번 갭 문서 #10). `analyze_meeting`이 비동기
  // Task로 완료된 뒤(#7) 최종 결과를 가져오는 용도로도 쓴다.
  getAnalysis: (config: WorkmateConfig, meetingId: string) =>
    apiFetch<MeetingAnalysisResult>(config, `/api/v1/meetings/${encodeURIComponent(meetingId)}/analysis`),
  reviewActions: (
    config: WorkmateConfig,
    meetingId: string,
    decisions: { action_item_id: string; decision: "approve" | "edit" | "reject"; changes?: Record<string, unknown> }[],
  ) =>
    apiFetch<{ results: { action_item_id: string; decision: string; approval_status: string; task_id: string | null }[] }>(
      config,
      `/api/v1/meetings/${encodeURIComponent(meetingId)}/actions:review`,
      { method: "POST", body: { decisions } },
    ),
};

export type { ActionItem };
