"use client";

// API Base URL·Bearer Token을 트리 전체에 공급하는 Context.
//
// Token은 어떤 storage에도 저장하지 않는다(새로고침하면 다시 입력해야
// 한다) — workmate-agent의 다른 검증 화면(`task_ui.py`, `weekly_report_ui.py`)과
// 같은 원칙이다. API Base URL은 민감 정보가 아니므로 `localStorage`에 남겨
// 편의를 준다.

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { checkHealth, DEV_ASSIGNEE_PREFIX } from "./workmate-api";
import { decodeJwtSubject } from "./workmate-format";

const API_BASE_STORAGE_KEY = "workmate-ui:api-base";
// 8001은 이 개발 환경에서 Windows/WSL2가 예약해둔 포트 제외 범위(7962-8061)에
// 걸려 백엔드가 바인딩하지 못했다(`netsh interface ipv4 show excludedportrange`) —
// 8100으로 옮김(2026-08-16). 이미 localStorage에 8001이 저장돼 있던 세션은
// 자동으로 안 바뀌니 프로필 메뉴에서 직접 갱신해야 한다.
const DEFAULT_API_BASE = "http://localhost:8100";

type ConnectionStatus = "unknown" | "checking" | "ok" | "fail";

type WorkmateAuthValue = {
  apiBase: string;
  token: string;
  subject: string | null;
  connection: ConnectionStatus;
  setApiBase: (value: string) => void;
  setToken: (value: string) => void;
  checkConnection: () => Promise<void>;
};

const WorkmateAuthContext = createContext<WorkmateAuthValue | null>(null);

export function WorkmateAuthProvider({ children }: { children: ReactNode }) {
  const [apiBase, setApiBaseState] = useState(DEFAULT_API_BASE);
  // 토큰 입력 없이 바로 쓰도록 담당자 모드로 시작한다(백엔드 `ASSIGNEE_TO_USER_ID` 참조).
  const [token, setToken] = useState(`${DEV_ASSIGNEE_PREFIX}서선정`);
  const [connection, setConnection] = useState<ConnectionStatus>("unknown");

  useEffect(() => {
    // `localStorage`는 서버에 없으므로 SSR 초기값 대신 마운트 후에만
    // 동기화한다 — React 문서가 Effect의 정석 용례로 드는 "외부 저장소와
    // 동기화" 그 자체다.
    const stored = window.localStorage.getItem(API_BASE_STORAGE_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stored) setApiBaseState(stored);
  }, []);

  function setApiBase(value: string) {
    const next = value.trim().replace(/\/$/, "");
    setApiBaseState(next);
    window.localStorage.setItem(API_BASE_STORAGE_KEY, next);
    setConnection("unknown");
  }

  async function checkConnection() {
    setConnection("checking");
    try {
      const result = await checkHealth(apiBase);
      setConnection(result.ok ? "ok" : "fail");
    } catch {
      setConnection("fail");
    }
  }

  const subject = useMemo(
    () => (token && !token.startsWith(DEV_ASSIGNEE_PREFIX) ? decodeJwtSubject(token) : null),
    [token],
  );

  const value: WorkmateAuthValue = { apiBase, token, subject, connection, setApiBase, setToken, checkConnection };
  return <WorkmateAuthContext.Provider value={value}>{children}</WorkmateAuthContext.Provider>;
}

export function useWorkmateAuth(): WorkmateAuthValue {
  const value = useContext(WorkmateAuthContext);
  if (!value) throw new Error("useWorkmateAuth must be used within WorkmateAuthProvider");
  return value;
}
