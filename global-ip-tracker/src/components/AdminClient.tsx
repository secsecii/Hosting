"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import TopBar from "@/components/TopBar";
import AccessQueuePanel from "@/components/AccessQueuePanel";
import { Badge, EmptyState, ErrorNote, Panel, Spinner } from "@/components/ui";
import { apiFetch, formatDateTime, formatNumber } from "@/lib/client";
import { PLANS, PLAN_ORDER, formatLimit, planOf } from "@/lib/plans";
import type {
  AdminCreditOverview,
  AdminStats,
  AdminSystemSettings,
  AdminUserDetail,
  ApiLogRow,
  AuditLogRow,
  BillingTransactionRow,
  ErrorLogRow,
  PlanId,
} from "@/types";

type Tab = "overview" | "queue" | "users" | "premium" | "audit" | "groups" | "logs" | "status" | "system";
type DetailTab = "profile" | "credits" | "lookups" | "geo" | "audit";

interface AdminUserRow {
  id: string;
  email: string;
  nickname: string;
  role: "USER" | "ADMIN";
  plan: PlanId;
  credits: number;
  dailyLimit: number;
  usedToday: number;
  isSuspended: boolean;
  blocked: boolean;
  isVip: boolean;
  isVerified: boolean;
  premiumExpiresAt: string | null;
  emailVerified: string | null;
  lastLoginAt: string | null;
  lastIp: string | null;
  createdAt: string;
  _count: { memberships: number; messages: number; creditTx: number };
}

interface AdminGroupRow {
  id: string;
  name: string;
  description: string | null;
  inviteCode: string;
  owner: { id: string; nickname: string; email: string };
  memberCount: number;
  messageCount: number;
  memberPreview: string[];
  createdAt: string;
}

interface StatusResponse {
  service: { name: string; version: string; env: string; uptimeSec: number };
  database: { ok: boolean; latencyMs: number; error?: string };
  realtime: { connectedSockets: number; engine: string; transport: string };
  system: { node: string; platform: string; cpuCount: number; memoryUsedMb: number; heapUsedMb: number };
  checks: { name: string; status: string; latencyMs?: number; detail?: string }[];
  generatedAt: string;
}

interface PromoRow {
  id: string;
  code: string;
  plan: PlanId | null;
  credits: number;
  durationDays: number;
  maxUses: number;
  uses: number;
  active: boolean;
  expiresAt: string | null;
  note: string | null;
  createdAt: string;
}

const TABS: { key: Tab; label: string; code: string }[] = [
  { key: "overview", label: "개요", code: "01" },
  { key: "queue", label: "접속 대기열", code: "02" },
  { key: "users", label: "회원", code: "03" },
  { key: "premium", label: "프리미엄·크레딧", code: "04" },
  { key: "audit", label: "감사 로그", code: "05" },
  { key: "groups", label: "그룹", code: "06" },
  { key: "logs", label: "로그", code: "07" },
  { key: "status", label: "상태", code: "08" },
  { key: "system", label: "시스템", code: "09" },
];

const DETAIL_TABS: { key: DetailTab; label: string }[] = [
  { key: "profile", label: "프로필 · 권한" },
  { key: "credits", label: "크레딧 원장" },
  { key: "lookups", label: "조회 기록" },
  { key: "geo", label: "지오펜스 · 그룹" },
  { key: "audit", label: "감사 로그" },
];

const REASON_LABEL: Record<BillingTransactionRow["reason"], string> = {
  SIGNUP_BONUS: "가입 보너스",
  PLAN_BONUS: "플랜 보너스",
  PURCHASE: "충전",
  USAGE: "IP 조회",
  ADMIN_GRANT: "관리자 지급",
  ADMIN_DEDUCT: "관리자 차감",
  REFUND: "환급",
};

const DURATIONS: { label: string; days: number }[] = [
  { label: "7일", days: 7 },
  { label: "30일", days: 30 },
  { label: "90일", days: 90 },
  { label: "365일", days: 365 },
  { label: "평생", days: 0 },
];

function planTone(plan: PlanId): "slate" | "cyan" | "violet" {
  return planOf(plan).tone;
}

function premiumLabel(plan: PlanId, expiresAt: string | null): string {
  if (plan === "FREE") return "—";
  if (!expiresAt) return "평생";
  return formatDateTime(expiresAt);
}

