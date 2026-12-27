"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toggleClientPortalAccess = toggleClientPortalAccess;
exports.sendClientPortalInvite = sendClientPortalInvite;
exports.listClientPortalAuditLogs = listClientPortalAuditLogs;
exports.getClientPortalAuditLogsByClient = getClientPortalAuditLogsByClient;
const container_1 = require("../di/container");
const orgEmailDispatcher_1 = require("../utils/orgEmailDispatcher");
const myoperator_1 = require("../integrations/whatsapp/myoperator");
const clientPortalAudit_1 = require("../utils/clientPortalAudit");
async function resolveOrgPrisma(req) {
    const maybe = req.orgPrisma;
    if (maybe)
        return maybe;
    const orgId = req.user?.orgId;
    if (!orgId)
        throw new Error("Organization ID required");
    return (await (0, container_1.getOrgPrisma)(orgId));
}
function slugifyOrgName(raw) {
    return String(raw || "")
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}
/**
 * PATCH /api/client/:id/portal-access
 * Body: { portalEnabled: boolean }
 */
async function toggleClientPortalAccess(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const adminUserId = req.user?.id;
        const { id } = req.params;
        const { portalEnabled } = req.body || {};
        if (typeof portalEnabled !== "boolean") {
            return res.status(400).json({
                ok: false,
                message: "portalEnabled (boolean) is required",
            });
        }
        const existing = await prisma.client.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ ok: false, message: "Client not found" });
        }
        const updated = await prisma.client.update({
            where: { id },
            data: { portalEnabled },
            select: {
                id: true,
                name: true,
                email: true,
                mobile: true,
                portalEnabled: true,
                portalLastLoginAt: true,
            },
        });
        await (0, clientPortalAudit_1.logClientPortalActivity)(prisma, {
            clientId: id,
            action: portalEnabled ? "PORTAL_ACCESS_ENABLED" : "PORTAL_ACCESS_DISABLED",
            resourceType: "PORTAL_ACCESS",
            details: { adminUserId, portalEnabled },
            req,
        });
        return res.json({ ok: true, client: updated });
    }
    catch (err) {
        console.error("toggleClientPortalAccess error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to update portal access",
        });
    }
}
/**
 * POST /api/client/:id/portal-invite
 * Body: { sendEmail?: boolean, sendWhatsapp?: boolean }
 */
async function sendClientPortalInvite(req, res) {
    try {
        const orgId = req.user?.orgId;
        const adminUserId = req.user?.id;
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const { sendEmail = true, sendWhatsapp = false } = req.body || {};
        const client = await prisma.client.findUnique({ where: { id } });
        if (!client) {
            return res.status(404).json({ ok: false, message: "Client not found" });
        }
        if (client.status !== "ACTIVE") {
            return res.status(400).json({
                ok: false,
                message: "Cannot invite an inactive client",
            });
        }
        // Ensure portal access is enabled when sending an invite
        if (!client.portalEnabled) {
            await prisma.client.update({
                where: { id },
                data: { portalEnabled: true },
            });
        }
        const corePrisma = (0, container_1.getCorePrisma)();
        const org = await corePrisma.organization.findUnique({
            where: { id: orgId },
            select: { id: true, name: true, dbName: true },
        });
        const orgSlug = org?.dbName || slugifyOrgName(org?.name || "") || orgId;
        const portalBase = (process.env.CLIENT_PORTAL_BASE_URL ||
            process.env.WEB_ORIGIN?.split(",")[0]?.trim() ||
            "https://portal.taskbizz.com").replace(/\/+$/, "");
        const portalUrl = `${portalBase}/c/${orgSlug}/login`;
        let emailSent = false;
        if (sendEmail && client.email) {
            await (0, orgEmailDispatcher_1.sendOrgEmail)(prisma, {
                to: client.email,
                subject: `You're invited to the ${org?.name || "TaskBizz"} Client Portal`,
                text: `Hello ${client.name},\n\n${org?.name || "Your firm"} has enabled Client Portal access for you.\n\nSign in using your registered email (${client.email}) via OTP at:\n${portalUrl}\n\nThank you!`,
                html: `
          <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #111827;">
            <h2 style="color: #1E3A8A;">${org?.name || "TaskBizz"} — Client Portal</h2>
            <p>Hello <strong>${client.name}</strong>,</p>
            <p>Your Client Portal access is ready. You can track your tasks, upload documents, and view/download invoices anytime.</p>
            <p style="margin: 20px 0;">
              <a href="${portalUrl}" style="background:#2563eb;color:#ffffff;padding:12px 22px;text-decoration:none;border-radius:6px;font-weight:bold;display:inline-block;">
                Open Client Portal
              </a>
            </p>
            <p style="font-size: 13px; color: #4B5563;">
              Sign in using your registered email (<strong>${client.email}</strong>) with a one-time OTP.<br/>
              Portal URL: <a href="${portalUrl}">${portalUrl}</a>
            </p>
          </div>
        `,
            });
            emailSent = true;
        }
        let whatsappResult = null;
        if (sendWhatsapp && client.mobile) {
            whatsappResult = await (0, myoperator_1.sendTaskBizzServiceUpdate)({
                phone: client.mobile,
                organizationName: org?.name || "TaskBizz",
                clientName: client.name,
                work: `Client Portal Access (${portalUrl})`,
                dueDate: new Date().toLocaleDateString("en-IN"),
                assignedTo: org?.name || "Team",
                status: "ACTIVE",
                refId: `INVITE-${client.id}`,
                orgPrisma: prisma,
                clientId: client.id,
                userId: adminUserId,
            });
        }
        await (0, clientPortalAudit_1.logClientPortalActivity)(prisma, {
            clientId: id,
            action: "PORTAL_INVITE_SENT",
            resourceType: "PORTAL_ACCESS",
            details: {
                adminUserId,
                portalUrl,
                emailSent,
                whatsappSent: Boolean(whatsappResult?.success),
            },
            req,
        });
        return res.json({
            ok: true,
            portalUrl,
            emailSent,
            whatsappResult,
        });
    }
    catch (err) {
        console.error("sendClientPortalInvite error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to send portal invite",
        });
    }
}
/**
 * GET /api/client/portal/audit-logs
 * Query: ?clientId=&action=&from=&to=&page=1&limit=30
 */
