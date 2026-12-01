"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import TopBar from "@/components/TopBar";
import { Badge, ErrorNote, Panel } from "@/components/ui";
import { apiFetch, formatDateTime, formatNumber } from "@/lib/client";
import { CREDIT_PACKS, MAP_ZOOM, PLANS, PLAN_ORDER, formatLimit, planOf } from "@/lib/plans";
import type { BillingStatusResponse, PlanId } from "@/types";

const COMPARE_ROWS: { label: string; value: (plan: PlanId) => string }[] = [
  { label: "가입 보너스", value: (plan) => `${formatNumber(PLANS[plan].bonusCredits)} cr` },
  { label: "일일 IP 추적", value: (plan) => formatLimit(PLANS[plan].dailyLimit) },
  { label: "배치 분석", value: (plan) => `${PLANS[plan].batchLimit}개` },
  { label: "지오펜스", value: (plan) => formatLimit(PLANS[plan].geofenceLimit, "개") },
  { label: "웨이포인트", value: (plan) => formatLimit(PLANS[plan].waypointLimit, "개") },
  { label: "내보내기", value: (plan) => PLANS[plan].exports.map((item) => item.toUpperCase()).join(" · ") },
  { label: "ULTRA 10m 우선 엔진", value: (plan) => (PLANS[plan].ultraPriority ? "PRIORITY" : "SUPPORTED") },
];

