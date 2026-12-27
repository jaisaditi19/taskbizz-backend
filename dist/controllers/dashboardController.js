"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getInteractiveDashboard = getInteractiveDashboard;
exports.getDashboardDrilldown = getDashboardDrilldown;
const dayjs_1 = __importDefault(require("dayjs"));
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
/**
 * GET /api/reports/dashboard
 * Query: ?from=YYYY-MM-DD&to=YYYY-MM-DD&projectId=&assignedToId=&clientId=&gstPeriod=YYYY-MM
 */
async function getInteractiveDashboard(req, res) {
    try {
        const orgId = req.user?.orgId;
        const userId = req.user?.id;
        const role = req.user?.role;
        if (!orgId) {
            return res.status(400).json({ ok: false, message: "Organization ID required" });
        }
        const prisma = await resolveOrgPrisma(req);
        const core = (0, container_1.getCorePrisma)();
        const { from, to, projectId, assignedToId: queryAssignedToId, clientId, gstPeriod, } = req.query;
        // Employees see their own workload; Admins/Managers can view org-wide or filter by staff
        const effectiveAssignedToId = role === "EMPLOYEE" ? userId : queryAssignedToId || undefined;
        const now = new Date();
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        const todayEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
        const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        const sixMonthsAgo = (0, dayjs_1.default)().subtract(5, "month").startOf("month").toDate();
        const fromDate = from ? (0, dayjs_1.default)(from).startOf("day").toDate() : null;
        const toDate = to ? (0, dayjs_1.default)(to).endOf("day").toDate() : null;
        const occWhere = {};
        if (projectId)
            occWhere.projectId = projectId;
        if (clientId)
            occWhere.clientId = clientId;
        if (fromDate || toDate) {
            occWhere.dueDate = {};
            if (fromDate)
                occWhere.dueDate.gte = fromDate;
            if (toDate)
                occWhere.dueDate.lte = toDate;
        }
        if (effectiveAssignedToId) {
            occWhere.OR = [
                { assignedToId: effectiveAssignedToId },
                { assignees: { some: { userId: effectiveAssignedToId } } },
            ];
        }
        const targetGstPeriod = gstPeriod && /^\d{4}-\d{2}$/.test(gstPeriod)
            ? gstPeriod
            : (0, dayjs_1.default)().subtract(1, "month").format("YYYY-MM");
        const [occurrences, activeClientsCount, orgUsers, invoices, invoicePayments, docRequestsPending, docRequestsUploaded, pendingDocReviews, unreadInboxCount, openInboxCount, expiringLicenses, expiredLicensesCount, wallet, gstRows,] = await Promise.all([
            prisma.taskOccurrence.findMany({
                where: occWhere,
                select: {
                    id: true,
                    taskId: true,
                    title: true,
                    status: true,
                    isCompleted: true,
                    dueDate: true,
                    clientId: true,
                    projectId: true,
                    assignedToId: true,
                    assignees: { select: { userId: true } },
                },
                take: 2500,
            }),
            prisma.client.count({ where: { status: "ACTIVE" } }),
            core.user.findMany({
                where: { orgId, status: { not: "SUSPENDED" } },
                select: { id: true, name: true, email: true, role: true },
            }),
            prisma.invoice
                .findMany({
                where: {
                    status: { not: "CANCELLED" },
                    type: "TAX_INVOICE",
                    ...(clientId ? { clientId } : {}),
                },
                select: {
                    id: true,
                    status: true,
                    issueDate: true,
                    dueDate: true,
                    totalPaise: true,
                    paidPaise: true,
                    balancePaise: true,
                },
            })
                .catch(() => []),
            prisma.invoicePayment
                .findMany({
                where: { paidAt: { gte: sixMonthsAgo } },
                select: { amountPaise: true, paidAt: true },
            })
                .catch(() => []),
            prisma.documentRequest
                .count({
                where: {
                    status: "PENDING",
                    ...(clientId ? { clientId } : {}),
                },
            })
                .catch(() => 0),
            prisma.documentRequest
                .count({
                where: {
                    status: "UPLOADED",
                    ...(clientId ? { clientId } : {}),
                },
            })
                .catch(() => 0),
            prisma.documentRequest
                .findMany({
                where: {
                    status: "UPLOADED",
                    ...(clientId ? { clientId } : {}),
                },
                orderBy: { uploadedAt: "desc" },
                take: 8,
                include: {
                    client: { select: { id: true, name: true } },
                    document: { select: { id: true, fileName: true } },
                },
            })
                .catch(() => []),
            prisma.inboxThread
                .count({ where: { isRead: false, status: { not: "ARCHIVED" } } })
                .catch(() => 0),
            prisma.inboxThread
                .count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } } })
                .catch(() => 0),
            prisma.license
                .findMany({
                where: {
                    expiresOn: { gte: todayStart, lte: in30Days },
                    ...(clientId ? { clientId } : {}),
                },
                orderBy: { expiresOn: "asc" },
                take: 8,
                select: {
                    id: true,
                    title: true,
                    licenseNumber: true,
                    expiresOn: true,
                    clientId: true,
                },
            })
                .catch(() => []),
            prisma.license
                .count({
                where: {
                    expiresOn: { lt: todayStart },
                    ...(clientId ? { clientId } : {}),
                },
            })
                .catch(() => 0),
            prisma.wallet.findFirst().catch(() => null),
            prisma.gstReturnStatus
                .findMany({
                where: { period: targetGstPeriod },
                select: { form: true, status: true },
            })
                .catch(() => []),
        ]);
        // ---- 1. Task KPIs & Team Workload ----
        const statusCounts = {
            OPEN: 0,
            IN_PROGRESS: 0,
            ON_TRACK: 0,
            DELAYED: 0,
            IN_TESTING: 0,
            ON_HOLD: 0,
            COMPLETED: 0,
            CANCELLED: 0,
        };
        const userMap = new Map();
        for (const u of orgUsers) {
            userMap.set(u.id, {
                userId: u.id,
                name: u.name,
                open: 0,
                inProgress: 0,
                delayed: 0,
                completed: 0,
                total: 0,
            });
        }
        let dueToday = 0;
        let overdue = 0;
        const upcomingDueList = [];
        for (const occ of occurrences) {
            const effectiveStatus = occ.isCompleted || occ.status === "COMPLETED" || occ.status === "APPROVED"
                ? "COMPLETED"
                : occ.status;
            statusCounts[effectiveStatus] = (statusCounts[effectiveStatus] || 0) + 1;
            const isTerminal = effectiveStatus === "COMPLETED" || effectiveStatus === "CANCELLED";
            const due = occ.dueDate ? new Date(occ.dueDate) : null;
            if (!isTerminal && due) {
                if (due >= todayStart && due < todayEnd)
                    dueToday++;
                if (due < todayStart)
                    overdue++;
                if (due >= todayStart) {
                    upcomingDueList.push({
                        id: occ.id,
                        taskId: occ.taskId,
                        title: occ.title,
                        status: effectiveStatus,
                        dueDate: occ.dueDate,
                        clientId: occ.clientId,
                    });
                }
            }
            const assigneeIds = new Set();
            if (occ.assignedToId)
                assigneeIds.add(occ.assignedToId);
            for (const a of occ.assignees || []) {
                if (a.userId)
                    assigneeIds.add(a.userId);
            }
            for (const uid of assigneeIds) {
                const entry = userMap.get(uid);
                if (!entry)
                    continue;
                entry.total++;
                if (effectiveStatus === "COMPLETED")
                    entry.completed++;
                else if (effectiveStatus === "DELAYED" || (!isTerminal && due && due < todayStart))
                    entry.delayed++;
                else if (effectiveStatus === "IN_PROGRESS")
                    entry.inProgress++;
                else if (!isTerminal)
                    entry.open++;
            }
        }
        upcomingDueList.sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());
        const taskStatusBreakdown = Object.entries(statusCounts)
            .filter(([, count]) => count > 0)
            .map(([status, count]) => ({ status, count }));
        const teamWorkload = Array.from(userMap.values())
            .filter((u) => u.total > 0)
            .sort((a, b) => b.total - a.total);
        // ---- 2. Invoices, Revenue Trend & Aging ----
        let totalBilledPaise = 0;
        let totalCollectedPaise = 0;
        let totalOutstandingPaise = 0;
        let overdueInvoicesCount = 0;
        let currentPaise = 0;
        let days1to30Paise = 0;
        let days31to60Paise = 0;
        let days60PlusPaise = 0;
        const monthlyBilledMap = new Map();
        const monthlyCollectedMap = new Map();
        for (let i = 5; i >= 0; i--) {
            const mKey = (0, dayjs_1.default)().subtract(i, "month").format("YYYY-MM");
            monthlyBilledMap.set(mKey, 0);
            monthlyCollectedMap.set(mKey, 0);
        }
        for (const inv of invoices) {
            totalBilledPaise += inv.totalPaise || 0;
            totalCollectedPaise += inv.paidPaise || 0;
            totalOutstandingPaise += inv.balancePaise || 0;
            const mKey = (0, dayjs_1.default)(inv.issueDate).format("YYYY-MM");
            if (monthlyBilledMap.has(mKey)) {
                monthlyBilledMap.set(mKey, (monthlyBilledMap.get(mKey) || 0) + (inv.totalPaise || 0));
            }
            if ((inv.balancePaise || 0) > 0) {
                const due = new Date(inv.dueDate);
                const daysOver = Math.floor((todayStart.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));
                if (daysOver <= 0) {
                    currentPaise += inv.balancePaise;
                }
                else {
                    overdueInvoicesCount++;
                    if (daysOver <= 30)
                        days1to30Paise += inv.balancePaise;
                    else if (daysOver <= 60)
                        days31to60Paise += inv.balancePaise;
                    else
                        days60PlusPaise += inv.balancePaise;
                }
            }
        }
        for (const p of invoicePayments) {
            const mKey = (0, dayjs_1.default)(p.paidAt).format("YYYY-MM");
            if (monthlyCollectedMap.has(mKey)) {
                monthlyCollectedMap.set(mKey, (monthlyCollectedMap.get(mKey) || 0) + (p.amountPaise || 0));
            }
        }
        const revenueTrend = Array.from(monthlyBilledMap.keys()).map((mKey) => ({
            month: mKey,
            label: (0, dayjs_1.default)(`${mKey}-01`).format("MMM YYYY"),
            billedRupees: (0, walletRates_1.paiseToRupees)(monthlyBilledMap.get(mKey) || 0),
            collectedRupees: (0, walletRates_1.paiseToRupees)(monthlyCollectedMap.get(mKey) || 0),
        }));
        // ---- 3. GST Compliance Breakdown ----
        const gstCompliance = {
            period: targetGstPeriod,
            gstr1: { filed: 0, due: 0, overdue: 0, total: 0 },
            gstr3b: { filed: 0, due: 0, overdue: 0, total: 0 },
        };
        for (const r of gstRows) {
            const bucket = r.form === "GSTR1"
                ? gstCompliance.gstr1
                : r.form === "GSTR3B"
                    ? gstCompliance.gstr3b
                    : null;
            if (!bucket)
                continue;
            bucket.total++;
            if (r.status === "FILED")
                bucket.filed++;
            else if (r.status === "OVERDUE")
                bucket.overdue++;
            else if (r.status === "DUE")
                bucket.due++;
        }
        return res.json({
            ok: true,
            filters: {
                from: from || null,
                to: to || null,
                projectId: projectId || null,
                assignedToId: effectiveAssignedToId || null,
                clientId: clientId || null,
                gstPeriod: targetGstPeriod,
            },
            kpis: {
                tasks: {
                    total: occurrences.length,
                    open: statusCounts.OPEN,
                    inProgress: statusCounts.IN_PROGRESS,
                    delayed: statusCounts.DELAYED,
                    completed: statusCounts.COMPLETED,
                    dueToday,
                    overdue,
                },
                clients: {
                    totalActive: activeClientsCount,
                },
                invoices: {
                    totalBilledRupees: (0, walletRates_1.paiseToRupees)(totalBilledPaise),
                    totalCollectedRupees: (0, walletRates_1.paiseToRupees)(totalCollectedPaise),
                    totalOutstandingRupees: (0, walletRates_1.paiseToRupees)(totalOutstandingPaise),
                    overdueInvoicesCount,
                },
                documentRequests: {
                    pending: docRequestsPending,
                    uploadedReviewPending: docRequestsUploaded,
                },
                inbox: {
                    unreadThreads: unreadInboxCount,
                    openThreads: openInboxCount,
                },
                licenses: {
                    expiringNext30Days: expiringLicenses.length,
                    expired: expiredLicensesCount,
                },
                wallet: {
                    balanceCredits: wallet ? (0, walletRates_1.paiseToCredits)(wallet.balancePaise) : 0,
                    isLowBalance: wallet
                        ? wallet.balancePaise <= wallet.lowBalanceAlertAt
                        : true,
                },
            },
            charts: {
                taskStatusBreakdown,
                teamWorkload,
                gstCompliance,
                revenueTrend,
                invoiceAging: {
                    currentRupees: (0, walletRates_1.paiseToRupees)(currentPaise),
                    days1to30Rupees: (0, walletRates_1.paiseToRupees)(days1to30Paise),
                    days31to60Rupees: (0, walletRates_1.paiseToRupees)(days31to60Paise),
                    days60PlusRupees: (0, walletRates_1.paiseToRupees)(days60PlusPaise),
                },
            },
            actionItems: {
                upcomingDueTasks: upcomingDueList.slice(0, 8),
                pendingDocReviews,
                expiringLicenses,
            },
        });
    }
    catch (err) {
        console.error("getInteractiveDashboard error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to load dashboard",
        });
    }
}
/**
 * GET /api/reports/dashboard/drilldown
 * Interactive drill-down for dashboard KPI cards & chart segments.
 * Query:
 *   type: "tasks" | "invoices" | "gst" | "licenses" | "documentRequests"
 *   from, to, projectId, assignedToId, clientId, gstPeriod, status, priority,
 *   agingBucket ("current"|"1_30"|"31_60"|"60_plus"), form ("GSTR1"|"GSTR3B"),
 *   bucket ("expiring_30"|"expired"), overdueOnly, dueTodayOnly, search,
 *   sortBy, sortOrder ("asc"|"desc"), page, limit
 */
