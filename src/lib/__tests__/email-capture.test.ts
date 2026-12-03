import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendEmail, setEmailTransportForTests } from "@/lib/email";

describe("email transport & local EMAIL_CAPTURE_FILE seam", () => {
  const originalEnv = { ...process.env };
  let tempDir: string;

  beforeEach(() => {
    setEmailTransportForTests(null);
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "email-capture-test-"));
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    delete process.env.SMTP_HOST;
    delete process.env.EMAIL_CAPTURE_FILE;
  });

  afterEach(() => {
    setEmailTransportForTests(null);
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("writes captured emails as JSONL to EMAIL_CAPTURE_FILE when Resend and SMTP are unset", async () => {
    const capturePath = path.join(tempDir, "nested", "emails.jsonl");
    process.env.EMAIL_CAPTURE_FILE = capturePath;

    await sendEmail({
      to: "reader@example.com",
      subject: "Verify your email",
      html: "<p>Verify</p>",
      text: "Verify at http://127.0.0.1:3015/api/auth/verify?token=abc"
    });

    expect(fs.existsSync(capturePath)).toBe(true);
    const lines = fs
      .readFileSync(capturePath, "utf8")
      .trim()
      .split(/\r?\n/);
    expect(lines).toHaveLength(1);

    const parsed = JSON.parse(lines[0]) as {
      to: string;
      subject: string;
      text: string;
      html: string;
      capturedAt: string;
    };
    expect(parsed.to).toBe("reader@example.com");
    expect(parsed.subject).toBe("Verify your email");
    expect(parsed.text).toContain("token=abc");
    expect(parsed.capturedAt).toBeTruthy();
  });

  it("prefers Resend over EMAIL_CAPTURE_FILE when RESEND_API_KEY and EMAIL_FROM are set", async () => {
    const capturePath = path.join(tempDir, "emails.jsonl");
    process.env.EMAIL_CAPTURE_FILE = capturePath;
    process.env.RESEND_API_KEY = "re_test_123";
    process.env.EMAIL_FROM = "noreply@example.com";

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "1" }), { status: 200 }));

    await sendEmail({
      to: "reader@example.com",
      subject: "Test",
      html: "<p>Hi</p>",
      text: "Hi"
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(capturePath)).toBe(false);
  });
});
