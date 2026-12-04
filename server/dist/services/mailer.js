"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.mailerConfigured = mailerConfigured;
exports.mailerSetupHint = mailerSetupHint;
exports.sendToConfiguredRecipient = sendToConfiguredRecipient;
const nodemailer_1 = __importDefault(require("nodemailer"));
const config_1 = require("../config");
const errors_1 = require("../lib/errors");
function mailerConfigured() {
    return Boolean(config_1.config.smtpHost && config_1.config.smtpUser && config_1.config.smtpPass && config_1.config.smtpFrom && config_1.config.requestEmailTo);
}
/** Describes what is missing without ever exposing a secret value. */
function mailerSetupHint() {
    const missing = [];
    if (!config_1.config.smtpHost)
        missing.push("SMTP_HOST");
    if (!config_1.config.smtpUser)
        missing.push("SMTP_USER");
    if (!config_1.config.smtpPass)
        missing.push("SMTP_PASS");
    if (!config_1.config.smtpFrom)
        missing.push("SMTP_FROM");
    if (!config_1.config.requestEmailTo)
        missing.push("REQUEST_EMAIL_TO");
    return missing.length ? `Email is not configured. Set ${missing.join(", ")} in .env and restart the server.` : "";
}
/** Sends one message to the fixed REQUEST_EMAIL_TO address. */
async function sendToConfiguredRecipient(message) {
    if (!mailerConfigured()) {
        throw new errors_1.AppError(503, "provider_unavailable", mailerSetupHint());
    }
    const transport = nodemailer_1.default.createTransport({
        host: config_1.config.smtpHost,
        port: config_1.config.smtpPort,
        secure: config_1.config.smtpSecure,
        auth: { user: config_1.config.smtpUser, pass: config_1.config.smtpPass },
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 60_000,
    });
    try {
        const info = await transport.sendMail({
            from: config_1.config.smtpFrom,
            to: config_1.config.requestEmailTo,
            subject: message.subject,
            text: message.text,
            attachments: message.attachments,
        });
        return { messageId: info.messageId, to: config_1.config.requestEmailTo };
    }
    catch (error) {
        const code = error.code;
        // Never echo the raw error: it can contain the SMTP username or server banner.
        throw new errors_1.AppError(502, "provider_unavailable", code === "EAUTH"
            ? "The mail server rejected the SMTP login. Check SMTP_USER and SMTP_PASS (Gmail needs an app password)."
            : `The email could not be sent${code ? ` (${code})` : ""}. Check the SMTP settings and network access.`);
    }
    finally {
        transport.close();
    }
}
//# sourceMappingURL=mailer.js.map