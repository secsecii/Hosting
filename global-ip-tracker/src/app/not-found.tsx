import Link from "next/link";

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="panel corner-frame max-w-md p-8 text-center">
        <p className="kicker">SIGNAL LOST</p>
        <h1 className="mt-3 font-mono text-4xl tracking-[0.2em] text-slate-100">404</h1>
        <p className="mt-3 text-xs text-slate-400">요청한 좌표를 찾을 수 없습니다. 경로를 다시 확인하세요.</p>
        <Link href="/dashboard" className="btn-primary mt-6 inline-flex">
          대시보드로 복귀
        </Link>
      </div>
    </main>
  );
}
