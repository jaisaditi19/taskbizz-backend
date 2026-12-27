"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.triggerInboxSync = triggerInboxSync;
exports.listInboxThreads = listInboxThreads;
exports.getInboxThreadById = getInboxThreadById;
exports.composeNewInboxEmail = composeNewInboxEmail;
exports.replyToInboxThread = replyToInboxThread;
exports.updateInboxThread = updateInboxThread;
exports.convertInboxThreadToTask = convertInboxThreadToTask;
const crypto_1 = __importDefault(require("crypto"));
const container_1 = require("../di/container");
const inboxSyncService_1 = require("../services/inboxSyncService");
const orgEmailDispatcher_1 = require("../utils/orgEmailDispatcher");
const spacesUtils_1 = require("../utils/spacesUtils");
const notify_1 = require("../utils/notify");
const socket_1 = require("../realtime/socket");
async function resolveOrgPrisma(req) {
    const maybe = req.orgPrisma;
    if (maybe)
        return maybe;
    const orgId = req.user?.orgId;
    if (!orgId)
        throw new Error("Organization ID required");
    return (await (0, container_1.getOrgPrisma)(orgId));
}
async function ensureInboxAccess(req, prisma) {
    const planEnabled = req.subscriptionCtx?.plan?.features?.features?.emailIntegration === true;
    const config = await prisma.orgEmailConfig.findFirst();
    return {
        allowed: planEnabled || config?.addonEnabled === true,
        config,
    };
}
/**
 * POST /api/inbox/sync
 * Manually triggers an immediate IMAP sync for the organization's shared inbox.
 */
async function triggerInboxSync(req, res) {
    try {
        const orgId = req.user?.orgId;
        const prisma = await resolveOrgPrisma(req);
        const { allowed, config } = await ensureInboxAccess(req, prisma);
        if (!allowed) {
            return res.status(403).json({
                ok: false,
                code: "EMAIL_ADDON_REQUIRED",
                message: "Shared Inbox requires the Custom Email Add-on.",
            });
        }
        if (!config?.imapEnabled || !config?.imapHost) {
            return res.status(400).json({
                ok: false,
                message: "IMAP is not enabled or configured in Email Settings.",
            });
        }
        const result = await (0, inboxSyncService_1.syncOrgInbox)(orgId, prisma);
        return res.json({ ok: true, ...result });
    }
    catch (err) {
        console.error("triggerInboxSync error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to sync inbox",
        });
    }
}
/**
 * GET /api/inbox/threads
 * Query: ?status=OPEN|IN_PROGRESS|RESOLVED|ARCHIVED&assignedToId=&clientId=&unreadOnly=true&search=&page=1&limit=25
 */
async function listInboxThreads(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const { allowed } = await ensureInboxAccess(req, prisma);
        if (!allowed) {
            return res.json({
                ok: true,
                locked: true,
                addonRequired: true,
                threads: [],
                unreadCount: 0,
            });
        }
        const { status, assignedToId, clientId, unreadOnly, search, page = "1", limit = "25", } = req.query;
        const pageNum = Math.max(1, parseInt(page || "1", 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit || "25", 10) || 25));
        const skip = (pageNum - 1) * limitNum;
        const where = {};
        if (status && status !== "ALL")
            where.status = status;
        if (assignedToId === "UNASSIGNED")
            where.assignedToId = null;
        else if (assignedToId)
            where.assignedToId = assignedToId;
        if (clientId)
            where.clientId = clientId;
        if (unreadOnly === "true")
            where.isRead = false;
        if (search && search.trim()) {
            const q = search.trim();
            where.OR = [
                { subject: { contains: q, mode: "insensitive" } },
                { participantEmail: { contains: q, mode: "insensitive" } },
                { participantName: { contains: q, mode: "insensitive" } },
                { snippet: { contains: q, mode: "insensitive" } },
            ];
        }
        const [total, unreadCount, threads] = await Promise.all([
            prisma.inboxThread.count({ where }),
            prisma.inboxThread.count({ where: { isRead: false, status: { not: "ARCHIVED" } } }),
            prisma.inboxThread.findMany({
                where,
                orderBy: { lastMessageAt: "desc" },
                skip,
                take: limitNum,
                include: {
                    client: { select: { id: true, name: true, email: true } },
                    _count: { select: { messages: true } },
                },
            }),
        ]);
        // Enrich assignedTo user names from Core DB
        const assigneeIds = Array.from(new Set(threads.map((t) => t.assignedToId).filter(Boolean)));
        const assigneeMap = new Map();
        if (assigneeIds.length > 0) {
            const users = await (0, container_1.getCorePrisma)().user.findMany({
                where: { id: { in: assigneeIds } },
                select: { id: true, name: true, email: true },
            });
            for (const u of users)
                assigneeMap.set(u.id, u);
        }
        const enriched = threads.map((t) => ({
            ...t,
            assignedTo: t.assignedToId ? assigneeMap.get(t.assignedToId) ?? null : null,
        }));
        return res.json({
            ok: true,
            locked: false,
            page: pageNum,
            limit: limitNum,
            total,
            totalPages: Math.ceil(total / limitNum),
            unreadCount,
            threads: enriched,
        });
    }
    catch (err) {
        console.error("listInboxThreads error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to load inbox threads",
        });
    }
}
/**
 * GET /api/inbox/threads/:id
 */
