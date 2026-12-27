"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listInvoiceCatalogItems = listInvoiceCatalogItems;
exports.getInvoiceCatalogItemById = getInvoiceCatalogItemById;
exports.createInvoiceCatalogItem = createInvoiceCatalogItem;
exports.updateInvoiceCatalogItem = updateInvoiceCatalogItem;
exports.deleteInvoiceCatalogItem = deleteInvoiceCatalogItem;
const container_1 = require("../di/container");
const walletRates_1 = require("../config/walletRates");
async function resolveOrgPrisma(req) {
    const maybe = req.orgPrisma;
    if (maybe)
        return maybe;
    const orgId = req.user?.orgId;
    if (!orgId)
        throw new Error("Organization ID required");
    return (await (0, container_1.getOrgPrisma)(orgId));
}
function serializeCatalogItem(item) {
    return {
        ...item,
        priceRupees: (0, walletRates_1.paiseToRupees)(item.pricePaise ?? 0),
    };
}
/**
 * GET /api/invoices/items
 * Query: ?search=&activeOnly=true|false
 */
async function listInvoiceCatalogItems(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const search = String(req.query.search || "").trim();
        const activeOnly = req.query.activeOnly === "true";
        const where = {};
        if (activeOnly)
            where.isActive = true;
        if (search) {
            where.OR = [
                { itemCode: { contains: search, mode: "insensitive" } },
                { name: { contains: search, mode: "insensitive" } },
                { hsnSacCode: { contains: search, mode: "insensitive" } },
                { description: { contains: search, mode: "insensitive" } },
            ];
        }
        const items = await prisma.invoiceCatalogItem.findMany({
            where,
            orderBy: [{ isActive: "desc" }, { name: "asc" }],
        });
        return res.json({
            ok: true,
            items: items.map(serializeCatalogItem),
        });
    }
    catch (err) {
        console.error("listInvoiceCatalogItems error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to fetch invoice items",
        });
    }
}
/**
 * GET /api/invoices/items/:itemId
 */
async function getInvoiceCatalogItemById(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const item = await prisma.invoiceCatalogItem.findUnique({
            where: { id: req.params.itemId },
        });
        if (!item) {
            return res.status(404).json({ ok: false, message: "Item not found" });
        }
        return res.json({ ok: true, item: serializeCatalogItem(item) });
    }
    catch (err) {
        console.error("getInvoiceCatalogItemById error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to fetch invoice item",
        });
    }
}
/**
 * POST /api/invoices/items
 */
async function createInvoiceCatalogItem(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const body = req.body || {};
        const itemCode = String(body.itemCode || "").trim().toUpperCase();
        const name = String(body.name || "").trim();
        if (!itemCode || !name) {
            return res.status(400).json({
                ok: false,
                message: "itemCode and name are required",
            });
        }
        const existing = await prisma.invoiceCatalogItem.findUnique({
            where: { itemCode },
            select: { id: true },
        });
        if (existing) {
            return res.status(409).json({
                ok: false,
                message: `Item code "${itemCode}" already exists`,
            });
        }
        const pricePaise = body.pricePaise != null
            ? Math.max(0, Math.round(Number(body.pricePaise)))
            : (0, walletRates_1.rupeesToPaise)(Math.max(0, Number(body.priceRupees ?? body.price ?? 0)));
        const hsnRaw = body.hsnSacCode ?? body.hsn ?? body.sacCode;
        const item = await prisma.invoiceCatalogItem.create({
            data: {
                itemCode,
                name,
                description: body.description ? String(body.description).trim() : null,
                hsnSacCode: hsnRaw ? String(hsnRaw).trim() : null,
                unit: body.unit ? String(body.unit).trim() : "Service",
                pricePaise,
                taxRate: body.taxRate != null ? Math.max(0, Number(body.taxRate)) : 18,
                isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
            },
        });
        return res.status(201).json({
            ok: true,
            item: serializeCatalogItem(item),
        });
    }
    catch (err) {
        console.error("createInvoiceCatalogItem error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to create invoice item",
        });
    }
}
/**
 * PUT /api/invoices/items/:itemId
 */
