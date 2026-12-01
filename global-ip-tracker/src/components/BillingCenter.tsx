"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, ErrorNote, Panel, Spinner } from "@/components/ui";
import { apiFetch, formatDateTime, formatNumber } from "@/lib/client";
import { CREDIT_PACKS, PLANS, PLAN_ORDER, formatLimit, planOf } from "@/lib/plans";
import type { BillingStatusResponse, BillingTransactionRow, PlanId } from "@/types";

const REASON_LABEL: Record<BillingTransactionRow["reason"], string> = {
  SIGNUP_BONUS: "가입 보너스",
  PLAN_BONUS: "플랜 보너스",
  PURCHASE: "충전",
  USAGE: "IP 조회",
  ADMIN_GRANT: "관리자 지급",
  ADMIN_DEDUCT: "관리자 차감",
  REFUND: "환급",
};

function toneOf(plan: PlanId): "slate" | "cyan" | "violet" {
  return planOf(plan).tone;
}

/**
 * Plan / credit centre (dashboard).
 *
 * Reads its state from `/api/billing/status` — the same numbers the server enforces.
 * Upgrades and top-ups are simulated (no payment provider is contacted); the UI says
 * so explicitly on every button that spends money.
 */
export default function BillingCenter({ onPlanChange }: { onPlanChange?: (plan: PlanId) => void }) {
  const [status, setStatus] = useState<BillingStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [promoCode, setPromoCode] = useState("");
  const [promoMessage, setPromoMessage] = useState<string | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<BillingStatusResponse>("/api/billing/status", undefined, { timeoutMs: 8000 });
      setStatus(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "요금제 정보를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const upgrade = useCallback(
    async (plan: PlanId) => {
      setBusy(`plan:${plan}`);
      setMessage(null);
      try {
        const data = await apiFetch<{ message: string; snapshot: BillingStatusResponse }>(
          "/api/billing/upgrade",
          { method: "POST", body: JSON.stringify({ plan }) },
          { timeoutMs: 8000 },
        );
        setStatus((prev) => (prev ? { ...prev, ...data.snapshot } : prev));
        setMessage(data.message);
        onPlanChange?.(plan);
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "플랜을 변경하지 못했습니다.");
      } finally {
        setBusy(null);
      }
    },
    [load, onPlanChange],
  );

  const buyPack = useCallback(
    async (packId: string) => {
      setBusy(`pack:${packId}`);
      setMessage(null);
      try {
        const data = await apiFetch<{ message: string }>(
          "/api/billing/credits",
          { method: "POST", body: JSON.stringify({ packId }) },
          { timeoutMs: 8000 },
        );
        setMessage(data.message);
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "크레딧을 충전하지 못했습니다.");
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  const redeem = useCallback(async () => {
    if (!promoCode.trim()) {
      setPromoError("코드를 입력하세요.");
      return;
    }
    setBusy("promo");
    setPromoError(null);
    setPromoMessage(null);
    try {
      const data = await apiFetch<{ message: string }>(
        "/api/billing/redeem",
        { method: "POST", body: JSON.stringify({ code: promoCode.trim() }) },
        { timeoutMs: 9000 },
      );
      setPromoMessage(data.message);
      setPromoCode("");
      await load();
    } catch (err) {
      setPromoError(err instanceof Error ? err.message : "코드를 적용하지 못했습니다.");
    } finally {
      setBusy(null);
    }
  }, [load, promoCode]);

  const usagePct = useMemo(() => {
    if (!status) return 0;
    if (status.dailyLimit === 0) return 8;
    return Math.min(100, Math.round((status.usedToday / status.dailyLimit) * 100));
  }, [status]);

  if (loading && !status) {
    return (
      <Panel title="PLAN · CREDITS" code="BILL">
        <Spinner label="LOADING BILLING..." />
      </Panel>
    );
  }

  if (!status) {
    return (
      <Panel title="PLAN · CREDITS" code="BILL">
        {error ? <ErrorNote>{error}</ErrorNote> : null}
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
          로그인하면 플랜·크레딧·사용 내역을 확인할 수 있습니다.
        </p>
        <Link href="/login?next=/dashboard" className="btn btn-sm mt-3">
          로그인
        </Link>
      </Panel>
    );
  }

  const plan = planOf(status.plan);

  return (
    <Panel
      title="PLAN · CREDITS"
      code="BILL"
      action={<Badge tone={toneOf(status.plan)}>{plan.name}</Badge>}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line/60 bg-void/40 p-3">
          <p className="kicker">CREDITS</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-50">
            {formatNumber(status.credits)}
          </p>
          <p className="mt-1 font-mono text-[10px] text-slate-500">
            IP 조회 1건 = 1 크레딧
            {status.premiumExpiresAt ? ` · 만료 ${formatDateTime(status.premiumExpiresAt)}` : ""}
            {status.planExpired ? " · 만료되어 FREE 적용 중" : ""}
          </p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-void/80">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan/70 to-violet/80"
              style={{ width: `${Math.min(100, (status.credits % 500) / 5)}%` }}
            />
          </div>
        </div>
        <div className="rounded-xl border border-line/60 bg-void/40 p-3">
          <p className="kicker">TODAY</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-50">
            {status.dailyLimit === 0 ? "∞" : `${status.usedToday}/${status.dailyLimit}`}
          </p>
          <p className="mt-1 font-mono text-[10px] text-slate-500">
            {status.dailyLimit === 0 ? "무제한 조회" : `잔여 ${status.remainingToday ?? 0}회`} · 리셋 {formatDateTime(status.resetsAt)}
          </p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-void/80">
            <div
              className={`h-full rounded-full ${usagePct > 85 ? "bg-neon/80" : usagePct > 60 ? "bg-amber/80" : "bg-mint/80"}`}
              style={{ width: `${status.dailyLimit === 0 ? 100 : usagePct}%` }}
            />
          </div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {[
          ["BATCH", formatLimit(status.batchLimit, "개")],
          ["GEOFENCE", formatLimit(status.geofenceLimit, "개")],
          ["WAYPOINT", formatLimit(status.waypointLimit, "개")],
          ["ULTRA 10m", status.plan === "PREMIUM_PLUS" ? "PRIORITY" : "SUPPORTED"],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-line/50 bg-void/30 px-2 py-1.5">
            <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-slate-500">{label}</p>
            <p className="font-mono text-[11px] text-slate-200">{value}</p>
          </div>
        ))}
      </div>

      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      {message && <p className="mt-3 text-[11px] leading-relaxed text-mint">{message}</p>}

      <div className="mt-4 border-t border-line/50 pt-3">
        <div className="flex items-center justify-between">
          <p className="kicker">UPGRADE</p>
          <Link href="/pricing" className="font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500 hover:text-slate-200">
            전체 요금제 →
          </Link>
        </div>
        <div className="mt-2 space-y-1.5">
          {PLAN_ORDER.filter((id) => id !== status.plan).map((id) => {
            const definition = PLANS[id];
            return (
              <button
                key={id}
                type="button"
                disabled={busy === `plan:${id}`}
                onClick={() => void upgrade(id)}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-line/60 bg-void/40 px-3 py-2 text-left transition hover:border-violet/40 hover:bg-violet/[0.06]"
              >
                <span>
                  <span className="font-mono text-[11px] tracking-[0.12em] text-slate-200">{definition.name}</span>
                  <span className="ml-2 font-mono text-[9px] text-slate-500">
                    +{formatNumber(definition.bonusCredits)} 크레딧 · 배치 {definition.batchLimit}개
                  </span>
                </span>
                <span className="font-mono text-[10px] text-violet">
                  {busy === `plan:${id}` ? "···" : definition.priceKrw === 0 ? "DOWNGRADE" : `₩${formatNumber(definition.priceKrw)}/월 →`}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 font-mono text-[9px] leading-relaxed text-slate-600">
          플랜 변경은 시뮬레이션입니다. 실제 결제는 발생하지 않으며, 플랜 보너스는 플랜별 1회만 지급됩니다.
        </p>
      </div>

      <div className="mt-4 border-t border-line/50 pt-3">
        <p className="kicker">CREDIT TOP-UP</p>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-3">
          {CREDIT_PACKS.map((pack) => (
            <button
              key={pack.id}
              type="button"
              disabled={busy === `pack:${pack.id}`}
              onClick={() => void buyPack(pack.id)}
              className="rounded-lg border border-line/60 bg-void/40 px-2.5 py-2 text-left transition hover:border-mint/40 hover:bg-mint/[0.05]"
            >
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500">{pack.label}</p>
              <p className="mt-0.5 font-mono text-[12px] text-slate-100">+{formatNumber(pack.credits)}</p>
              {pack.bonus > 0 && <p className="font-mono text-[9px] text-mint">보너스 +{formatNumber(pack.bonus)}</p>}
              <p className="mt-1 font-mono text-[9px] text-slate-500">₩{formatNumber(pack.priceKrw)}</p>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 border-t border-line/50 pt-3">
        <p className="kicker">GIFT · PROMO CODE</p>
        <div className="mt-2 flex gap-1.5">
          <input
            value={promoCode}
            onChange={(event) => setPromoCode(event.target.value.toUpperCase())}
            placeholder="ADMIN2013"
            className="input font-mono tracking-[0.2em]"
            maxLength={40}
          />
          <button type="button" onClick={() => void redeem()} disabled={busy === "promo"} className="btn btn-sm">
            {busy === "promo" ? "···" : "등록"}
          </button>
        </div>
        {promoError && <p className="mt-1.5 text-[11px] text-neonSoft">{promoError}</p>}
        {promoMessage && <p className="mt-1.5 text-[11px] text-mint">{promoMessage}</p>}
        <p className="mt-1.5 text-[10px] leading-relaxed text-slate-600">
          관리자·이벤트 코드를 등록하면 플랜과 크레딧이 즉시 반영됩니다. 코드 1개당 계정 1회만 사용할 수 있습니다.
        </p>
      </div>

      <div className="mt-4 border-t border-line/50 pt-3">
        <div className="flex items-center justify-between">
          <p className="kicker">USAGE HISTORY</p>
          <button type="button" onClick={() => void load()} className="font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500 hover:text-slate-200">
            ↻ REFRESH
          </button>
        </div>
        {status.transactions.length === 0 ? (
          <p className="mt-2 text-[11px] text-slate-500">아직 사용 내역이 없습니다.</p>
        ) : (
          <ul className="mt-2 max-h-56 space-y-1 overflow-auto pr-1">
            {status.transactions.map((tx) => (
              <li key={tx.id} className="flex items-center justify-between gap-2 border-b border-line/30 py-1.5 last:border-0">
                <div className="min-w-0">
                  <p className="truncate text-[11px] text-slate-300">
                    {REASON_LABEL[tx.reason]}
                    {tx.note ? <span className="ml-1 text-slate-500">· {tx.note}</span> : null}
                  </p>
                  <p className="font-mono text-[9px] text-slate-600">{formatDateTime(tx.createdAt)}</p>
                </div>
                <span className={`shrink-0 font-mono text-[11px] tabular-nums ${tx.amount >= 0 ? "text-mint" : "text-neonSoft"}`}>
                  {tx.amount >= 0 ? "+" : ""}
                  {formatNumber(tx.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
