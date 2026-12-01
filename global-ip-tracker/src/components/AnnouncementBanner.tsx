"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import type { AdminSystemSettings } from "@/types";

const TONE_STYLE: Record<string, string> = {
  info: "border-cyan/40 bg-cyan/[0.06] text-cyan",
  warning: "border-amber/40 bg-amber/[0.06] text-amber",
  critical: "border-neon/50 bg-neon/[0.08] text-neonSoft",
};

/** System-wide announcement banner set by an admin. Renders nothing when off. */
export default function AnnouncementBanner() {
  const [data, setData] = useState<Pick<AdminSystemSettings, "announcement" | "maintenance"> | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiFetch<Pick<AdminSystemSettings, "announcement" | "maintenance">>("/api/system/announcement")
      .then((value) => {
        if (!cancelled) setData(value);
      })
      .catch(() => {
        /* banner is optional */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!data || dismissed) return null;
  if (!data.announcement.enabled && !data.maintenance.enabled) return null;

  const critical = data.maintenance.enabled || data.announcement.tone === "critical";
  const tone = data.maintenance.enabled ? "critical" : data.announcement.tone;
  const message = data.maintenance.enabled
    ? data.maintenance.message || "시스템 점검 중입니다. 일부 기능이 제한될 수 있습니다."
    : data.announcement.message;

  return (
    <div className={`mb-4 flex items-start gap-2 rounded-xl border px-3 py-2.5 ${TONE_STYLE[tone] ?? TONE_STYLE.info}`}>
      <span className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.18em] opacity-80">
        {critical ? "NOTICE" : "ANNOUNCEMENT"}
      </span>
      <p className="flex-1 text-[11px] leading-relaxed">{message}</p>
      <button type="button" onClick={() => setDismissed(true)} className="text-[11px] opacity-60 hover:opacity-100" aria-label="공지 닫기">
        ✕
      </button>
    </div>
  );
}
