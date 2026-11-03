"use client";

// 화면 어디에 있든 보이는 새 제안 Toast. 그 자리에서 승인/무시를 처리하지
// 않고, "제안함으로 가기"(제안함 화면으로 이동)와 "무시"(Toast만 닫고
// 제안 자체는 그대로 제안함에 남김) 두 가지만 제공한다.
//
// 목업 초기 디자인에 없던 요소라 새 CSS 클래스 없이 `.panel` 톤만
// 재사용한다.

import { useProposalNotifications } from "@/lib/proposal-notifications";

export function ToastStack({ onOpenProposals }: { onOpenProposals: () => void }) {
  const { toasts, dismissToast } = useProposalNotifications();
  if (!toasts.length) return null;

  return (
    <div style={{ position: "fixed", top: 84, right: 24, zIndex: 100, display: "grid", gap: 10, maxWidth: 340 }}>
      {toasts.map((toast) => (
        <div key={toast.id} className="panel" style={{ background: "#fff", boxShadow: "0 12px 28px rgba(24,35,31,.16)" }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10, marginBottom: 10 }}>
            <span style={{ fontSize: 18 }}>{toast.proposal.source_type === "email" ? "✉️" : "📅"}</span>
            <div style={{ flex: 1 }}>
              <b style={{ fontSize: 12, color: "var(--green)" }}>새 제안 도착</b>
              <p style={{ margin: "3px 0 0", fontSize: 13 }}>{toast.proposal.title}</p>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="primary"
              style={{ flex: 1, padding: "7px 10px", fontSize: 12 }}
              onClick={() => {
                onOpenProposals();
                dismissToast(toast.id);
              }}
            >
              제안함으로 가기
            </button>
            <button className="secondary" style={{ flex: 1, padding: "7px 10px", fontSize: 12 }} onClick={() => dismissToast(toast.id)}>
              무시
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
