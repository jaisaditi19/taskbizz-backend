"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireSuperAdmin = requireSuperAdmin;
const container_1 = require("../di/container");
async function requireSuperAdmin(req, res, next) {
    if (!req.user) {
        return res.status(401).json({ message: "Unauthorized" });
    }
    const superAdminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
    if (!superAdminEmail) {
        return res.status(403).json({ message: "Forbidden" });
    }
    let email = req.user.email ? String(req.user.email).trim().toLowerCase() : "";
    if (!email && req.user.id) {
        try {
            const core = (0, container_1.getCorePrisma)();
            const user = await core.user.findUnique({
                where: { id: String(req.user.id) },
                select: { email: true },
            });
            email = user?.email ? user.email.trim().toLowerCase() : "";
        }
        catch {
            email = "";
        }
    }
    if (!email || email !== superAdminEmail) {
        return res.status(403).json({ message: "Forbidden" });
    }
    next();
}