async function getDashboardDrilldown(req, res) {
    try {
        const orgId = req.user?.orgId;
        const userId = req.user?.id;
        const role = req.user?.role;
        if (!orgId) {
            return res.status(400).json({ ok: false, message: "Organization ID required" });
        }
        const q = req.query;
        const type = q.type || "tasks";
        const page = Math.max(1, Number(q.page || 1));
        const limit = Math.min(100, Math.max(1, Number(q.limit || 25)));
        const sortOrder = q.sortOrder === "asc" ? "asc" : "desc";
        const search = (q.search || "").trim().toLowerCase();
        if (role === "EMPLOYEE" && type === "invoices") {
            return res.status(403).json({
                ok: false,
                message: "Employees cannot access invoice financial drill-downs",
            });
        }
        const prisma = await resolveOrgPrisma(req);
        const core = (0, container_1.getCorePrisma)();
        const now = new Date();
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        const todayEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
        const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        const fromDate = q.from ? (0, dayjs_1.default)(q.from).startOf("day").toDate() : null;
        const toDate = q.to ? (0, dayjs_1.default)(q.to).endOf("day").toDate() : null;
        const effectiveAssignedToId = role === "EMPLOYEE" ? userId : q.assignedToId || undefined;
        if (type === "tasks") {
            const where = {};
            if (q.projectId)
                where.projectId = q.projectId;
            if (q.clientId)
                where.clientId = q.clientId;
            if (q.status)
                where.status = q.status;
            if (q.priority)
                where.priority = q.priority;
            if (fromDate || toDate) {
                where.dueDate = {};
                if (fromDate)
                    where.dueDate.gte = fromDate;
                if (toDate)
                    where.dueDate.lte = toDate;
            }
            if (q.dueTodayOnly === "true") {
                where.dueDate = { gte: todayStart, lt: todayEnd };
                where.isCompleted = false;
                where.status = { not: "CANCELLED" };
            }
            else if (q.overdueOnly === "true") {
                where.dueDate = { ...(where.dueDate || {}), lt: todayStart };
                where.isCompleted = false;
                where.status = { notIn: ["COMPLETED", "APPROVED", "CANCELLED"] };
            }
            if (effectiveAssignedToId) {
                where.OR = [
                    { assignedToId: effectiveAssignedToId },
                    { assignees: { some: { userId: effectiveAssignedToId } } },
                ];
            }
            const [rows, clients, projects, users] = await Promise.all([
                prisma.taskOccurrence.findMany({
                    where,
                    orderBy: { [q.sortBy === "startDate" ? "startDate" : "dueDate"]: sortOrder },
                    select: {
                        id: true,
                        taskId: true,
                        title: true,
                        status: true,
                        priority: true,
                        startDate: true,
                        dueDate: true,
                        isCompleted: true,
                        completedAt: true,
                        clientId: true,
                        projectId: true,
                        assignedToId: true,
                        assignees: { select: { userId: true } },
                    },
                    take: 2500,
                }),
                prisma.client.findMany({ select: { id: true, name: true } }),
                prisma.project.findMany({ select: { id: true, name: true } }),
                core.user.findMany({ where: { orgId }, select: { id: true, name: true } }),
            ]);
            const clientMap = new Map(clients.map((c) => [c.id, c.name]));
            const projectMap = new Map(projects.map((p) => [p.id, p.name]));
            const userMap = new Map(users.map((u) => [u.id, u.name]));
            let items = rows.map((r) => {
                const assigneeIds = Array.from(new Set([
                    ...(r.assignedToId ? [r.assignedToId] : []),
                    ...(r.assignees || []).map((a) => a.userId),
                ]));
                return {
                    id: r.id,
                    taskId: r.taskId,
                    title: r.title,
                    status: r.status,
                    priority: r.priority,
                    startDate: r.startDate,
                    dueDate: r.dueDate,
                    isCompleted: r.isCompleted,
                    completedAt: r.completedAt,
                    clientId: r.clientId,
                    clientName: r.clientId ? clientMap.get(r.clientId) || null : null,
                    projectId: r.projectId,
                    projectName: r.projectId ? projectMap.get(r.projectId) || null : null,
                    assignees: assigneeIds.map((id) => ({ id, name: userMap.get(id) || "Staff" })),
                };
            });
            if (search) {
                items = items.filter((i) => i.title?.toLowerCase().includes(search) ||
                    i.clientName?.toLowerCase().includes(search) ||
                    i.projectName?.toLowerCase().includes(search));
            }
            const total = items.length;
            const paged = items.slice((page - 1) * limit, page * limit);
            return res.json({
                ok: true,
                type,
                items: paged,
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit)),
            });
        }
        if (type === "invoices") {
            const rows = await prisma.invoice
                .findMany({
                where: {
                    status: q.status ? q.status : { not: "CANCELLED" },
                    type: "TAX_INVOICE",
                    ...(q.clientId ? { clientId: q.clientId } : {}),
                    ...(fromDate || toDate
                        ? {
                            issueDate: {
                                ...(fromDate ? { gte: fromDate } : {}),
                                ...(toDate ? { lte: toDate } : {}),
                            },
                        }
                        : {}),
                },
                orderBy: { [q.sortBy === "dueDate" ? "dueDate" : "issueDate"]: sortOrder },
                select: {
                    id: true,
                    invoiceNumber: true,
                    status: true,
                    clientId: true,
                    billToName: true,
                    issueDate: true,
                    dueDate: true,
                    totalPaise: true,
                    paidPaise: true,
                    balancePaise: true,
                },
            })
                .catch(() => []);
            let items = rows.map((inv) => {
                const daysPastDue = inv.balancePaise > 0 && inv.dueDate < todayStart
                    ? Math.floor((todayStart.getTime() - new Date(inv.dueDate).getTime()) / (1000 * 60 * 60 * 24))
                    : 0;
                let agingBucket = "current";
                if (daysPastDue > 60)
                    agingBucket = "60_plus";
                else if (daysPastDue > 30)
                    agingBucket = "31_60";
                else if (daysPastDue >= 1)
                    agingBucket = "1_30";
                return {
                    id: inv.id,
                    invoiceNumber: inv.invoiceNumber,
                    status: inv.status,
                    clientId: inv.clientId,
                    clientName: inv.billToName,
                    issueDate: inv.issueDate,
                    dueDate: inv.dueDate,
                    totalRupees: (0, walletRates_1.paiseToRupees)(inv.totalPaise),
                    paidRupees: (0, walletRates_1.paiseToRupees)(inv.paidPaise),
                    balanceRupees: (0, walletRates_1.paiseToRupees)(inv.balancePaise),
                    daysPastDue,
                    agingBucket,
                };
            });
            if (q.agingBucket) {
                items = items.filter((i) => i.balanceRupees > 0 && i.agingBucket === q.agingBucket);
            }
            if (q.overdueOnly === "true") {
                items = items.filter((i) => i.balanceRupees > 0 && i.daysPastDue > 0);
            }
            if (search) {
                items = items.filter((i) => i.invoiceNumber?.toLowerCase().includes(search) ||
                    i.clientName?.toLowerCase().includes(search));
            }
            const total = items.length;
            const paged = items.slice((page - 1) * limit, page * limit);
            return res.json({
                ok: true,
                type,
                items: paged,
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit)),
            });
        }
        if (type === "gst") {
            const targetPeriod = q.gstPeriod && /^\d{4}-\d{2}$/.test(q.gstPeriod)
                ? q.gstPeriod
                : (0, dayjs_1.default)().subtract(1, "month").format("YYYY-MM");
            const [gstRows, clients] = await Promise.all([
                prisma.gstReturnStatus
                    .findMany({
                    where: {
                        period: targetPeriod,
                        ...(q.form ? { form: q.form } : {}),
                    },
                    orderBy: { fetchedAt: sortOrder },
                })
                    .catch(() => []),
                prisma.client.findMany({
                    where: { ...(q.clientId ? { id: q.clientId } : {}) },
                    select: { id: true, name: true, gstNumber: true },
                }),
            ]);
            const clientByGstin = new Map(clients
                .filter((c) => c.gstNumber)
                .map((c) => [String(c.gstNumber).toUpperCase(), c]));
            let items = gstRows.map((g) => {
                const st = String(g.status || "").toUpperCase();
                const normalizedStatus = st === "FILED"
                    ? "FILED"
                    : st.includes("OVERDUE")
                        ? "OVERDUE"
                        : "DUE";
                const client = clientByGstin.get(String(g.gstin || "").toUpperCase());
                return {
                    id: g.id,
                    gstin: g.gstin,
                    clientId: client?.id || null,
                    clientName: client?.name || null,
                    period: g.period,
                    form: g.form,
                    status: normalizedStatus,
                    rawStatus: g.status,
                    filingDate: g.filingDate,
                    provider: g.provider,
                    fetchedAt: g.fetchedAt,
                };
            });
            if (q.clientId) {
                items = items.filter((i) => i.clientId === q.clientId);
            }
            if (q.status) {
                const targetStatus = q.status.toUpperCase();
                items = items.filter((i) => i.status === targetStatus);
            }
            if (search) {
                items = items.filter((i) => i.gstin?.toLowerCase().includes(search) ||
                    i.clientName?.toLowerCase().includes(search));
            }
            const total = items.length;
            const paged = items.slice((page - 1) * limit, page * limit);
            return res.json({
                ok: true,
                type,
                items: paged,
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit)),
            });
        }
        if (type === "licenses") {
            const where = {};
            if (q.clientId)
                where.clientId = q.clientId;
            if (q.bucket === "expired") {
                where.expiresOn = { lt: todayStart };
            }
            else if (q.bucket === "expiring_30") {
                where.expiresOn = { gte: todayStart, lte: in30Days };
            }
            const [rows, clients] = await Promise.all([
                prisma.license
                    .findMany({
                    where,
                    orderBy: { expiresOn: sortOrder === "desc" ? "desc" : "asc" },
                    select: {
                        id: true,
                        title: true,
                        type: true,
                        holder: true,
                        licenseNumber: true,
                        clientId: true,
                        validFrom: true,
                        expiresOn: true,
                        status: true,
                    },
                })
                    .catch(() => []),
                prisma.client.findMany({ select: { id: true, name: true } }),
            ]);
            const clientMap = new Map(clients.map((c) => [c.id, c.name]));
            let items = rows.map((l) => ({
                ...l,
                clientName: l.clientId ? clientMap.get(l.clientId) || null : null,
                daysToExpiry: Math.ceil((new Date(l.expiresOn).getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24)),
            }));
            if (search) {
                items = items.filter((i) => i.title?.toLowerCase().includes(search) ||
                    i.licenseNumber?.toLowerCase().includes(search) ||
                    i.clientName?.toLowerCase().includes(search));
            }
            const total = items.length;
            const paged = items.slice((page - 1) * limit, page * limit);
            return res.json({
                ok: true,
                type,
                items: paged,
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit)),
            });
        }
        if (type === "documentRequests") {
            const rows = await prisma.documentRequest
                .findMany({
                where: {
                    ...(q.status ? { status: q.status } : {}),
                    ...(q.clientId ? { clientId: q.clientId } : {}),
                },
                orderBy: { createdAt: sortOrder },
                include: {
                    client: { select: { id: true, name: true } },
                    document: { select: { id: true, fileName: true } },
                },
            })
                .catch(() => []);
            let items = rows.map((r) => ({
                id: r.id,
                title: r.title,
                status: r.status,
                clientId: r.clientId,
                clientName: r.client?.name || null,
                fileName: r.document?.fileName || null,
                uploadedAt: r.uploadedAt,
                createdAt: r.createdAt,
            }));
            if (search) {
                items = items.filter((i) => i.title?.toLowerCase().includes(search) ||
                    i.clientName?.toLowerCase().includes(search));
            }
            const total = items.length;
            const paged = items.slice((page - 1) * limit, page * limit);
            return res.json({
                ok: true,
                type,
                items: paged,
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit)),
            });
        }
        return res.status(400).json({
            ok: false,
            message: `Unsupported drilldown type: ${type}`,
        });
    }
    catch (err) {
        console.error("getDashboardDrilldown error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to load dashboard drill-down",
        });
    }
}
