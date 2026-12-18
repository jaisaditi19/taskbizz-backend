"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.logClientPortalActivity = logClientPortalActivity;
function extractIp(req) {
    if (!req)
        return null;
    const fwd = req.headers["x-forwarded-for"];
    if (typeof fwd === "string" && fwd.trim()) {
        return fwd.split(",")[0].trim();
    }
    return req.ip || null;
}
async function logClientPortalActivity(orgPrisma, params) {
    try {
        await orgPrisma.clientPortalAuditLog.create({
            data: {
                clientId: params.clientId,
                action: params.action,
                resourceType: params.resourceType ?? null,
                resourceId: params.resourceId ?? null,
                details: params.details ?? undefined,
                ipAddress: extractIp(params.req),
                userAgent: params.req?.headers["user-agent"]
                    ? String(params.req.headers["user-agent"]).slice(0, 500)
                    : null,
            },
        });
    }
    catch (err) {
        console.warn("[clientPortalAudit] Failed to write audit log (non-fatal):", err);
    }
}