async function listClientPortalAuditLogs(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const { clientId, action, from, to, page = "1", limit = "30", } = req.query;
        const pageNum = Math.max(1, parseInt(page || "1", 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit || "30", 10) || 30));
        const skip = (pageNum - 1) * limitNum;
        const where = {};
        if (clientId)
            where.clientId = clientId;
        if (action)
            where.action = action;
        if (from || to) {
            where.createdAt = {};
            if (from)
                where.createdAt.gte = new Date(from);
            if (to)
                where.createdAt.lte = new Date(to);
        }
        const [total, logs] = await Promise.all([
            prisma.clientPortalAuditLog.count({ where }),
            prisma.clientPortalAuditLog.findMany({
                where,
                orderBy: { createdAt: "desc" },
                skip,
                take: limitNum,
                include: {
                    client: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                            mobile: true,
                            portalEnabled: true,
                            portalLastLoginAt: true,
                        },
                    },
                },
            }),
        ]);
        return res.json({
            ok: true,
            page: pageNum,
            limit: limitNum,
            total,
            totalPages: Math.ceil(total / limitNum),
            logs,
        });
    }
    catch (err) {
        console.error("listClientPortalAuditLogs error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to fetch client portal audit logs",
        });
    }
}
/**
 * GET /api/client/:id/portal-audit-logs
 */
async function getClientPortalAuditLogsByClient(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const pageNum = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(String(req.query.limit || "30"), 10) || 30));
        const skip = (pageNum - 1) * limitNum;
        const client = await prisma.client.findUnique({
            where: { id },
            select: {
                id: true,
                name: true,
                email: true,
                mobile: true,
                portalEnabled: true,
                portalLastLoginAt: true,
            },
        });
        if (!client) {
            return res.status(404).json({ ok: false, message: "Client not found" });
        }
        const [total, logs] = await Promise.all([
            prisma.clientPortalAuditLog.count({ where: { clientId: id } }),
            prisma.clientPortalAuditLog.findMany({
                where: { clientId: id },
                orderBy: { createdAt: "desc" },
                skip,
                take: limitNum,
            }),
        ]);
        return res.json({
            ok: true,
            client,
            page: pageNum,
            limit: limitNum,
            total,
            totalPages: Math.ceil(total / limitNum),
            logs,
        });
    }
    catch (err) {
        console.error("getClientPortalAuditLogsByClient error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to fetch client audit logs",
        });
    }
}
