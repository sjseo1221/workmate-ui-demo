"use client";

import { useCallback, useEffect, useState } from "react";
import { useSkillRunner } from "@/lib/use-skill";
import { searchMeetingsInput } from "@/lib/workmate-format";
import { useWorkmateAuth } from "@/lib/workmate-auth";
import { ApiError, meetingsApi } from "@/lib/workmate-api";
import type { GroundedAnswerResult, Meeting } from "@/lib/workmate-types";
import { RequireToken, LoadingState, ErrorState, WarningsList } from "./shared";

export function Search({ onOpenMeeting }: { onOpenMeeting: (meetingId: string) => void }) {
  const auth = useWorkmateAuth();
  const search = useSkillRunner<GroundedAnswerResult>("search_meetings");
  const [query, setQuery] = useState("QA 빌드 일정은 어느 회의에서 결정됐어?");
  // 백엔드 `build_search_meetings_workflow`는 이미 date_from/date_to/meeting_ids
  // 필터를 지원한다(2026-08-15 실 E2E 검증 완료) — 화면에 그걸 쓸 UI가
  // 없었을 뿐이라 여기 추가한다(14번 갭 문서 #27). participants 필터는
  // `MeetingParticipant` 모델 자체가 없어(#28) 아직 추가하지 않는다.
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [meetingId, setMeetingId] = useState("");
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [meetingsError, setMeetingsError] = useState<string | null>(null);

  const loadMeetings = useCallback(async () => {
    try {
      setMeetings(await meetingsApi.list(auth));
    } catch (err) {
      // 회의 선택 목록은 검색 자체엔 필수가 아니라 실패해도 조용히 "전체
      // 회의"만 남기고, 검색 기능 자체를 막지 않는다.
      setMeetingsError(err instanceof ApiError ? err.message : `예상치 못한 오류: ${(err as Error).message}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.apiBase, auth.token]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (auth.token) void loadMeetings();
  }, [auth.token, loadMeetings]);

  if (!auth.token) return <RequireToken />;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!query.trim()) return;
    void search.run(
      searchMeetingsInput(query.trim(), 5, {
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        meeting_ids: meetingId ? [meetingId] : undefined,
      }),
    );
  }

  return (
    <>
      <header className="hero">
        <div>
          <p className="eyebrow">MEETING SEARCH</p>
          <h1>이전 회의록 검색</h1>
          <p>회의에서 결정된 내용을 근거와 함께 찾아드립니다.</p>
        </div>
      </header>
      <form className="search-box" onSubmit={submit} style={{ flexWrap: "wrap" }}>
        <input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="회의록 질문" style={{ flex: 1, minWidth: 220 }} />
        <button className="primary" type="submit" disabled={search.loading}>
          {search.loading ? "검색 중..." : "검색"}
        </button>
      </form>
      <div className="panel" style={{ marginBottom: 16, display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
        <label style={{ fontSize: 12, color: "var(--muted)" }}>
          시작일
          <input
            type="date"
            aria-label="검색 시작일"
            value={dateFrom}
            onChange={(event) => setDateFrom(event.target.value)}
            style={{ display: "block", marginTop: 6, padding: "9px 11px", border: "1px solid var(--line)", borderRadius: 8 }}
          />
        </label>
        <label style={{ fontSize: 12, color: "var(--muted)" }}>
          종료일
          <input
            type="date"
            aria-label="검색 종료일"
            value={dateTo}
            onChange={(event) => setDateTo(event.target.value)}
            style={{ display: "block", marginTop: 6, padding: "9px 11px", border: "1px solid var(--line)", borderRadius: 8 }}
          />
        </label>
        <label style={{ fontSize: 12, color: "var(--muted)" }}>
          회의
          <select
            aria-label="검색 대상 회의"
            value={meetingId}
            onChange={(event) => setMeetingId(event.target.value)}
            style={{ display: "block", marginTop: 6, padding: "9px 11px", border: "1px solid var(--line)", borderRadius: 8, minWidth: 180 }}
          >
            <option value="">전체 회의</option>
            {(meetings ?? []).map((meeting) => (
              <option key={meeting.meeting_id} value={meeting.meeting_id}>
                {meeting.title}
              </option>
            ))}
          </select>
        </label>
        {(dateFrom || dateTo || meetingId) && (
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setDateFrom("");
              setDateTo("");
              setMeetingId("");
            }}
          >
            필터 초기화
          </button>
        )}
        {meetingsError && <span className="muted" style={{ fontSize: 11 }}>회의 목록을 못 불러왔습니다 — 전체 회의로만 검색합니다.</span>}
      </div>
      <WarningsList warnings={search.warnings} />
      {search.error && <ErrorState message={search.error} />}
      {search.loading && <LoadingState label="회의록을 검색하는 중..." />}
      {search.data && (
        <>
          {search.data.insufficient_evidence && (
            <div className="panel" style={{ borderColor: "#f0c869", background: "#fff9ec", marginBottom: 16 }}>
              <p style={{ margin: 0, fontSize: 12, color: "#9c6a1a" }}>근거가 충분하지 않습니다. 답변을 참고용으로만 사용하세요.</p>
            </div>
          )}
          <section className="answer">
            <div className="ai-mark">W</div>
            <div>
              <p className="eyebrow">WORKMATE ANSWER</p>
              <h2>{search.data.answer}</h2>
              {search.data.sources.map((source) => (
                <div className="citation" key={source.meeting_chunk_id}>
                  <b>{source.meeting_title}</b>
                  <span>
                    {source.meeting_date}
                    {source.speaker ? ` · ${source.speaker}` : ""}
                  </span>
                  <q>{source.quote}</q>
                  {/* 전체 회의록(근거 라인 강조 이동)은 아직 없어 간이형
                      회의 상세로 대신 연결한다(2026-08-16, 17번 갭 문서 #13). */}
                  <button
                    className="secondary"
                    style={{ alignSelf: "flex-start", marginTop: 4, padding: "3px 8px", fontSize: 10 }}
                    onClick={() => onOpenMeeting(source.meeting_id)}
                  >
                    회의록에서 보기
                  </button>
                </div>
              ))}
              {!search.data.sources.length && <p className="muted">인용할 근거가 없습니다.</p>}
            </div>
          </section>
        </>
      )}
    </>
  );
}
