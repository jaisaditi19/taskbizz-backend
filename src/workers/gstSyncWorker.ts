// src/workers/gstSyncWorker.ts
import { Worker, Queue } from "bullmq";
import pLimit from "p-limit";
import dayjs from "dayjs";
import { bullConnection } from "../utils/redisClient";
import { getOrgPrisma } from "../di/container";
import { isValidGSTIN } from "../utils/gstin";
import {
  fetchGstReturnsViaGstinApi,
  deriveStatusFor,
} from "../services/gstinService";
import {
  normalizeViewReturns,
  normalizeFinancialYear,
  getPeriodsForFinancialYear,
} from "../utils/gstReturns";
import { notifyUsers } from "../utils/notify";
import { getSocketIO } from "../realtime/socket";
import { WALLET_RATES } from "../config/walletRates";
import { deductWallet, refundWallet } from "../services/walletService";

export const GST_SYNC_QUEUE_NAME = "gst-returns-sync";

let _queue: Queue | null = null;
export function getGstSyncQueue(): Queue {
  if (!_queue) {
    _queue = new Queue(GST_SYNC_QUEUE_NAME, bullConnection);
  }
  return _queue;
}

export type GstSyncJobData = {
  orgId: string;
  userId: string;
  financialYear: string;
};

let activeWorker: Worker | null = null;
let idleCloseTimer: NodeJS.Timeout | null = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SYNC_DELAY_MS = Number(process.env.GSTINAPI_SYNC_DELAY_MS ?? 1200);

async function fetchReturnsWithRetry(
  gstin: string,
  financialYear: string,
  maxRetries = 2
): Promise<any> {
  let attempt = 0;
  while (true) {
    try {
      return await fetchGstReturnsViaGstinApi(gstin, financialYear);
    } catch (err: any) {
      const status = err?.response?.status;
      const msg = String(
        err?.response?.data?.error || err?.response?.data?.message || err?.message || ""
      ).toLowerCase();
      const isRateLimit = status === 429 || msg.includes("rate limit");

      if (isRateLimit && attempt < maxRetries) {
        attempt++;
        const retryAfterSec = Number(err?.response?.headers?.["retry-after"]);
        const resetSec = Number(err?.response?.headers?.["ratelimit-reset"]);
        const waitMs =
          !isNaN(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000, 65_000)
            : !isNaN(resetSec) && resetSec > 0 && resetSec <= 65
            ? resetSec * 1000
            : attempt * 6000;
        console.warn(
          `[gstSyncWorker] Rate limited for GSTIN=${gstin}, retrying in ${waitMs}ms (attempt ${attempt}/${maxRetries})`
        );
        await sleep(waitMs);
        continue;
      }
      throw err;
    }
  }
}

function scheduleIdleShutdown() {
  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
  }
  // Grace period before closing so consecutive jobs don't thrash connections
  idleCloseTimer = setTimeout(async () => {
    idleCloseTimer = null;
    if (!activeWorker) return;

    try {
      const counts = await getGstSyncQueue().getJobCounts("waiting", "active", "delayed");
      const remaining =
        (counts.waiting || 0) + (counts.active || 0) + (counts.delayed || 0);

      if (remaining === 0 && activeWorker) {
        const workerToClose = activeWorker;
        activeWorker = null;
        await workerToClose.close();
        console.log("[gstSyncWorker] Queue drained; worker closed to save Redis calls.");
      }
    } catch (err) {
      console.error("[gstSyncWorker] Error checking queue counts on idle:", err);
    }
  }, 5000);
}

/**
 * Starts the BullMQ worker ONLY when needed.
 * Automatically closes itself once all queued jobs finish.
 */
