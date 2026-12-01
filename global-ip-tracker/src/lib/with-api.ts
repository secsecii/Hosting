import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { toErrorResponse } from "@/lib/api";
import { getSessionUser } from "@/lib/session";

type RouteParams = Record<string, string>;
type Handler<T extends RouteParams> = (
  request: NextRequest,
  context: { params: T },
) => Promise<NextResponse> | NextResponse;

/**
 * Wraps an App Router handler with:
 *  - unified error responses
 *  - API usage logging (api_logs) and error logging (error_logs)
 *
 * Logging is best-effort: a database hiccup must never turn a good response into a 500.
 */
export function withApi<T extends RouteParams = RouteParams>(endpoint: string, handler: Handler<T>) {
  return async function wrapped(request: NextRequest, context: { params: T }) {
    const started = Date.now();
    let response: NextResponse;
    let userId: string | null = null;

    try {
      const session = await getSessionUser();
      userId = session?.id ?? null;
      response = await handler(request, context);
    } catch (error) {
      response = toErrorResponse(error) as NextResponse;
      void safeLogError(request, endpoint, error, userId);
    }

    const latencyMs = Date.now() - started;
    void safeLogApi(request, endpoint, response.status, latencyMs, userId);
    response.headers.set("x-api-latency-ms", String(latencyMs));
    return response;
  };
}

function clientIpOf(request: NextRequest): string | null {
  const header = request.headers.get("x-forwarded-for") ?? "";
  const first = header.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip") || null;
}

async function safeLogApi(
  request: NextRequest,
  endpoint: string,
  status: number,
  latencyMs: number,
  userId: string | null,
) {
  try {
    await prisma.apiLog.create({
      data: {
        endpoint,
        method: request.method,
        status,
        latencyMs,
        ip: clientIpOf(request),
        userId,
        userAgent: request.headers.get("user-agent")?.slice(0, 280) ?? null,
      },
    });
  } catch {
    // Logging must never break the request path (e.g. database not ready yet).
  }
}

async function safeLogError(
  request: NextRequest,
  endpoint: string,
  error: unknown,
  userId: string | null,
) {
  try {
    const err = error instanceof Error ? error : new Error(String(error));
    await prisma.errorLog.create({
      data: {
        message: err.message.slice(0, 4000),
        stack: err.stack?.slice(0, 8000) ?? null,
        path: endpoint,
        method: request.method,
        userId,
      },
    });
  } catch {
    // ignore
  }
}
