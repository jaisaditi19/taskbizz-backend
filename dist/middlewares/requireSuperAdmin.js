"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireSuperAdmin = requireSuperAdmin;
function requireSuperAdmin(req, res, next) {
    if (!req.user) {
        return res.status(401).json({ message: "Unauthorized" });
    }
    if (req.user.email !== process.env.SUPER_ADMIN_EMAIL) {
        return res.status(403).json({ message: "Forbidden" });
    }
    next();
}
