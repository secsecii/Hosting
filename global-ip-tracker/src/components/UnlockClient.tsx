"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";

/**
 * Entry passcode screen.
 *
 * The passcode is checked by `/api/access-gate`; on success the server sets an
 * HttpOnly signed cookie valid for 12 hours, so this screen does not reappear in
 * the same session. Every age may use the site — this is only an entry lock.
 */
export default function UnlockClient({ next }: { next: string }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ unlocked: boolean }>("/api/access-gate", undefined, { timeoutMs: 6000 })
      .then((data) => {
        if (cancelled) return;
        if (data.unlocked) router.replace(next);
        else setChecking(false);
      })
      .catch(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [next, router]);

  const submit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (code.trim().length === 0) {
        setError("접속 암호를 입력하세요.");
        return;
      }
      setBusy(true);
      setError(null);
      try {
        await apiFetch<{ unlocked: boolean }>("/api/access-gate", {
          method: "POST",
          body: JSON.stringify({ code: code.trim() }),
        });
        router.replace(next);
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "접속 암호가 올바르지 않습니다.");
      } finally {
        setBusy(false);
      }
    },
    [code, next, router],
  );

  return (
    <main className="relative grid min-h-screen place-items-center overflow-hidden px-4 py-10">
      <div className="pointer-events-none absolute inset-0 opacity-60">
        <div className="absolute left-1/2 top-0 h-[420px] w-[420px] -translate-x-1/2 rounded-full bg-neon/10 blur-[120px]" />
        <div className="absolute bottom-0 right-0 h-[380px] w-[380px] rounded-full bg-cyan/10 blur-[120px]" />
      </div>

      <div className="relative w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-neon/40 bg-neon/10">
            <span className="h-3 w-3 rounded-full bg-neon shadow-[0_0_20px_#ef4444]" />
          </div>
          <p className="kicker text-neon/70">SECURE ENTRY</p>
          <h1 className="mt-2 font-mono text-xl tracking-[0.18em] text-slate-100">GLOBAL IP TRACKER</h1>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            관제 콘솔은 접속 암호로 보호됩니다. 암호를 입력하면 이 세션 동안 다시 묻지 않습니다.
          </p>
        </div>

        <form onSubmit={submit} className="panel corner-frame p-5">
          {checking ? (
            <p className="font-mono text-[11px] tracking-[0.16em] text-slate-500">CHECKING SESSION...</p>
          ) : (
            <>
              <label className="label" htmlFor="access-code">
                ACCESS PASSCODE
              </label>
              <input
                id="access-code"
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className="input font-mono text-lg tracking-[0.4em]"
                placeholder="••••••••"
                maxLength={64}
                autoFocus
              />
              {error && (
                <p className="mt-3 rounded-lg border border-neon/40 bg-neon/10 px-3 py-2 text-[11px] text-neonSoft">{error}</p>
              )}
              <button type="submit" disabled={busy} className="btn-primary mt-4 w-full py-2.5 text-xs">
                {busy ? "VERIFYING..." : "잠금 해제 →"}
              </button>
              <p className="mt-3 font-mono text-[9px] leading-relaxed tracking-[0.1em] text-slate-600">
                세션 쿠키는 12시간 동안 유효합니다. 기본 암호는 배포 환경의 SITE_ACCESS_CODE로 변경할 수 있습니다.
              </p>
            </>
          )}
        </form>

        <p className="mt-4 text-center font-mono text-[9px] uppercase tracking-[0.2em] text-slate-600">
          AUTHORIZED OPERATORS ONLY · ALL AGES
        </p>
      </div>
    </main>
  );
}
