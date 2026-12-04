import nodemailer from "nodemailer";
import { config } from "../config";
import { AppError } from "../lib/errors";

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export function mailerConfigured(): boolean {
  return Boolean(config.smtpHost && config.smtpUser && config.smtpPass && config.smtpFrom && config.requestEmailTo);
}

/** Describes what is missing without ever exposing a secret value. */
export function mailerSetupHint(): string {
  const missing: string[] = [];
  if (!config.smtpHost) missing.push("SMTP_HOST");
  if (!config.smtpUser) missing.push("SMTP_USER");
  if (!config.smtpPass) missing.push("SMTP_PASS");
  if (!config.smtpFrom) missing.push("SMTP_FROM");
  if (!config.requestEmailTo) missing.push("REQUEST_EMAIL_TO");
  return missing.length ? `Email is not configured. Set ${missing.join(", ")} in .env and restart the server.` : "";
}

/** Sends one message to the fixed REQUEST_EMAIL_TO address. */
export async function sendToConfiguredRecipient(message: {
  subject: string;
  text: string;
  attachments?: MailAttachment[];
}): Promise<{ messageId: string; to: string }> {
  if (!mailerConfigured()) {
    throw new AppError(503, "provider_unavailable", mailerSetupHint());
  }
  const transport = nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpSecure,
    auth: { user: config.smtpUser, pass: config.smtpPass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });
  try {
    const info = await transport.sendMail({
      from: config.smtpFrom,
      to: config.requestEmailTo,
      subject: message.subject,
      text: message.text,
      attachments: message.attachments,
    });
    return { messageId: info.messageId, to: config.requestEmailTo };
  } catch (error) {
    const code = (error as { code?: string }).code;
    // Never echo the raw error: it can contain the SMTP username or server banner.
    throw new AppError(
      502,
      "provider_unavailable",
      code === "EAUTH"
        ? "The mail server rejected the SMTP login. Check SMTP_USER and SMTP_PASS (Gmail needs an app password)."
        : `The email could not be sent${code ? ` (${code})` : ""}. Check the SMTP settings and network access.`,
    );
  } finally {
    transport.close();
  }
}
