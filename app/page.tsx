"use client";

import { useState } from "react";
import { WorkmateAuthProvider, useWorkmateAuth } from "@/lib/workmate-auth";
import { ProposalNotificationsProvider, useProposalNotifications } from "@/lib/proposal-notifications";
import { SettingsModal } from "./views/SettingsModal";
import { ToastStack } from "./views/ToastStack";
import { Briefing } from "./views/Briefing";
import { Report } from "./views/Report";
import { Tasks } from "./views/Tasks";
import { Meeting } from "./views/Meeting";
import { Archive } from "./views/Archive";
import { Search } from "./views/Search";
import { Proposals } from "./views/Proposals";
import { MeetingDetailView } from "./views/MeetingDetailView";
import { AssistantDrawer } from "./views/AssistantDrawer";

type View = "briefing" | "report" | "tasks" | "meeting" | "archive" | "search" | "proposals" | "meetingDetail";

const navigation: { id: View; label: string; icon: string }[] = [
  { id: "briefing", label: "오늘 브리핑", icon: "⌂" },
  { id: "report", label: "주간 업무보고", icon: "▤" },
  { id: "tasks", label: "할 일 관리", icon: "✓" },
  { id: "meeting", label: "회의 녹음", icon: "●" },
  { id: "archive", label: "회의 관리", icon: "◫" },
  { id: "search", label: "회의록 검색", icon: "⌕" },
  { id: "proposals", label: "제안함", icon: "✉" },
];

export default function Home() {
  return (
    <WorkmateAuthProvider>
      <ProposalNotificationsProvider>
        <Shell />
      </ProposalNotificationsProvider>
    </WorkmateAuthProvider>
  );
}

function Shell() {
  const [view, setView] = useState<View>("briefing");
  // "meetingDetail"은 사이드바에 없는 화면이라 어디서 왔는지 따로 기억해야
  // "← 목록으로"가 그 화면으로 돌아간다(2026-08-16, 17번 갭 문서 #13).
  const [previousView, setPreviousView] = useState<View>("briefing");
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { subject, connection } = useWorkmateAuth();
  const { unseenCount } = useProposalNotifications();

  function openMeetingDetail(meetingId: string) {
    setPreviousView(view);
    setSelectedMeetingId(meetingId);
    setView("meetingDetail");
  }

  const screens: Record<View, React.ReactNode> = {
    briefing: <Briefing />,
    report: <Report />,
    tasks: <Tasks onOpenMeeting={openMeetingDetail} />,
    meeting: <Meeting />,
    archive: <Archive />,
    search: <Search onOpenMeeting={openMeetingDetail} />,
    proposals: <Proposals />,
    meetingDetail: selectedMeetingId ? (
      <MeetingDetailView meetingId={selectedMeetingId} onBack={() => setView(previousView)} />
    ) : (
      <Briefing />
    ),
  };

  return (
    <div className="app-shell">
      <aside>
        <div className="brand">
          <span>W</span>
          <div>
            <b>Workmate</b>
            <small>AI 업무지원</small>
          </div>
        </div>
        <nav>
          {navigation.map((item) => (
            <button key={item.id} className={view === item.id ? "active" : ""} onClick={() => setView(item.id)}>
              <span>{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>
        <div className="profile">
          <div>{subject ? subject.slice(0, 1).toUpperCase() : "?"}</div>
          <span>
            <b>{subject ?? "로그인 필요"}</b>
            <small>{connection === "ok" ? "연결됨" : connection === "fail" ? "연결 실패" : "미확인"}</small>
          </span>
          <button aria-label="설정" onClick={() => setSettingsOpen(true)}>
            •••
          </button>
        </div>
      </aside>
      <main>
        <div className="topbar">
          <span className="mobile-brand">Workmate AI</span>
          <div className="system">
            <i /> {connection === "ok" ? "모든 시스템 정상" : connection === "fail" ? "백엔드 연결 실패" : "연결 미확인"}
          </div>
          <button className="bell" aria-label={`제안함 (미확인 ${unseenCount}건)`} onClick={() => setView("proposals")}>
            ♢{unseenCount > 0 && <em>{unseenCount > 9 ? "9+" : unseenCount}</em>}
          </button>
        </div>
        <div className="content">{screens[view]}</div>
      </main>
      <ToastStack onOpenProposals={() => setView("proposals")} />
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
      <AssistantDrawer />
    </div>
  );
}
