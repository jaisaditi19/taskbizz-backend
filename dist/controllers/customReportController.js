"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getCustomReportMeta = getCustomReportMeta;
exports.runCustomReport = runCustomReport;
exports.exportCustomReport = exportCustomReport;
const dayjs_1 = __importDefault(require("dayjs"));
const exceljs_1 = __importDefault(require("exceljs"));
const sync_1 = require("csv-stringify/sync");
const container_1 = require("../di/container");
const walletRates_1 = require("../config/walletRates");
const REPORT_ENTITIES = [
    {
        key: "tasks",
        label: "Tasks & Occurrences",
        description: "Task status, due dates, delays, clients, projects, and staff assignees.",
        adminOnly: false,
        supportedFilters: [
            "from",
            "to",
            "status",
            "statuses",
            "priority",
            "clientId",
            "projectId",
            "assignedToId",
            "overdueOnly",
            "search",
        ],
        columns: [
            { key: "title", label: "Task Title", type: "string", defaultSelected: true, sortable: true, groupable: false },
            { key: "clientName", label: "Client", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "projectName", label: "Project", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "assignees", label: "Assignees", type: "string", defaultSelected: true, sortable: false, groupable: true },
            { key: "status", label: "Status", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "priority", label: "Priority", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "startDate", label: "Start Date", type: "date", defaultSelected: false, sortable: true, groupable: false },
            { key: "dueDate", label: "Due Date", type: "date", defaultSelected: true, sortable: true, groupable: false },
            { key: "completedAt", label: "Completed At", type: "date", defaultSelected: false, sortable: true, groupable: false },
            { key: "isOverdue", label: "Overdue", type: "boolean", defaultSelected: false, sortable: true, groupable: true },
            { key: "delayDays", label: "Delay (Days)", type: "number", defaultSelected: false, sortable: true, groupable: false },
            { key: "remarks", label: "Remarks", type: "string", defaultSelected: false, sortable: false, groupable: false },
        ],
    },
    {
        key: "invoices",
        label: "Invoices & Receivables",
        description: "Tax invoices, collections, outstanding balances, and aging buckets.",
        adminOnly: true,
        supportedFilters: ["from", "to", "status", "statuses", "clientId", "agingBucket", "overdueOnly", "search"],
        columns: [
            { key: "invoiceNumber", label: "Invoice #", type: "string", defaultSelected: true, sortable: true, groupable: false },
            { key: "clientName", label: "Client", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "status", label: "Status", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "issueDate", label: "Issue Date", type: "date", defaultSelected: true, sortable: true, groupable: false },
            { key: "dueDate", label: "Due Date", type: "date", defaultSelected: true, sortable: true, groupable: false },
            { key: "subtotalRupees", label: "Subtotal (INR)", type: "currency", defaultSelected: false, sortable: true, groupable: false },
            { key: "taxRupees", label: "Tax (INR)", type: "currency", defaultSelected: false, sortable: true, groupable: false },
            { key: "totalRupees", label: "Total (INR)", type: "currency", defaultSelected: true, sortable: true, groupable: false },
            { key: "paidRupees", label: "Paid (INR)", type: "currency", defaultSelected: true, sortable: true, groupable: false },
            { key: "balanceRupees", label: "Balance (INR)", type: "currency", defaultSelected: true, sortable: true, groupable: false },
            { key: "agingDays", label: "Aging (Days)", type: "number", defaultSelected: false, sortable: true, groupable: false },
            { key: "agingBucket", label: "Aging Bucket", type: "string", defaultSelected: false, sortable: true, groupable: true },
        ],
    },
    {
        key: "gst",
        label: "GST Return Filing",
        description: "GSTR-1 and GSTR-3B filing status by client, GSTIN, and return period.",
        adminOnly: true,
        supportedFilters: ["gstPeriod", "form", "status", "clientId", "search"],
        columns: [
            { key: "clientName", label: "Client", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "gstin", label: "GSTIN", type: "string", defaultSelected: true, sortable: true, groupable: false },
            { key: "period", label: "Period", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "form", label: "Return Form", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "status", label: "Filing Status", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "filingDate", label: "Filing Date", type: "date", defaultSelected: true, sortable: true, groupable: false },
            { key: "provider", label: "Provider", type: "string", defaultSelected: false, sortable: true, groupable: true },
            { key: "fetchedAt", label: "Last Synced", type: "date", defaultSelected: false, sortable: true, groupable: false },
        ],
    },
    {
        key: "clients",
        label: "Client Directory & Billing",
        description: "Client profiles, GSTIN/PAN, active task counts, and billing totals.",
        adminOnly: true,
        supportedFilters: ["status", "search"],
        columns: [
            { key: "name", label: "Client Name", type: "string", defaultSelected: true, sortable: true, groupable: false },
            { key: "status", label: "Status", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "email", label: "Email", type: "string", defaultSelected: true, sortable: true, groupable: false },
            { key: "mobile", label: "Mobile", type: "string", defaultSelected: true, sortable: true, groupable: false },
            { key: "gstNumber", label: "GSTIN", type: "string", defaultSelected: true, sortable: true, groupable: false },
            { key: "panNumber", label: "PAN", type: "string", defaultSelected: false, sortable: true, groupable: false },
            { key: "state", label: "State", type: "string", defaultSelected: false, sortable: true, groupable: true },
            { key: "totalTasks", label: "Total Tasks", type: "number", defaultSelected: true, sortable: true, groupable: false },
            { key: "openTasks", label: "Open Tasks", type: "number", defaultSelected: true, sortable: true, groupable: false },
            { key: "totalBilledRupees", label: "Total Billed (INR)", type: "currency", defaultSelected: true, sortable: true, groupable: false },
            { key: "outstandingRupees", label: "Outstanding (INR)", type: "currency", defaultSelected: true, sortable: true, groupable: false },
        ],
    },
    {
        key: "licenses",
        label: "Licenses & Renewals",
        description: "Client and firm licenses, expiry dates, and days remaining.",
        adminOnly: true,
        supportedFilters: ["from", "to", "clientId", "status", "bucket", "search"],
        columns: [
            { key: "title", label: "License Title", type: "string", defaultSelected: true, sortable: true, groupable: false },
            { key: "type", label: "Type", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "holder", label: "Holder", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "clientName", label: "Client", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "licenseNumber", label: "License #", type: "string", defaultSelected: true, sortable: true, groupable: false },
            { key: "validFrom", label: "Valid From", type: "date", defaultSelected: false, sortable: true, groupable: false },
            { key: "expiresOn", label: "Expires On", type: "date", defaultSelected: true, sortable: true, groupable: false },
            { key: "daysToExpiry", label: "Days to Expiry", type: "number", defaultSelected: true, sortable: true, groupable: false },
            { key: "status", label: "Status", type: "string", defaultSelected: true, sortable: true, groupable: true },
        ],
    },
    {
        key: "staffWorkload",
        label: "Staff Workload & Performance",
        description: "Task distribution, delays, overdue counts, and completion rates per staff member.",
        adminOnly: false,
        supportedFilters: ["from", "to", "projectId", "clientId", "assignedToId", "search"],
        columns: [
            { key: "name", label: "Staff Name", type: "string", defaultSelected: true, sortable: true, groupable: false },
            { key: "email", label: "Email", type: "string", defaultSelected: false, sortable: true, groupable: false },
            { key: "role", label: "Role", type: "string", defaultSelected: true, sortable: true, groupable: true },
            { key: "totalTasks", label: "Total Tasks", type: "number", defaultSelected: true, sortable: true, groupable: false },
            { key: "open", label: "Open", type: "number", defaultSelected: true, sortable: true, groupable: false },
            { key: "inProgress", label: "In Progress", type: "number", defaultSelected: true, sortable: true, groupable: false },
            { key: "delayed", label: "Delayed", type: "number", defaultSelected: true, sortable: true, groupable: false },
            { key: "completed", label: "Completed", type: "number", defaultSelected: true, sortable: true, groupable: false },
            { key: "overdue", label: "Overdue", type: "number", defaultSelected: true, sortable: true, groupable: false },
            { key: "completionRate", label: "Completion %", type: "number", defaultSelected: true, sortable: true, groupable: false },
        ],
    },
];
const ENTITY_MAP = new Map(REPORT_ENTITIES.map((e) => [e.key, e]));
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
 * GET /api/reports/custom/meta
 * Returns available report entities, columns, groupable fields, and org filter dropdown options.
 */
