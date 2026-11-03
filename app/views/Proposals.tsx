"use client";

// "제안함" 화면. 실제 SSE 연결은 `lib/proposal-notifications.tsx`의
// Provider가 화면 전환과 무관하게 앱 전체에서 유지한다 — 이 화면은 그
// 결과(제안 목록)를 보여주고 승인/무시만 처리한다. 예전에는 이 화면이 직접
// SSE를 구독해서, 다른 화면으로 이동하면 연결이 끊겨 도착한 제안을
// 놓쳤다.
//
// 목업 초기 디자인에는 없던 화면이라 `.panel`/`.primary`/`.secondary` 같은
// 기존 토큰만 재사용하고 새 색상은 추가하지 않았다.

import { useEffect, useState } from "react";
import { useWorkmateAuth } from "@/lib/workmate-auth";
import { useProposalNotifications } from "@/lib/proposal-notifications";
import { ApiError, devCalendarSyncApi, devGmailSyncApi, googleAuthApi } from "@/lib/workmate-api";
import { reviewProposal } from "@/lib/proposal-review";
import { decodeHtmlEntities, formatDateTime, getProposalDisplayDate, sortProposals } from "@/lib/workmate-format";
import type { Task, TaskProposal } from "@/lib/workmate-types";
import { RequireToken, ErrorState } from "./shared";

