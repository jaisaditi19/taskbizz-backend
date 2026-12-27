"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSuperAdminSummary = getSuperAdminSummary;
exports.listSuperAdminOrganizations = listSuperAdminOrganizations;
exports.getSuperAdminRenewals = getSuperAdminRenewals;
exports.getSuperAdminOrganizationDetail = getSuperAdminOrganizationDetail;
exports.toggleSuperAdminOrgEmailAddon = toggleSuperAdminOrgEmailAddon;
const container_1 = require("../di/container");
const walletRates_1 = require("../config/walletRates");
const inboxSyncCron_1 = require("../jobs/inboxSyncCron");
function daysBetween(now, future) {
    return Math.ceil((future.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}
/**
 * Helper: pick the latest/most relevant subscription for an org
 */
function pickCurrentSubscription(subs) {
    if (!Array.isArray(subs) || subs.length === 0)
        return null;
    const active = subs.find((s) => s.status === "ACTIVE");
    if (active)
        return active;
    return [...subs].sort((a, b) => new Date(b.endDate).getTime() - new Date(a.endDate).getTime())[0];
}
/**
 * GET /api/super-admin/summary
 * Platform-wide KPIs: org counts, user counts, upcoming renewals, revenue, and activity.
 */
async function getSuperAdminSummary(_req, res) {
    try {
        const core = (0, container_1.getCorePrisma)();
        const now = new Date();
        const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
        const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        const last7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const [orgs, totalUsers, activeUsers, adminsCount, employeesCount, totalRevenueAgg, monthRevenueAgg, recentTokens,] = await Promise.all([
            core.organization.findMany({
                select: {
                    id: true,
                    subscriptions: {
                        orderBy: { endDate: "desc" },
                        take: 3,
                        select: {
                            id: true,
                            status: true,
                            isTrial: true,
                            endDate: true,
                        },
                    },
                },
            }),
            core.user.count(),
            core.user.count({ where: { status: "ACTIVE" } }),
            core.user.count({ where: { role: "ADMIN" } }),
            core.user.count({ where: { role: "EMPLOYEE" } }),
            core.payment.aggregate({
                where: { status: "SUCCESS" },
                _sum: { amount: true },
            }),
            core.payment.aggregate({
                where: { status: "SUCCESS", date: { gte: monthStart } },
                _sum: { amount: true },
            }),
            core.refreshToken.findMany({
                where: { createdAt: { gte: last7d } },
                select: {
                    createdAt: true,
                    user: { select: { orgId: true } },
                },
            }),
        ]);
        let activePaidOrgs = 0;
        let trialOrgs = 0;
        let expiredOrgs = 0;
        let renewalsNext7Days = 0;
        let renewalsNext30Days = 0;
        for (const org of orgs) {
            const sub = pickCurrentSubscription(org.subscriptions);
            if (!sub) {
                expiredOrgs++;
                continue;
            }
            const end = new Date(sub.endDate);
            const isLive = sub.status === "ACTIVE" && end >= now;
            if (isLive) {
                if (sub.isTrial) {
                    trialOrgs++;
                }
                else {
                    activePaidOrgs++;
                }
                if (end <= in7Days)
                    renewalsNext7Days++;
                if (end <= in30Days)
                    renewalsNext30Days++;
            }
            else {
                expiredOrgs++;
            }
        }
        const active24hOrgIds = new Set();
        const active7dOrgIds = new Set();
        for (const rt of recentTokens) {
            const oId = rt.user?.orgId;
            if (!oId)
                continue;
            active7dOrgIds.add(oId);
            if (new Date(rt.createdAt) >= last24h) {
                active24hOrgIds.add(oId);
            }
        }
        return res.json({
            ok: true,
            summary: {
                organizations: {
                    total: orgs.length,
                    activePaid: activePaidOrgs,
                    trial: trialOrgs,
                    expiredOrInactive: expiredOrgs,
                },
                users: {
                    total: totalUsers,
                    active: activeUsers,
                    admins: adminsCount,
                    employees: employeesCount,
                },
                renewals: {
                    next7Days: renewalsNext7Days,
                    next30Days: renewalsNext30Days,
                },
                activity: {
                    activeOrgsLast24h: active24hOrgIds.size,
                    activeOrgsLast7d: active7dOrgIds.size,
                },
                revenue: {
                    totalInr: totalRevenueAgg._sum.amount || 0,
                    thisMonthInr: monthRevenueAgg._sum.amount || 0,
                },
            },
        });
    }
    catch (err) {
        console.error("getSuperAdminSummary error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to load Super Admin summary",
        });
    }
}
/**
 * GET /api/super-admin/organizations
 * Query: ?search=&status=ALL|ACTIVE|TRIAL|EXPIRED|EXPIRING_SOON&sortBy=lastActive|renewalDate|userCount|name&page=1&limit=25
 */
async function listSuperAdminOrganizations(req, res) {
    try {
        const core = (0, container_1.getCorePrisma)();
        const { search = "", status = "ALL", sortBy = "lastActive", page = "1", limit = "25", } = req.query;
        const now = new Date();
        const in14Days = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
        const where = {};
        if (search && search.trim()) {
            const q = search.trim();
            where.OR = [
                { name: { contains: q, mode: "insensitive" } },
                { dbName: { contains: q, mode: "insensitive" } },
                {
                    users: {
                        some: {
                            OR: [
                                { email: { contains: q, mode: "insensitive" } },
                                { name: { contains: q, mode: "insensitive" } },
                            ],
                        },
                    },
                },
            ];
        }
        const [orgs, latestTokens] = await Promise.all([
            core.organization.findMany({
                where,
                include: {
                    users: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                            phone: true,
                            role: true,
                            status: true,
                            updatedAt: true,
                            createdAt: true,
                        },
                    },
                    subscriptions: {
                        orderBy: { endDate: "desc" },
                        include: {
                            plan: { select: { id: true, name: true } },
                            payments: {
                                where: { status: "SUCCESS" },
                                select: { amount: true, date: true },
                            },
                        },
                    },
                },
            }),
            core.refreshToken.findMany({
                orderBy: { createdAt: "desc" },
                take: 2000,
                select: {
                    userId: true,
                    createdAt: true,
                },
            }),
        ]);
        // Map userId -> latest refreshToken timestamp
        const userLastLoginMap = new Map();
        for (const rt of latestTokens) {
            if (!userLastLoginMap.has(rt.userId)) {
                userLastLoginMap.set(rt.userId, new Date(rt.createdAt));
            }
        }
        let enriched = orgs.map((org) => {
            const sub = pickCurrentSubscription(org.subscriptions);
            const owner = org.users.find((u) => u.id === org.ownerId) ||
                org.users.find((u) => u.role === "ADMIN") ||
                org.users[0] ||
                null;
            const totalUsers = org.users.length;
            const activeUsers = org.users.filter((u) => u.status === "ACTIVE").length;
            const adminUsers = org.users.filter((u) => u.role === "ADMIN").length;
            const employeeUsers = org.users.filter((u) => u.role === "EMPLOYEE").length;
            // Compute org's last active timestamp & user
            let lastActiveAt = null;
            let lastActiveUser = null;
            for (const u of org.users) {
                const candidate = userLastLoginMap.get(u.id) ?? new Date(u.updatedAt);
                if (!lastActiveAt || candidate > lastActiveAt) {
                    lastActiveAt = candidate;
                    lastActiveUser = { id: u.id, name: u.name, email: u.email };
                }
            }
            // Subscription & renewal status
            const subEndDate = sub ? new Date(sub.endDate) : null;
            const daysUntilRenewal = subEndDate ? daysBetween(now, subEndDate) : null;
            const isLive = Boolean(sub &&
                sub.status === "ACTIVE" &&
                subEndDate &&
                subEndDate >= now);
            const computedStatus = !sub
                ? "NO_PLAN"
                : !isLive
                    ? "EXPIRED"
                    : sub.isTrial
                        ? "TRIAL"
                        : "ACTIVE";
            let totalPaidInr = 0;
            let lastPaymentAt = null;
            for (const s of org.subscriptions) {
                for (const p of s.payments || []) {
                    totalPaidInr += p.amount || 0;
                    const pd = new Date(p.date);
                    if (!lastPaymentAt || pd > lastPaymentAt)
                        lastPaymentAt = pd;
                }
            }
            return {
                id: org.id,
                name: org.name,
                dbName: org.dbName,
                industry: org.industry,
                logoUrl: org.logoUrl,
                owner: owner
                    ? {
                        id: owner.id,
                        name: owner.name,
                        email: owner.email,
                        phone: owner.phone,
                    }
                    : null,
                users: {
                    total: totalUsers,
                    active: activeUsers,
                    admins: adminUsers,
                    employees: employeeUsers,
                },
                subscription: sub
                    ? {
                        id: sub.id,
                        planName: sub.plan?.name ?? (sub.isTrial ? "Free Trial" : "Custom"),
                        status: computedStatus,
                        rawStatus: sub.status,
                        isTrial: sub.isTrial,
                        billingCycle: sub.billingCycle,
                        seatLimit: sub.userCount,
                        startDate: sub.startDate,
                        renewalDate: sub.endDate,
                        daysUntilRenewal,
                        cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
                        graceUntil: sub.graceUntil,
                    }
                    : {
                        planName: "None",
                        status: "NO_PLAN",
                        renewalDate: null,
                        daysUntilRenewal: null,
                    },
                lastActiveAt,
                lastActiveUser,
                totalPaidInr,
                lastPaymentAt,
            };
        });
        // Filter by status
        if (status && status !== "ALL") {
            if (status === "EXPIRING_SOON") {
                enriched = enriched.filter((o) => (o.subscription.status === "ACTIVE" || o.subscription.status === "TRIAL") &&
                    o.subscription.renewalDate &&
                    new Date(o.subscription.renewalDate) <= in14Days);
            }
            else if (status === "EXPIRED") {
                enriched = enriched.filter((o) => o.subscription.status === "EXPIRED" || o.subscription.status === "NO_PLAN");
            }
            else {
                enriched = enriched.filter((o) => o.subscription.status === status);
            }
        }
        // Sort
        enriched.sort((a, b) => {
            if (sortBy === "name")
                return a.name.localeCompare(b.name);
            if (sortBy === "userCount")
                return b.users.total - a.users.total;
            if (sortBy === "renewalDate") {
                const da = a.subscription.renewalDate
                    ? new Date(a.subscription.renewalDate).getTime()
                    : Number.MAX_SAFE_INTEGER;
                const db = b.subscription.renewalDate
                    ? new Date(b.subscription.renewalDate).getTime()
                    : Number.MAX_SAFE_INTEGER;
                return da - db;
            }
            // default: lastActive desc
            const la = a.lastActiveAt ? new Date(a.lastActiveAt).getTime() : 0;
            const lb = b.lastActiveAt ? new Date(b.lastActiveAt).getTime() : 0;
            return lb - la;
        });
        const pageNum = Math.max(1, parseInt(page || "1", 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit || "25", 10) || 25));
        const total = enriched.length;
        const paged = enriched.slice((pageNum - 1) * limitNum, pageNum * limitNum);
        return res.json({
            ok: true,
            page: pageNum,
            limit: limitNum,
            total,
            totalPages: Math.ceil(total / limitNum),
            organizations: paged,
        });
    }
    catch (err) {
        console.error("listSuperAdminOrganizations error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to list organizations",
        });
    }
}
/**
 * GET /api/super-admin/renewals
 * Query: ?days=30&includeExpired=true
 */
