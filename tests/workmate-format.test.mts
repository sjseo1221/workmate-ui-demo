import test from "node:test";
import assert from "node:assert/strict";
import {
  formatDateTime,
  formatKoreanDate,
  shiftIsoDate,
  todayIsoDate,
  defaultWeeklyReportWeekOf,
  decodeJwtSubject,
  taskStatusBadge,
  summarizeTaskCounts,
  dailyBriefingInput,
  rankPrioritiesInput,
  weeklyReportInput,
  analyzeMeetingInput,
  searchMeetingsInput,
  movementLabel,
  matchesQuery,
  parseSseBlock,
  decodeHtmlEntities,
  truncateText,
  isCalendarProposalToday,
  shouldToastProposal,
  getProposalDisplayDate,
  sortProposals,
  getMeetingAnalysisInput,
  reviewActionItemsInput,
  reviewProposalInput,
  manageTasksInput,
  summarizeSkillResult,
  assistantAskInput,
  parseAssistantReply,
} from "../lib/workmate-format.ts";

test("formatDateTime renders a stable local shape and passes through empty values", () => {
  assert.equal(formatDateTime(null), "-");
  assert.equal(formatDateTime(undefined), "-");
  assert.match(formatDateTime("2026-08-14T09:05:00Z"), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test("formatKoreanDate renders M월 D일 and passes through empty values", () => {
  assert.equal(formatKoreanDate(null), "-");
  assert.match(formatKoreanDate("2026-08-14T00:00:00Z"), /^\d{1,2}월 \d{1,2}일$/);
});

test("decodeJwtSubject reads the sub claim without verifying the signature", () => {
  const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: "user-123" })).toString("base64url");
  assert.equal(decodeJwtSubject(`${header}.${payload}.sig`), "user-123");
});

test("decodeJwtSubject returns null for malformed input instead of throwing", () => {
  assert.equal(decodeJwtSubject("not-a-jwt"), null);
  assert.equal(decodeJwtSubject(""), null);
});

test("taskStatusBadge maps blocked to the Korean label the CSS '.status.지연' selector targets", () => {
  assert.equal(taskStatusBadge("blocked"), "지연");
  assert.equal(taskStatusBadge("in_progress"), "진행 중");
  assert.equal(taskStatusBadge("done"), "완료");
});

test("summarizeTaskCounts counts each status", () => {
  const tasks = [{ status: "todo" as const }, { status: "todo" as const }, { status: "blocked" as const }];
  const counts = summarizeTaskCounts(tasks);
  assert.equal(counts.todo, 2);
  assert.equal(counts.blocked, 1);
  assert.equal(counts.done, 0);
});

test("skill input builders match the approved schema field names", () => {
  assert.deepEqual(dailyBriefingInput(), { schema_version: "1.0", skill_id: "daily_briefing", timezone: "Asia/Seoul", locale: "ko-KR" });
  assert.deepEqual(rankPrioritiesInput(), {
    schema_version: "1.0",
    skill_id: "rank_priorities",
    timezone: "Asia/Seoul",
    locale: "ko-KR",
    compare_with_previous: true,
  });
  assert.deepEqual(weeklyReportInput(), { schema_version: "1.0", skill_id: "weekly_report", timezone: "Asia/Seoul", locale: "ko-KR" });
});

test("weeklyReportInput carries week_of only when given", () => {
  const withWeek = weeklyReportInput("2026-08-03");
  assert.equal(withWeek.week_of, "2026-08-03");
  assert.equal("week_of" in weeklyReportInput(), false);
});

test("analyzeMeetingInput carries the meeting_id required by the schema", () => {
  const input = analyzeMeetingInput("meeting-1");
  assert.equal(input.skill_id, "analyze_meeting");
  assert.equal(input.meeting_id, "meeting-1");
});

test("searchMeetingsInput defaults limit to 5 and carries the query", () => {
  const input = searchMeetingsInput("QA 빌드 일정");
  assert.equal(input.query, "QA 빌드 일정");
  assert.equal(input.limit, 5);
  assert.equal("filters" in input, false);
});

