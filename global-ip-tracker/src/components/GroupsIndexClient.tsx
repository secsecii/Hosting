"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import TopBar from "@/components/TopBar";
import { Badge, CopyButton, EmptyState, ErrorNote, Panel, Spinner } from "@/components/ui";
import { apiFetch } from "@/lib/client";
import type { GroupSummary } from "@/types";

export default function GroupsIndexClient() {
  const { data: session } = useSession();
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [code, setCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [filter, setFilter] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ groups: GroupSummary[] }>("/api/groups");
      setGroups(data.groups);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "그룹을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
      await apiFetch("/api/groups", {
        method: "POST",
        body: JSON.stringify({ name, description }),
      });
      setName("");
      setDescription("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "그룹을 만들지 못했습니다.");
    } finally {
      setCreating(false);
    }
  }

  async function join(event: React.FormEvent) {
    event.preventDefault();
    setJoining(true);
    setError(null);
    try {
      await apiFetch("/api/groups/join", { method: "POST", body: JSON.stringify({ code }) });
      setCode("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "참여에 실패했습니다.");
    } finally {
      setJoining(false);
    }
  }

  const filtered = groups.filter((group) =>
    filter.trim() ? group.name.toLowerCase().includes(filter.trim().toLowerCase()) : true,
  );

  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1300px] px-4 py-6 sm:px-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker">OPERATION GROUPS</p>
            <h1 className="mt-1.5 font-mono text-xl tracking-[0.12em] text-slate-100 sm:text-2xl">GROUP DIRECTORY</h1>
            <p className="mt-1 text-xs text-slate-500">
              {session?.user?.nickname ?? "OPERATOR"}님의 그룹 {groups.length}개
            </p>
          </div>
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="그룹 검색"
            className="input w-52 py-2 text-xs"
          />
        </div>

        {error && <div className="mb-3"><ErrorNote>{error}</ErrorNote></div>}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div>
            {loading ? (
              <div className="panel grid place-items-center py-16"><Spinner label="LOADING GROUPS..." /></div>
            ) : filtered.length === 0 ? (
              <div className="panel p-6"><EmptyState title="표시할 그룹이 없습니다" hint="새 그룹을 만들거나 초대 코드로 참여하세요." /></div>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {filtered.map((group) => (
                  <li key={group.id} className="panel corner-frame p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="truncate text-sm text-slate-100">{group.name}</h2>
                        <p className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
                          {group.memberCount} MEMBERS · {group.myRole}
                        </p>
                      </div>
                      <Badge tone={group.myRole === "OWNER" ? "red" : group.myRole === "ADMIN" ? "amber" : "slate"}>
                        {group.myRole}
                      </Badge>
                    </div>
                    <p className="mt-2 line-clamp-2 min-h-[32px] text-[11px] text-slate-500">
                      {group.description ?? "설명이 없습니다."}
                    </p>
                    <div className="mt-3 flex items-center gap-1.5">
                      <code className="rounded border border-line/60 bg-void/60 px-2 py-1 font-mono text-[10px] tracking-wider text-slate-300">
                        {group.inviteCode}
                      </code>
                      <CopyButton value={group.inviteCode} label="복사" className="btn-ghost btn-sm" />
                      <Link href={`/groups/${group.id}`} className="btn-primary btn-sm ml-auto">
                        입장 →
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-4">
            <Panel title="CREATE GROUP" code="NEW">
              <form onSubmit={create} className="space-y-2.5">
                <div>
                  <label className="label" htmlFor="group-name">NAME</label>
                  <input
                    id="group-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    className="input"
                    minLength={2}
                    maxLength={40}
                    required
                    placeholder="GLOBAL OPS"
                  />
                </div>
                <div>
                  <label className="label" htmlFor="group-desc">DESCRIPTION</label>
                  <input
                    id="group-desc"
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    className="input"
                    maxLength={160}
                    placeholder="선택 사항"
                  />
                </div>
                <button type="submit" disabled={creating} className="btn-primary w-full py-2.5">
                  {creating ? "CREATING..." : "그룹 만들기"}
                </button>
              </form>
            </Panel>

            <Panel title="JOIN WITH CODE" code="GIP">
              <form onSubmit={join} className="space-y-2.5">
                <input
                  value={code}
                  onChange={(event) => setCode(event.target.value.toUpperCase())}
                  className="input font-mono tracking-[0.16em]"
                  placeholder="GIP-XXXX-XXXX"
                  minLength={6}
                  required
                />
                <button type="submit" disabled={joining} className="btn w-full py-2.5">
                  {joining ? "JOINING..." : "초대 코드로 참여"}
                </button>
              </form>
              <p className="mt-3 text-[10px] leading-relaxed text-slate-500">
                초대 링크(/join/GIP-XXXX-XXXX)를 받았다면 링크를 열기만 하면 됩니다.
              </p>
            </Panel>
          </div>
        </div>
      </main>
    </>
  );
}
