import { Request, Response } from "express";
import { isValidGSTIN, panFromGSTIN } from "../utils/gstin";
import { getOrgPrisma } from "../di/container";
import {
  deriveStatusFor,
  fetchGstinDetailsViaJamku,
  fetchGstinDetailsViaGstinApi,
  fetchGstReturnsViaGstinApi
} from "../services/gstinService";
// import { fetchFynamicsViewReturns } from "../services/fynamicsGstReturns";
import dayjs from "dayjs";
import {
  getEFiledList,
  normalizeForm,
  normalizeViewReturns,
  normalizeFinancialYear,
} from "../utils/gstReturns";
import {
  getGstSyncQueue,
  ensureGstSyncWorkerRunning,
} from "../workers/gstSyncWorker";
import { WALLET_RATES, formatCredits, paiseToCredits } from "../config/walletRates";
import {
  deductWallet,
  refundWallet,
  getWalletBalance,
  InsufficientBalanceError,
} from "../services/walletService";

export { normalizeForm, normalizeViewReturns, normalizeFinancialYear };

/* ------------------ Helpers ------------------ */

async function resolveOrgPrisma(req: Request) {
  const maybe = (req as any).orgPrisma;
  if (maybe) return maybe;
  const orgId = (req.user as any)?.orgId;
  if (!orgId) throw new Error("Org ID required");
  return await getOrgPrisma(orgId);
}

function isValidPeriod(p: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
}


export const getGstinDetails = async (req: Request, res: Response) => {
  let deducted = false;
  let prisma: any = null;
  const gstinRaw = String(req.params.gstin || "")
    .toUpperCase()
    .trim();

  try {
    if (!isValidGSTIN(gstinRaw)) {
      return res.status(400).json({ message: "Invalid GSTIN format" });
    }
    if (!process.env.GSTINAPI_KEY && !process.env.RAPIDAPI_KEY) {
      return res.status(500).json({ message: "GST lookup key (GSTINAPI_KEY) not configured" });
    }

    try {
      prisma = await resolveOrgPrisma(req);
    } catch {
      // Org context optional
    }

    // Deduct wallet if org context is present
    if (prisma) {
      try {
        await deductWallet(prisma, {
          amountPaise: WALLET_RATES.GST_LOOKUP,
          service: "GST_LOOKUP",
          referenceId: gstinRaw,
          userId: (req.user as any)?.id,
          description: `GSTIN verification for ${gstinRaw}`,
          metadata: { gstin: gstinRaw },
        });
        deducted = true;
      } catch (walletErr: any) {
        if (
          walletErr instanceof InsufficientBalanceError ||
          walletErr?.name === "InsufficientBalanceError"
        ) {
          return res.status(402).json({
            ok: false,
            code: "INSUFFICIENT_WALLET_BALANCE",
            message: walletErr.message,
          });
        }
        throw walletErr;
      }
    }

    const data = process.env.GSTINAPI_KEY
      ? await fetchGstinDetailsViaGstinApi(gstinRaw)
      : await fetchGstinDetailsViaJamku(gstinRaw);

    const payload = {
      gstin: data.gstin,
      legalName: data.legalName ?? data.tradeName ?? null,
      tradeName: data.tradeName ?? null,
      pan: data.pan ?? panFromGSTIN(gstinRaw),
      status: data.status ?? null,
      registrationDate: data.registrationDate ?? null,
      address: data.address ?? null,
      pincode: data.pincode ?? null,
      stateName: data.stateName ?? null,
      stateCode: data.stateCode ?? null,
      city: data.city ?? null,
      source: data.source,
    };

    return res.json(payload);
  } catch (err: any) {
    if (deducted && prisma) {
      await refundWallet(prisma, {
        amountPaise: WALLET_RATES.GST_LOOKUP,
        referenceId: gstinRaw,
        reason: "Failed to fetch GSTIN details from upstream",
      }).catch((e) => console.error("Refund failed:", e));
    }
    console.error("getGstinDetails error:", err?.response?.data || err);
    return res.status(502).json({ message: "Failed to fetch GSTIN details" });
  }
};

