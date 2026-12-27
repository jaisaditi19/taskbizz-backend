"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendOrgEmail = sendOrgEmail;
// src/utils/orgEmailDispatcher.ts
const nodemailer_1 = __importDefault(require("nodemailer"));
const cryptoUtils_1 = require("./cryptoUtils");
const mailerSend_1 = require("./mailerSend");
/**
 * Sends an email using the organization's custom SMTP config if enabled,
 * and automatically falls back to TaskBizz's default MailerSend if unconfigured or on SMTP failure.
 */
async function sendOrgEmail(orgPrisma, payload) {
    let config = null;
    try {
        if (orgPrisma?.orgEmailConfig) {
            config = await orgPrisma.orgEmailConfig.findFirst();
        }
    }
    catch (err) {
        console.warn("[orgEmailDispatcher] orgEmailConfig lookup failed:", err?.message || err);
        config = null;
    }
    if (config && config.isEnabled && config.addonEnabled) {
        try {
            const password = (0, cryptoUtils_1.decryptSecret)(config.smtpPassEncrypted);
            const port = Number(config.smtpPort) || 465;
            const secure = port === 465
                ? true
                : port === 587 || port === 2525 || port === 25
                    ? false
                    : Boolean(config.smtpSecure);
            const transporter = nodemailer_1.default.createTransport({
                host: config.smtpHost,
                port,
                secure,
                auth: {
                    user: config.smtpUser,
                    pass: password,
                },
                connectionTimeout: 10000,
                greetingTimeout: 10000,
                socketTimeout: 15000,
            });
            const fromHeader = config.fromName
                ? `"${config.fromName.replace(/"/g, "")}" <${config.fromEmail}>`
                : config.fromEmail;
            await transporter.sendMail({
                from: fromHeader,
                to: payload.to,
                replyTo: payload.replyTo || config.replyTo || config.fromEmail,
                inReplyTo: payload.inReplyTo,
                references: payload.references,
                subject: payload.subject,
                text: payload.text,
                html: payload.html,
                attachments: payload.attachments?.map((a) => ({
                    filename: a.filename,
                    content: a.content,
                    contentType: a.contentType,
                })),
            });
            if (config.lastError) {
                await orgPrisma.orgEmailConfig
                    .update({
                    where: { id: config.id },
                    data: { lastError: null, lastVerifiedAt: new Date() },
                })
                    .catch(() => { });
            }
            console.log(`[orgEmailDispatcher] Sent via org_smtp (${config.fromEmail}) -> ${payload.to}`);
            return { provider: "org_smtp" };
        }
        catch (smtpErr) {
            const errMsg = smtpErr?.message || "Org SMTP send failed";
            console.warn("[orgEmailDispatcher] Org SMTP failed, falling back to MailerSend:", errMsg);
            if (config?.id) {
                await orgPrisma.orgEmailConfig
                    .update({
                    where: { id: config.id },
                    data: { lastError: String(errMsg).slice(0, 500) },
                })
                    .catch(() => { });
            }
            console.log(`[orgEmailDispatcher] Falling back to MailerSend (hasConfig=${Boolean(config)}, isEnabled=${Boolean(config?.isEnabled)}, addonEnabled=${Boolean(config?.addonEnabled)}) -> ${payload.to}`);
            await (0, mailerSend_1.sendTaskEmail)({
                to: payload.to,
                subject: payload.subject,
                text: payload.text,
                html: payload.html,
                attachments: payload.attachments,
            });
            return { provider: "mailersend", fallbackReason: errMsg };
        }
    }
    console.log(`[orgEmailDispatcher] Falling back to MailerSend (hasConfig=${Boolean(config)}, isEnabled=${Boolean(config?.isEnabled)}, addonEnabled=${Boolean(config?.addonEnabled)}) -> ${payload.to}`);
    await (0, mailerSend_1.sendTaskEmail)({
        to: payload.to,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
        attachments: payload.attachments,
    });
    return { provider: "mailersend" };
}
