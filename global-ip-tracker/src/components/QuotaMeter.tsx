"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";

/**
 * Daily IP quota readout — v3.1.0.
 *
 * Shows `오늘 IP 추적: N / 10회` for FREE / approved visitors and
 * `오늘 IP 추적: N / 30회 · 프리미엄` for a premium account or a ticket an admin
 * approved with premium. The numbers come from `/api/ip/quota` (server truth) or
 * from the `quota` field the analyse endpoint returns after a lookup.
 */
export interface QuotaValue {
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
  premium: boolean;
  label: string;
  plan?: string;
}

export function useDailyQuota(refreshKey = 0) {
  const [quota, setQuota] = useState<QuotaValue | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<QuotaValue>("/api/ip/quota", undefined, { timeoutMs: 6000 })
      .then((data) => {
        if (!cancelled) {
          setQuota(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "한도를 불러오지 못했습니다.");
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  return { quota, error };
}

export default function QuotaMeter({
  value,
  variant = "pill",
}: {
  value?: QuotaValue | null;
  variant?: "pill" | "hud";
}) {
  const { quota } = useDailyQuota();
  const current = value ?? quota;

  if (!current) {
    return (
      <span className="font-mono text-[10px] tracking-[0.14em] text-slate-600">
        {variant === "pill" ? "IP QUOTA ···" : "IP QUOTA —"}
      </span>
    );
  }

  const limit = current.dailyLimit > 0 ? current.dailyLimit : 10;
  const pct = Math.min(100, Math.round((current.usedToday / limit) * 100));
  const exhausted = current.remainingToday <= 0;

  if (variant === "hud") {
    return (
      <div className="pointer-events-auto rounded-xl border border-line/80 bg-void/85 p-2.5 backdrop-blur">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-500">IP QUOTA · 오늘 추적</span>
          <span
            className={`font-mono text-[9px] uppercase tracking-[0.14em] ${
              exhausted ? "text-neonSoft" : current.premium ? "text-violet" : "text-cyan"
            }`}
          >
            {current.premium ? "프리미엄" : "FREE"}
          </span>
        </div>
        <p className="mt-1.5 font-mono text-[13px] tabular-nums text-slate-100">
          오늘 IP 추적: {current.usedToday} / {limit}회
          {current.premium ? " · 프리미엄" : ""}
        </p>
        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/5">
          <div
            className={`h-full rounded-full ${exhausted ? "bg-neon/70" : current.premium ? "bg-violet/70" : "bg-cyan/70"}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="mt-1 font-mono text-[9px] text-slate-600">
          {exhausted ? "한도 소진 — 프리미엄(30회) 또는 관리자 승인 필요" : `잔여 ${current.remainingToday}회`}
        </p>
      </div>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] tabular-nums tracking-[0.06em] ${
        exhausted
          ? "border-neon/40 bg-neon/10 text-neonSoft"
          : current.premium
            ? "border-violet/40 bg-violet/10 text-violet"
            : "border-cyan/40 bg-cyan/10 text-cyan"
      }`}
      title={
        exhausted
          ? "오늘 IP 추적 한도를 모두 사용했어요. 프리미엄(30회) 또는 관리자 승인이 필요해요."
          : `잔여 ${current.remainingToday}회 · UTC 자정에 초기화`
      }
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {current.label}
    </span>
  );
}
