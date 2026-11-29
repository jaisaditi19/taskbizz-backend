// src/utils/gstReturns.ts
import dayjs from "dayjs";

export function getEFiledList(payload: any): any[] {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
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
      arn: r.arn ? String(r.arn) : undefined,
    });
  }

  return out;
}

export function normalizeFinancialYear(fy?: string): string {
  if (!fy) {
    const now = dayjs();
    const currentYear = now.month() >= 3 ? now.year() : now.year() - 1;
    const nextYear = (currentYear + 1).toString().slice(-2);
    return `FY ${currentYear}-${nextYear}`;
  }
  let s = fy.trim();
  s = s.replace(/^FY\s*/i, "");
  const parts = s.split("-");
  if (parts.length === 2) {
    const y1 = parts[0].trim();
    let y2 = parts[1].trim();
    if (y2.length === 4) {
      y2 = y2.slice(-2);
    }
    return `FY ${y1}-${y2}`;
  }
  return fy.startsWith("FY") ? fy : `FY ${fy}`;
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