async function getSuperAdminRenewals(req, res) {
    try {
        const core = (0, container_1.getCorePrisma)();
        const days = Math.min(365, Math.max(1, parseInt(String(req.query.days || "30"), 10) || 30));
        const includeExpired = req.query.includeExpired !== "false";
        const now = new Date();
        const cutoff = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
        const orgs = await core.organization.findMany({
            include: {
                users: {
                    where: { role: "ADMIN" },
                    select: { id: true, name: true, email: true, phone: true },
                },
                subscriptions: {
                    orderBy: { endDate: "desc" },
                    take: 1,
                    include: {
                        plan: { select: { name: true } },
                    },
                },
            },
        });
        const renewals = [];
        for (const org of orgs) {
            const sub = org.subscriptions[0];
            if (!sub)
                continue;
            const end = new Date(sub.endDate);
            const isExpired = end < now || sub.status !== "ACTIVE";
            if (end > cutoff)
                continue;
            if (isExpired && !includeExpired)
                continue;
            const owner = org.users.find((u) => u.id === org.ownerId) || org.users[0] || null;
            renewals.push({
                orgId: org.id,
                orgName: org.name,
                dbName: org.dbName,
                owner,
                subscriptionId: sub.id,
                planName: sub.plan?.name ?? (sub.isTrial ? "Free Trial" : "Custom"),
                isTrial: sub.isTrial,
                status: isExpired ? "EXPIRED" : sub.status,
                billingCycle: sub.billingCycle,
                seatLimit: sub.userCount,
                renewalDate: sub.endDate,
                daysRemaining: daysBetween(now, end),
                cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
            });
        }
        renewals.sort((a, b) => new Date(a.renewalDate).getTime() - new Date(b.renewalDate).getTime());
        return res.json({
            ok: true,
            daysWindow: days,
            count: renewals.length,
            renewals,
        });
    }
    catch (err) {
        console.error("getSuperAdminRenewals error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to load renewals",
        });
    }
}
/**
 * GET /api/super-admin/organizations/:orgId
 * Detailed view of a single organization (users + last active, subscriptions, payments, and live org DB stats).
 */
