"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getInvoiceSettings = getInvoiceSettings;
exports.updateInvoiceSettings = updateInvoiceSettings;
exports.getUnbilledTasks = getUnbilledTasks;
exports.createInvoice = createInvoice;
exports.listInvoices = listInvoices;
exports.getInvoiceById = getInvoiceById;
exports.updateInvoice = updateInvoice;
exports.cancelInvoice = cancelInvoice;
exports.recordInvoicePayment = recordInvoicePayment;
exports.downloadInvoicePdf = downloadInvoicePdf;
exports.sendInvoice = sendInvoice;
const dayjs_1 = __importDefault(require("dayjs"));
const container_1 = require("../di/container");
const walletRates_1 = require("../config/walletRates");
const clientInvoicePdf_1 = require("../utils/clientInvoicePdf");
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
async function getOrInitSettings(prisma, orgId) {
    let settings = await prisma.invoiceSettings.findFirst();
    if (!settings) {
        let firmName = "My Firm";
        try {
            const corePrisma = (0, container_1.getCorePrisma)();
            const org = await corePrisma.organization.findUnique({
                where: { id: orgId },
                select: { name: true },
            });
            if (org?.name)
                firmName = org.name;
        }
        catch {
            // Fallback to default name
        }
        settings = await prisma.invoiceSettings.create({
            data: {
                firmName,
                prefix: "INV",
                nextNumber: 1,
                padding: 4,
                gstEnabled: true,
                defaultTaxRate: 18,
                defaultSacCode: "998231",
                defaultDueDays: 15,
            },
        });
    }
    return settings;
}
function formatInvoice(inv) {
    if (!inv)
        return null;
    return {
        ...inv,
        subtotalRupees: (0, walletRates_1.paiseToRupees)(inv.subtotalPaise),
        discountRupees: (0, walletRates_1.paiseToRupees)(inv.discountPaise),
        cgstRupees: (0, walletRates_1.paiseToRupees)(inv.cgstPaise),
        sgstRupees: (0, walletRates_1.paiseToRupees)(inv.sgstPaise),
        igstRupees: (0, walletRates_1.paiseToRupees)(inv.igstPaise),
        totalRupees: (0, walletRates_1.paiseToRupees)(inv.totalPaise),
        paidRupees: (0, walletRates_1.paiseToRupees)(inv.paidPaise),
        balanceRupees: (0, walletRates_1.paiseToRupees)(inv.balancePaise),
        items: Array.isArray(inv.items)
            ? inv.items.map((it) => ({
                ...it,
                rateRupees: (0, walletRates_1.paiseToRupees)(it.ratePaise),
                discountRupees: (0, walletRates_1.paiseToRupees)(it.discountPaise),
                taxableRupees: (0, walletRates_1.paiseToRupees)(it.taxablePaise),
                taxRupees: (0, walletRates_1.paiseToRupees)(it.taxPaise),
                totalRupees: (0, walletRates_1.paiseToRupees)(it.totalPaise),
            }))
            : undefined,
        payments: Array.isArray(inv.payments)
            ? inv.payments.map((p) => ({
                ...p,
                amountRupees: (0, walletRates_1.paiseToRupees)(p.amountPaise),
            }))
            : undefined,
    };
}
async function enrichInvoiceItems(db, items) {
    const itemClientIds = Array.from(new Set(items.map((i) => i.clientId).filter(Boolean)));
    const itemClientMap = new Map();
    if (itemClientIds.length > 0) {
        const foundClients = await db.client.findMany({
            where: { id: { in: itemClientIds } },
            select: { id: true, name: true, panNumber: true },
        });
        for (const c of foundClients)
            itemClientMap.set(c.id, c);
    }
    // Resolve taskId (accepts either Task.id or TaskOccurrence.id)
    const rawTaskIds = Array.from(new Set(items.map((i) => i.taskId).filter(Boolean)));
    const validTaskIdMap = new Map();
    if (rawTaskIds.length > 0) {
        const [foundTasks, foundOccurrences] = await Promise.all([
            db.task.findMany({
                where: { id: { in: rawTaskIds } },
                select: { id: true },
            }),
            db.taskOccurrence.findMany({
                where: { id: { in: rawTaskIds } },
                select: { id: true, taskId: true },
            }),
        ]);
        for (const t of foundTasks)
            validTaskIdMap.set(t.id, t.id);
        for (const o of foundOccurrences) {
            if (!validTaskIdMap.has(o.id)) {
                validTaskIdMap.set(o.id, o.taskId);
            }
        }
    }
    // Resolve optional catalog items (by catalogItemId or itemCode)
    const catalogIds = Array.from(new Set(items.map((i) => i.catalogItemId).filter(Boolean)));
    const catalogCodes = Array.from(new Set(items.map((i) => i.itemCode).filter(Boolean).map((c) => String(c).trim().toUpperCase())));
    const catalogById = new Map();
    const catalogByCode = new Map();
    if (catalogIds.length > 0 || catalogCodes.length > 0) {
        const foundCatalog = await db.invoiceCatalogItem
            .findMany({
            where: {
                OR: [
                    ...(catalogIds.length > 0 ? [{ id: { in: catalogIds } }] : []),
                    ...(catalogCodes.length > 0 ? [{ itemCode: { in: catalogCodes } }] : []),
                ],
            },
        })
            .catch(() => []);
        for (const c of foundCatalog) {
            catalogById.set(c.id, c);
            catalogByCode.set(String(c.itemCode).toUpperCase(), c);
        }
    }
    return items.map((item) => {
        const member = item.clientId ? itemClientMap.get(item.clientId) : null;
        const resolvedTaskId = item.taskId
            ? validTaskIdMap.get(item.taskId) ?? null
            : null;
        const cat = (item.catalogItemId ? catalogById.get(item.catalogItemId) : null) ||
            (item.itemCode ? catalogByCode.get(String(item.itemCode).trim().toUpperCase()) : null);
        return {
            ...item,
            taskId: resolvedTaskId,
            catalogItemId: cat?.id ?? item.catalogItemId ?? null,
            itemCode: cat?.itemCode ?? item.itemCode ?? null,
            description: item.description ||
                (cat ? (cat.description ? `${cat.name} - ${cat.description}` : cat.name) : ""),
            sacCode: item.sacCode ?? cat?.hsnSacCode ?? undefined,
            ratePaise: item.ratePaise != null
                ? item.ratePaise
                : item.rate != null
                    ? undefined
                    : cat?.pricePaise,
            taxRate: item.taxRate !== undefined ? item.taxRate : cat?.taxRate,
            memberName: item.memberName || member?.name || null,
            memberPan: item.memberPan || member?.panNumber || null,
        };
    });
}
function computeLineItemsAndTotals(itemsInput, settings, isInterState, type) {
    let subtotalPaise = 0;
    let totalDiscountPaise = 0;
    let totalTaxPaise = 0;
    let grandTotalPaise = 0;
    const computedItems = itemsInput.map((item) => {
        const quantity = Math.max(0.01, Number(item.quantity ?? 1));
        const ratePaise = item.ratePaise != null
            ? Math.round(Number(item.ratePaise))
            : (0, walletRates_1.rupeesToPaise)(Number(item.rate ?? 0));
        const discountPaise = item.discountPaise != null
            ? Math.round(Number(item.discountPaise))
            : (0, walletRates_1.rupeesToPaise)(Number(item.discount ?? 0));
        const grossPaise = Math.round(quantity * ratePaise);
        const taxablePaise = Math.max(0, grossPaise - discountPaise);
        const applyTax = type !== "PROFORMA" ? settings.gstEnabled : settings.gstEnabled;
        const taxRate = applyTax
            ? Number(item.taxRate ?? settings.defaultTaxRate ?? 0)
            : 0;
        const taxPaise = Math.round((taxablePaise * taxRate) / 100);
        const totalPaise = taxablePaise + taxPaise;
        subtotalPaise += grossPaise;
        totalDiscountPaise += discountPaise;
        totalTaxPaise += taxPaise;
        grandTotalPaise += totalPaise;
        return {
            clientId: item.clientId || null,
            memberName: item.memberName || null,
            memberPan: item.memberPan || null,
            taskId: item.taskId || null,
            catalogItemId: item.catalogItemId || null,
            itemCode: item.itemCode || null,
            description: String(item.description || "").trim(),
            sacCode: item.sacCode || settings.defaultSacCode || null,
            quantity,
            ratePaise,
            discountPaise,
            taxRate,
            taxablePaise,
            taxPaise,
            totalPaise,
        };
    });
    const igstPaise = isInterState ? totalTaxPaise : 0;
    const cgstPaise = isInterState ? 0 : Math.floor(totalTaxPaise / 2);
    const sgstPaise = isInterState ? 0 : totalTaxPaise - cgstPaise;
    return {
        computedItems,
        subtotalPaise,
        discountPaise: totalDiscountPaise,
        cgstPaise,
        sgstPaise,
        igstPaise,
        totalPaise: grandTotalPaise,
    };
}
/* ------------------ Invoice Settings ------------------ */
async function getInvoiceSettings(req, res) {
    try {
        const orgId = req.user?.orgId;
        const prisma = await resolveOrgPrisma(req);
        const settings = await getOrInitSettings(prisma, orgId);
        return res.json({ ok: true, settings });
    }
    catch (err) {
        console.error("getInvoiceSettings error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to load invoice settings" });
    }
}
async function updateInvoiceSettings(req, res) {
    try {
        const orgId = req.user?.orgId;
        const prisma = await resolveOrgPrisma(req);
        const current = await getOrInitSettings(prisma, orgId);
        const allowedFields = [
            "firmName",
            "gstin",
            "pan",
            "address",
            "city",
            "state",
            "pincode",
            "email",
            "phone",
            "logoUrl",
            "prefix",
            "nextNumber",
            "padding",
            "gstEnabled",
            "defaultTaxRate",
            "defaultSacCode",
            "bankName",
            "accountName",
            "accountNumber",
            "ifscCode",
            "upiId",
            "defaultDueDays",
            "defaultNotes",
            "defaultTerms",
        ];
        const data = {};
        for (const key of allowedFields) {
            if (req.body[key] !== undefined) {
                data[key] = req.body[key];
            }
        }
        const settings = await prisma.invoiceSettings.update({
            where: { id: current.id },
            data,
        });
        return res.json({ ok: true, settings });
    }
    catch (err) {
        console.error("updateInvoiceSettings error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to update invoice settings" });
    }
}
/* ------------------ Unbilled Tasks Lookup ------------------ */
/**
 * GET /api/invoices/unbilled-tasks?clientId=... OR ?clientGroupId=...
 * Fetches unbilled tasks for a single client or across all members of a ClientGroup.
 */
