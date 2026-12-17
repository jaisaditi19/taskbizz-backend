"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSuperAdminStats = getSuperAdminStats;
const container_1 = require("../di/container");
async function getSuperAdminStats(req, res) {
    const prisma = (0, container_1.getCorePrisma)();
    const now = new Date();
    const last7Days = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const last30Days = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const [totalUsers, totalOrgs, usersLast7, usersLast30, orgsLast7, orgsLast30, activeUsers,] = await Promise.all([
        prisma.user.count(),
        prisma.organization.count(),
        prisma.user.count({
            where: { createdAt: { gte: last7Days } },
        }),
        prisma.user.count({
            where: { createdAt: { gte: last30Days } },
        }),
        prisma.organization.count({
            where: { createdAt: { gte: last7Days } },
        }),
        prisma.organization.count({
            where: { createdAt: { gte: last30Days } },
        }),
        prisma.user.count({
            where: { status: "ACTIVE" },
        }),
    ]);
    res.json({
        users: {
            total: totalUsers,
            active: activeUsers,
            last7Days: usersLast7,
            last30Days: usersLast30,
        },
        orgs: {
            total: totalOrgs,
            last7Days: orgsLast7,
            last30Days: orgsLast30,
        },
    });
}
