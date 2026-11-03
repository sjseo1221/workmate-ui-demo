"use client";

// 모든 화면이 공유하는 상태 배지. 기존 디자인의 색 토큰(.muted, --red 등)만
// 재사용하고 새 CSS 클래스는 추가하지 않는다.

import type { SkillWarning } from "@/lib/workmate-types";

export function RequireToken() {
  return (
    <div className="panel" style={{ textAlign: "center", padding: "40px 20px" }}>
      <p style={{ margin: 0, fontWeight: 700 }}>Bearer Token이 필요합니다</p>
      <p className="muted" style={{ marginTop: 8 }}>
        오른쪽 위 프로필의 &lsquo;•••&rsquo;를 눌러 API Base URL과 OIDC Token을 입력하세요.
      </p>
    </div>
  );
}

export function LoadingState({ label = "불러오는 중..." }: { label?: string }) {
  return (
    <div className="panel" style={{ textAlign: "center", padding: "40px 20px" }} aria-live="polite">
      <p className="muted" style={{ margin: 0 }}>
        {label}
      </p>
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div className="panel" style={{ borderColor: "var(--red)", background: "#fff5f4" }} role="alert">
      <p style={{ margin: 0, color: "var(--red)", fontSize: 13 }}>{message}</p>
    </div>
  );
}

export function WarningsList({ warnings }: { warnings: SkillWarning[] }) {
  if (!warnings.length) return null;
  return (
    <div className="panel" style={{ borderColor: "#f0c869", background: "#fff9ec", marginBottom: 16 }}>
      {warnings.map((warning, index) => (
        <p key={`${warning.code}-${index}`} style={{ margin: index === 0 ? 0 : "6px 0 0", fontSize: 12, color: "#9c6a1a" }}>
          <b>{warning.source}</b>: {warning.message}
          {warning.retryable ? " (재시도 가능)" : ""}
        </p>
      ))}
    </div>
  );
}