export default function AdminClient() {
  const [tab, setTab] = useState<Tab>("overview");
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [userTotal, setUserTotal] = useState(0);
  const [userQuery, setUserQuery] = useState("");
  const [planFilter, setPlanFilter] = useState<"ALL" | PlanId>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "active" | "suspended" | "blocked" | "unverified" | "vip" | "premium">("ALL");
  const [groups, setGroups] = useState<AdminGroupRow[]>([]);
  const [groupTotal, setGroupTotal] = useState(0);
  const [apiLogs, setApiLogs] = useState<ApiLogRow[]>([]);
  const [errorLogs, setErrorLogs] = useState<ErrorLogRow[]>([]);
  const [logType, setLogType] = useState<"api" | "error">("api");
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [premium, setPremium] = useState<AdminCreditOverview | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [auditQuery, setAuditQuery] = useState("");
  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("profile");
  const [detailLoading, setDetailLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [system, setSystem] = useState<AdminSystemSettings | null>(null);

  const [bulk, setBulk] = useState<{ amount: number; plan: "ALL" | PlanId; role: "ALL" | "USER" | "ADMIN"; note: string }>({
    amount: 100,
    plan: "ALL",
    role: "ALL",
    note: "",
  });

  const [bulkPremium, setBulkPremium] = useState<{
    plan: PlanId;
    durationDays: number;
    filterPlan: "ALL" | PlanId;
    role: "ALL" | "USER" | "ADMIN";
    status: "ALL" | "active" | "suspended" | "unverified";
    note: string;
  }>({ plan: "PRO", durationDays: 30, filterPlan: "ALL", role: "ALL", status: "ALL", note: "" });

  const [grant, setGrant] = useState<{ plan: PlanId; days: number; note: string }>({ plan: "PREMIUM_PLUS", days: 30, note: "" });
  const [adminNote, setAdminNote] = useState("");
  const [promo, setPromo] = useState<{ code: string; plan: "FREE" | PlanId; credits: number; days: number; maxUses: number }>({
    code: "",
    plan: "PRO",
    credits: 500,
    days: 30,
    maxUses: 0,
  });
  const [promos, setPromos] = useState<PromoRow[]>([]);

  const [announcement, setAnnouncement] = useState({ enabled: false, message: "", tone: "info" as "info" | "warning" | "critical" });
  const [rateLimit, setRateLimit] = useState({ windowSec: 60, analyzePerWindow: 20, batchPerWindow: 5, geocodePerWindow: 30 });
  const [maintenance, setMaintenance] = useState({ enabled: false, message: "" });

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<AdminStats>("/api/admin/stats");
      setStats(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "통계를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadUsers = useCallback(
    async (query = userQuery, plan: "ALL" | PlanId = planFilter, statusKey = statusFilter) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (query) params.set("q", query);
        if (plan !== "ALL") params.set("plan", plan);
        if (statusKey !== "ALL") params.set("status", statusKey);
        const data = await apiFetch<{ users: AdminUserRow[]; total: number }>(`/api/admin/users?${params.toString()}`);
        setUsers(data.users);
        setUserTotal(data.total);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "회원 목록을 불러오지 못했습니다.");
      } finally {
        setLoading(false);
      }
    },
    [planFilter, statusFilter, userQuery],
  );

  const loadPremium = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<AdminCreditOverview>("/api/admin/credits?limit=40");
      setPremium(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "프리미엄 통계를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAudit = useCallback(async (query = "") => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: "80" });
      if (query) params.set("q", query);
      const data = await apiFetch<{ logs: AuditLogRow[] }>(`/api/admin/audit-logs?${params.toString()}`);
      setAuditLogs(data.logs);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "감사 로그를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadGroups = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ groups: AdminGroupRow[]; total: number }>("/api/admin/groups");
      setGroups(data.groups);
      setGroupTotal(data.total);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "그룹 목록을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLogs = useCallback(async (type: "api" | "error") => {
    setLoading(true);
    try {
      const data = await apiFetch<{ logs: ApiLogRow[] | ErrorLogRow[] }>(`/api/admin/logs?type=${type}&limit=80`);
      if (type === "api") setApiLogs(data.logs as ApiLogRow[]);
      else setErrorLogs(data.logs as ErrorLogRow[]);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "로그를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<StatusResponse>("/api/admin/status");
      setStatus(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "상태를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSystem = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<AdminSystemSettings>("/api/admin/system");
      setSystem(data);
      setAnnouncement({ enabled: data.announcement.enabled, message: data.announcement.message, tone: data.announcement.tone });
      setRateLimit(data.rateLimit);
      setMaintenance(data.maintenance);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "시스템 설정을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  const openUser = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetailTab("profile");
    setNotice(null);
    try {
      const data = await apiFetch<{ user: AdminUserDetail }>(`/api/admin/users/${id}`);
      setDetail(data.user);
      setAdminNote(data.user.adminNote ?? "");
      setGrant({
        plan: data.user.plan === "FREE" ? "PRO" : data.user.plan,
        days: 30,
        note: "",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "회원 정보를 불러오지 못했습니다.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const loadPromos = useCallback(async () => {
    try {
      const data = await apiFetch<{ promos: PromoRow[] }>("/api/admin/promos");
      setPromos(data.promos);
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    if (tab === "overview") void loadOverview();
    if (tab === "users") void loadUsers();
    if (tab === "premium") void loadPremium();
    if (tab === "audit") void loadAudit();
    if (tab === "groups") void loadGroups();
    if (tab === "logs") void loadLogs(logType);
    if (tab === "status") void loadStatus();
    if (tab === "system") {
      void loadSystem();
      void loadPromos();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, logType]);

  const patchUser = useCallback(
    async (id: string, body: Record<string, unknown>, key: string) => {
      setBusy(key);
      setError(null);
      setNotice(null);
      try {
        const data = await apiFetch<{ message: string; user: AdminUserDetail }>(`/api/admin/users/${id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        setNotice(data.message);
        if (detail && detail.id === id) await openUser(id);
        await loadUsers(userQuery, planFilter, statusFilter);
        if (tab === "premium") await loadPremium();
      } catch (err) {
        setError(err instanceof Error ? err.message : "변경에 실패했습니다.");
      } finally {
        setBusy(null);
      }
    },
    [detail, loadPremium, loadUsers, openUser, planFilter, statusFilter, tab, userQuery],
  );

  const deleteUser = useCallback(
    async (id: string, nickname: string) => {
      if (!window.confirm(`${nickname} 계정을 삭제할까요? 그룹·위치·크레딧 내역이 함께 삭제됩니다.`)) return;
      setBusy(`del:${id}`);
      try {
        await apiFetch(`/api/admin/users/${id}`, { method: "DELETE" });
        setDetail(null);
        await loadUsers(userQuery, planFilter, statusFilter);
      } catch (err) {
        setError(err instanceof Error ? err.message : "삭제에 실패했습니다.");
      } finally {
        setBusy(null);
      }
    },
    [loadUsers, planFilter, statusFilter, userQuery],
  );

  const deleteGroup = useCallback(
    async (id: string, name: string) => {
      if (!window.confirm(`'${name}' 그룹을 강제 삭제할까요?`)) return;
      setBusy(`gdel:${id}`);
      try {
        await apiFetch(`/api/admin/groups/${id}`, { method: "DELETE" });
        await loadGroups();
      } catch (err) {
        setError(err instanceof Error ? err.message : "삭제에 실패했습니다.");
      } finally {
        setBusy(null);
      }
    },
    [loadGroups],
  );

  const bulkGrant = useCallback(async () => {
    if (!window.confirm(`${bulk.plan === "ALL" ? "전체" : bulk.plan} · ${bulk.role === "ALL" ? "전체 역할" : bulk.role} 대상에게 ${bulk.amount} 크레딧을 일괄 지급할까요?`)) return;
    setBusy("bulk");
    setNotice(null);
    try {
      const data = await apiFetch<{ message: string }>("/api/admin/credits", {
        method: "POST",
        body: JSON.stringify({ amount: bulk.amount, plan: bulk.plan, role: bulk.role, note: bulk.note || undefined }),
      });
      setNotice(data.message);
      await loadPremium();
    } catch (err) {
      setError(err instanceof Error ? err.message : "일괄 지급에 실패했습니다.");
    } finally {
      setBusy(null);
    }
  }, [bulk, loadPremium]);

  const bulkPremiumGrant = useCallback(async () => {
    const label = bulkPremium.plan === "FREE" ? "프리미엄 해제" : `${PLANS[bulkPremium.plan].name} ${bulkPremium.durationDays === 0 ? "평생" : `${bulkPremium.durationDays}일`}`;
    if (!window.confirm(`${bulkPremium.filterPlan === "ALL" ? "전체 플랜" : bulkPremium.filterPlan} · ${bulkPremium.role === "ALL" ? "전체 역할" : bulkPremium.role} 대상에게 '${label}'을(를) 일괄 적용할까요?`)) return;
    setBusy("bulkPremium");
    setNotice(null);
    try {
      const data = await apiFetch<{ message: string }>("/api/admin/premium", {
        method: "POST",
        body: JSON.stringify({
          plan: bulkPremium.plan,
          durationDays: bulkPremium.durationDays,
          filterPlan: bulkPremium.filterPlan,
          role: bulkPremium.role,
          status: bulkPremium.status,
          note: bulkPremium.note || undefined,
        }),
      });
      setNotice(data.message);
      await loadPremium();
      await loadUsers(userQuery, planFilter, statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "일괄 프리미엄 적용에 실패했습니다.");
    } finally {
      setBusy(null);
    }
  }, [bulkPremium, loadPremium, loadUsers, planFilter, statusFilter, userQuery]);

  const saveSystem = useCallback(async () => {
    setBusy("system");
    setNotice(null);
    try {
      const data = await apiFetch<AdminSystemSettings & { message: string }>("/api/admin/system", {
        method: "PUT",
        body: JSON.stringify({ announcement, rateLimit, maintenance }),
      });
      setSystem(data);
      setNotice(data.message ?? "시스템 설정을 저장했습니다.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "설정 저장에 실패했습니다.");
    } finally {
      setBusy(null);
    }
  }, [announcement, rateLimit, maintenance]);

  const createPromo = useCallback(async () => {
    if (!promo.code.trim()) {
      setError("프로모 코드를 입력하세요.");
      return;
    }
    setBusy("promo");
    try {
      const data = await apiFetch<{ promo: PromoRow; message: string }>("/api/admin/promos", {
        method: "POST",
        body: JSON.stringify({
          code: promo.code,
          plan: promo.plan,
          credits: promo.credits,
          durationDays: promo.days,
          maxUses: promo.maxUses,
        }),
      });
      setNotice(data.message);
      setPromo((prev) => ({ ...prev, code: "" }));
      await loadPromos();
    } catch (err) {
      setError(err instanceof Error ? err.message : "코드 발급에 실패했습니다.");
    } finally {
      setBusy(null);
    }
  }, [loadPromos, promo]);

  const downloadExport = useCallback(async (format: "json" | "csv", scope: "all" | "users" | "lookups" | "audit") => {
    setBusy(`export:${format}`);
    try {
      const response = await fetch(`/api/admin/export?format=${format}&scope=${scope}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `gip-admin-${scope}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${format}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setNotice(`${format.toUpperCase()} 리포트를 내려받았습니다.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "내보내기에 실패했습니다.");
    } finally {
      setBusy(null);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch("/api/admin/auth", { method: "DELETE" });
    } catch {
      /* cookie may already be gone */
    }
    window.location.reload();
  }, []);

  const premiumTotals = useMemo(() => premium?.totals, [premium]);

  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1500px] px-4 py-6 sm:px-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker text-amber/70">ADMIN CONTROL · RESTRICTED</p>
            <h1 className="mt-1.5 font-mono text-xl tracking-[0.12em] text-slate-100 sm:text-2xl">
              SYSTEM ADMINISTRATION
            </h1>
            <p className="mt-1 text-[11px] text-slate-500">
              회원 · 프리미엄 부여 · 크레딧 · 조회 기록 · 감사 로그 통합 콘솔. 모든 변경은 AdminAuditLog에 기록됩니다.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone="amber">ADMIN ONLY</Badge>
            <button type="button" onClick={() => void logout()} className="btn btn-sm">
              관리자 잠금 🔒
            </button>
          </div>
        </div>

        <div className="mb-4 flex flex-wrap gap-1 rounded-xl border border-line/70 bg-deck/60 p-1">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`rounded-lg px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] transition ${
                tab === item.key ? "bg-amber/15 text-amber" : "text-slate-500 hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              <span className="mr-1.5 text-[9px] opacity-60">{item.code}</span>
              {item.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="mb-3">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
        {notice && (
          <p className="mb-3 rounded-lg border border-mint/30 bg-mint/[0.06] px-3 py-2 text-[11px] text-mint">{notice}</p>
        )}
        {loading && (
          <div className="mb-3">
            <Spinner label="FETCHING..." />
          </div>
        )}

        {/* -------------------------------------------------------------- QUEUE */}
        {tab === "queue" && <AccessQueuePanel onDecided={setNotice} />}

        {/* ------------------------------------------------------------ OVERVIEW */}
        {tab === "overview" && stats && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { label: "전체 회원", value: formatNumber(stats.users.total), hint: `오늘 +${stats.users.newToday}`, tone: "text-slate-50" },
                { label: "현재 접속자", value: formatNumber(stats.users.online), hint: "위치 공유 기준", tone: "text-mint" },
                { label: "전체 그룹", value: formatNumber(stats.groups.total), hint: `메시지 ${formatNumber(stats.messages.total)}`, tone: "text-cyan" },
                { label: "API 호출 24H", value: formatNumber(stats.usage.apiCalls24h), hint: `오류 ${stats.usage.errors24h}`, tone: "text-amber" },
              ].map((card) => (
                <div key={card.label} className="panel px-4 py-4">
                  <p className="kicker">{card.label}</p>
                  <p className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${card.tone}`}>{card.value}</p>
                  <p className="mt-1 font-mono text-[10px] text-slate-500">{card.hint}</p>
                </div>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              {PLAN_ORDER.map((id) => {
                const row = stats.plans?.find((item) => item.plan === id);
                return (
                  <div key={id} className="panel px-4 py-3">
                    <div className="flex items-center justify-between">
                      <p className="kicker">{PLANS[id].name}</p>
                      <Badge tone={planTone(id)}>{formatNumber(row?.users ?? 0)} users</Badge>
                    </div>
                    <p className="mt-2 font-mono text-xl text-slate-100">{formatNumber(row?.credits ?? 0)}</p>
                    <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">credits held</p>
                    <p className="mt-1 font-mono text-[9px] text-slate-600">
                      일일 {formatLimit(PLANS[id].dailyLimit)} · 배치 {PLANS[id].batchLimit}개
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <Panel title="7-DAY SIGNUPS" code="USR">
                <div className="flex h-40 items-end gap-2">
                  {stats.signupSeries.map((point) => {
                    const max = Math.max(1, ...stats.signupSeries.map((item) => item.count));
                    return (
                      <div key={point.date} className="flex flex-1 flex-col items-center gap-1.5">
                        <span className="font-mono text-[10px] text-slate-400">{point.count}</span>
                        <div
                          className="w-full rounded-t bg-gradient-to-t from-neon/30 to-neon/70"
                          style={{ height: `${Math.max(4, (point.count / max) * 110)}px` }}
                        />
                        <span className="font-mono text-[9px] text-slate-600">{point.date.slice(5)}</span>
                      </div>
                    );
                  })}
                </div>
              </Panel>

              <Panel title="RECENT GROUPS" code="GRP">
                {stats.groups.recent.length === 0 ? (
                  <EmptyState title="그룹이 없습니다" />
                ) : (
                  <ul className="space-y-2">
                    {stats.groups.recent.map((group) => (
                      <li key={group.id} className="flex items-center justify-between border-b border-line/40 pb-2 last:border-0">
                        <div>
                          <p className="text-sm text-slate-200">{group.name}</p>
                          <p className="font-mono text-[9px] uppercase tracking-wider text-slate-500">
                            {group._count.members} MEMBERS · {formatDateTime(group.createdAt)}
                          </p>
                        </div>
                        <Link href={`/groups/${group.id}`} className="btn btn-sm">
                          열기
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>

            <Panel title="SYSTEM SNAPSHOT" code="SYS">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <p className="kicker">ISSUED 7D</p>
                  <p className="mt-1 font-mono text-xl text-mint">{formatNumber(stats.credits?.issued7d ?? 0)}</p>
                </div>
                <div>
                  <p className="kicker">SHARING NOW</p>
                  <p className="mt-1 font-mono text-xl text-cyan">{stats.locations.sharingNow}</p>
                </div>
                <div>
                  <p className="kicker">ACTIVE USERS</p>
                  <p className="mt-1 font-mono text-xl text-slate-100">{stats.locations.activeUsers}</p>
                </div>
                <div>
                  <p className="kicker">GENERATED</p>
                  <p className="mt-1 font-mono text-[11px] text-slate-400">{formatDateTime(stats.generatedAt)}</p>
                </div>
              </div>
            </Panel>
          </div>
        )}

        {/* --------------------------------------------------------------- USERS */}
        {tab === "users" && (
          <Panel
            title={`MEMBERS · ${userTotal}`}
            code="USR"
            action={
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void loadUsers(userQuery, planFilter, statusFilter);
                }}
                className="flex flex-wrap gap-1.5"
              >
                <input
                  value={userQuery}
                  onChange={(event) => setUserQuery(event.target.value)}
                  placeholder="이메일 / 닉네임"
                  className="input w-40 py-1.5 text-[11px]"
                />
                <select
                  value={planFilter}
                  onChange={(event) => {
                    const value = event.target.value as "ALL" | PlanId;
                    setPlanFilter(value);
                    void loadUsers(userQuery, value, statusFilter);
                  }}
                  className="input w-28 py-1.5 text-[10px]"
                >
                  <option value="ALL">모든 플랜</option>
                  {PLAN_ORDER.map((id) => (
                    <option key={id} value={id}>
                      {PLANS[id].name}
                    </option>
                  ))}
                </select>
                <select
                  value={statusFilter}
                  onChange={(event) => {
                    const value = event.target.value as typeof statusFilter;
                    setStatusFilter(value);
                    void loadUsers(userQuery, planFilter, value);
                  }}
                  className="input w-28 py-1.5 text-[10px]"
                >
                  <option value="ALL">모든 상태</option>
                  <option value="active">정상</option>
                  <option value="premium">프리미엄</option>
                  <option value="vip">VIP</option>
                  <option value="suspended">정지</option>
                  <option value="blocked">차단</option>
                  <option value="unverified">미인증</option>
                </select>
                <button type="submit" className="btn btn-sm">
                  검색
                </button>
              </form>
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1050px] text-left text-[12px]">
                <thead>
                  <tr className="border-b border-line/60 font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500">
                    <th className="py-2 pr-3">USER</th>
                    <th className="py-2 pr-3">PLAN</th>
                    <th className="py-2 pr-3">EXPIRES</th>
                    <th className="py-2 pr-3">CREDITS</th>
                    <th className="py-2 pr-3">TODAY</th>
                    <th className="py-2 pr-3">ROLE</th>
                    <th className="py-2 pr-3">STATUS</th>
                    <th className="py-2 pr-3">JOINED</th>
                    <th className="py-2 text-right">ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr key={user.id} className="border-b border-line/30 align-middle">
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-wrap items-center gap-1">
                          <p className="text-slate-200">{user.nickname}</p>
                          {user.isVip && <Badge tone="amber">VIP</Badge>}
                          {user.isVerified && <Badge tone="cyan">✓</Badge>}
                        </div>
                        <p className="font-mono text-[10px] text-slate-500">{user.email}</p>
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={planTone(user.plan)}>{planOf(user.plan).name}</Badge>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[10px] text-slate-400">
                        {premiumLabel(user.plan, user.premiumExpiresAt)}
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-200">{formatNumber(user.credits)}</td>
                      <td className="py-2.5 pr-3 font-mono text-[10px] text-slate-400">
                        {user.dailyLimit === 0 ? `${user.usedToday} / ∞` : `${user.usedToday} / ${user.dailyLimit}`}
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={user.role === "ADMIN" ? "amber" : "slate"}>{user.role}</Badge>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-col gap-1">
                          <Badge tone={user.isSuspended || user.blocked ? "red" : "mint"}>
                            {user.isSuspended ? "SUSPENDED" : user.blocked ? "BLOCKED" : "ACTIVE"}
                          </Badge>
                          <Badge tone={user.emailVerified ? "cyan" : "slate"}>{user.emailVerified ? "VERIFIED" : "UNVERIFIED"}</Badge>
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[10px] text-slate-500">{formatDateTime(user.createdAt)}</td>
                      <td className="py-2.5">
                        <div className="flex flex-wrap justify-end gap-1">
                          <button type="button" className="btn btn-sm" onClick={() => void openUser(user.id)}>
                            상세
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busy === `suspend:${user.id}`}
                            onClick={() => void patchUser(user.id, { isSuspended: !user.isSuspended }, `suspend:${user.id}`)}
                          >
                            {user.isSuspended ? "정지 해제" : "정지"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm text-neonSoft"
                            disabled={busy === `del:${user.id}`}
                            onClick={() => void deleteUser(user.id, user.nickname)}
                          >
                            삭제
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {users.length === 0 && !loading && <EmptyState title="회원이 없습니다" />}
            </div>
          </Panel>
        )}

        {/* ----------------------------------------------- PREMIUM & CREDITS */}
        {tab === "premium" && premium && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { label: "TOTAL USERS", value: formatNumber(premiumTotals?.users ?? 0), hint: `PRO ${premiumTotals?.proUsers ?? 0} · PREMIUM+ ${premiumTotals?.premiumUsers ?? 0}` },
                { label: "CREDITS HELD", value: formatNumber(premiumTotals?.credits ?? 0), hint: "전체 잔액 합계" },
                { label: "ISSUED 30D", value: formatNumber(premiumTotals?.issued30d ?? 0), hint: "지급·충전 합계" },
                { label: "SPENT 30D", value: formatNumber(premiumTotals?.spent30d ?? 0), hint: `정지 계정 ${premiumTotals?.suspended ?? 0}` },
              ].map((card) => (
                <div key={card.label} className="panel px-4 py-4">
                  <p className="kicker">{card.label}</p>
                  <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-50">{card.value}</p>
                  <p className="mt-1 font-mono text-[10px] text-slate-500">{card.hint}</p>
                </div>
              ))}
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              {premium.plans.map((row) => (
                <Panel key={row.plan} title={`${PLANS[row.plan].name} PLAN`} code="PLAN">
                  <div className="flex items-end justify-between">
                    <div>
                      <p className="kicker">USERS</p>
                      <p className="font-mono text-2xl text-slate-50">{formatNumber(row.users)}</p>
                    </div>
                    <div className="text-right">
                      <p className="kicker">CREDITS</p>
                      <p className="font-mono text-[13px] text-slate-200">{formatNumber(row.credits)}</p>
                    </div>
                  </div>
                  <ul className="mt-3 space-y-1 font-mono text-[10px] text-slate-500">
                    <li className="flex justify-between"><span>DAILY LIMIT</span><span className="text-slate-300">{formatLimit(PLANS[row.plan].dailyLimit)}</span></li>
                    <li className="flex justify-between"><span>BATCH</span><span className="text-slate-300">{PLANS[row.plan].batchLimit} IP</span></li>
                    <li className="flex justify-between"><span>MONTHLY</span><span className="text-slate-300">₩{formatNumber(PLANS[row.plan].priceKrw)}</span></li>
                    <li className="flex justify-between"><span>BONUS</span><span className="text-slate-300">{formatNumber(PLANS[row.plan].bonusCredits)} cr</span></li>
                  </ul>
                </Panel>
              ))}
            </div>

            <div className="grid gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
              <div className="space-y-4">
                <Panel title="BULK PREMIUM GRANT" code="VIP">
                  <div className="space-y-2.5">
                    <div>
                      <label className="label" htmlFor="bulk-premium-plan">PLAN</label>
                      <select
                        id="bulk-premium-plan"
                        value={bulkPremium.plan}
                        onChange={(event) => setBulkPremium((prev) => ({ ...prev, plan: event.target.value as PlanId }))}
                        className="input text-[11px]"
                      >
                        {PLAN_ORDER.map((id) => (
                          <option key={id} value={id}>
                            {id === "FREE" ? "FREE (프리미엄 해제)" : PLANS[id].name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="label" htmlFor="bulk-premium-days">DURATION</label>
                      <select
                        id="bulk-premium-days"
                        value={bulkPremium.durationDays}
                        onChange={(event) => setBulkPremium((prev) => ({ ...prev, durationDays: Number(event.target.value) }))}
                        className="input text-[11px]"
                      >
                        {DURATIONS.map((item) => (
                          <option key={item.days} value={item.days}>
                            {item.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="label" htmlFor="bulk-filter-plan">대상 플랜</label>
                        <select
                          id="bulk-filter-plan"
                          value={bulkPremium.filterPlan}
                          onChange={(event) => setBulkPremium((prev) => ({ ...prev, filterPlan: event.target.value as typeof prev.filterPlan }))}
                          className="input text-[11px]"
                        >
                          <option value="ALL">전체</option>
                          {PLAN_ORDER.map((id) => (
                            <option key={id} value={id}>{PLANS[id].name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="label" htmlFor="bulk-premium-role">역할</label>
                        <select
                          id="bulk-premium-role"
                          value={bulkPremium.role}
                          onChange={(event) => setBulkPremium((prev) => ({ ...prev, role: event.target.value as typeof prev.role }))}
                          className="input text-[11px]"
                        >
                          <option value="ALL">전체</option>
                          <option value="USER">USER</option>
                          <option value="ADMIN">ADMIN</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="label" htmlFor="bulk-premium-status">상태</label>
                      <select
                        id="bulk-premium-status"
                        value={bulkPremium.status}
                        onChange={(event) => setBulkPremium((prev) => ({ ...prev, status: event.target.value as typeof prev.status }))}
                        className="input text-[11px]"
                      >
                        <option value="ALL">전체</option>
                        <option value="active">정상</option>
                        <option value="suspended">정지</option>
                        <option value="unverified">미인증</option>
                      </select>
                    </div>
                    <input
                      value={bulkPremium.note}
                      onChange={(event) => setBulkPremium((prev) => ({ ...prev, note: event.target.value }))}
                      maxLength={240}
                      placeholder="감사 로그 메모 (선택)"
                      className="input"
                    />
                    <button
                      type="button"
                      disabled={busy === "bulkPremium"}
                      onClick={() => void bulkPremiumGrant()}
                      className="btn-primary w-full py-2.5 text-xs"
                    >
                      {busy === "bulkPremium" ? "APPLYING..." : "프리미엄 일괄 적용"}
                    </button>
                    <p className="text-[10px] leading-relaxed text-slate-600">
                      최대 500명까지 처리합니다. 만료일과 플랜 한도가 함께 갱신되고, 실행 자체가 감사 로그에 남습니다.
                    </p>
                  </div>
                </Panel>

                <Panel title="BULK CREDIT BONUS" code="GRANT">
                  <div className="space-y-2.5">
                    <input
                      type="number"
                      min={1}
                      max={100000}
                      value={bulk.amount}
                      onChange={(event) => setBulk((prev) => ({ ...prev, amount: Number(event.target.value) }))}
                      className="input"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={bulk.plan}
                        onChange={(event) => setBulk((prev) => ({ ...prev, plan: event.target.value as typeof bulk.plan }))}
                        className="input text-[11px]"
                      >
                        <option value="ALL">전체 플랜</option>
                        {PLAN_ORDER.map((id) => (
                          <option key={id} value={id}>{PLANS[id].name}</option>
                        ))}
                      </select>
                      <select
                        value={bulk.role}
                        onChange={(event) => setBulk((prev) => ({ ...prev, role: event.target.value as typeof bulk.role }))}
                        className="input text-[11px]"
                      >
                        <option value="ALL">전체 역할</option>
                        <option value="USER">USER</option>
                        <option value="ADMIN">ADMIN</option>
                      </select>
                    </div>
                    <input
                      value={bulk.note}
                      onChange={(event) => setBulk((prev) => ({ ...prev, note: event.target.value }))}
                      maxLength={240}
                      placeholder="예: 12월 프로모션 보너스"
                      className="input"
                    />
                    <button type="button" disabled={busy === "bulk"} onClick={() => void bulkGrant()} className="btn-primary w-full py-2.5 text-xs">
                      {busy === "bulk" ? "GRANTING..." : `${formatNumber(bulk.amount)} 크레딧 일괄 지급`}
                    </button>
                  </div>
                </Panel>
              </div>

              <Panel title="RECENT CREDIT TRANSACTIONS" code="LEDGER">
                <div className="max-h-[560px] overflow-auto">
                  <table className="w-full min-w-[560px] text-left text-[11px]">
                    <thead className="sticky top-0 bg-deck">
                      <tr className="border-b border-line/60 font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
                        <th className="py-2 pr-3">TIME</th>
                        <th className="py-2 pr-3">USER</th>
                        <th className="py-2 pr-3">REASON</th>
                        <th className="py-2 pr-3 text-right">AMOUNT</th>
                        <th className="py-2 pr-3 text-right">BALANCE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {premium.transactions.map((tx) => (
                        <tr key={tx.id} className="border-b border-line/30">
                          <td className="py-1.5 pr-3 font-mono text-slate-500">{formatDateTime(tx.createdAt)}</td>
                          <td className="py-1.5 pr-3">
                            <span className="text-slate-300">{tx.user.nickname}</span>
                            <span className="ml-1 font-mono text-[9px] text-slate-600">{tx.user.email}</span>
                          </td>
                          <td className="py-1.5 pr-3 text-slate-400">
                            {REASON_LABEL[tx.reason]}
                            {tx.actor?.nickname ? <span className="ml-1 font-mono text-[9px] text-slate-600">by {tx.actor.nickname}</span> : null}
                          </td>
                          <td className={`py-1.5 pr-3 text-right font-mono ${tx.amount >= 0 ? "text-mint" : "text-neonSoft"}`}>
                            {tx.amount >= 0 ? "+" : ""}
                            {formatNumber(tx.amount)}
                          </td>
                          <td className="py-1.5 pr-3 text-right font-mono text-slate-400">{formatNumber(tx.balanceAfter)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {premium.transactions.length === 0 && !loading && <EmptyState title="크레딧 트랜잭션이 없습니다" />}
                </div>
              </Panel>
            </div>
          </div>
        )}

        {/* --------------------------------------------------------------- AUDIT */}
        {tab === "audit" && (
          <Panel
            title={`ADMIN AUDIT LOG · ${auditLogs.length}`}
            code="AUD"
            action={
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void loadAudit(auditQuery);
                }}
                className="flex gap-1.5"
              >
                <input
                  value={auditQuery}
                  onChange={(event) => setAuditQuery(event.target.value)}
                  placeholder="관리자 / 대상 / 메모"
                  className="input w-44 py-1.5 text-[11px]"
                />
                <button type="submit" className="btn btn-sm">검색</button>
              </form>
            }
          >
            {auditLogs.length === 0 ? (
              <EmptyState title="감사 로그가 없습니다" hint="관리자가 회원 정보를 변경하면 여기에 기록됩니다." />
            ) : (
              <div className="max-h-[640px] space-y-2 overflow-auto">
                {auditLogs.map((log) => (
                  <div key={log.id} className="rounded-lg border border-line/50 bg-void/40 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge tone="amber">{log.action}</Badge>
                        <span className="font-mono text-[10px] text-slate-500">
                          {log.actorEmail} → {log.targetType}
                          {log.targetId ? ` ${log.targetId.slice(0, 8)}…` : ""}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-500">{formatDateTime(log.createdAt)}</span>
                    </div>
                    {log.targetLabel && <p className="mt-1.5 text-[11px] text-slate-300">{log.targetLabel}</p>}
                    {log.note && <p className="mt-1 text-[11px] text-slate-400">메모: {log.note}</p>}
                    <details className="mt-2">
                      <summary className="cursor-pointer font-mono text-[9px] uppercase tracking-[0.14em] text-slate-600">before / after</summary>
                      <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-void/70 p-2 font-mono text-[10px] text-slate-500">
{JSON.stringify({ before: log.before, after: log.after }, null, 2)}
                      </pre>
                    </details>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        )}

        {/* -------------------------------------------------------------- GROUPS */}
        {tab === "groups" && (
          <Panel title={`GROUPS · ${groupTotal}`} code="GRP">
            <div className="grid gap-3 md:grid-cols-2">
              {groups.map((group) => (
                <div key={group.id} className="rounded-xl border border-line/60 bg-void/40 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-slate-200">{group.name}</p>
                      <p className="font-mono text-[9px] uppercase tracking-wider text-slate-500">
                        {group.inviteCode} · {group.memberCount} MEMBERS · {group.messageCount} MSG
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <Link href={`/groups/${group.id}`} className="btn btn-sm">열기</Link>
                      <button
                        type="button"
                        className="btn btn-sm text-neonSoft"
                        disabled={busy === `gdel:${group.id}`}
                        onClick={() => void deleteGroup(group.id, group.name)}
                      >
                        삭제
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] text-slate-400">
                    OWNER · {group.owner.nickname} ({group.owner.email})
                  </p>
                  <p className="mt-1 font-mono text-[10px] text-slate-600">
                    {group.memberPreview.join(", ")}
                    {group.memberCount > group.memberPreview.length ? " …" : ""}
                  </p>
                </div>
              ))}
            </div>
            {groups.length === 0 && !loading && <EmptyState title="그룹이 없습니다" />}
          </Panel>
        )}

        {/* ---------------------------------------------------------------- LOGS */}
        {tab === "logs" && (
          <div className="space-y-4">
            <div className="flex gap-1 rounded-lg border border-line/60 bg-deck/60 p-1">
              {(["api", "error"] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setLogType(type)}
                  className={`rounded-md px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider ${
                    logType === type ? "bg-neon/15 text-neonSoft" : "text-slate-500 hover:text-slate-200"
                  }`}
                >
                  {type === "api" ? "API 사용량" : "오류 로그"}
                </button>
              ))}
            </div>

            {logType === "api" ? (
              <Panel title="API USAGE LOG" code="LOG">
                <div className="max-h-[560px] overflow-auto">
                  <table className="w-full min-w-[720px] text-left text-[11px]">
                    <thead className="sticky top-0 bg-deck">
                      <tr className="border-b border-line/60 font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
                        <th className="py-2 pr-3">TIME</th>
                        <th className="py-2 pr-3">METHOD</th>
                        <th className="py-2 pr-3">ENDPOINT</th>
                        <th className="py-2 pr-3">STATUS</th>
                        <th className="py-2 pr-3">LATENCY</th>
                        <th className="py-2">IP</th>
                      </tr>
                    </thead>
                    <tbody>
                      {apiLogs.map((log) => (
                        <tr key={log.id} className="border-b border-line/30">
                          <td className="py-1.5 pr-3 font-mono text-slate-500">{formatDateTime(log.createdAt)}</td>
                          <td className="py-1.5 pr-3 font-mono text-slate-400">{log.method}</td>
                          <td className="py-1.5 pr-3 font-mono text-slate-300">{log.endpoint}</td>
                          <td className="py-1.5 pr-3">
                            <span className={log.status >= 500 ? "text-neonSoft" : log.status >= 400 ? "text-amber" : "text-mint"}>
                              {log.status}
                            </span>
                          </td>
                          <td className="py-1.5 pr-3 font-mono tabular-nums text-slate-500">{log.latencyMs}ms</td>
                          <td className="py-1.5 font-mono text-slate-600">{log.ip ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {apiLogs.length === 0 && !loading && <EmptyState title="로그가 없습니다" />}
                </div>
              </Panel>
            ) : (
              <Panel title="ERROR LOG" code="ERR">
                <div className="max-h-[560px] space-y-2 overflow-auto">
                  {errorLogs.map((log) => (
                    <div key={log.id} className="rounded-lg border border-line/50 bg-void/40 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-mono text-[10px] uppercase tracking-wider text-neonSoft">{log.path ?? "unknown"}</p>
                        <p className="font-mono text-[10px] text-slate-500">{formatDateTime(log.createdAt)}</p>
                      </div>
                      <p className="mt-1.5 text-[12px] text-slate-300">{log.message}</p>
                      {log.stack && (
                        <details className="mt-2">
                          <summary className="cursor-pointer font-mono text-[10px] text-slate-500">stack trace</summary>
                          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-slate-600">
                            {log.stack}
                          </pre>
                        </details>
                      )}
                    </div>
                  ))}
                  {errorLogs.length === 0 && !loading && <EmptyState title="오류 로그가 없습니다" />}
                </div>
              </Panel>
            )}
          </div>
        )}

        {/* -------------------------------------------------------------- STATUS */}
        {tab === "status" && status && (
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="SERVICE" code="SVC">
              <dl className="space-y-2 text-[12px]">
                <div className="flex justify-between"><dt className="text-slate-500">이름</dt><dd className="text-slate-200">{status.service.name}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">버전</dt><dd className="font-mono text-slate-200">{status.service.version}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">환경</dt><dd className="font-mono text-slate-200">{status.service.env}</dd></div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">가동 시간</dt>
                  <dd className="font-mono text-slate-200">{Math.floor(status.service.uptimeSec / 3600)}h {Math.floor((status.service.uptimeSec % 3600) / 60)}m</dd>
                </div>
                <div className="flex justify-between"><dt className="text-slate-500">DB 지연</dt><dd className="font-mono text-slate-200">{status.database.latencyMs}ms</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">실시간 연결</dt><dd className="font-mono text-slate-200">{status.realtime.connectedSockets} sockets</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">메모리</dt><dd className="font-mono text-slate-200">{status.system.memoryUsedMb}MB / heap {status.system.heapUsedMb}MB</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">런타임</dt><dd className="font-mono text-[11px] text-slate-200">{status.system.node} · {status.system.platform}</dd></div>
              </dl>
            </Panel>
            <Panel title="HEALTH CHECKS" code="CHK">
              <ul className="space-y-2">
                {status.checks.map((check) => (
                  <li key={check.name} className="flex items-center justify-between rounded-lg border border-line/50 px-3 py-2">
                    <div>
                      <p className="text-[12px] text-slate-200">{check.name}</p>
                      {check.detail && <p className="font-mono text-[10px] text-slate-500">{check.detail}</p>}
                    </div>
                    <Badge tone={check.status === "operational" ? "mint" : "red"}>
                      {check.status.toUpperCase()}
                      {typeof check.latencyMs === "number" ? ` ${check.latencyMs}ms` : ""}
                    </Badge>
                  </li>
                ))}
              </ul>
              <p className="mt-3 font-mono text-[9px] uppercase tracking-wider text-slate-600">
                CHECKED {formatDateTime(status.generatedAt)}
              </p>
            </Panel>
          </div>
        )}

        {/* -------------------------------------------------------------- SYSTEM */}
        {tab === "system" && system && (
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="ANNOUNCEMENT BANNER" code="ANN">
              <div className="space-y-3">
                <label className="flex items-center justify-between rounded-lg border border-line/60 px-3 py-2">
                  <span className="text-[12px] text-slate-200">전체 공지 배너 표시</span>
                  <input
                    type="checkbox"
                    checked={announcement.enabled}
                    onChange={(event) => setAnnouncement((prev) => ({ ...prev, enabled: event.target.checked }))}
                    className="h-4 w-4 accent-amber"
                  />
                </label>
                <textarea
                  value={announcement.message}
                  onChange={(event) => setAnnouncement((prev) => ({ ...prev, message: event.target.value }))}
                  rows={3}
                  maxLength={300}
                  placeholder="예: 12월 1일 22:00–23:00 점검 예정입니다."
                  className="input resize-none"
                />
                <select
                  value={announcement.tone}
                  onChange={(event) => setAnnouncement((prev) => ({ ...prev, tone: event.target.value as typeof prev.tone }))}
                  className="input text-[11px]"
                >
                  <option value="info">정보 (cyan)</option>
                  <option value="warning">주의 (amber)</option>
                  <option value="critical">긴급 (red)</option>
                </select>
                {announcement.enabled && announcement.message && (
                  <div className="rounded-lg border border-cyan/40 bg-cyan/[0.06] px-3 py-2 text-[11px] text-cyan">
                    미리보기 · {announcement.message}
                  </div>
                )}
              </div>
            </Panel>

            <Panel title="GLOBAL RATE LIMITS" code="LIM">
              <div className="space-y-2">
                {[
                  { key: "windowSec", label: "윈도우 (초)", min: 10, max: 3600 },
                  { key: "analyzePerWindow", label: "IP 분석 / 윈도우", min: 1, max: 10000 },
                  { key: "batchPerWindow", label: "배치 분석 / 윈도우", min: 1, max: 1000 },
                  { key: "geocodePerWindow", label: "역지오코딩 / 윈도우", min: 1, max: 10000 },
                ].map((field) => (
                  <label key={field.key} className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">{field.label}</span>
                    <input
                      type="number"
                      min={field.min}
                      max={field.max}
                      value={rateLimit[field.key as keyof typeof rateLimit]}
                      onChange={(event) => setRateLimit((prev) => ({ ...prev, [field.key]: Number(event.target.value) }))}
                      className="input w-24 py-1 text-[11px]"
                    />
                  </label>
                ))}
                <p className="text-[10px] leading-relaxed text-slate-600">
                  저장된 값은 운영 정책 기록입니다. 서버 내부 버킷은 배포 시 환경변수로 함께 조정됩니다.
                </p>
              </div>
            </Panel>

            <Panel title="MAINTENANCE MODE" code="MNT">
              <label className="flex items-center justify-between rounded-lg border border-line/60 px-3 py-2">
                <span className="text-[12px] text-slate-200">점검 모드 표시</span>
                <input
                  type="checkbox"
                  checked={maintenance.enabled}
                  onChange={(event) => setMaintenance((prev) => ({ ...prev, enabled: event.target.checked }))}
                  className="h-4 w-4 accent-amber"
                />
              </label>
              <input
                value={maintenance.message}
                onChange={(event) => setMaintenance((prev) => ({ ...prev, message: event.target.value }))}
                maxLength={300}
                placeholder="점검 안내 문구"
                className="input mt-2"
              />
            </Panel>

            <Panel title="DATA EXPORT" code="EXP">
              <div className="space-y-2">
                {[
                  { format: "json" as const, label: "전체 JSON" },
                  { format: "csv" as const, label: "전체 CSV" },
                  { format: "csv" as const, label: "회원 CSV", scope: "users" as const },
                  { format: "csv" as const, label: "조회 기록 CSV", scope: "lookups" as const },
                  { format: "csv" as const, label: "감사 로그 CSV", scope: "audit" as const },
                ].map((item) => (
                  <button
                    key={`${item.format}-${item.scope ?? "all"}`}
                    type="button"
                    onClick={() => void downloadExport(item.format, item.scope ?? "all")}
                    disabled={busy === `export:${item.format}`}
                    className="btn btn-sm w-full justify-between"
                  >
                    <span>{item.label}</span>
                    <span className="font-mono text-[9px] text-slate-500">{item.format.toUpperCase()}</span>
                  </button>
                ))}
              </div>
            </Panel>

            <Panel title="PROMO CODE TOOL" code="PRM">
              <div className="space-y-2">
                <p className="text-[10px] leading-relaxed text-slate-500">
                  기프트 코드를 발급합니다. 사용자는 크레딧 센터에서 코드를 등록합니다. 기본 제공 코드:
                  <span className="font-mono text-slate-300"> ADMIN2013</span> ·
                  <span className="font-mono text-slate-300"> GIP2026</span> ·
                  <span className="font-mono text-slate-300"> NEIGHBOR</span>
                </p>
                <div className="flex gap-1.5">
                  <input
                    value={promo.code}
                    onChange={(event) => setPromo((prev) => ({ ...prev, code: event.target.value.toUpperCase() }))}
                    placeholder="CODE"
                    className="input font-mono tracking-widest"
                  />
                  <button type="button" onClick={() => void createPromo()} disabled={busy === "promo"} className="btn btn-sm">
                    {busy === "promo" ? "···" : "발급"}
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  <label className="text-[10px] text-slate-500">
                    플랜
                    <select
                      value={promo.plan}
                      onChange={(event) => setPromo((prev) => ({ ...prev, plan: event.target.value as typeof prev.plan }))}
                      className="input mt-1 py-1 text-[10px]"
                    >
                      {PLAN_ORDER.map((id) => (
                        <option key={id} value={id}>{PLANS[id].name}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-[10px] text-slate-500">
                    크레딧
                    <input
                      type="number"
                      min={0}
                      value={promo.credits}
                      onChange={(event) => setPromo((prev) => ({ ...prev, credits: Number(event.target.value) }))}
                      className="input mt-1 py-1 text-[10px]"
                    />
                  </label>
                  <label className="text-[10px] text-slate-500">
                    일수
                    <input
                      type="number"
                      min={0}
                      value={promo.days}
                      onChange={(event) => setPromo((prev) => ({ ...prev, days: Number(event.target.value) }))}
                      className="input mt-1 py-1 text-[10px]"
                    />
                  </label>
                  <label className="text-[10px] text-slate-500">
                    최대 사용
                    <input
                      type="number"
                      min={0}
                      value={promo.maxUses}
                      onChange={(event) => setPromo((prev) => ({ ...prev, maxUses: Number(event.target.value) }))}
                      className="input mt-1 py-1 text-[10px]"
                      title="0 = 무제한"
                    />
                  </label>
                </div>
                <div className="max-h-40 space-y-1 overflow-auto">
                  {promos.map((row) => (
                    <div key={row.id} className="flex items-center justify-between rounded border border-line/40 px-2 py-1.5">
                      <div>
                        <p className="font-mono text-[10px] text-slate-200">{row.code}</p>
                        <p className="font-mono text-[9px] text-slate-500">
                          {row.plan ? PLANS[row.plan].name : "크레딧 전용"} · {formatNumber(row.credits)}cr · {row.durationDays === 0 ? "평생" : `${row.durationDays}일`}
                        </p>
                      </div>
                      <span className="font-mono text-[9px] text-slate-400">
                        {row.uses}{row.maxUses > 0 ? `/${row.maxUses}` : "회"}
                      </span>
                    </div>
                  ))}
                  {promos.length === 0 && <p className="text-[10px] text-slate-600">발급된 코드가 없습니다.</p>}
                </div>
              </div>
            </Panel>

            <div className="lg:col-span-2">
              <button type="button" onClick={() => void saveSystem()} disabled={busy === "system"} className="btn-primary w-full py-3 text-xs">
                {busy === "system" ? "SAVING..." : "시스템 설정 저장"}
              </button>
              {system.announcement.updatedAt && (
                <p className="mt-2 text-center font-mono text-[9px] uppercase tracking-[0.16em] text-slate-600">
                  LAST SAVED {formatDateTime(system.announcement.updatedAt)}
                </p>
              )}
            </div>
          </div>
        )}
      </main>

      {/* --------------------------------------------------------- USER DRAWER */}
      {(detail || detailLoading) && (
        <div className="fixed inset-0 z-[80] flex justify-end bg-void/70 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="h-full w-full max-w-3xl overflow-y-auto border-l border-line bg-deck shadow-deck">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line/70 bg-deck/95 px-4 py-3 backdrop-blur">
              <div>
                <p className="kicker text-amber/70">USER INSPECTOR</p>
                <p className="font-mono text-[12px] text-slate-200">{detail ? `${detail.nickname} · ${detail.email}` : "LOADING..."}</p>
              </div>
              <button type="button" onClick={() => setDetail(null)} className="btn btn-sm">
                닫기 ✕
              </button>
            </div>

            {detailLoading && !detail && (
              <div className="p-6">
                <Spinner label="LOADING USER..." />
              </div>
            )}

            {detail && (
              <div className="p-4">
                <div className="mb-3 flex flex-wrap gap-1 rounded-lg border border-line/60 bg-void/40 p-1">
                  {DETAIL_TABS.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setDetailTab(item.key)}
                      className={`rounded-md px-2.5 py-1.5 font-mono text-[10px] tracking-wider ${
                        detailTab === item.key ? "bg-amber/15 text-amber" : "text-slate-500 hover:text-slate-200"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {notice && <p className="mb-3 rounded-lg border border-mint/30 bg-mint/[0.06] px-3 py-2 text-[11px] text-mint">{notice}</p>}

                {detailTab === "profile" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {[
                        ["USER ID", detail.id],
                        ["NAME", detail.nickname],
                        ["EMAIL", detail.email],
                        ["ROLE", detail.role],
                        ["PLAN", planOf(detail.plan).name],
                        ["PREMIUM UNTIL", premiumLabel(detail.plan, detail.premiumExpiresAt)],
                        ["CREDITS", formatNumber(detail.credits)],
                        ["TODAY", detail.dailyLimit === 0 ? `${detail.usedToday} / ∞` : `${detail.usedToday} / ${detail.dailyLimit}`],
                        ["STATUS", detail.isSuspended ? "SUSPENDED" : detail.blocked ? "BLOCKED" : "ACTIVE"],
                        ["EMAIL VERIFIED", detail.emailVerified ? formatDateTime(detail.emailVerified) : "NO"],
                        ["JOINED", formatDateTime(detail.createdAt)],
                        ["LAST LOGIN", formatDateTime(detail.lastLoginAt)],
                        ["LAST IP", detail.lastIp ?? "—"],
                        ["DEVICE", detail.lastUserAgent ?? "—"],
                      ].map(([label, value]) => (
                        <div key={label} className="rounded-lg border border-line/50 bg-void/40 px-2.5 py-2">
                          <p className="kicker">{label}</p>
                          <p className="mt-0.5 break-all font-mono text-[10px] text-slate-200">{value}</p>
                        </div>
                      ))}
                    </div>

                    <div className="rounded-xl border border-amber/25 bg-amber/[0.04] p-3">
                      <p className="kicker text-amber/80">GRANT PREMIUM</p>
                      <div className="mt-2 grid grid-cols-3 gap-1.5">
                        {PLAN_ORDER.map((id) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setGrant((prev) => ({ ...prev, plan: id }))}
                            className={`rounded-lg border px-2 py-2 font-mono text-[10px] transition ${
                              grant.plan === id ? "border-amber/60 bg-amber/15 text-amber" : "border-line/60 text-slate-400 hover:text-slate-100"
                            }`}
                          >
                            {id === "FREE" ? "해제" : PLANS[id].name}
                          </button>
                        ))}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {DURATIONS.map((item) => (
                          <button
                            key={item.days}
                            type="button"
                            onClick={() => setGrant((prev) => ({ ...prev, days: item.days }))}
                            className={`chip ${grant.days === item.days ? "border-amber/60 text-amber" : ""}`}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                      <input
                        value={grant.note}
                        onChange={(event) => setGrant((prev) => ({ ...prev, note: event.target.value }))}
                        maxLength={240}
                        placeholder="부여 사유 (감사 로그)"
                        className="input mt-2 py-1.5 text-[11px]"
                      />
                      <button
                        type="button"
                        disabled={busy === "grant"}
                        onClick={() =>
                          void patchUser(
                            detail.id,
                            {
                              plan: grant.plan,
                              premiumDays: grant.days,
                              note: grant.note || `관리자 ${grant.plan === "FREE" ? "프리미엄 해제" : `${PLANS[grant.plan].name} ${grant.days === 0 ? "평생" : `${grant.days}일`} 부여`}`,
                            },
                            "grant",
                          )
                        }
                        className="btn-primary mt-2 w-full py-2 text-xs"
                      >
                        {busy === "grant" ? "APPLYING..." : grant.plan === "FREE" ? "프리미엄 해제 적용" : `${PLANS[grant.plan].name} ${grant.days === 0 ? "평생" : `${grant.days}일`} 부여`}
                      </button>
                    </div>

                    <div className="rounded-xl border border-line/60 p-3">
                      <p className="kicker">BADGES · STATUS</p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button type="button" onClick={() => void patchUser(detail.id, { isVip: !detail.isVip }, "vip")} className={`chip ${detail.isVip ? "border-amber/60 text-amber" : ""}`}>
                          {detail.isVip ? "VIP ON" : "VIP OFF"}
                        </button>
                        <button type="button" onClick={() => void patchUser(detail.id, { isVerified: !detail.isVerified }, "verifiedBadge")} className={`chip ${detail.isVerified ? "border-cyan/60 text-cyan" : ""}`}>
                          {detail.isVerified ? "VERIFIED ON" : "VERIFIED OFF"}
                        </button>
                        <button type="button" onClick={() => void patchUser(detail.id, { isSuspended: !detail.isSuspended }, "suspend")} className={`chip ${detail.isSuspended ? "border-mint/50 text-mint" : "border-amber/50 text-amber"}`}>
                          {detail.isSuspended ? "정지 해제" : "계정 정지"}
                        </button>
                        <button type="button" onClick={() => void patchUser(detail.id, { blocked: !detail.blocked }, "block")} className={`chip ${detail.blocked ? "border-mint/50 text-mint" : "border-neon/50 text-neonSoft"}`}>
                          {detail.blocked ? "차단 해제" : "로그인 차단"}
                        </button>
                        <button type="button" onClick={() => void patchUser(detail.id, { role: detail.role === "ADMIN" ? "USER" : "ADMIN" }, "role")} className="chip">
                          {detail.role === "ADMIN" ? "ADMIN 해제" : "ADMIN 지정"}
                        </button>
                        <button type="button" onClick={() => void patchUser(detail.id, { emailVerified: !detail.emailVerified }, "verify")} className="chip">
                          {detail.emailVerified ? "이메일 인증 해제" : "이메일 인증 처리"}
                        </button>
                      </div>
                      <div className="mt-2 flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          defaultValue={detail.dailyLimit}
                          key={`limit-${detail.dailyLimit}`}
                          id="daily-limit-input"
                          className="input w-24 py-1.5 text-[11px]"
                        />
                        <span className="font-mono text-[9px] text-slate-500">0 = 무제한</span>
                        <button
                          type="button"
                          className="btn btn-sm ml-auto"
                          onClick={() => {
                            const input = document.getElementById("daily-limit-input") as HTMLInputElement | null;
                            const value = Math.max(0, Math.round(Number(input?.value ?? detail.dailyLimit)));
                            void patchUser(detail.id, { dailyLimit: value }, "limit");
                          }}
                        >
                          일일 한도 적용
                        </button>
                      </div>
                    </div>

                    <div className="rounded-xl border border-line/60 p-3">
                      <p className="kicker">ADMIN NOTE · 내부 메모</p>
                      <textarea
                        value={adminNote}
                        onChange={(event) => setAdminNote(event.target.value)}
                        rows={2}
                        maxLength={500}
                        placeholder="사용자에게 표시되지 않는 관리자 메모"
                        className="input mt-1.5 resize-none"
                      />
                      <div className="mt-1.5 flex justify-end">
                        <button type="button" onClick={() => void patchUser(detail.id, { adminNote }, "adminNote")} className="btn btn-sm">
                          메모 저장
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" onClick={() => void deleteUser(detail.id, detail.nickname)} className="btn btn-sm text-neonSoft">
                        계정 삭제
                      </button>
                    </div>
                  </div>
                )}

                {detailTab === "credits" && (
                  <div className="space-y-3">
                    <div className="rounded-xl border border-line/60 p-3">
                      <p className="kicker">CREDIT BALANCE · {formatNumber(detail.credits)}</p>
                      <div className="mt-2 flex gap-1.5">
                        {[100, 500, 1000, -100].map((delta) => (
                          <button
                            key={delta}
                            type="button"
                            disabled={busy === `credits:${delta}`}
                            onClick={() => void patchUser(detail.id, { creditDelta: delta, note: `관리자 수동 ${delta > 0 ? "지급" : "차감"}` }, `credits:${delta}`)}
                            className={`flex-1 rounded-lg border border-line/60 py-1.5 font-mono text-[10px] ${
                              delta > 0 ? "text-mint hover:border-mint/50" : "text-neonSoft hover:border-neon/50"
                            }`}
                          >
                            {delta > 0 ? `+${formatNumber(delta)}` : formatNumber(delta)}
                          </button>
                        ))}
                      </div>
                      <div className="mt-2 flex gap-1.5">
                        <input
                          type="number"
                          min={0}
                          defaultValue={detail.credits}
                          key={`credits-${detail.credits}`}
                          id="credit-balance-input"
                          className="input flex-1 py-1.5 text-[11px]"
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            const input = document.getElementById("credit-balance-input") as HTMLInputElement | null;
                            const value = Number(input?.value ?? detail.credits);
                            if (!Number.isFinite(value) || value < 0) {
                              setError("0 이상의 숫자를 입력하세요.");
                              return;
                            }
                            void patchUser(detail.id, { credits: Math.round(value), note: "관리자 잔액 직접 설정" }, "credits:set");
                          }}
                        >
                          잔액 설정
                        </button>
                      </div>
                    </div>

                    <Panel title="CREDIT LEDGER" code="LEDGER" bodyClassName="p-0">
                      <div className="max-h-[420px] overflow-auto">
                        <table className="w-full text-left text-[11px]">
                          <thead className="sticky top-0 bg-deck">
                            <tr className="border-b border-line/60 font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
                              <th className="px-3 py-2">TIME</th>
                              <th className="px-3 py-2">REASON</th>
                              <th className="px-3 py-2 text-right">AMOUNT</th>
                              <th className="px-3 py-2 text-right">BALANCE</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detail.recentTransactions.map((tx) => (
                              <tr key={tx.id} className="border-b border-line/30">
                                <td className="px-3 py-1.5 font-mono text-slate-500">{formatDateTime(tx.createdAt)}</td>
                                <td className="px-3 py-1.5 text-slate-400">
                                  {REASON_LABEL[tx.reason]}
                                  {tx.note ? <span className="ml-1 text-[9px] text-slate-600">· {tx.note}</span> : null}
                                </td>
                                <td className={`px-3 py-1.5 text-right font-mono ${tx.amount >= 0 ? "text-mint" : "text-neonSoft"}`}>
                                  {tx.amount >= 0 ? "+" : ""}{formatNumber(tx.amount)}
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono text-slate-400">{formatNumber(tx.balanceAfter)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {detail.recentTransactions.length === 0 && <EmptyState title="트랜잭션이 없습니다" />}
                      </div>
                    </Panel>
                  </div>
                )}

                {detailTab === "lookups" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-4 gap-2">
                      {[
                        ["LOOKUPS", detail.totals.lookups],
                        ["GEOFENCES", detail.totals.geofences],
                        ["WAYPOINTS", detail.totals.waypoints],
                        ["GROUPS", detail.totals.groups],
                      ].map(([label, value]) => (
                        <div key={String(label)} className="rounded-lg border border-line/50 bg-void/40 px-2.5 py-2">
                          <p className="kicker">{label}</p>
                          <p className="mt-0.5 font-mono text-lg text-slate-100">{formatNumber(Number(value))}</p>
                        </div>
                      ))}
                    </div>
                    <Panel title={`LOOKUP HISTORY · ${detail.lookups.length}`} code="IP" bodyClassName="p-0">
                      <div className="max-h-[520px] overflow-auto">
                        <table className="w-full min-w-[640px] text-left text-[11px]">
                          <thead className="sticky top-0 bg-deck">
                            <tr className="border-b border-line/60 font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
                              <th className="px-3 py-2">TIME</th>
                              <th className="px-3 py-2">IP</th>
                              <th className="px-3 py-2">시/도 · 구 · 동</th>
                              <th className="px-3 py-2">ISP</th>
                              <th className="px-3 py-2">RISK</th>
                              <th className="px-3 py-2">SOURCE</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detail.lookups.map((row) => (
                              <tr key={row.id} className="border-b border-line/30">
                                <td className="px-3 py-1.5 font-mono text-slate-500">{formatDateTime(row.createdAt)}</td>
                                <td className="px-3 py-1.5 font-mono text-slate-200">{row.ip}</td>
                                <td className="px-3 py-1.5 text-slate-300">
                                  {[row.region, row.district, row.neighborhood].filter(Boolean).join(" · ") || row.city || "—"}
                                </td>
                                <td className="px-3 py-1.5 text-slate-400">{row.isp ?? "—"}</td>
                                <td className="px-3 py-1.5">
                                  <span className={row.riskScore >= 60 ? "text-neonSoft" : row.riskScore >= 25 ? "text-amber" : "text-mint"}>
                                    {row.riskScore}
                                  </span>
                                </td>
                                <td className="px-3 py-1.5 font-mono text-[9px] text-slate-500">{row.source}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {detail.lookups.length === 0 && <EmptyState title="조회 기록이 없습니다" hint="분석·배치·GPS 역지오코딩이 여기에 쌓입니다." />}
                      </div>
                    </Panel>
                  </div>
                )}

                {detailTab === "geo" && (
                  <div className="space-y-3">
                    <Panel title={`GEOFENCES · ${detail.geofences.length}`} code="GEO">
                      {detail.geofences.length === 0 ? (
                        <EmptyState title="지오펜스가 없습니다" />
                      ) : (
                        <ul className="space-y-1.5">
                          {detail.geofences.map((fence) => (
                            <li key={fence.id} className="flex items-center justify-between rounded-lg border border-line/50 px-3 py-2">
                              <div>
                                <p className="text-[12px] text-slate-200">{fence.name}</p>
                                <p className="font-mono text-[9px] text-slate-500">
                                  {fence.latitude.toFixed(5)}, {fence.longitude.toFixed(5)} · {fence.radiusM}m
                                </p>
                              </div>
                              <Badge tone={fence.active ? "mint" : "slate"}>{fence.active ? "ACTIVE" : "OFF"}</Badge>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Panel>
                    <Panel title={`WAYPOINTS · ${detail.waypoints.length}`} code="WPT">
                      {detail.waypoints.length === 0 ? (
                        <EmptyState title="웨이포인트가 없습니다" />
                      ) : (
                        <ul className="space-y-1.5">
                          {detail.waypoints.map((point) => (
                            <li key={point.id} className="rounded-lg border border-line/50 px-3 py-2">
                              <p className="text-[12px] text-slate-200">{point.name}</p>
                              <p className="font-mono text-[9px] text-slate-500">
                                {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}
                                {point.note ? ` · ${point.note}` : ""}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Panel>
                    <Panel title={`GROUPS · ${detail.groups.length}`} code="GRP">
                      {detail.groups.length === 0 ? (
                        <EmptyState title="그룹이 없습니다" />
                      ) : (
                        <ul className="space-y-1.5">
                          {detail.groups.map((group) => (
                            <li key={group.id} className="flex items-center justify-between rounded-lg border border-line/50 px-3 py-2">
                              <div>
                                <p className="text-[12px] text-slate-200">{group.name}</p>
                                <p className="font-mono text-[9px] text-slate-500">
                                  {group.inviteCode} · {group.memberCount}명 · {group.role}
                                </p>
                              </div>
                              <Link href={`/groups/${group.id}`} className="btn btn-sm">열기</Link>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Panel>
                  </div>
                )}

                {detailTab === "audit" && (
                  <div className="space-y-2">
                    {detail.auditTrail.length === 0 ? (
                      <EmptyState title="이 계정에 대한 감사 기록이 없습니다" />
                    ) : (
                      detail.auditTrail.map((log) => (
                        <div key={log.id} className="rounded-lg border border-line/50 bg-void/40 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Badge tone="amber">{log.action}</Badge>
                            <span className="font-mono text-[10px] text-slate-500">{formatDateTime(log.createdAt)}</span>
                          </div>
                          <p className="mt-1 font-mono text-[10px] text-slate-500">{log.actorEmail}</p>
                          {log.note && <p className="mt-1 text-[11px] text-slate-400">{log.note}</p>}
                          <details className="mt-1.5">
                            <summary className="cursor-pointer font-mono text-[9px] uppercase tracking-[0.14em] text-slate-600">diff</summary>
                            <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-void/70 p-2 font-mono text-[10px] text-slate-500">
{JSON.stringify({ before: log.before, after: log.after }, null, 2)}
                            </pre>
                          </details>
                        </div>
                      ))
                    )}
                  </div>
                )}

                <p className="mt-4 font-mono text-[9px] leading-relaxed text-slate-600">
                  모든 변경은 AdminAuditLog에 기록됩니다 · 관리자 암호 세션은 HMAC 서명 쿠키로 8시간 유지됩니다.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
