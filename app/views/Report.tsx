"use client";

import { useCallback, useEffect, useState } from "react";
import { useSkillRunner } from "@/lib/use-skill";
import { weeklyReportInput, formatKoreanDate, shiftIsoDate, defaultWeeklyReportWeekOf } from "@/lib/workmate-format";
import { useWorkmateAuth } from "@/lib/workmate-auth";
import type { WeeklyReportResult, WorkItem, PlanItem } from "@/lib/workmate-types";
import { RequireToken, LoadingState, ErrorState, WarningsList } from "./shared";

export function Report() {
  const { token } = useWorkmateAuth();
  const report = useSkillRunner<WeeklyReportResult>("weekly_report");
  const [markdown, setMarkdown] = useState("");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  // 화면을 열었을 때 기본으로 "지난 1주"(오늘-7일)를 보여준다 — `useState`
  // 초기화 함수는 마운트 시 한 번만 실행된다.
  const [defaultWeekOf] = useState(() => defaultWeeklyReportWeekOf());
  const [weekOf, setWeekOf] = useState<string>(defaultWeekOf);

  const load = useCallback(
    async (targetWeekOf: string) => {
      const response = await report.run(weeklyReportInput(targetWeekOf));
      setMarkdown(response?.artifact.markdown ?? "");
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token],
  );

  useEffect(() => {
    // Token이 준비되면, 그리고 주차를 옮길 때마다 다시 불러온다. setState는
    // `load()`가 네트워크 응답을 받은 뒤에만 일어난다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (token) void load(weekOf);
  }, [token, weekOf, load]);

  if (!token) return <RequireToken />;
  if (report.loading) return <LoadingState label="주간 보고서를 생성하는 중..." />;
  if (report.error) return <ErrorState message={report.error} />;
  if (!report.data) return <LoadingState label="아직 보고서를 생성하지 않았습니다." />;

  const data = report.data;

  async function copyMarkdown() {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
    setTimeout(() => setCopyStatus("idle"), 1500);
  }

  return (
    <>
      <header className="hero">
        {/* LLM 요약 문단(data.summary)은 길이가 매번 달라진다 — min-width:0이 없으면
            flex 항목은 기본적으로 자기 내용 크기 밑으로 잘 줄어들지 않아, 오른쪽
            버튼 그룹과 폭을 다투다 버튼 쪽이 비정상적으로 짜부러지는 원인이 된다. */}
        <div style={{ minWidth: 0 }}>
          <p className="eyebrow">
            {formatKoreanDate(data.period.start)} — {formatKoreanDate(data.period.end)}
          </p>
          <h1>주간 업무보고</h1>
          <p>{data.summary}</p>
        </div>
        {/* flexShrink:0 + 버튼별 whiteSpace:nowrap — 왼쪽 요약 문단이 길어져도 이 버튼
            그룹은 줄어들지 않는다. 이게 없으면 좁아진 버튼 안에서 "이전 주" 같은 한글
            두 글자가 음절 단위로 세로 줄바꿈돼 버튼이 세로로 길게 늘어나 보였다. */}
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexShrink: 0 }}>
          <button
            className="secondary"
            style={{ whiteSpace: "nowrap" }}
            onClick={() => setWeekOf(shiftIsoDate(data.period.start, -7))}
          >
            ◀ 이전 주
          </button>
          {weekOf !== defaultWeekOf && (
            <button className="secondary" style={{ whiteSpace: "nowrap" }} onClick={() => setWeekOf(defaultWeekOf)}>
              최근 1주로
            </button>
          )}
          <button
            className="secondary"
            style={{ whiteSpace: "nowrap" }}
            onClick={() => setWeekOf(shiftIsoDate(data.period.start, 7))}
          >
            다음 주 ▶
          </button>
          <button className="primary" style={{ whiteSpace: "nowrap" }} onClick={copyMarkdown} disabled={!markdown}>
            {copyStatus === "copied" ? "복사됨!" : copyStatus === "failed" ? "복사 실패" : "Markdown 복사"}
          </button>
        </div>
      </header>
      <WarningsList warnings={report.warnings} />
      <div className="stats">
        <article>
          <b>{data.completed.length}</b>
          <span>완료 업무</span>
        </article>
        <article>
          <b>{data.in_progress.length}</b>
          <span>진행 중</span>
        </article>
        <article className="danger">
          <b>{data.delayed.length}</b>
          <span>지연 업무</span>
        </article>
        <article>
          <b>{data.unresolved_issues.length}</b>
          <span>미해결 이슈</span>
        </article>
      </div>
      <section className="report-sheet">
        <ReportBlock title="완료 업무" items={data.completed} />
        <ReportBlock title="진행 중 업무" items={data.in_progress} />
        <ReportBlock title="지연 업무" items={data.delayed} />
        {/* 이전엔 항상 빈 배열이라 카드(위 통계)만 있고 목록은 없었다
            (2026-08-16, 17번 갭 문서 #16) — 이제 `blocked` Task가 실제로
            채워지므로 다른 상태와 같은 형태로 목록도 보여준다. */}
        <ReportBlock title="미해결 이슈" items={data.unresolved_issues} />
        <PlanBlock title="다음 주 계획" items={data.next_week_plans} />
      </section>
    </>
  );
}

function ReportBlock({ title, items }: { title: string; items: WorkItem[] }) {
  return (
    <div className="report-block">
      <h3>{title}</h3>
      {items.length ? items.map((item) => (
        <p key={item.task_id}>
          <span>✓</span>
          {item.title}
          {item.summary ? ` — ${item.summary}` : ""}
        </p>
      )) : <p className="muted">없음</p>}
    </div>
  );
}

// 근거 없이 LLM이 만들어낸 계획은 확정 일정처럼 보이면 안 된다(03 §5) —
// `suggestion`은 `planned`/`carry_over`와 다른 배지로 구분한다(14번 갭
// 문서 #36).
const PLAN_KIND_LABELS: Record<PlanItem["kind"], string> = {
  planned: "확정",
  carry_over: "이월",
  suggestion: "제안",
};

function PlanBlock({ title, items }: { title: string; items: PlanItem[] }) {
  return (
    <div className="report-block">
      <h3>{title}</h3>
      {items.length ? items.map((item, index) => (
        <p key={`${item.title}-${index}`}>
          <span>✓</span>
          {item.title}
          <span className={`analysis ${item.kind === "suggestion" ? "pending" : "done"}`} style={{ marginLeft: 8 }}>
            {PLAN_KIND_LABELS[item.kind]}
          </span>
        </p>
      )) : <p className="muted">없음</p>}
    </div>
  );
}