async function getInboxThreadById(req, res) {
    try {
        const orgId = req.user?.orgId;
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const thread = await prisma.inboxThread.findUnique({
            where: { id },
            include: {
                client: true,
                messages: {
                    orderBy: { sentAt: "asc" },
                },
            },
        });
        if (!thread) {
            return res.status(404).json({ ok: false, message: "Thread not found" });
        }
        if (!thread.isRead) {
            await prisma.inboxThread.update({
                where: { id },
                data: { isRead: true },
            });
            thread.isRead = true;
        }
        // Sign Spaces attachment URLs if present
        const messagesWithUrls = await Promise.all((thread.messages || []).map(async (m) => {
            if (!Array.isArray(m.attachments) || m.attachments.length === 0)
                return m;
            const atts = await Promise.all(m.attachments.map(async (a) => {
                if (a.spacesKey && process.env.SPACES_BUCKET) {
                    try {
                        const downloadUrl = await (0, spacesUtils_1.getCachedFileUrlFromSpaces)(a.spacesKey, orgId);
                        return { ...a, downloadUrl };
                    }
                    catch {
                        return a;
                    }
                }
                return a;
            }));
            return { ...m, attachments: atts };
        }));
        return res.json({
            ok: true,
            thread: {
                ...thread,
                messages: messagesWithUrls,
            },
        });
    }
    catch (err) {
        console.error("getInboxThreadById error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to load thread",
        });
    }
}
async function prepareInboxAttachments(files, orgId) {
    const emailAttachments = [];
    const storedAttachments = [];
    if (!Array.isArray(files) || files.length === 0) {
        return { emailAttachments, storedAttachments };
    }
    for (const f of files) {
        emailAttachments.push({
            filename: f.originalname,
            content: f.buffer,
            contentType: f.mimetype,
        });
        let spacesKey;
        if (process.env.SPACES_BUCKET) {
            try {
                spacesKey = await (0, spacesUtils_1.uploadFileToSpaces)(f, orgId);
            }
            catch (e) {
                console.warn("[inbox] Spaces attachment upload failed:", e);
            }
        }
        storedAttachments.push({
            filename: f.originalname,
            contentType: f.mimetype,
            size: f.size,
            ...(spacesKey ? { spacesKey } : {}),
        });
    }
    return { emailAttachments, storedAttachments };
}
/**
 * POST /api/inbox/compose
 * Body: { toEmail, toName?, clientId?, subject, bodyText, bodyHtml? } + optional files[]
 */
