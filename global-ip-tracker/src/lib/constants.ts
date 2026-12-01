/** Shared client/server constants (no Node-only imports here). */

/** Member colors on the group map. Index 0 is reserved for "me" (red). */
export const MEMBER_COLORS = [
  "#ef4444", // me — red
  "#3b82f6", // blue
  "#22c55e", // green
  "#a855f7", // violet
  "#f59e0b", // amber
  "#06b6d4", // cyan
  "#ec4899", // pink
  "#84cc16", // lime
  "#f97316", // orange
  "#8b5cf6", // purple
] as const;

export const ROLE_TONE: Record<string, "slate" | "red" | "amber" | "cyan"> = {
  OWNER: "red",
  ADMIN: "amber",
  MEMBER: "slate",
};
