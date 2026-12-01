import nodemailer, { type Transporter } from "nodemailer";

let cached: Transporter | null = null;

function transporter(): Transporter | null {
  if (cached) return cached;
  const host = process.env.SMTP_HOST;
  if (!host) return null;
  cached = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? "" }
      : undefined,
  });
  return cached;
}

export interface MailResult {
  delivered: boolean;
  previewUrl?: string;
  reason?: string;
}

export async function sendVerificationEmail(to: string, nickname: string, verifyUrl: string): Promise<MailResult> {
  const transport = transporter();
  if (!transport) {
    // Local development: no SMTP configured. The link is printed for the developer.
    // eslint-disable-next-line no-console
    console.info(`[mail:dev] verification for ${to} → ${verifyUrl}`);
    return { delivered: false, previewUrl: verifyUrl, reason: "SMTP_NOT_CONFIGURED" };
  }
  try {
    await transport.sendMail({
      from: process.env.MAIL_FROM ?? "GLOBAL IP TRACKER <no-reply@example.com>",
      to,
      subject: "[GLOBAL IP TRACKER] 이메일 인증을 완료해 주세요",
      text: `${nickname}님, GLOBAL IP TRACKER 가입을 확인하려면 아래 링크를 여세요.\n\n${verifyUrl}\n\n링크는 24시간 동안 유효합니다.`,
      html: `<div style="background:#06090f;color:#e5e7eb;padding:28px;font-family:system-ui,sans-serif">
        <p style="color:#ef4444;letter-spacing:3px;font-size:12px;margin:0 0 12px">GLOBAL IP TRACKER</p>
        <h2 style="margin:0 0 16px">이메일 인증</h2>
        <p>${nickname}님, 아래 버튼을 눌러 가입을 완료하세요. 링크는 24시간 동안 유효합니다.</p>
        <p style="margin:24px 0"><a href="${verifyUrl}" style="background:#ef4444;color:#fff;padding:12px 22px;border-radius:10px;text-decoration:none">이메일 인증하기</a></p>
        <p style="color:#94a3b8;font-size:12px">${verifyUrl}</p>
      </div>`,
    });
    return { delivered: true };
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("[mail] send failed", error);
    return { delivered: false, reason: "SEND_FAILED" };
  }
}