test("searchMeetingsInput carries only the non-empty filter fields it was given", () => {
  const withDates = searchMeetingsInput("QA 빌드 일정", 5, { date_from: "2026-08-01", date_to: "2026-08-10" });
  assert.deepEqual(withDates.filters, { date_from: "2026-08-01", date_to: "2026-08-10" });

  const withMeetingIds = searchMeetingsInput("QA 빌드 일정", 5, { meeting_ids: ["meeting-1"] });
  assert.deepEqual(withMeetingIds.filters, { meeting_ids: ["meeting-1"] });

  const allEmpty = searchMeetingsInput("QA 빌드 일정", 5, { date_from: "", meeting_ids: [] });
  assert.equal("filters" in allEmpty, false);
});

test("movementLabel describes rank changes using the priority_ranking change types", () => {
  assert.equal(movementLabel("moved_up", 3, 2), "↑ 1단계 상승");
  assert.equal(movementLabel("moved_down", 1, 3), "↓ 2단계 하락");
  assert.equal(movementLabel("entered", null, 1), "신규 진입");
  assert.equal(movementLabel("unchanged", 1, 1), null);
});

test("matchesQuery is case-insensitive and treats a blank query as matching everything", () => {
  assert.equal(matchesQuery("QA 서버 빌드 배포", "qa"), true);
  assert.equal(matchesQuery("QA 서버 빌드 배포", "로그인"), false);
  assert.equal(matchesQuery("아무 제목", "   "), true);
});

test("parseSseBlock parses a task_proposal event block", () => {
  const block = 'event: task_proposal\ndata: {"proposal_id":"email-1","title":"QA 확인"}';
  assert.deepEqual(parseSseBlock(block), { event: "task_proposal", data: { proposal_id: "email-1", title: "QA 확인" } });
});

test("parseSseBlock defaults to the message event when none is given", () => {
  assert.deepEqual(parseSseBlock('data: {"ok":true}'), { event: "message", data: { ok: true } });
});

test("parseSseBlock returns null when the block carries no data line", () => {
  assert.equal(parseSseBlock(": heartbeat"), null);
});

test("decodeHtmlEntities restores the numeric entity Gmail snippets actually contain", () => {
  assert.equal(decodeHtmlEntities("&#39;신규 펫 합성 시스템&#39; 기획서"), "'신규 펫 합성 시스템' 기획서");
});

test("decodeHtmlEntities handles hex numeric entities and common named entities", () => {
  assert.equal(decodeHtmlEntities("&#x27;quoted&#x27;"), "'quoted'");
  assert.equal(decodeHtmlEntities("Tom &amp; Jerry &lt;3&gt;"), "Tom & Jerry <3>");
});

test("decodeHtmlEntities leaves plain text without entities untouched", () => {
  assert.equal(decodeHtmlEntities("평범한 텍스트입니다"), "평범한 텍스트입니다");
});

test("decodeHtmlEntities leaves unrecognized entity-like sequences as-is", () => {
  assert.equal(decodeHtmlEntities("&notarealentity;"), "&notarealentity;");
});

test("truncateText passes short text through untouched", () => {
  assert.equal(truncateText("짧은 문구", 140), "짧은 문구");
});

test("truncateText cuts long text at a word boundary and adds an ellipsis", () => {
  const long = "신규 게임 기획 회의 일정 안내 — 다음 주 일정 조율 부탁드립니다 " + "본문 ".repeat(50);
  const result = truncateText(long, 40);
  assert.ok(result.length <= 41);
  assert.ok(result.endsWith("…"));
  assert.equal(result.endsWith(" …"), false);
});

test("truncateText falls back to a hard cut when there is no early space to break at", () => {
  const noSpaces = "가".repeat(200);
  const result = truncateText(noSpaces, 50);
  assert.equal(result, "가".repeat(50) + "…");
});

test("shiftIsoDate moves a plain date by the given number of days", () => {
  assert.equal(shiftIsoDate("2026-08-17", -7), "2026-08-10");
  assert.equal(shiftIsoDate("2026-08-17", 7), "2026-08-24");
  assert.equal(shiftIsoDate("2026-08-17", 0), "2026-08-17");
});

