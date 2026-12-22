import Link from "next/link";
import { Filters, Page, Status, Table } from "@/components/ui";
import { formatDateTime } from "@/lib/dates";
import { many } from "@/lib/db";
import { requireRole } from "@/lib/session";

const STATUSES = ["pending", "under_review", "approved", "disbursed", "rejected", "cancelled"];

export default async function Applications({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireRole("admin");
  const { status } = await searchParams;
  const current = STATUSES.includes(status ?? "") ? status : undefined;
  const rows = await many<{ id: string; ref: string; full_name: string; amount: string; status: string; created_at: Date }>(
    "SELECT * FROM applications WHERE ($1::text IS NULL OR status=$1) ORDER BY created_at DESC LIMIT 200", [current ?? null]);
  return (
    <Page title="Applications">
      <Filters path="/admin/applications" param="status" options={STATUSES} current={current} />
      <Table empty="No applications here." head={["Application", "Borrower", "Submitted", "Amount (₱)", "Status"]}
        rows={rows.map((a) => [<Link key="l" href={`/admin/applications/${a.id}`}>{a.ref}</Link>, a.full_name, formatDateTime(a.created_at), a.amount, <Status key="s" value={a.status} />])} />
    </Page>
  );
}
