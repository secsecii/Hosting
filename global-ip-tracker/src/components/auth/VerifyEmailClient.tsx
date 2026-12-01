"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchWithTimeout } from "@/lib/client";

export default function VerifyEmailClient({ token, email }: { token: string; email: string }) {
  const [state, setState] = useState<"pending" | "done" | "error">("pending");
  const [message, setMessage] = useState("인증 정보를 확인하는 중입니다...");

  useEffect(() => {
    if (!token || !email) {
      setState("error");
      setMessage("인증 링크에 필요한 정보가 없습니다. 메일의 링크를 다시 확인하세요.");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const response = await fetchWithTimeout("/api/auth/verify-email", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token, email }),
        });
        const json = (await response.json()) as { ok: boolean; error?: { message: string } };
        if (cancelled) return;
        if (json.ok) {
          setState("done");
          setMessage("이메일 인증이 완료되었습니다.");
        } else {
          setState("error");
          setMessage(json.error?.message ?? "인증에 실패했습니다.");
        }
      } catch {
        if (!cancelled) {
          setState("error");
          setMessage("네트워크 오류로 인증하지 못했습니다.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, email]);

  return (
    <div className="panel corner-frame w-full max-w-md p-7 text-center">
      <p className="kicker">EMAIL VERIFICATION</p>
      <div className="mx-auto my-6 grid h-14 w-14 place-items-center rounded-full border border-line bg-void">
        {state === "pending" && <span className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-neon" />}
        {state === "done" && <span className="text-2xl text-mint">✓</span>}
        {state === "error" && <span className="text-2xl text-neon">!</span>}
      </div>
      <h1 className="font-mono text-lg tracking-[0.1em] text-slate-100">
        {state === "done" ? "VERIFIED" : state === "error" ? "VERIFICATION FAILED" : "VERIFYING..."}
      </h1>
      <p className="mt-3 text-xs leading-relaxed text-slate-400">{message}</p>

      <div className="mt-7 flex flex-col gap-2">
        <Link href="/login?verified=1" className="btn-primary py-2.5">
          로그인 화면으로
        </Link>
        <Link href="/register" className="btn py-2.5">
          다시 가입하기
        </Link>
      </div>
    </div>
  );
}
