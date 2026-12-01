"use client";

import { useState, type ReactNode } from "react";

export function Panel({
  title,
  code,
  action,
  children,
  className = "",
  bodyClassName = "p-4",
  corner = false,
}: {
  title?: string;
  code?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  corner?: boolean;
}) {
  return (
    <section className={`panel ${corner ? "corner-frame" : ""} ${className}`}>
      {title && (
        <div className="panel-head">
          <div className="flex items-center gap-2">
            {code && <span className="font-mono text-[9px] tracking-[0.2em] text-neon/80">{code}</span>}
            <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-slate-300">{title}</h2>
          </div>
          {action}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: "default" | "red" | "mint" | "amber" | "cyan";
}) {
  const toneClass = {
    default: "text-slate-50",
    red: "text-neonSoft",
    mint: "text-mint",
    amber: "text-amber",
    cyan: "text-cyan",
  }[tone];
  return (
    <div className="rounded-xl border border-line/60 bg-void/40 px-3 py-3">
      <p className="kicker">{label}</p>
      <p className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${toneClass}`}>{value}</p>
      {hint && <p className="mt-1 text-[10px] text-slate-500">{hint}</p>}
    </div>
  );
}

export function Badge({
  children,
  tone = "slate",
}: {
  children: ReactNode;
  tone?: "slate" | "red" | "mint" | "amber" | "cyan" | "violet";
}) {
  const map = {
    slate: "border-line bg-white/5 text-slate-400",
    red: "border-neon/40 bg-neon/10 text-neonSoft",
    mint: "border-mint/40 bg-mint/10 text-mint",
    amber: "border-amber/40 bg-amber/10 text-amber",
    cyan: "border-cyan/40 bg-cyan/10 text-cyan",
    violet: "border-violet/40 bg-violet/10 text-violet",
  }[tone];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] ${map}`}>
      {children}
    </span>
  );
}

export function CopyButton({
  value,
  label = "복사",
  className = "btn btn-sm",
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch {
          // clipboard blocked — fall back to a prompt so the value is still reachable
          window.prompt("복사할 값을 선택하세요", value);
        }
      }}
    >
      {copied ? "복사됨 ✓" : label}
    </button>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 font-mono text-[11px] text-slate-400">
      <span className="h-3 w-3 animate-spin rounded-full border border-slate-600 border-t-neon" />
      {label}
    </span>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="grid place-items-center rounded-xl border border-dashed border-line/70 px-6 py-10 text-center">
      <p className="font-mono text-xs tracking-[0.16em] text-slate-400">{title}</p>
      {hint && <p className="mt-1.5 text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p className="rounded-lg border border-neon/40 bg-neon/10 px-3 py-2 text-[11px] text-neonSoft">{children}</p>
  );
}