/* ------------------ Fetch & Store Status ------------------ */

export const fetchReturnStatus = async (req: Request, res: Response) => {
  let deducted = false;
  let prisma: any = null;
  const { gstin, periods, forms } = req.body;

  try {
    if (!isValidGSTIN(gstin)) {
      return res.status(400).json({ message: "Invalid GSTIN" });
    }
    if (!Array.isArray(periods) || periods.length === 0 || !Array.isArray(forms) || forms.length === 0) {
      return res.status(400).json({ message: "periods[] and forms[] are required" });
    }
    if (!process.env.GSTINAPI_KEY) {
      return res
        .status(500)
        .json({ message: "GST return provider key (GSTINAPI_KEY) not configured" });
    }

    prisma = await resolveOrgPrisma(req);

    // Deduct wallet for return check
    try {
      await deductWallet(prisma, {
        amountPaise: WALLET_RATES.GST_RETURNS_FETCH,
        service: "GST_RETURNS_FETCH",
        referenceId: gstin,
        userId: (req.user as any)?.id,
        description: `GST Returns check for ${gstin}`,
        metadata: { gstin, periods, forms },
      });
      deducted = true;
    } catch (walletErr: any) {
      if (
        walletErr instanceof InsufficientBalanceError ||
        walletErr?.name === "InsufficientBalanceError"
      ) {
        return res.status(402).json({
          ok: false,
          code: "INSUFFICIENT_WALLET_BALANCE",
          message: walletErr.message,
        });
      }
      throw walletErr;
    }

    // 1️⃣ Determine FYs needed
    const fys = new Set<string>();
    for (const p of periods) {
      const [y, m] = p.split("-").map(Number);
      const fy =
        m >= 4
          ? `${y}-${String(y + 1).slice(2)}`
          : `${y - 1}-${String(y).slice(2)}`;

      fys.add(fy);
    }

    // 2️⃣ Fetch ONCE per FY
    const filedIndex = new Map<
      string,
      { filingDate: Date | null; arn?: string }
    >();

    const providerName = "gstinapi";

    for (const fy of fys) {
      const raw = await fetchGstReturnsViaGstinApi(gstin, fy);
      console.log("GST view returns raw:", raw);
      const rows = normalizeViewReturns(raw); // uses ret_prd / rtn_prd
      console.log("Normalized view returns:", rows);

      for (const r of rows) {
        filedIndex.set(`${r.period}|${r.form}`, {
          filingDate: r.filingDate,
          arn: r.arn,
        });
      }
    }

    // 3️⃣ Upsert safely
    for (const period of periods) {
      for (const form of forms) {
        const normForm = normalizeForm(form);
        const key = `${period}|${normForm}`;
        const filed = filedIndex.get(key);

        if (filed) {
          // ✅ FILED = IMMUTABLE
          await prisma.gstReturnStatus.upsert({
            where: { gstin_period_form: { gstin, period, form: normForm } },
            create: {
              gstin,
              period,
              form: normForm,
              status: "FILED",
              filingDate: filed.filingDate,
              provider: providerName,
              raw: { arn: filed.arn },
            },
            update: {
              status: "FILED",
              filingDate: filed.filingDate,
              provider: providerName,
            },
          });
        } else {
          // derive ONLY if not filed
          const { status } = deriveStatusFor(period, normForm as any, filedIndex);
          await prisma.gstReturnStatus.upsert({
            where: { gstin_period_form: { gstin, period, form: normForm } },
            create: {
              gstin,
              period,
              form: normForm,
              status,
              filingDate: null,
              provider: "derived",
              raw: null, // ✅ EXPLICIT
            },
            update: {
              status,
              provider: "derived",
            },
          });
        }
      }
    }

    return res.json({ ok: true });
  } catch (e: any) {
    if (deducted && prisma) {
      await refundWallet(prisma, {
        amountPaise: WALLET_RATES.GST_RETURNS_FETCH,
        referenceId: gstin,
        reason: "Failed to fetch GST returns from upstream",
      }).catch((err) => console.error("Refund failed:", err));
    }
    console.error(e);
    return res.status(500).json({ message: "Failed" });
  }
};


