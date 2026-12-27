"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.syncOrgInbox = syncOrgInbox;
// src/services/inboxSyncService.ts
const imapflow_1 = require("imapflow");
const mailparser_1 = require("mailparser");
const cryptoUtils_1 = require("../utils/cryptoUtils");
const spacesUtils_1 = require("../utils/spacesUtils");
function normalizeSubject(subject) {
    return String(subject || "(No Subject)")
        .replace(/^((re|fw|fwd)\s*:\s*)+/gi, "")
        .trim()
        .toLowerCase();
}
function makeSnippet(text) {
    if (!text)
        return null;
    const clean = text.replace(/\s+/g, " ").trim();
    return clean.length > 160 ? `${clean.slice(0, 157)}...` : clean;
}
async function syncOrgInbox(orgId, orgPrisma) {
    const config = await orgPrisma.orgEmailConfig.findFirst();
    if (!config || !config.addonEnabled || !config.imapEnabled || !config.imapHost) {
        return { syncedCount: 0, lastSyncedUid: config?.lastSyncedUid || 0 };
    }
    const password = (0, cryptoUtils_1.decryptSecret)(config.smtpPassEncrypted);
    const client = new imapflow_1.ImapFlow({
        host: config.imapHost,
        port: Number(config.imapPort) || 993,
        secure: Boolean(config.imapSecure),
        auth: {
            user: config.smtpUser,
            pass: password,
        },
        logger: false,
    });
    let syncedCount = 0;
    let maxUid = Number(config.lastSyncedUid || 0);
    try {
        await client.connect();
        const lock = await client.getMailboxLock("INBOX");
        try {
            const mailbox = client.mailbox;
            const totalMessages = mailbox && typeof mailbox === "object" && "exists" in mailbox
                ? Number(mailbox.exists || 0)
                : 0;
            if (totalMessages === 0) {
                await orgPrisma.orgEmailConfig.update({
                    where: { id: config.id },
                    data: { lastSyncedAt: new Date() },
                });
                return { syncedCount: 0, lastSyncedUid: maxUid };
            }
            // First sync: fetch last 25 messages by sequence range; subsequent syncs: fetch UID > lastSyncedUid
            const fetchRange = maxUid > 0
                ? `${maxUid + 1}:*`
                : `${Math.max(1, totalMessages - 24)}:${totalMessages}`;
            const useUid = maxUid > 0;
            for await (const msg of client.fetch(fetchRange, { uid: true, source: true }, { uid: useUid })) {
                const uid = Number(msg.uid);
                if (uid <= maxUid)
                    continue;
                if (uid > maxUid)
                    maxUid = uid;
                if (!msg.source)
                    continue;
                const parsed = await (0, mailparser_1.simpleParser)(msg.source);
                const messageId = parsed.messageId
                    ? String(parsed.messageId).trim()
                    : `imap-uid-${uid}-${Date.now()}`;
                // Skip duplicates
                const existingMsg = await orgPrisma.inboxMessage.findUnique({
                    where: { messageId },
                    select: { id: true },
                });
                if (existingMsg)
                    continue;
                const fromAddr = parsed.from?.value?.[0];
                const fromEmail = String(fromAddr?.address || "").trim().toLowerCase();
                const fromName = fromAddr?.name ? String(fromAddr.name).trim() : null;
                const toVal = Array.isArray(parsed.to)
                    ? parsed.to[0]?.value?.[0]?.address
                    : parsed.to?.value?.[0]?.address;
                const toEmail = String(toVal || config.fromEmail || "").trim().toLowerCase();
                const ccEmails = Array.isArray(parsed.cc)
                    ? parsed.cc
                        .flatMap((c) => c.value.map((v) => v.address))
                        .filter(Boolean)
                        .join(", ")
                    : parsed.cc?.value?.map((v) => v.address).filter(Boolean).join(", ") || null;
                const subject = String(parsed.subject || "(No Subject)").trim();
                const normSubj = normalizeSubject(subject);
                const textBody = parsed.text ? String(parsed.text) : null;
                const htmlBody = typeof parsed.html === "string" ? parsed.html : null;
                const sentAt = parsed.date ? new Date(parsed.date) : new Date();
                const inReplyTo = parsed.inReplyTo ? String(parsed.inReplyTo).trim() : null;
                const ownEmail = String(config.fromEmail || "").trim().toLowerCase();
                const isOutbound = fromEmail === ownEmail;
                const participantEmail = isOutbound ? toEmail : fromEmail;
                // Match client by participantEmail
                let matchedClientId = null;
                if (participantEmail) {
                    const clientRow = await orgPrisma.client.findFirst({
                        where: { email: { equals: participantEmail, mode: "insensitive" } },
                        select: { id: true },
                    });
                    if (clientRow)
                        matchedClientId = clientRow.id;
                }
                // Upload attachments to Spaces (if configured)
                const storedAttachments = [];
                if (Array.isArray(parsed.attachments) && parsed.attachments.length > 0) {
                    for (const att of parsed.attachments) {
                        let spacesKey = null;
                        if (process.env.SPACES_BUCKET && att.content) {
                            try {
                                const fakeFile = {
                                    originalname: att.filename || "attachment",
                                    mimetype: att.contentType || "application/octet-stream",
                                    buffer: att.content,
                                    size: att.size || att.content.length,
                                };
                                spacesKey = await (0, spacesUtils_1.uploadFileToSpaces)(fakeFile, orgId);
                            }
                            catch (upErr) {
                                console.warn("[inboxSync] Failed attachment upload:", upErr);
                            }
                        }
                        storedAttachments.push({
                            fileName: att.filename || "attachment",
                            mimeType: att.contentType || "application/octet-stream",
                            size: att.size || att.content?.length || 0,
                            spacesKey,
                        });
                    }
                }
                // Find or create thread
                let thread = null;
                if (inReplyTo) {
                    const parentMsg = await orgPrisma.inboxMessage.findUnique({
                        where: { messageId: inReplyTo },
                        select: { threadId: true },
                    });
                    if (parentMsg) {
                        thread = await orgPrisma.inboxThread.findUnique({
                            where: { id: parentMsg.threadId },
                        });
                    }
                }
                if (!thread && participantEmail) {
                    thread = await orgPrisma.inboxThread.findFirst({
                        where: {
                            participantEmail,
                            normalizedSubject: normSubj,
                            status: { not: "ARCHIVED" },
                        },
                        orderBy: { lastMessageAt: "desc" },
                    });
                }
                const snippet = makeSnippet(textBody);
                if (!thread) {
                    thread = await orgPrisma.inboxThread.create({
                        data: {
                            subject,
                            normalizedSubject: normSubj,
                            clientId: matchedClientId,
                            participantEmail: participantEmail || fromEmail || "unknown",
                            participantName: isOutbound ? null : fromName,
                            status: "OPEN",
                            isRead: isOutbound,
                            lastMessageAt: sentAt,
                            snippet,
                        },
                    });
                }
                else {
                    await orgPrisma.inboxThread.update({
                        where: { id: thread.id },
                        data: {
                            lastMessageAt: sentAt > thread.lastMessageAt ? sentAt : thread.lastMessageAt,
                            snippet: snippet || thread.snippet,
                            ...(!isOutbound ? { isRead: false, status: "OPEN" } : {}),
                            ...(!thread.clientId && matchedClientId ? { clientId: matchedClientId } : {}),
                        },
                    });
                }
                await orgPrisma.inboxMessage.create({
                    data: {
                        threadId: thread.id,
                        direction: isOutbound ? "OUTBOUND" : "INBOUND",
                        messageId,
                        inReplyTo,
                        imapUid: uid,
                        fromEmail: fromEmail || "unknown",
                        fromName,
                        toEmail: toEmail || ownEmail,
                        ccEmails,
                        subject,
                        textBody,
                        htmlBody,
                        attachments: storedAttachments.length > 0 ? storedAttachments : undefined,
                        sentAt,
                    },
                });
                // If thread is already converted to a task, auto-attach new Spaces files to that Task
                if (thread.taskId && storedAttachments.length > 0) {
                    const newKeys = storedAttachments
                        .map((a) => a.spacesKey)
                        .filter(Boolean);
                    if (newKeys.length > 0) {
                        await orgPrisma.taskAttachment
                            .createMany({
                            data: newKeys.map((key) => ({ taskId: thread.taskId, key })),
                        })
                            .catch((e) => console.warn("[inboxSync] Failed linking attachment to task:", e));
                    }
                }
                syncedCount++;
            }
            await orgPrisma.orgEmailConfig.update({
                where: { id: config.id },
                data: {
                    lastSyncedUid: maxUid,
                    lastSyncedAt: new Date(),
                },
            });
        }
        finally {
            lock.release();
        }
    }
    finally {
        await client.logout().catch(() => { });
    }
    return { syncedCount, lastSyncedUid: maxUid };
}
