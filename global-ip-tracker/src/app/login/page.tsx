import { Suspense } from "react";
import LoginForm from "@/components/auth/LoginForm";
import { Logo } from "@/components/TopBar";

export const metadata = { title: "로그인" };

export default function LoginPage() {
  return (
    <main className="flex min-h-screen flex-col">
      <header className="mx-auto flex h-16 w-full max-w-6xl items-center px-4 sm:px-6">
        <Logo />
      </header>
      <div className="grid flex-1 place-items-center px-4 pb-16">
        <Suspense fallback={<div className="h-96 w-full max-w-md animate-pulse rounded-2xl border border-line bg-deck/50" />}>
          <LoginForm />
        </Suspense>
      </div>
      <footer className="pb-6 text-center font-mono text-[9px] uppercase tracking-[0.24em] text-slate-700">
        all access attempts are logged
      </footer>
    </main>
  );
}
