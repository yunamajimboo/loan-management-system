import Link from "next/link";
import { Page, Panel, Status, Table } from "@/components/ui";
import { many, one } from "@/lib/db";
import { requireRole } from "@/lib/session";

export default async function Overview() {
  await requireRole("admin");
  const [n, urgent] = await Promise.all([
    one<Record<string, number>>(`SELECT
      (SELECT count(*) FROM applications WHERE status IN ('pending','under_review'))::int applications,
      (SELECT count(*) FROM repayments WHERE status='submitted')::int repayments,
      (SELECT count(*) FROM loans WHERE status='awaiting_payout')::int payouts,
      (SELECT count(*) FROM loans WHERE monitor_status='overdue')::int overdue,
      (SELECT count(*) FROM loans WHERE monitor_status='critical')::int critical`),
    many<{ id: string; ref: string; full_name: string; monitor_status: string; days_overdue: number }>(
      `SELECT l.id, l.ref, b.full_name, l.monitor_status, l.days_overdue FROM loans l JOIN borrower_profiles b ON b.user_id=l.borrower_id
       WHERE l.monitor_status IN ('critical','overdue','at_risk')
       ORDER BY array_position('{critical,overdue,at_risk}', l.monitor_status), l.days_overdue DESC LIMIT 20`),
  ]);
  const cards: [string, number, string][] = [
    ["Applications to review", n!.applications!, "/admin/applications"], ["Payments to verify", n!.repayments!, "/admin/repayments"],
    ["Loans waiting for payout", n!.payouts!, "/admin/loans?status=awaiting_payout"], ["Overdue loans", n!.overdue!, "/admin/loans?status=overdue"],
    ["Critical loans", n!.critical!, "/admin/loans?status=critical"],
  ];
  return (
    <Page title="Overview">
      <section className="figures">{cards.map(([label, value, href]) => <Link key={label} href={href}><span>{label}</span><strong>{value}</strong></Link>)}</section>
      <Panel title="Needs attention">
        <Table empty="No loans are late or at risk." head={["Loan", "Borrower", "Status", "Days late"]}
          rows={urgent.map((l) => [<Link key="l" href={`/admin/loans/${l.id}`}>{l.ref}</Link>, l.full_name, <Status key="s" value={l.monitor_status} />, l.days_overdue || ""])} />
      </Panel>
    </Page>
  );
}
