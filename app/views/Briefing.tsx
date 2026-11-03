"use client";

// "오늘 브리핑" 화면. `daily_briefing`(일정·신호·요약)과
// `rank_priorities`(순위 변동 포함 우선순위)를 함께 호출해 하나의 화면으로
// 합성한다 — 목업 디자인이 두 개념을 한 화면에 담고 있고, `daily_briefing`
// 결과에는 순위 변동(`changes`)이 없기 때문이다.

import { useCallback, useEffect } from "react";
import { useSkillRunner } from "@/lib/use-skill";
import { dailyBriefingInput, rankPrioritiesInput, movementLabel, decodeHtmlEntities, truncateText } from "@/lib/workmate-format";
import { useWorkmateAuth } from "@/lib/workmate-auth";
import type { DailyBriefingResult, PriorityRankingResult, PriorityScoreBreakdown } from "@/lib/workmate-types";
import { RequireToken, LoadingState, ErrorState, WarningsList } from "./shared";

const SOURCE_LABELS: Record<string, string> = { task: "Task", calendar: "Calendar", email: "Gmail", meeting: "Meeting" };

// `score_breakdown`은 선택 필드라 없을 수 있다 — 03 §6 배점 공식과 같은
// 순서로 한글 라벨을 붙여 펼쳐보기 형태로 보여준다(14번 갭 문서 #10).
const SCORE_BREAKDOWN_LABELS: Record<keyof PriorityScoreBreakdown, string> = {
  deadline: "마감임박도",
  importance: "중요도",
  blocked_or_overdue: "지연/차단",
  meeting_commitment: "회의 약속",
  calendar_relevance: "일정 연관",
};

export function Briefing() {
  const { token } = useWorkmateAuth();
  const briefing = useSkillRunner<DailyBriefingResult>("daily_briefing");
  const priorities = useSkillRunner<PriorityRankingResult>("rank_priorities");

  const load = useCallback(() => {
    void briefing.run(dailyBriefingInput());
    void priorities.run(rankPrioritiesInput());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (token) load();
  }, [token, load]);

  if (!token) return <RequireToken />;
  if (briefing.loading || priorities.loading) return <LoadingState label="오늘 브리핑을 불러오는 중..." />;
  if (briefing.error) return <ErrorState message={briefing.error} />;
  if (priorities.error) return <ErrorState message={priorities.error} />;
  if (!briefing.data) return <LoadingState label="브리핑을 아직 실행하지 않았습니다." />;

  const data = briefing.data;
  const warnings = [...briefing.warnings, ...priorities.warnings];
  const degradedSources = new Set(warnings.map((warning) => warning.source));

  return (
    <>
      <header className="hero">
        <div>
          <p className="eyebrow">{data.date}</p>
          <h1>안녕하세요.</h1>
          <p>{data.summary}</p>
        </div>
        <button className="primary" onClick={load}>
          ↻ 새로고침
        </button>
      </header>
      <div className="source-status">
        {Object.entries(SOURCE_LABELS).map(([key, label]) => (
          <span key={key}>
            <i className={degradedSources.has(key) ? "warn" : "ok"} /> {label} {degradedSources.has(key) ? "지연" : "최신"}
          </span>
        ))}
      </div>
      <WarningsList warnings={warnings} />
      <section className="priority-section">
        <div className="section-title">
          <div>
            <p className="eyebrow">FOCUS</p>
            <h2>오늘의 우선순위 Top 3</h2>
          </div>
          <span className="updated">{priorities.data ? new Date(priorities.data.calculated_at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : ""} 계산</span>
        </div>
        <div className="priority-grid">
          {(priorities.data?.priorities ?? []).map((item) => {
            const change = priorities.data?.changes.find((c) => c.task_id === item.task_id);
            const movement = change ? movementLabel(change.change_type, change.previous_rank, change.current_rank) : null;
            return (
              <article className="priority-card" key={item.task_id}>
                <div className="rank">{item.rank}</div>
                <div className="score">
                  {item.score}
                  <small>점</small>
                </div>
                <h3>{item.title}</h3>
                <div className="reason">{item.reasons.join(" · ")}</div>
                {item.score_breakdown && (
                  <p className="muted" style={{ margin: "6px 0 0", fontSize: 11 }}>
                    {(Object.keys(SCORE_BREAKDOWN_LABELS) as (keyof PriorityScoreBreakdown)[])
                      .map((key) => `${SCORE_BREAKDOWN_LABELS[key]} ${item.score_breakdown![key]}`)
                      .join(" · ")}
                  </p>
                )}
                {movement && <span className="movement">{movement}</span>}
                {/* 서버가 계산한 실제 근거 문장을 그대로 보여준다 — 라벨만으로는
                    "왜" 순위가 바뀌었는지 알 수 없다(03 §7, 14번 갭 문서 #9). */}
                {change?.reason && (
                  <p className="muted" style={{ margin: "6px 0 0", fontSize: 11 }}>
                    {change.reason}
                  </p>
                )}
              </article>
            );
          })}
          {!priorities.data?.priorities.length && <p className="muted">계산된 우선순위가 없습니다.</p>}
        </div>
      </section>
      <div className="two-column">
        <section className="panel">
          <div className="section-title">
            <h2>오늘 일정</h2>
            <span>{data.calendar_events.length}개</span>
          </div>
          <div className="timeline">
            {data.calendar_events.map((event) => (
              <div key={event.event_id}>
                <time>{new Date(event.starts_at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}</time>
                <span>
                  <b>{event.title}</b>
                  {/* 이미 Task로 등록한 일정은 매번 "아직 안 한 일"처럼 다시
                      보이지 않도록 표시한다(04 §1, 14번 갭 문서 #32). */}
                  {event.related_task_ids && event.related_task_ids.length > 0 && (
                    <small className="muted" style={{ marginLeft: 6 }}>
                      등록됨
                    </small>
                  )}
                </span>
              </div>
            ))}
            {!data.calendar_events.length && <p className="muted">오늘 일정이 없습니다.</p>}
          </div>
        </section>
        <section className="panel">
          <div className="section-title">
            <h2>중요 업무 신호</h2>
            <span>{data.important_signals.length}개</span>
          </div>
          {data.important_signals.map((signal) => (
            <div className="signal" key={signal.source_id}>
              <span className={signal.type === "email" ? "mail" : "calendar"}>{signal.type === "email" ? "M" : "C"}</span>
              <div>
                {/* summary는 이제 Gmail 제목+본문 미리보기까지 담을 수 있어(최대
                    500자) 카드 미리보기 용도로 줄인다 — 전체 원문이 필요하면
                    Gmail에서 직접 확인한다(14번 갭 문서). */}
                <b>{truncateText(decodeHtmlEntities(signal.summary), 140)}</b>
                {signal.related_task_ids && signal.related_task_ids.length > 0 && (
                  <small className="muted" style={{ marginLeft: 6 }}>
                    등록됨
                  </small>
                )}
              </div>
            </div>
          ))}
          {!data.important_signals.length && <p className="muted">중요 신호가 없습니다.</p>}
        </section>
      </div>
    </>
  );
}
