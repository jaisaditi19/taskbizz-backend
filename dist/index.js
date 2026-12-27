"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
// src/index.ts
const http_1 = __importDefault(require("http"));
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const dotenv_1 = __importDefault(require("dotenv"));
const auth_1 = require("./middlewares/auth");
const socket_1 = require("./realtime/socket");
// DI & Prisma
const client_1 = require("@prisma/client");
const container_1 = require("./di/container");
const orgPrismaFactory_1 = require("./di/orgPrismaFactory");
const orgMiddleware_1 = require("./middlewares/orgMiddleware");
// Routes Import
const auth_2 = __importDefault(require("./routes/auth"));
const payment_1 = __importDefault(require("./routes/payment"));
const org_1 = __importDefault(require("./routes/org"));
const user_1 = __importDefault(require("./routes/user"));
const client_2 = __importDefault(require("./routes/client"));
const project_1 = __importDefault(require("./routes/project"));
const task_1 = __importDefault(require("./routes/task"));
const plan_1 = __importDefault(require("./routes/plan"));
const calendarEntryRoutes_1 = __importDefault(require("./routes/calendarEntryRoutes"));
const calendarEventsRoutes_1 = __importDefault(require("./routes/calendarEventsRoutes"));
const billing_1 = __importDefault(require("./routes/billing"));
const notification_1 = __importDefault(require("./routes/notification"));
const chat_1 = __importDefault(require("./routes/chat"));
const pincode_1 = __importDefault(require("./routes/pincode"));
const leave_1 = __importDefault(require("./routes/leave"));
const license_1 = __importDefault(require("./routes/license"));
const integrations_1 = __importDefault(require("./routes/integrations"));
const uploadRoutes_1 = __importDefault(require("./routes/uploadRoutes"));
const report_1 = __importDefault(require("./routes/report"));
const department_1 = __importDefault(require("./routes/department"));
// import taskOccurrenceRoutes from "./routes/taskOccurrence";
const documentRoutes_1 = __importDefault(require("./routes/documentRoutes"));
const wallet_1 = __importDefault(require("./routes/wallet"));
const clientGroup_1 = __importDefault(require("./routes/clientGroup"));
const invoice_1 = __importDefault(require("./routes/invoice"));
const clientPortal_1 = __importDefault(require("./routes/clientPortal"));
const documentRequest_1 = __importDefault(require("./routes/documentRequest"));
const superAdmin_1 = __importDefault(require("./routes/superAdmin"));
const inbox_1 = __importDefault(require("./routes/inbox"));
const auditLog_1 = __importDefault(require("./routes/auditLog"));
const auditMiddleware_1 = require("./middlewares/auditMiddleware");
// Jobs / other middlewares
require("./jobs/cleanup");
require("./jobs/cronMailer");
const dailyReportMailer_1 = require("./jobs/dailyReportMailer");
const subscriptionExpiryCron_1 = require("./jobs/subscriptionExpiryCron");
const inboxSyncCron_1 = require("./jobs/inboxSyncCron");
// import { startLicenseMailer } from "./jobs/licenseMailer";
const gstSyncWorker_1 = require("./workers/gstSyncWorker");
const subscription_1 = require("./middlewares/subscription");
dotenv_1.default.config();
const app = (0, express_1.default)();
app.disable("x-powered-by");
// ---------- Security Headers ----------
app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (process.env.NODE_ENV === "production") {
        res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
});
// ---------- CORS ----------
const allowedOrigins = process.env.WEB_ORIGIN?.split(",").map((o) => o.trim()) ?? ["http://localhost:5173", "https://portal.taskbizz.com"];
const corsOptions = {
    origin: allowedOrigins,
    credentials: true,
    optionsSuccessStatus: 200,
    allowedHeaders: ["Content-Type", "Authorization", "Cache-Control"],
};
// Apply normal CORS middleware
app.use((0, cors_1.default)(corsOptions));
app.use(express_1.default.json());
app.use((0, cookie_parser_1.default)());
// ---------- Manual catch-all for OPTIONS (Express 5 safe) ----------
app.use((req, res, next) => {
    if (req.method === "OPTIONS") {
        const origin = req.headers.origin;
        if (origin && allowedOrigins.includes(origin)) {
            res.header("Access-Control-Allow-Origin", origin);
            res.header("Access-Control-Allow-Credentials", "true");
            res.header("Vary", "Origin");
        }
        res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, Cache-Control");
        res.header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
        return res.sendStatus(204);
    }
    next();
});
// ---------- HTTP + Socket ----------
const server = http_1.default.createServer(app);
const io = (0, socket_1.attachSocket)(server);
app.use((req, _res, next) => {
    req.io = io;
    next();
});
const corePrisma = global.__core_prisma__ ??
    new client_1.PrismaClient({
        log: ["warn", "error", "info"],
    });
