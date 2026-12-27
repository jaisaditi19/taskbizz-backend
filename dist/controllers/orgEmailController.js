"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getOrgEmailSettings = getOrgEmailSettings;
exports.upsertOrgEmailSettings = upsertOrgEmailSettings;
exports.testOrgEmailSettings = testOrgEmailSettings;
exports.deleteOrgEmailSettings = deleteOrgEmailSettings;
const nodemailer_1 = __importDefault(require("nodemailer"));
const container_1 = require("../di/container");
const cryptoUtils_1 = require("../utils/cryptoUtils");
const inboxSyncCron_1 = require("../jobs/inboxSyncCron");
async function resolveOrgPrisma(req) {
    const maybe = req.orgPrisma;
    if (maybe)
        return maybe;
    const orgId = req.user?.orgId;
    if (!orgId)
        throw new Error("Organization ID required");
    return (await (0, container_1.getOrgPrisma)(orgId));
}
const PROVIDER_PRESETS = {
    GMAIL: {
        smtpHost: "smtp.gmail.com",
        smtpPort: 465,
        smtpSecure: true,
        imapHost: "imap.gmail.com",
        imapPort: 993,
        imapSecure: true,
    },
    ZOHO: {
        smtpHost: "smtp.zoho.in",
        smtpPort: 465,
        smtpSecure: true,
        imapHost: "imap.zoho.in",
        imapPort: 993,
        imapSecure: true,
    },
    OUTLOOK: {
        smtpHost: "smtp.office365.com",
        smtpPort: 587,
        smtpSecure: false,
        imapHost: "outlook.office365.com",
        imapPort: 993,
        imapSecure: true,
    },
};
function sanitizeConfig(cfg) {
    if (!cfg)
        return null;
    const { smtpPassEncrypted, ...rest } = cfg;
    return {
        ...rest,
        hasPassword: Boolean(smtpPassEncrypted),
    };
}
function hasEmailAddonAccess(req, existingConfig) {
    const planEnabled = req.subscriptionCtx?.plan?.features?.features?.emailIntegration === true;
    const addonEnabled = existingConfig?.addonEnabled === true;
    return planEnabled || addonEnabled;
}
/**
 * GET /api/org/email-settings
 */
async function getOrgEmailSettings(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const config = await prisma.orgEmailConfig.findFirst();
        const unlocked = hasEmailAddonAccess(req, config);
        if (!unlocked) {
            return res.json({
                ok: true,
                locked: true,
                addonRequired: true,
                message: "Custom Email Integration is an add-on feature.",
                config: null,
                presets: PROVIDER_PRESETS,
            });
        }
        return res.json({
            ok: true,
            locked: false,
            addonRequired: false,
            config: sanitizeConfig(config),
            presets: PROVIDER_PRESETS,
        });
    }
    catch (err) {
        console.error("getOrgEmailSettings error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to load email settings",
        });
    }
}
/**
 * PUT /api/org/email-settings
 */
async function upsertOrgEmailSettings(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const existing = await prisma.orgEmailConfig.findFirst();
        if (!hasEmailAddonAccess(req, existing)) {
            return res.status(403).json({
                ok: false,
                code: "EMAIL_ADDON_REQUIRED",
                message: "Custom Email Integration is locked and available as an add-on. Contact support to unlock it.",
            });
        }
        const { isEnabled = true, provider = "CUSTOM_SMTP", fromName, fromEmail, replyTo, smtpHost, smtpPort, smtpSecure, smtpUser, smtpPass, imapEnabled, imapHost, imapPort, imapSecure, } = req.body || {};
        if (!fromName || !fromEmail || !smtpUser) {
            return res.status(400).json({
                ok: false,
                message: "fromName, fromEmail, and smtpUser are required",
            });
        }
        const preset = PROVIDER_PRESETS[String(provider).toUpperCase()];
        const resolvedHost = smtpHost || preset?.smtpHost;
        const resolvedPort = smtpPort != null ? Number(smtpPort) : preset?.smtpPort ?? 465;
        // Port 465 uses implicit SSL (secure: true); port 587/2525 uses STARTTLS (secure: false)
        const resolvedSecure = resolvedPort === 465
            ? true
            : resolvedPort === 587 || resolvedPort === 2525 || resolvedPort === 25
                ? false
                : smtpSecure !== undefined
                    ? Boolean(smtpSecure)
                    : preset?.smtpSecure ?? false;
        if (!resolvedHost) {
            return res.status(400).json({
                ok: false,
                message: "smtpHost is required for CUSTOM_SMTP",
            });
        }
        if (!existing && !smtpPass) {
            return res.status(400).json({
                ok: false,
                message: "smtpPass is required when setting up email for the first time",
            });
        }
        const encryptedPass = smtpPass
            ? (0, cryptoUtils_1.encryptSecret)(String(smtpPass))
            : existing.smtpPassEncrypted;
        const resolvedImapHost = imapHost !== undefined
            ? imapHost
                ? String(imapHost).trim()
                : null
            : existing?.imapHost ?? preset?.imapHost ?? null;
        const resolvedImapPort = imapPort != null
            ? Number(imapPort)
            : existing?.imapPort ?? preset?.imapPort ?? 993;
        const resolvedImapSecure = imapSecure !== undefined
            ? Boolean(imapSecure)
            : existing?.imapSecure ?? preset?.imapSecure ?? true;
        const data = {
            addonEnabled: existing?.addonEnabled ?? true,
            isEnabled: Boolean(isEnabled),
            provider: String(provider || "CUSTOM_SMTP").toUpperCase(),
            fromName: String(fromName).trim(),
            fromEmail: String(fromEmail).trim(),
            replyTo: replyTo ? String(replyTo).trim() : null,
            smtpHost: String(resolvedHost).trim(),
            smtpPort: resolvedPort,
            smtpSecure: resolvedSecure,
            smtpUser: String(smtpUser).trim(),
            smtpPassEncrypted: encryptedPass,
            imapEnabled: imapEnabled !== undefined
                ? Boolean(imapEnabled)
                : existing?.imapEnabled ?? false,
            imapHost: resolvedImapHost,
            imapPort: resolvedImapPort,
            imapSecure: resolvedImapSecure,
            lastError: null,
        };
        const saved = existing
            ? await prisma.orgEmailConfig.update({
                where: { id: existing.id },
                data,
            })
            : await prisma.orgEmailConfig.create({ data });
        const orgId = req.user?.orgId;
        if (orgId) {
            (0, inboxSyncCron_1.setOrgImapSyncEnabled)(orgId, Boolean(saved.addonEnabled && saved.imapEnabled && saved.imapHost));
        }
        return res.json({
            ok: true,
            message: "Email settings saved",
            config: sanitizeConfig(saved),
        });
    }
    catch (err) {
        console.error("upsertOrgEmailSettings error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to save email settings",
        });
    }
}
/**
 * POST /api/org/email-settings/test
 * Verifies SMTP connection and sends a test email.
 * Can test either unsaved body credentials or the saved config.
 */
