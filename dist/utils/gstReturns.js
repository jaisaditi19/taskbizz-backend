"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getEFiledList = getEFiledList;
exports.normalizeForm = normalizeForm;
exports.normalizeViewReturns = normalizeViewReturns;
exports.normalizeFinancialYear = normalizeFinancialYear;
exports.getPeriodsForFinancialYear = getPeriodsForFinancialYear;
// src/utils/gstReturns.ts
const dayjs_1 = __importDefault(require("dayjs"));
const customParseFormat_1 = __importDefault(require("dayjs/plugin/customParseFormat"));
dayjs_1.default.extend(customParseFormat_1.default);
function getEFiledList(payload) {
    if (!payload)
        return [];
    if (Array.isArray(payload))
        return payload;
    if (Array.isArray(payload.returns))
        return payload.returns;
    if (Array.isArray(payload.data?.returns))
        return payload.data.returns;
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
        const statusRaw = String(r.status || "").trim().toLowerCase();
        if (statusRaw && (statusRaw === "not filed" || statusRaw === "unfiled")) {
            continue;
        }
        const rawPrd = String(r.ret_prd || r.rtn_prd || r.return_period || r.tax_period || r.period || "").trim();
        if (!rawPrd)
            continue;
        let period;
        if (/^\d{4}-\d{2}$/.test(rawPrd)) {
            period = rawPrd;
        }
        else {
            const s = rawPrd.padStart(6, "0");
            const mm = s.slice(0, 2);
            const yyyy = s.slice(2);
            period = `${yyyy}-${mm}`;
        }
        const rawForm = String(r.rtntype || r.ret_typ || r.return_type || r.form || r.type || "");
        const form = normalizeForm(rawForm);
        const rawDate = r.dof || r.date_of_filing || r.filing_date || r.filed_date;
        const filingDate = rawDate
            ? (0, dayjs_1.default)(rawDate, ["DD-MM-YYYY", "YYYY-MM-DD", "DD/MM/YYYY"]).toDate()
            : null;
        out.push({
            period,
            form,
            filingDate: filingDate && !isNaN(filingDate.getTime()) ? filingDate : null,
            arn: r.arn ? String(r.arn) : undefined,
        });
    }
    return out;
}
/**
 * Normalizes financial year to "YYYY-YY" format (e.g. "2025-26") as expected by gstinapi.in.
 */
function normalizeFinancialYear(fy) {
    if (!fy) {
        const now = (0, dayjs_1.default)();
        const currentYear = now.month() >= 3 ? now.year() : now.year() - 1;
        const nextYear = (currentYear + 1).toString().slice(-2);
        return `${currentYear}-${nextYear}`;
    }
    let s = fy.trim().replace(/^FY\s*/i, "");
    const parts = s.split("-");
    if (parts.length === 2) {
        const y1 = parts[0].trim();
        let y2 = parts[1].trim();
        if (y2.length === 4) {
            y2 = y2.slice(-2);
        }
        return `${y1}-${y2}`;
    }
    return s;
}
function getPeriodsForFinancialYear(fy) {
    const match = fy.match(/(\d{4})-(\d{2})/);
    if (!match)
        return [];
    const startYear = parseInt(match[1], 10);
    const endYear = startYear + 1;
    const periods = [];
    // Apr (04) to Dec (12) of startYear
    for (let m = 4; m <= 12; m++) {
        periods.push(`${startYear}-${String(m).padStart(2, "0")}`);
    }
    // Jan (01) to Mar (03) of endYear
    for (let m = 1; m <= 3; m++) {
        periods.push(`${endYear}-${String(m).padStart(2, "0")}`);
    }
    return periods;
}
