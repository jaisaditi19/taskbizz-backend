"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getLatestBatch = exports.getGstReturnStatus = exports.fetchReturnStatus = exports.getGstinDetails = void 0;
const gstin_1 = require("../utils/gstin");
const container_1 = require("../di/container");
const gstinService_1 = require("../services/gstinService");
// import { fetchFynamicsViewReturns } from "../services/fynamicsGstReturns";
const dayjs_1 = __importDefault(require("dayjs"));
/* ------------------ Helpers ------------------ */
async function resolveOrgPrisma(req) {
    const maybe = req.orgPrisma;
    if (maybe)
        return maybe;
    const orgId = req.user?.orgId;
    if (!orgId)
        throw new Error("Org ID required");
    return await (0, container_1.getOrgPrisma)(orgId);
}
function isValidPeriod(p) {
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
}
function getEFiledList(payload) {
    if (!payload)
        return [];
    if (Array.isArray(payload))
        return payload;
    if (Array.isArray(payload.EFiledlist))
        return payload.EFiledlist;
    if (Array.isArray(payload.data?.data?.EFiledlist))
        return payload.data.data.EFiledlist;
    if (Array.isArray(payload.data?.EFiledlist))
        return payload.data.EFiledlist;
    if (Array.isArray(payload.data?.data))
        return payload.data.data;
    if (Array.isArray(payload.data))
        return payload.data;
    return [];
}
function normalizeForm(f) {
    return String(f || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
}
function normalizeViewReturns(payload) {
    const out = [];
    const list = getEFiledList(payload);
    for (const r of list) {
        const rawPrd = String(r.ret_prd || r.rtn_prd || "");
        if (!rawPrd)
            continue;
        const s = rawPrd.padStart(6, "0");
        const mm = s.slice(0, 2);
        const yyyy = s.slice(2);
        const rawForm = String(r.rtntype || r.ret_typ || r.form || "");
        const form = normalizeForm(rawForm);
        const filingDate = r.dof
            ? (0, dayjs_1.default)(r.dof, ["DD-MM-YYYY", "YYYY-MM-DD", "DD/MM/YYYY"]).toDate()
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
const getGstinDetails = async (req, res) => {
    try {
        const gstinRaw = String(req.params.gstin || "")
            .toUpperCase()
            .trim();
        if (!(0, gstin_1.isValidGSTIN)(gstinRaw)) {
            return res.status(400).json({ message: "Invalid GSTIN format" });
        }
        if (!process.env.SANDBOX_API_KEY && !process.env.RAPIDAPI_KEY) {
            return res.status(500).json({ message: "GST lookup key not configured" });
        }
        const data = process.env.SANDBOX_API_KEY
            ? await (0, gstinService_1.fetchGstinDetailsViaSandbox)(gstinRaw)
            : await (0, gstinService_1.fetchGstinDetailsViaJamku)(gstinRaw);
        const payload = {
            gstin: data.gstin,
            legalName: data.legalName ?? data.tradeName ?? null,
            tradeName: data.tradeName ?? null,
            pan: data.pan ?? (0, gstin_1.panFromGSTIN)(gstinRaw),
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
    }
    catch (err) {
        console.error("getGstinDetails error:", err?.response?.data || err);
        return res.status(502).json({ message: "Failed to fetch GSTIN details" });
    }
};
exports.getGstinDetails = getGstinDetails;
/* ------------------ Fetch & Store Status ------------------ */
const fetchReturnStatus = async (req, res) => {
    try {
        const { gstin, periods, forms } = req.body;
        if (!(0, gstin_1.isValidGSTIN)(gstin)) {
            return res.status(400).json({ message: "Invalid GSTIN" });
        }
        const prisma = await resolveOrgPrisma(req);
        // 1️⃣ Determine FYs needed
        const fys = new Set();
        for (const p of periods) {
            const [y, m] = p.split("-").map(Number);
            const fy = m >= 4
                ? `${y}-${String(y + 1).slice(2)}`
                : `${y - 1}-${String(y).slice(2)}`;
            fys.add(fy);
        }
        // 2️⃣ Fetch ONCE per FY
        const filedIndex = new Map();
        if (!process.env.SANDBOX_API_KEY) {
            return res
                .status(500)
                .json({ message: "GST return provider key (SANDBOX_API_KEY) not configured" });
        }
        const providerName = "sandbox";
        for (const fy of fys) {
            const raw = await (0, gstinService_1.fetchGstReturnsViaSandbox)(gstin, fy);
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
                }
                else {
                    // derive ONLY if not filed
                    const { status } = (0, gstinService_1.deriveStatusFor)(period, normForm, filedIndex);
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
    }
    catch (e) {
        console.error(e);
        return res.status(500).json({ message: "Failed" });
    }
};
exports.fetchReturnStatus = fetchReturnStatus;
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
const getGstReturnStatus = async (req, res) => {
    try {
        const gstin = String(req.params.gstin || "")
            .toUpperCase()
            .trim();
        if (!(0, gstin_1.isValidGSTIN)(gstin)) {
            return res.status(400).json({ message: "Invalid GSTIN format" });
        }
        const prisma = await resolveOrgPrisma(req);
        const { from, to } = req.query;
        const where = { gstin };
        if (from && to)
            where.period = { gte: from, lte: to };
        const rows = await prisma.gstReturnStatus.findMany({
            where,
            orderBy: [{ period: "asc" }, { form: "asc" }],
        });
        return res.json({ gstin, items: rows });
    }
    catch (e) {
        return res
            .status(500)
            .json({ message: e?.message ?? "Failed to read statuses" });
    }
};
exports.getGstReturnStatus = getGstReturnStatus;
/* ------------------ Latest Filed (Batch) ------------------ */
const getLatestBatch = async (req, res) => {
    try {
        const raw = (req.body?.gstins ?? []);
        const gstins = raw
            .map((g) => String(g || "")
            .toUpperCase()
            .trim())
            .filter(gstin_1.isValidGSTIN);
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
        const latestMap = new Map();
        for (const g of gstins)
            latestMap.set(g, {});
        for (const r of rows) {
            const entry = latestMap.get(r.gstin);
            if (r.form === "GSTR1") {
                if (!entry.GSTR1 || r.period > entry.GSTR1)
                    entry.GSTR1 = r.period;
            }
            else if (r.form === "GSTR3B") {
                if (!entry.GSTR3B || r.period > entry.GSTR3B)
                    entry.GSTR3B = r.period;
            }
        }
        return res.json({ latestByGstin: Object.fromEntries(latestMap) });
    }
    catch (e) {
        console.error("getLatestBatch error:", e?.response?.data || e);
        return res.status(500).json({ message: e?.message ?? "Batch failed" });
    }
};
exports.getLatestBatch = getLatestBatch;
