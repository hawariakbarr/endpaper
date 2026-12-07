import fs from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";

export interface OutboundEmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export type EmailTransport = (
  message: OutboundEmailMessage
) => Promise<void> | void;

let testEmailTransport: EmailTransport | null = null;

/**
 * Sets an in-memory or custom email transport for automated tests.
 * Pass `null` to restore normal environment-based delivery.
 */
export function setEmailTransportForTests(
  transport: EmailTransport | null
): void {
  testEmailTransport = transport;
}

/**
 * Creates a lightweight in-memory capture helper for route integration tests.
 */
export function createInMemoryEmailCapture() {
  const messages: OutboundEmailMessage[] = [];
  const transport: EmailTransport = (message) => {
    messages.push(message);
  };
  return {
    messages,
    transport,
    clear: () => {
      messages.length = 0;
    }
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Resolves the canonical public origin for email links, preferring `APP_URL`
 * when configured and falling back to the incoming request origin.
 */
export function resolveAppOrigin(request: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwardedHost) {
    const proto = forwardedProto || "https";
    return `${proto}://${forwardedHost}`.replace(/\/+$/, "");
  }
  try {
    return new URL(request.url).origin;
  } catch {
    return "http://localhost:3000";
  }
}

/**
 * Sends a transactional email using:
 * 1. Test transport seam (when set via `setEmailTransportForTests`)
 * 2. Resend HTTP API (`RESEND_API_KEY` + `EMAIL_FROM`)
 * 3. SMTP via nodemailer (`SMTP_HOST`)
 * 4. Local dev console fallback (or explicit error in production)
 */
export async function sendEmail(message: OutboundEmailMessage): Promise<void> {
  if (testEmailTransport) {
    await testEmailTransport(message);
    return;
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  const emailFrom = process.env.EMAIL_FROM?.trim();

  if (resendApiKey && emailFrom) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: emailFrom,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text
      })
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `Resend email delivery failed (${response.status}): ${detail || response.statusText}`
      );
    }
    return;
  }

  const smtpHost = process.env.SMTP_HOST?.trim();
  if (smtpHost) {
    const port = Number(process.env.SMTP_PORT || "587");
    const secure = process.env.SMTP_SECURE === "true" || port === 465;
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.trim();
    const fromAddress = emailFrom || smtpUser || "noreply@localhost";

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number.isFinite(port) && port > 0 ? port : 587,
      secure,
      auth: smtpUser ? { user: smtpUser, pass: smtpPass || "" } : undefined
    });

    await transporter.sendMail({
      from: fromAddress,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text
    });
    return;
  }

  const captureFile = process.env.EMAIL_CAPTURE_FILE?.trim();
  if (captureFile) {
    fs.mkdirSync(path.dirname(captureFile), { recursive: true });
    fs.appendFileSync(
      captureFile,
      `${JSON.stringify({ ...message, capturedAt: new Date().toISOString() })}\n`,
      "utf8"
    );
    return;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Email transport is not configured. Set RESEND_API_KEY and EMAIL_FROM, or SMTP_HOST."
    );
  }

  console.info(
    `[email:dev] To: ${message.to} | Subject: ${message.subject}\n${message.text}`
  );
}

/**
 * Sends a 24-hour single-use email verification link to a newly registered user.
 */
export async function sendVerificationEmail(input: {
  to: string;
  displayName?: string | null;
  verificationUrl: string;
}): Promise<void> {
  const greetingName = input.displayName?.trim() || "Reader";
  const safeName = escapeHtml(greetingName);
  const safeUrl = escapeHtml(input.verificationUrl);

  const subject = "Verify your email — Endpaper";
  const text = [
    `Hello ${greetingName},`,
    "",
    "Welcome to Endpaper. Please verify your email address to open your private bookshelf:",
    input.verificationUrl,
    "",
    "This link expires in 24 hours and can only be used once.",
    "If you did not create an account, you can safely ignore this message."
  ].join("\n");

  const html = [
    `<div style="font-family: Georgia, serif; color: #1F1E1B; max-width: 520px; margin: 0 auto; padding: 24px;">`,
    `<p style="font-size: 16px; line-height: 1.5;">Hello ${safeName},</p>`,
    `<p style="font-size: 15px; line-height: 1.6;">Welcome to Endpaper. Click below to verify your email address and open your private bookshelf:</p>`,
    `<p style="margin: 24px 0;"><a href="${safeUrl}" style="display: inline-block; background: #1F1E1B; color: #FAF8F3; text-decoration: none; padding: 12px 20px; border-radius: 6px; font-family: sans-serif; font-size: 14px;">Verify email address</a></p>`,
    `<p style="font-size: 13px; color: #6B665E; line-height: 1.5;">Or paste this link into your browser:<br /><a href="${safeUrl}" style="color: #263B59;">${safeUrl}</a></p>`,
    `<p style="font-size: 12px; color: #6B665E;">This link expires in 24 hours and can only be used once.</p>`,
    `</div>`
  ].join("");

  await sendEmail({
    to: input.to,
    subject,
    html,
    text
  });
}

/**
 * Sends a 1-hour single-use password reset link to an existing user.
 */
export async function sendPasswordResetEmail(input: {
  to: string;
  displayName?: string | null;
  resetUrl: string;
}): Promise<void> {
  const greetingName = input.displayName?.trim() || "Reader";
  const safeName = escapeHtml(greetingName);
  const safeUrl = escapeHtml(input.resetUrl);

  const subject = "Reset your password — Endpaper";
  const text = [
    `Hello ${greetingName},`,
    "",
    "We received a request to reset your Endpaper password. Use the link below to choose a new password:",
    input.resetUrl,
    "",
    "This link expires in 1 hour and can only be used once.",
    "If you did not request a password reset, you can safely ignore this message."
  ].join("\n");

  const html = [
    `<div style="font-family: Georgia, serif; color: #1F1E1B; max-width: 520px; margin: 0 auto; padding: 24px;">`,
    `<p style="font-size: 16px; line-height: 1.5;">Hello ${safeName},</p>`,
    `<p style="font-size: 15px; line-height: 1.6;">We received a request to reset your Endpaper password. Click below to choose a new password:</p>`,
    `<p style="margin: 24px 0;"><a href="${safeUrl}" style="display: inline-block; background: #1F1E1B; color: #FAF8F3; text-decoration: none; padding: 12px 20px; border-radius: 6px; font-family: sans-serif; font-size: 14px;">Reset password</a></p>`,
    `<p style="font-size: 13px; color: #6B665E; line-height: 1.5;">Or paste this link into your browser:<br /><a href="${safeUrl}" style="color: #263B59;">${safeUrl}</a></p>`,
    `<p style="font-size: 12px; color: #6B665E;">This link expires in 1 hour and can only be used once.</p>`,
    `</div>`
  ].join("");

  await sendEmail({
    to: input.to,
    subject,
    html,
    text
  });
}
