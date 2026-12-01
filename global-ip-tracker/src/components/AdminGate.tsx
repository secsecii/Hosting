"use client";

import { useState } from "react";
import TopBar from "@/components/TopBar";
import { apiFetch } from "@/lib/client";

/**
 * Admin passcode screen.
 *
 * Shown on /admin when the caller is not a signed-in ADMIN. The passcode is
 * checked by the server (`POST /api/admin/auth`), which sets an HttpOnly,
 * HMAC-signed cookie; the browser never learns the code itself.
 */
export default function AdminGate({ signedInEmail }: { signedInEmail?: string | null }) {
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!passcode.trim()) {
      setError("관리자 암호를 입력하세요.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/admin/auth", {
        method: "POST",
        body: JSON.stringify({ passcode: passcode.trim() }),
      });
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "암호 확인에 실패했습니다.");
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar />
      <main className="mx-auto grid min-h-[70vh] max-w-md place-items-center px-4 py-10">
        <div className="w-full rounded-2xl border border-amber/30 bg-deck/80 p-6 shadow-deck">
          <p className="kicker text-amber/80">ADMIN CONTROL · RESTRICTED</p>
          <h1 className="mt-2 font-mono text-lg tracking-[0.14em] text-slate-100">관리자 로그인</h1>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            관리자 암호를 입력하면 프리미엄 부여·전체 회원 정보·감사 로그 콘솔이 열립니다.
            {signedInEmail ? ` 현재 ${signedInEmail} 계정으로 로그인되어 있지만 관리자 권한이 없습니다.` : ""}
          </p>

          <form onSubmit={submit} className="mt-5 space-y-3">
            <div>
              <label className="label" htmlFor="admin-passcode">
                ADMIN PASSCODE
              </label>
              <input
                id="admin-passcode"
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                value={passcode}
                onChange={(event) => setPasscode(event.target.value)}
                placeholder="••••••••"
                maxLength={64}
                className="input text-center font-mono tracking-[0.3em]"
                autoFocus
              />
            </div>
            {error && (
              <p className="rounded-lg border border-neon/40 bg-neon/[0.06] px-3 py-2 text-[11px] text-neonSoft">{error}</p>
            )}
            <button type="submit" disabled={busy} className="btn-primary w-full py-2.5 text-xs">
              {busy ? "확인 중..." : "관리자 콘솔 열기 →"}
            </button>
          </form>

          <div className="mt-5 space-y-1.5 border-t border-line/60 pt-4 font-mono text-[9px] uppercase tracking-[0.14em] text-slate-600">
            <p>SESSION · HMAC-SIGNED HTTPONLY COOKIE (8H)</p>
            <p>ATTEMPTS · 8 / MINUTE, THEN LOCKED 1 MINUTE</p>
            <p>AUDIT · EVERY CHANGE IS LOGGED</p>
          </div>
        </div>
      </main>
    </>
  );
}