async function getSuperAdminOrganizationDetail(req, res) {
    try {
        const core = (0, container_1.getCorePrisma)();
        const { orgId } = req.params;
        const org = await core.organization.findUnique({
            where: { id: orgId },
            include: {
                users: {
                    orderBy: { createdAt: "asc" },
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        phone: true,
                        role: true,
                        status: true,
                        createdAt: true,
                        updatedAt: true,
                        refreshTokens: {
                            orderBy: { createdAt: "desc" },
                            take: 1,
                            select: { createdAt: true },
                        },
                    },
                },
                subscriptions: {
                    orderBy: { endDate: "desc" },
                    include: {
                        plan: { select: { id: true, name: true } },
                        payments: { orderBy: { date: "desc" } },
                    },
                },
            },
        });
        if (!org) {
            return res.status(404).json({ ok: false, message: "Organization not found" });
        }
        const users = org.users.map((u) => {
            const lastActiveAt = u.refreshTokens[0]?.createdAt ?? u.updatedAt;
            return {
                id: u.id,
                name: u.name,
                email: u.email,
                phone: u.phone,
                role: u.role,
                status: u.status,
                createdAt: u.createdAt,
                lastActiveAt,
            };
        });
        // Optional live Org DB stats (non-fatal if org DB unreachable)
        let orgStats = null;
        try {
            const orgPrisma = (await (0, container_1.getOrgPrisma)(orgId));
            const [clientsCount, tasksCount, invoicesCount, wallet, emailCfg] = await Promise.all([
                orgPrisma.client.count(),
                orgPrisma.task.count(),
                orgPrisma.invoice.count().catch(() => 0),
                orgPrisma.wallet.findFirst().catch(() => null),
                orgPrisma.orgEmailConfig
                    .findFirst({ select: { addonEnabled: true } })
                    .catch(() => null),
            ]);
            orgStats = {
                clientsCount,
                tasksCount,
                invoicesCount,
                walletBalanceCredits: wallet ? (0, walletRates_1.paiseToCredits)(wallet.balancePaise) : 0,
                emailAddonEnabled: Boolean(emailCfg?.addonEnabled),
            };
        }
        catch (e) {
            console.warn(`[superAdmin] Failed to fetch live stats for org ${orgId}:`, e);
        }
        return res.json({
            ok: true,
            organization: {
                id: org.id,
                name: org.name,
                dbName: org.dbName,
                industry: org.industry,
                logoUrl: org.logoUrl,
                ownerId: org.ownerId,
            },
            users,
            subscriptions: org.subscriptions,
            orgStats,
        });
    }
    catch (err) {
        console.error("getSuperAdminOrganizationDetail error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to load organization details",
        });
    }
}
/**
 * PATCH /api/super-admin/organizations/:orgId/email-addon
 * Body: { enabled: boolean }
 * Unlocks or locks the Custom Email (SMTP) add-on for an organization.
 */