// ============================================
// DEBUG: Add logging middleware
// ============================================

// Add this temporarily to see what Fynamics returns
// export const debugFynamicsResponse = async (req: Request, res: Response) => {
//   const { gstin, period } = req.body;

//   try {
//     const gstr1 = await fetchGSTR1(gstin, period);
//     const gstr3b = await fetchGSTR3B(gstin, period);

//     return res.json({
//       gstr1Response: gstr1,
//       gstr3bResponse: gstr3b,
//       parsed: {
//         gstr1: parseFynamicsResponse(gstr1, "GSTR1"),
//         gstr3b: parseFynamicsResponse(gstr3b, "GSTR3B"),
//       },
//     });
//   } catch (e: any) {
//     return res.status(500).json({
//       error: e.message,
//       response: e?.response?.data,
//       status: e?.response?.status,
//     });
//   }
// };

/* ------------------ Read Cached Status ------------------ */

export const getGstReturnStatus = async (req: Request, res: Response) => {
  try {
    const gstin = String(req.params.gstin || "")
      .toUpperCase()
      .trim();
    if (!isValidGSTIN(gstin)) {
      return res.status(400).json({ message: "Invalid GSTIN format" });
    }

    const prisma = await resolveOrgPrisma(req);
    const { from, to } = req.query as { from?: string; to?: string };

    const where: any = { gstin };
    if (from && to) where.period = { gte: from, lte: to };

    const rows = await prisma.gstReturnStatus.findMany({
      where,
      orderBy: [{ period: "asc" }, { form: "asc" }],
    });

    return res.json({ gstin, items: rows });
  } catch (e: any) {
    return res
      .status(500)
      .json({ message: e?.message ?? "Failed to read statuses" });
  }
};

/* ------------------ Latest Filed (Batch) ------------------ */

export const getLatestBatch = async (req: Request, res: Response) => {
  try {
    const raw = (req.body?.gstins ?? []) as string[];
    const gstins = raw
      .map((g) =>
        String(g || "")
          .toUpperCase()
          .trim()
      )
      .filter(isValidGSTIN);

    if (!gstins.length) {
      return res.status(400).json({ message: "Provide gstins[]" });
    }

    const prisma = await resolveOrgPrisma(req);

    const rows = await prisma.gstReturnStatus.findMany({
      where: {
        gstin: { in: gstins },
        status: "FILED",
      },
      select: { gstin: true, period: true, form: true },
    });

    const latestMap = new Map<string, { GSTR1?: string; GSTR3B?: string }>();
    for (const g of gstins) latestMap.set(g, {});

    for (const r of rows) {
      const entry = latestMap.get(r.gstin)!;
      if (r.form === "GSTR1") {
        if (!entry.GSTR1 || r.period > entry.GSTR1) entry.GSTR1 = r.period;
      } else if (r.form === "GSTR3B") {
        if (!entry.GSTR3B || r.period > entry.GSTR3B) entry.GSTR3B = r.period;
      }
    }

    return res.json({ latestByGstin: Object.fromEntries(latestMap) });
  } catch (e: any) {
    console.error("getLatestBatch error:", e?.response?.data || e);
    return res.status(500).json({ message: e?.message ?? "Batch failed" });
  }
};

/* ------------------ Bulk Sync All Clients GST Returns ------------------ */

