"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.auditMiddleware = auditMiddleware;
const container_1 = require("../di/container");
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SENSITIVE_KEYS = new Set([
    "password",
    "newpassword",
    "oldpassword",
    "confirmpassword",
    "smtppass",
    "smtppassencrypted",
    "token",
    "accesstoken",
    "refreshtoken",
    "setuptoken",
    "temptoken",
    "otp",
    "secret",
    "twofactorsecretenc",
    "twofactorpendingsecretenc",
    "twofactorbackupcodes",
    "backupcodes",
    "razorpay_signature",
]);
// Short-lived in-memory actor cache (5 min) so we don't hit Core DB on every request
const actorCache = new Map();
async function resolveActorInfo(user) {
    if (!user?.id)
        return { name: null, email: null };
    if (user.name && user.email) {
        return { name: user.name, email: user.email };
    }
    const cached = actorCache.get(String(user.id));
    if (cached && cached.expiresAt > Date.now()) {
        return { name: cached.name, email: cached.email };
    }
    try {
        const core = (0, container_1.getCorePrisma)();
        const row = await core.user.findUnique({
            where: { id: String(user.id) },
            select: { name: true, email: true },
        });
        const info = {
            name: row?.name ?? user.name ?? null,
            email: row?.email ?? user.email ?? null,
        };
        actorCache.set(String(user.id), {
            ...info,
            expiresAt: Date.now() + 5 * 60 * 1000,
        });
        return info;
    }
    catch {
        return { name: user.name ?? null, email: user.email ?? null };
    }
}
function sanitizePayload(input, depth = 0) {
    if (input == null || depth > 4)
        return undefined;
    if (typeof input !== "object") {
        if (typeof input === "string" && input.length > 500) {
            return `${input.slice(0, 500)}…`;
        }
        return input;
    }
    if (Array.isArray(input)) {
        return input.slice(0, 20).map((item) => sanitizePayload(item, depth + 1));
    }
    const out = {};
    for (const [k, v] of Object.entries(input)) {
        if (SENSITIVE_KEYS.has(k.toLowerCase())) {
            out[k] = "[REDACTED]";
        }
        else {
            out[k] = sanitizePayload(v, depth + 1);
        }
    }
    return out;
}
function inferResource(fullPath) {
    const clean = fullPath.split("?")[0];
    const parts = clean.replace(/^\/api\/?/, "").split("/").filter(Boolean);
    const seg0 = (parts[0] || "SYSTEM").toLowerCase();
    const map = {
        task: "TASK",
        client: "CLIENT",
        "client-groups": "CLIENT_GROUP",
        invoices: "INVOICE",
        documents: "DOCUMENT",
        "document-requests": "DOCUMENT_REQUEST",
        licenses: "RENEWAL",
        leaves: "LEAVE",
        project: "PROJECT",
        departments: "DEPARTMENT",
        user: "USER",
        wallet: "WALLET",
        inbox: "INBOX",
        org: "ORGANIZATION",
        billing: "BILLING",
        payment: "PAYMENT",
        integrations: "INTEGRATION",
        chat: "CHAT",
        calendar: "CALENDAR",
        uploads: "UPLOAD",
        notification: "NOTIFICATION",
        auth: "AUTH",
    };
    const resourceType = map[seg0] || seg0.toUpperCase();
    // Extract a likely ID segment (UUID/CUID/numeric) if present
    const idPart = parts
        .slice(1)
        .find((p) => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(p) ||
        /^c[a-z0-9]{20,}$/i.test(p) ||
        /^\d+$/.test(p));
    return { resourceType, resourceId: idPart ?? null };
}
function buildActionName(method, fullPath, resourceType) {
    const clean = fullPath.split("?")[0].replace(/^\/api\/?/, "");
    const parts = clean.split("/").filter(Boolean);
    const tail = parts
        .slice(1)
        .filter((p) => !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(p) &&
        !/^c[a-z0-9]{20,}$/i.test(p) &&
        !/^\d+$/.test(p))
        .slice(0, 2)
        .join("_")
        .toUpperCase()
        .replace(/-/g, "_");
    const verb = method === "POST"
        ? "CREATE"
        : method === "PUT" || method === "PATCH"
            ? "UPDATE"
            : method === "DELETE"
                ? "DELETE"
                : method;
    return tail ? `${resourceType}_${tail}_${verb}` : `${resourceType}_${verb}`;
}
function auditMiddleware(req, res, next) {
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
        return next();
    }
    const fullPath = `${req.baseUrl || ""}${req.path || ""}` || req.originalUrl;
    const method = req.method.toUpperCase();
    const bodySnapshot = req.body && typeof req.body === "object" && Object.keys(req.body).length > 0
        ? sanitizePayload(req.body)
        : undefined;
    res.on("finish", () => {
        void (async () => {
            try {
                const user = req.user;
                const orgId = user?.orgId;
                if (!orgId)
                    return;
                const orgPrisma = req.orgPrisma || (await (0, container_1.getOrgPrisma)(orgId));
                if (!orgPrisma?.auditLog)
                    return;
                const actor = await resolveActorInfo(user);
                const { resourceType, resourceId } = inferResource(fullPath);
                const action = buildActionName(method, fullPath, resourceType);
                const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
                    req.ip ||
                    null;
                const userAgent = req.headers["user-agent"] || null;
                await orgPrisma.auditLog.create({
                    data: {
                        actorId: user?.id ? String(user.id) : null,
                        actorName: actor.name,
                        actorEmail: actor.email,
                        actorRole: user?.role ? String(user.role) : null,
                        action,
                        method,
                        path: fullPath.split("?")[0],
                        resourceType,
                        resourceId,
                        statusCode: res.statusCode,
                        details: bodySnapshot ?? undefined,
                        ipAddress: ip,
                        userAgent,
                    },
                });
            }
            catch (err) {
                // Never disrupt user requests on audit failure
                console.warn("[auditMiddleware] Failed to record audit log:", err);
            }
        })();
    });
    next();
}
