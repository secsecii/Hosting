"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import QuotaMeter from "@/components/QuotaMeter";

const NAV = [
  { href: "/dashboard", label: "대시보드", code: "01" },
  { href: "/groups", label: "그룹", code: "02" },
  { href: "/pricing", label: "요금제", code: "03" },
  { href: "/settings", label: "설정", code: "04" },
];

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/dashboard" className="group flex items-center gap-2.5">
      <span className="relative grid h-8 w-8 place-items-center rounded-lg border border-neon/50 bg-neon/10">
        <span className="absolute inset-0 animate-ping rounded-lg border border-neon/30" />
        <span className="h-2 w-2 rounded-full bg-neon shadow-[0_0_12px_#ef4444]" />
      </span>
      <span className="leading-none">
        <span className="block font-mono text-[13px] font-semibold tracking-[0.2em] text-slate-100 group-hover:text-white">
          GLOBAL IP TRACKER
        </span>
        {!compact && (
          <span className="mt-1 block font-mono text-[9px] tracking-[0.32em] text-slate-500">
            NETWORK INTELLIGENCE
          </span>
        )}
      </span>
    </Link>
  );
}

export default function TopBar() {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const [clock, setClock] = useState("--:--:--");
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const tick = () =>
      setClock(
        new Date().toLocaleTimeString("ko-KR", { hour12: false, timeZone: "Asia/Seoul" }),
      );
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);

  const role = session?.user?.role ?? "USER";

  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-void/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-4 px-4 sm:px-6">
        <Logo />
        <nav className="ml-4 hidden items-center gap-1 md:flex">
          {NAV.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-md px-3 py-2 font-mono text-xs uppercase tracking-[0.16em] transition ${
                  active
                    ? "bg-neon/10 text-neonSoft"
                    : "text-slate-500 hover:bg-white/5 hover:text-slate-200"
                }`}
              >
                <span className="mr-1.5 text-[9px] text-slate-600">{item.code}</span>
                {item.label}
              </Link>
            );
          })}
          {role === "ADMIN" && (
            <Link
              href="/admin"
              className={`rounded-md px-3 py-2 font-mono text-xs uppercase tracking-[0.16em] transition ${
                pathname.startsWith("/admin")
                  ? "bg-amber/10 text-amber"
                  : "text-amber/60 hover:bg-amber/10 hover:text-amber"
              }`}
            >
              <span className="mr-1.5 text-[9px]">05</span>ADMIN
            </Link>
          )}
        </nav>

        <div className="ml-auto flex items-center gap-3">
          {/* v3.1.0 — 오늘 IP 추적: N / 10회 (프리미엄 30회) */}
          <div className="hidden lg:block">
            <QuotaMeter variant="pill" />
          </div>
          <div className="hidden items-center gap-2 font-mono text-[10px] tracking-[0.18em] text-slate-500 sm:flex">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-mint" />
            <span>SECURE LINK</span>
            <span className="tabular-nums text-slate-400">{clock} KST</span>
          </div>

          {status === "loading" ? (
            <div className="h-8 w-24 animate-pulse rounded-lg bg-white/5" />
          ) : session?.user ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                className="flex items-center gap-2 rounded-lg border border-line px-2 py-1.5 transition hover:border-slate-500"
              >
                <Avatar nickname={session.user.nickname || session.user.name} image={session.user.image} />
                <span className="hidden text-xs text-slate-300 sm:block">
                  {session.user.nickname || session.user.name}
                </span>
                <span className="font-mono text-[9px] text-slate-600">▾</span>
              </button>
              {menuOpen && (
                <div
                  className="absolute right-0 top-11 w-48 overflow-hidden rounded-xl border border-line bg-deck shadow-deck"
                  onMouseLeave={() => setMenuOpen(false)}
                >
                  <div className="border-b border-line/70 px-3 py-2.5">
                    <p className="truncate text-xs text-slate-200">{session.user.email}</p>
                    <p className="mt-1 font-mono text-[9px] uppercase tracking-widest text-slate-500">
                      ROLE · {role}
                    </p>
                  </div>
                  <Link
                    href="/settings"
                    className="block px-3 py-2 text-xs text-slate-300 hover:bg-white/5"
                    onClick={() => setMenuOpen(false)}
                  >
                    계정 설정
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      void apiFetch("/api/access-gate", { method: "DELETE" }).finally(() => {
                        window.location.href = "/unlock";
                      });
                    }}
                    className="block w-full px-3 py-2 text-left text-xs text-slate-400 hover:bg-white/5"
                  >
                    접속 잠금
                  </button>
                  <button
                    type="button"
                    onClick={() => void signOut({ callbackUrl: "/login" })}
                    className="block w-full px-3 py-2 text-left text-xs text-neonSoft hover:bg-neon/10"
                  >
                    로그아웃
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link href="/login" className="btn btn-sm">
                로그인
              </Link>
              <Link href="/register" className="btn-primary btn-sm">
                가입
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export function Avatar({
  nickname,
  image,
  size = 26,
}: {
  nickname?: string | null;
  image?: string | null;
  size?: number;
}) {
  if (image) {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img
        src={image}
        alt={nickname ?? "profile"}
        width={size}
        height={size}
        className="rounded-full border border-line object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      className="grid place-items-center rounded-full border border-line bg-void font-mono text-[10px] text-slate-300"
      style={{ width: size, height: size }}
    >
      {(nickname ?? "?").slice(0, 2).toUpperCase()}
    </span>
  );
}
