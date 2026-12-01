/**
 * Server-side network intelligence for one IP (v3.1.0).
 *
 * These checks only talk *to* the address in the ordinary way a client would:
 * a reverse DNS query and one TCP handshake to port 443. Nothing is scanned,
 * probed for services, or used to reveal a visitor behind a VPN — the service
 * reports what the public network says and stops there.
 */

import { promises as dns } from "node:dns";
import net from "node:net";

export interface LatencyMeasurement {
  latencyMs: number | null;
  target: string;
}

/** PTR lookup with a hard timeout (some resolvers hang on dead addresses). */
export async function reverseDns(ip: string, timeoutMs = 2500): Promise<string | null> {
  try {
    const names = await Promise.race([
      dns.reverse(ip),
      new Promise<string[]>((resolve) => setTimeout(() => resolve([]), timeoutMs)),
    ]);
    const first = names.find((name) => typeof name === "string" && name.length > 0);
    return first ?? null;
  } catch {
    return null;
  }
}

/**
 * Measures one TCP handshake (SYN → SYN/ACK) to `port`.
 * A refused connection still proves reachability, so it is reported with the
 * measured time rather than as a failure.
 */
export function tcpLatency(ip: string, port = 443, timeoutMs = 1800): Promise<LatencyMeasurement> {
  return new Promise((resolve) => {
    const started = performance.now();
    let settled = false;
    const socket = new net.Socket();
    const done = (latencyMs: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ latencyMs: latencyMs == null ? null : Math.max(0, Math.round(latencyMs)), target: `tcp/${port}` });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(performance.now() - started));
    socket.once("timeout", () => done(null));
    socket.once("error", (error: NodeJS.ErrnoException) => {
      // ECONNREFUSED means the host answered; the round trip is still real.
      if (error.code === "ECONNREFUSED") done(performance.now() - started);
      else done(null);
    });
    try {
      socket.connect({ host: ip, port });
    } catch {
      done(null);
    }
  });
}
