"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch } from "@/lib/client";

interface RegisterResponse {
  user: { id: string; email: string; nickname: string };
  emailSent: boolean;
  verifyUrl?: string;
  message: string;
}

export default function RegisterForm() {
  const router = useRouter();
  const [form, setForm] = useState({ email: "", nickname: "", password: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<RegisterResponse | null>(null);

  const update = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [key]: event.target.value }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (form.password !== form.confirm) {
      setError("비밀번호 확인이 일치하지 않습니다.");
      return;
    }
    setPending(true);
    try {
      const data = await apiFetch<RegisterResponse>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ email: form.email, nickname: form.nickname, password: form.password }),
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "가입에 실패했습니다.");
    } finally {
      setPending(false);
    }
  }

  if (result) {
    return (
      <div className="panel corner-frame w-full max-w-md p-7">
        <p className="kicker">REGISTRATION ACCEPTED</p>
        <h1 className="mt-2 font-mono text-xl tracking-[0.14em] text-slate-100">CHECK YOUR INBOX</h1>
        <p className="mt-3 text-xs leading-relaxed text-slate-400">{result.message}</p>
        <p className="mt-4 rounded-lg border border-line/70 bg-void/50 px-3 py-2 font-mono text-[11px] text-slate-300">
          {result.user.email}
        </p>
        {result.verifyUrl && (
          <div className="mt-4 rounded-lg border border-cyan/30 bg-cyan/5 p-3">
            <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-cyan/70">DEV VERIFICATION LINK</p>
            <a href={result.verifyUrl} className="mt-1 block break-all text-[11px] text-cyan hover:underline">
              {result.verifyUrl}
            </a>
            <p className="mt-2 text-[10px] text-slate-500">
              SMTP가 설정되지 않은 개발 환경에서만 표시됩니다.
            </p>
          </div>
        )}
        <div className="mt-6 flex gap-2">
          <button type="button" onClick={() => router.push("/login")} className="btn-primary flex-1 py-2.5">
            로그인 화면으로
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="panel corner-frame w-full max-w-md p-7">
      <div className="mb-7">
        <p className="kicker">NEW OPERATOR</p>
        <h1 className="mt-2 font-mono text-xl tracking-[0.16em] text-slate-100">CREATE ACCOUNT</h1>
        <p className="mt-2 text-xs text-slate-500">가입 후 이메일 인증을 완료해야 로그인할 수 있습니다.</p>
      </div>

      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="email">EMAIL</label>
          <input id="email" type="email" required value={form.email} onChange={update("email")} className="input" placeholder="agent@example.com" />
        </div>
        <div>
          <label className="label" htmlFor="nickname">NICKNAME</label>
          <input id="nickname" required minLength={2} maxLength={16} value={form.nickname} onChange={update("nickname")} className="input" placeholder="AGENT_K" />
          <p className="mt-1 text-[10px] text-slate-600">한글·영문·숫자 2–16자</p>
        </div>
        <div>
          <label className="label" htmlFor="password">PASSWORD</label>
          <input id="password" type="password" required minLength={8} value={form.password} onChange={update("password")} className="input" placeholder="영문 + 숫자 8자 이상" />
        </div>
        <div>
          <label className="label" htmlFor="confirm">CONFIRM PASSWORD</label>
          <input id="confirm" type="password" required value={form.confirm} onChange={update("confirm")} className="input" placeholder="••••••••" />
        </div>

        {error && <p className="rounded-lg border border-neon/40 bg-neon/10 px-3 py-2 text-[11px] text-neonSoft">{error}</p>}

        <button type="submit" disabled={pending} className="btn-primary w-full py-3">
          {pending ? "CREATING..." : "계정 생성"}
        </button>
      </form>

      <p className="mt-5 text-center text-[11px] text-slate-500">
        이미 계정이 있습니까?{" "}
        <Link href="/login" className="link">
          로그인
        </Link>
      </p>
    </div>
  );
}
