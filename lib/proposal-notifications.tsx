"use client";

// 제안(Proposal) SSE 구독을 화면(View) 전환과 무관하게 앱 전체에서 유지하는
// Context. 예전에는 "제안함" 화면을 벗어나면 구독이 끊겨 다른 화면에 있는
// 동안 도착한 제안을 놓쳤다 — 이 Provider는 `page.tsx`의 최상단(Shell)에서
// 한 번만 연결해 어느 화면에서든 Toast·상단 배지로 알려준다.
//
// 실제 Google Push(Pub/Sub·Calendar Webhook)는 ngrok 등 별도 인프라가 있어야
// 로컬에서 받을 수 있다. 그게 없는 개발 환경에서도 "다른 화면에 있어도 새
// 메일·일정 제안을 알아서 받는" 경험을 주기 위해, 이 Provider가 백그라운드에서
// 주기적으로 `/api/v1/dev/gmail-sync`·`/api/v1/dev/calendar-sync`를 대신
// 호출한다 — Push 대신 Polling으로 같은 결과를 흉내내는 개발용 대체 경로다.
// 실제 Push가 연결되면(ngrok+Watch 등록) 이 Polling과 중복 발행돼도
// `proposal_hub`가 같은 `proposal_id`는 최신 값으로 교체할 뿐이라 문제없다.

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useWorkmateAuth } from "./workmate-auth";
import { ApiError, devCalendarSyncApi, devGmailSyncApi, streamSse } from "./workmate-api";
import { parseSseBlock, shouldToastProposal } from "./workmate-format";
import type { TaskProposal } from "./workmate-types";

export type ToastItem = { id: string; proposal: TaskProposal };
export type DesktopPermission = NotificationPermission | "unsupported";

/** Gmail·Calendar 백그라운드 Polling 주기. LLM이 메일마다 분석을 다시 하므로
 * 너무 짧게 잡으면 비용·API 호출이 늘어난다 — 2분 정도로 완충한다. */
const BACKGROUND_SYNC_INTERVAL_MS = 120_000;

/** SSE 재연결 지수 백오프 — 1초에서 시작해 두 배씩 늘어나며 30초에서 멈춘다.
 * 연결이 한 번이라도 열렸었다면(`streamSse`의 `onOpen`) 다음 시도부터는 다시
 * 1초로 초기화한다 — 네트워크가 잠깐 끊긴 것과 서버가 아예 응답하지 않는
 * 것을 같은 속도로 재시도하면 후자에서 서버만 불필요하게 두드리게 된다. */
const SSE_RECONNECT_BASE_DELAY_MS = 1000;
const SSE_RECONNECT_MAX_DELAY_MS = 30_000;

type ProposalNotificationsValue = {
  proposals: TaskProposal[];
  connected: boolean;
  connectError: string | null;
  unseenCount: number;
  markAllSeen: () => void;
  removeProposal: (proposalId: string) => void;
  clearProposals: () => void;
  toasts: ToastItem[];
  dismissToast: (id: string) => void;
  desktopPermission: DesktopPermission;
  requestDesktopPermission: () => void;
};

const ProposalNotificationsContext = createContext<ProposalNotificationsValue | null>(null);

const TOAST_TTL_MS = 6000;

/** 이메일 Toast의 "마지막 동기화 이후 새로 온 것만" 기준선을 `localStorage`에
 * 남긴다(2026-08-18) — 로그인 Token은 일부러 저장하지 않지만(`lib/workmate-auth.tsx`),
 * 이 값은 민감하지 않고 오히려 재마운트에도 살아남아야 의미가 있다(새로고침·Google
 * 계정 연결 팝업 왕복마다 Provider가 다시 마운트되기 때문). 이 브라우저에서 처음
 * 쓰는 거면(값이 없으면) "지금"으로 채운다 — 그 순간 이전에 온 적체분은 전부
 * `shouldToastProposal`이 걸러낸다. */
const LAST_GMAIL_SYNC_STORAGE_KEY = "workmate-ui:last-gmail-sync-at";

function loadLastGmailSyncAt(): string {
  if (typeof window === "undefined") return new Date().toISOString();
  const stored = window.localStorage.getItem(LAST_GMAIL_SYNC_STORAGE_KEY);
  if (stored) return stored;
  const now = new Date().toISOString();
  window.localStorage.setItem(LAST_GMAIL_SYNC_STORAGE_KEY, now);
  return now;
}

function saveLastGmailSyncAt(value: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(LAST_GMAIL_SYNC_STORAGE_KEY, value);
}