async function composeNewInboxEmail(req, res) {
    try {
        const orgId = req.user?.orgId;
        const userId = req.user?.id;
        const prisma = await resolveOrgPrisma(req);
        const { allowed, config } = await ensureInboxAccess(req, prisma);
        if (!allowed) {
            return res.status(403).json({
                ok: false,
                code: "EMAIL_ADDON_REQUIRED",
                message: "Shared Inbox requires the Custom Email Add-on.",
            });
        }
        const { toEmail, toName, clientId, subject, bodyText, bodyHtml } = req.body || {};
        if (!toEmail || !subject || (!bodyText && !bodyHtml)) {
            return res.status(400).json({
                ok: false,
                message: "toEmail, subject, and message body are required",
            });
        }
        const cleanTo = String(toEmail).trim();
        const cleanSubject = String(subject).trim();
        const text = String(bodyText || "").trim() ||
            String(bodyHtml).replace(/<[^>]+>/g, " ").trim();
        const html = bodyHtml ||
            `<div style="font-family: Arial, sans-serif; white-space: pre-wrap;">${text}</div>`;
        let resolvedClient = null;
        if (clientId) {
            resolvedClient = await prisma.client.findUnique({
                where: { id: clientId },
                select: { id: true, name: true, email: true },
            });
        }
        else {
            resolvedClient = await prisma.client.findFirst({
                where: { email: { equals: cleanTo, mode: "insensitive" } },
                select: { id: true, name: true, email: true },
            });
        }
        const files = req.files;
        const { emailAttachments, storedAttachments } = await prepareInboxAttachments(files, orgId);
        await (0, orgEmailDispatcher_1.sendOrgEmail)(prisma, {
            to: cleanTo,
            subject: cleanSubject,
            text,
            html,
            ...(emailAttachments.length > 0 ? { attachments: emailAttachments } : {}),
        });
        const generatedMsgId = `<compose-${crypto_1.default.randomUUID()}@taskbizz>`;
        const now = new Date();
        const createdThread = await prisma.inboxThread.create({
            data: {
                subject: cleanSubject,
                participantEmail: cleanTo,
                participantName: toName || resolvedClient?.name || null,
                clientId: resolvedClient?.id || null,
                assignedToId: userId || null,
                status: "OPEN",
                isRead: true,
                snippet: text.slice(0, 160),
                lastMessageAt: now,
                messages: {
                    create: {
                        direction: "OUTBOUND",
                        messageId: generatedMsgId,
                        fromEmail: config?.fromEmail || "no-reply@taskbizz.com",
                        fromName: config?.fromName || "TaskBizz",
                        toEmail: cleanTo,
                        subject: cleanSubject,
                        textBody: text,
                        htmlBody: html,
                        attachments: storedAttachments.length > 0 ? storedAttachments : undefined,
                        sentByUserId: userId || null,
                        sentAt: now,
                    },
                },
            },
            include: {
                client: { select: { id: true, name: true, email: true } },
                messages: true,
            },
        });
        return res.status(201).json({
            ok: true,
            thread: createdThread,
        });
    }
    catch (err) {
        console.error("composeNewInboxEmail error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to send email",
        });
    }
}
/**
 * POST /api/inbox/threads/:id/reply
 * Body: { bodyText, bodyHtml?, subject? } + optional files[]
 */
async function replyToInboxThread(req, res) {
    try {
        const orgId = req.user?.orgId;
        const userId = req.user?.id;
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const { bodyText, bodyHtml, subject } = req.body || {};
        if (!bodyText && !bodyHtml) {
            return res.status(400).json({
                ok: false,
                message: "Reply content (bodyText or bodyHtml) is required",
            });
        }
        const thread = await prisma.inboxThread.findUnique({
            where: { id },
            include: {
                messages: { orderBy: { sentAt: "desc" }, take: 1 },
            },
        });
        if (!thread) {
            return res.status(404).json({ ok: false, message: "Thread not found" });
        }
        const lastMsg = thread.messages?.[0];
        const replySubject = subject ||
            (thread.subject.toLowerCase().startsWith("re:")
                ? thread.subject
                : `Re: ${thread.subject}`);
        const text = String(bodyText || "").trim() || String(bodyHtml).replace(/<[^>]+>/g, " ").trim();
        const html = bodyHtml ||
            `<div style="font-family: Arial, sans-serif; white-space: pre-wrap;">${text}</div>`;
        const files = req.files;
        const { emailAttachments, storedAttachments } = await prepareInboxAttachments(files, orgId);
        await (0, orgEmailDispatcher_1.sendOrgEmail)(prisma, {
            to: thread.participantEmail,
            subject: replySubject,
            text,
            html,
            inReplyTo: lastMsg?.messageId || undefined,
            references: lastMsg?.messageId || undefined,
            ...(emailAttachments.length > 0 ? { attachments: emailAttachments } : {}),
        });
        const config = await prisma.orgEmailConfig.findFirst();
        const generatedMsgId = `<reply-${crypto_1.default.randomUUID()}@taskbizz>`;
        const now = new Date();
        const [createdMsg, updatedThread] = await prisma.$transaction([
            prisma.inboxMessage.create({
                data: {
                    threadId: id,
                    direction: "OUTBOUND",
                    messageId: generatedMsgId,
                    inReplyTo: lastMsg?.messageId || null,
                    fromEmail: config?.fromEmail || "no-reply@taskbizz.com",
                    fromName: config?.fromName || "TaskBizz",
                    toEmail: thread.participantEmail,
                    subject: replySubject,
                    textBody: text,
                    htmlBody: html,
                    attachments: storedAttachments.length > 0 ? storedAttachments : undefined,
                    sentByUserId: userId || null,
                    sentAt: now,
                },
            }),
            prisma.inboxThread.update({
                where: { id },
                data: {
                    lastMessageAt: now,
                    isRead: true,
                    snippet: text.slice(0, 160),
                    status: thread.status === "OPEN" ? "IN_PROGRESS" : thread.status,
                },
            }),
        ]);
        return res.status(201).json({
            ok: true,
            message: createdMsg,
            thread: updatedThread,
        });
    }
    catch (err) {
        console.error("replyToInboxThread error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to send reply",
        });
    }
}
/**
 * PATCH /api/inbox/threads/:id
 * Body: { assignedToId?, status?, isRead?, clientId? }
 */