async function getCustomReportMeta(req, res) {
    try {
        const orgId = req.user?.orgId;
        const role = req.user?.role;
        if (!orgId) {
            return res.status(400).json({ ok: false, message: "Organization ID required" });
        }
        const prisma = await resolveOrgPrisma(req);
        const core = (0, container_1.getCorePrisma)();
        const [clients, projects, staff, gstPeriods] = await Promise.all([
            prisma.client.findMany({
                orderBy: { name: "asc" },
                select: { id: true, name: true, status: true },
            }),
            prisma.project.findMany({
                orderBy: { name: "asc" },
                select: { id: true, name: true },
            }),
            core.user.findMany({
                where: { orgId, status: { not: "SUSPENDED" } },
                orderBy: { name: "asc" },
                select: { id: true, name: true, role: true },
            }),
            prisma.gstReturnStatus
                .findMany({
                distinct: ["period"],
                orderBy: { period: "desc" },
                select: { period: true },
                take: 24,
            })
                .catch(() => []),
        ]);
        const entities = REPORT_ENTITIES.filter((e) => role !== "EMPLOYEE" || !e.adminOnly).map((e) => ({
            ...e,
            groupByOptions: e.columns
                .filter((c) => c.groupable)
                .map((c) => ({ key: c.key, label: c.label })),
        }));
        return res.json({
            ok: true,
            entities,
            filterOptions: {
                clients,
                projects,
                staff,
                gstPeriods: gstPeriods.map((g) => g.period),
                taskStatuses: ["OPEN", "IN_PROGRESS", "DELAYED", "COMPLETED", "APPROVED", "CANCELLED"],
                taskPriorities: ["LOW", "MEDIUM", "HIGH", "URGENT"],
                invoiceStatuses: ["DRAFT", "SENT", "PARTIALLY_PAID", "PAID", "OVERDUE", "CANCELLED"],
                gstForms: ["GSTR1", "GSTR3B"],
                gstStatuses: ["FILED", "DUE", "OVERDUE"],
                agingBuckets: [
                    { key: "current", label: "Current" },
                    { key: "1_30", label: "1-30 Days" },
                    { key: "31_60", label: "31-60 Days" },
                    { key: "60_plus", label: "60+ Days" },
                ],
            },
        });
    }
    catch (err) {
        console.error("getCustomReportMeta error:", err);
        return res.status(500).json({
            ok: false,
            message: err?.message || "Failed to load custom report metadata",
        });
    }
}
async function buildDataset(req, entity, filters) {
    const orgId = req.user?.orgId;
    const userId = req.user?.id;
    const role = req.user?.role;
    const prisma = await resolveOrgPrisma(req);
    const core = (0, container_1.getCorePrisma)();
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const fromDate = filters.from ? (0, dayjs_1.default)(filters.from).startOf("day").toDate() : null;
    const toDate = filters.to ? (0, dayjs_1.default)(filters.to).endOf("day").toDate() : null;
    const search = String(filters.search || "").trim().toLowerCase();
    const effectiveAssignedToId = role === "EMPLOYEE" ? userId : filters.assignedToId || undefined;
    if (entity === "tasks") {
        const where = {};
        if (filters.projectId)
            where.projectId = filters.projectId;
        if (filters.clientId)
            where.clientId = filters.clientId;
        if (filters.priority)
            where.priority = filters.priority;
        if (Array.isArray(filters.statuses) && filters.statuses.length > 0) {
            where.status = { in: filters.statuses };
        }
        else if (filters.status) {
            where.status = filters.status;
        }
        if (fromDate || toDate) {
            where.dueDate = {};
            if (fromDate)
                where.dueDate.gte = fromDate;
            if (toDate)
                where.dueDate.lte = toDate;
        }
        if (filters.overdueOnly === true || filters.overdueOnly === "true") {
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
                orderBy: { dueDate: "asc" },
                select: {
                    id: true,
                    title: true,
                    status: true,
                    priority: true,
                    startDate: true,
                    dueDate: true,
                    isCompleted: true,
                    completedAt: true,
                    remarks: true,
                    clientId: true,
                    projectId: true,
                    assignedToId: true,
                    assignees: { select: { userId: true } },
                },
                take: 5000,
            }),
            prisma.client.findMany({ select: { id: true, name: true } }),
            prisma.project.findMany({ select: { id: true, name: true } }),
            core.user.findMany({ where: { orgId }, select: { id: true, name: true } }),
        ]);
        const clientMap = new Map(clients.map((c) => [c.id, c.name]));
        const projectMap = new Map(projects.map((p) => [p.id, p.name]));
        const userMap = new Map(users.map((u) => [u.id, u.name]));
        let result = rows.map((r) => {
            const assigneeIds = Array.from(new Set([
                ...(r.assignedToId ? [r.assignedToId] : []),
                ...(r.assignees || []).map((a) => a.userId),
            ]));
            const assigneeNames = assigneeIds
                .map((id) => userMap.get(id) || "Staff")
                .join(", ");
            const isOverdue = !r.isCompleted &&
                r.status !== "CANCELLED" &&
                r.status !== "COMPLETED" &&
                r.status !== "APPROVED" &&
                new Date(r.dueDate) < todayStart;
            const delayDays = isOverdue
                ? Math.floor((todayStart.getTime() - new Date(r.dueDate).getTime()) / (1000 * 60 * 60 * 24))
                : 0;
            return {
                id: r.id,
                title: r.title,
                clientName: r.clientId ? clientMap.get(r.clientId) || "—" : "—",
                projectName: r.projectId ? projectMap.get(r.projectId) || "—" : "—",
                assignees: assigneeNames || "Unassigned",
                status: r.status,
                priority: r.priority,
                startDate: r.startDate,
                dueDate: r.dueDate,
                completedAt: r.completedAt,
                isOverdue,
                delayDays,
                remarks: r.remarks || "",
            };
        });
        if (search) {
            result = result.filter((r) => r.title.toLowerCase().includes(search) ||
                r.clientName.toLowerCase().includes(search) ||
                r.projectName.toLowerCase().includes(search) ||
                r.assignees.toLowerCase().includes(search));
        }
        return result;
    }
    if (entity === "invoices") {
        const where = { type: "TAX_INVOICE" };
        if (Array.isArray(filters.statuses) && filters.statuses.length > 0) {
            where.status = { in: filters.statuses };
        }
        else if (filters.status) {
            where.status = filters.status;
        }
        else {
            where.status = { not: "CANCELLED" };
        }
        if (filters.clientId)
            where.clientId = filters.clientId;
        if (fromDate || toDate) {
            where.issueDate = {};
            if (fromDate)
                where.issueDate.gte = fromDate;
            if (toDate)
                where.issueDate.lte = toDate;
        }
        const rows = await prisma.invoice
            .findMany({
            where,
            orderBy: { issueDate: "desc" },
            select: {
                id: true,
                invoiceNumber: true,
                status: true,
                billToName: true,
                issueDate: true,
                dueDate: true,
                subtotalPaise: true,
                discountPaise: true,
                cgstPaise: true,
                sgstPaise: true,
                igstPaise: true,
                totalPaise: true,
                paidPaise: true,
                balancePaise: true,
            },
            take: 5000,
        })
            .catch(() => []);
        let result = rows.map((inv) => {
            const agingDays = inv.balancePaise > 0 && new Date(inv.dueDate) < todayStart
                ? Math.floor((todayStart.getTime() - new Date(inv.dueDate).getTime()) / (1000 * 60 * 60 * 24))
                : 0;
            let agingBucket = "Current";
            if (agingDays > 60)
                agingBucket = "60+ Days";
            else if (agingDays > 30)
                agingBucket = "31-60 Days";
            else if (agingDays >= 1)
                agingBucket = "1-30 Days";
            const taxPaise = (inv.cgstPaise || 0) + (inv.sgstPaise || 0) + (inv.igstPaise || 0);
            return {
                id: inv.id,
                invoiceNumber: inv.invoiceNumber,
                clientName: inv.billToName,
                status: inv.status,
                issueDate: inv.issueDate,
                dueDate: inv.dueDate,
                subtotalRupees: (0, walletRates_1.paiseToRupees)(Math.max(0, (inv.subtotalPaise || 0) - (inv.discountPaise || 0))),
                taxRupees: (0, walletRates_1.paiseToRupees)(taxPaise),
                totalRupees: (0, walletRates_1.paiseToRupees)(inv.totalPaise),
                paidRupees: (0, walletRates_1.paiseToRupees)(inv.paidPaise),
                balanceRupees: (0, walletRates_1.paiseToRupees)(inv.balancePaise),
                agingDays,
                agingBucket,
            };
        });
        if (filters.agingBucket) {
            const bucketMap = {
                current: "Current",
                "1_30": "1-30 Days",
                "31_60": "31-60 Days",
                "60_plus": "60+ Days",
            };
            const target = bucketMap[filters.agingBucket] || filters.agingBucket;
            result = result.filter((r) => r.balanceRupees > 0 && r.agingBucket === target);
        }
        if (filters.overdueOnly === true || filters.overdueOnly === "true") {
            result = result.filter((r) => r.balanceRupees > 0 && r.agingDays > 0);
        }
        if (search) {
            result = result.filter((r) => r.invoiceNumber.toLowerCase().includes(search) ||
                r.clientName.toLowerCase().includes(search));
        }
        return result;
    }
    if (entity === "gst") {
        const where = {};
        if (filters.gstPeriod)
            where.period = filters.gstPeriod;
        if (filters.form)
            where.form = filters.form;
        const [gstRows, clients] = await Promise.all([
            prisma.gstReturnStatus
                .findMany({
                where,
                orderBy: [{ period: "desc" }, { gstin: "asc" }],
                take: 5000,
            })
                .catch(() => []),
            prisma.client.findMany({
                where: filters.clientId ? { id: filters.clientId } : undefined,
                select: { id: true, name: true, gstNumber: true },
            }),
        ]);
        const clientByGstin = new Map(clients
            .filter((c) => c.gstNumber)
            .map((c) => [String(c.gstNumber).toUpperCase(), c]));
        let result = gstRows.map((g) => {
            const st = String(g.status || "").toUpperCase();
            const normalizedStatus = st === "FILED" ? "FILED" : st.includes("OVERDUE") ? "OVERDUE" : "DUE";
            const client = clientByGstin.get(String(g.gstin || "").toUpperCase());
            return {
                id: g.id,
                clientId: client?.id || null,
                clientName: client?.name || "Unknown Client",
                gstin: g.gstin,
                period: g.period,
                form: g.form,
                status: normalizedStatus,
                filingDate: g.filingDate,
                provider: g.provider,
                fetchedAt: g.fetchedAt,
            };
        });
        if (filters.clientId) {
            result = result.filter((r) => r.clientId === filters.clientId);
        }
        if (filters.status) {
            result = result.filter((r) => r.status === String(filters.status).toUpperCase());
        }
        if (search) {
            result = result.filter((r) => r.clientName.toLowerCase().includes(search) ||
                r.gstin.toLowerCase().includes(search));
        }
        return result;
    }
    if (entity === "clients") {
        const [clients, occs, invoices] = await Promise.all([
            prisma.client.findMany({
                where: filters.status ? { status: filters.status } : undefined,
                orderBy: { name: "asc" },
                select: {
                    id: true,
                    name: true,
                    status: true,
                    email: true,
                    mobile: true,
                    gstNumber: true,
                    panNumber: true,
                    state: true,
                },
            }),
            prisma.taskOccurrence.findMany({
                where: { clientId: { not: null } },
                select: { clientId: true, status: true, isCompleted: true },
            }),
            prisma.invoice
                .findMany({
                where: { clientId: { not: null }, status: { not: "CANCELLED" }, type: "TAX_INVOICE" },
                select: { clientId: true, totalPaise: true, balancePaise: true },
            })
                .catch(() => []),
        ]);
        const taskAgg = new Map();
        for (const o of occs) {
            if (!o.clientId)
                continue;
            const entry = taskAgg.get(o.clientId) || { total: 0, open: 0 };
            entry.total += 1;
            if (!o.isCompleted && o.status !== "COMPLETED" && o.status !== "APPROVED" && o.status !== "CANCELLED") {
                entry.open += 1;
            }
            taskAgg.set(o.clientId, entry);
        }
        const invAgg = new Map();
        for (const inv of invoices) {
            if (!inv.clientId)
                continue;
            const entry = invAgg.get(inv.clientId) || { billed: 0, outstanding: 0 };
            entry.billed += inv.totalPaise || 0;
            entry.outstanding += inv.balancePaise || 0;
            invAgg.set(inv.clientId, entry);
        }
        let result = clients.map((c) => {
            const t = taskAgg.get(c.id) || { total: 0, open: 0 };
            const i = invAgg.get(c.id) || { billed: 0, outstanding: 0 };
            return {
                id: c.id,
                name: c.name,
                status: c.status,
                email: c.email || "—",
                mobile: c.mobile || "—",
                gstNumber: c.gstNumber || "—",
                panNumber: c.panNumber || "—",
                state: c.state || "—",
                totalTasks: t.total,
                openTasks: t.open,
                totalBilledRupees: (0, walletRates_1.paiseToRupees)(i.billed),
                outstandingRupees: (0, walletRates_1.paiseToRupees)(i.outstanding),
            };
        });
        if (search) {
            result = result.filter((r) => r.name.toLowerCase().includes(search) ||
                r.gstNumber.toLowerCase().includes(search) ||
                r.panNumber.toLowerCase().includes(search) ||
                r.email.toLowerCase().includes(search));
        }
        return result;
    }
    if (entity === "licenses") {
        const where = {};
        if (filters.clientId)
            where.clientId = filters.clientId;
        if (filters.status)
            where.status = filters.status;
        if (filters.bucket === "expired") {
            where.expiresOn = { lt: todayStart };
        }
        else if (filters.bucket === "expiring_30") {
            where.expiresOn = { gte: todayStart, lte: in30Days };
        }
        else if (fromDate || toDate) {
            where.expiresOn = {};
            if (fromDate)
                where.expiresOn.gte = fromDate;
            if (toDate)
                where.expiresOn.lte = toDate;
        }
        const [rows, clients] = await Promise.all([
            prisma.license
                .findMany({
                where,
                orderBy: { expiresOn: "asc" },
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
                take: 5000,
            })
                .catch(() => []),
            prisma.client.findMany({ select: { id: true, name: true } }),
        ]);
        const clientMap = new Map(clients.map((c) => [c.id, c.name]));
        let result = rows.map((l) => ({
            id: l.id,
            title: l.title,
            type: l.type || "—",
            holder: l.holder || "—",
            clientName: l.clientId ? clientMap.get(l.clientId) || "—" : "Org",
            licenseNumber: l.licenseNumber || "—",
            validFrom: l.validFrom,
            expiresOn: l.expiresOn,
            daysToExpiry: Math.ceil((new Date(l.expiresOn).getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24)),
            status: l.status || "ACTIVE",
        }));
        if (search) {
            result = result.filter((r) => r.title.toLowerCase().includes(search) ||
                r.clientName.toLowerCase().includes(search) ||
                r.licenseNumber.toLowerCase().includes(search));
        }
        return result;
    }
    // entity === "staffWorkload"
    const occWhere = {};
    if (filters.projectId)
        occWhere.projectId = filters.projectId;
    if (filters.clientId)
        occWhere.clientId = filters.clientId;
    if (fromDate || toDate) {
        occWhere.dueDate = {};
        if (fromDate)
            occWhere.dueDate.gte = fromDate;
        if (toDate)
            occWhere.dueDate.lte = toDate;
    }
    const [users, occs] = await Promise.all([
        core.user.findMany({
            where: {
                orgId,
                status: { not: "SUSPENDED" },
                ...(effectiveAssignedToId ? { id: effectiveAssignedToId } : {}),
            },
            select: { id: true, name: true, email: true, role: true },
        }),
        prisma.taskOccurrence.findMany({
            where: occWhere,
            select: {
                status: true,
                isCompleted: true,
                dueDate: true,
                assignedToId: true,
                assignees: { select: { userId: true } },
            },
            take: 5000,
        }),
    ]);
    const map = new Map(users.map((u) => [
        u.id,
        {
            id: u.id,
            name: u.name || u.email,
            email: u.email,
            role: u.role,
            totalTasks: 0,
            open: 0,
            inProgress: 0,
            delayed: 0,
            completed: 0,
            overdue: 0,
            completionRate: 0,
        },
    ]));
    for (const o of occs) {
        const ids = new Set();
        if (o.assignedToId)
            ids.add(o.assignedToId);
        for (const a of o.assignees || [])
            ids.add(a.userId);
        const isDone = o.isCompleted || o.status === "COMPLETED" || o.status === "APPROVED";
        const isOverdue = !isDone && o.status !== "CANCELLED" && new Date(o.dueDate) < todayStart;
        for (const uid of ids) {
            const entry = map.get(uid);
            if (!entry)
                continue;
            entry.totalTasks += 1;
            if (isDone)
                entry.completed += 1;
            else if (o.status === "DELAYED")
                entry.delayed += 1;
            else if (o.status === "IN_PROGRESS")
                entry.inProgress += 1;
            else if (o.status !== "CANCELLED")
                entry.open += 1;
            if (isOverdue)
                entry.overdue += 1;
        }
    }
    let result = Array.from(map.values()).map((s) => ({
        ...s,
        completionRate: s.totalTasks > 0 ? Math.round((s.completed / s.totalTasks) * 100) : 0,
    }));
    if (search) {
        result = result.filter((r) => r.name.toLowerCase().includes(search) ||
            r.email.toLowerCase().includes(search));
    }
    return result;
}
function sortRows(rows, sortBy, sortOrder) {
    if (!sortBy)
        return rows;
    const dir = sortOrder === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
        const av = a[sortBy];
        const bv = b[sortBy];
        if (av == null && bv == null)
            return 0;
        if (av == null)
            return 1;
        if (bv == null)
            return -1;
        if (typeof av === "number" && typeof bv === "number")
            return (av - bv) * dir;
        if (av instanceof Date || bv instanceof Date) {
            return (new Date(av).getTime() - new Date(bv).getTime()) * dir;
        }
        return String(av).localeCompare(String(bv)) * dir;
    });
}
function computeSummary(rows, columns) {
    const summary = { totalRows: rows.length };
    for (const col of columns) {
        if (col.type === "number" || col.type === "currency") {
            const sum = rows.reduce((acc, r) => acc + (Number(r[col.key]) || 0), 0);
            summary[col.key] = Math.round(sum * 100) / 100;
        }
    }
    return summary;
}
function computeGrouped(rows, groupBy, columns, sortOrder) {
    const numericCols = columns.filter((c) => c.type === "number" || c.type === "currency");
    const groups = new Map();
    for (const r of rows) {
        const rawVal = r[groupBy];
        const key = rawVal === null || rawVal === undefined || rawVal === ""
            ? "Unspecified"
            : String(rawVal);
        if (!groups.has(key)) {
            const metrics = {};
            for (const nc of numericCols)
                metrics[nc.key] = 0;
            groups.set(key, { group: key, count: 0, metrics });
        }
        const g = groups.get(key);
        g.count += 1;
        for (const nc of numericCols) {
            g.metrics[nc.key] =
                Math.round((g.metrics[nc.key] + (Number(r[nc.key]) || 0)) * 100) / 100;
        }
    }
    const list = Array.from(groups.values());
    list.sort((a, b) => (sortOrder === "asc" ? a.count - b.count : b.count - a.count));
    return list;
}
async function executeCustomReport(req, payload) {
    const role = req.user?.role;
    const entity = payload.entity || "tasks";
    const def = ENTITY_MAP.get(entity);
    if (!def) {
        throw Object.assign(new Error(`Invalid report entity: ${entity}`), { statusCode: 400 });
    }
    if (role === "EMPLOYEE" && def.adminOnly) {
        throw Object.assign(new Error("Access denied for this report entity"), { statusCode: 403 });
    }
    const requestedCols = Array.isArray(payload.columns) && payload.columns.length > 0
        ? def.columns.filter((c) => payload.columns.includes(c.key))
        : def.columns.filter((c) => c.defaultSelected);
    const selectedCols = requestedCols.length > 0 ? requestedCols : def.columns;
    const sortOrder = payload.sortOrder === "asc" ? "asc" : "desc";
    const rawRows = await buildDataset(req, entity, payload.filters || {});
    const sortedRows = sortRows(rawRows, payload.sortBy, sortOrder);
    const summary = computeSummary(sortedRows, selectedCols);
    const groupByCol = payload.groupBy && def.columns.some((c) => c.key === payload.groupBy && c.groupable)
        ? payload.groupBy
        : undefined;
    const grouped = groupByCol
        ? computeGrouped(sortedRows, groupByCol, selectedCols, sortOrder)
        : null;
    const projectedRows = sortedRows.map((r) => {
        const obj = { id: r.id };
        for (const c of selectedCols)
            obj[c.key] = r[c.key];
        return obj;
    });
    return { def, selectedCols, projectedRows, grouped, summary, groupByCol };
}
/**
 * POST /api/reports/custom/run
 */