export default function PricingClient() {
  const { status: sessionStatus } = useSession();
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<BillingStatusResponse>("/api/billing/status", undefined, { timeoutMs: 8000 });
      setBilling(data);
    } catch {
      setBilling(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const upgrade = useCallback(
    async (plan: PlanId) => {
      setBusy(plan);
      setError(null);
      setMessage(null);
      try {
        const data = await apiFetch<{ message: string }>(
          "/api/billing/upgrade",
          { method: "POST", body: JSON.stringify({ plan }) },
          { timeoutMs: 8000 },
        );
        setMessage(data.message);
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "플랜을 변경하지 못했습니다.");
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  const current = billing?.plan ?? null;

  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker text-violet/70">PREMIUM ACCESS · SIMULATED BILLING</p>
            <h1 className="mt-1.5 font-mono text-xl tracking-[0.12em] text-slate-100 sm:text-2xl">PLANS &amp; CREDITS</h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-500">
              FREE · PRO · PREMIUM+ 세 등급으로 조회 한도, 배치 분석 수, 지오펜스, 리포트 형식이 달라집니다.
              결제는 데모 시뮬레이션이며 실제 금액이 청구되지 않습니다.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {billing && <Badge tone={planOf(billing.plan).tone}>현재 {planOf(billing.plan).name}</Badge>}
            <Link href="/dashboard" className="btn btn-sm">
              대시보드 →
            </Link>
          </div>
        </div>

        {error && (
          <div className="mb-4">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
        {message && <p className="mb-4 rounded-lg border border-mint/30 bg-mint/[0.06] px-3 py-2 text-[11px] text-mint">{message}</p>}
        {!billing && sessionStatus !== "loading" && (
          <p className="mb-4 rounded-lg border border-line/60 bg-void/40 px-3 py-2 text-[11px] text-slate-500">
            로그인하면 현재 플랜과 크레딧 잔액이 표시되고, 즉시 업그레이드할 수 있습니다.{" "}
            <Link href="/login?next=/pricing" className="text-slate-300 underline">
              로그인
            </Link>
          </p>
        )}

        <div className="grid gap-4 lg:grid-cols-3">
          {PLAN_ORDER.map((id) => {
            const plan = PLANS[id];
            const isCurrent = current === id;
            return (
              <section
                key={id}
                className={`panel relative flex flex-col overflow-hidden p-5 ${
                  id === "PREMIUM_PLUS" ? "border-violet/40" : id === "PRO" ? "border-cyan/30" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="kicker">{plan.tagline}</p>
                    <h2 className="mt-1 font-mono text-2xl tracking-[0.12em] text-slate-100">{plan.name}</h2>
                  </div>
                  {isCurrent ? (
                    <Badge tone="mint">CURRENT</Badge>
                  ) : id === "PREMIUM_PLUS" ? (
                    <Badge tone="violet">BEST</Badge>
                  ) : null}
                </div>

                <p className="mt-4 font-mono text-3xl text-slate-50">
                  {plan.priceKrw === 0 ? "₩0" : `₩${formatNumber(plan.priceKrw)}`}
                  <span className="ml-1 font-mono text-[11px] text-slate-500">{plan.priceKrw === 0 ? "forever" : "/ 월"}</span>
                </p>
                <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500">
                  {plan.bonusCredits > 0 ? `+${formatNumber(plan.bonusCredits)} CREDITS` : `START ${formatNumber(plan.startingCredits)} CREDITS`}
                </p>

                <ul className="mt-4 flex-1 space-y-2">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex gap-2 text-[11px] leading-relaxed text-slate-300">
                      <span className={`mt-[3px] font-mono text-[9px] ${id === "PREMIUM_PLUS" ? "text-violet" : id === "PRO" ? "text-cyan" : "text-slate-500"}`}>◆</span>
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  disabled={isCurrent || busy === id}
                  onClick={() => void upgrade(id)}
                  className={`mt-5 w-full rounded-lg border py-2.5 font-mono text-[11px] uppercase tracking-[0.16em] transition ${
                    isCurrent
                      ? "cursor-default border-line/60 bg-white/5 text-slate-500"
                      : id === "PREMIUM_PLUS"
                        ? "border-violet/50 bg-violet/15 text-violet hover:bg-violet/25"
                        : id === "PRO"
                          ? "border-cyan/50 bg-cyan/10 text-cyan hover:bg-cyan/20"
                          : "border-line text-slate-300 hover:bg-white/5"
                  }`}
                >
                  {isCurrent ? "사용 중" : busy === id ? "CHANGING..." : plan.priceKrw === 0 ? "FREE로 변경" : "업그레이드 (데모)"}
                </button>
              </section>
            );
          })}
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <Panel title="PLAN COMPARISON" code="DIFF">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-[11px]">
                <thead>
                  <tr className="border-b border-line/60 font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
                    <th className="py-2 pr-3">FEATURE</th>
                    {PLAN_ORDER.map((id) => (
                      <th key={id} className="py-2 pr-3 text-right">
                        {PLANS[id].name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_ROWS.map((row) => (
                    <tr key={row.label} className="border-b border-line/30 last:border-0">
                      <td className="py-2 pr-3 text-slate-400">{row.label}</td>
                      {PLAN_ORDER.map((id) => (
                        <td key={id} className={`py-2 pr-3 text-right font-mono ${current === id ? "text-slate-100" : "text-slate-400"}`}>
                          {row.value(id)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 font-mono text-[9px] leading-relaxed text-slate-600">
              IP 1건 조회 = 1 크레딧. 플랜 보너스는 플랜별 1회 지급됩니다. 크레딧은 관리자 콘솔에서도 지급/차감할 수 있습니다.
            </p>
          </Panel>

          <div className="space-y-4">
            {billing && (
              <Panel title="YOUR BALANCE" code="BAL" action={<Badge tone={planOf(billing.plan).tone}>{planOf(billing.plan).name}</Badge>}>
                <div className="flex items-end justify-between">
                  <div>
                    <p className="kicker">CREDITS</p>
                    <p className="font-mono text-2xl text-slate-50">{formatNumber(billing.credits)}</p>
                  </div>
                  <div className="text-right">
                    <p className="kicker">TODAY</p>
                    <p className="font-mono text-[12px] text-slate-300">
                      {billing.dailyLimit === 0 ? "무제한" : `${billing.usedToday}/${billing.dailyLimit}`}
                    </p>
                  </div>
                </div>
                <p className="mt-2 font-mono text-[9px] text-slate-600">리셋 {formatDateTime(billing.resetsAt)}</p>
              </Panel>
            )}

            <Panel title="CREDIT PACKS" code="TOP-UP">
              <ul className="space-y-1.5">
                {CREDIT_PACKS.map((pack) => (
                  <li key={pack.id} className="flex items-center justify-between rounded-lg border border-line/50 bg-void/40 px-2.5 py-2">
                    <div>
                      <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">{pack.label}</p>
                      <p className="font-mono text-[12px] text-slate-100">
                        +{formatNumber(pack.credits)}
                        {pack.bonus > 0 ? <span className="ml-1 text-[10px] text-mint">+{formatNumber(pack.bonus)}</span> : null}
                      </p>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400">₩{formatNumber(pack.priceKrw)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[10px] leading-relaxed text-slate-600">충전은 대시보드 PLAN · 크레딧 탭에서 바로 실행할 수 있습니다.</p>
            </Panel>

            <Panel title="HIGH-ZOOM 19+" code="ZOOM">
              <p className="text-[11px] leading-relaxed text-slate-400">
                지도는 최대 <strong className="text-slate-200">Z{MAP_ZOOM.maxZoom}</strong>까지 확대됩니다. 기본 래스터 타일은 Z{MAP_ZOOM.nativeMaxZoom}까지
                제공되며, 그 이상(19+)은 MapLibre 오버줌으로 확대됩니다. Z19 · Z20 · Z21 프리셋과 ULTRA 락 자동 추적을 지원합니다.
              </p>
              <p className="mt-2 font-mono text-[9px] uppercase tracking-[0.14em] text-slate-600">
                NATIVE Z{MAP_ZOOM.nativeMaxZoom} · OVERZOOM TO Z{MAP_ZOOM.maxZoom}
              </p>
            </Panel>
          </div>
        </div>
      </main>
    </>
  );
}