async function toggleSuperAdminOrgEmailAddon(req, res) {
    try {
        const { orgId } = req.params;
        const { enabled } = req.body || {};
        if (typeof enabled !== "boolean") {
            return res.status(400).json({
                ok: false,
                message: "enabled (boolean) is required",
            });
        }
        const core = (0, container_1.getCorePrisma)();
        await core.organization.update({
            where: { id: orgId },
            data: { emailAddonEnabled: enabled },
        });
        const orgPrisma = (await (0, container_1.getOrgPrisma)(orgId));
        const existing = await orgPrisma.orgEmailConfig.findFirst();
        if (existing) {
            await orgPrisma.orgEmailConfig.update({
                where: { id: existing.id },
                data: {
                    addonEnabled: enabled,
                    ...(enabled ? {} : { isEnabled: false, imapEnabled: false }),
                },
            });
            (0, inboxSyncCron_1.setOrgImapSyncEnabled)(orgId, Boolean(enabled && existing.imapEnabled && existing.imapHost));
        }
        else {
            await orgPrisma.orgEmailConfig.create({
                data: {
                    addonEnabled: enabled,
                    isEnabled: false,
                    provider: "CUSTOM_SMTP",
                    fromName: "",
                    fromEmail: "",
                    smtpHost: "",
                    smtpPort: 465,
                    smtpSecure: true,
                    smtpUser: "",
                    smtpPassEncrypted: "",
                },
            });
        }
        return res.json({
            ok: true,
            orgId,
            emailAddonEnabled: enabled,
            message: enabled
                ? "Custom Email add-on unlocked for organization."
                : "Custom Email add-on locked for organization.",
        });
    }
    catch (err) {
        console.error("toggleSuperAdminOrgEmailAddon error:", err);
        return res.status(500).json({
            ok: false,
            message: err.message || "Failed to update email add-on",
        });
    }
}