async function runCustomReport(req, res) {
    try {
        const orgId = req.user?.orgId;
        if (!orgId) {
            return res.status(400).json({ ok: false, message: "Organization ID required" });
        }
        const payload = (req.body || {});
        const page = Math.max(1, Number(payload.page || 1));
        const limit = Math.min(200, Math.max(1, Number(payload.limit || 50)));
        const { def, selectedCols, projectedRows, grouped, summary, groupByCol } = await executeCustomReport(req, payload);
        const total = projectedRows.length;
        const pagedRows = projectedRows.slice((page - 1) * limit, page * limit);
        return res.json({
            ok: true,
            entity: def.key,
            label: def.label,
            columns: selectedCols.map((c) => ({ key: c.key, label: c.label, type: c.type })),
            groupBy: groupByCol || null,
            grouped,
            rows: pagedRows,
            summary,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit)),
            },
        });
    }
    catch (err) {
        console.error("runCustomReport error:", err);
        return res.status(err?.statusCode || 500).json({
            ok: false,
            message: err?.message || "Failed to run custom report",
        });
    }
}
function formatCellValue(val, type) {
    if (val === null || val === undefined)
        return "";
    if (type === "date") {
        const d = (0, dayjs_1.default)(val);
        return d.isValid() ? d.format("YYYY-MM-DD") : String(val);
    }
    if (type === "boolean")
        return val ? "Yes" : "No";
    return val;
}
/**
 * POST /api/reports/custom/export
 * Body: same as /run + format: "xlsx" | "csv"
 */
