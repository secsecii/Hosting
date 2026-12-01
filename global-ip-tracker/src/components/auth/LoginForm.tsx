"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import { useState } from "react";
import { fetchWithTimeout } from "@/lib/client";

export default function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const verified = params.get("verified");
  const verifyError = params.get("error");
  const nextPath = params.get("next") ?? "/dashboard";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const result = await signIn("credentials", { email, password, redirect: false });
      if (result?.error) {
        setError(
          "로그인하지 못했습니다. 이메일·비밀번호를 확인하거나, 이메일 인증이 완료되었는지 확인하세요.",
        );
        return;
      }
      router.push(nextPath);
      router.refresh();
    } catch {
      setError("네트워크 오류가 발생했습니다. 잠시 후 다시 시도하세요.");
    } finally {
      setPending(false);
    }
  }

  async function resend() {
    if (!email) {
      setError("먼저 이메일 주소를 입력하세요.");
      return;
    }
    setResending(true);
    try {
      const response = await fetchWithTimeout("/api/auth/resend-verification", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const json = (await response.json()) as { ok: boolean; data?: { message: string }; error?: { message: string } };
      setResent(json.ok ? json.data?.message ?? "인증 메일을 보냈습니다." : json.error?.message ?? "실패했습니다.");
    } catch {
      setResent("인증 메일을 보내지 못했습니다.");
    } finally {
      setResending(false);
    }
  }

  return (
    <div className="panel corner-frame w-full max-w-md p-7">
      <div className="mb-7">
        <p className="kicker">ACCESS CONTROL</p>
        <h1 className="mt-2 font-mono text-xl tracking-[0.16em] text-slate-100">SECURE LOGIN</h1>
        <p className="mt-2 text-xs text-slate-500">네트워크 관제 단말에 접속합니다.</p>
      </div>

      {verified === "1" && (
        <p className="mb-4 rounded-lg border border-mint/40 bg-mint/10 px-3 py-2 text-[11px] text-mint">
          이메일 인증이 완료되었습니다. 로그인하세요.
        </p>
      )}
      {verifyError && verifyError !== "1" && (
        <p className="mb-4 rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-[11px] text-amber">
          {verifyError}
        </p>
      )}

      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="email">
            EMAIL
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="input"
            placeholder="agent@example.com"
          />
        </div>
        <div>
          <label className="label" htmlFor="password">
            PASSWORD
          </label>
          <input
            id="password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="input"
            placeholder="••••••••"
          />
        </div>

        {error && <p className="rounded-lg border border-neon/40 bg-neon/10 px-3 py-2 text-[11px] text-neonSoft">{error}</p>}

        <button type="submit" disabled={pending} className="btn-primary w-full py-3">
          {pending ? "AUTHENTICATING..." : "로그인"}
        </button>
      </form>

      {resent && <p className="mt-3 text-[11px] text-mint">{resent}</p>}

      <div className="mt-5 flex items-center justify-between text-[11px]">
        <button type="button" onClick={() => void resend()} disabled={resending} className="text-slate-500 hover:text-slate-200">
          {resending ? "메일 전송 중..." : "인증 메일 다시 받기"}
        </button>
        <Link href="/register" className="link">
          계정 만들기 →
        </Link>
      </div>

      <div className="mt-7 rounded-lg border border-line/60 bg-void/40 px-3 py-2.5">
        <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-slate-600">DEMO ACCOUNT</p>
        <p className="mt-1 font-mono text-[11px] text-slate-400">demo@example.com · Demo1234!</p>
        <p className="font-mono text-[11px] text-slate-400">admin@example.com · Admin1234! (ADMIN)</p>
      </div>
    </div>
  );
}
