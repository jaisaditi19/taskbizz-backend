// src/index.ts
import http from "http";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";
import { authenticate } from "./middlewares/auth";
import { attachSocket } from "./realtime/socket";

// DI & Prisma
import { PrismaClient } from "@prisma/client";
import { registerCorePrisma, registerOrgPrismaFactory } from "./di/container";
import { createOrgPrismaFactory } from "./di/orgPrismaFactory";
import { orgMiddleware } from "./middlewares/orgMiddleware";

// Routes Import
import authRoutes from "./routes/auth";
import paymentRoutes from "./routes/payment";
import organizationRoutes from "./routes/org";
import userRoutes from "./routes/user";
import clientRoutes from "./routes/client";
import projectRoutes from "./routes/project";
import taskRoutes from "./routes/task";
import planRoutes from "./routes/plan";
import calendarEntryRoutes from "./routes/calendarEntryRoutes";
import calendarEventsRoutes from "./routes/calendarEventsRoutes";
import billingRoutes from "./routes/billing";
import notificationRoutes from "./routes/notification";
import chatRoutes from "./routes/chat";
import pincodeRoute from "./routes/pincode";
import leaveRoutes from "./routes/leave";
import licenseRoutes from "./routes/license";
import integrationsRouter from "./routes/integrations";
import uploadRoutes from "./routes/uploadRoutes";
import reportRoutes from "./routes/report";
import deparmentRoutes from "./routes/department";
// import taskOccurrenceRoutes from "./routes/taskOccurrence";
import documentRoutes from "./routes/documentRoutes";
import walletRoutes from "./routes/wallet";
import clientGroupRoutes from "./routes/clientGroup";
import invoiceRoutes from "./routes/invoice";
import clientPortalRoutes from "./routes/clientPortal";
import documentRequestRoutes from "./routes/documentRequest";
import superAdminRoutes from "./routes/superAdmin";
import inboxRoutes from "./routes/inbox";
import auditLogRoutes from "./routes/auditLog";
import { auditMiddleware } from "./middlewares/auditMiddleware";

// Jobs / other middlewares
import "./jobs/cleanup";
import "./jobs/cronMailer";
import { startDailyReportMailer } from "./jobs/dailyReportMailer";
import { startSubscriptionExpiryCron } from "./jobs/subscriptionExpiryCron";
import { startInboxSyncCron } from "./jobs/inboxSyncCron";
// import { startLicenseMailer } from "./jobs/licenseMailer";
import {
  initGstSyncWorkerIfNeeded,
  stopGstSyncWorker,
} from "./workers/gstSyncWorker";

import { attachSubscriptionContext } from "./middlewares/subscription";

dotenv.config();
const app = express();
app.disable("x-powered-by");

// ---------- Security Headers ----------
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (process.env.NODE_ENV === "production") {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains"
    );
  }
  next();
});

// ---------- CORS ----------
const allowedOrigins = process.env.WEB_ORIGIN?.split(",").map((o) =>
  o.trim()
) ?? ["http://localhost:5173", "https://portal.taskbizz.com"];

const corsOptions = {
  origin: allowedOrigins,
  credentials: true,
  optionsSuccessStatus: 200,
  allowedHeaders: ["Content-Type", "Authorization", "Cache-Control"],
};

// Apply normal CORS middleware
app.use(cors(corsOptions));
app.use(express.json());
app.use(cookieParser());

// ---------- Manual catch-all for OPTIONS (Express 5 safe) ----------
app.use((req, res, next) => {
  if (req.method === "OPTIONS") {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
      res.header("Access-Control-Allow-Origin", origin);
      res.header("Access-Control-Allow-Credentials", "true");
      res.header("Vary", "Origin");
    }
    res.header(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, Cache-Control"
    );
    res.header(
      "Access-Control-Allow-Methods",
      "GET,POST,PUT,PATCH,DELETE,OPTIONS"
    );
    return res.sendStatus(204);
  }
  next();
});

// ---------- HTTP + Socket ----------
const server = http.createServer(app);
const io = attachSocket(server);

// expose io on req
declare global {
  namespace Express {
    interface Request {
      io: typeof io;
      orgPrisma?: any;
    }
  }
}
app.use((req, _res, next) => {
  req.io = io;
  next();
});

// ------------------- DI: Core Prisma + Org Factory -------------------
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  var __core_prisma__: PrismaClient | undefined;
}

const corePrisma =
  global.__core_prisma__ ??
  new PrismaClient({
    log: ["warn", "error", "info"],
  });

if (process.env.NODE_ENV !== "production") {
  global.__core_prisma__ = corePrisma;
}

async function initPrismaAndFactories() {
  await corePrisma.$connect();
  registerCorePrisma(corePrisma);
  const orgFactory = createOrgPrismaFactory(corePrisma);
  registerOrgPrismaFactory(orgFactory);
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
app.use("/api/auth", authRoutes);
app.use("/api/pincode", pincodeRoute);
app.use("/api/client-portal", clientPortalRoutes);
app.use("/api/super-admin", superAdminRoutes);

// ---------- Auth + Subscription (protected) ----------
app.use(authenticate);
app.use(orgMiddleware);
app.use(attachSubscriptionContext);
app.use(auditMiddleware);

// ---------- Routes (protected) ----------
app.use("/api/payment", paymentRoutes);
app.use("/api/org", organizationRoutes);
app.use("/api/user", userRoutes);
app.use("/api/client", clientRoutes);
app.use("/api/project", projectRoutes);
app.use("/api/task", taskRoutes);
app.use("/api/plan", planRoutes);
app.use("/api/calendar/entries", calendarEntryRoutes);
app.use("/api/calendar/events", calendarEventsRoutes);
app.use("/api/billing", billingRoutes);
app.use("/api/notification", notificationRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/leaves", leaveRoutes);
app.use("/api/licenses", licenseRoutes);
app.use("/api/integrations", integrationsRouter);
app.use("/api/uploads", uploadRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/departments", deparmentRoutes);
// app.use("/api/task/occurrence", taskOccurrenceRoutes);
app.use("/api/documents", documentRoutes);
app.use("/api/wallet", walletRoutes);
app.use("/api/client-groups", clientGroupRoutes);
app.use("/api/invoices", invoiceRoutes);
app.use("/api/audit-logs", auditLogRoutes);
app.use("/api/document-requests", documentRequestRoutes);
app.use("/api/inbox", inboxRoutes);

// ---------- Start server & graceful shutdown ----------
const PORT = process.env.PORT || 8080;

initPrismaAndFactories()
  .then(({ orgFactory }) => {
    startDailyReportMailer();

    startSubscriptionExpiryCron();
    startInboxSyncCron();
    // startLicenseMailer();
    // GST sync worker starts strictly on-demand when a sync job is queued (0 startup Redis calls)

    server.listen(PORT, () =>
      console.log(`Server running on port ${PORT} (pid=${process.pid})`)
    );

    const shutdown = async () => {
      console.log("Shutting down server...");
      server.close();

      try {
        await stopGstSyncWorker();
      } catch (e) {
        console.error("Error stopping gst sync worker", e);
      }

      try {
        await corePrisma.$disconnect();
      } catch (e) {
        console.error("Error disconnecting core prisma", e);
      }

      try {
        await orgFactory.disconnectAll();
      } catch (e) {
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