export function ensureGstSyncWorkerRunning(): Worker {
  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }

  if (activeWorker) {
    return activeWorker;
  }

  console.log("[gstSyncWorker] Starting on-demand worker...");
  const worker = new Worker(
    GST_SYNC_QUEUE_NAME,
    async (job) => {
      const { orgId, userId, financialYear } = job.data as GstSyncJobData;
      console.log(
        `[gstSyncWorker] Starting GST return sync for org=${orgId}, user=${userId}, fy=${financialYear}`
      );

      const orgPrisma = await getOrgPrisma(orgId);

      // 1. Fetch active clients with GSTIN
      const clients = await orgPrisma.client.findMany({
        where: {
          status: "ACTIVE",
          gstNumber: { not: null },
        },
        select: { id: true, name: true, gstNumber: true },
      });

      const validClients = clients.filter(
        (c) => c.gstNumber && isValidGSTIN(c.gstNumber.trim().toUpperCase())
      );

      const total = validClients.length;
      if (total === 0) {
        console.log(
          `[gstSyncWorker] No active clients with valid GST numbers found for org=${orgId}`
        );
        const io = getSocketIO();
        if (io) {
          await notifyUsers({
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
      let lastReportedProgress = 0;
      let succeeded = 0;
      let failed = 0;
      const failedClients: { name: string; gstin: string; reason: string }[] = [];

      const periods = getPeriodsForFinancialYear(financialYear);
      const forms = ["GSTR1", "GSTR3B"] as const;

      // Sequential execution with gentle delay to respect gstinapi.in rate limits
      const limit = pLimit(1);

      const tasks = validClients.map((client, idx) =>
        limit(async () => {
          if (idx > 0 && SYNC_DELAY_MS > 0) {
            await sleep(SYNC_DELAY_MS);
          }
          const gstin = client.gstNumber!.trim().toUpperCase();
          let deducted = false;
          try {
            // Deduct wallet per client sync
            await deductWallet(orgPrisma, {
              amountPaise: WALLET_RATES.GST_BULK_SYNC_PER_CLIENT,
              service: "GST_BULK_SYNC",
              clientId: client.id,
              userId,
              referenceId: gstin,
              description: `Bulk GST return sync for ${client.name} (${gstin})`,
              metadata: { gstin, clientName: client.name, financialYear },
            });
            deducted = true;

            const raw = await fetchReturnsWithRetry(gstin, financialYear);
            const rows = normalizeViewReturns(raw);

            const filedIndex = new Map<
              string,
              { filingDate: Date | null; arn?: string }
            >();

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
                        provider: "gstinapi",
                        raw: filed.arn ? { arn: filed.arn } : undefined,
                      },
                      update: {
                        status: "FILED",
                        filingDate: filed.filingDate,
                        provider: "gstinapi",
                      },
                    });
                  } else {
                    const { status } = deriveStatusFor(period, form, filedIndex);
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
            } else {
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
                    provider: "gstinapi",
                    raw: r.arn ? { arn: r.arn } : undefined,
                  },
                  update: {
                    status: "FILED",
                    filingDate: r.filingDate,
                    provider: "gstinapi",
                  },
                });
              }
            }

            succeeded++;
          } catch (err: any) {
            if (deducted) {
              await refundWallet(orgPrisma, {
                amountPaise: WALLET_RATES.GST_BULK_SYNC_PER_CLIENT,
                referenceId: gstin,
                reason: `Bulk GST sync failed for ${client.name}: ${
                  err?.response?.data?.error || err?.response?.data?.message || err.message
                }`,
                metadata: { gstin, clientName: client.name, financialYear },
              }).catch((refundErr) =>
                console.error(
                  `[gstSyncWorker] Failed to refund wallet for GSTIN=${gstin}:`,
                  refundErr
                )
              );
            }
            console.error(
              `[gstSyncWorker] Error syncing GSTIN=${gstin} (${client.name}):`,
              err?.response?.data || err.message
            );
            failed++;
            failedClients.push({
              name: client.name,
              gstin,
              reason: err?.response?.data?.message || err.message,
            });
          } finally {
            completed++;
            const percent = Math.round((completed / total) * 100);

            // Throttle Redis progress writes (every 10% or at 100%) to minimize Redis calls
            if (percent === 100 || percent - lastReportedProgress >= 10) {
              lastReportedProgress = percent;
              await job.updateProgress(percent);
            }

            // Broadcast real-time progress via Socket.io (zero Redis calls)
            const io = getSocketIO();
            if (io) {
              io.to(`org:${orgId}`).emit("gst:sync:progress", {
                orgId,
                total,
                completed,
                percent,
              });
            }
          }
        })
      );

      await Promise.all(tasks);

      console.log(
        `[gstSyncWorker] Sync completed for org=${orgId}: ${succeeded} succeeded, ${failed} failed`
      );

      // Shoot completion notification to the user
      const io = getSocketIO();
      const title = "GST Returns Fetched";
      const body =
        failed === 0
          ? `GST return statuses successfully fetched for all ${succeeded} client(s).`
          : `GST returns sync finished: ${succeeded} succeeded, ${failed} failed (out of ${total} clients).`;

      if (io) {
        await notifyUsers({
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
      } else {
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
    },
    {
      ...bullConnection,
      concurrency: 2,
      // Minimize Redis polling while active
      stalledInterval: 60_000,
      drainDelay: 5000,
    }
  );

  worker.on("drained", () => {
    scheduleIdleShutdown();
  });

  worker.on("completed", () => {
    scheduleIdleShutdown();
  });

  worker.on("failed", (job, err) => {
    console.error(`[gstSyncWorker] Job ${job?.id} failed:`, err);
    scheduleIdleShutdown();
  });

  worker.on("error", (err) => {
    console.error("[gstSyncWorker] Worker error:", err);
  });

  activeWorker = worker;
  return worker;
}

// Keep backward-compatible alias if anything imports startGstSyncWorker
export const startGstSyncWorker = ensureGstSyncWorkerRunning;

/**
 * On server boot, check once if there are leftover jobs from a previous run.
 * If the queue is empty, do NOT start the worker (0 idle Redis polling).
 */
export async function initGstSyncWorkerIfNeeded(): Promise<void> {
  try {
    const counts = await getGstSyncQueue().getJobCounts("waiting", "active", "delayed");
    const pending =
      (counts.waiting || 0) + (counts.active || 0) + (counts.delayed || 0);

    if (pending > 0) {
      console.log(
        `[gstSyncWorker] Found ${pending} pending job(s) at startup; starting worker.`
      );
      ensureGstSyncWorkerRunning();
    } else {
      console.log(
        "[gstSyncWorker] No pending GST sync jobs at startup; worker stays asleep (0 Redis polling)."
      );
    }
  } catch (err) {
    console.error("[gstSyncWorker] Failed startup queue check:", err);
  }
}

export async function stopGstSyncWorker(): Promise<void> {
  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }
  if (activeWorker) {
    const w = activeWorker;
    activeWorker = null;
    await w.close();
  }
  if (_queue) {
    const q = _queue;
    _queue = null;
    await q.close();
  }
}
