"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createDocumentRequests = createDocumentRequests;
exports.listDocumentRequests = listDocumentRequests;
exports.reviewDocumentRequest = reviewDocumentRequest;
exports.deleteDocumentRequest = deleteDocumentRequest;
const container_1 = require("../di/container");
const spacesUtils_1 = require("../utils/spacesUtils");
const orgEmailDispatcher_1 = require("../utils/orgEmailDispatcher");
const myoperator_1 = require("../integrations/whatsapp/myoperator");
async function resolveOrgPrisma(req) {
    const maybe = req.orgPrisma;
    if (maybe)
        return maybe;
    const orgId = req.user?.orgId;
    if (!orgId)
        throw new Error("Organization ID required");
    return (await (0, container_1.getOrgPrisma)(orgId));
}
/**
 * POST /api/document-requests
 * Create one or more document request checklist items for a client / task.
 * Body: { clientId?, taskId?, occurrenceId?, title?, description?, dueDate?, items?: [...], notifyClient?: boolean }
 */
async function createDocumentRequests(req, res) {
    try {
        const orgId = req.user?.orgId;
        const staffUserId = req.user?.id;
        const prisma = await resolveOrgPrisma(req);
        const { clientId: rawClientId, taskId: rawTaskId, occurrenceId: rawOccurrenceId, assignedToId: rawAssignedToId, title, description, dueDate, items, notifyClient = false, sendWhatsapp = false, } = req.body || {};
        const inputItems = Array.isArray(items) && items.length > 0
            ? items
            : title
                ? [{ title, description, dueDate }]
                : [];
        if (inputItems.length === 0 || inputItems.some((i) => !String(i.title || "").trim())) {
            return res.status(400).json({
                ok: false,
                message: "Provide at least one document request title (or items[]).",
            });
        }
        // Resolve task / occurrence context
        let resolvedTaskId = rawTaskId || null;
        let resolvedOccurrenceId = rawOccurrenceId || null;
        let resolvedClientId = rawClientId || null;
        let resolvedAssignedToId = rawAssignedToId || null;
        if (resolvedOccurrenceId) {
            const occ = await prisma.taskOccurrence.findUnique({
                where: { id: resolvedOccurrenceId },
                select: { id: true, taskId: true, clientId: true, assignedToId: true },
            });
            if (occ) {
                resolvedTaskId = occ.taskId;
                resolvedClientId = resolvedClientId || occ.clientId;
                resolvedAssignedToId = resolvedAssignedToId || occ.assignedToId;
            }
        }
        else if (resolvedTaskId) {
            const task = await prisma.task.findUnique({
                where: { id: resolvedTaskId },
                select: { id: true, clientId: true, assignedToId: true },
            });
            if (task) {
                resolvedClientId = resolvedClientId || task.clientId;
                resolvedAssignedToId = resolvedAssignedToId || task.assignedToId;
            }
            else {
                // Fallback: maybe caller passed TaskOccurrence.id in taskId
                const occ = await prisma.taskOccurrence.findUnique({
                    where: { id: resolvedTaskId },
                    select: { id: true, taskId: true, clientId: true, assignedToId: true },
                });
                if (occ) {
                    resolvedOccurrenceId = occ.id;
                    resolvedTaskId = occ.taskId;
                    resolvedClientId = resolvedClientId || occ.clientId;
                    resolvedAssignedToId = resolvedAssignedToId || occ.assignedToId;
                }
                else {
                    resolvedTaskId = null;
                }
            }
        }
        if (!resolvedClientId) {
            return res.status(400).json({
                ok: false,
                message: "clientId is required (or task must be linked to a client).",
            });
        }
        const client = await prisma.client.findUnique({
            where: { id: resolvedClientId },
            select: { id: true, name: true, email: true, mobile: true },
        });
        if (!client) {
            return res.status(404).json({ ok: false, message: "Client not found" });
        }
        const created = await prisma.$transaction(inputItems.map((item) => prisma.documentRequest.create({
            data: {
                clientId: resolvedClientId,
                taskId: resolvedTaskId,
                occurrenceId: resolvedOccurrenceId,
                title: String(item.title).trim(),
                description: item.description ? String(item.description).trim() : null,
                dueDate: item.dueDate ? new Date(item.dueDate) : null,
                requestedById: staffUserId || null,
                assignedToId: resolvedAssignedToId || staffUserId || null,
                status: "PENDING",
            },
        })));
        // Optional client notification via Email / WhatsApp
        if (notifyClient || sendWhatsapp) {
            let orgName = "TaskBizz";
            let orgSlug = orgId;
            try {
                const corePrisma = (0, container_1.getCorePrisma)();
                const org = await corePrisma.organization.findUnique({
                    where: { id: orgId },
                    select: { name: true, dbName: true },
                });
                if (org?.name)
                    orgName = org.name;
                if (org?.dbName)
                    orgSlug = org.dbName;
            }
            catch {
                // ignore
            }
            const portalBase = (process.env.CLIENT_PORTAL_BASE_URL ||
                process.env.WEB_ORIGIN?.split(",")[0]?.trim() ||
                "https://portal.taskbizz.com").replace(/\/+$/, "");
            const portalUrl = `${portalBase}/c/${orgSlug}/login`;
            if (notifyClient && client.email) {
                const listHtml = created
                    .map((d) => `<li><strong>${d.title}</strong>${d.description ? ` — ${d.description}` : ""}</li>`)
                    .join("");
                const listText = created
                    .map((d) => `- ${d.title}${d.description ? ` (${d.description})` : ""}`)
                    .join("\n");
                await (0, orgEmailDispatcher_1.sendOrgEmail)(prisma, {
                    to: client.email,
                    subject: `Document Request from ${orgName}`,
                    text: `Hello ${client.name},\n\n${orgName} has requested the following document(s):\n${listText}\n\nPlease upload them in your Client Portal:\n${portalUrl}`,
                    html: `
            <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #111827;">
              <h2 style="color: #1E3A8A;">Document Request — ${orgName}</h2>
              <p>Hello <strong>${client.name}</strong>,</p>
              <p>Please upload the following requested document(s) in your Client Portal:</p>
              <ul>${listHtml}</ul>
              <p style="margin: 20px 0;">
                <a href="${portalUrl}" style="background:#2563eb;color:#ffffff;padding:10px 20px;text-decoration:none;border-radius:6px;font-weight:bold;display:inline-block;">
                  Upload in Client Portal
                </a>
              </p>
            </div>
          `,
                }).catch((e) => console.warn("[docRequest] Email notify failed:", e));
            }
            if (sendWhatsapp && client.mobile) {
                await (0, myoperator_1.sendTaskBizzServiceUpdate)({
                    phone: client.mobile,
                    organizationName: orgName,
                    clientName: client.name,
                    work: `Docs needed: ${created.map((d) => d.title).join(", ").slice(0, 80)}`,
                    dueDate: created[0]?.dueDate
                        ? new Date(created[0].dueDate).toLocaleDateString("en-IN")
                        : new Date().toLocaleDateString("en-IN"),
                    assignedTo: orgName,
                    status: "PENDING",
                    refId: `DOCREQ-${created[0]?.id}`,
                    orgPrisma: prisma,
                    clientId: client.id,
                    taskId: resolvedTaskId || undefined,
                    userId: staffUserId,
                }).catch((e) => console.warn("[docRequest] WA notify failed:", e));
            }
        }
        return res.status(201).json({
            ok: true,
            count: created.length,
            documentRequests: created,
        });
    }
    catch (err) {
        console.error("createDocumentRequests error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to create document requests",
        });
    }
}
/**
 * GET /api/document-requests
 * Query: ?clientId=&taskId=&occurrenceId=&status=
 */
