"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import TopBar from "@/components/TopBar";
import GlobalMap, { escapeHtml, type MapMarker } from "@/components/GlobalMap";
import { Avatar } from "@/components/TopBar";
import { Badge, CopyButton, EmptyState, ErrorNote, Panel, Spinner } from "@/components/ui";
import { apiFetch } from "@/lib/client";
import { formatRelativeTime } from "@/lib/utils";
import { ROLE_TONE } from "@/lib/constants";
import type { ChatMessage, GroupDetail, MemberDto } from "@/types";

const EMOJIS = ["😀", "👍", "🔥", "🚨", "📍", "✅", "😂", "❤️"];

function timeOnly(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--";
  return date.toLocaleTimeString("ko-KR", { hour12: false, hour: "2-digit", minute: "2-digit" });
}

export default function GroupRoom({ groupId }: { groupId: string }) {
  const router = useRouter();
  const { data: session } = useSession();

  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [members, setMembers] = useState<MemberDto[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [socketStatus, setSocketStatus] = useState<"connecting" | "online" | "offline">("connecting");
  const [typingUser, setTypingUser] = useState<string | null>(null);

  const [sharing, setSharing] = useState(false);
  const [intervalSec, setIntervalSec] = useState(5);
  const [ownPosition, setOwnPosition] = useState<{ latitude: number; longitude: number; accuracy: number } | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);

  const [draft, setDraft] = useState("");
  const [origin, setOrigin] = useState("");
  const [sending, setSending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const lastSentRef = useRef(0);
  const intervalRef = useRef(intervalSec);
  const sharingRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  intervalRef.current = intervalSec;
  sharingRef.current = sharing;

  const myId = session?.user?.id ?? null;
  const myRole = detail?.myRole ?? "MEMBER";
  const canManage = myRole === "OWNER" || myRole === "ADMIN";

  const loadAll = useCallback(async () => {
    try {
      const data = await apiFetch<GroupDetail>(`/api/groups/${groupId}`);
      setDetail(data);
      setMembers(data.members);
      setMessages(data.messages);
      const me = data.members.find((member) => member.userId === (session?.user?.id ?? ""));
      if (me?.sharing && me.latitude !== null) setSharing(true);
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "그룹을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, [groupId, session?.user?.id]);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const mergeMember = useCallback(
    (userId: string, patch: Partial<MemberDto>) => {
      setMembers((prev) =>
        prev.map((member) => (member.userId === userId ? { ...member, ...patch } : member)),
      );
    },
    [],
  );

  // ---- realtime ------------------------------------------------------------
  useEffect(() => {
    let active = true;
    let socket: Socket | null = null;

    (async () => {
      try {
        const { io } = await import("socket.io-client");
        if (!active) return;
        socket = io({
          path: "/api/socketio",
          withCredentials: true,
          transports: ["websocket", "polling"],
          reconnectionDelay: 1200,
          reconnectionDelayMax: 6000,
        });
        socketRef.current = socket;

        socket.on("connect", () => {
          setSocketStatus("online");
          socket?.emit("group:join", { groupId });
        });
        socket.on("disconnect", () => setSocketStatus("offline"));
        socket.on("connect_error", () => setSocketStatus("offline"));

        socket.on("chat:message", (message: ChatMessage) => {
          setMessages((prev) => (prev.some((item) => item.id === message.id) ? prev : [...prev, message]));
          setTypingUser(null);
        });

        socket.on(
          "location:update",
          (payload: {
            userId: string;
            nickname?: string;
            latitude: number;
            longitude: number;
            accuracy?: number | null;
            sharing?: boolean;
            updatedAt?: string;
          }) => {
            mergeMember(payload.userId, {
              latitude: payload.latitude,
              longitude: payload.longitude,
              accuracy: payload.accuracy ?? null,
              sharing: payload.sharing ?? true,
              online: true,
              lastSeenAt: payload.updatedAt ?? new Date().toISOString(),
            });
            if (payload.userId === myId) {
              setOwnPosition({
                latitude: payload.latitude,
                longitude: payload.longitude,
                accuracy: payload.accuracy ?? 0,
              });
            }
          },
        );

        socket.on("location:stopped", (payload: { userId: string }) => {
          mergeMember(payload.userId, { sharing: false });
          if (payload.userId === myId) setSharing(false);
        });

        socket.on("presence:update", (payload: { userId: string; online: boolean }) => {
          mergeMember(payload.userId, { online: payload.online });
        });

        socket.on("chat:typing", (payload: { userId: string; nickname: string; typing: boolean }) => {
          if (payload.userId === myId) return;
          setTypingUser(payload.typing ? payload.nickname : null);
          if (payload.typing) {
            setTimeout(() => setTypingUser((current) => (current === payload.nickname ? null : current)), 2500);
          }
        });

        socket.on("group:joined", () => void loadAll());
        socket.on("group:left", () => void loadAll());
      } catch {
        setSocketStatus("offline");
      }
    })();

    return () => {
      active = false;
      socket?.disconnect();
      socketRef.current = null;
    };
  }, [groupId, myId, mergeMember, loadAll]);

  // ---- polling fallback (keeps positions fresh when sockets are unavailable)
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const data = await apiFetch<{ members: MemberDto[] }>(`/api/location/group/${groupId}`);
        setMembers(data.members);
      } catch {
        /* ignore */
      }
    }, 12_000);
    return () => clearInterval(timer);
  }, [groupId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, typingUser]);

  // ---- location sharing ----------------------------------------------------
  const pushPosition = useCallback(
    async (position: GeolocationPosition, first: boolean) => {
      const now = Date.now();
      if (!first && now - lastSentRef.current < intervalRef.current * 1000) return;
      lastSentRef.current = now;
      const body = {
        groupId,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        heading: Number.isFinite(position.coords.heading ?? NaN) ? position.coords.heading ?? undefined : undefined,
        speed: Number.isFinite(position.coords.speed ?? NaN) ? position.coords.speed ?? undefined : undefined,
      };
      setOwnPosition({ latitude: body.latitude, longitude: body.longitude, accuracy: body.accuracy });

      socketRef.current?.emit("location:update", {
        groupId,
        latitude: body.latitude,
        longitude: body.longitude,
        accuracy: body.accuracy,
      });

      try {
        await apiFetch(first ? "/api/location/start" : "/api/location/update", {
          method: "POST",
          body: JSON.stringify(body),
        });
        if (myId) {
          mergeMember(myId, {
            latitude: body.latitude,
            longitude: body.longitude,
            accuracy: body.accuracy,
            sharing: true,
            online: true,
            lastSeenAt: new Date().toISOString(),
          });
        }
      } catch (error) {
        setGeoError(error instanceof Error ? error.message : "위치를 전송하지 못했습니다.");
      }
    },
    [groupId, myId, mergeMember],
  );

  const stopSharing = useCallback(
    async (silent = false) => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setSharing(false);
      sharingRef.current = false;
      socketRef.current?.emit("location:stop", { groupId });
      try {
        await apiFetch("/api/location/stop", { method: "POST", body: JSON.stringify({ groupId }) });
        if (myId) mergeMember(myId, { sharing: false });
        if (!silent) setNotice("위치 공유를 중지했습니다.");
      } catch (error) {
        if (!silent) setGeoError(error instanceof Error ? error.message : "중지 요청에 실패했습니다.");
      }
    },
    [groupId, myId, mergeMember],
  );

  const startSharing = useCallback(() => {
    if (!navigator.geolocation) {
      setGeoError("이 브라우저는 위치 정보를 지원하지 않습니다.");
      return;
    }
    setGeoError(null);
    setNotice(null);
    setSharing(true);
    sharingRef.current = true;
    lastSentRef.current = 0;
    let first = true;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        void pushPosition(position, first).then(() => {
          first = false;
        });
      },
      (error) => {
        setGeoError(
          error.code === error.PERMISSION_DENIED
            ? "위치 권한이 거부되었습니다. 브라우저 설정에서 허용하면 실시간 공유가 시작됩니다."
            : "GPS 신호를 받지 못했습니다. 잠시 후 다시 시도하세요.",
        );
        setSharing(false);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 },
    );
  }, [pushPosition]);

  useEffect(() => {
    const onBeforeUnload = () => {
      if (!sharingRef.current) return;
      navigator.sendBeacon?.(
        "/api/location/stop",
        new Blob([JSON.stringify({ groupId })], { type: "application/json" }),
      );
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [groupId]);

  // ---- chat ----------------------------------------------------------------
  async function sendMessage(event: React.FormEvent) {
    event.preventDefault();
    const content = draft.trim();
    if (!content) return;
    setDraft("");
    setSending(true);
    try {
      const socket = socketRef.current;
      if (socket?.connected) {
        await new Promise<void>((resolve, reject) => {
          socket.emit("chat:message", { groupId, content }, (response: { ok: boolean; error?: string }) => {
            if (response?.ok) resolve();
            else reject(new Error(response?.error ?? "전송 실패"));
          });
          setTimeout(() => reject(new Error("timeout")), 5000);
        }).catch(async () => {
          // socket ack can time out on flaky networks — fall back to REST once
          const data = await apiFetch<{ message: ChatMessage }>(`/api/groups/${groupId}/messages`, {
            method: "POST",
            body: JSON.stringify({ content }),
          });
          setMessages((prev) => (prev.some((item) => item.id === data.message.id) ? prev : [...prev, data.message]));
        });
      } else {
        const data = await apiFetch<{ message: ChatMessage }>(`/api/groups/${groupId}/messages`, {
          method: "POST",
          body: JSON.stringify({ content }),
        });
        setMessages((prev) => (prev.some((item) => item.id === data.message.id) ? prev : [...prev, data.message]));
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "메시지를 보내지 못했습니다.");
      setDraft(content);
    } finally {
      setSending(false);
    }
  }

  function handleTyping(value: string) {
    setDraft(value);
    const socket = socketRef.current;
    if (!socket?.connected) return;
    socket.emit("chat:typing", { groupId, typing: value.length > 0 });
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => socket.emit("chat:typing", { groupId, typing: false }), 2000);
  }

  // ---- group actions -------------------------------------------------------
  async function rotateInvite() {
    setBusyAction("rotate");
    setActionError(null);
    try {
      const data = await apiFetch<{ inviteCode: string; inviteUrl: string }>(`/api/groups/${groupId}/invite`, {
        method: "POST",
      });
      setDetail((prev) =>
        prev ? { ...prev, group: { ...prev.group, inviteCode: data.inviteCode, inviteUrl: data.inviteUrl } } : prev,
      );
      setNotice("새 초대 코드가 발급되었습니다. 이전 코드는 더 이상 사용할 수 없습니다.");
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "초대 코드를 재발급하지 못했습니다.");
    } finally {
      setBusyAction(null);
    }
  }

  async function leaveGroup() {
    if (!window.confirm("이 그룹에서 나가시겠습니까?")) return;
    setBusyAction("leave");
    setActionError(null);
    try {
      await apiFetch(`/api/groups/${groupId}/leave`, { method: "POST" });
      router.push("/dashboard");
      router.refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "그룹에서 나가지 못했습니다.");
    } finally {
      setBusyAction(null);
    }
  }

  async function deleteGroup() {
    if (!window.confirm("그룹을 삭제하면 모든 메시지와 위치 기록이 사라집니다. 계속할까요?")) return;
    setBusyAction("delete");
    try {
      await apiFetch(`/api/groups/${groupId}`, { method: "DELETE" });
      router.push("/dashboard");
      router.refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "그룹을 삭제하지 못했습니다.");
    } finally {
      setBusyAction(null);
    }
  }

  async function kickMember(userId: string, nickname: string) {
    if (!window.confirm(`${nickname}님을 그룹에서 내보낼까요?`)) return;
    setBusyAction(`kick:${userId}`);
    try {
      await apiFetch(`/api/groups/${groupId}/members/${userId}`, { method: "DELETE" });
      setMembers((prev) => prev.filter((member) => member.userId !== userId));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "멤버를 내보내지 못했습니다.");
    } finally {
      setBusyAction(null);
    }
  }

  async function changeRole(userId: string, role: "ADMIN" | "MEMBER") {
    setBusyAction(`role:${userId}`);
    try {
      await apiFetch(`/api/groups/${groupId}/members/${userId}`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      });
      mergeMember(userId, { role });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "권한을 변경하지 못했습니다.");
    } finally {
      setBusyAction(null);
    }
  }

  // ---- map markers ---------------------------------------------------------
  const markers = useMemo<MapMarker[]>(() => {
    return members
      .filter((member) => typeof member.latitude === "number" && typeof member.longitude === "number")
      .map((member) => ({
        id: `member-${member.userId}`,
        latitude: member.latitude as number,
        longitude: member.longitude as number,
        color: member.color,
        label: member.isMe ? `${member.nickname} (ME)` : member.nickname,
        kind: member.isMe ? ("self-gps" as const) : ("member" as const),
        popupHtml: `<div style="font-family:ui-monospace,monospace;font-size:11px;line-height:1.75">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px">
            <span style="width:8px;height:8px;border-radius:999px;background:${member.color};box-shadow:0 0 8px ${member.color};display:inline-block"></span>
            <strong style="color:#e2e8f0">${escapeHtml(member.nickname)}</strong>
            <span style="color:#64748b;font-size:9px">${escapeHtml(member.role)}</span>
          </div>
          <div style="color:#94a3b8">${escapeHtml([member.latitude?.toFixed(4) ?? "", member.longitude?.toFixed(4) ?? ""].join(", "))}</div>
          <div style="color:#94a3b8">마지막 갱신: ${escapeHtml(formatRelativeTime(member.lastSeenAt))}</div>
          <div style="color:${member.online ? "#34d399" : "#64748b"}">${member.online ? "● ONLINE" : "○ OFFLINE"}</div>
          <div style="color:${member.sharing ? "#22d3ee" : "#64748b"}">${member.sharing ? "위치 공유 중" : "위치 공유 중지"}</div>
        </div>`,
      }));
  }, [members]);

  const activeCenter = useMemo<[number, number] | null>(() => {
    const mine = members.find((member) => member.isMe && member.latitude !== null);
    if (mine?.latitude != null && mine?.longitude != null) return [mine.longitude, mine.latitude];
    const first = members.find((member) => member.latitude !== null && member.longitude !== null);
    if (first) return [first.longitude as number, first.latitude as number];
    return null;
  }, [members]);

  if (loading) {
    return (
      <>
        <TopBar />
        <div className="grid min-h-[60vh] place-items-center">
          <Spinner label="CONNECTING TO GROUP..." />
        </div>
      </>
    );
  }

  if (loadError || !detail) {
    return (
      <>
        <TopBar />
        <div className="mx-auto mt-16 max-w-lg px-4">
          <Panel title="ACCESS DENIED" corner>
            <p className="text-sm text-slate-300">{loadError ?? "그룹을 찾을 수 없습니다."}</p>
            <Link href="/dashboard" className="btn-primary mt-5 inline-flex">
              대시보드로 돌아가기
            </Link>
          </Panel>
        </div>
      </>
    );
  }

  const shareUrl = `${origin}/join/${detail.group.inviteCode}`;

  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Link href="/dashboard" className="btn-ghost btn-sm">
            ← 대시보드
          </Link>
          <div className="min-w-0">
            <p className="kicker">GROUP OPERATIONS · {detail.group.memberCount} MEMBERS</p>
            <h1 className="truncate font-mono text-lg tracking-[0.08em] text-slate-100 sm:text-xl">
              {detail.group.name}
            </h1>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Badge tone={socketStatus === "online" ? "mint" : socketStatus === "connecting" ? "amber" : "slate"}>
              {socketStatus === "online" ? "REALTIME" : socketStatus === "connecting" ? "LINKING" : "HTTP FALLBACK"}
            </Badge>
            <Badge tone="violet">{myRole}</Badge>
            {canManage && (
              <button type="button" onClick={rotateInvite} disabled={busyAction === "rotate"} className="btn btn-sm">
                {busyAction === "rotate" ? "..." : "코드 재발급"}
              </button>
            )}
            <button type="button" onClick={leaveGroup} disabled={busyAction === "leave"} className="btn btn-sm text-amber">
              나가기
            </button>
            {myRole === "OWNER" && (
              <button type="button" onClick={deleteGroup} disabled={busyAction === "delete"} className="btn btn-sm text-neonSoft">
                삭제
              </button>
            )}
          </div>
        </div>

        {(actionError || notice) && (
          <div className="mb-3 space-y-2">
            {actionError && <ErrorNote>{actionError}</ErrorNote>}
            {notice && (
              <p className="rounded-lg border border-mint/30 bg-mint/5 px-3 py-2 text-[11px] text-mint">{notice}</p>
            )}
          </div>
        )}

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
          <div className="space-y-4">
            <div className="panel overflow-hidden">
              <div className="panel-head">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[9px] tracking-[0.2em] text-neon/80">GEO</span>
                  <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-slate-300">GROUP MAP</h2>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[9px] uppercase tracking-wider text-slate-500">
                    {members.filter((member) => member.sharing).length} SHARING
                  </span>
                  <button
                    type="button"
                    onClick={() => (sharing ? void stopSharing() : startSharing())}
                    className={`btn btn-sm ${sharing ? "border-mint/50 text-mint" : "border-neon/50 text-neonSoft"}`}
                  >
                    {sharing ? "■ 공유 중지" : "▶ 위치 공유"}
                  </button>
                </div>
              </div>
              <GlobalMap
                className="h-[420px] w-full sm:h-[500px] xl:h-[560px]"
                center={activeCenter}
                zoom={13}
                markers={markers}
                fitMarkers
                showScanline
              />
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/60 px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500">UPDATE</span>
                  <select
                    value={intervalSec}
                    onChange={(event) => setIntervalSec(Number(event.target.value))}
                    className="rounded-md border border-line bg-void px-2 py-1 font-mono text-[10px] text-slate-300"
                  >
                    {[5, 10, 15].map((value) => (
                      <option key={value} value={value}>
                        {value}초 간격
                      </option>
                    ))}
                  </select>
                </div>
                <p className="font-mono text-[9px] uppercase tracking-wider text-slate-600">
                  {ownPosition
                    ? `MY FIX ${ownPosition.latitude.toFixed(4)}, ${ownPosition.longitude.toFixed(4)}`
                    : "GEOLOCATION STANDBY"}
                </p>
              </div>
            </div>

            {geoError && (
              <div className="rounded-xl border border-amber/30 bg-amber/5 px-3 py-2 text-[11px] text-amber">{geoError}</div>
            )}

            <Panel
              title="PARTICIPANTS"
              code="MEM"
              action={<span className="font-mono text-[9px] uppercase tracking-wider text-slate-500">나 = 빨간색</span>}
            >
              <ul className="divide-y divide-line/50">
                {members.map((member) => (
                  <li key={member.userId} className="flex flex-wrap items-center gap-3 py-2.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ background: member.color, boxShadow: `0 0 10px ${member.color}` }}
                    />
                    <Avatar nickname={member.nickname} image={member.image} size={26} />
                    <div className="min-w-0">
                      <p className="truncate text-sm text-slate-200">
                        {member.nickname}
                        {member.isMe && <span className="ml-1.5 font-mono text-[9px] text-neonSoft">ME</span>}
                      </p>
                      <p className="font-mono text-[9px] uppercase tracking-wider text-slate-500">
                        {member.latitude != null
                          ? `${member.latitude.toFixed(4)}, ${member.longitude?.toFixed(4)}`
                          : "위치 없음"}{" "}
                        · {formatRelativeTime(member.lastSeenAt)}
                      </p>
                    </div>
                    <div className="ml-auto flex flex-wrap items-center gap-1.5">
                      <Badge tone={member.online ? "mint" : "slate"}>{member.online ? "ONLINE" : "OFFLINE"}</Badge>
                      <Badge tone={member.sharing ? "cyan" : "slate"}>{member.sharing ? "SHARING" : "PAUSED"}</Badge>
                      <Badge tone={ROLE_TONE[member.role]}>{member.role}</Badge>
                      {myRole === "OWNER" && !member.isMe && member.role !== "OWNER" && (
                        <>
                          <button
                            type="button"
                            onClick={() => void changeRole(member.userId, member.role === "ADMIN" ? "MEMBER" : "ADMIN")}
                            disabled={busyAction === `role:${member.userId}`}
                            className="btn btn-sm"
                          >
                            {member.role === "ADMIN" ? "강등" : "관리자 지정"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void kickMember(member.userId, member.nickname)}
                            disabled={busyAction === `kick:${member.userId}`}
                            className="btn btn-sm text-neonSoft"
                          >
                            내보내기
                          </button>
                        </>
                      )}
                      {myRole === "ADMIN" && !member.isMe && member.role === "MEMBER" && (
                        <button
                          type="button"
                          onClick={() => void kickMember(member.userId, member.nickname)}
                          className="btn btn-sm text-neonSoft"
                        >
                          내보내기
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>

          <div className="space-y-4">
            <Panel
              title="GROUP CHAT"
              code="COM"
              bodyClassName="flex h-[520px] flex-col p-0"
              action={
                <span className="font-mono text-[9px] uppercase tracking-wider text-slate-500">
                  {messages.length} MSG
                </span>
              }
            >
              <div className="flex-1 space-y-2.5 overflow-y-auto px-4 py-4">
                {messages.length === 0 && <EmptyState title="아직 메시지가 없습니다" hint="첫 메시지를 보내 보세요." />}
                {messages.map((message) => {
                  if (message.kind === "SYSTEM") {
                    return (
                      <p key={message.id} className="py-1 text-center font-mono text-[10px] tracking-wide text-slate-500">
                        — {message.content} —
                      </p>
                    );
                  }
                  const isMine = message.userId === myId;
                  const author = members.find((member) => member.userId === message.userId);
                  return (
                    <div key={message.id} className={`flex ${isMine ? "justify-end" : "justify-start"}`}>
                      <div className={`max-w-[85%] ${isMine ? "text-right" : "text-left"}`}>
                        <p className="mb-0.5 font-mono text-[9px] uppercase tracking-wider text-slate-500">
                          <span style={{ color: author?.color ?? "#94a3b8" }}>{message.nickname}</span> · {timeOnly(message.createdAt)}
                        </p>
                        <div
                          className={`inline-block whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-[13px] leading-relaxed ${
                            isMine
                              ? "rounded-br-sm border border-neon/40 bg-neon/15 text-slate-100"
                              : "rounded-bl-sm border border-line bg-deck2 text-slate-200"
                          }`}
                        >
                          {message.content}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {typingUser && (
                  <p className="font-mono text-[10px] text-slate-500">{typingUser}님이 입력 중···</p>
                )}
                <div ref={chatEndRef} />
              </div>

              <div className="border-t border-line/60 p-3">
                <div className="mb-2 flex flex-wrap gap-1">
                  {EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => handleTyping(draft + emoji)}
                      className="rounded px-1.5 py-0.5 text-base transition hover:bg-white/10"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
                <form onSubmit={sendMessage} className="flex gap-2">
                  <input
                    value={draft}
                    onChange={(event) => handleTyping(event.target.value)}
                    placeholder="메시지 입력..."
                    className="input"
                    maxLength={1000}
                  />
                  <button type="submit" disabled={sending || draft.trim().length === 0} className="btn-primary px-4">
                    {sending ? "···" : "전송"}
                  </button>
                </form>
              </div>
            </Panel>

            <Panel title="INVITE" code="GIP">
              <p className="kicker">INVITE CODE</p>
              <div className="mt-2 flex items-center gap-2">
                <code className="flex-1 rounded-lg border border-neon/30 bg-neon/5 px-3 py-2 text-center font-mono text-sm tracking-[0.18em] text-neonSoft">
                  {detail.group.inviteCode}
                </code>
                <CopyButton value={detail.group.inviteCode} label="코드" className="btn btn-sm" />
              </div>
              <p className="kicker mt-4">INVITE LINK</p>
              <div className="mt-2 flex items-center gap-2">
                <input readOnly value={shareUrl} className="input text-[10px]" />
                <CopyButton value={shareUrl} label="링크" className="btn btn-sm" />
              </div>
              <p className="mt-3 text-[10px] leading-relaxed text-slate-500">
                초대 링크를 공유하면 상대가 로그인 후 바로 그룹에 참여할 수 있습니다. 코드를 재발급하면 이전 코드는
                무효화됩니다.
              </p>
            </Panel>
          </div>
        </div>
      </main>
    </>
  );
}