async function exportCustomReport(req, res) {
    try {
        const orgId = req.user?.orgId;
        if (!orgId) {
            return res.status(400).json({ ok: false, message: "Organization ID required" });
        }
        const payload = (req.body || {});
        const format = payload.format === "csv" ? "csv" : "xlsx";
        const { def, selectedCols, projectedRows, grouped, groupByCol } = await executeCustomReport(req, payload);
        const filenameBase = `${def.key}-report-${(0, dayjs_1.default)().format("YYYYMMDD-HHmm")}`;
        // Build headers & flat rows (grouped summary if groupBy is active, else detailed rows)
        let headers = [];
        let matrix = [];
        if (grouped && groupByCol) {
            const numericCols = selectedCols.filter((c) => c.type === "number" || c.type === "currency");
            const groupLabel = def.columns.find((c) => c.key === groupByCol)?.label || groupByCol;
            headers = [groupLabel, "Count", ...numericCols.map((c) => c.label)];
            matrix = grouped.map((g) => [
                g.group,
                g.count,
                ...numericCols.map((c) => g.metrics[c.key] ?? 0),
            ]);
        }
        else {
            headers = selectedCols.map((c) => c.label);
            matrix = projectedRows.map((r) => selectedCols.map((c) => formatCellValue(r[c.key], c.type)));
        }
        if (format === "csv") {
            const csv = (0, sync_1.stringify)([headers, ...matrix]);
            res.setHeader("Content-Type", "text/csv; charset=utf-8");
            res.setHeader("Content-Disposition", `attachment; filename="${filenameBase}.csv"`);
            return res.send(csv);
        }
        const wb = new exceljs_1.default.Workbook();
        const ws = wb.addWorksheet(def.label.slice(0, 31));
        ws.addRow(headers);
        const headerRow = ws.getRow(1);
        headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
        headerRow.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FF1E3A8A" },
        };
        for (const row of matrix) {
            ws.addRow(row);
        }
        ws.views = [{ state: "frozen", ySplit: 1 }];
        ws.columns.forEach((col, idx) => {
            const headerLen = String(headers[idx] || "").length;
            const maxCellLen = matrix.reduce((max, r) => Math.max(max, String(r[idx] ?? "").length), 0);
            col.width = Math.min(45, Math.max(12, headerLen + 4, maxCellLen + 3));
        });
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename="${filenameBase}.xlsx"`);
        await wb.xlsx.write(res);
        return res.end();
    }
    catch (err) {
        console.error("exportCustomReport error:", err);
        return res.status(err?.statusCode || 500).json({
            ok: false,
            message: err?.message || "Failed to export custom report",
        });
    }
}
