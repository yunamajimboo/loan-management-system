import Link from "next/link";
import { Page, Panel, Status, Table } from "@/components/ui";
import { formatDate, formatDateTime, today } from "@/lib/dates";
import { many } from "@/lib/db";
import { peso } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { ledgerFor, type Loan } from "@/services/loans";

export default async function MyLoans() {
  const actor = await requireRole("borrower");
  const [loans, apps] = await Promise.all([
    many<Loan>("SELECT * FROM loans WHERE borrower_id=$1 AND status <> 'cancelled' ORDER BY created_at DESC", [actor.id]),
    many<{ id: string; ref: string; amount: string; status: string; created_at: Date }>("SELECT * FROM applications WHERE borrower_id=$1 ORDER BY created_at DESC", [actor.id]),
  ]);
  const cards = await Promise.all(loans.map(async (loan) => ({ loan, l: loan.disbursed_on ? await ledgerFor(loan, today()) : null })));
  return (
    <Page title="My loans" aside={<Link className="button primary" href="/my/apply">Apply for a loan</Link>}>
      {!loans.length && <p className="empty">You have no loans yet. {apps.length ? "Your applications are below." : "Apply for one to get started."}</p>}
      <div className="cards">
        {cards.map(({ loan, l }) => (
          <Link key={loan.id} href={`/my/loans/${loan.id}`} className="panel card">
            <span className="card-top"><b>{loan.ref}</b><Status value={l?.monitor ?? loan.status} /></span>
            <strong>{peso(l ? l.scheduledBalance : loan.principal)}</strong>
            <span>{l ? "left to pay" : loan.gcash_confirmed_at ? "approved, waiting to be sent" : "approved. Open to confirm your GCash number"}</span>
            {l?.nextDue && <span>Next: {peso(l.nextDue.amount)} due {formatDate(l.nextDue.dueDate)}</span>}
            {l?.overdueAmount.gt(0) && <span className="bad-text">{peso(l.overdueAmount)} overdue</span>}
          </Link>
        ))}
      </div>
      <Panel title="Applications">
        <Table empty="No applications yet." head={["Application", "Status", "Amount (₱)", "Submitted"]}
          rows={apps.map((a) => [<Link key="l" href={`/my/applications/${a.id}`}>{a.ref}</Link>, <Status key="s" value={a.status} />, a.amount, formatDateTime(a.created_at)])} />
      </Panel>
    </Page>
  );
}