test("todayIsoDate reads local date fields instead of converting to UTC", () => {
  // UTC보다 시간대가 앞선 사용자(한국 등)의 로컬 자정 근처에서 UTC 변환을
  // 쓰면 날짜가 하루 밀린다 — 로컬 getter만 쓰는지 확인한다.
  assert.equal(todayIsoDate(new Date(2026, 7, 17, 0, 30, 0)), "2026-08-17");
  assert.equal(todayIsoDate(new Date(2026, 7, 17, 23, 30, 0)), "2026-08-17");
});

test("defaultWeeklyReportWeekOf is today minus 7 days, not the upcoming week", () => {
  // 실사용 중 발견한 버그(2026-08-17)의 회귀 테스트 — "주간 업무보고" 화면이
  // 날짜를 고르지 않았을 때 서버 기본값("이번 주" = 오늘부터 7일)을 그대로
  // 썼다. "주간보고"는 관행적으로 지난 한 주를 되짚는 보고이므로 화면
  // 기본값은 항상 오늘-7일이어야 한다.
  assert.equal(defaultWeeklyReportWeekOf(new Date(2026, 7, 17)), "2026-08-10");
});

test("isCalendarProposalToday is true only when due_at falls on the given local date", () => {
  const now = new Date(2026, 7, 17, 15, 0, 0); // 2026-08-17 15:00 local
  assert.equal(isCalendarProposalToday({ due_at: new Date(2026, 7, 17, 9, 0, 0).toISOString() }, now), true);
  assert.equal(isCalendarProposalToday({ due_at: new Date(2026, 7, 16, 23, 59, 0).toISOString() }, now), false);
  assert.equal(isCalendarProposalToday({ due_at: new Date(2026, 7, 18, 0, 1, 0).toISOString() }, now), false);
});

test("isCalendarProposalToday returns false when due_at is missing or unparseable", () => {
  const now = new Date(2026, 7, 17, 15, 0, 0);
  assert.equal(isCalendarProposalToday({ due_at: null }, now), false);
  assert.equal(isCalendarProposalToday({ due_at: "not-a-date" }, now), false);
});

test("shouldToastProposal only allows calendar toasts for today's events", () => {
  const now = new Date(2026, 7, 17, 15, 0, 0);
  const lastSyncAt = new Date(2026, 7, 17, 14, 0, 0).toISOString();
  assert.equal(shouldToastProposal({ source_type: "calendar", due_at: new Date(2026, 7, 17, 9, 0, 0).toISOString(), metadata: null }, lastSyncAt, now), true);
  assert.equal(shouldToastProposal({ source_type: "calendar", due_at: new Date(2026, 7, 18, 9, 0, 0).toISOString(), metadata: null }, lastSyncAt, now), false);
  // `lastSyncAt`이 아직 없어도(적체분 취급 기준선 없음) "당일"이면 그대로 뜬다 —
  // 이메일과 달리 이 판단 기준은 도착 시점이 아니라 일정 날짜 하나뿐이다.
  assert.equal(shouldToastProposal({ source_type: "calendar", due_at: new Date(2026, 7, 17, 9, 0, 0).toISOString(), metadata: null }, null, now), true);
});

test("shouldToastProposal only allows email toasts received after the last sync", () => {
  const lastSyncAt = new Date(2026, 7, 17, 14, 0, 0).toISOString();
  const before = { source_type: "email" as const, due_at: null, metadata: { received_at: new Date(2026, 7, 17, 13, 0, 0).toISOString() } };
  const after = { source_type: "email" as const, due_at: null, metadata: { received_at: new Date(2026, 7, 17, 15, 0, 0).toISOString() } };
  assert.equal(shouldToastProposal(before, lastSyncAt), false);
  assert.equal(shouldToastProposal(after, lastSyncAt), true);
  // 기준 시각(`lastSyncAt`) 자체가 없으면(이 브라우저에서 첫 실행) 적체분으로 보고 스킵.
  assert.equal(shouldToastProposal(after, null), false);
  // 메일 자체에 수신 시각이 없으면(옛 응답 등) 안전하게 스킵.
  assert.equal(shouldToastProposal({ source_type: "email", due_at: null, metadata: null }, lastSyncAt), false);
});

