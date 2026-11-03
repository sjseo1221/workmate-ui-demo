"use client";

// Workmate 어시스턴트 — 어느 화면에서든 우측 하단 플로팅 버튼으로 열고 닫는
// 전역 Drawer(2026-08-17, 15번 문서 "💬 Workmate 어시스턴트", 18번 문서 구현
// 계획). 기존 개발자용 검증 페이지(`/internal/skill-chat`, workmate-agent가
// 직접 서빙)와는 별개로, 최종 사용자가 실제로 쓰는 기능이다. 같은 내부
// 스킬챗 API(`/api/v1/internal/skill-chat/*`)를 그대로 재사용한다 — 이미
// 사용자 OIDC 세션으로 인증하는 경로라 새 백엔드 인증이 필요 없다.
//
// 2026-08-17: Skill 드롭다운 + 개별 입력 폼을 자연어 채팅으로 바꿨다(사용자
// 요청) — 어떤 Skill을 부를지는 이제 `assistant_ask` Skill 하나가 LLM으로
// 판단한다(`app/workflows/assistant_router.py`). 파괴적 동작(Action Item
// 거절·제안 무시·할 일 삭제)은 그 Skill이 먼저 "확인" 질문만 돌려주고, 이
// Drawer가 확인 버튼을 눌러야 같은 내용을 `confirmed_skill_id`로 다시
// 보내 실제로 실행한다 — 18번 문서 Human-in-the-loop 원칙을 그대로 지킨다.
//
// 대화 이력은 이 컴포넌트가 마운트돼 있는 동안(페이지 새로고침 전까지)만
// 메모리에 남는다 — 제안과 같은 원칙으로 서버에 영속 저장하지 않는다.

import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkmateAuth } from "@/lib/workmate-auth";
import { useProposalNotifications } from "@/lib/proposal-notifications";
import { ApiError, meetingsApi, skillChatApi } from "@/lib/workmate-api";
import { assistantAskInput, parseAssistantReply, type AssistantPendingAction } from "@/lib/workmate-format";
import type { SkillWarning } from "@/lib/workmate-types";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  status: "pending" | "done" | "error";
  text: string;
  warnings: SkillWarning[];
  pendingAction: AssistantPendingAction | null;
  // 확인 배너의 "확인" 버튼이 다시 보낼 원본 질문 — 사용자 메시지엔 항상
  // 자기 자신, Assistant 메시지엔 그 질문을 그대로 들고 있는다(위치로 찾지
  // 않기 위해서다).
  originalText: string;
};

const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;
const TERMINAL_FAILURE_STATES = new Set(["TASK_STATE_FAILED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED"]);
const CONTEXT_LIMIT = 20;
const HISTORY_LIMIT = 10;