export const syncAllClientsGstReturns = async (req: Request, res: Response) => {
  try {
    const orgId = (req.user as any)?.orgId;
    const userId = (req.user as any)?.id;

    if (!orgId) {
      return res.status(400).json({ ok: false, message: "Organization ID required" });
    }
    if (!userId) {
      return res.status(401).json({ ok: false, message: "User not authenticated" });
    }

    const prisma = await resolveOrgPrisma(req);

    // Fetch active clients with GSTIN
    const clients = await prisma.client.findMany({
      where: {
        status: "ACTIVE",
        gstNumber: { not: null },
      },
      select: { id: true, name: true, gstNumber: true },
    });

    const validClients = clients.filter(
      (c: any) => c.gstNumber && isValidGSTIN(c.gstNumber.trim().toUpperCase())
    );

    if (validClients.length === 0) {
      return res.status(400).json({
        ok: false,
        message: "No active clients with a valid GSTIN found to sync.",
      });
    }

    // Check if an existing sync job is active or waiting
    const queue = getGstSyncQueue();
    const existingJob = await queue.getJob(`gst-sync-${orgId}`);
    if (existingJob) {
      const state = await existingJob.getState();
      if (state === "active" || state === "waiting" || state === "delayed") {
        return res.status(409).json({
          ok: false,
          message: "A GST returns sync is already in progress for your organization.",
          jobId: existingJob.id,
          status: state,
          progress: existingJob.progress || 0,
        });
      } else {
        // Job finished or failed earlier, remove so we can queue a clean new one
        await existingJob.remove();
      }
    }

    // Check wallet balance upfront for all clients
    const requiredPaise = validClients.length * WALLET_RATES.GST_BULK_SYNC_PER_CLIENT;
    const currentBalance = await getWalletBalance(prisma);
    if (currentBalance.balancePaise < requiredPaise) {
      return res.status(402).json({
        ok: false,
        code: "INSUFFICIENT_WALLET_BALANCE",
        message: `Insufficient wallet credits to sync ${validClients.length} client(s). Required: ${formatCredits(requiredPaise)}, Available: ${formatCredits(currentBalance.balancePaise)}. Please recharge your wallet.`,
        requiredCredits: paiseToCredits(requiredPaise),
        availableCredits: currentBalance.balanceCredits,
      });
    }

    const financialYear = normalizeFinancialYear(req.body?.financialYear);

    // Estimate time: ~1.5s per client (sequential with rate-limit pacing)
    const estimatedSeconds = Math.max(5, Math.ceil(validClients.length * 1.5));
    const estimatedTimeFormatted =
      estimatedSeconds >= 60
        ? `~${Math.ceil(estimatedSeconds / 60)} minute(s)`
        : `~${estimatedSeconds} seconds`;

    const job = await queue.add(
      "sync-org-gst-returns",
      {
        orgId,
        userId,
        financialYear,
      },
      {
        jobId: `gst-sync-${orgId}`,
        removeOnComplete: 100,
        removeOnFail: 100,
      }
    );

    // Spin up worker on-demand only when a job is queued
    ensureGstSyncWorkerRunning();

    return res.status(202).json({
      ok: true,
      message: `GST returns are fetching. Please check back in ${estimatedTimeFormatted}. You will receive a notification once complete.`,
      clientCount: validClients.length,
      estimatedSeconds,
      estimatedTimeFormatted,
      jobId: job.id,
      financialYear,
    });
  } catch (e: any) {
    console.error("syncAllClientsGstReturns error:", e?.response?.data || e);
    return res.status(500).json({
      ok: false,
      message: e?.message ?? "Failed to enqueue GST return sync",
    });
  }
};

/* ------------------ Check GST Sync Status ------------------ */

export const getGstSyncStatus = async (req: Request, res: Response) => {
  try {
    const orgId = (req.user as any)?.orgId;
    if (!orgId) {
      return res.status(400).json({ ok: false, message: "Organization ID required" });
    }

    const job = await getGstSyncQueue().getJob(`gst-sync-${orgId}`);
    if (!job) {
      return res.json({
        ok: true,
        hasJob: false,
        status: "idle",
      });
    }

    const state = await job.getState();
    const progress = job.progress || 0;
    const result = job.returnvalue || null;
    const failedReason = job.failedReason || null;

    return res.json({
      ok: true,
      hasJob: true,
      jobId: job.id,
      status: state,
      progress,
      result,
      failedReason,
    });
  } catch (e: any) {
    console.error("getGstSyncStatus error:", e);
    return res.status(500).json({
      ok: false,
      message: e?.message ?? "Failed to get sync status",
    });
  }
};

