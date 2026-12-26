"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authenticateClient = authenticateClient;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const container_1 = require("../di/container");
async function authenticateClient(req, res, next) {
    const authHeader = req.headers.authorization;
    const cookieToken = req.cookies?.clientPortalToken;
    const headerToken = authHeader && authHeader.startsWith("Bearer ")
        ? authHeader.split(" ")[1]
        : undefined;
    const token = cookieToken || headerToken;
    if (!token) {
        return res.status(401).json({ ok: false, message: "No client token provided" });
    }
    try {
        const decoded = jsonwebtoken_1.default.verify(token, process.env.JWT_SECRET);
        if (!decoded || decoded.type !== "CLIENT" || !decoded.clientId || !decoded.orgId) {
            return res.status(403).json({ ok: false, message: "Invalid client portal token" });
        }
        const orgPrisma = (await (0, container_1.getOrgPrisma)(decoded.orgId));
        const client = await orgPrisma.client.findUnique({
            where: { id: decoded.clientId },
            include: {
                primaryForGroups: {
                    include: {
                        members: {
                            select: { id: true },
                        },
                    },
                },
            },
        });
        if (!client || client.status !== "ACTIVE" || client.portalEnabled === false) {
            return res.status(403).json({
                ok: false,
                message: "Client portal access is disabled or client is inactive",
            });
        }
        const allowedSet = new Set([client.id]);
        const isGroupPrimary = Array.isArray(client.primaryForGroups) && client.primaryForGroups.length > 0;
        if (isGroupPrimary) {
            for (const grp of client.primaryForGroups) {
                for (const m of grp.members || []) {
                    allowedSet.add(m.id);
                }
            }
        }
        let orgName = "Firm";
        try {
            const corePrisma = (0, container_1.getCorePrisma)();
            const org = await corePrisma.organization.findUnique({
                where: { id: decoded.orgId },
                select: { name: true },
            });
            if (org?.name)
                orgName = org.name;
        }
        catch {
            // ignore
        }
        req.clientUser = {
            clientId: client.id,
            orgId: decoded.orgId,
            orgName,
            clientName: client.name,
            groupId: client.groupId ?? null,
            isGroupPrimary,
            allowedClientIds: Array.from(allowedSet),
            orgPrisma,
        };
        return next();
    }
    catch (err) {
        return res.status(401).json({ ok: false, message: "Invalid or expired client token" });
    }
}
