export function rowsFromFynamics(payload: any) {
  const rows: Array<{
    period: string;
    form: "GSTR1" | "GSTR3B";
    status: "FILED";
    filingDate: Date | null;
    arn?: string | null;
  }> = [];

  for (const r of payload?.data ?? []) {
    if (r.status !== "FILED") continue;

    const month = r.rtnprd.slice(0, 2);
    const year = r.rtnprd.slice(2, 6);

    rows.push({
      period: `${year}-${month}`,
      form: r.rtntype,
      status: "FILED",
      filingDate: r.filed_date ? new Date(r.filed_date) : null,
      arn: r.arn ?? null,
    });
  }

  return rows;
}
