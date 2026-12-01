export class ClientApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code = "ERROR") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string; details?: unknown };
}

export interface ApiFetchOptions {
  /** Hard deadline for the whole request/response cycle. Default 6000 ms. */
  timeoutMs?: number;
}

/**
 * fetch() wrapper for app APIs.
 *
 * Every call is bounded by an AbortController (default 6 s) so a stalled route,
 * a cold database or a dropped mobile connection can never leave a panel stuck
 * on "LOADING..." forever — the caller gets a ClientApiError with code TIMEOUT
 * and can show the retry UI instead.
 */
export async function apiFetch<T>(
  input: string,
  init?: RequestInit,
  options: ApiFetchOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 6000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  // Respect a caller-provided signal as well.
  const external = init?.signal;
  const onExternalAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", onExternalAbort);
  }

  let response: Response;
  try {
    response = await fetch(input, {
      ...init,
      cache: "no-store",
      signal: controller.signal,
      headers: {
        ...(init?.body ? { "content-type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch (error) {
    clearTimeout(timer);
    external?.removeEventListener("abort", onExternalAbort);
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ClientApiError(
        `서버 응답이 ${Math.round(timeoutMs / 1000)}초 안에 오지 않았습니다. 네트워크를 확인한 뒤 다시 시도하세요.`,
        0,
        "TIMEOUT",
      );
    }
    throw new ClientApiError(
      "서버에 연결하지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도하세요.",
      0,
      "NETWORK",
    );
  }

  let json: Envelope<T> | null = null;
  try {
    json = (await response.json()) as Envelope<T>;
  } catch {
    json = null;
  } finally {
    clearTimeout(timer);
    external?.removeEventListener("abort", onExternalAbort);
  }

  if (!response.ok || !json || json.ok === false || json.data === undefined) {
    throw new ClientApiError(
      json?.error?.message ?? `요청을 처리하지 못했습니다. (HTTP ${response.status})`,
      response.status,
      json?.error?.code,
    );
  }
  return json.data;
}

/** fetch() with a hard timeout, for the few auth/join calls that bypass apiFetch. */
export async function fetchWithTimeout(input: string, init?: RequestInit, timeoutMs = 6000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatNumber(value: number): string {
  return value.toLocaleString("ko-KR");
}

export function riskTone(score: number): "mint" | "amber" | "red" {
  if (score >= 60) return "red";
  if (score >= 25) return "amber";
  return "mint";
}

/** Triggers a client-side JSON file download (telemetry export). */
export function downloadJson(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** Downloads any text payload (CSV report, JSON snapshot) with a hard timeout-free flow. */
export function downloadText(filename: string, text: string, mime = "text/csv;charset=utf-8"): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** `2026-12-01T05:04:03.123Z` → `20261201-050403` for file names. */
export function fileStamp(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, "-").replace("T", "-").replace("Z", "");
}
