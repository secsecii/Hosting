"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { fetchWithTimeout } from "@/lib/client";

export default function JoinClient({ code }: { code: string }) {
  const router = useRouter();
  const [state, setState] = useState<"joining" | "error">("joining");
  const [message, setMessage] = useState("그룹에 참여하는 중입니다...");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetchWithTimeout("/api/groups/join", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code }),
        });
        if (response.status === 401) {
          router.replace(`/login?next=${encodeURIComponent(`/join/${code}`)}`);
          return;
        }
        const json = (await response.json()) as {
          ok: boolean;
          data?: { groupId: string; alreadyMember?: boolean };
          error?: { message: string };
        };
        if (cancelled) return;
        if (json.ok && json.data) {
          router.replace(`/groups/${json.data.groupId}`);
          return;
        }
        setState("error");
        setMessage(json.error?.message ?? "그룹에 참여하지 못했습니다.");
      } catch {
        if (!cancelled) {
          setState("error");
          setMessage("네트워크 오류로 참여하지 못했습니다.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, router]);

  return (
    <div className="panel corner-frame w-full max-w-md p-7 text-center">
      <p className="kicker">INVITE CODE</p>
      <code className="mt-2 block font-mono text-lg tracking-[0.2em] text-neonSoft">{code}</code>
      <div className="mx-auto my-6 grid h-14 w-14 place-items-center rounded-full border border-line bg-void">
        {state === "joining" ? (
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-neon" />
        ) : (
          <span className="text-2xl text-neon">!</span>
        )}
      </div>
      <p className="text-xs leading-relaxed text-slate-400">{message}</p>
      <div className="mt-6 flex flex-col gap-2">
        <Link href="/dashboard" className="btn py-2.5">
          대시보드로 이동
        </Link>
        <Link href="/groups" className="btn-ghost py-2 text-xs">
          그룹 목록
        </Link>
      </div>
    </div>
  );
}
