// src/utils/gstReturns.ts
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";

dayjs.extend(customParseFormat);

export function getEFiledList(payload: any): any[] {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.returns)) return payload.returns;
  if (Array.isArray(payload.data?.returns)) return payload.data.returns;
  if (Array.isArray(payload.EFiledlist)) return payload.EFiledlist;
  if (Array.isArray(payload.data?.data?.EFiledlist)) return payload.data.data.EFiledlist;
  if (Array.isArray(payload.data?.EFiledlist)) return payload.data.EFiledlist;
  if (Array.isArray(payload.data?.data)) return payload.data.data;
  if (Array.isArray(payload.data)) return payload.data;
  return [];
}

export function normalizeForm(f: string): string {
  return String(f || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
}

export function normalizeViewReturns(payload: any) {
  const out = [];
  const list = getEFiledList(payload);

  for (const r of list) {
    const statusRaw = String(r.status || "").trim().toLowerCase();
    if (statusRaw && (statusRaw === "not filed" || statusRaw === "unfiled")) {
      continue;
    }

    const rawPrd = String(
      r.ret_prd || r.rtn_prd || r.return_period || r.tax_period || r.period || ""
    ).trim();
    if (!rawPrd) continue;

    let period: string;
    if (/^\d{4}-\d{2}$/.test(rawPrd)) {
      period = rawPrd;
    } else {
      const s = rawPrd.padStart(6, "0");
      const mm = s.slice(0, 2);
      const yyyy = s.slice(2);
      period = `${yyyy}-${mm}`;
    }

    const rawForm = String(
      r.rtntype || r.ret_typ || r.return_type || r.form || r.type || ""
    );
    const form = normalizeForm(rawForm);

    const rawDate = r.dof || r.date_of_filing || r.filing_date || r.filed_date;
    const filingDate = rawDate
      ? dayjs(rawDate, ["DD-MM-YYYY", "YYYY-MM-DD", "DD/MM/YYYY"]).toDate()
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
export function normalizeFinancialYear(fy?: string): string {
  if (!fy) {
    const now = dayjs();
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

export function getPeriodsForFinancialYear(fy: string): string[] {
  const match = fy.match(/(\d{4})-(\d{2})/);
  if (!match) return [];
  const startYear = parseInt(match[1], 10);
  const endYear = startYear + 1;
  const periods: string[] = [];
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
