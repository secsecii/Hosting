"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const STEPS = [
  { code: "SYS", text: "GLOBAL NETWORK INITIALIZATION" },
  { code: "NET", text: "CONNECTING..." },
  { code: "GEO", text: "LOADING MAP DATA..." },
  { code: "OK", text: "LINK ESTABLISHED" },
];

/**
 * Start-up sequence shown on first paint.
 *
 * The sequence is cosmetic and must never gate the dashboard: it finishes on its
 * own, has a hard safety cutoff, and offers SKIP at all times, so a slow CDN,
 * a blocked map tile host or a backgrounded mobile tab cannot trap the user on
 * the boot screen.
 */
export default function BootScreen({
  onDone,
  onSkip,
  minimumMs = 2600,
  hardTimeoutMs = 9000,
}: {
  onDone?: () => void;
  onSkip?: () => void;
  minimumMs?: number;
  hardTimeoutMs?: number;
}) {
  const [step, setStep] = useState(0);
  const [progress, setProgress] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const finishedRef = useRef(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const finish = useCallback(
    (reason: "auto" | "skip" | "safety") => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      setProgress(100);
      setLeaving(true);
      window.setTimeout(() => {
        onDone?.();
        if (reason === "skip") onSkip?.();
      }, 420);
    },
    [onDone, onSkip],
  );

  useEffect(() => {
    const stepMs = minimumMs / STEPS.length;
    const stepTimer = setInterval(() => {
      setStep((current) => Math.min(STEPS.length - 1, current + 1));
    }, stepMs);

    const progressTimer = setInterval(() => {
      setProgress((current) => Math.min(99, current + 100 / (minimumMs / 60)));
    }, 60);

    const finishTimer = setTimeout(() => finish("auto"), minimumMs);
    // Safety net: even if the component's timers are throttled (background tab),
    // the dashboard is revealed by this deadline.
    timeoutRef.current = setTimeout(() => finish("safety"), hardTimeoutMs + minimumMs);

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Enter") finish("skip");
    };
    window.addEventListener("keydown", onKey);

    return () => {
      clearInterval(stepTimer);
      clearInterval(progressTimer);
      clearTimeout(finishTimer);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      window.removeEventListener("keydown", onKey);
    };
  }, [minimumMs, hardTimeoutMs, finish]);

  return (
    <div
      className={`fixed inset-0 z-[100] grid place-items-center bg-void transition-opacity duration-500 ${
        leaving ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
      style={{ transitionTimingFunction: "cubic-bezier(.4,0,.2,1)" }}
      role="status"
      aria-live="polite"
    >
      <div className="scanline" />
      <div className="relative w-full max-w-xl px-6">
        <div className="mb-10 text-center">
          <div className="mx-auto mb-6 grid h-16 w-16 place-items-center rounded-2xl border border-neon/40 bg-neon/5">
            <div className="relative">
              <span className="absolute -inset-6 animate-ping rounded-full border border-neon/25" />
              <span className="block h-3 w-3 rounded-full bg-neon shadow-[0_0_26px_#ef4444]" />
            </div>
          </div>
          <h1 className="animate-flicker font-mono text-2xl font-semibold tracking-[0.32em] text-slate-100 sm:text-3xl">
            GLOBAL IP TRACKER
          </h1>
          <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.36em] text-slate-500">
            NETWORK INTELLIGENCE TERMINAL · v1.1
          </p>
        </div>

        <div className="space-y-2.5 font-mono text-[11px]">
          {STEPS.map((item, index) => {
            const done = index < step;
            const active = index === step;
            return (
              <div
                key={item.code}
                className={`flex items-center gap-3 transition-opacity duration-500 ${
                  done || active ? "opacity-100" : "opacity-25"
                }`}
              >
                <span className="w-8 text-[9px] text-slate-600">[{item.code}]</span>
                <span className={active ? "text-neonSoft" : done ? "text-mint/80" : "text-slate-500"}>
                  {item.text}
                </span>
                <span className="ml-auto text-slate-600">{done ? "OK" : active ? "···" : ""}</span>
              </div>
            );
          })}
        </div>

        <div className="mt-8">
          <div className="h-[3px] w-full overflow-hidden rounded-full bg-line/60">
            <div
              className="h-full rounded-full bg-gradient-to-r from-neon/70 via-neon to-neonSoft transition-[width] duration-100"
              style={{ width: `${progress}%`, boxShadow: "0 0 18px rgba(239,68,68,.7)" }}
            />
          </div>
          <div className="mt-2 flex justify-between font-mono text-[10px] text-slate-500">
            <span>{STEPS[step]?.text}</span>
            <span className="tabular-nums">{Math.round(progress)}%</span>
          </div>
        </div>

        <div className="mt-8 flex flex-col items-center gap-3">
          <button type="button" onClick={() => finish("skip")} className="btn btn-sm px-5 py-2">
            건너뛰기 · SKIP →
          </button>
          <p className="text-center font-mono text-[9px] uppercase tracking-[0.24em] text-slate-600">
            Authorized personnel only · all sessions are logged
          </p>
        </div>
      </div>
    </div>
  );
}
