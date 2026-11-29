import { Request, Response } from "express";
import { isValidGSTIN, panFromGSTIN } from "../utils/gstin";
import { getOrgPrisma } from "../di/container";
import {
  deriveStatusFor,
  fetchGstinDetailsViaJamku,
  fetchGstinDetailsViaSandbox,
  fetchGstReturnsViaSandbox
} from "../services/gstinService";
// import { fetchFynamicsViewReturns } from "../services/fynamicsGstReturns";
import dayjs from "dayjs";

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

function getEFiledList(payload: any): any[] {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.EFiledlist)) return payload.EFiledlist;
  if (Array.isArray(payload.data?.data?.EFiledlist)) return payload.data.data.EFiledlist;
  if (Array.isArray(payload.data?.EFiledlist)) return payload.data.EFiledlist;
  if (Array.isArray(payload.data?.data)) return payload.data.data;
  if (Array.isArray(payload.data)) return payload.data;
  return [];
}

function normalizeForm(f: string): string {
  return String(f || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
}

function normalizeViewReturns(payload: any) {
  const out = [];
  const list = getEFiledList(payload);

  for (const r of list) {
    const rawPrd = String(r.ret_prd || r.rtn_prd || "");
    if (!rawPrd) continue;
    const s = rawPrd.padStart(6, "0");
    const mm = s.slice(0, 2);
    const yyyy = s.slice(2);

    const rawForm = String(r.rtntype || r.ret_typ || r.form || "");
    const form = normalizeForm(rawForm);
    const filingDate = r.dof
      ? dayjs(r.dof, ["DD-MM-YYYY", "YYYY-MM-DD", "DD/MM/YYYY"]).toDate()
      : null;

    out.push({
      period: `${yyyy}-${mm}`,
      form,
      filingDate,
      arn: r.arn ?? null,
    });
  }
  return out;
}


export const getGstinDetails = async (req: Request, res: Response) => {
  try {
    const gstinRaw = String(req.params.gstin || "")
      .toUpperCase()
      .trim();
    if (!isValidGSTIN(gstinRaw)) {
      return res.status(400).json({ message: "Invalid GSTIN format" });
    }
    if (!process.env.SANDBOX_API_KEY && !process.env.RAPIDAPI_KEY) {
      return res.status(500).json({ message: "GST lookup key not configured" });
    }

    const data = process.env.SANDBOX_API_KEY
      ? await fetchGstinDetailsViaSandbox(gstinRaw)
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
    console.error("getGstinDetails error:", err?.response?.data || err);
    return res.status(502).json({ message: "Failed to fetch GSTIN details" });
  }
};

/* ------------------ Fetch & Store Status ------------------ */

export const fetchReturnStatus = async (req: Request, res: Response) => {
  try {
    const { gstin, periods, forms } = req.body;
    if (!isValidGSTIN(gstin)) {
      return res.status(400).json({ message: "Invalid GSTIN" });
    }

    const prisma = await resolveOrgPrisma(req);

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

    if (!process.env.SANDBOX_API_KEY) {
      return res
        .status(500)
        .json({ message: "GST return provider key (SANDBOX_API_KEY) not configured" });
    }

    const providerName = "sandbox";

    for (const fy of fys) {
      const raw = await fetchGstReturnsViaSandbox(gstin, fy);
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
