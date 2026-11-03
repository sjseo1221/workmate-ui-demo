"use client";

import { useCallback, useEffect, useState } from "react";
import { useWorkmateAuth } from "@/lib/workmate-auth";
import { usePollingSkillRunner } from "@/lib/use-skill";
import { ApiError, meetingsApi } from "@/lib/workmate-api";
import { analyzeMeetingInput, formatDateTime } from "@/lib/workmate-format";
import type { ActionItem, Meeting, MeetingAnalysisResult, TranscriptRow } from "@/lib/workmate-types";
import { RequireToken, LoadingState, ErrorState } from "./shared";

export function Archive() {
  const auth = useWorkmateAuth();
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openMeetingId, setOpenMeetingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setMeetings(await meetingsApi.list(auth));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `예상치 못한 오류: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.apiBase, auth.token]);

  useEffect(() => {
    // Token이 준비되면 마운트 시 한 번 목록을 불러온다. setState는 `load()`
    // 내부에서 네트워크 응답을 받은 뒤에만 일어나므로 Effect 본문에서
    // 동기적으로 발생하지 않는다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (auth.token) void load();
  }, [auth.token, load]);

  async function removeMeeting(meeting: Meeting) {
    if (!window.confirm(`"${meeting.title}" 회의를 삭제할까요?`)) return;
    try {
      await meetingsApi.delete(auth, meeting.meeting_id);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `예상치 못한 오류: ${(err as Error).message}`);
    }
  }

  if (!auth.token) return <RequireToken />;

  return (
    <>
      <header className="hero">
        <div>
          <p className="eyebrow">MEETINGS</p>
          <h1>회의 관리</h1>
          <p>녹음, Transcript, 분석 결과를 회의별로 확인합니다.</p>
        </div>
        <button className="secondary" onClick={load}>
          ↻ 새로고침
        </button>
      </header>
      {error && <ErrorState message={error} />}
      {loading && <LoadingState />}
      {!loading && (
        <div className="meeting-list">
          {(meetings ?? []).map((meeting) => {
            const isOpen = openMeetingId === meeting.meeting_id;
            // 목록 응답의 `has_analysis`를 그대로 쓴다 — 예전엔 회의를 펼쳐 상세
            // 분석을 한 번 조회해야만(`MeetingDetail`의 `onAnalyzed`) 이 배지가
            // 갱신되는 클라이언트 전용 Set이었다. 그래서 실제로는 이미 분석된
            // 회의도 펼쳐보기 전까지는 "분석 대기"로 잘못 보였다(2026-08-17,
            // 실사용 중 발견).
            const isAnalyzed = meeting.has_analysis;
            const date = meeting.started_at ?? meeting.created_at;
            return (
              <div key={meeting.meeting_id}>
                <article>
                  <div className="date-box">
                    <b>{date ? String(new Date(date).getDate()).padStart(2, "0") : "-"}</b>
                    <span>{date ? new Date(date).toLocaleString("en-US", { month: "short" }).toUpperCase() : ""}</span>
                  </div>
                  <div>
                    <h3>{meeting.title}</h3>
                    <p>{formatDateTime(date)}</p>
                  </div>
                  <span className={`analysis ${isAnalyzed ? "done" : "pending"}`}>{isAnalyzed ? "분석 완료" : "분석 대기"}</span>
                  <button aria-label={`${meeting.title} 삭제`} className="secondary" style={{ padding: "5px 9px", fontSize: 11 }} onClick={() => void removeMeeting(meeting)}>
                    삭제
                  </button>
                  <button aria-label={`${meeting.title} 열기`} onClick={() => setOpenMeetingId(isOpen ? null : meeting.meeting_id)}>
                    {isOpen ? "↓" : "→"}
                  </button>
                </article>
                {isOpen && <MeetingDetail meeting={meeting} onFreshAnalysis={() => void load()} />}
              </div>
            );
          })}
          {!meetings?.length && <p className="muted">등록된 회의가 없습니다. &lsquo;회의 녹음&rsquo; 화면에서 회의를 만들어보세요.</p>}
        </div>
      )}
    </>
  );
}

type EditForm = { title: string; description: string; due_at: string; assignee_user_id: string };

function MeetingDetail({
  meeting,
  onFreshAnalysis,
}: {
  meeting: Meeting;
  // "방금 분석을 새로 실행했다"는 신호를 받아서만 부모 목록을 다시 불러온다
  // (자리표시자 제목이 자동 생성된 제목으로 바뀌었거나 `has_analysis`가
  // 바뀌었을 수 있어서다, 2026-08-17). 아래 첫 `useEffect`(이미 저장된 분석이
  // 있는지 확인)에는 걸지 않는다 — `auth` Context 값이 매 렌더마다 새
  // 객체라(`WorkmateAuthProvider`가 `useMemo`로 감싸지 않음) `fetchAnalysis`가
  // 자주 재생성되고 그 Effect가 다시 실행되는데, 여기에 목록 새로고침까지
  // 걸면 "재조회 → 새로고침 → 재렌더 → 재조회…" 루프가 돼 화면이 계속
  // 깜빡였다(실사용 중 발견). 그래서 목록 새로고침은 `runAnalysis()`가 실제로
  // 새 분석을 끝냈을 때만 호출한다.
  onFreshAnalysis: () => void;
}) {
  const auth = useWorkmateAuth();
  const fetchAnalysis = useCallback(() => meetingsApi.getAnalysis(auth, meeting.meeting_id), [auth, meeting.meeting_id]);
  const analysis = usePollingSkillRunner<MeetingAnalysisResult>("analyze_meeting", fetchAnalysis);
  // 이미 저장된 분석 결과의 재조회 결과 — `analysis.data`(방금 실행한 결과)와
  // 별개로 둔다. 회의를 펼칠 때마다 `analyze_meeting`(느린 STT+LLM)을 다시
  // 돌리지 않고, 저장된 값이 있으면 그걸 보여준다(2026-08-16, 17번 갭 문서 #10).
  const [existing, setExisting] = useState<MeetingAnalysisResult | null>(null);
  // 승인·수정·거절 응답을 `action_item_id`별로 덮어써 로컬에 반영한다 — 매
  // 조작마다 전체를 재조회하지 않는다(2026-08-16, 17번 갭 문서 #8·#9). `data`
  // 위에 얹어 렌더링 시점에 합치므로(아래 `items`) 별도 동기화 Effect가
  // 필요 없다.
  const [overrides, setOverrides] = useState<Record<string, Partial<ActionItem>>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditForm>({ title: "", description: "", due_at: "", assignee_user_id: "" });

  useEffect(() => {
    let cancelled = false;
    fetchAnalysis()
      .then((result) => {
        if (!cancelled) {
          setExisting(result);
        }
      })
      .catch(() => {
        // 아직 분석한 적 없는 회의는 404 — 무시하고 "분석 실행" 버튼을 보여준다.
      });
    return () => {
      cancelled = true;
    };
  }, [fetchAnalysis]);

  const data = analysis.data ?? existing;
  const items: ActionItem[] = (data?.action_items ?? []).map((item) => ({ ...item, ...overrides[item.action_item_id] }));

  async function runAnalysis() {
    const result = await analysis.run(analyzeMeetingInput(meeting.meeting_id));
    if (result) {
      onFreshAnalysis();
    }
  }

  function applyResults(results: { action_item_id: string; approval_status: string }[], patch: Partial<ActionItem> = {}) {
    setOverrides((prev) => {
      const next = { ...prev };
      for (const result of results) {
        next[result.action_item_id] = { ...next[result.action_item_id], ...patch, approval_status: result.approval_status as ActionItem["approval_status"] };
      }
      return next;
    });
  }

  async function review(actionItemId: string, decision: "approve" | "reject") {
    setBusyId(actionItemId);
    try {
      const { results } = await meetingsApi.reviewActions(auth, meeting.meeting_id, [{ action_item_id: actionItemId, decision }]);
      applyResults(results);
    } catch {
      // 실패는 버튼을 다시 활성화하는 것으로 충분히 드러난다.
    } finally {
      setBusyId(null);
    }
  }

  async function approveAllPending() {
    const pending = items.filter((item) => item.approval_status === "pending");
    if (!pending.length) return;
    setBusyId("__all__");
    try {
      const { results } = await meetingsApi.reviewActions(
        auth,
        meeting.meeting_id,
        pending.map((item) => ({ action_item_id: item.action_item_id, decision: "approve" as const })),
      );
      applyResults(results);
    } catch {
      // 실패는 개별 승인 버튼이 그대로 남는 것으로 드러난다.
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(action: ActionItem) {
    setEditingId(action.action_item_id);
    setEditForm({
      title: action.title,
      description: action.description ?? "",
      due_at: action.due_at ? action.due_at.slice(0, 16) : "",
      assignee_user_id: action.assignee_user_id ?? "",
    });
  }

  async function saveEdit(actionItemId: string) {
    setBusyId(actionItemId);
    const changes = {
      title: editForm.title.trim(),
      description: editForm.description.trim() || null,
      due_at: editForm.due_at ? new Date(editForm.due_at).toISOString() : null,
      assignee_user_id: editForm.assignee_user_id.trim() || null,
    };
    try {
      const { results } = await meetingsApi.reviewActions(auth, meeting.meeting_id, [{ action_item_id: actionItemId, decision: "edit", changes }]);
      applyResults(results, changes as Partial<ActionItem>);
      setEditingId(null);
    } catch {
      // 실패는 편집 폼을 그대로 유지하는 것으로 드러난다.
    } finally {
      setBusyId(null);
    }
  }

  const pendingCount = items.filter((item) => item.approval_status === "pending").length;

  return (
    <div className="panel" style={{ marginTop: -4, marginBottom: 10 }}>
      <TranscriptSection meetingId={meeting.meeting_id} />
      {!data && (
        <button className="primary" onClick={() => void runAnalysis()} disabled={analysis.loading}>
          {analysis.loading ? "분석 중... (완료될 때까지 상태를 확인합니다)" : "회의 분석 실행 (analyze_meeting)"}
        </button>
      )}
      {analysis.error && <ErrorState message={analysis.error} />}
      {data && (
        <>
          <h3 style={{ marginTop: 0 }}>요약</h3>
          <p style={{ fontSize: 13 }}>{data.summary}</p>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Action Item {items.length}건</h3>
            {pendingCount > 1 && (
              <button
                className="secondary"
                style={{ marginLeft: "auto", padding: "5px 9px", fontSize: 11 }}
                disabled={busyId !== null}
                onClick={() => void approveAllPending()}
              >
                대기 {pendingCount}건 일괄 승인
              </button>
            )}
          </div>
          {items.map((action) => {
            const isApproved = action.approval_status === "approved";
            const isRejected = action.approval_status === "rejected";
            const isPending = action.approval_status === "pending";
            const isEditing = editingId === action.action_item_id;
            const isBusy = busyId === action.action_item_id || busyId === "__all__";
            return (
              <div key={action.action_item_id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
                {isEditing ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <input value={editForm.title} onChange={(e) => setEditForm((prev) => ({ ...prev, title: e.target.value }))} placeholder="제목" />
                    <textarea
                      value={editForm.description}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, description: e.target.value }))}
                      placeholder="설명(선택)"
                      rows={2}
                    />
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        type="datetime-local"
                        value={editForm.due_at}
                        onChange={(e) => setEditForm((prev) => ({ ...prev, due_at: e.target.value }))}
                        style={{ flex: 1 }}
                      />
                      <input
                        value={editForm.assignee_user_id}
                        onChange={(e) => setEditForm((prev) => ({ ...prev, assignee_user_id: e.target.value }))}
                        placeholder="담당자 user_id(선택)"
                        style={{ flex: 1 }}
                      />
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button className="primary" disabled={isBusy || !editForm.title.trim()} onClick={() => void saveEdit(action.action_item_id)}>
                        저장
                      </button>
                      <button className="secondary" disabled={isBusy} onClick={() => setEditingId(null)}>
                        취소
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <b style={{ fontSize: 13 }}>{action.title}</b>
                      <span className={`analysis ${isApproved ? "done" : "pending"}`}>{isApproved ? "승인됨" : isRejected ? "거절됨" : "대기"}</span>
                      {isPending && (
                        <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                          <button className="secondary" style={{ padding: "5px 9px", fontSize: 11 }} disabled={isBusy} onClick={() => startEdit(action)}>
                            수정
                          </button>
                          <button
                            className="secondary"
                            style={{ padding: "5px 9px", fontSize: 11 }}
                            disabled={isBusy}
                            onClick={() => void review(action.action_item_id, "reject")}
                          >
                            거절
                          </button>
                          <button
                            className="secondary"
                            style={{ padding: "5px 9px", fontSize: 11 }}
                            disabled={isBusy}
                            onClick={() => void review(action.action_item_id, "approve")}
                          >
                            승인
                          </button>
                        </div>
                      )}
                    </div>
                    {action.description && (
                      <p className="muted" style={{ margin: "4px 0 0" }}>
                        {action.description}
                      </p>
                    )}
                    {action.due_at && (
                      <p className="muted" style={{ margin: "4px 0 0" }}>
                        마감: {formatDateTime(action.due_at)}
                        {action.assignee_user_id ? ` · 담당: ${action.assignee_user_id}` : ""}
                      </p>
                    )}
                    <p className="muted" style={{ margin: "6px 0 0" }}>
                      {action.evidence_text}
                    </p>
                  </>
                )}
              </div>
            );
          })}
          {!items.length && <p className="muted">추출된 Action Item이 없습니다.</p>}
        </>
      )}
    </div>
  );
}

function formatMs(ms: number | null): string | null {
  if (ms === null) return null;
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

// 업로드·녹음 직후엔 최종 Transcript가 아직 없다 — 파일 기반 STT는
// `analyze_meeting`을 처음 실행할 때 회의 전체 원본 음성을 R2에서 가져와
// 자동으로 수행되기 때문이다(14번 갭 문서 #21). 그래서 이 영역은 분석
// 여부와 무관하게 항상 보이되, 없을 때는 이유를 그대로 안내한다.
function TranscriptSection({ meetingId }: { meetingId: string }) {
  const auth = useWorkmateAuth();
  const [expanded, setExpanded] = useState(false);
  const [rows, setRows] = useState<TranscriptRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setRows(await meetingsApi.transcript(auth, meetingId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `예상치 못한 오류: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  }

  function toggle() {
    const next = !expanded;
    setExpanded(next);
    if (next && rows === null) void load();
  }

  // 실시간 녹음 중 생긴 임시(is_final=0) Chunk는 실시간 자막 Streaming을
  // 아직 연결하지 않아 항상 빈 문자열이라(#21) 스크립트로 보여줄 내용이
  // 없다 — 최종(is_final=1) Row만 원문으로 표시한다.
  const finalRows = (rows ?? []).filter((row) => row.is_final === 1).sort((a, b) => a.chunk_no - b.chunk_no);

  return (
    <div style={{ marginBottom: 10 }}>
      <button className="secondary" onClick={toggle}>
        {expanded ? "전체 스크립트 접기" : "전체 스크립트 보기"}
      </button>
      {expanded && (
        <div className="panel" style={{ marginTop: 8 }}>
          {loading && <LoadingState />}
          {error && <ErrorState message={error} />}
          {!loading && !error && rows !== null && finalRows.length === 0 && (
            <p className="muted">
              아직 최종 스크립트가 없습니다. 회의 분석(&lsquo;회의 분석 실행&rsquo;)을 실행하면 원본 음성을
              텍스트로 자동 변환합니다.
            </p>
          )}
          {finalRows.map((row) => {
            const start = formatMs(row.start_ms);
            const end = formatMs(row.end_ms);
            return (
              <p key={row.transcript_id} style={{ fontSize: 13, margin: "6px 0" }}>
                {(start || end) && (
                  <time className="muted" style={{ marginRight: 6 }}>
                    [{start ?? "?"}–{end ?? "?"}]
                  </time>
                )}
                {row.text}
              </p>
            );
          })}
        </div>
      )}
    </div>
  );
}
