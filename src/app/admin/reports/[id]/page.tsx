import Link from "next/link";
import { notFound } from "next/navigation";
import { Page, Simulated, Table } from "@/components/ui";
import { requireRole } from "@/lib/session";
import { findReport, totals } from "@/reports/definitions";
import { display, heading } from "@/reports/render";
import { scopeFrom, scopeQuery } from "@/reports/scope";

const PREVIEW = 100;
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string; money?: string }> };

export default async function ReportPage({ params, searchParams }: Props) {
  await requireRole("admin");
  const report = findReport((await params).id);
  if (!report) notFound();
  const scope = await scopeFrom(await searchParams);
  const rows = await report.rows(scope);
  const total = totals(report, rows);
  const download = (format: string) => `/admin/reports/${report.id}/download?format=${format}&${scopeQuery(scope)}`;
  const cells = (r: (typeof rows)[number], bold = false) => report.columns.map((c) => { const t = display(c, r[c.key]); return bold && t ? <b key={c.key}>{t}</b> : t; });
  return (
    <Page title={report.title} aside={<Link href="/admin/reports">All reports</Link>}>
      <p>{report.description}</p>
      {!report.neutral && scope.simulated && <p className="message"><Simulated /> This report covers simulated payouts only.</p>}
      <form className="search">
        {report.dated && <><label>From<input type="date" name="from" defaultValue={scope.from} /></label><label>To<input type="date" name="to" defaultValue={scope.to} /></label></>}
        {!report.neutral && <label>Money<select name="money" defaultValue={scope.simulated ? "simulated" : "real"}><option value="simulated">Simulated</option><option value="real">Real</option></select></label>}
        {(report.dated || !report.neutral) && <button className="button quiet">Update</button>}
        <a className="button primary" href={download("xlsx")} download>Download for Excel</a>
        <a className="button primary" href={download("pdf")} download>Download PDF</a>
      </form>
      <Table empty="Nothing to show for this report." head={report.columns.map(heading)}
        rows={[...rows.slice(0, PREVIEW).map((r) => cells(r)), ...(total ? [cells(total, true)] : [])]} />
      {rows.length > PREVIEW && <p>Showing the first {PREVIEW} of {rows.length} rows. The total and the downloads include all of them.</p>}
    </Page>
  );
}
