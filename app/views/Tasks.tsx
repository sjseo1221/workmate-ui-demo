"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useWorkmateAuth } from "@/lib/workmate-auth";
import { ApiError, tasksApi } from "@/lib/workmate-api";
import { matchesQuery, summarizeTaskCounts, taskStatusBadge } from "@/lib/workmate-format";
import type { Task, TaskStatus } from "@/lib/workmate-types";
import { RequireToken, LoadingState, ErrorState } from "./shared";

type FilterKey = "all" | "in_progress" | "blocked";
const FILTER_STATUS: Record<FilterKey, TaskStatus | null> = { all: null, in_progress: "in_progress", blocked: "blocked" };
// 담당자 필드는 만들지 않는다 — Workmate MVP엔 팀원 배정 개념이 없고
// assignee_user_id는 항상 요청 사용자 본인으로 고정된다(2026-08-15 결정,
// 14번 갭 문서 #6, 09-ui-design.md §2.2 참고).
const STATUS_OPTIONS: TaskStatus[] = ["todo", "in_progress", "blocked", "done", "cancelled"];

// `datetime-local` input은 초 단위 로컬 시각 문자열(YYYY-MM-DDTHH:mm)을 쓴다.
// 서버가 돌려주는 ISO 문자열(Timezone 포함)을 그 형식으로 되돌린다 — 수정
// 폼을 열 때 기존 마감일을 채우기 위해서다.
function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function Tasks({ onOpenMeeting }: { onOpenMeeting: (meetingId: string) => void }) {
  const auth = useWorkmateAuth();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [query, setQuery] = useState("");
  const [dueBefore, setDueBefore] = useState(""); // <input type="date"> 값(YYYY-MM-DD)

  const [showForm, setShowForm] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [priorityHint, setPriorityHint] = useState("");
  const [status, setStatus] = useState<TaskStatus>("todo");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const statusFilter = FILTER_STATUS[filter];
      // 마감일 필터는 "이 날짜까지(그날 끝까지) 마감인 것만" — 로컬 자정 다음
      // 순간 대신 23:59:59로 끝을 잡아 선택한 날짜 전체를 포함시킨다.
      const dueBeforeIso = dueBefore ? new Date(`${dueBefore}T23:59:59`).toISOString() : undefined;
      setTasks(await tasksApi.list(auth, { status: statusFilter ?? undefined, due_before: dueBeforeIso }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `예상치 못한 오류: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.apiBase, auth.token, filter, dueBefore]);

  useEffect(() => {
    // Token이 준비되면 마운트 시, 그리고 필터가 바뀔 때마다 다시 불러온다.
    // setState는 `load()` 내부에서 네트워크 응답을 받은 뒤에만 일어난다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (auth.token) void load();
  }, [auth.token, load]);

  const counts = useMemo(() => summarizeTaskCounts(tasks ?? []), [tasks]);
  const visible = useMemo(() => (tasks ?? []).filter((task) => matchesQuery(task.title, query)), [tasks, query]);

  function openCreateForm() {
    setEditingTaskId(null);
    setTitle("");
    setDueAt("");
    setPriorityHint("");
    setStatus("todo");
    setShowForm(true);
  }

  function openEditForm(task: Task) {
    setEditingTaskId(task.task_id);
    setTitle(task.title);
    setDueAt(toDatetimeLocalValue(task.due_at));
    setPriorityHint(task.priority_hint === null ? "" : String(task.priority_hint));
    setStatus(task.status);
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingTaskId(null);
  }

  async function submitForm(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    const priorityValue = priorityHint.trim() === "" ? null : Number(priorityHint);
    try {
      if (editingTaskId) {
        // 수정 — 담당자·source_type·source_id는 애초에 바꿀 수 없는 필드라
        // 요청에 포함하지 않는다(#6 결정, 서버도 이 필드들을 받지 않음).
        await tasksApi.update(auth, editingTaskId, {
          title: title.trim(),
          due_at: dueAt ? new Date(dueAt).toISOString() : null,
          priority_hint: priorityValue,
          status,
        });
      } else {
        // 등록 — 상태는 항상 `todo`로 시작한다(09 §2.2). 폼의 상태 선택은
        // 수정할 때만 의미가 있어 등록 시엔 보내지 않는다.
        await tasksApi.create(auth, {
          title: title.trim(),
          due_at: dueAt ? new Date(dueAt).toISOString() : null,
          priority_hint: priorityValue,
        });
      }
      closeForm();
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `예상치 못한 오류: ${(err as Error).message}`);
    }
  }

  async function removeTask(task: Task) {
    if (!window.confirm(`"${task.title}"을(를) 삭제할까요?`)) return;
    try {
      await tasksApi.remove(auth, task.task_id);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `예상치 못한 오류: ${(err as Error).message}`);
    }
  }

  async function toggleDone(task: Task) {
    try {
      await tasksApi.update(auth, task.task_id, { status: task.status === "done" ? "todo" : "done" });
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
          <p className="eyebrow">TASKS</p>
          <h1>할 일 관리</h1>
          <p>직접 등록하거나 메일·일정·회의에서 승인한 업무입니다.</p>
        </div>
        <button className="primary" onClick={() => (showForm && !editingTaskId ? closeForm() : openCreateForm())}>
          ＋ 할 일 등록
        </button>
      </header>
      {showForm && (
        <form onSubmit={submitForm} className="panel" style={{ marginBottom: 16, display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
          <label style={{ flex: 1, minWidth: 200, fontSize: 12, color: "var(--muted)" }}>
            제목
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="예: 주간 보고서 작성"
              style={{ width: "100%", marginTop: 6, padding: "9px 11px", border: "1px solid var(--line)", borderRadius: 8 }}
            />
          </label>
          <label style={{ fontSize: 12, color: "var(--muted)" }}>
            마감일
            <input
              type="datetime-local"
              value={dueAt}
              onChange={(event) => setDueAt(event.target.value)}
              style={{ display: "block", marginTop: 6, padding: "9px 11px", border: "1px solid var(--line)", borderRadius: 8 }}
            />
          </label>
          <label style={{ fontSize: 12, color: "var(--muted)" }}>
            중요도
            <input
              type="number"
              min={0}
              max={10}
              value={priorityHint}
              onChange={(event) => setPriorityHint(event.target.value)}
              placeholder="0~10"
              style={{ display: "block", marginTop: 6, padding: "9px 11px", border: "1px solid var(--line)", borderRadius: 8, width: 80 }}
            />
          </label>
          {editingTaskId && (
            <label style={{ fontSize: 12, color: "var(--muted)" }}>
              상태
              <select
                value={status}
                onChange={(event) => setStatus(event.target.value as TaskStatus)}
                style={{ display: "block", marginTop: 6, padding: "9px 11px", border: "1px solid var(--line)", borderRadius: 8 }}
              >
                {STATUS_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {taskStatusBadge(value)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="submit" className="primary">
            {editingTaskId ? "수정 저장" : "등록"}
          </button>
          <button type="button" className="secondary" onClick={closeForm}>
            취소
          </button>
        </form>
      )}
      {error && <ErrorState message={error} />}
      <section className="panel table-panel">
        <div className="toolbar">
          <button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>
            전체 {tasks?.length ?? "-"}
          </button>
          <button className={filter === "in_progress" ? "active" : ""} onClick={() => setFilter("in_progress")}>
            진행 중 {counts.in_progress}
          </button>
          <button className={filter === "blocked" ? "active" : ""} onClick={() => setFilter("blocked")}>
            지연 {counts.blocked}
          </button>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--muted)" }}>
            마감일까지
            <input type="date" aria-label="마감일 필터" value={dueBefore} onChange={(event) => setDueBefore(event.target.value)} />
            {dueBefore && (
              <button type="button" className="secondary" onClick={() => setDueBefore("")} style={{ padding: "4px 8px", fontSize: 11 }}>
                해제
              </button>
            )}
          </label>
          <input aria-label="할 일 검색" placeholder="할 일 검색" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        {loading && <LoadingState />}
        {!loading && (
          <div className="task-table">
            <div className="table-row heading">
              <span>할 일</span>
              <span>마감</span>
              <span>상태</span>
              <span>중요도</span>
              <span></span>
            </div>
            {visible.map((task) => (
              <div className="table-row" key={task.task_id}>
                <span>
                  {task.title}
                  {/* 승인된 Action Item Task만 근거가 붙는다 — 읽기 전용
                      (2026-08-16, 17번 갭 문서 #11). */}
                  {task.meeting_evidence && (
                    <div style={{ marginTop: 4 }}>
                      <p className="muted" style={{ margin: 0, fontSize: 11 }}>
                        &ldquo;{task.meeting_evidence.evidence_text}&rdquo;
                      </p>
                      <button
                        className="secondary"
                        style={{ marginTop: 4, padding: "3px 8px", fontSize: 10 }}
                        onClick={() => onOpenMeeting(task.meeting_evidence!.meeting_id)}
                      >
                        회의록에서 보기
                      </button>
                    </div>
                  )}
                </span>
                <span>{task.due_at ? new Date(task.due_at).toLocaleDateString("ko-KR") : "-"}</span>
                <span className={`status ${taskStatusBadge(task.status)}`}>{taskStatusBadge(task.status)}</span>
                <span>{task.priority_hint ?? "-"}</span>
                {/* 다른 컬럼들과 똑같이 칸의 왼쪽에서 시작하게 한다 — 오른쪽 정렬(flex-end)로
                    두면 이 칸(1.4fr)의 남는 폭이 전부 중요도-버튼 사이 여백처럼 보여
                    다른 칸 사이 여백보다 훨씬 크게 벌어져 보였다. */}
                <span style={{ display: "flex", gap: 6, justifyContent: "flex-start", flexWrap: "nowrap" }}>
                  <button className="secondary" onClick={() => openEditForm(task)} style={{ padding: "6px 8px", fontSize: 11, whiteSpace: "nowrap" }}>
                    수정
                  </button>
                  <button className="secondary" onClick={() => toggleDone(task)} style={{ padding: "6px 8px", fontSize: 11, whiteSpace: "nowrap" }}>
                    {task.status === "done" ? "되돌리기" : "완료"}
                  </button>
                  <button className="secondary" onClick={() => removeTask(task)} style={{ padding: "6px 8px", fontSize: 11, whiteSpace: "nowrap" }}>
                    삭제
                  </button>
                </span>
              </div>
            ))}
            {!visible.length && (
              <p className="muted" style={{ padding: 20 }}>
                조건에 맞는 할 일이 없습니다.
              </p>
            )}
          </div>
        )}
      </section>
    </>
  );
}
