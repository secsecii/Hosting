import { NextResponse } from "next/server";
import { ZodError } from "zod";

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, message: string, code = "ERROR", details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json({ ok: true, data }, init);
}

export function fail(status: number, message: string, code = "ERROR", details?: unknown) {
  return NextResponse.json({ ok: false, error: { code, message, details } }, { status });
}

export async function parseJson<T>(request: Request, schema: { parse: (v: unknown) => T }): Promise<T> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError(400, "요청 본문이 올바른 JSON이 아닙니다.", "INVALID_JSON");
  }
  try {
    return schema.parse(body);
  } catch (error) {
    if (error instanceof ZodError) {
      throw new ApiError(422, "입력값이 올바르지 않습니다.", "VALIDATION_ERROR", error.flatten());
    }
    throw error;
  }
}

/** Turns a thrown error into an API response. Unknown errors are logged by the caller wrapper. */
export function toErrorResponse(error: unknown) {
  if (error instanceof ApiError) {
    return fail(error.status, error.message, error.code, error.details);
  }
  if (error instanceof ZodError) {
    return fail(422, "입력값이 올바르지 않습니다.", "VALIDATION_ERROR", error.flatten());
  }
  const message = process.env.NODE_ENV === "production" ? "서버 내부 오류가 발생했습니다." : String(error);
  return fail(500, message, "INTERNAL_ERROR");
}
