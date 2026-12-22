import Link from "next/link";
import { reconcilePayouts } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Filters, Page, Panel, PayoutKind, Simulated, Status, Table } from "@/components/ui";
import { formatDateTime } from "@/lib/dates";
import { many, one } from "@/lib/db";
import { peso } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { payoutProvider } from "@/providers";
import type { Mismatch, Payout } from "@/services/payouts";

const STATUSES = ["pending", "succeeded", "failed"];

export default async function Payouts({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireRole("admin");
  const { status } = await searchParams;
  const current = STATUSES.includes(status ?? "") ? status : undefined;
  const provider = payoutProvider();
  const [balance, rows, last] = await Promise.all([
    provider.balance().catch(() => null),
    many<Payout & { ref: string; full_name: string }>(
      `SELECT p.*, l.ref, b.full_name FROM payouts p JOIN loans l ON l.id=p.loan_id JOIN borrower_profiles b ON b.user_id=l.borrower_id
       WHERE $1::text IS NULL OR p.status=$1 OR ($1='pending' AND p.status='created') ORDER BY p.created_at DESC LIMIT 200`, [current ?? null]),
    one<{ at: Date; checked: number; mismatches: Mismatch[] }>("SELECT * FROM reconciliations WHERE provider=$1 ORDER BY id DESC LIMIT 1", [provider.name]),
  ]);
  return (
    <Page title="Payouts" aside={provider.simulated && <Link href="/admin/payouts/simulator">Simulator controls</Link>}>
      {provider.simulated && <p className="message"><Simulated /> The connected provider is a simulator. Payouts marked "Sent by hand" are real money you sent yourself.</p>}
      <section className="figures">
        <div><span>Available balance</span><strong>{balance === null ? "Unavailable" : peso(balance)}</strong><small>{provider.simulated ? "simulated funds" : "reported by the provider"}</small></div>
      </section>
      <Filters path="/admin/payouts" param="status" options={STATUSES} current={current} />
      <Table empty="No payouts here." head={["Started", "Loan", "Borrower", "Amount (₱)", "Status", "Reference"]}
        rows={rows.map((p) => [formatDateTime(p.created_at), <Link key="l" href={`/admin/loans/${p.loan_id}`}>{p.ref}</Link>, p.full_name, p.amount,
          <span key="s"><Status value={p.status === "created" ? "pending" : p.status} /> <PayoutKind p={p} /></span>, p.provider_reference ?? ""])} />
      <Panel title="Reconciliation">
        <p>{last ? `Last compared ${formatDateTime(last.at)}: ${last.checked} payouts checked, ${last.mismatches.length} not matching.` : "Payouts have not been compared with the provider's records yet."} This also runs every day. Payouts sent by hand are not included, because the borrower confirms those.</p>
        {last && last.mismatches.length > 0 && <Table empty="" head={["Reference", "Problem"]} rows={last.mismatches.map((m) => [m.reference ?? m.payoutId, m.problem])} />}
        <ActionForm action={reconcilePayouts} submit="Compare now" tone="quiet" className="inline gap" />
      </Panel>
    </Page>
  );
}
