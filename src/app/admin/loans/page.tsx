import Link from "next/link";
import { Filters, Page, Status, Table } from "@/components/ui";
import { formatDate, isDate } from "@/lib/dates";
import { many } from "@/lib/db";
import { requireRole } from "@/lib/session";

const STATUSES = ["awaiting_payout", "active", "upcoming_due", "at_risk", "overdue", "critical", "fully_paid", "cancelled"];
type Query = { status?: string; q?: string; due?: string; min?: string };

export default async function Loans({ searchParams }: { searchParams: Promise<Query> }) {
  await requireRole("admin");
  const query = await searchParams;
  const status = STATUSES.includes(query.status ?? "") ? query.status! : null;
  const due = query.due && isDate(query.due) ? query.due : null;
  const min = /^\d{1,9}(\.\d{1,2})?$/.test(query.min ?? "") ? query.min! : null;
  const rows = await many<{ id: string; ref: string; full_name: string; principal: string; balance: string; next_due: string | null; label: string; days_overdue: number }>(
    `SELECT * FROM (
       SELECT l.id, l.ref, l.principal, l.days_overdue, l.created_at, b.full_name, coalesce(l.monitor_status, l.status) AS label,
         coalesce((SELECT sum(i.principal_due + i.interest_due - i.principal_paid - i.interest_paid) FROM installments i WHERE i.loan_id=l.id), 0)
         + coalesce((SELECT sum(p.amount - p.paid) FROM penalties p JOIN installments i ON i.id=p.installment_id WHERE i.loan_id=l.id), 0) AS balance,
         (SELECT min(i.due_date) FROM installments i WHERE i.loan_id=l.id AND i.status <> 'fully_paid') AS next_due
       FROM loans l JOIN borrower_profiles b ON b.user_id=l.borrower_id) t
     WHERE ($1::text IS NULL OR label=$1) AND ($2::text = '' OR full_name ILIKE '%'||$2||'%' OR ref ILIKE '%'||$2||'%')
       AND ($3::date IS NULL OR next_due <= $3) AND ($4::numeric IS NULL OR balance >= $4)
     ORDER BY created_at DESC LIMIT 200`, [status, (query.q ?? "").replace(/[\\%_]/g, "\\$&"), due, min]);
  return (
    <Page title="Loans">
      <Filters path="/admin/loans" param="status" options={STATUSES} current={status ?? undefined} />
      <form className="search">
        {status && <input type="hidden" name="status" value={status} />}
        <label>Borrower or loan<input name="q" defaultValue={query.q} /></label>
        <label>Due on or before<input name="due" type="date" defaultValue={due ?? ""} /></label>
        <label>Balance at least (₱)<input name="min" inputMode="decimal" defaultValue={min ?? ""} /></label>
        <button className="button quiet">Filter</button>
      </form>
      <Table empty="No loans match." head={["Loan", "Borrower", "Amount (₱)", "Balance (₱)", "Oldest unpaid due", "Status", "Days late"]}
        rows={rows.map((l) => [<Link key="l" href={`/admin/loans/${l.id}`}>{l.ref}</Link>, l.full_name, l.principal, Number(l.balance).toFixed(2),
          l.next_due ? formatDate(l.next_due) : "", <Status key="s" value={l.label} />, l.days_overdue || ""])} />
    </Page>
  );
}