test("getProposalDisplayDate reads email dates from metadata.received_at and calendar dates from due_at", () => {
  assert.equal(
    getProposalDisplayDate({ source_type: "email", due_at: null, metadata: { received_at: "2026-08-15T09:00:00+00:00" } }),
    "2026-08-15T09:00:00+00:00",
  );
  assert.equal(getProposalDisplayDate({ source_type: "email", due_at: "2026-08-20T00:00:00+00:00", metadata: null }), null);
  assert.equal(getProposalDisplayDate({ source_type: "calendar", due_at: "2026-08-20T09:00:00+00:00", metadata: null }), "2026-08-20T09:00:00+00:00");
});

test("sortProposals puts every email ahead of every calendar item", () => {
  const items = [
    { source_type: "calendar" as const, due_at: "2026-08-18T09:00:00+00:00", metadata: null },
    { source_type: "email" as const, due_at: null, metadata: { received_at: "2026-08-10T09:00:00+00:00" } },
    { source_type: "calendar" as const, due_at: "2026-08-17T09:00:00+00:00", metadata: null },
    { source_type: "email" as const, due_at: null, metadata: { received_at: "2026-08-16T09:00:00+00:00" } },
  ];
  const sorted = sortProposals(items);
  assert.deepEqual(sorted.map((item) => item.source_type), ["email", "email", "calendar", "calendar"]);
});

test("sortProposals orders emails by received date descending (newest first)", () => {
  const items = [
    { source_type: "email" as const, due_at: null, metadata: { received_at: "2026-08-10T09:00:00+00:00" } },
    { source_type: "email" as const, due_at: null, metadata: { received_at: "2026-08-16T09:00:00+00:00" } },
    { source_type: "email" as const, due_at: null, metadata: { received_at: "2026-08-13T09:00:00+00:00" } },
  ];
  const sorted = sortProposals(items);
  assert.deepEqual(
    sorted.map((item) => item.metadata?.received_at),
    ["2026-08-16T09:00:00+00:00", "2026-08-13T09:00:00+00:00", "2026-08-10T09:00:00+00:00"],
  );
});

test("sortProposals orders calendar items by event date ascending (soonest first)", () => {
  const items = [
    { source_type: "calendar" as const, due_at: "2026-08-20T09:00:00+00:00", metadata: null },
    { source_type: "calendar" as const, due_at: "2026-08-17T09:00:00+00:00", metadata: null },
    { source_type: "calendar" as const, due_at: "2026-08-18T09:00:00+00:00", metadata: null },
  ];
  const sorted = sortProposals(items);
  assert.deepEqual(
    sorted.map((item) => item.due_at),
    ["2026-08-17T09:00:00+00:00", "2026-08-18T09:00:00+00:00", "2026-08-20T09:00:00+00:00"],
  );
});

test("sortProposals pushes items with a missing or unparseable date to the end of their group", () => {
  const items = [
    { source_type: "calendar" as const, due_at: null, metadata: null },
    { source_type: "calendar" as const, due_at: "2026-08-18T09:00:00+00:00", metadata: null },
    { source_type: "email" as const, due_at: null, metadata: { received_at: "not-a-date" } },
    { source_type: "email" as const, due_at: null, metadata: { received_at: "2026-08-16T09:00:00+00:00" } },
  ];
  const sorted = sortProposals(items);
  assert.deepEqual(sorted.map((item) => item.metadata?.received_at ?? item.due_at), [
    "2026-08-16T09:00:00+00:00",
    "not-a-date",
    "2026-08-18T09:00:00+00:00",
    null,
  ]);
});

test("getMeetingAnalysisInput carries the meeting_id and skill_id required by the schema", () => {
  const input = getMeetingAnalysisInput("meeting-1");
  assert.equal(input.skill_id, "get_meeting_analysis");
  assert.equal(input.meeting_id, "meeting-1");
});

