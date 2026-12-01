/**
 * Dual-stack public IP probe (browser side).
 *
 * api4.ipify.org answers over IPv4 only, api64.ipify.org prefers IPv6 and falls
 * back to IPv4. Both are measured with a hard timeout so a blocked CDN or a
 * captive portal can never leave the UI spinning.
 */

export interface ProbeResult {
  family: 4 | 6;
  ip: string | null;
  ms: number | null;
  ok: boolean;
  error: string | null;
}

export interface DualStackProbe {
  v4: ProbeResult;
  v6: ProbeResult;
  timeoutMs: number;
  finishedAt: number;
}

const PROBE_TIMEOUT_MS = 6000;

async function probeOne(url: string, family: 4 | 6, timeoutMs: number): Promise<ProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: { accept: "application/json" },
      mode: "cors",
    });
    const ms = Math.round(performance.now() - started);
    if (!response.ok) {
      return { family, ip: null, ms, ok: false, error: `HTTP ${response.status}` };
    }
    const payload = (await response.json().catch(() => null)) as { ip?: string } | null;
    const ip = typeof payload?.ip === "string" ? payload.ip.trim() : null;
    if (!ip) return { family, ip: null, ms, ok: false, error: "빈 응답" };
    return { family, ip, ms, ok: true, error: null };
  } catch (error) {
    const ms = Math.round(performance.now() - started);
    const aborted = error instanceof DOMException && error.name === "AbortError";
    return {
      family,
      ip: null,
      ms,
      ok: false,
      error: aborted ? `timeout ${Math.round(timeoutMs / 1000)}s` : "네트워크 오류",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeDualStack(timeoutMs = PROBE_TIMEOUT_MS): Promise<DualStackProbe> {
  const [v4, v6] = await Promise.all([
    probeOne("https://api4.ipify.org?format=json", 4, timeoutMs),
    probeOne("https://api64.ipify.org?format=json", 6, timeoutMs),
  ]);
  return { v4, v6, timeoutMs, finishedAt: Date.now() };
}
