// src/workers/gstSyncWorker.ts
import { Worker, Queue } from "bullmq";
import pLimit from "p-limit";
import dayjs from "dayjs";
import { bullConnection } from "../utils/redisClient";
import { getOrgPrisma } from "../di/container";
import { isValidGSTIN } from "../utils/gstin";
import {
  fetchGstReturnsViaSandbox,
  deriveStatusFor,
} from "../services/gstinService";
import {
  normalizeViewReturns,
  normalizeFinancialYear,
  getPeriodsForFinancialYear,
} from "../utils/gstReturns";
import { notifyUsers } from "../utils/notify";
import { getSocketIO } from "../realtime/socket";

export const GST_SYNC_QUEUE_NAME = "gst-returns-sync";

export const gstSyncQueue = new Queue(GST_SYNC_QUEUE_NAME, bullConnection);

export type GstSyncJobData = {
  orgId: string;
  userId: string;
  financialYear: string;
};

export function startGstSyncWorker() {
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
      let succeeded = 0;
      let failed = 0;
      const failedClients: { name: string; gstin: string; reason: string }[] = [];

      const periods = getPeriodsForFinancialYear(financialYear);
      const forms = ["GSTR1", "GSTR3B"] as const;

      // Concurrency limit = 3 parallel requests
      const limit = pLimit(3);

      const tasks = validClients.map((client) =>
        limit(async () => {
          const gstin = client.gstNumber!.trim().toUpperCase();
          try {
            const raw = await fetchGstReturnsViaSandbox(gstin, financialYear);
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
                        provider: "sandbox",
                        raw: filed.arn ? { arn: filed.arn } : undefined,
                      },
                      update: {
                        status: "FILED",
                        filingDate: filed.filingDate,
                        provider: "sandbox",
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
          } catch (err: any) {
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
            await job.updateProgress(percent);

            // Broadcast real-time progress via Socket.io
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
    }
  );

  worker.on("failed", (job, err) => {
    console.error(`[gstSyncWorker] Job ${job?.id} failed:`, err);
  });

  return worker;
}