async function updateInvoiceCatalogItem(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const { itemId } = req.params;
        const body = req.body || {};
        const existing = await prisma.invoiceCatalogItem.findUnique({
            where: { id: itemId },
        });
        if (!existing) {
            return res.status(404).json({ ok: false, message: "Item not found" });
        }
        const data = {};
        if (body.itemCode !== undefined) {
            const nextCode = String(body.itemCode).trim().toUpperCase();
            if (!nextCode) {
                return res.status(400).json({ ok: false, message: "itemCode cannot be empty" });
            }
            if (nextCode !== existing.itemCode) {
                const dup = await prisma.invoiceCatalogItem.findUnique({
                    where: { itemCode: nextCode },
                    select: { id: true },
                });
                if (dup) {
                    return res.status(409).json({
                        ok: false,
                        message: `Item code "${nextCode}" already exists`,
                    });
                }
            }
            data.itemCode = nextCode;
        }
        if (body.name !== undefined) {
            const nextName = String(body.name).trim();
            if (!nextName) {
                return res.status(400).json({ ok: false, message: "name cannot be empty" });
            }
            data.name = nextName;
        }
        if (body.description !== undefined) {
            data.description = body.description ? String(body.description).trim() : null;
        }
        if (body.hsnSacCode !== undefined ||
            body.hsn !== undefined ||
            body.sacCode !== undefined) {
            const hsnRaw = body.hsnSacCode ?? body.hsn ?? body.sacCode;
            data.hsnSacCode = hsnRaw ? String(hsnRaw).trim() : null;
        }
        if (body.unit !== undefined) {
            data.unit = body.unit ? String(body.unit).trim() : "Service";
        }
        if (body.pricePaise !== undefined || body.priceRupees !== undefined || body.price !== undefined) {
            data.pricePaise =
                body.pricePaise != null
                    ? Math.max(0, Math.round(Number(body.pricePaise)))
                    : (0, walletRates_1.rupeesToPaise)(Math.max(0, Number(body.priceRupees ?? body.price ?? 0)));
        }
        if (body.taxRate !== undefined) {
            data.taxRate = Math.max(0, Number(body.taxRate));
        }
        if (body.isActive !== undefined) {
            data.isActive = Boolean(body.isActive);
        }
        const updated = await prisma.invoiceCatalogItem.update({
            where: { id: itemId },
            data,
        });
        return res.json({
            ok: true,
            item: serializeCatalogItem(updated),
        });
    }
    catch (err) {
        console.error("updateInvoiceCatalogItem error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to update invoice item",
        });
    }
}
/**
 * DELETE /api/invoices/items/:itemId
 * Soft-deactivates by default; pass ?hard=true to permanently delete.
 */
async function deleteInvoiceCatalogItem(req, res) {
    try {
        const prisma = await resolveOrgPrisma(req);
        const { itemId } = req.params;
        const hard = req.query.hard === "true";
        const existing = await prisma.invoiceCatalogItem.findUnique({
            where: { id: itemId },
            select: { id: true },
        });
        if (!existing) {
            return res.status(404).json({ ok: false, message: "Item not found" });
        }
        if (hard) {
            await prisma.invoiceCatalogItem.delete({ where: { id: itemId } });
            return res.json({ ok: true, message: "Item deleted permanently" });
        }
        const updated = await prisma.invoiceCatalogItem.update({
            where: { id: itemId },
            data: { isActive: false },
        });
        return res.json({
            ok: true,
            message: "Item deactivated",
            item: serializeCatalogItem(updated),
        });
    }
    catch (err) {
        console.error("deleteInvoiceCatalogItem error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to delete invoice item",
        });
    }
}