if (process.env.NODE_ENV !== "production") {
    global.__core_prisma__ = corePrisma;
}
async function initPrismaAndFactories() {
    await corePrisma.$connect();
    (0, container_1.registerCorePrisma)(corePrisma);
    const orgFactory = (0, orgPrismaFactory_1.createOrgPrismaFactory)(corePrisma);
    (0, container_1.registerOrgPrismaFactory)(orgFactory);
    return { orgFactory };
}
// ---------- Health & root ----------
app.get("/", (_req, res) => {
    res.json({
        message: "TaskBizz API is running!",
        status: "success",
        version: "1.0.0",
        timestamp: new Date().toISOString(),
    });
});
app.get("/health", (_req, res) => {
    res.status(200).json({
        status: "healthy",
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
        memory: process.memoryUsage(),
    });
});
// ---------- Routes (public) ----------
app.use("/api/auth", auth_2.default);
app.use("/api/pincode", pincode_1.default);
app.use("/api/client-portal", clientPortal_1.default);
app.use("/api/super-admin", superAdmin_1.default);
// ---------- Auth + Subscription (protected) ----------
app.use(auth_1.authenticate);
app.use(orgMiddleware_1.orgMiddleware);
app.use(subscription_1.attachSubscriptionContext);
app.use(auditMiddleware_1.auditMiddleware);
// ---------- Routes (protected) ----------
app.use("/api/payment", payment_1.default);
app.use("/api/org", org_1.default);
app.use("/api/user", user_1.default);
app.use("/api/client", client_2.default);
app.use("/api/project", project_1.default);
app.use("/api/task", task_1.default);
app.use("/api/plan", plan_1.default);
app.use("/api/calendar/entries", calendarEntryRoutes_1.default);
app.use("/api/calendar/events", calendarEventsRoutes_1.default);
app.use("/api/billing", billing_1.default);
app.use("/api/notification", notification_1.default);
app.use("/api/chat", chat_1.default);
app.use("/api/leaves", leave_1.default);
app.use("/api/licenses", license_1.default);
app.use("/api/integrations", integrations_1.default);
app.use("/api/uploads", uploadRoutes_1.default);
app.use("/api/reports", report_1.default);
app.use("/api/departments", department_1.default);
// app.use("/api/task/occurrence", taskOccurrenceRoutes);
app.use("/api/documents", documentRoutes_1.default);
app.use("/api/wallet", wallet_1.default);
app.use("/api/client-groups", clientGroup_1.default);
app.use("/api/invoices", invoice_1.default);
app.use("/api/audit-logs", auditLog_1.default);
app.use("/api/document-requests", documentRequest_1.default);
app.use("/api/inbox", inbox_1.default);
// ---------- Start server & graceful shutdown ----------
const PORT = process.env.PORT || 8080;
initPrismaAndFactories()
    .then(({ orgFactory }) => {
    (0, dailyReportMailer_1.startDailyReportMailer)();
    (0, subscriptionExpiryCron_1.startSubscriptionExpiryCron)();
    (0, inboxSyncCron_1.startInboxSyncCron)();
    // startLicenseMailer();
    // GST sync worker starts strictly on-demand when a sync job is queued (0 startup Redis calls)
    server.listen(PORT, () => console.log(`Server running on port ${PORT} (pid=${process.pid})`));
    const shutdown = async () => {
        console.log("Shutting down server...");
        server.close();
        try {
            await (0, gstSyncWorker_1.stopGstSyncWorker)();
        }
        catch (e) {
            console.error("Error stopping gst sync worker", e);
        }
        try {
            await corePrisma.$disconnect();
        }
        catch (e) {
            console.error("Error disconnecting core prisma", e);
        }
        try {
            await orgFactory.disconnectAll();
        }
        catch (e) {
            console.error("Error disconnecting org clients", e);
        }
        setTimeout(() => process.exit(0), 200);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    process.on("uncaughtException", (err) => {
        console.error("uncaughtException:", err);
        shutdown();
    });
    process.on("unhandledRejection", (reason) => {
        console.error("unhandledRejection:", reason);
        process.exit(1);
    });
})
    .catch((err) => {
    console.error("Failed to initialize Prisma or factories:", err);
    process.exit(1);
});
