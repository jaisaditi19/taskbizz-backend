"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.gstSyncQueue = exports.GST_SYNC_QUEUE_NAME = void 0;
exports.startGstSyncWorker = startGstSyncWorker;
// src/workers/gstSyncWorker.ts
const bullmq_1 = require("bullmq");
const p_limit_1 = __importDefault(require("p-limit"));
const redisClient_1 = require("../utils/redisClient");
const container_1 = require("../di/container");
const gstin_1 = require("../utils/gstin");
const gstinService_1 = require("../services/gstinService");
const gstReturns_1 = require("../utils/gstReturns");
const notify_1 = require("../utils/notify");
const socket_1 = require("../realtime/socket");
exports.GST_SYNC_QUEUE_NAME = "gst-returns-sync";
exports.gstSyncQueue = new bullmq_1.Queue(exports.GST_SYNC_QUEUE_NAME, redisClient_1.bullConnection);
function startGstSyncWorker() {
    const worker = new bullmq_1.Worker(exports.GST_SYNC_QUEUE_NAME, async (job) => {
        const { orgId, userId, financialYear } = job.data;
        console.log(`[gstSyncWorker] Starting GST return sync for org=${orgId}, user=${userId}, fy=${financialYear}`);
        const orgPrisma = await (0, container_1.getOrgPrisma)(orgId);
        // 1. Fetch active clients with GSTIN
        const clients = await orgPrisma.client.findMany({
            where: {
                status: "ACTIVE",
                gstNumber: { not: null },
            },
            select: { id: true, name: true, gstNumber: true },
        });
        const validClients = clients.filter((c) => c.gstNumber && (0, gstin_1.isValidGSTIN)(c.gstNumber.trim().toUpperCase()));
        const total = validClients.length;
        if (total === 0) {
            console.log(`[gstSyncWorker] No active clients with valid GST numbers found for org=${orgId}`);
            const io = (0, socket_1.getSocketIO)();
            if (io) {
                await (0, notify_1.notifyUsers)({
                    orgPrisma,
                    io,
                    orgId,
                    recipients: [userId],
                    payload: {
                        type: "GST_RETURNS_SYNCED",
                        title: "GST Returns Sync",
                        body: "No active clients with valid GST numbers were found to sync.",
                    },
                });
            }
            return { total: 0, succeeded: 0, failed: 0 };
        }
        console.log(`[gstSyncWorker] Syncing ${total} client(s) for org=${orgId}`);
        let completed = 0;
        let succeeded = 0;
        let failed = 0;
        const failedClients = [];
        const periods = (0, gstReturns_1.getPeriodsForFinancialYear)(financialYear);
        const forms = ["GSTR1", "GSTR3B"];
        // Concurrency limit = 3 parallel requests
        const limit = (0, p_limit_1.default)(3);
        const tasks = validClients.map((client) => limit(async () => {
            const gstin = client.gstNumber.trim().toUpperCase();
            try {
                const raw = await (0, gstinService_1.fetchGstReturnsViaSandbox)(gstin, financialYear);
                const rows = (0, gstReturns_1.normalizeViewReturns)(raw);
                const filedIndex = new Map();
                for (const r of rows) {
                    filedIndex.set(`${r.period}|${r.form}`, {
                        filingDate: r.filingDate,
                        arn: r.arn,
                    });
                }
                if (periods.length > 0) {
                    for (const period of periods) {
                        for (const form of forms) {
                            const key = `${period}|${form}`;
                            const filed = filedIndex.get(key);
                            if (filed) {
                                await orgPrisma.gstReturnStatus.upsert({
                                    where: {
                                        gstin_period_form: {
                                            gstin,
                                            period,
                                            form,
                                        },
                                    },
                                    create: {
                                        gstin,
                                        period,
                                        form,
                                        status: "FILED",
                                        filingDate: filed.filingDate,
                                        provider: "sandbox",
                                        raw: filed.arn ? { arn: filed.arn } : undefined,
                                    },
                                    update: {
                                        status: "FILED",
                                        filingDate: filed.filingDate,
                                        provider: "sandbox",
                                    },
                                });
                            }
                            else {
                                const { status } = (0, gstinService_1.deriveStatusFor)(period, form, filedIndex);
                                await orgPrisma.gstReturnStatus.upsert({
                                    where: {
                                        gstin_period_form: {
                                            gstin,
                                            period,
                                            form,
                                        },
                                    },
                                    create: {
                                        gstin,
                                        period,
                                        form,
                                        status,
                                        filingDate: null,
                                        provider: "derived",
                                    },
                                    update: {
                                        status,
                                        provider: "derived",
                                    },
                                });
                            }
                        }
                    }
                }
                else {
                    // Fallback: upsert raw filed rows if periods could not be calculated
                    for (const r of rows) {
                        await orgPrisma.gstReturnStatus.upsert({
                            where: {
                                gstin_period_form: {
                                    gstin,
                                    period: r.period,
                                    form: r.form,
                                },
                            },
                            create: {
                                gstin,
                                period: r.period,
                                form: r.form,
                                status: "FILED",
                                filingDate: r.filingDate,
                                provider: "sandbox",
                                raw: r.arn ? { arn: r.arn } : undefined,
                            },
                            update: {
                                status: "FILED",
                                filingDate: r.filingDate,
                                provider: "sandbox",
                            },
                        });
                    }
                }
                succeeded++;
            }
            catch (err) {
                console.error(`[gstSyncWorker] Error syncing GSTIN=${gstin} (${client.name}):`, err?.response?.data || err.message);
                failed++;
                failedClients.push({
                    name: client.name,
                    gstin,
                    reason: err?.response?.data?.message || err.message,
                });
            }
            finally {
                completed++;
                const percent = Math.round((completed / total) * 100);
                await job.updateProgress(percent);
                // Broadcast real-time progress via Socket.io
                const io = (0, socket_1.getSocketIO)();
                if (io) {
                    io.to(`org:${orgId}`).emit("gst:sync:progress", {
                        orgId,
                        total,
                        completed,
                        percent,
                    });
                }
            }
        }));
        await Promise.all(tasks);
        console.log(`[gstSyncWorker] Sync completed for org=${orgId}: ${succeeded} succeeded, ${failed} failed`);
        // Shoot completion notification to the user
        const io = (0, socket_1.getSocketIO)();
        const title = "GST Returns Fetched";
        const body = failed === 0
            ? `GST return statuses successfully fetched for all ${succeeded} client(s).`
            : `GST returns sync finished: ${succeeded} succeeded, ${failed} failed (out of ${total} clients).`;
        if (io) {
            await (0, notify_1.notifyUsers)({
                orgPrisma,
                io,
                orgId,
                recipients: [userId],
                payload: {
                    type: "GST_RETURNS_SYNCED",
                    title,
                    body,
                },
            });
            // Broadcast completion event to the org room so frontend can auto-refresh
            io.to(`org:${orgId}`).emit("gst:sync:completed", {
                orgId,
                total,
                succeeded,
                failed,
            });
        }
        else {
            await orgPrisma.notification.createMany({
                data: [
                    {
                        recipientId: String(userId),
                        type: "GST_RETURNS_SYNCED",
                        title,
                        body,
                    },
                ],
            });
        }
        return { total, succeeded, failed, failedClients };
    }, {
        ...redisClient_1.bullConnection,
        concurrency: 2,
    });
    worker.on("failed", (job, err) => {
        console.error(`[gstSyncWorker] Job ${job?.id} failed:`, err);
    });
    return worker;
}