export function ProposalNotificationsProvider({ children }: { children: ReactNode }) {
  const { apiBase, token } = useWorkmateAuth();
  const [proposals, setProposals] = useState<TaskProposal[]>([]);
  const [connected, setConnected] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [seenIds, setSeenIds] = useState<Set<string>>(new Set());
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [desktopPermission, setDesktopPermission] = useState<DesktopPermission>("default");
  const toastTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // 이미 카드로 떠 있는 제안인데 재동기화(Polling)가 같은 걸 다시 발행해도
  // Toast·데스크톱 알림을 또 띄우지 않기 위한 "이미 알림 표시함" 기록. React
  // State가 아니라 Ref인 이유: SSE 콜백 안에서 렌더링을 기다리지 않고 즉시
  // 최신값을 읽고 써야 같은 이벤트 처리 중 중복 판정이 안 꼬인다.
  const notifiedIds = useRef<Set<string>>(new Set());
  // 이메일 Toast의 "마지막 동기화 이후 새로 온 것만" 기준 시각(2026-08-18) —
  // `localStorage`에서 읽어와 재마운트에도 유지된다(위 `loadLastGmailSyncAt` 참고).
  // Calendar는 이 값과 무관하게 별도로 "당일 것만"만 본다(`isCalendarProposalToday`).
  const lastGmailSyncAtRef = useRef<string | null>(null);
  if (lastGmailSyncAtRef.current === null) lastGmailSyncAtRef.current = loadLastGmailSyncAt();

  useEffect(() => {
    // `Notification`은 서버에 없으므로 마운트 후에만 읽는다 — 외부
    // 시스템(브라우저 알림 권한)과의 동기화라 Effect가 정석 용례다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDesktopPermission(typeof window === "undefined" || typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  }, []);

  useEffect(() => {
    if (!token) {
      // Token이 없으면 SSE 자체를 열지 않으므로 연결 상태를 동기화한다.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setConnected(false);
      return;
    }
    const controller = new AbortController();
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    function handleBlock(block: string) {
      const parsed = parseSseBlock(block);
      if (parsed?.event !== "task_proposal") return;
      const proposal = parsed.data as TaskProposal;

      setProposals((prev) => [proposal, ...prev.filter((item) => item.proposal_id !== proposal.proposal_id)]);

      // 아직 카드로 안 떠 있던 제안일 때만, 그리고 출처별 Toast 기준을
      // 만족할 때만 Toast·데스크톱 알림을 띄운다(`shouldToastProposal`).
      // 백그라운드 Polling이 아직 승인/무시하지 않은 같은 메일을 매 주기마다
      // 다시 발행해도(재발행 자체는 proposal_hub가 같은 proposal_id를 최신
      // 값으로 교체할 뿐 정상 동작) 알림까지 반복되면 스팸이 된다. 기준을
      // 만족하지 않아도(예: 초기 적체분 메일, 다른 날짜의 일정) `notifiedIds`엔
      // 남겨 나중에 값이 안 바뀐 채 다시 와도 뒤늦게 Toast가 뜨지 않게 한다.
      if (!notifiedIds.current.has(proposal.proposal_id)) {
        notifiedIds.current.add(proposal.proposal_id);
        if (shouldToastProposal(proposal, lastGmailSyncAtRef.current)) {
          const toastId = `${proposal.proposal_id}-${Date.now()}`;
          setToasts((prev) => [...prev, { id: toastId, proposal }]);
          const timer = setTimeout(() => dismissToast(toastId), TOAST_TTL_MS);
          toastTimers.current.set(toastId, timer);

          if (typeof window !== "undefined" && typeof Notification !== "undefined" && Notification.permission === "granted") {
            try {
              const notification = new Notification("Workmate — 새 제안 도착", { body: proposal.title, tag: proposal.proposal_id });
              notification.onclick = () => window.focus();
            } catch {
              // 알림 API를 지원하지 않거나 차단된 환경은 Toast만으로 충분하다.
            }
          }
        }
      }
    }

    // 연결이 끊기면(네트워크 끊김, 서버 재시작, Idle Timeout 등) 그대로
    // "연결 안 됨"에 멈춰 있지 않고 지수 백오프로 스스로 재연결한다 — 예전엔
    // `apiBase`/`token`이 바뀔 때만 이 Effect가 다시 실행돼, 사용자가 새로고침
    // 하거나 Token을 다시 입력하기 전까지 재연결 시도 자체가 없었다
    // (15번 문서 "알려진 한계", 17번 갭 문서 #1).
    function connect() {
      if (controller.signal.aborted) return;
      setConnectError(null);
      streamSse(
        { apiBase, token },
        "/api/v1/notifications/stream",
        handleBlock,
        controller.signal,
        () => {
          attempt = 0;
          setConnected(true);
          setConnectError(null);
        },
      )
        .catch((err) => {
          if (!controller.signal.aborted) setConnectError(err instanceof Error ? err.message : "SSE 연결 오류");
        })
        .finally(() => {
          if (controller.signal.aborted) return;
          setConnected(false);
          const delay = Math.min(SSE_RECONNECT_BASE_DELAY_MS * 2 ** attempt, SSE_RECONNECT_MAX_DELAY_MS);
          attempt += 1;
          retryTimer = setTimeout(connect, delay);
        });
    }

    connect();

    return () => {
      controller.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [apiBase, token]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    async function runBackgroundSync() {
      // 개발용 Route라 배포에 따라 꺼져 있을 수 있다(404) — 그런 실패는
      // 매 주기마다 조용히 넘어가고 콘솔에만 남긴다. 사용자가 보는 화면에
      // 굳이 에러를 띄우지 않는다(제안함 화면의 수동 버튼과 달리 이건
      // 화면 어디에 있든 계속 도는 백그라운드 동작이라 매번 알릴 대상이
      // 아니다).
      try {
        await devGmailSyncApi.trigger({ apiBase, token }, 5);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) console.warn("background gmail sync failed", err);
      }
      if (cancelled) return;
      try {
        await devCalendarSyncApi.trigger({ apiBase, token });
      } catch (err) {
        if (!(err instanceof ApiError && (err.status === 404 || err.status === 403))) console.warn("background calendar sync failed", err);
      }
      // 이 사이클이 끝난 시점을 다음 사이클의 "마지막 동기화 시각" 기준선으로
      // 남긴다(2026-08-18) — `localStorage`에도 같이 남겨 재마운트에도 유지된다.
      // 이 사이클 도중 도착한 SSE 이벤트는 위 `handleBlock`이 갱신 전 값으로
      // 이미 `notifiedIds`에 넣어뒀으니 뒤늦게 Toast로 뜨지 않는다.
      if (!cancelled) {
        const now = new Date().toISOString();
        lastGmailSyncAtRef.current = now;
        saveLastGmailSyncAt(now);
      }
    }

    void runBackgroundSync();
    const interval = setInterval(() => void runBackgroundSync(), BACKGROUND_SYNC_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [apiBase, token]);

  function dismissToast(id: string) {
    setToasts((prev) => prev.filter((item) => item.id !== id));
    const timer = toastTimers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimers.current.delete(id);
    }
  }

  function markAllSeen() {
    setSeenIds(new Set(proposals.map((item) => item.proposal_id)));
  }

  function removeProposal(proposalId: string) {
    setProposals((prev) => prev.filter((item) => item.proposal_id !== proposalId));
    setSeenIds((prev) => {
      const next = new Set(prev);
      next.delete(proposalId);
      return next;
    });
    // 승인·무시로 카드가 없어진 뒤 나중에(예: 무시했던 메일이 재동기화로
    // 다시 후보가 됨) 같은 proposal_id가 또 오면 그때는 다시 새 알림으로
    // 취급한다.
    notifiedIds.current.delete(proposalId);
  }

  /** 화면의 모든 제안 카드를 지운다(2026-08-18, "Google 계정 연결 해제" 버튼용) — 서버엔
   * 애초에 저장 안 된 데이터라(위 참고) 지우는 게 아니라 프론트 메모리에서만 비운다.
   * 카드가 "어느 Google 계정에서 왔는지" 구분할 방법이 없어(공유 계정이든 개인 연결이든
   * 그냥 "이 사용자의 제안") 일부만 골라 지울 수 없다 — 전체를 지운다. 서버가 아직
   * 갖고 있는 원본(Gmail·Calendar)은 그대로라 재동기화하면 다시 나타날 수 있다. */
  function clearProposals() {
    setProposals([]);
    setSeenIds(new Set());
    notifiedIds.current.clear();
    toastTimers.current.forEach((timer) => clearTimeout(timer));
    toastTimers.current.clear();
    setToasts([]);
  }

  function requestDesktopPermission() {
    if (typeof Notification === "undefined") return;
    void Notification.requestPermission().then((permission) => setDesktopPermission(permission));
  }

  const unseenCount = proposals.filter((item) => !seenIds.has(item.proposal_id)).length;

  const value: ProposalNotificationsValue = {
    proposals,
    connected,
    connectError,
    unseenCount,
    markAllSeen,
    removeProposal,
    clearProposals,
    toasts,
    dismissToast,
    desktopPermission,
    requestDesktopPermission,
  };

  return <ProposalNotificationsContext.Provider value={value}>{children}</ProposalNotificationsContext.Provider>;
}

export function useProposalNotifications(): ProposalNotificationsValue {
  const value = useContext(ProposalNotificationsContext);
  if (!value) throw new Error("useProposalNotifications must be used within ProposalNotificationsProvider");
  return value;
}
