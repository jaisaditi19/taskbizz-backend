"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listAuditLogs = listAuditLogs;
const container_1 = require("../di/container");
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
 * GET /api/audit-logs
 * Query: ?actorId=&resourceType=&method=&search=&from=&to=&page=1&limit=30
 */
async function listAuditLogs(req, res) {
    try {
        const role = req.user?.role;
        if (role !== "ADMIN" && role !== "MANAGER") {
            return res.status(403).json({
                ok: false,
                message: "Only Admins or Managers can view organization audit logs",
            });
        }
        const prisma = await resolveOrgPrisma(req);
        const { actorId, resourceType, method, search, from, to, page = "1", limit = "30", } = req.query;
        const pageNum = Math.max(1, parseInt(page || "1", 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit || "30", 10) || 30));
        const skip = (pageNum - 1) * limitNum;
        const where = {};
        if (actorId)
            where.actorId = actorId;
        if (resourceType && resourceType !== "ALL")
            where.resourceType = resourceType;
        if (method && method !== "ALL")
            where.method = method.toUpperCase();
        if (from || to) {
            where.createdAt = {};
            if (from)
                where.createdAt.gte = new Date(from);
            if (to) {
                const end = new Date(to);
                end.setHours(23, 59, 59, 999);
                where.createdAt.lte = end;
            }
        }
        if (search && search.trim()) {
            const q = search.trim();
            where.OR = [
                { actorName: { contains: q, mode: "insensitive" } },
                { actorEmail: { contains: q, mode: "insensitive" } },
                { action: { contains: q, mode: "insensitive" } },
                { path: { contains: q, mode: "insensitive" } },
                { resourceId: { contains: q, mode: "insensitive" } },
            ];
        }
        const [total, logs] = await Promise.all([
            prisma.auditLog.count({ where }),
            prisma.auditLog.findMany({
                where,
                orderBy: { createdAt: "desc" },
                skip,
                take: limitNum,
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
        console.error("listAuditLogs error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to load audit logs",
        });
    }
}
