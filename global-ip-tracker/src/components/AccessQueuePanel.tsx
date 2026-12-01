"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, EmptyState, ErrorNote, Panel, Spinner } from "@/components/ui";
import { apiFetch, formatDateTime } from "@/lib/client";

/**
 * 접속 대기열 (Access Queue) — v3.1.0 admin panel.
 *
 * A visitor who typed the site passcode waits here until an admin decides:
 *   수락            → enter with the FREE allowance (10 IP lookups a day)
 *   프리미엄으로 수락 → enter with the premium allowance (30 a day)
 *   거절            → sent back to the passcode screen
 *
 * The visitor's waiting screen polls `/api/access-queue`; an approval there issues
 * the signed `gip_approved` cookie, so no refresh is needed on their side.
 */

type QueueStatus = "PENDING" | "APPROVED" | "REJECTED";

interface QueueTicket {
  id: string;
  label: string | null;
  ip: string | null;
  userAgent: string | null;
  status: QueueStatus;
  premium: boolean;
  note: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  position: number;
  ahead: number;
  pendingCount: number;
}

interface QueueResponse {
  entries: QueueTicket[];
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  storage: "database" | "memory";
  status: QueueStatus | "ALL";
}

const STATUS_TONE: Record<QueueStatus, "amber" | "mint" | "red"> = {
  PENDING: "amber",
  APPROVED: "mint",
  REJECTED: "red",
};

const STATUS_LABEL: Record<QueueStatus, string> = {
  PENDING: "대기 중",
  APPROVED: "관리자 수락 완료",
  REJECTED: "거절됨",
};

export default function AccessQueuePanel({ onDecided }: { onDecided?: (message: string) => void }) {
  const [data, setData] = useState<QueueResponse | null>(null);
  const [filter, setFilter] = useState<QueueStatus | "ALL">("PENDING");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (status: QueueStatus | "ALL" = filter, quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const next = await apiFetch<QueueResponse>(`/api/admin/access-queue?status=${status}&limit=100`, undefined, {
          timeoutMs: 8000,
        });
        setData(next);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "접속 대기열을 불러오지 못했습니다.");
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [filter],
  );

  useEffect(() => {
    void load(filter);
    const timer = setInterval(() => void load(filter, true), 5000);
    return () => clearInterval(timer);
  }, [filter, load]);

  const decide = useCallback(
    async (action: "approve" | "approve_premium" | "reject", ids: string[]) => {
      if (ids.length === 0) return;
      setBusy(action + ids.length);
      setError(null);
      try {
        const result = await apiFetch<{ message: string }>(
          "/api/admin/access-queue",
          {
            method: "POST",
            body: JSON.stringify(ids.length === 1 ? { id: ids[0], action } : { ids, action }),
          },
          { timeoutMs: 8000 },
        );
        onDecided?.(result.message);
        await load(filter, true);
      } catch (err) {
        setError(err instanceof Error ? err.message : "결정을 저장하지 못했습니다.");
      } finally {
        setBusy(null);
      }
    },
    [filter, load, onDecided],
  );

  const entries = data?.entries ?? [];
  const pendingIds = entries.filter((entry) => entry.status === "PENDING").map((entry) => entry.id);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "대기 중", value: data?.pendingCount ?? 0, tone: "text-amber" },
          { label: "수락", value: data?.approvedCount ?? 0, tone: "text-mint" },
          { label: "거절", value: data?.rejectedCount ?? 0, tone: "text-neonSoft" },
          { label: "저장소", value: data?.storage === "memory" ? "MEMORY" : "DATABASE", tone: "text-cyan" },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-line/70 bg-deck/70 px-3 py-3">
            <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-slate-500">{card.label}</p>
            <p className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${card.tone}`}>{card.value}</p>
          </div>
        ))}
      </div>

      <Panel
        title="접속 대기열 (ACCESS QUEUE)"
        code="QUEUE"
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            {(["PENDING", "APPROVED", "REJECTED", "ALL"] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`chip ${filter === key ? "border-amber/60 text-amber" : ""}`}
              >
                {key === "ALL" ? "전체" : STATUS_LABEL[key]}
              </button>
            ))}
            <button type="button" onClick={() => void load(filter)} className="btn-ghost btn-sm">
              새로고침
            </button>
          </div>
        }
      >
        {error && <ErrorNote>{error}</ErrorNote>}
        {loading && !data && <Spinner label="대기열 불러오는 중..." />}

        {pendingIds.length > 1 && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber/30 bg-amber/[0.05] px-3 py-2">
            <span className="text-[11px] text-slate-300">대기 {pendingIds.length}건</span>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void decide("approve", pendingIds)}
              className="btn-primary btn-sm"
            >
              전체 수락
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void decide("approve_premium", pendingIds)}
              className="btn btn-sm border-violet/50 text-violet"
            >
              전체 프리미엄 수락
            </button>
          </div>
        )}

        {entries.length === 0 && !loading ? (
          <EmptyState
            title="대기 중인 접속이 없습니다"
            hint="방문자가 접속 암호를 입력하면 이곳에 티켓이 나타납니다. 5초마다 자동으로 새로고침됩니다."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-[12px]">
              <thead>
                <tr className="border-b border-line/70 font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
                  <th className="py-2 pr-3">티켓</th>
                  <th className="py-2 pr-3">닉네임</th>
                  <th className="py-2 pr-3">IP</th>
                  <th className="py-2 pr-3">신청 시각</th>
                  <th className="py-2 pr-3">순번</th>
                  <th className="py-2 pr-3">상태</th>
                  <th className="py-2 pr-3 text-right">결정</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id} className="border-b border-line/40">
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-200">{entry.id}</td>
                    <td className="py-2 pr-3 text-slate-300">{entry.label ?? "—"}</td>
                    <td className="py-2 pr-3 font-mono text-[10px] text-slate-500">{entry.ip ?? "—"}</td>
                    <td className="py-2 pr-3 font-mono text-[10px] text-slate-500">{formatDateTime(entry.createdAt)}</td>
                    <td className="py-2 pr-3 font-mono text-[10px] text-slate-400">
                      {entry.status === "PENDING" ? `${entry.position}번째` : "—"}
                    </td>
                    <td className="py-2 pr-3">
                      <span className="inline-flex items-center gap-1">
                        <Badge tone={STATUS_TONE[entry.status]}>{STATUS_LABEL[entry.status]}</Badge>
                        {entry.premium && <Badge tone="violet">프리미엄</Badge>}
                      </span>
                    </td>
                    <td className="py-2 pr-3">
                      {entry.status === "PENDING" ? (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void decide("approve", [entry.id])}
                            className="btn-primary btn-sm"
                          >
                            수락
                          </button>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void decide("approve_premium", [entry.id])}
                            className="btn btn-sm border-violet/50 text-violet"
                          >
                            프리미엄으로 수락
                          </button>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void decide("reject", [entry.id])}
                            className="btn btn-sm border-neon/40 text-neonSoft"
                          >
                            거절
                          </button>
                        </div>
                      ) : (
                        <p className="text-right font-mono text-[9px] text-slate-600">
                          {entry.decidedBy ?? "—"}
                          {entry.decidedAt ? ` · ${formatDateTime(entry.decidedAt)}` : ""}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="mt-3 text-[10px] leading-relaxed text-slate-600">
          수락하면 방문자의 대기 화면이 자동으로 열리고 일일 IP 추적 10회가 적용됩니다. 프리미엄으로 수락하면 30회가
          적용됩니다. 두 결정 모두 감사 로그에 기록됩니다.
        </p>
      </Panel>
    </div>
  );
}
