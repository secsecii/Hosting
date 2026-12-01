"use client";

import { useRouter } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { useCallback, useEffect, useRef, useState } from "react";
import TopBar, { Avatar } from "@/components/TopBar";
import { Badge, ErrorNote, Panel } from "@/components/ui";
import { apiFetch, formatDateTime, formatNumber } from "@/lib/client";
import { MAP_ZOOM, formatLimit, planOf } from "@/lib/plans";
import type { MeResponse } from "@/types";

export default function SettingsClient() {
  const router = useRouter();
  const { data: session, update } = useSession();
  const [me, setMe] = useState<MeResponse["user"] | null>(null);
  const [nickname, setNickname] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [passwords, setPasswords] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<MeResponse>("/api/users/me");
      setMe(data.user);
      setNickname(data.user.nickname);
      setImage(data.user.image);
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : "계정 정보를 불러오지 못했습니다.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    setSavingProfile(true);
    setProfileError(null);
    setProfileMessage(null);
    try {
      const data = await apiFetch<{ user: { nickname: string; image: string | null } }>("/api/users/me", {
        method: "PATCH",
        body: JSON.stringify({ nickname, image: image ?? "" }),
      });
      setProfileMessage("프로필이 업데이트되었습니다.");
      setMe((prev) => (prev ? { ...prev, nickname: data.user.nickname, image: data.user.image } : prev));
      await update({ nickname: data.user.nickname, image: data.user.image });
      router.refresh();
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : "프로필을 저장하지 못했습니다.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function pickImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 300 * 1024) {
      setProfileError("이미지는 300KB 이하만 업로드할 수 있습니다.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setImage(typeof reader.result === "string" ? reader.result : null);
      setProfileError(null);
    };
    reader.readAsDataURL(file);
  }

  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    setPasswordError(null);
    setPasswordMessage(null);
    if (passwords.newPassword !== passwords.confirm) {
      setPasswordError("새 비밀번호 확인이 일치하지 않습니다.");
      return;
    }
    setSavingPassword(true);
    try {
      const data = await apiFetch<{ message: string }>("/api/users/me/password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword: passwords.currentPassword,
          newPassword: passwords.newPassword,
        }),
      });
      setPasswordMessage(data.message);
      setPasswords({ currentPassword: "", newPassword: "", confirm: "" });
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : "비밀번호를 변경하지 못했습니다.");
    } finally {
      setSavingPassword(false);
    }
  }

  async function deleteAccount() {
    if (!window.confirm("계정과 모든 그룹 멤버십·메시지가 삭제됩니다. 계속할까요?")) return;
    if (!window.confirm("마지막 확인입니다. 정말 삭제할까요? 이 작업은 되돌릴 수 없습니다.")) return;
    setDeleting(true);
    try {
      await apiFetch("/api/users/me", { method: "DELETE" });
      await signOut({ callbackUrl: "/" });
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : "계정을 삭제하지 못했습니다.");
      setDeleting(false);
    }
  }

  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        <div className="mb-6">
          <p className="kicker">OPERATOR PROFILE</p>
          <h1 className="mt-1.5 font-mono text-xl tracking-[0.12em] text-slate-100">ACCOUNT SETTINGS</h1>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Panel title="PROFILE" code="ID" corner>
            <form onSubmit={saveProfile} className="space-y-4">
              <div className="flex items-center gap-4">
                <Avatar nickname={nickname} image={image} size={56} />
                <div className="space-y-1.5">
                  <button type="button" onClick={() => fileRef.current?.click()} className="btn btn-sm">
                    이미지 선택
                  </button>
                  {image && (
                    <button type="button" onClick={() => setImage(null)} className="btn-ghost btn-sm block">
                      이미지 제거
                    </button>
                  )}
                  <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={pickImage} />
                  <p className="text-[10px] text-slate-600">PNG·JPG·WEBP · 최대 300KB</p>
                </div>
              </div>

              <div>
                <label className="label" htmlFor="nickname">NICKNAME</label>
                <input
                  id="nickname"
                  value={nickname}
                  onChange={(event) => setNickname(event.target.value)}
                  className="input"
                  minLength={2}
                  maxLength={16}
                  required
                />
              </div>

              {profileError && <ErrorNote>{profileError}</ErrorNote>}
              {profileMessage && <p className="text-[11px] text-mint">{profileMessage}</p>}

              <button type="submit" disabled={savingProfile} className="btn-primary w-full py-2.5">
                {savingProfile ? "SAVING..." : "프로필 저장"}
              </button>
            </form>
          </Panel>

          <Panel title="PASSWORD" code="KEY">
            <form onSubmit={changePassword} className="space-y-3">
              <div>
                <label className="label" htmlFor="current">CURRENT PASSWORD</label>
                <input
                  id="current"
                  type="password"
                  value={passwords.currentPassword}
                  onChange={(event) => setPasswords((prev) => ({ ...prev, currentPassword: event.target.value }))}
                  className="input"
                  required
                  autoComplete="current-password"
                />
              </div>
              <div>
                <label className="label" htmlFor="next">NEW PASSWORD</label>
                <input
                  id="next"
                  type="password"
                  value={passwords.newPassword}
                  onChange={(event) => setPasswords((prev) => ({ ...prev, newPassword: event.target.value }))}
                  className="input"
                  required
                  minLength={8}
                  autoComplete="new-password"
                />
              </div>
              <div>
                <label className="label" htmlFor="confirm">CONFIRM</label>
                <input
                  id="confirm"
                  type="password"
                  value={passwords.confirm}
                  onChange={(event) => setPasswords((prev) => ({ ...prev, confirm: event.target.value }))}
                  className="input"
                  required
                  autoComplete="new-password"
                />
              </div>
              {passwordError && <ErrorNote>{passwordError}</ErrorNote>}
              {passwordMessage && <p className="text-[11px] text-mint">{passwordMessage}</p>}
              <button type="submit" disabled={savingPassword} className="btn w-full py-2.5">
                {savingPassword ? "UPDATING..." : "비밀번호 변경"}
              </button>
            </form>
          </Panel>

          <Panel title="ACCOUNT" code="INFO">
            <dl className="space-y-2 text-[12px]">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">플랜</dt>
                <dd>
                  <Badge tone={planOf(me?.plan).tone}>{planOf(me?.plan).name}</Badge>
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">크레딧</dt>
                <dd className="font-mono text-slate-200">{formatNumber(me?.credits ?? 0)} cr</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">오늘 조회</dt>
                <dd className="font-mono text-slate-200">
                  {me && me.dailyLimit === 0
                    ? `${me.usedToday} / ∞`
                    : `오늘 IP 추적 ${me?.usedToday ?? 0} / ${me?.dailyLimit ?? 10}회`}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">이메일</dt>
                <dd className="truncate font-mono text-slate-200">{me?.email ?? session?.user?.email ?? "—"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">권한</dt>
                <dd>
                  <Badge tone={me?.role === "ADMIN" ? "amber" : "slate"}>{me?.role ?? "USER"}</Badge>
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">이메일 인증</dt>
                <dd className="font-mono text-slate-200">{me?.emailVerified ? "VERIFIED" : "PENDING"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">가입일</dt>
                <dd className="font-mono text-slate-200">{formatDateTime(me?.createdAt)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">참여 그룹</dt>
                <dd className="font-mono text-slate-200">{me?._count.memberships ?? 0}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">메시지</dt>
                <dd className="font-mono text-slate-200">{me?._count.messages ?? 0}</dd>
              </div>
            </dl>
            <button
              type="button"
              onClick={() => void signOut({ callbackUrl: "/login" })}
              className="btn mt-5 w-full py-2.5"
            >
              로그아웃
            </button>
          </Panel>

          <Panel title="PREMIUM & MAP" code="PRO">
            <div className="space-y-3">
              <div className="rounded-lg border border-line/60 bg-void/40 px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <p className="kicker">CURRENT PLAN</p>
                  <Badge tone={planOf(me?.plan).tone}>{planOf(me?.plan).name}</Badge>
                </div>
                <p className="mt-1.5 font-mono text-[12px] text-slate-200">
                  {formatNumber(me?.credits ?? 0)} 크레딧 · 일일 IP 추적 {formatLimit(me?.dailyLimit ?? 10)} · 배치 {planOf(me?.plan).batchLimit}개
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <a href="/pricing" className="btn btn-sm">요금제 보기</a>
                  <a href="/dashboard" className="btn btn-sm">크레딧 센터</a>
                </div>
              </div>

              <div className="rounded-lg border border-cyan/30 bg-cyan/[0.04] px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <p className="kicker text-cyan/80">HIGH-ZOOM 19+</p>
                  <Badge tone="cyan">Z{MAP_ZOOM.maxZoom} MAX</Badge>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                  지도 카메라는 최대 Z{MAP_ZOOM.maxZoom}까지 확대됩니다. 공개 타일은 Z{MAP_ZOOM.nativeMaxZoom}까지 원본 해상도이고,
                  그 이상은 오버줌(확대 보간)입니다. 대시보드 툴바의 Z19 · Z20 · Z21 프리셋과 ULTRA 락 자동 추적을 사용해 보세요.
                </p>
              </div>
            </div>
          </Panel>

          <Panel title="DANGER ZONE" code="!" className="border-neon/30">
            <p className="text-[11px] leading-relaxed text-slate-500">
              계정을 삭제하면 그룹 멤버십, 위치 기록, 채팅 메시지가 함께 삭제되며 복구할 수 없습니다.
            </p>
            <button
              type="button"
              onClick={() => void deleteAccount()}
              disabled={deleting}
              className="btn mt-4 w-full border-neon/50 py-2.5 text-neonSoft hover:bg-neon/10"
            >
              {deleting ? "DELETING..." : "계정 삭제"}
            </button>
          </Panel>
        </div>
      </main>
    </>
  );
}
