import Link from "next/link";
import { Page } from "@/components/ui";
import { requireRole } from "@/lib/session";
import { REPORTS } from "@/reports/definitions";

export default async function Reports() {
  await requireRole("admin");
  return (
    <Page title="Reports">
      <p>Open a report to choose its dates and download it for Excel or as a PDF.</p>
      <ul className="report-list">{REPORTS.map((r) => <li key={r.id}><Link href={`/admin/reports/${r.id}`}>{r.title}</Link><span>{r.description}</span></li>)}</ul>
    </Page>
  );
}