async function getUnbilledTasks(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const { clientId, clientGroupId, includeOpen } = req.query;
        if (!clientId && !clientGroupId) {
            return res.status(400).json({
                ok: false,
                message: "Provide either clientId or clientGroupId",
            });
        }
        let clientIds = [];
        let clientsMap = new Map();
        if (clientGroupId) {
            const group = await prisma.clientGroup.findUnique({
                where: { id: clientGroupId },
                include: {
                    members: {
                        select: { id: true, name: true, panNumber: true, gstNumber: true },
                    },
                },
            });
            if (!group) {
                return res.status(404).json({ ok: false, message: "Client group not found" });
            }
            for (const m of group.members) {
                clientIds.push(m.id);
                clientsMap.set(m.id, m);
            }
        }
        else if (clientId) {
            const client = await prisma.client.findUnique({
                where: { id: clientId },
                select: { id: true, name: true, panNumber: true, gstNumber: true },
            });
            if (!client) {
                return res.status(404).json({ ok: false, message: "Client not found" });
            }
            clientIds = [client.id];
            clientsMap.set(client.id, client);
        }
        if (clientIds.length === 0) {
            return res.json({ ok: true, tasks: [] });
        }
        const taskWhere = {
            clientId: { in: clientIds },
            isBilled: false,
        };
        if (includeOpen !== "true") {
            taskWhere.status = { in: ["COMPLETED", "APPROVED"] };
        }
        const occWhere = {
            clientId: { in: clientIds },
            task: { isBilled: false },
        };
        if (includeOpen !== "true") {
            occWhere.OR = [
                { isCompleted: true },
                { status: { in: ["COMPLETED", "APPROVED"] } },
            ];
        }
        const [tasks, occurrences] = await Promise.all([
            prisma.task.findMany({
                where: taskWhere,
                orderBy: { dueDate: "desc" },
                select: {
                    id: true,
                    title: true,
                    description: true,
                    status: true,
                    dueDate: true,
                    updatedAt: true,
                    clientId: true,
                    project: {
                        select: {
                            id: true,
                            name: true,
                            defaultCatalogItem: {
                                select: {
                                    id: true,
                                    itemCode: true,
                                    name: true,
                                    description: true,
                                    hsnSacCode: true,
                                    pricePaise: true,
                                    taxRate: true,
                                    isActive: true,
                                },
                            },
                        },
                    },
                },
            }),
            prisma.taskOccurrence.findMany({
                where: occWhere,
                orderBy: { dueDate: "desc" },
                select: {
                    id: true,
                    taskId: true,
                    title: true,
                    description: true,
                    status: true,
                    isCompleted: true,
                    completedAt: true,
                    dueDate: true,
                    updatedAt: true,
                    clientId: true,
                    task: {
                        select: {
                            project: {
                                select: {
                                    id: true,
                                    name: true,
                                    defaultCatalogItem: {
                                        select: {
                                            id: true,
                                            itemCode: true,
                                            name: true,
                                            description: true,
                                            hsnSacCode: true,
                                            pricePaise: true,
                                            taxRate: true,
                                            isActive: true,
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            }),
        ]);
        // Prefer completed occurrences when present; include standalone completed master tasks too
        const taskIdsFromOccurrences = new Set(occurrences.map((o) => o.taskId));
        const standaloneTasks = tasks.filter((t) => !taskIdsFromOccurrences.has(t.id));
        const enrichedOccurrences = occurrences.map((o) => {
            const c = o.clientId ? clientsMap.get(o.clientId) : null;
            const isDone = o.isCompleted || o.status === "COMPLETED" || o.status === "APPROVED";
            const completedAt = o.completedAt ?? (isDone ? o.updatedAt : null);
            const rawCat = o.task?.project?.defaultCatalogItem;
            const catalogItem = rawCat && rawCat.isActive !== false
                ? {
                    id: rawCat.id,
                    itemCode: rawCat.itemCode,
                    name: rawCat.name,
                    description: rawCat.description,
                    hsnSacCode: rawCat.hsnSacCode,
                    pricePaise: rawCat.pricePaise,
                    priceRupees: (0, walletRates_1.paiseToRupees)(rawCat.pricePaise || 0),
                    taxRate: rawCat.taxRate,
                }
                : null;
            return {
                id: o.id, // unique TaskOccurrence.id so recurring occurrences don't collide in UI selection
                taskId: o.taskId, // master Task.id for InvoiceItem linkage
                occurrenceId: o.id,
                title: o.title,
                description: o.description,
                status: o.isCompleted ? "COMPLETED" : o.status,
                dueDate: o.dueDate,
                dueDateFormatted: o.dueDate
                    ? (0, dayjs_1.default)(o.dueDate).format("DD MMM YYYY")
                    : null,
                completedAt,
                completedAtFormatted: completedAt
                    ? (0, dayjs_1.default)(completedAt).format("DD MMM YYYY")
                    : null,
                periodMonth: o.dueDate
                    ? (0, dayjs_1.default)(o.dueDate).format("MMM YYYY")
                    : completedAt
                        ? (0, dayjs_1.default)(completedAt).format("MMM YYYY")
                        : null,
                clientId: o.clientId,
                project: o.task?.project
                    ? { id: o.task.project.id, name: o.task.project.name }
                    : null,
                catalogItem,
                clientName: c?.name ?? null,
                clientPan: c?.panNumber ?? null,
            };
        });
        const enrichedTasks = standaloneTasks.map((t) => {
            const c = t.clientId ? clientsMap.get(t.clientId) : null;
            const isDone = t.status === "COMPLETED" || t.status === "APPROVED";
            const completedAt = isDone ? t.updatedAt : null;
            const rawCat = t.project?.defaultCatalogItem;
            const catalogItem = rawCat && rawCat.isActive !== false
                ? {
                    id: rawCat.id,
                    itemCode: rawCat.itemCode,
                    name: rawCat.name,
                    description: rawCat.description,
                    hsnSacCode: rawCat.hsnSacCode,
                    pricePaise: rawCat.pricePaise,
                    priceRupees: (0, walletRates_1.paiseToRupees)(rawCat.pricePaise || 0),
                    taxRate: rawCat.taxRate,
                }
                : null;
            return {
                ...t,
                project: t.project ? { id: t.project.id, name: t.project.name } : null,
                catalogItem,
                taskId: t.id,
                occurrenceId: null,
                dueDateFormatted: t.dueDate
                    ? (0, dayjs_1.default)(t.dueDate).format("DD MMM YYYY")
                    : null,
                completedAt,
                completedAtFormatted: completedAt
                    ? (0, dayjs_1.default)(completedAt).format("DD MMM YYYY")
                    : null,
                periodMonth: t.dueDate
                    ? (0, dayjs_1.default)(t.dueDate).format("MMM YYYY")
                    : completedAt
                        ? (0, dayjs_1.default)(completedAt).format("MMM YYYY")
                        : null,
                clientName: c?.name ?? null,
                clientPan: c?.panNumber ?? null,
            };
        });
        return res.json({
            ok: true,
            tasks: [...enrichedOccurrences, ...enrichedTasks],
        });
    }
    catch (err) {
        console.error("getUnbilledTasks error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to load unbilled tasks" });
    }
}
/* ------------------ Create Invoice (Single or Group) ------------------ */
async function createInvoice(req, res) {
    try {
        const orgId = req.user?.orgId;
        const userId = req.user?.id;
        const prisma = await resolveOrgPrisma(req);
        const settings = await getOrInitSettings(prisma, orgId);
        const { type = "TAX_INVOICE", status = "DRAFT", clientId, clientGroupId, issueDate, dueDate, items = [], notes, terms, billToOverride = {}, } = req.body;
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ ok: false, message: "At least one invoice item is required" });
        }
        const isGroupInvoice = Boolean(clientGroupId);
        // Resolve Billing Snapshot
        let billToName = billToOverride.name || "";
        let billToGstin = billToOverride.gstin || null;
        let billToPan = billToOverride.pan || null;
        let billToAddress = billToOverride.address || null;
        let billToState = billToOverride.state || null;
        let billToEmail = billToOverride.email || null;
        let billToMobile = billToOverride.mobile || null;
        if (clientGroupId) {
            const group = await prisma.clientGroup.findUnique({
                where: { id: clientGroupId },
                include: { primaryClient: true },
            });
            if (!group) {
                return res.status(404).json({ ok: false, message: "Client group not found" });
            }
            const primary = group.primaryClient;
            billToName = billToName || group.billingName || primary?.name || group.name;
            billToGstin = billToGstin ?? group.billingGstin ?? primary?.gstNumber ?? null;
            billToPan = billToPan ?? primary?.panNumber ?? null;
            billToAddress =
                billToAddress ??
                    group.billingAddress ??
                    ([primary?.address, primary?.city, primary?.pincode].filter(Boolean).join(", ") || null);
            billToState = billToState ?? group.billingState ?? primary?.state ?? null;
            billToEmail = billToEmail ?? group.billingEmail ?? primary?.email ?? null;
            billToMobile = billToMobile ?? group.billingMobile ?? primary?.mobile ?? null;
        }
        else if (clientId) {
            const client = await prisma.client.findUnique({ where: { id: clientId } });
            if (!client) {
                return res.status(404).json({ ok: false, message: "Client not found" });
            }
            billToName = billToName || client.name;
            billToGstin = billToGstin ?? client.gstNumber ?? null;
            billToPan = billToPan ?? client.panNumber ?? null;
            billToAddress =
                billToAddress ??
                    ([client.address, client.city, client.pincode].filter(Boolean).join(", ") || null);
            billToState = billToState ?? client.state ?? null;
            billToEmail = billToEmail ?? client.email ?? null;
            billToMobile = billToMobile ?? client.mobile ?? null;
        }
        if (!billToName) {
            return res.status(400).json({
                ok: false,
                message: "Provide clientId, clientGroupId, or billToOverride.name",
            });
        }
        const enrichedItems = await enrichInvoiceItems(prisma, items);
        const isInterState = Boolean(settings.state &&
            billToState &&
            settings.state.trim().toLowerCase() !== billToState.trim().toLowerCase());
        const { computedItems, subtotalPaise, discountPaise, cgstPaise, sgstPaise, igstPaise, totalPaise, } = computeLineItemsAndTotals(enrichedItems, settings, isInterState, type);
        const parsedIssueDate = issueDate ? new Date(issueDate) : new Date();
        const parsedDueDate = dueDate
            ? new Date(dueDate)
            : (0, dayjs_1.default)(parsedIssueDate).add(settings.defaultDueDays || 15, "day").toDate();
        const taskIdsToMark = Array.from(new Set(computedItems.map((i) => i.taskId).filter(Boolean)));
        const created = await prisma.$transaction(async (tx) => {
            // Atomically allocate next invoice number
            const freshSettings = await tx.invoiceSettings.findUnique({
                where: { id: settings.id },
            });
            const seq = freshSettings.nextNumber;
            const padded = String(seq).padStart(freshSettings.padding || 4, "0");
            const invoiceNumber = type === "PROFORMA"
                ? `PI-${padded}`
                : type === "CREDIT_NOTE"
                    ? `CN-${padded}`
                    : `${freshSettings.prefix || "INV"}-${padded}`;
            await tx.invoiceSettings.update({
                where: { id: settings.id },
                data: { nextNumber: { increment: 1 } },
            });
            const inv = await tx.invoice.create({
                data: {
                    invoiceNumber,
                    type,
                    status: status === "SENT" ? "SENT" : "DRAFT",
                    clientId: clientId || null,
                    clientGroupId: clientGroupId || null,
                    isGroupInvoice,
                    billToName,
                    billToGstin,
                    billToPan,
                    billToAddress,
                    billToState,
                    billToEmail,
                    billToMobile,
                    issueDate: parsedIssueDate,
                    dueDate: parsedDueDate,
                    placeOfSupply: billToState || settings.state || null,
                    isInterState,
                    subtotalPaise,
                    discountPaise,
                    cgstPaise,
                    sgstPaise,
                    igstPaise,
                    totalPaise,
                    paidPaise: 0,
                    balancePaise: totalPaise,
                    notes: notes ?? settings.defaultNotes ?? null,
                    terms: terms ?? settings.defaultTerms ?? null,
                    createdById: userId || null,
                    items: {
                        create: computedItems,
                    },
                },
                include: {
                    items: true,
                    payments: true,
                    clientGroup: { select: { id: true, name: true } },
                    client: { select: { id: true, name: true } },
                },
            });
            if (taskIdsToMark.length > 0 && type !== "PROFORMA") {
                await tx.task.updateMany({
                    where: { id: { in: taskIdsToMark } },
                    data: { isBilled: true },
                });
            }
            return inv;
        });
        return res.status(201).json({ ok: true, invoice: formatInvoice(created) });
    }
    catch (err) {
        console.error("createInvoice error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to create invoice" });
    }
}
/* ------------------ List & Read Invoices ------------------ */
async function listInvoices(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const { status, type, clientId, clientGroupId, search, from, to, page = "1", limit = "20", } = req.query;
        const pageNum = Math.max(1, parseInt(page || "1", 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit || "20", 10) || 20));
        const skip = (pageNum - 1) * limitNum;
        const where = {};
        if (status)
            where.status = status;
        if (type)
            where.type = type;
        if (clientId)
            where.clientId = clientId;
        if (clientGroupId)
            where.clientGroupId = clientGroupId;
        if (from || to) {
            where.issueDate = {};
            if (from)
                where.issueDate.gte = new Date(from);
            if (to)
                where.issueDate.lte = new Date(to);
        }
        if (search && search.trim()) {
            const q = search.trim();
            where.OR = [
                { invoiceNumber: { contains: q, mode: "insensitive" } },
                { billToName: { contains: q, mode: "insensitive" } },
            ];
        }
        const [total, items, agg] = await Promise.all([
            prisma.invoice.count({ where }),
            prisma.invoice.findMany({
                where,
                orderBy: { issueDate: "desc" },
                skip,
                take: limitNum,
                include: {
                    client: { select: { id: true, name: true } },
                    clientGroup: { select: { id: true, name: true } },
                    _count: { select: { items: true, payments: true } },
                },
            }),
            prisma.invoice.aggregate({
                where: { ...where, status: { not: "CANCELLED" }, type: "TAX_INVOICE" },
                _sum: { totalPaise: true, paidPaise: true, balancePaise: true },
            }),
        ]);
        return res.json({
            ok: true,
            page: pageNum,
            limit: limitNum,
            total,
            totalPages: Math.ceil(total / limitNum),
            summary: {
                totalBilledRupees: (0, walletRates_1.paiseToRupees)(agg._sum.totalPaise || 0),
                totalCollectedRupees: (0, walletRates_1.paiseToRupees)(agg._sum.paidPaise || 0),
                totalOutstandingRupees: (0, walletRates_1.paiseToRupees)(agg._sum.balancePaise || 0),
            },
            items: items.map(formatInvoice),
        });
    }
    catch (err) {
        console.error("listInvoices error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to list invoices" });
    }
}
async function getInvoiceById(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const invoice = await prisma.invoice.findUnique({
            where: { id },
            include: {
                items: true,
                payments: { orderBy: { paidAt: "desc" } },
                client: true,
                clientGroup: { include: { members: true } },
            },
        });
        if (!invoice) {
            return res.status(404).json({ ok: false, message: "Invoice not found" });
        }
        return res.json({ ok: true, invoice: formatInvoice(invoice) });
    }
    catch (err) {
        console.error("getInvoiceById error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to get invoice" });
    }
}
/* ------------------ Update / Cancel Invoice ------------------ */
async function updateInvoice(req, res) {
    try {
        const orgId = req.user?.orgId;
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const existing = await prisma.invoice.findUnique({
            where: { id },
            include: { items: true },
        });
        if (!existing) {
            return res.status(404).json({ ok: false, message: "Invoice not found" });
        }
        if (existing.status !== "DRAFT") {
            return res.status(400).json({
                ok: false,
                message: `Only DRAFT invoices can be edited (current status: ${existing.status})`,
            });
        }
        const settings = await getOrInitSettings(prisma, orgId);
        const { items, dueDate, notes, terms, status } = req.body;
        const updated = await prisma.$transaction(async (tx) => {
            let totalsUpdate = {};
            if (Array.isArray(items) && items.length > 0) {
                // Release previously billed tasks
                const oldTaskIds = existing.items.map((i) => i.taskId).filter(Boolean);
                if (oldTaskIds.length > 0) {
                    await tx.task.updateMany({
                        where: { id: { in: oldTaskIds } },
                        data: { isBilled: false },
                    });
                }
                const enrichedItems = await enrichInvoiceItems(tx, items);
                const { computedItems, subtotalPaise, discountPaise, cgstPaise, sgstPaise, igstPaise, totalPaise, } = computeLineItemsAndTotals(enrichedItems, settings, existing.isInterState, existing.type);
                await tx.invoiceItem.deleteMany({ where: { invoiceId: id } });
                await tx.invoiceItem.createMany({
                    data: computedItems.map((ci) => ({ ...ci, invoiceId: id })),
                });
                const newTaskIds = computedItems.map((i) => i.taskId).filter(Boolean);
                if (newTaskIds.length > 0 && existing.type !== "PROFORMA") {
                    await tx.task.updateMany({
                        where: { id: { in: newTaskIds } },
                        data: { isBilled: true },
                    });
                }
                const newBalance = Math.max(0, totalPaise - existing.paidPaise);
                totalsUpdate = {
                    subtotalPaise,
                    discountPaise,
                    cgstPaise,
                    sgstPaise,
                    igstPaise,
                    totalPaise,
                    balancePaise: newBalance,
                };
            }
            return tx.invoice.update({
                where: { id },
                data: {
                    ...(dueDate ? { dueDate: new Date(dueDate) } : {}),
                    ...(notes !== undefined ? { notes } : {}),
                    ...(terms !== undefined ? { terms } : {}),
                    ...(status ? { status } : {}),
                    ...totalsUpdate,
                },
                include: {
                    items: true,
                    payments: true,
                    client: true,
                    clientGroup: true,
                },
            });
        });
        return res.json({ ok: true, invoice: formatInvoice(updated) });
    }
    catch (err) {
        console.error("updateInvoice error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to update invoice" });
    }
}
async function cancelInvoice(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const existing = await prisma.invoice.findUnique({
            where: { id },
            include: { items: true },
        });
        if (!existing) {
            return res.status(404).json({ ok: false, message: "Invoice not found" });
        }
        const updated = await prisma.$transaction(async (tx) => {
            const taskIds = existing.items.map((i) => i.taskId).filter(Boolean);
            if (taskIds.length > 0) {
                await tx.task.updateMany({
                    where: { id: { in: taskIds } },
                    data: { isBilled: false },
                });
            }
            return tx.invoice.update({
                where: { id },
                data: { status: "CANCELLED" },
            });
        });
        return res.json({ ok: true, invoice: formatInvoice(updated) });
    }
    catch (err) {
        console.error("cancelInvoice error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to cancel invoice" });
    }
}
/* ------------------ Record Payment ------------------ */
async function recordInvoicePayment(req, res) {
    try {
        const userId = req.user?.id;
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const { amount, amountPaise: rawAmountPaise, method = "BANK_TRANSFER", referenceNo, paidAt, notes } = req.body;
        const amountPaise = rawAmountPaise != null
            ? Math.round(Number(rawAmountPaise))
            : (0, walletRates_1.rupeesToPaise)(Number(amount ?? 0));
        if (!amountPaise || amountPaise <= 0) {
            return res.status(400).json({ ok: false, message: "Payment amount must be greater than 0" });
        }
        const existing = await prisma.invoice.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ ok: false, message: "Invoice not found" });
        }
        if (existing.status === "CANCELLED") {
            return res.status(400).json({ ok: false, message: "Cannot record payment on a cancelled invoice" });
        }
        const updated = await prisma.$transaction(async (tx) => {
            await tx.invoicePayment.create({
                data: {
                    invoiceId: id,
                    amountPaise,
                    method,
                    referenceNo: referenceNo || null,
                    paidAt: paidAt ? new Date(paidAt) : new Date(),
                    notes: notes || null,
                    recordedById: userId || null,
                },
            });
            const newPaidPaise = existing.paidPaise + amountPaise;
            const newBalancePaise = Math.max(0, existing.totalPaise - newPaidPaise);
            const newStatus = newBalancePaise === 0 ? "PAID" : "PARTIALLY_PAID";
            return tx.invoice.update({
                where: { id },
                data: {
                    paidPaise: newPaidPaise,
                    balancePaise: newBalancePaise,
                    status: newStatus,
                },
                include: {
                    items: true,
                    payments: { orderBy: { paidAt: "desc" } },
                    client: true,
                    clientGroup: true,
                },
            });
        });
        return res.json({ ok: true, invoice: formatInvoice(updated) });
    }
    catch (err) {
        console.error("recordInvoicePayment error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to record payment" });
    }
}
/* ------------------ Download PDF & Send Invoice ------------------ */
async function downloadInvoicePdf(req, res) {
    try {
        const orgId = req.user?.orgId;
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const invoice = await prisma.invoice.findUnique({
            where: { id },
            include: {
                items: true,
                clientGroup: { select: { name: true } },
            },
        });
        if (!invoice) {
            return res.status(404).json({ ok: false, message: "Invoice not found" });
        }
        const settings = await getOrInitSettings(prisma, orgId);
        const buffer = await (0, clientInvoicePdf_1.generateClientInvoiceBuffer)({ invoice, settings });
        const filename = `${invoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
        return res.send(buffer);
    }
    catch (err) {
        console.error("downloadInvoicePdf error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to generate PDF" });
    }
}
async function sendInvoice(req, res) {
    try {
        const orgId = req.user?.orgId;
        const userId = req.user?.id;
        const prisma = await resolveOrgPrisma(req);
        const { id } = req.params;
        const { email, sendWhatsapp = false } = req.body || {};
        const invoice = await prisma.invoice.findUnique({
            where: { id },
            include: {
                items: true,
                clientGroup: { select: { name: true } },
            },
        });
        if (!invoice) {
            return res.status(404).json({ ok: false, message: "Invoice not found" });
        }
        const settings = await getOrInitSettings(prisma, orgId);
        const pdfBuffer = await (0, clientInvoicePdf_1.generateClientInvoiceBuffer)({ invoice, settings });
        // Upload to Spaces if configured
        let pdfKey = invoice.pdfKey || null;
        let pdfUrl = invoice.pdfUrl || null;
        try {
            const uploaded = await (0, clientInvoicePdf_1.uploadClientInvoicePdf)(orgId, invoice.invoiceNumber, pdfBuffer);
            if (uploaded) {
                pdfKey = uploaded.key;
                pdfUrl = uploaded.url;
            }
        }
        catch (uploadErr) {
            console.warn("Spaces upload failed (non-fatal):", uploadErr);
        }
        const recipientEmail = email || invoice.billToEmail;
        let emailSent = false;
        if (recipientEmail) {
            await (0, clientInvoicePdf_1.sendClientInvoiceEmail)({
                to: recipientEmail,
                firmName: settings.firmName,
                billToName: invoice.billToName,
                invoiceNumber: invoice.invoiceNumber,
                totalPaise: invoice.totalPaise,
                balancePaise: invoice.balancePaise,
                dueDate: invoice.dueDate,
                pdfBuffer,
                pdfUrl,
                orgPrisma: prisma,
            });
            emailSent = true;
        }
        let whatsappResult = null;
        if (sendWhatsapp && invoice.billToMobile) {
            whatsappResult = await (0, myoperator_1.sendTaskBizzServiceUpdate)({
                phone: invoice.billToMobile,
                organizationName: settings.firmName,
                clientName: invoice.billToName,
                work: `Invoice ${invoice.invoiceNumber} (${(0, walletRates_1.paiseToRupees)(invoice.totalPaise)} INR)`,
                dueDate: (0, dayjs_1.default)(invoice.dueDate).format("DD/MM/YYYY"),
                assignedTo: settings.firmName,
                status: invoice.status === "DRAFT" ? "SENT" : invoice.status,
                refId: `INV-${invoice.id}`,
                orgPrisma: prisma,
                clientId: invoice.clientId || undefined,
                userId,
            });
        }
        const updated = await prisma.invoice.update({
            where: { id },
            data: {
                status: invoice.status === "DRAFT" ? "SENT" : invoice.status,
                sentAt: new Date(),
                pdfKey,
                pdfUrl,
            },
            include: { items: true, payments: true, client: true, clientGroup: true },
        });
        return res.json({
            ok: true,
            emailSent,
            whatsappResult,
            invoice: formatInvoice(updated),
        });
    }
    catch (err) {
        console.error("sendInvoice error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to send invoice" });
    }
}