test("reviewActionItemsInput carries meeting_id and the decisions array as-is", () => {
  const decisions = [{ action_item_id: "a-1", decision: "approve" as const }];
  const input = reviewActionItemsInput("meeting-1", decisions);
  assert.equal(input.skill_id, "review_action_items");
  assert.equal(input.meeting_id, "meeting-1");
  assert.deepEqual(input.decisions, decisions);
});

test("reviewProposalInput spreads the given params under the base skill fields", () => {
  const input = reviewProposalInput({ source_type: "email", decision: "ignore", message_id: "msg-1" });
  assert.equal(input.skill_id, "review_proposal");
  assert.equal(input.source_type, "email");
  assert.equal(input.decision, "ignore");
  assert.equal(input.message_id, "msg-1");
});

test("manageTasksInput spreads the given params under the base skill fields", () => {
  const input = manageTasksInput({ action: "create", title: "QA 리포트 작성" });
  assert.equal(input.skill_id, "manage_tasks");
  assert.equal(input.action, "create");
  assert.equal(input.title, "QA 리포트 작성");
});

test("summarizeSkillResult prefers markdown over data or fallback text whenever it is non-blank", () => {
  const result = summarizeSkillResult("daily_briefing", { calendar_events: [] }, "  ## 요약\n내용  ", '{"raw":"json"}');
  assert.equal(result, "## 요약\n내용");
});

test("summarizeSkillResult falls back to fallbackText when markdown is blank and data is not an object", () => {
  assert.equal(summarizeSkillResult("daily_briefing", null, null, '{"raw":"json"}'), '{"raw":"json"}');
  assert.equal(summarizeSkillResult("daily_briefing", "not-an-object", "   ", '{"raw":"json"}'), '{"raw":"json"}');
});

test("summarizeSkillResult falls back to fallbackText for an unrecognized type", () => {
  assert.equal(summarizeSkillResult("unknown_type", { anything: 1 }, null, '{"raw":"json"}'), '{"raw":"json"}');
  assert.equal(summarizeSkillResult(undefined, { anything: 1 }, undefined, '{"raw":"json"}'), '{"raw":"json"}');
});

test("summarizeSkillResult renders daily_briefing counts and a Top 3 priority list", () => {
  const data = {
    calendar_events: [{}, {}],
    important_signals: [{}],
    priorities: [
      { title: "주간 보고서 작성", score: 78 },
      { title: "회의 준비", score: 65 },
    ],
  };
  const result = summarizeSkillResult("daily_briefing", data, null, "fallback");
  assert.equal(result, "오늘 일정 2건, 중요 업무 신호 1건\n\n우선순위 Top 3\n1. 주간 보고서 작성 (78점)\n2. 회의 준비 (65점)");
});

test("summarizeSkillResult renders daily_briefing without a priorities section when priorities is empty", () => {
  const result = summarizeSkillResult("daily_briefing", { calendar_events: [], important_signals: [] }, null, "fallback");
  assert.equal(result, "오늘 일정 0건, 중요 업무 신호 0건");
});

test("summarizeSkillResult renders priority_ranking as a numbered list or a no-results message", () => {
  const data = { priorities: [{ title: "긴급 버그 수정", score: 91 }] };
  assert.equal(summarizeSkillResult("priority_ranking", data, null, "fallback"), "1. 긴급 버그 수정 (91점)");
  assert.equal(summarizeSkillResult("priority_ranking", { priorities: [] }, null, "fallback"), "우선순위 계산 결과가 없습니다.");
});

test("summarizeSkillResult renders grounded_answer with its cited sources", () => {
  const data = {
    answer: "다음 주 월요일까지입니다.",
    sources: [{ meeting_title: "주간 싱크", quote: "마감은 다음 주 월요일" }],
  };
  const result = summarizeSkillResult("grounded_answer", data, null, "fallback");
  assert.equal(result, '다음 주 월요일까지입니다.\n\n출처\n- 주간 싱크: "마감은 다음 주 월요일"');
});