export function Proposals() {
  const auth = useWorkmateAuth();
  const { proposals, connected, connectError, removeProposal, clearProposals, markAllSeen, desktopPermission, requestDesktopPermission } = useProposalNotifications();
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const [calendarSyncing, setCalendarSyncing] = useState(false);
  const [calendarSyncNote, setCalendarSyncNote] = useState<string | null>(null);
  // "제안함"에서 직접 자기 Google 계정을 연결하는 웹 OAuth 흐름(2026-08-18) —
  // null="아직 모름"(로딩 중), true/false="연결 상태 확인됨". 연결 안 됐어도
  // 기존 공유 계정(google-oauth-test/token.json)이 있으면 동기화 버튼은 그대로
  // 동작한다(원칙: 기존 기능 비영향) — 이 상태는 "개인 계정 연결" 안내용이다.
  const [googleConnected, setGoogleConnected] = useState<boolean | null>(null);
  const [googleConnecting, setGoogleConnecting] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  useEffect(() => {
    markAllSeen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposals.length]);

  useEffect(() => {
    if (!auth.token) return;
    googleAuthApi
      .status(auth)
      .then((response) => setGoogleConnected(response.connected))
      .catch(() => setGoogleConnected(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.token]);

  if (!auth.token) return <RequireToken />;

  async function connectGoogleAccount() {
    setGoogleConnecting(true);
    setGoogleError(null);
    try {
      const response = await googleAuthApi.start(auth);
      // 팝업으로 연다 — 메인 탭을 그대로 이동시키면(`window.location.href`) 로그인 토큰이
      // React state에만 있어(어떤 storage에도 저장 안 함, lib/workmate-auth.tsx) 전체
      // 페이지 이동이 새로고침과 같은 효과를 내 토큰이 사라진다(2026-08-18 실사용 중 발견).
      const popup = window.open(response.authorization_url, "workmate-google-connect", "width=520,height=720");
      if (!popup) {
        setGoogleError("팝업이 차단됐습니다. 브라우저에서 이 사이트의 팝업을 허용한 뒤 다시 시도하세요.");
        setGoogleConnecting(false);
        return;
      }
      // 팝업이 닫히면(연결 성공이든 취소든) 연결 상태를 다시 물어 화면을 갱신한다 —
      // 팝업이 우리 콜백 응답(자동으로 닫히는 페이지)을 그대로 렌더링하므로, 여는 쪽에서
      // `closed`만 감지하면 되고 postMessage 같은 별도 통신은 필요 없다.
      const poll = window.setInterval(() => {
        if (!popup.closed) return;
        window.clearInterval(poll);
        setGoogleConnecting(false);
        googleAuthApi
          .status(auth)
          .then((status) => setGoogleConnected(status.connected))
          .catch(() => undefined);
      }, 500);
    } catch (err) {
      setGoogleError(err instanceof ApiError ? err.message : `연결 시작 실패: ${(err as Error).message}`);
      setGoogleConnecting(false);
    }
  }

  async function disconnectGoogleAccount() {
    setGoogleConnecting(true);
    setGoogleError(null);
    try {
      await googleAuthApi.disconnect(auth);
      setGoogleConnected(false);
      // 카드가 "어느 계정에서 왔는지" 구분할 방법이 없어(공유 계정이든 개인 연결이든
      // 그냥 "이 사용자의 제안") 일부만 골라 지울 수 없다 — 화면의 제안 카드를 전부
      // 지운다(2026-08-18, 사용자 요청). 서버 원본은 그대로라 재동기화하면 다시 나타날
      // 수 있다.
      clearProposals();
    } catch (err) {
      setGoogleError(err instanceof ApiError ? err.message : `연결 해제 실패: ${(err as Error).message}`);
    } finally {
      setGoogleConnecting(false);
    }
  }

  async function runGmailSync() {
    setSyncing(true);
    setSyncNote(null);
    try {
      const response = await devGmailSyncApi.trigger(auth, 5);
      const skippedNote = response.skipped.length ? ` (${response.skipped.length}건은 분석 실패로 건너뜀)` : "";
      setSyncNote(`메일 ${response.fetched}건 분석 → 할 일 후보 ${response.published.length}건 발행됨${skippedNote}. ${response.note}`);
    } catch (err) {
      setSyncNote(err instanceof ApiError ? err.message : `동기화 실패: ${(err as Error).message}`);
    } finally {
      setSyncing(false);
    }
  }

  async function runCalendarSync() {
    setCalendarSyncing(true);
    setCalendarSyncNote(null);
    try {
      const response = await devCalendarSyncApi.trigger(auth);
      const skippedNote = response.skipped.length ? ` (${response.skipped.length}건은 제외됨: 과거·미확정·이미 처리한 일정)` : "";
      setCalendarSyncNote(`일정 ${response.fetched}건 확인 → 할 일 후보 ${response.published.length}건 발행됨${skippedNote}. ${response.note}`);
    } catch (err) {
      setCalendarSyncNote(err instanceof ApiError ? err.message : `동기화 실패: ${(err as Error).message}`);
    } finally {
      setCalendarSyncing(false);
    }
  }

  return (
    <>
      <header className="hero">
        <div>
          <p className="eyebrow">PROPOSALS</p>
          <h1>제안함</h1>
          <p>Gmail·Calendar에서 발행된 임시 Task 제안을 실시간으로 받고 승인·무시합니다. 다른 화면에 있어도 우측 상단 Toast와 종 배지로 알려줍니다. (개발 환경: 2분마다 자동으로 Gmail·Calendar를 확인합니다 — 아래 버튼은 지금 바로 확인하고 싶을 때만 누르면 됩니다.)</p>
        </div>
      </header>
      <div className="source-status">
        <span>
          <i className={connected ? "ok" : "warn"} /> SSE {connected ? "연결됨" : "연결 안 됨"}
        </span>
        <span>
          <i className={desktopPermission === "granted" ? "ok" : "warn"} /> 데스크톱 알림{" "}
          {desktopPermission === "granted" ? "허용됨" : desktopPermission === "unsupported" ? "미지원" : "꺼짐"}
        </span>
        {desktopPermission !== "granted" && desktopPermission !== "unsupported" && (
          <button className="secondary" style={{ padding: "2px 10px", fontSize: 11 }} onClick={requestDesktopPermission}>
            데스크톱 알림 켜기
          </button>
        )}
      </div>
      {connectError && <ErrorState message={connectError} />}
      <div className="panel" style={{ marginBottom: 16, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <div>
          <b style={{ fontSize: 13 }}>Google 계정 연결</b>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            {googleConnected
              ? "내 Google 계정이 연결돼 있습니다. 아래 동기화는 이 계정을 사용합니다."
              : "아직 개인 계정을 연결하지 않았습니다 — 연결하면 아래 동기화가 내 Gmail·Calendar를 직접 확인합니다. 연결하지 않아도 개발 환경 공유 계정이 있으면 그대로 동작합니다."}
          </p>
        </div>
        {googleConnected ? (
          <button className="secondary" style={{ marginLeft: "auto" }} onClick={disconnectGoogleAccount} disabled={googleConnecting}>
            {googleConnecting ? "처리 중..." : "연결 해제"}
          </button>
        ) : (
          <button className="primary" style={{ marginLeft: "auto" }} onClick={connectGoogleAccount} disabled={googleConnecting || googleConnected === null}>
            {googleConnecting ? "이동 중..." : "Google 계정 연결"}
          </button>
        )}
      </div>
      {googleError && <ErrorState message={googleError} />}
      <div className="panel" style={{ marginBottom: 16, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <div>
          <b style={{ fontSize: 13 }}>Gmail 동기화 테스트</b>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            최근 메일 5건을 LLM으로 분석해, 할 일로 등록할 가치가 있는 항목만 제안으로 만듭니다. 메일 하나에서 여러 개가 나오면 카드도 여러 개가 됩니다.
          </p>
        </div>
        <button className="secondary" style={{ marginLeft: "auto" }} onClick={runGmailSync} disabled={syncing}>
          {syncing ? "동기화 중..." : "Gmail 동기화 실행"}
        </button>
      </div>
      {syncNote && (
        <div className="panel" style={{ marginBottom: 16, background: "#f4f6fa" }}>
          <p style={{ margin: 0, fontSize: 12 }}>{syncNote}</p>
        </div>
      )}
      <div className="panel" style={{ marginBottom: 16, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <div>
          <b style={{ fontSize: 13 }}>Calendar 동기화 테스트</b>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            다가오는 일정 중 신규·확정 건만 제안으로 만듭니다. 과거·미확정·반복 일정과 이미 승인된 일정은 제외됩니다.
          </p>
        </div>
        <button className="secondary" style={{ marginLeft: "auto" }} onClick={runCalendarSync} disabled={calendarSyncing}>
          {calendarSyncing ? "동기화 중..." : "Calendar 동기화 실행"}
        </button>
      </div>
      {calendarSyncNote && (
        <div className="panel" style={{ marginBottom: 16, background: "#f4f6fa" }}>
          <p style={{ margin: 0, fontSize: 12 }}>{calendarSyncNote}</p>
        </div>
      )}
      <div style={{ display: "grid", gap: 12 }}>
        {/* 1순위: 이메일 먼저·Calendar 나중. 2순위: 이메일은 수신 최신순,
            Calendar는 일정 임박순(2026-08-17 요청). */}
        {sortProposals(proposals).map((proposal) => (
          <ProposalCard key={proposal.proposal_id} proposal={proposal} onResolved={() => removeProposal(proposal.proposal_id)} />
        ))}
        {!proposals.length && (
          <p className="muted">
            아직 도착한 제안이 없습니다. 위 &lsquo;Gmail 동기화 실행&rsquo;·&lsquo;Calendar 동기화 실행&rsquo;을 눌러 실제 메일·일정으로 테스트하거나, 실제 Gmail Watch(Pub/Sub)나 Calendar Watch가 제안을 발행하길 기다리세요.
          </p>
        )}
      </div>
    </>
  );
}

function ProposalCard({ proposal, onResolved }: { proposal: TaskProposal; onResolved: () => void }) {
  const auth = useWorkmateAuth();
  const [title, setTitle] = useState(proposal.title);
  const [assignee, setAssignee] = useState(proposal.assignee_user_id);
  const [dueAt, setDueAt] = useState(proposal.due_at ? proposal.due_at.slice(0, 16) : "");
  const [priority, setPriority] = useState(proposal.priority_hint?.toString() ?? "");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<Task[] | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function review(decision: "approve" | "ignore", allowSimilarDuplicate = false) {
    setBusy(true);
    setError(null);
    const task = decision === "approve"
      ? { title: title.trim(), assignee_user_id: assignee.trim(), due_at: dueAt ? new Date(dueAt).toISOString() : null, priority_hint: priority === "" ? null : Number(priority) }
      : undefined;
    try {
      const response = await reviewProposal(auth, proposal, decision, task, allowSimilarDuplicate);
      setResult(response.decision === "ignore" ? "무시했습니다." : `Task ${response.created ? "생성" : "재사용"}: ${response.task?.task_id ?? ""}`);
      setConflict(null);
      setTimeout(onResolved, 1200);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && (err.detail as { code?: string } | null)?.code === "SIMILAR_TASK_EXISTS") {
        setConflict((err.detail as { tasks: Task[] }).tasks);
      } else {
        setError(err instanceof ApiError ? err.message : `예상치 못한 오류: ${(err as Error).message}`);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 4 }}>
        <span className="badge-like" style={{ fontSize: 11, color: "var(--green)", fontWeight: 800 }}>
          {proposal.source_type === "email" ? "MAIL" : "CALENDAR"}
        </span>
        <b style={{ fontSize: 14 }}>{proposal.title}</b>
        <span className="muted" style={{ marginLeft: "auto" }}>
          {proposal.proposal_id}
        </span>
      </div>
      {/* 이메일은 수신 날짜, Calendar는 일정 날짜(2026-08-17 요청) —
          정렬 기준과 같은 값을 그대로 보여준다. */}
      <p className="muted" style={{ margin: "0 0 8px", fontSize: 11 }}>
        {proposal.source_type === "email" ? "수신" : "일정"}: {formatDateTime(getProposalDisplayDate(proposal))}
      </p>
      {typeof (proposal.metadata as Record<string, unknown> | null)?.snippet === "string" && (
        <p className="muted" style={{ marginTop: 0 }}>
          {decodeHtmlEntities(String((proposal.metadata as Record<string, unknown>).snippet))}
        </p>
      )}
      {typeof (proposal.metadata as Record<string, unknown> | null)?.reason === "string" && (
        <p style={{ marginTop: 0, marginBottom: 10, fontSize: 12, color: "var(--green)" }}>
          💡 {decodeHtmlEntities(String((proposal.metadata as Record<string, unknown>).reason))}
        </p>
      )}
      {result ? (
        <p style={{ fontSize: 13, color: "var(--green)" }}>{result}</p>
      ) : (
        <>
          {error && <ErrorState message={error} />}
          {conflict && (
            <div className="panel" style={{ background: "#fff9ec", marginBottom: 10 }}>
              <p style={{ margin: 0, fontSize: 12 }}>비슷한 Task가 이미 있습니다:</p>
              <ul style={{ margin: "6px 0", fontSize: 12 }}>
                {conflict.map((task) => (
                  <li key={task.task_id}>
                    {task.title} (마감: {formatDateTime(task.due_at)})
                  </li>
                ))}
              </ul>
              <button className="secondary" onClick={() => void review("approve", true)} disabled={busy}>
                그래도 추가
              </button>
            </div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
            <input value={title} onChange={(event) => setTitle(event.target.value)} style={{ flex: 2, minWidth: 180, padding: "8px 10px", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 }} />
            <input value={assignee} onChange={(event) => setAssignee(event.target.value)} placeholder="담당자" style={{ flex: 1, minWidth: 120, padding: "8px 10px", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 }} />
            <input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} style={{ padding: "8px 10px", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 }} />
            <input type="number" min="0" max="10" value={priority} onChange={(event) => setPriority(event.target.value)} placeholder="우선순위" style={{ width: 90, padding: "8px 10px", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 }} />
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="primary" onClick={() => void review("approve")} disabled={busy}>
              승인
            </button>
            <button className="secondary" onClick={() => void review("ignore")} disabled={busy}>
              무시
            </button>
          </div>
        </>
      )}
    </div>
  );
}