export function AssistantDrawer() {
  const auth = useWorkmateAuth();
  const { proposals } = useProposalNotifications();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  function appendMessage(message: ChatMessage) {
    setMessages((prev) => [...prev, message]);
  }

  function updateMessage(id: string, patch: Partial<ChatMessage>) {
    setMessages((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  // Date.now()/Math.random()(고유 메시지 ID·Polling 시간 측정)는 렌더 중이
  // 아니라 사용자 조작으로 호출되는 이벤트 핸들러 안에서만 실행돼야 한다 —
  // `useCallback`으로 감싸 React Compiler의 순수성 검사를 통과한다
  // (`lib/use-skill.ts`의 `usePollingSkillRunner`와 같은 이유).
  const sendChat = useCallback(
    async (text: string, confirm?: { skillId: string; arguments: Record<string, unknown> }) => {
      if (busy || !text.trim()) return;
      setBusy(true);
      // 다음 요청에 실어 보낼 대화 이력 — 지금 추가할 이번 턴 메시지는 아직
      // 빠져 있는 상태(직전까지의 turn만) 그대로 스냅샷 뜬다. "신입사원
      // 환영회 언제?" 다음에 짧게 "신입사원"만 다시 보내는 식의 후속
      // 메시지가, 이 이력 없이는 새 대화로 오해받아 엉뚱하게 답했다
      // (2026-08-17, 실사용 중 발견).
      const history = messages
        .filter((message) => message.status === "done")
        .slice(-HISTORY_LIMIT)
        .map((message) => ({ role: message.role, text: message.text }));
      // 바로 앞 assistant 메시지가 아직 응답받지 않은 review_action_items 확인
      // 배너("이 Action Item을 할 일로 추가할까요?")를 띄운 상태라면, 그
      // action_item_id 순서를 Context로 함께 실어 보낸다 — 사용자가 배너
      // 버튼 대신 "1번만 할일에 추가해"처럼 자유 문장으로 답할 때 Router가
      // action_item_id를 지어내지 않고 정확히 골라 쓰게 한다(2026-08-17,
      // 실사용 중 발견 — 이 정보가 없어 manage_tasks로 잘못 빠지면서 회의
      // 근거 링크가 끊기는 버그의 원인이었다).
      const lastMessage = messages[messages.length - 1];
      const pendingActionItems =
        !confirm && lastMessage?.role === "assistant" && lastMessage.pendingAction?.skill_id === "review_action_items"
          ? (() => {
              const args = lastMessage.pendingAction!.arguments;
              const meetingId = typeof args.meeting_id === "string" ? args.meeting_id : null;
              const decisions = Array.isArray(args.decisions) ? args.decisions : [];
              if (!meetingId) return [];
              return decisions
                .filter((item): item is { action_item_id: string } => typeof item === "object" && item !== null && typeof (item as { action_item_id?: unknown }).action_item_id === "string")
                .map((item) => ({ meeting_id: meetingId, action_item_id: item.action_item_id }));
            })()
          : [];
      appendMessage({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: "user",
        status: "done",
        text: confirm ? "확인" : text,
        warnings: [],
        pendingAction: null,
        originalText: text,
      });
      const assistantId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      appendMessage({ id: assistantId, role: "assistant", status: "pending", text: "생각하는 중…", warnings: [], pendingAction: null, originalText: text });
      try {
        // 회의 목록은 Drawer를 연 시점에 한 번만 캐시해 두지 않고, 질문마다
        // "회의 관리"에서 매번 새로 가져온다 — 캐시된 목록을 계속 재사용하면
        // 그새 새로 생기거나 삭제된 회의를 놓친다(2026-08-17, 실사용 중
        // 발견 — 오래된 대화 내용을 사실인 것처럼 답에 섞어 쓰는 문제와
        // 함께 지적받음).
        const meetings = confirm ? [] : await meetingsApi.list(auth).catch(() => []);
        const input = confirm
          ? assistantAskInput(text, { confirmedSkillId: confirm.skillId, confirmedArguments: confirm.arguments })
          : assistantAskInput(text, {
              context: {
                meetings: meetings.slice(0, CONTEXT_LIMIT).map((meeting) => ({ meeting_id: meeting.meeting_id, title: meeting.title, has_analysis: meeting.has_analysis })),
                proposals: proposals.slice(0, CONTEXT_LIMIT).map((proposal) => {
                  const metadata = (proposal.metadata as Record<string, unknown> | null) ?? {};
                  return {
                    proposal_id: proposal.proposal_id,
                    title: proposal.title,
                    source_type: proposal.source_type,
                    message_id: proposal.source_type === "email" ? proposal.source_id : null,
                    calendar_id: proposal.source_type === "calendar" ? String(metadata.calendar_id ?? "") : null,
                    event_id: proposal.source_type === "calendar" ? String(metadata.event_id ?? "") : null,
                    due_at: proposal.due_at,
                  };
                }),
                ...(pendingActionItems.length > 0 ? { pending_action_items: pendingActionItems } : {}),
              },
              history,
            });
        const submitted = await skillChatApi.send(auth, "assistant_ask", input);
        // `assistant_ask`는 항상 비동기(SUBMITTED→WORKING→COMPLETED) 경로를
        // 탄다(`app/internal_chat.py`의 `_ASYNC_SKILLS`) — 어떤 Skill로 풀릴지
        // 호출 전엔 몰라 `analyze_meeting`처럼 오래 걸릴 수 있어서다.
        let finalText = submitted.artifact.text;
        if (submitted.state === "submitted") {
          const startedAt = Date.now();
          finalText = "";
          while (Date.now() - startedAt < POLL_TIMEOUT_MS) {
            const task = await skillChatApi.getTask(auth, submitted.task_id);
            const state = task.status.state;
            if (state === "TASK_STATE_COMPLETED") {
              finalText = task.artifacts?.[0]?.parts?.[0]?.text ?? "";
              break;
            }
            if (TERMINAL_FAILURE_STATES.has(state)) {
              throw new ApiError(task.status.message?.parts?.[0]?.text ?? "요청을 처리하지 못했습니다.", 0, null);
            }
            await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
          }
          if (!finalText) throw new ApiError("시간 내에 끝나지 않았습니다. 잠시 후 다시 시도하세요.", 0, null);
        }
        const parsed = parseAssistantReply(finalText);
        updateMessage(assistantId, { status: "done", text: parsed.reply, pendingAction: parsed.pending_action });
      } catch (err) {
        const message = err instanceof ApiError ? err.message : `예상치 못한 오류: ${(err as Error).message}`;
        updateMessage(assistantId, { status: "error", text: message });
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [auth.apiBase, auth.token, busy, proposals, messages],
  );

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    setChatInput("");
    void sendChat(text);
  }

  function dismissConfirmation(messageId: string) {
    updateMessage(messageId, { pendingAction: null });
  }

  // 확인을 누르면 같은 원본 질문(`originalText`)과 확인된 Skill·인자를 함께
  // 다시 보낸다 — Router가 다시 LLM에 묻지 않고 그대로 실행한다
  // (`app/workflows/assistant_router.py`의 `assistant_ask_workflow`).
  function confirmPendingAction(messageId: string, originalText: string, action: AssistantPendingAction) {
    updateMessage(messageId, { pendingAction: null });
    void sendChat(originalText, { skillId: action.skill_id, arguments: action.arguments });
  }

  // 모든 Hook 호출 뒤에 조건부 반환을 둔다 — Rules of Hooks(호출 순서 고정).
  if (!auth.token) return null;

  return (
    <>
      <button className="assistant-fab" onClick={() => setOpen((value) => !value)} aria-label="Workmate 어시스턴트">
        {open ? "✕" : "💬"}
      </button>
      {open && (
        <>
          <div className="assistant-scrim" onClick={() => setOpen(false)} />
          <aside className="assistant-drawer">
            <div className="assistant-head">
              <div className="icon">💬</div>
              <div>
                <b>Workmate 어시스턴트</b>
                <small>어느 화면에서든 바로 질문·요청하세요</small>
              </div>
              <button className="assistant-close" onClick={() => setOpen(false)} aria-label="닫기">
                ✕
              </button>
            </div>

            <div className="assistant-log">
              {!messages.length && (
                <div className="assistant-empty">
                  <p style={{ margin: 0, fontWeight: 700, color: "var(--ink)" }}>아직 대화가 없습니다</p>
                  <p style={{ fontSize: 12, margin: "6px 0 0" }}>예: &ldquo;오늘 브리핑 보여줘&rdquo;, &ldquo;이번 주 보고서 요약해줘&rdquo;, &ldquo;QA 리포트 작성 할 일로 등록해줘&rdquo;</p>
                </div>
              )}
              {messages.map((message) => (
                <div key={message.id} className={`chat-message ${message.role} ${message.status}`}>
                  <div className="chat-bubble">{message.text}</div>
                  {message.warnings.map((warning, index) => (
                    <p key={index} style={{ margin: "2px 0 0", fontSize: 11, color: "#9c6a1a" }}>
                      ⚠ {warning.source}: {warning.message}
                    </p>
                  ))}
                  {message.pendingAction && (
                    <div className="assistant-confirm">
                      <span>이대로 실행할까요?</span>
                      <button className="secondary" style={{ padding: "5px 9px", fontSize: 11 }} onClick={() => dismissConfirmation(message.id)}>
                        취소
                      </button>
                      <button
                        className="primary"
                        style={{ padding: "5px 9px", fontSize: 11 }}
                        disabled={busy}
                        onClick={() => confirmPendingAction(message.id, message.originalText, message.pendingAction!)}
                      >
                        확인
                      </button>
                    </div>
                  )}
                </div>
              ))}
              <div ref={logEndRef} />
            </div>

            <form className="chat-input-row" onSubmit={handleSubmit}>
              <input value={chatInput} onChange={(event) => setChatInput(event.target.value)} placeholder="무엇을 도와드릴까요?" disabled={busy} />
              <button type="submit" disabled={busy || !chatInput.trim()} aria-label="보내기">
                ➤
              </button>
            </form>
          </aside>
        </>
      )}
    </>
  );
}
