"use client";

import { useState } from "react";
import { useWorkmateAuth } from "@/lib/workmate-auth";

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const { apiBase, token, subject, connection, setApiBase, setToken, checkConnection } = useWorkmateAuth();
  const [apiBaseDraft, setApiBaseDraft] = useState(apiBase);
  const [tokenDraft, setTokenDraft] = useState(token);

  function save() {
    setApiBase(apiBaseDraft);
    setToken(tokenDraft);
  }

  return (
    <div
      role="dialog"
      aria-label="Workmate 연결 설정"
      style={{ position: "fixed", inset: 0, background: "rgba(15,25,20,.45)", display: "grid", placeItems: "center", zIndex: 50 }}
      onClick={onClose}
    >
      <div
        className="panel"
        style={{ width: 420, maxWidth: "90vw", background: "#fff" }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="section-title">
          <h2>Workmate 연결 설정</h2>
          <button aria-label="닫기" onClick={onClose} style={{ border: 0, background: "none", fontSize: 16, cursor: "pointer" }}>
            ✕
          </button>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Token은 저장하지 않고 현재 브라우저 세션에만 유지합니다. 새로고침하면 다시 입력해야 합니다.
        </p>
        <label style={{ display: "block", marginTop: 14, fontSize: 12, color: "var(--muted)" }}>
          API Base URL
          <input
            value={apiBaseDraft}
            onChange={(event) => setApiBaseDraft(event.target.value)}
            placeholder="http://127.0.0.1:8001"
            style={{ width: "100%", marginTop: 6, padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 8 }}
          />
        </label>
        <label style={{ display: "block", marginTop: 14, fontSize: 12, color: "var(--muted)" }}>
          OIDC Bearer Token
          <input
            value={tokenDraft}
            onChange={(event) => setTokenDraft(event.target.value)}
            type="password"
            autoComplete="off"
            placeholder="Get-FreshIdToken.ps1로 발급"
            style={{ width: "100%", marginTop: 6, padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 8 }}
          />
        </label>
        {subject && (
          <p className="muted" style={{ marginTop: 8 }}>
            sub: {subject}
          </p>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 18, alignItems: "center" }}>
          <button className="primary" onClick={save}>
            저장
          </button>
          <button className="secondary" onClick={checkConnection}>
            연결 확인
          </button>
          <span className="muted">
            {connection === "unknown" && "미확인"}
            {connection === "checking" && "확인 중..."}
            {connection === "ok" && "정상"}
            {connection === "fail" && "연결 실패"}
          </span>
        </div>
      </div>
    </div>
  );
}
