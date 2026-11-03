"use client";

// `/api/v1/internal/skill-chat/messages` 호출 하나를 React 상태(loading/error/
// data/warnings)로 감싸는 공통 Hook. Briefing·Report·Search·Archive(회의 분석)
// 뷰가 모두 이 위에서 각자의 입력만 다르게 넘긴다.

import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkmateAuth } from "./workmate-auth";
import { ApiError, skillChatApi } from "./workmate-api";
import type { SkillChatResponse, SkillWarning } from "./workmate-types";

type SkillState<T> = {
  loading: boolean;
  error: string | null;
  data: T | null;
  warnings: SkillWarning[];
};

function initialState<T>(): SkillState<T> {
  return { loading: false, error: null, data: null, warnings: [] };
}

export function useSkillRunner<T>(skillId: string) {
  const { apiBase, token } = useWorkmateAuth();
  const [state, setState] = useState<SkillState<T>>(initialState);

  const run = useCallback(
    async (input: Record<string, unknown>): Promise<SkillChatResponse | null> => {
      setState((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const response = await skillChatApi.send({ apiBase, token }, skillId, input);
        const data = (response.artifact.data && "data" in response.artifact.data ? response.artifact.data.data : null) as T | null;
        setState({ loading: false, error: null, data, warnings: response.warnings });
        return response;
      } catch (error) {
        const message = error instanceof ApiError ? error.message : `예상치 못한 오류: ${(error as Error).message}`;
        setState({ loading: false, error: message, data: null, warnings: [] });
        return null;
      }
    },
    [apiBase, token, skillId],
  );

  return { ...state, run };
}

const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;

const TERMINAL_FAILURE_STATES = new Set(["TASK_STATE_FAILED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED"]);

/**
 * `analyze_meeting`처럼 `state: "submitted"`로 즉시 응답하고 실제 결과는
 * `GET .../tasks/{task_id}` Polling으로 받는 Skill 전용 Hook이다(2026-08-16,
 * 17번 갭 문서 #7). Task Snapshot의 Artifact는 원본 요약 텍스트만 담고 있어
 * 구조화된 결과(`MeetingAnalysisResult` 등)는 `fetchResult`로 별도 조회한다 —
 * 이미 저장된 값을 재조회하는 `GET /api/v1/meetings/{id}/analysis`(#10)를
 * 그대로 재사용한다.
 */
export function usePollingSkillRunner<T>(skillId: string, fetchResult: () => Promise<T>) {
  const { apiBase, token } = useWorkmateAuth();
  const [state, setState] = useState<SkillState<T>>(initialState);
  const cancelledRef = useRef(false);
  useEffect(
    () => () => {
      cancelledRef.current = true;
    },
    [],
  );

  const run = useCallback(
    async (input: Record<string, unknown>): Promise<T | null> => {
      setState((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const submitted = await skillChatApi.send({ apiBase, token }, skillId, input);
        const startedAt = Date.now();
        while (!cancelledRef.current) {
          const task = await skillChatApi.getTask({ apiBase, token }, submitted.task_id);
          const taskState = task.status.state;
          if (taskState === "TASK_STATE_COMPLETED") {
            const warnings = task.artifacts?.[0]?.metadata?.warnings ?? [];
            const data = await fetchResult();
            if (!cancelledRef.current) setState({ loading: false, error: null, data, warnings });
            return data;
          }
          if (TERMINAL_FAILURE_STATES.has(taskState)) {
            const message = task.status.message?.parts?.[0]?.text ?? `${skillId} 실행이 실패했습니다.`;
            if (!cancelledRef.current) setState({ loading: false, error: message, data: null, warnings: [] });
            return null;
          }
          if (Date.now() - startedAt > POLL_TIMEOUT_MS) {
            if (!cancelledRef.current) setState({ loading: false, error: "분석이 시간 내에 끝나지 않았습니다. 잠시 후 다시 시도하세요.", data: null, warnings: [] });
            return null;
          }
          await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
        }
        return null;
      } catch (error) {
        const message = error instanceof ApiError ? error.message : `예상치 못한 오류: ${(error as Error).message}`;
        if (!cancelledRef.current) setState({ loading: false, error: message, data: null, warnings: [] });
        return null;
      }
    },
    [apiBase, token, skillId, fetchResult],
  );

  return { ...state, run };
}