async function testOrgEmailSettings(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const saved = await prisma.orgEmailConfig.findFirst();
        if (!hasEmailAddonAccess(req, saved)) {
            return res.status(403).json({
                ok: false,
                code: "EMAIL_ADDON_REQUIRED",
                message: "Custom Email Integration is locked and available as an add-on. Contact support to unlock it.",
            });
        }
        const body = req.body || {};
        const provider = String(body.provider || saved?.provider || "CUSTOM_SMTP").toUpperCase();
        const preset = PROVIDER_PRESETS[provider];
        const smtpHost = body.smtpHost || saved?.smtpHost || preset?.smtpHost;
        const smtpPort = Number(body.smtpPort ?? saved?.smtpPort ?? preset?.smtpPort ?? 465);
        const smtpSecure = smtpPort === 465
            ? true
            : smtpPort === 587 || smtpPort === 2525 || smtpPort === 25
                ? false
                : body.smtpSecure !== undefined
                    ? Boolean(body.smtpSecure)
                    : saved?.smtpSecure ?? preset?.smtpSecure ?? false;
        const smtpUser = body.smtpUser || saved?.smtpUser;
        const fromName = body.fromName || saved?.fromName || "TaskBizz";
        const fromEmail = body.fromEmail || saved?.fromEmail || smtpUser;
        const to = body.to || req.user?.email || fromEmail;
        let smtpPass = body.smtpPass;
        if (!smtpPass && saved?.smtpPassEncrypted) {
            smtpPass = (0, cryptoUtils_1.decryptSecret)(saved.smtpPassEncrypted);
        }
        if (!smtpHost || !smtpUser || !smtpPass || !to) {
            return res.status(400).json({
                ok: false,
                message: "Missing SMTP host, user, password, or recipient email",
            });
        }
        const transporter = nodemailer_1.default.createTransport({
            host: smtpHost,
            port: smtpPort,
            secure: smtpSecure,
            auth: { user: smtpUser, pass: smtpPass },
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 15000,
        });
        await transporter.verify();
        await transporter.sendMail({
            from: `"${String(fromName).replace(/"/g, "")}" <${fromEmail}>`,
            to,
            subject: `Test Email from ${fromName} (TaskBizz)`,
            text: `Your custom SMTP email integration is working properly!\n\nHost: ${smtpHost}:${smtpPort}\nSender: ${fromEmail}`,
            html: `<p>Your custom SMTP email integration is working properly!</p><p><strong>Host:</strong> ${smtpHost}:${smtpPort}<br/><strong>Sender:</strong> ${fromEmail}</p>`,
        });
        if (saved) {
            await prisma.orgEmailConfig.update({
                where: { id: saved.id },
                data: { lastVerifiedAt: new Date(), lastError: null },
            });
        }
        return res.json({
            ok: true,
            message: `SMTP verified and test email sent to ${to}`,
        });
    }
    catch (err) {
        console.error("testOrgEmailSettings error:", err);
        return res.status(400).json({
            ok: false,
            message: err?.message || "SMTP verification failed",
        });
    }
}
/**
 * DELETE /api/org/email-settings
 * Disables/removes custom SMTP and reverts to TaskBizz default MailerSend.
 */
async function deleteOrgEmailSettings(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const existing = await prisma.orgEmailConfig.findFirst();
        if (!hasEmailAddonAccess(req, existing)) {
            return res.status(403).json({
                ok: false,
                code: "EMAIL_ADDON_REQUIRED",
                message: "Custom Email Integration is locked and available as an add-on.",
            });
        }
        if (existing) {
            await prisma.orgEmailConfig.update({
                where: { id: existing.id },
                data: { isEnabled: false, imapEnabled: false },
            });
        }
        const orgId = req.user?.orgId;
        if (orgId)
            (0, inboxSyncCron_1.setOrgImapSyncEnabled)(orgId, false);
        return res.json({
            ok: true,
            message: "Custom email settings removed. Reverted to TaskBizz default.",
        });
    }
    catch (err) {
        console.error("deleteOrgEmailSettings error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to remove email settings",
        });
    }
}
