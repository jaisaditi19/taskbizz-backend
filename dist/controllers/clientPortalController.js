"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getPortalOrgInfo = getPortalOrgInfo;
exports.requestClientOtp = requestClientOtp;
exports.verifyClientOtp = verifyClientOtp;
exports.logoutClientPortal = logoutClientPortal;
exports.getClientProfile = getClientProfile;
exports.getClientTasks = getClientTasks;
exports.getClientInvoices = getClientInvoices;
exports.downloadClientPortalInvoicePdf = downloadClientPortalInvoicePdf;
exports.getClientDocuments = getClientDocuments;
exports.uploadClientDocument = uploadClientDocument;
exports.getClientGstReturns = getClientGstReturns;
exports.getClientLicenses = getClientLicenses;
exports.getClientDocumentRequests = getClientDocumentRequests;
exports.uploadForDocumentRequest = uploadForDocumentRequest;
const crypto_1 = __importDefault(require("crypto"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const container_1 = require("../di/container");
const orgEmailDispatcher_1 = require("../utils/orgEmailDispatcher");
const walletRates_1 = require("../config/walletRates");
const clientInvoicePdf_1 = require("../utils/clientInvoicePdf");
const spacesUtils_1 = require("../utils/spacesUtils");
const clientPortalAudit_1 = require("../utils/clientPortalAudit");
const notify_1 = require("../utils/notify");
const socket_1 = require("../realtime/socket");
function hashOtp(otp) {
    return crypto_1.default.createHash("sha256").update(otp).digest("hex");
}
function normalizePhoneLast10(raw) {
    const digits = String(raw || "").replace(/\D/g, "");
    return digits.length >= 10 ? digits.slice(-10) : digits;
}
function slugifyOrgName(raw) {
    return String(raw || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
}
async function resolveSignedLogoUrl(logoUrl, orgId) {
    if (!logoUrl)
        return null;
    if (/^https?:\/\//i.test(logoUrl))
        return logoUrl;
    try {
        return await (0, spacesUtils_1.getCachedFileUrlFromSpaces)(logoUrl, orgId, 60 * 60);
    }
    catch {
        return null;
    }
}
async function findOrganizationByKey(orgKey) {
    const corePrisma = (0, container_1.getCorePrisma)();
    const key = decodeURIComponent(String(orgKey || "")).trim();
    if (!key)
        return null;
    const direct = await corePrisma.organization.findFirst({
        where: {
            OR: [
                { id: key },
                { dbName: { equals: key, mode: "insensitive" } },
                { name: { equals: key, mode: "insensitive" } },
            ],
        },
        select: {
            id: true,
            name: true,
            dbName: true,
            logoUrl: true,
            industry: true,
        },
    });
    if (direct)
        return direct;
    // Fallback: match slugified organization name (e.g. "ca-dinesh-gupta-associates")
    const targetSlug = slugifyOrgName(key);
    if (!targetSlug)
        return null;
    const allOrgs = await corePrisma.organization.findMany({
        select: {
            id: true,
            name: true,
            dbName: true,
            logoUrl: true,
            industry: true,
        },
    });
    return allOrgs.find((o) => slugifyOrgName(o.name) === targetSlug) || null;
}
/* ==========================================================================
   1. Public Firm Branding & Client OTP Auth
   ========================================================================== */
/**
 * GET /api/client-portal/org/:orgKey
 * Returns firm branding for the client portal login screen.
 */
async function getPortalOrgInfo(req, res) {
    try {
        const org = await findOrganizationByKey(req.params.orgKey);
        if (!org) {
            return res.status(404).json({ ok: false, message: "Organization not found" });
        }
        const signedLogoUrl = await resolveSignedLogoUrl(org.logoUrl, org.id);
        return res.json({
            ok: true,
            organization: {
                id: org.id,
                name: org.name,
                slug: org.dbName,
                logoUrl: signedLogoUrl,
                industry: org.industry,
            },
        });
    }
    catch (err) {
        console.error("getPortalOrgInfo error:", err);
        return res.status(500).json({ ok: false, message: "Failed to load organization" });
    }
}
/**
 * POST /api/client-portal/auth/request-otp
 * Body: { orgKey, identifier } (identifier = client email or mobile)
 */
async function requestClientOtp(req, res) {
    try {
        const { orgKey, identifier } = req.body || {};
        if (!orgKey || !identifier) {
            return res.status(400).json({
                ok: false,
                message: "orgKey and email/mobile identifier are required",
            });
        }
        const org = await findOrganizationByKey(orgKey);
        if (!org) {
            return res.status(404).json({ ok: false, message: "Organization not found" });
        }
        const orgPrisma = (await (0, container_1.getOrgPrisma)(org.id));
        const rawId = String(identifier).trim();
        const isEmail = rawId.includes("@");
        const last10 = normalizePhoneLast10(rawId);
        const client = await orgPrisma.client.findFirst({
            where: {
                status: "ACTIVE",
                ...(isEmail
                    ? { email: { equals: rawId, mode: "insensitive" } }
                    : { mobile: { endsWith: last10 } }),
            },
        });
        if (!client) {
            return res.status(404).json({
                ok: false,
                message: "No active client account found with this email/mobile",
            });
        }
        if (client.portalEnabled === false) {
            return res.status(403).json({
                ok: false,
                message: "Client portal access is disabled for your account",
            });
        }
        if (!client.email) {
            return res.status(400).json({
                ok: false,
                message: "No email address is registered on your client profile. Please contact your firm.",
            });
        }
        // 60-second resend cooldown
        if (client.portalOtpSentAt &&
            Date.now() - new Date(client.portalOtpSentAt).getTime() < 60000) {
            return res.status(429).json({
                ok: false,
                message: "OTP already sent recently. Please wait 60 seconds before retrying.",
            });
        }
        const otp = String(Math.floor(100000 + Math.random() * 900000));
        const otpHash = hashOtp(otp);
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
        await orgPrisma.client.update({
            where: { id: client.id },
            data: {
                portalOtpHash: otpHash,
                portalOtpExpires: expiresAt,
                portalOtpSentAt: new Date(),
            },
        });
        await (0, orgEmailDispatcher_1.sendOrgEmail)(orgPrisma, {
            to: client.email,
            subject: `${otp} is your ${org.name} Client Portal OTP`,
            text: `Hello ${client.name},\n\nYour OTP to sign in to the ${org.name} Client Portal is: ${otp}\n\nThis OTP is valid for 10 minutes.`,
            html: `
        <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #111827;">
          <h2 style="color: #1E3A8A;">${org.name} — Client Portal</h2>
          <p>Hello <strong>${client.name}</strong>,</p>
          <p>Use the following OTP to sign in to your client portal:</p>
          <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; padding: 14px 20px; background: #F3F4F6; border-radius: 8px; display: inline-block; margin: 12px 0;">
            ${otp}
          </div>
          <p style="color: #6B7280; font-size: 13px;">This code is valid for 10 minutes. If you didn't request this, you can safely ignore this email.</p>
        </div>
      `,
        });
        const maskedEmail = client.email.replace(/(^.)(.*)(@.*$)/, (_m, a, b, c) => `${a}${"*".repeat(Math.min(5, Math.max(1, b.length)))}${c}`);
        await (0, clientPortalAudit_1.logClientPortalActivity)(orgPrisma, {
            clientId: client.id,
            action: "LOGIN_OTP_REQUESTED",
            resourceType: "AUTH",
            details: { maskedEmail },
            req,
        });
        return res.json({
            ok: true,
            message: `OTP sent to ${maskedEmail}`,
            maskedEmail,
            expiresInSeconds: 600,
        });
    }
    catch (err) {
        console.error("requestClientOtp error:", err);
        return res.status(500).json({ ok: false, message: "Failed to send OTP" });
    }
}
/**
 * POST /api/client-portal/auth/verify-otp
 * Body: { orgKey, identifier, otp }
 */
async function verifyClientOtp(req, res) {
    try {
        const { orgKey, identifier, otp } = req.body || {};
        if (!orgKey || !identifier || !otp) {
            return res.status(400).json({
                ok: false,
                message: "orgKey, identifier, and otp are required",
            });
        }
        const org = await findOrganizationByKey(orgKey);
        if (!org) {
            return res.status(404).json({ ok: false, message: "Organization not found" });
        }
        const orgPrisma = (await (0, container_1.getOrgPrisma)(org.id));
        const rawId = String(identifier).trim();
        const isEmail = rawId.includes("@");
        const last10 = normalizePhoneLast10(rawId);
        const client = await orgPrisma.client.findFirst({
            where: {
                status: "ACTIVE",
                ...(isEmail
                    ? { email: { equals: rawId, mode: "insensitive" } }
                    : { mobile: { endsWith: last10 } }),
            },
        });
        if (!client || !client.portalOtpHash || !client.portalOtpExpires) {
            return res.status(400).json({
                ok: false,
                message: "No active OTP request found. Please request a new OTP.",
            });
        }
        if (new Date(client.portalOtpExpires).getTime() < Date.now()) {
            await (0, clientPortalAudit_1.logClientPortalActivity)(orgPrisma, {
                clientId: client.id,
                action: "LOGIN_FAILED",
                resourceType: "AUTH",
                details: { reason: "OTP_EXPIRED" },
                req,
            });
            return res.status(400).json({
                ok: false,
                message: "OTP has expired. Please request a new one.",
            });
        }
        if (hashOtp(String(otp).trim()) !== client.portalOtpHash) {
            await (0, clientPortalAudit_1.logClientPortalActivity)(orgPrisma, {
                clientId: client.id,
                action: "LOGIN_FAILED",
                resourceType: "AUTH",
                details: { reason: "INVALID_OTP" },
                req,
            });
            return res.status(400).json({ ok: false, message: "Invalid OTP" });
        }
        await orgPrisma.client.update({
            where: { id: client.id },
            data: {
                portalOtpHash: null,
                portalOtpExpires: null,
                portalLastLoginAt: new Date(),
            },
        });
        await (0, clientPortalAudit_1.logClientPortalActivity)(orgPrisma, {
            clientId: client.id,
            action: "LOGIN_SUCCESS",
            resourceType: "AUTH",
            req,
        });
        const token = jsonwebtoken_1.default.sign({
            type: "CLIENT",
            clientId: client.id,
            orgId: org.id,
            groupId: client.groupId ?? null,
        }, process.env.JWT_SECRET, { expiresIn: "7d" });
        res.cookie("clientPortalToken", token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax",
            maxAge: 7 * 24 * 60 * 60 * 1000,
            path: "/",
        });
        const signedLogoUrl = await resolveSignedLogoUrl(org.logoUrl, org.id);
        return res.json({
            ok: true,
            token,
            client: {
                id: client.id,
                name: client.name,
                email: client.email,
                mobile: client.mobile,
                gstNumber: client.gstNumber,
                panNumber: client.panNumber,
                groupId: client.groupId ?? null,
            },
            organization: {
                id: org.id,
                name: org.name,
                slug: org.dbName,
                logoUrl: signedLogoUrl,
            },
        });
    }
    catch (err) {
        console.error("verifyClientOtp error:", err);
        return res.status(500).json({ ok: false, message: "Failed to verify OTP" });
    }
}
async function logoutClientPortal(_req, res) {
    res.clearCookie("clientPortalToken", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
    });
    return res.json({ ok: true, message: "Logged out" });
}
/* ==========================================================================
   2. Authenticated Client Portal Data Endpoints
   ========================================================================== */
/**
 * GET /api/client-portal/me
 */
async function getClientProfile(req, res) {
    try {
        const cu = req.clientUser;
        const client = await cu.orgPrisma.client.findUnique({
            where: { id: cu.clientId },
            select: {
                id: true,
                name: true,
                email: true,
                mobile: true,
                gstNumber: true,
                panNumber: true,
                address: true,
                city: true,
                state: true,
                pincode: true,
                groupId: true,
                portalLastLoginAt: true,
                primaryForGroups: {
                    select: {
                        id: true,
                        name: true,
                        members: {
                            select: { id: true, name: true, panNumber: true, gstNumber: true },
                        },
                    },
                },
            },
        });
        const corePrisma = (0, container_1.getCorePrisma)();
        const orgRecord = await corePrisma.organization.findUnique({
            where: { id: cu.orgId },
            select: { id: true, name: true, logoUrl: true },
        });
        const signedLogoUrl = await resolveSignedLogoUrl(orgRecord?.logoUrl, cu.orgId);
        return res.json({
            ok: true,
            client,
            isGroupPrimary: cu.isGroupPrimary,
            organization: {
                id: cu.orgId,
                name: orgRecord?.name || cu.orgName,
                logoUrl: signedLogoUrl,
            },
        });
    }
    catch (err) {
        console.error("getClientProfile error:", err);
        return res.status(500).json({ ok: false, message: "Failed to load profile" });
    }
}
/**
 * GET /api/client-portal/tasks
 */
async function getClientTasks(req, res) {
    try {
        const cu = req.clientUser;
        const status = req.query.status;
        const occWhere = {
            clientId: { in: cu.allowedClientIds },
        };
        if (status)
            occWhere.status = status;
        const [occurrences, clients] = await Promise.all([
            cu.orgPrisma.taskOccurrence.findMany({
                where: occWhere,
                orderBy: { dueDate: "desc" },
                take: 200,
                select: {
                    id: true,
                    sequentialId: true,
                    taskId: true,
                    title: true,
                    description: true,
                    status: true,
                    priority: true,
                    isCompleted: true,
                    completedAt: true,
                    completionNote: true,
                    startDate: true,
                    dueDate: true,
                    clientId: true,
                    assignedToId: true,
                    assignees: { select: { userId: true } },
                    attachments: { select: { id: true, key: true, createdAt: true } },
                    task: {
                        select: {
                            recurrenceRule: true,
                            recurrenceEndDate: true,
                            project: { select: { id: true, name: true } },
                            attachments: { select: { id: true, key: true, createdAt: true } },
                        },
                    },
                },
            }),
            cu.orgPrisma.client.findMany({
                where: { id: { in: cu.allowedClientIds } },
                select: { id: true, name: true },
            }),
        ]);
        const clientNameMap = new Map(clients.map((c) => [c.id, c.name]));
        // Resolve assigned user names from Core DB
        const userIdSet = new Set();
        for (const o of occurrences) {
            if (o.assignedToId)
                userIdSet.add(o.assignedToId);
            for (const a of o.assignees || []) {
                if (a.userId)
                    userIdSet.add(a.userId);
            }
        }
        const corePrisma = (0, container_1.getCorePrisma)();
        const users = userIdSet.size > 0
            ? await corePrisma.user.findMany({
                where: { id: { in: Array.from(userIdSet) } },
                select: { id: true, name: true },
            })
            : [];
        const userNameMap = new Map(users.map((u) => [u.id, u.name]));
        const items = await Promise.all(occurrences.map(async (o) => {
            const assigneeIds = new Set();
            if (o.assignedToId)
                assigneeIds.add(o.assignedToId);
            for (const a of o.assignees || []) {
                if (a.userId)
                    assigneeIds.add(a.userId);
            }
            const assignedToNames = Array.from(assigneeIds)
                .map((id) => userNameMap.get(id))
                .filter(Boolean);
            const rawAttachments = [
                ...(o.attachments || []),
                ...(o.task?.attachments || []),
            ];
            const seenKeys = new Set();
            const uniqueAttachments = rawAttachments.filter((att) => {
                if (!att?.key || seenKeys.has(att.key))
                    return false;
                seenKeys.add(att.key);
                return true;
            });
            const attachments = await Promise.all(uniqueAttachments.map(async (att) => {
                let url = null;
                try {
                    url = await (0, spacesUtils_1.getCachedFileUrlFromSpaces)(att.key, cu.orgId, 60 * 60);
                }
                catch {
                    url = null;
                }
                const fileName = String(att.key).split("/").pop() || "Attachment";
                return {
                    id: att.id,
                    fileName,
                    url,
                    createdAt: att.createdAt,
                };
            }));
            return {
                id: o.id,
                sequentialId: o.sequentialId ?? null,
                taskId: o.taskId,
                title: o.title,
                description: o.description,
                status: o.isCompleted || o.status === "COMPLETED" ? "COMPLETED" : o.status,
                priority: o.priority ?? "MEDIUM",
                isCompleted: Boolean(o.isCompleted || o.status === "COMPLETED"),
                completedAt: o.completedAt,
                completionNote: o.completionNote ?? null,
                startDate: o.startDate,
                dueDate: o.dueDate,
                clientId: o.clientId,
                clientName: o.clientId ? clientNameMap.get(o.clientId) ?? null : null,
                projectName: o.task?.project?.name ?? null,
                assignedToNames,
                recurrenceRule: o.task?.recurrenceRule ?? null,
                recurrenceEndDate: o.task?.recurrenceEndDate ?? null,
                attachments,
            };
        }));
        await (0, clientPortalAudit_1.logClientPortalActivity)(cu.orgPrisma, {
            clientId: cu.clientId,
            action: "TASKS_VIEWED",
            resourceType: "TASK",
            details: { count: items.length },
            req,
        });
        return res.json({ ok: true, tasks: items });
    }
    catch (err) {
        console.error("getClientTasks error:", err);
        return res.status(500).json({ ok: false, message: "Failed to load tasks" });
    }
}
/**
 * GET /api/client-portal/invoices
 */
async function getClientInvoices(req, res) {
    try {
        const cu = req.clientUser;
        const orFilters = [{ clientId: { in: cu.allowedClientIds } }];
        if (cu.groupId) {
            orFilters.push({ clientGroupId: cu.groupId });
        }
        const invoices = await cu.orgPrisma.invoice.findMany({
            where: {
                OR: orFilters,
                status: { not: "DRAFT" },
            },
            orderBy: { issueDate: "desc" },
            include: {
                items: true,
                payments: { orderBy: { paidAt: "desc" } },
                clientGroup: { select: { id: true, name: true } },
            },
        });
        const formatted = invoices.map((inv) => ({
            ...inv,
            subtotalRupees: (0, walletRates_1.paiseToRupees)(inv.subtotalPaise),
            cgstRupees: (0, walletRates_1.paiseToRupees)(inv.cgstPaise),
            sgstRupees: (0, walletRates_1.paiseToRupees)(inv.sgstPaise),
            igstRupees: (0, walletRates_1.paiseToRupees)(inv.igstPaise),
            totalRupees: (0, walletRates_1.paiseToRupees)(inv.totalPaise),
            paidRupees: (0, walletRates_1.paiseToRupees)(inv.paidPaise),
            balanceRupees: (0, walletRates_1.paiseToRupees)(inv.balancePaise),
        }));
        await (0, clientPortalAudit_1.logClientPortalActivity)(cu.orgPrisma, {
            clientId: cu.clientId,
            action: "INVOICES_VIEWED",
            resourceType: "INVOICE",
            details: { count: formatted.length },
            req,
        });
        return res.json({ ok: true, invoices: formatted });
    }
    catch (err) {
        console.error("getClientInvoices error:", err);
        return res.status(500).json({ ok: false, message: "Failed to load invoices" });
    }
}
/**
 * GET /api/client-portal/invoices/:id/pdf
 */
async function downloadClientPortalInvoicePdf(req, res) {
    try {
        const cu = req.clientUser;
        const { id } = req.params;
        const invoice = await cu.orgPrisma.invoice.findUnique({
            where: { id },
            include: {
                items: true,
                clientGroup: { select: { name: true } },
            },
        });
        if (!invoice || invoice.status === "DRAFT") {
            return res.status(404).json({ ok: false, message: "Invoice not found" });
        }
        const ownsDirect = invoice.clientId && cu.allowedClientIds.includes(invoice.clientId);
        const ownsGroup = invoice.clientGroupId && cu.groupId && invoice.clientGroupId === cu.groupId;
        if (!ownsDirect && !ownsGroup) {
            return res.status(403).json({ ok: false, message: "Access denied" });
        }
        let settings = await cu.orgPrisma.invoiceSettings.findFirst();
        if (!settings) {
            settings = { firmName: cu.orgName };
        }
        const buffer = await (0, clientInvoicePdf_1.generateClientInvoiceBuffer)({ invoice, settings });
        await (0, clientPortalAudit_1.logClientPortalActivity)(cu.orgPrisma, {
            clientId: cu.clientId,
            action: "INVOICE_PDF_DOWNLOADED",
            resourceType: "INVOICE",
            resourceId: invoice.id,
            details: { invoiceNumber: invoice.invoiceNumber },
            req,
        });
        const filename = `${invoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
        return res.send(buffer);
    }
    catch (err) {
        console.error("downloadClientPortalInvoicePdf error:", err);
        return res.status(500).json({ ok: false, message: "Failed to download invoice PDF" });
    }
}
/**
 * GET /api/client-portal/documents
 */
async function getClientDocuments(req, res) {
    try {
        const cu = req.clientUser;
        const docs = await cu.orgPrisma.clientDocument.findMany({
            where: { clientId: { in: cu.allowedClientIds } },
            orderBy: { createdAt: "desc" },
        });
        const withUrls = await Promise.all(docs.map(async (d) => {
            let downloadUrl = null;
            try {
                if (process.env.SPACES_BUCKET) {
                    downloadUrl = await (0, spacesUtils_1.getCachedFileUrlFromSpaces)(d.spacesKey, cu.orgId);
                }
            }
            catch {
                // ignore signing error
            }
            return { ...d, downloadUrl };
        }));
        await (0, clientPortalAudit_1.logClientPortalActivity)(cu.orgPrisma, {
            clientId: cu.clientId,
            action: "DOCUMENTS_VIEWED",
            resourceType: "DOCUMENT",
            details: { count: withUrls.length },
            req,
        });
        return res.json({ ok: true, documents: withUrls });
    }
    catch (err) {
        console.error("getClientDocuments error:", err);
        return res.status(500).json({ ok: false, message: "Failed to load documents" });
    }
}
/**
 * POST /api/client-portal/documents/upload
 */
async function uploadClientDocument(req, res) {
    try {
        const cu = req.clientUser;
        const file = req.file;
        if (!file) {
            return res.status(400).json({ ok: false, message: "No file uploaded" });
        }
        const { category, notes, taskId, clientId: requestedClientId } = req.body || {};
        // Ensure target clientId belongs to allowedClientIds (supports group heads)
        const targetClientId = requestedClientId && cu.allowedClientIds.includes(requestedClientId)
            ? requestedClientId
            : cu.clientId;
        const spacesKey = await (0, spacesUtils_1.uploadFileToSpaces)(file, cu.orgId);
        const doc = await cu.orgPrisma.clientDocument.create({
            data: {
                clientId: targetClientId,
                taskId: taskId || null,
                fileName: file.originalname,
                fileSize: file.size,
                mimeType: file.mimetype || "application/octet-stream",
                spacesKey,
                uploadedBy: "CLIENT",
                category: category || null,
                notes: notes || null,
            },
        });
        await (0, clientPortalAudit_1.logClientPortalActivity)(cu.orgPrisma, {
            clientId: cu.clientId,
            action: "DOCUMENT_UPLOADED",
            resourceType: "DOCUMENT",
            resourceId: doc.id,
            details: {
                fileName: doc.fileName,
                fileSize: doc.fileSize,
                targetClientId,
                category: doc.category,
            },
            req,
        });
        return res.status(201).json({ ok: true, document: doc });
    }
    catch (err) {
        console.error("uploadClientDocument error:", err);
        return res.status(500).json({ ok: false, message: "Failed to upload document" });
    }
}
/**
 * GET /api/client-portal/gst-returns
 */
async function getClientGstReturns(req, res) {
    try {
        const cu = req.clientUser;
        const clients = await cu.orgPrisma.client.findMany({
            where: {
                id: { in: cu.allowedClientIds },
                gstNumber: { not: null },
            },
            select: { id: true, name: true, gstNumber: true },
        });
        const gstins = clients
            .map((c) => String(c.gstNumber || "").trim().toUpperCase())
            .filter(Boolean);
        if (gstins.length === 0) {
            return res.json({ ok: true, returns: [] });
        }
        const rows = await cu.orgPrisma.gstReturnStatus.findMany({
            where: { gstin: { in: gstins } },
            orderBy: [{ period: "desc" }, { form: "asc" }],
            take: 240,
        });
        await (0, clientPortalAudit_1.logClientPortalActivity)(cu.orgPrisma, {
            clientId: cu.clientId,
            action: "GST_RETURNS_VIEWED",
            resourceType: "GST",
            details: { gstins, count: rows.length },
            req,
        });
        return res.json({ ok: true, gstins, returns: rows });
    }
    catch (err) {
        console.error("getClientGstReturns error:", err);
        return res.status(500).json({ ok: false, message: "Failed to load GST returns" });
    }
}
/**
 * GET /api/client-portal/licenses
 */
async function getClientLicenses(req, res) {
    try {
        const cu = req.clientUser;
        const rows = await cu.orgPrisma.license.findMany({
            where: { clientId: { in: cu.allowedClientIds } },
            orderBy: { expiresOn: "asc" },
            select: {
                id: true,
                clientId: true,
                title: true,
                type: true,
                holder: true,
                licenseNumber: true,
                issuedOn: true,
                validFrom: true,
                expiresOn: true,
                status: true,
                url: true,
            },
        });
        const licenses = rows.map((l) => ({
            ...l,
            name: l.title,
            issuedOn: l.issuedOn ?? l.validFrom,
        }));
        await (0, clientPortalAudit_1.logClientPortalActivity)(cu.orgPrisma, {
            clientId: cu.clientId,
            action: "LICENSES_VIEWED",
            resourceType: "LICENSE",
            details: { count: licenses.length },
            req,
        });
        return res.json({ ok: true, licenses });
    }
    catch (err) {
        console.error("getClientLicenses error:", err);
        return res.status(500).json({ ok: false, message: "Failed to load licenses" });
    }
}
/* ==========================================================================
   3. Client Portal Document Request Checklist
   ========================================================================== */
/**
 * GET /api/client-portal/document-requests
 * Query: ?status=PENDING&taskId=...
 */
async function getClientDocumentRequests(req, res) {
    try {
        const cu = req.clientUser;
        const status = req.query.status;
        const taskId = req.query.taskId;
        const where = {
            clientId: { in: cu.allowedClientIds },
        };
        if (status)
            where.status = status;
        if (taskId)
            where.taskId = taskId;
        const rows = await cu.orgPrisma.documentRequest.findMany({
            where,
            orderBy: [{ status: "asc" }, { createdAt: "desc" }],
            include: {
                client: { select: { id: true, name: true } },
                task: { select: { id: true, title: true } },
                occurrence: { select: { id: true, title: true, dueDate: true } },
                document: true,
            },
        });
        const enriched = await Promise.all(rows.map(async (r) => {
            if (r.document?.spacesKey && process.env.SPACES_BUCKET) {
                try {
                    const downloadUrl = await (0, spacesUtils_1.getCachedFileUrlFromSpaces)(r.document.spacesKey, cu.orgId);
                    return { ...r, document: { ...r.document, downloadUrl } };
                }
                catch {
                    // ignore
                }
            }
            return r;
        }));
        await (0, clientPortalAudit_1.logClientPortalActivity)(cu.orgPrisma, {
            clientId: cu.clientId,
            action: "DOCUMENT_REQUESTS_VIEWED",
            resourceType: "DOCUMENT_REQUEST",
            details: { count: enriched.length },
            req,
        });
        return res.json({ ok: true, documentRequests: enriched });
    }
    catch (err) {
        console.error("getClientDocumentRequests error:", err);
        return res.status(500).json({
            ok: false,
            message: "Failed to load document requests",
        });
    }
}
/**
 * POST /api/client-portal/document-requests/:id/upload
 * Client uploads a file directly against a requested checklist item and notifies assigned staff.
 */
async function uploadForDocumentRequest(req, res) {
    try {
        const cu = req.clientUser;
        const { id } = req.params;
        const file = req.file;
        if (!file) {
            return res.status(400).json({ ok: false, message: "No file uploaded" });
        }
        const docReq = await cu.orgPrisma.documentRequest.findUnique({
            where: { id },
            include: {
                client: { select: { id: true, name: true } },
                task: {
                    select: {
                        id: true,
                        title: true,
                        assignedToId: true,
                        assignees: { select: { userId: true } },
                    },
                },
                occurrence: {
                    select: {
                        id: true,
                        title: true,
                        assignedToId: true,
                        assignees: { select: { userId: true } },
                    },
                },
            },
        });
        if (!docReq || !cu.allowedClientIds.includes(docReq.clientId)) {
            return res.status(404).json({ ok: false, message: "Document request not found" });
        }
        const spacesKey = await (0, spacesUtils_1.uploadFileToSpaces)(file, cu.orgId);
        const { doc, updatedReq } = await cu.orgPrisma.$transaction(async (tx) => {
            const createdDoc = await tx.clientDocument.create({
                data: {
                    clientId: docReq.clientId,
                    taskId: docReq.taskId || null,
                    fileName: file.originalname,
                    fileSize: file.size,
                    mimeType: file.mimetype || "application/octet-stream",
                    spacesKey,
                    uploadedBy: "CLIENT",
                    category: docReq.title,
                    notes: req.body?.notes || null,
                },
            });
            const updated = await tx.documentRequest.update({
                where: { id: docReq.id },
                data: {
                    status: "UPLOADED",
                    documentId: createdDoc.id,
                    uploadedAt: new Date(),
                    reviewNote: null,
                },
                include: {
                    document: true,
                    task: { select: { id: true, title: true } },
                    occurrence: { select: { id: true, title: true } },
                },
            });
            return { doc: createdDoc, updatedReq: updated };
        });
        // Collect assigned staff recipients to notify
        const recipientSet = new Set();
        if (docReq.assignedToId)
            recipientSet.add(docReq.assignedToId);
        if (docReq.requestedById)
            recipientSet.add(docReq.requestedById);
        if (docReq.occurrence?.assignedToId)
            recipientSet.add(docReq.occurrence.assignedToId);
        if (docReq.task?.assignedToId)
            recipientSet.add(docReq.task.assignedToId);
        for (const a of docReq.occurrence?.assignees || []) {
            if (a.userId)
                recipientSet.add(a.userId);
        }
        for (const a of docReq.task?.assignees || []) {
            if (a.userId)
                recipientSet.add(a.userId);
        }
        const recipients = Array.from(recipientSet).filter(Boolean);
        if (recipients.length > 0) {
            const io = (0, socket_1.getSocketIO)();
            const clientLabel = docReq.client?.name || cu.clientName;
            const taskLabel = docReq.occurrence?.title || docReq.task?.title;
            const title = "Client Uploaded Requested Document";
            const body = taskLabel
                ? `${clientLabel} uploaded "${file.originalname}" for "${docReq.title}" (${taskLabel}).`
                : `${clientLabel} uploaded "${file.originalname}" for "${docReq.title}".`;
            if (io) {
                await (0, notify_1.notifyUsers)({
                    orgPrisma: cu.orgPrisma,
                    io,
                    orgId: cu.orgId,
                    recipients,
                    payload: {
                        type: "DOCUMENT_REQUEST_UPLOADED",
                        title,
                        body,
                        taskId: docReq.taskId ?? null,
                        occurrenceId: docReq.occurrenceId ?? null,
                    },
                }).catch((e) => console.warn("[docRequest] notifyUsers failed:", e));
            }
            else {
                await cu.orgPrisma.notification
                    .createMany({
                    data: recipients.map((r) => ({
                        recipientId: String(r),
                        type: "DOCUMENT_REQUEST_UPLOADED",
                        title,
                        body,
                        taskId: docReq.taskId ?? null,
                        occurrenceId: docReq.occurrenceId ?? null,
                    })),
                })
                    .catch(() => { });
            }
        }
        await (0, clientPortalAudit_1.logClientPortalActivity)(cu.orgPrisma, {
            clientId: cu.clientId,
            action: "DOCUMENT_REQUEST_UPLOADED",
            resourceType: "DOCUMENT_REQUEST",
            resourceId: docReq.id,
            details: {
                requestTitle: docReq.title,
                documentId: doc.id,
                fileName: doc.fileName,
                notifiedStaffCount: recipients.length,
            },
            req,
        });
        return res.status(201).json({
            ok: true,
            documentRequest: updatedReq,
            document: doc,
        });
    }
    catch (err) {
        console.error("uploadForDocumentRequest error:", err);
        return res.status(500).json({
            ok: false,
            message: "Failed to upload requested document",
        });
    }
}