async function listDocumentRequests(req, res) {
    try {
        const orgId = req.user?.orgId;
        const prisma = await resolveOrgPrisma(req);
        const { clientId, taskId, occurrenceId, status } = req.query;
        const where = {};
        if (clientId)
            where.clientId = clientId;
        if (taskId)
            where.taskId = taskId;
        if (occurrenceId)
            where.occurrenceId = occurrenceId;
        if (status)
            where.status = status;
        const rows = await prisma.documentRequest.findMany({
            where,
            orderBy: [{ status: "asc" }, { createdAt: "desc" }],
            include: {
                client: { select: { id: true, name: true, email: true, mobile: true } },
                task: { select: { id: true, title: true } },
                occurrence: { select: { id: true, title: true, dueDate: true } },
                document: true,
            },
        });
        const enriched = await Promise.all(rows.map(async (r) => {
            if (r.document?.spacesKey && process.env.SPACES_BUCKET) {
                try {
                    const downloadUrl = await (0, spacesUtils_1.getCachedFileUrlFromSpaces)(r.document.spacesKey, orgId);
                    return { ...r, document: { ...r.document, downloadUrl } };
                }
                catch {
                    // ignore
                }
            }
            return r;
        }));
        return res.json({ ok: true, documentRequests: enriched });
    }
    catch (err) {
        console.error("listDocumentRequests error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to list document requests",
        });
    }
}
/**
 * PATCH /api/document-requests/:id/review
 * Body: { status: "APPROVED" | "REJECTED", reviewNote?: string }
 */
async function reviewDocumentRequest(req, res) {
    try {
        const staffUserId = req.user?.id;
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const { status, reviewNote } = req.body || {};
        if (status !== "APPROVED" && status !== "REJECTED") {
            return res.status(400).json({
                ok: false,
                message: "status must be APPROVED or REJECTED",
            });
        }
        const existing = await prisma.documentRequest.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ ok: false, message: "Document request not found" });
        }
        const updated = await prisma.documentRequest.update({
            where: { id },
            data: {
                status,
                reviewNote: reviewNote ? String(reviewNote).trim() : null,
                reviewedAt: new Date(),
                reviewedById: staffUserId || null,
            },
            include: {
                client: { select: { id: true, name: true, email: true } },
                document: true,
            },
        });
        return res.json({ ok: true, documentRequest: updated });
    }
    catch (err) {
        console.error("reviewDocumentRequest error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to review document request",
        });
    }
}
/**
 * DELETE /api/document-requests/:id
 */
async function deleteDocumentRequest(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        await prisma.documentRequest.delete({ where: { id } });
        return res.json({ ok: true, message: "Document request deleted" });
    }
    catch (err) {
        console.error("deleteDocumentRequest error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to delete document request",
        });
    }
}