async function updateInboxThread(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const { assignedToId, status, isRead, clientId } = req.body || {};
        const existing = await prisma.inboxThread.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ ok: false, message: "Thread not found" });
        }
        const updated = await prisma.inboxThread.update({
            where: { id },
            data: {
                ...(assignedToId !== undefined ? { assignedToId: assignedToId || null } : {}),
                ...(status !== undefined ? { status } : {}),
                ...(isRead !== undefined ? { isRead: Boolean(isRead) } : {}),
                ...(clientId !== undefined ? { clientId: clientId || null } : {}),
            },
            include: {
                client: { select: { id: true, name: true, email: true } },
            },
        });
        return res.json({ ok: true, thread: updated });
    }
    catch (err) {
        console.error("updateInboxThread error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to update thread",
        });
    }
}
/**
 * POST /api/inbox/threads/:id/convert-to-task
 * Body: { title?, description?, clientId?, projectId?, assignedToId?, dueDate?, priority? }
 */
async function convertInboxThreadToTask(req, res) {
    try {
        const orgId = req.user?.orgId;
        const userId = req.user?.id;
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const thread = await prisma.inboxThread.findUnique({
            where: { id },
            include: {
                messages: { orderBy: { sentAt: "asc" } },
            },
        });
        if (!thread) {
            return res.status(404).json({ ok: false, message: "Thread not found" });
        }
        if (thread.taskId) {
            return res.status(409).json({
                ok: false,
                message: "This email thread has already been converted to a task",
            });
        }
        const { title, description, clientId, projectId, assignedToId, dueDate, priority = "MEDIUM", } = req.body || {};
        const firstMsg = thread.messages?.[0];
        const taskTitle = String(title || thread.subject || "Email Request").trim();
        const taskDesc = description ??
            (firstMsg?.textBody
                ? `From: ${firstMsg.fromEmail}\n\n${firstMsg.textBody}`
                : `Created from Shared Inbox email (${thread.participantEmail})`);
        const startDt = new Date();
        const dueDt = dueDate
            ? new Date(dueDate)
            : new Date(startDt.getTime() + 3 * 24 * 60 * 60 * 1000);
        const targetClientId = clientId ?? thread.clientId ?? null;
        const targetAssigneeId = assignedToId ?? thread.assignedToId ?? null;
        const createdTask = await prisma.$transaction(async (tx) => {
            const task = await tx.task.create({
                data: {
                    title: taskTitle,
                    description: taskDesc,
                    clientId: targetClientId,
                    projectId: projectId || null,
                    assignedToId: targetAssigneeId,
                    startDate: startDt,
                    dueDate: dueDt,
                    priority,
                    status: "OPEN",
                    createdById: userId || null,
                    ...(targetAssigneeId
                        ? {
                            assignees: {
                                create: [{ userId: targetAssigneeId }],
                            },
                        }
                        : {}),
                },
            });
            await tx.taskOccurrence.create({
                data: {
                    taskId: task.id,
                    title: taskTitle,
                    description: taskDesc,
                    startDate: startDt,
                    dueDate: dueDt,
                    assignedToId: targetAssigneeId,
                    priority,
                    status: "OPEN",
                    occurrenceIndex: 0,
                    clientId: targetClientId,
                    projectId: projectId || null,
                    ...(targetAssigneeId
                        ? {
                            assignees: {
                                create: [{ userId: targetAssigneeId }],
                            },
                        }
                        : {}),
                },
            });
            // Carry over email attachments into TaskAttachment
            const attachmentKeys = [];
            for (const msg of thread.messages || []) {
                if (Array.isArray(msg.attachments)) {
                    for (const att of msg.attachments) {
                        if (att?.spacesKey)
                            attachmentKeys.push(String(att.spacesKey));
                    }
                }
            }
            if (attachmentKeys.length > 0) {
                const uniqueKeys = Array.from(new Set(attachmentKeys));
                await tx.taskAttachment.createMany({
                    data: uniqueKeys.map((key) => ({ taskId: task.id, key })),
                });
            }
            await tx.inboxThread.update({
                where: { id },
                data: {
                    taskId: task.id,
                    assignedToId: targetAssigneeId,
                    status: "IN_PROGRESS",
                },
            });
            return task;
        });
        const corePrisma = (0, container_1.getCorePrisma)();
        const [orgRecord, assigneeUser, linkedClient] = await Promise.all([
            orgId
                ? corePrisma.organization
                    .findUnique({ where: { id: orgId }, select: { name: true } })
                    .catch(() => null)
                : Promise.resolve(null),
            targetAssigneeId
                ? corePrisma.user
                    .findUnique({
                    where: { id: targetAssigneeId },
                    select: { id: true, name: true, email: true },
                })
                    .catch(() => null)
                : Promise.resolve(null),
            targetClientId
                ? prisma.client
                    .findUnique({
                    where: { id: targetClientId },
                    select: { id: true, name: true, email: true },
                })
                    .catch(() => null)
                : Promise.resolve(null),
        ]);
        const orgName = orgRecord?.name || "Team";
        const dueStr = dueDt.toLocaleDateString("en-IN");
        if (targetAssigneeId) {
            const io = (0, socket_1.getSocketIO)();
            if (io) {
                await (0, notify_1.notifyUsers)({
                    orgPrisma: prisma,
                    io,
                    orgId,
                    recipients: [targetAssigneeId],
                    payload: {
                        type: "TASK_ASSIGNED",
                        title: "New Task from Shared Inbox",
                        body: `Task "${taskTitle}" was created from an email (${thread.participantEmail}).`,
                        taskId: createdTask.id,
                        actorId: userId ?? null,
                    },
                }).catch(() => { });
            }
            if (assigneeUser?.email) {
                await (0, orgEmailDispatcher_1.sendOrgEmail)(prisma, {
                    to: assigneeUser.email,
                    subject: `New Task Assigned: ${taskTitle}`,
                    text: `Hello ${assigneeUser.name || "Team Member"},\n\nA new task has been assigned to you from the Shared Inbox:\n\nTask: ${taskTitle}\nClient/Sender: ${linkedClient?.name || thread.participantName || thread.participantEmail}\nPriority: ${priority}\nDue Date: ${dueStr}\n\nPlease check TaskBizz for full details.`,
                    html: `
            <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #111827;">
              <h2 style="color: #1E3A8A;">New Task Assigned — ${orgName}</h2>
              <p>Hello <strong>${assigneeUser.name || "Team Member"}</strong>,</p>
              <p>A new task has been created from the Shared Inbox and assigned to you:</p>
              <ul>
                <li><strong>Task:</strong> ${taskTitle}</li>
                <li><strong>Client / Sender:</strong> ${linkedClient?.name || thread.participantName || thread.participantEmail}</li>
                <li><strong>Priority:</strong> ${priority}</li>
                <li><strong>Due Date:</strong> ${dueStr}</li>
              </ul>
              <p>Please open TaskBizz to view and work on this task.</p>
            </div>
          `,
                }).catch((e) => console.warn("[inbox] Assignee email failed:", e));
            }
        }
        // Send confirmation email to the client / sender
        const clientEmail = linkedClient?.email || thread.participantEmail;
        if (clientEmail) {
            const clientDisplayName = linkedClient?.name || thread.participantName || "Sir/Madam";
            await (0, orgEmailDispatcher_1.sendOrgEmail)(prisma, {
                to: clientEmail,
                subject: `Request Logged: ${taskTitle}`,
                text: `Hello ${clientDisplayName},\n\nWe have received your email and created a task to track your request:\n\nTask: ${taskTitle}\nAssigned To: ${assigneeUser?.name || orgName}\nExpected Due Date: ${dueStr}\n\nThank you,\n${orgName}`,
                html: `
          <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #111827;">
            <h2 style="color: #1E3A8A;">Request Received — ${orgName}</h2>
            <p>Hello <strong>${clientDisplayName}</strong>,</p>
            <p>We have received your email and created a task to track your request:</p>
            <ul>
              <li><strong>Task:</strong> ${taskTitle}</li>
              <li><strong>Assigned To:</strong> ${assigneeUser?.name || orgName}</li>
              <li><strong>Target Due Date:</strong> ${dueStr}</li>
            </ul>
            <p>We will keep you updated on the progress.<br/>Thank you,<br/><strong>${orgName}</strong></p>
          </div>
        `,
            }).catch((e) => console.warn("[inbox] Client confirmation email failed:", e));
        }
        return res.status(201).json({
            ok: true,
            task: createdTask,
        });
    }
    catch (err) {
        console.error("convertInboxThreadToTask error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to convert email to task",
        });
    }
}
