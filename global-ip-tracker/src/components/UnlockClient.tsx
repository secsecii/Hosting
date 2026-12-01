"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";

/**
 * Entry screen — v3.1.0 two-step gate.
 *
 *  1. the site passcode (`SITE_ACCESS_CODE`) — it no longer opens the console,
 *  2. 접속 대기열 (waiting queue) — the ticket appears on the admin console, and an
 *     admin approves (optionally with premium) or rejects it. This screen polls
 *     every 3 seconds and enters the app as soon as the approval lands.
 *
 * The owner can skip the queue with the admin passcode (`20130320`), which opens
 * `/admin` directly; the middleware accepts the admin cookie as an entry door.
 */

interface QueueTicket {
  id: string;
  label: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  premium: boolean;
  position: number;
  ahead: number;
  pendingCount: number;
  createdAt: string;
}

const POLL_MS = 3000;

function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("ko-KR", { hour12: false, timeZone: "Asia/Seoul" });
  } catch {
    return iso;
  }
}

export default function UnlockClient({ next }: { next: string }) {
  const router = useRouter();
  const [phase, setPhase] = useState<"loading" | "code" | "queue" | "admin">("loading");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState<QueueTicket | null>(null);
  const [approved, setApproved] = useState(false);
  const [adminPasscode, setAdminPasscode] = useState("");
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminBusy, setAdminBusy] = useState(false);

  const enter = useCallback(() => {
    router.replace(next);
    router.refresh();
  }, [next, router]);

  /* ----------------------------------------------------------- first load */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const gate = await apiFetch<{ unlocked: boolean; approved: boolean; admin: boolean; ticketId: string | null }>(
          "/api/access-gate",
          undefined,
          { timeoutMs: 6000 },
        );
        if (cancelled) return;
        if (gate.unlocked || gate.approved || gate.admin) {
          enter();
          return;
        }
      } catch {
        /* fall through to the queue probe */
      }

      try {
        const queued = await apiFetch<{ ticket: QueueTicket; approved: boolean; rejected: boolean }>(
          "/api/access-queue",
          undefined,
          { timeoutMs: 6000 },
        );
        if (cancelled) return;
        if (queued.approved) {
          enter();
          return;
        }
        if (queued.rejected) {
          setError("관리자가 접속을 거절했습니다. 접속 암호를 다시 입력하세요.");
          setPhase("code");
          return;
        }
        setTicket(queued.ticket);
        setPhase("queue");
      } catch {
        if (!cancelled) setPhase("code");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enter]);

  /* --------------------------------------------------------------- polling */
  useEffect(() => {
    if (phase !== "queue" || !ticket || ticket.status !== "PENDING") return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const data = await apiFetch<{ ticket: QueueTicket; approved: boolean; rejected: boolean }>(
          `/api/access-queue?ticket=${encodeURIComponent(ticket.id)}`,
          undefined,
          { timeoutMs: 6000 },
        );
        if (stopped) return;
        setTicket(data.ticket);
        if (data.approved) {
          setApproved(true);
          setTimeout(() => {
            if (!stopped) enter();
          }, 900);
        } else if (data.rejected) {
          setError("관리자가 접속을 거절했습니다. 접속 암호를 다시 입력하세요.");
          setTicket(null);
          setPhase("code");
        }
      } catch {
        /* a dropped poll is retried on the next tick */
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [enter, phase, ticket]);

  /* ------------------------------------------------------------ submissions */
  const submitCode = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const trimmed = code.trim();
      if (trimmed.length === 0) {
        setError("접속 암호를 입력하세요.");
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const gate = await apiFetch<{ queueRequired: boolean; siteCodeValid?: boolean }>("/api/access-gate", {
          method: "POST",
          body: JSON.stringify({ code: trimmed }),
        });
        if (!gate.queueRequired) {
          enter();
          return;
        }
        const queued = await apiFetch<{ ticket: QueueTicket }>("/api/access-queue", {
          method: "POST",
          body: JSON.stringify({ code: trimmed, label: label.trim() || undefined }),
        });
        setTicket(queued.ticket);
        setPhase("queue");
      } catch (err) {
        setError(err instanceof Error ? err.message : "접속 암호가 올바르지 않습니다.");
      } finally {
        setBusy(false);
      }
    },
    [code, enter, label],
  );

  const submitAdmin = useCallback(async (event: React.FormEvent) => {
    event.preventDefault();
    if (!adminPasscode.trim()) {
      setAdminError("관리자 암호를 입력하세요.");
      return;
    }
    setAdminBusy(true);
    setAdminError(null);
    try {
      await apiFetch("/api/admin/auth", {
        method: "POST",
        body: JSON.stringify({ passcode: adminPasscode.trim() }),
      });
      window.location.href = "/admin";
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : "관리자 암호가 올바르지 않습니다.");
      setAdminBusy(false);
    }
  }, [adminPasscode]);

  const leaveQueue = useCallback(async () => {
    try {
      await apiFetch("/api/access-queue", { method: "DELETE" });
    } catch {
      /* ignore */
    }
    setTicket(null);
    setPhase("code");
    setError("대기열에서 나왔습니다. 다시 접속하려면 암호를 입력하세요.");
  }, []);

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
            접속 암호를 입력하면 관리자 수락 대기열에 등록됩니다. 수락되면 이 화면이 자동으로 열립니다.
          </p>
        </div>

        {phase === "loading" && (
          <div className="panel corner-frame p-5">
            <p className="font-mono text-[11px] tracking-[0.16em] text-slate-500">CHECKING SESSION...</p>
          </div>
        )}

        {phase === "code" && (
          <form onSubmit={submitCode} className="panel corner-frame p-5">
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
            <label className="label mt-3" htmlFor="access-label">
              닉네임 (선택 · 관리자 화면에 표시)
            </label>
            <input
              id="access-label"
              type="text"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              className="input font-mono text-sm"
              placeholder="예: KEYUM"
              maxLength={40}
            />
            {error && (
              <p className="mt-3 rounded-lg border border-neon/40 bg-neon/10 px-3 py-2 text-[11px] text-neonSoft">{error}</p>
            )}
            <button type="submit" disabled={busy} className="btn-primary mt-4 w-full py-2.5 text-xs">
              {busy ? "VERIFYING..." : "접속 코드 확인 → 대기열 등록"}
            </button>

            <div className="mt-4 border-t border-line/60 pt-3">
              <button
                type="button"
                onClick={() => {
                  setAdminError(null);
                  setPhase("admin");
                }}
                className="font-mono text-[10px] uppercase tracking-[0.16em] text-amber/80 hover:text-amber"
              >
                관리자 바로 로그인 (20130320) →
              </button>
            </div>

            <p className="mt-3 font-mono text-[9px] leading-relaxed tracking-[0.1em] text-slate-600">
              승인 상태는 12시간 동안 유지됩니다. 기본 암호는 배포 환경의 SITE_ACCESS_CODE로 변경할 수 있습니다.
            </p>
          </form>
        )}

        {phase === "admin" && (
          <form onSubmit={submitAdmin} className="panel corner-frame p-5">
            <p className="kicker text-amber/80">ADMIN BYPASS</p>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
              관리자 암호(<span className="font-mono text-amber/80">20130320</span>)로 로그인하면 대기열 없이 관리자
              콘솔로 들어갑니다. 이 브라우저는 관리자 세션이 있는 동안 접속 잠금도 통과합니다.
            </p>
            <label className="label mt-3" htmlFor="admin-code">
              ADMIN PASSCODE
            </label>
            <input
              id="admin-code"
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              value={adminPasscode}
              onChange={(event) => setAdminPasscode(event.target.value)}
              className="input text-center font-mono tracking-[0.3em]"
              placeholder="••••••••"
              maxLength={64}
              autoFocus
            />
            {adminError && (
              <p className="mt-3 rounded-lg border border-neon/40 bg-neon/10 px-3 py-2 text-[11px] text-neonSoft">{adminError}</p>
            )}
            <button type="submit" disabled={adminBusy} className="btn-primary mt-4 w-full py-2.5 text-xs">
              {adminBusy ? "확인 중..." : "관리자 콘솔 열기 →"}
            </button>
            <button
              type="button"
              onClick={() => setPhase("code")}
              className="mt-2 w-full font-mono text-[10px] uppercase tracking-[0.16em] text-slate-500 hover:text-slate-300"
            >
              ← 방문자 접속으로 돌아가기
            </button>
          </form>
        )}

        {phase === "queue" && ticket && (
          <div className="panel corner-frame p-5">
            <div className="flex items-center justify-between">
              <p className="kicker text-amber/80">ACCESS QUEUE · 접속 대기열</p>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] ${
                  approved || ticket.status === "APPROVED"
                    ? "border-mint/40 bg-mint/10 text-mint"
                    : "border-amber/40 bg-amber/10 text-amber"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${approved ? "bg-mint" : "animate-pulse bg-amber"}`} />
                {approved || ticket.status === "APPROVED" ? "관리자 수락 완료" : "대기 중"}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-line/60 bg-void/40 px-3 py-2.5">
                <p className="kicker">QUEUE TICKET</p>
                <p className="mt-1 font-mono text-[13px] text-slate-100">{ticket.id}</p>
              </div>
              <div className="rounded-xl border border-line/60 bg-void/40 px-3 py-2.5">
                <p className="kicker">POSITION</p>
                <p className="mt-1 font-mono text-[13px] text-slate-100">
                  {approved || ticket.status === "APPROVED" ? "입장" : `${ticket.position} / ${ticket.pendingCount}번째`}
                </p>
              </div>
              <div className="rounded-xl border border-line/60 bg-void/40 px-3 py-2.5">
                <p className="kicker">REQUESTED</p>
                <p className="mt-1 font-mono text-[11px] text-slate-300">{formatClock(ticket.createdAt)} KST</p>
              </div>
              <div className="rounded-xl border border-line/60 bg-void/40 px-3 py-2.5">
                <p className="kicker">DAILY IP QUOTA</p>
                <p className="mt-1 font-mono text-[11px] text-slate-300">{ticket.premium ? "30회 · 프리미엄" : "10회"}</p>
              </div>
            </div>

            <div className="mt-3 rounded-lg border border-line/60 bg-void/40 px-3 py-2.5">
              <p className="text-[11px] leading-relaxed text-slate-400">
                {approved || ticket.status === "APPROVED"
                  ? "관리자가 접속을 수락했습니다. 잠시 후 자동으로 입장합니다."
                  : `관리자가 이 티켓을 확인할 때까지 기다려 주세요. 이 화면은 ${POLL_MS / 1000}초마다 자동으로 상태를 확인합니다.`}
              </p>
              {ticket.ahead > 0 && (
                <p className="mt-1 font-mono text-[10px] text-slate-600">앞에 {ticket.ahead}명이 대기 중입니다.</p>
              )}
            </div>

            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={enter}
                disabled={!(approved || ticket.status === "APPROVED")}
                className="btn-primary flex-1 py-2.5 text-xs"
              >
                {approved || ticket.status === "APPROVED" ? "지금 입장 →" : "수락 대기 중..."}
              </button>
              <button type="button" onClick={() => void leaveQueue()} className="btn px-3 py-2.5 text-xs">
                대기열 나가기
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setAdminError(null);
                setPhase("admin");
              }}
              className="mt-3 font-mono text-[10px] uppercase tracking-[0.16em] text-amber/70 hover:text-amber"
            >
              관리자 바로 로그인 (20130320) →
            </button>
          </div>
        )}

        <p className="mt-4 text-center font-mono text-[9px] uppercase tracking-[0.2em] text-slate-600">
          AUTHORIZED OPERATORS ONLY · ALL AGES
        </p>
      </div>
    </main>
  );
}
