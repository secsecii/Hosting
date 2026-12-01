"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import BootScreen from "@/components/BootScreen";
import { Logo } from "@/components/TopBar";

const FEATURES = [
  {
    code: "01",
    title: "IP INTELLIGENCE",
    body: "접속 IP의 국가·도시·ISP·ASN·시간대를 IPv4/IPv6 듀얼 스택으로 조회하고, 공개 DB 기반 VPN/프록시 신호를 판별합니다.",
  },
  {
    code: "02",
    title: "GLOBAL MAP",
    body: "MapLibre GL JS + OpenStreetMap. IP 기반 위치와 GPS 기반 위치를 구분해 표시하고, 국가·도시 검색과 스타일 전환을 지원합니다.",
  },
  {
    code: "03",
    title: "LIVE GROUP TRACKING",
    body: "그룹을 만들고 초대 코드(GIP-XXXX-XXXX)로 참여하세요. 5~15초 간격 위치 공유와 참여자별 색상 마커를 제공합니다.",
  },
  {
    code: "04",
    title: "SECURE CHAT",
    body: "Socket.IO 기반 실시간 채팅, 입장·퇴장·위치 공유 상태 알림, 닉네임과 전송 시간, 이모지까지 한 화면에서.",
  },
];

export default function Landing({ signedIn }: { signedIn: boolean }) {
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    const seen = sessionStorage.getItem("gip:booted") === "1";
    if (seen) {
      setBooting(false);
      return;
    }
    const timer = setTimeout(() => {
      sessionStorage.setItem("gip:booted", "1");
      setBooting(false);
    }, 3000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="min-h-screen">
      {booting && <BootScreen minimumMs={3000} onDone={() => setBooting(false)} />}

      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Logo />
        <nav className="flex items-center gap-2">
          <Link href="/standalone-preview.html" className="btn btn-sm hidden sm:inline-flex">
            정적 미리보기
          </Link>
          {signedIn ? (
            <Link href="/dashboard" className="btn-primary btn-sm">
              대시보드 →
            </Link>
          ) : (
            <>
              <Link href="/login" className="btn btn-sm">
                로그인
              </Link>
              <Link href="/register" className="btn-primary btn-sm">
                시작하기
              </Link>
            </>
          )}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-20 pt-10 sm:px-6 sm:pt-16">
        <section className="text-center">
          <p className="kicker animate-fade-up">REAL-TIME NETWORK INTELLIGENCE</p>
          <h1 className="mt-4 animate-fade-up font-mono text-3xl leading-tight tracking-[0.14em] text-slate-50 sm:text-5xl">
            GLOBAL IP TRACKER
          </h1>
          <p className="mx-auto mt-5 max-w-2xl animate-fade-up text-sm leading-relaxed text-slate-400 sm:text-base">
            접속 IP의 위치와 네트워크를 분석하고, 그룹 멤버의 실시간 위치를 지도 위에서 공유하세요.
            <br className="hidden sm:block" />
            다크 사이버 보안 관제 스타일의 글로벌 네트워크 대시보드.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href={signedIn ? "/dashboard" : "/login"} className="btn-primary px-6 py-3">
              {signedIn ? "관제 대시보드 열기" : "네트워크 접속"}
            </Link>
            <Link href="/standalone-preview.html" className="btn px-6 py-3">
              설치 없이 미리보기 →
            </Link>
          </div>

          <div className="mt-10 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 font-mono text-[10px] uppercase tracking-[0.18em] text-slate-600">
            <span>NEXT.JS · TYPESCRIPT</span>
            <span>SOCKET.IO</span>
            <span>POSTGRESQL · PRISMA</span>
            <span>MAPLIBRE GL</span>
          </div>
        </section>

        <section className="mt-16 grid gap-4 sm:grid-cols-2">
          {FEATURES.map((feature) => (
            <div key={feature.code} className="panel corner-frame p-5">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[9px] tracking-[0.2em] text-neon/70">{feature.code}</span>
                <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-slate-200">{feature.title}</h2>
              </div>
              <p className="mt-3 text-[12px] leading-relaxed text-slate-400">{feature.body}</p>
            </div>
          ))}
        </section>

        <section className="mt-14 rounded-2xl border border-line/70 bg-deck/50 p-6 sm:p-8">
          <div className="grid gap-6 sm:grid-cols-3">
            <div>
              <p className="kicker">STACK</p>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">
                Next.js App Router · TypeScript · Tailwind CSS · Auth.js v5 · Prisma · PostgreSQL · Socket.IO · MapLibre GL JS
              </p>
            </div>
            <div>
              <p className="kicker">SECURITY</p>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">
                이메일 인증 · bcrypt 해시 · 역할 기반 관리자 분리 · API 사용량/오류 로그 · 요청 속도 제한
              </p>
            </div>
            <div>
              <p className="kicker">PRIVACY</p>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">
                위치 공유는 사용자가 시작/중지하며, 공개 IP 데이터베이스 결과만 표시합니다. 실제 IP를 강제로 추출하지 않습니다.
              </p>
            </div>
          </div>
        </section>

        <footer className="mt-14 flex flex-wrap items-center justify-between gap-3 border-t border-line/50 pt-6 font-mono text-[10px] uppercase tracking-[0.16em] text-slate-600">
          <span>GLOBAL IP TRACKER · v1.0.0</span>
          <span>AUTHORIZED USE ONLY</span>
        </footer>
      </main>
    </div>
  );
}
