"use client";

// 회의록 검색(Search.tsx)의 출처 카드·할 일 관리(Tasks.tsx)의 "회의록에서
// 보기"에서 오는 간이형 회의 상세 화면이다(2026-08-16, 17번 갭 문서 #13).
// 15번 문서·02 §5.3이 정의하는 "전체 회의록"(Transcript 원문 + 근거 라인
// 강조 이동)은 아직 없다 — `page.tsx`에 URL 쿼리 파라미터 라우팅 자체가
// 없어 `highlight_meeting_chunk_id` 이동을 그대로 구현할 수 없기 때문이다.
// 이 화면은 그 전 단계로, 요약과 Action Item만 읽기 전용으로 보여준다.

import { useEffect, useState } from "react";
import { useWorkmateAuth } from "@/lib/workmate-auth";
import { ApiError, meetingsApi } from "@/lib/workmate-api";
import { formatDateTime } from "@/lib/workmate-format";
import type { Meeting, MeetingAnalysisResult } from "@/lib/workmate-types";
import { LoadingState, ErrorState } from "./shared";

export function MeetingDetailView({ meetingId, onBack }: { meetingId: string; onBack: () => void }) {
  const auth = useWorkmateAuth();
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [analysis, setAnalysis] = useState<MeetingAnalysisResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notAnalyzed, setNotAnalyzed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      setNotAnalyzed(false);
      try {
        const meetingResult = await meetingsApi.get(auth, meetingId);
        if (cancelled) return;
        setMeeting(meetingResult);
        try {
          const analysisResult = await meetingsApi.getAnalysis(auth, meetingId);
          if (!cancelled) setAnalysis(analysisResult);
        } catch (analysisError) {
          if (cancelled) return;
          if (analysisError instanceof ApiError && analysisError.status === 404) {
            setNotAnalyzed(true);
          } else {
            throw analysisError;
          }
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof ApiError ? err.message : `예상치 못한 오류: ${(err as Error).message}`);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // `auth`는 매 렌더마다 새 객체라 참조 전체를 넣으면 무한 재요청 위험이
    // 있다 — Archive.tsx와 같은 이유로 실제로 바뀌는 값만 의존성에 둔다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.apiBase, auth.token, meetingId]);

  return (
    <>
      <header className="hero">
        <div>
          <p className="eyebrow">MEETING DETAIL</p>
          <h1>{meeting?.title ?? "회의 상세"}</h1>
          <p>{formatDateTime(meeting?.started_at ?? meeting?.created_at ?? null)}</p>
        </div>
        <button className="secondary" onClick={onBack}>
          ← 목록으로
        </button>
      </header>
      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}
      {!loading && !error && notAnalyzed && (
        <div className="panel">
          <p className="muted" style={{ margin: 0 }}>
            아직 분석하지 않은 회의입니다. &lsquo;회의 관리&rsquo; 화면에서 회의 분석을 먼저 실행하세요.
          </p>
        </div>
      )}
      {!loading && !error && analysis && (
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>요약</h3>
          <p style={{ fontSize: 13 }}>{analysis.summary}</p>
          <h3>Action Item {analysis.action_items.length}건</h3>
          {analysis.action_items.map((action) => (
            <div key={action.action_item_id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <b style={{ fontSize: 13 }}>{action.title}</b>
                <span className={`analysis ${action.approval_status === "approved" ? "done" : "pending"}`}>
                  {action.approval_status === "approved" ? "승인됨" : action.approval_status === "rejected" ? "거절됨" : "대기"}
                </span>
              </div>
              {action.description && (
                <p className="muted" style={{ margin: "4px 0 0" }}>
                  {action.description}
                </p>
              )}
              {(action.due_at || action.assignee_user_id) && (
                <p className="muted" style={{ margin: "4px 0 0" }}>
                  {action.due_at ? `마감: ${formatDateTime(action.due_at)}` : ""}
                  {action.due_at && action.assignee_user_id ? " · " : ""}
                  {action.assignee_user_id ? `담당: ${action.assignee_user_id}` : ""}
                </p>
              )}
              <p className="muted" style={{ margin: "6px 0 0" }}>
                {action.evidence_text}
              </p>
            </div>
          ))}
          {!analysis.action_items.length && <p className="muted">추출된 Action Item이 없습니다.</p>}
        </div>
      )}
    </>
  );
}