test("summarizeSkillResult renders grounded_answer without a source section when there are no sources", () => {
  const result = summarizeSkillResult("grounded_answer", { answer: "네, 맞습니다.", sources: [] }, null, "fallback");
  assert.equal(result, "네, 맞습니다.");
});

test("summarizeSkillResult renders meeting_analysis with its summary and action item count", () => {
  const data = { summary: "예산안을 다음 주까지 확정하기로 했다.", action_items: [{}, {}, {}] };
  const result = summarizeSkillResult("meeting_analysis", data, null, "fallback");
  assert.equal(result, "예산안을 다음 주까지 확정하기로 했다.\n\nAction Item 3건");
});

test("summarizeSkillResult renders meeting_analysis action item count alone when there is no summary", () => {
  const result = summarizeSkillResult("meeting_analysis", { action_items: [] }, null, "fallback");
  assert.equal(result, "Action Item 0건");
});

test("assistantAskInput carries text alone when no context or confirmation is given", () => {
  const input = assistantAskInput("오늘 브리핑 보여줘");
  assert.equal(input.skill_id, "assistant_ask");
  assert.equal(input.text, "오늘 브리핑 보여줘");
  assert.equal("context" in input, false);
  assert.equal("history" in input, false);
  assert.equal("confirmed_skill_id" in input, false);
});

test("assistantAskInput carries context when given", () => {
  const input = assistantAskInput("스프린트 리뷰 분석해줘", { context: { meetings: [{ meeting_id: "m-1", title: "스프린트 리뷰" }] } });
  assert.deepEqual(input.context, { meetings: [{ meeting_id: "m-1", title: "스프린트 리뷰" }] });
});

test("assistantAskInput carries history when it has turns", () => {
  const history = [
    { role: "user" as const, text: "싱잉사원 환영회 언제?" },
    { role: "assistant" as const, text: "'싱잉사원 환영회' 일정 정보가 없습니다." },
  ];
  const input = assistantAskInput("신입사원", { history });
  assert.deepEqual(input.history, history);
});

test("assistantAskInput omits history when it is empty", () => {
  const input = assistantAskInput("오늘 브리핑 보여줘", { history: [] });
  assert.equal("history" in input, false);
});

test("assistantAskInput carries confirmed_skill_id and defaults confirmed_arguments to an empty object", () => {
  const input = assistantAskInput("응 무시해줘", { confirmedSkillId: "review_proposal" });
  assert.equal(input.confirmed_skill_id, "review_proposal");
  assert.deepEqual(input.confirmed_arguments, {});
});

test("assistantAskInput carries the given confirmed_arguments", () => {
  const args = { source_type: "email", decision: "ignore", message_id: "msg-9" };
  const input = assistantAskInput("응 무시해줘", { confirmedSkillId: "review_proposal", confirmedArguments: args });
  assert.deepEqual(input.confirmed_arguments, args);
});

test("parseAssistantReply reads the reply envelope produced by assistant_ask_workflow", () => {
  const text = JSON.stringify({ type: "assistant_reply", data: { reply: "오늘 일정은 없어요.", executed_skill_id: "daily_briefing", pending_action: null } });
  const result = parseAssistantReply(text);
  assert.equal(result.reply, "오늘 일정은 없어요.");
  assert.equal(result.executed_skill_id, "daily_briefing");
  assert.equal(result.pending_action, null);
});

test("parseAssistantReply reads a pending confirmation action", () => {
  const text = JSON.stringify({
    type: "assistant_reply",
    data: { reply: "이 Action Item을 거절할까요?", executed_skill_id: null, pending_action: { skill_id: "review_action_items", arguments: { meeting_id: "m-1" } } },
  });
  const result = parseAssistantReply(text);
  assert.deepEqual(result.pending_action, { skill_id: "review_action_items", arguments: { meeting_id: "m-1" } });
});

test("parseAssistantReply falls back to the raw text when it is not a recognizable envelope", () => {
  assert.deepEqual(parseAssistantReply("완료"), { reply: "완료", executed_skill_id: null, pending_action: null });
  assert.deepEqual(parseAssistantReply("not json at all"), { reply: "not json at all", executed_skill_id: null, pending_action: null });
});
