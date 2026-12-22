import Link from "next/link";
import { MoneyChart } from "@/components/money-chart";
import { Page, Panel, Simulated, Status, Table } from "@/components/ui";
import { formatDateTime, today } from "@/lib/dates";
import { many, one } from "@/lib/db";
import { peso } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { payoutProvider } from "@/providers";
import { monthly, summary } from "@/reports/definitions";
import { defaultSimulated } from "@/reports/scope";

const STATUSES = ["active", "upcoming_due", "at_risk", "overdue", "critical", "fully_paid"];

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ money?: string }> }) {
  await requireRole("admin");
  const provider = payoutProvider();
  const { money: wanted } = await searchParams;
  const simulated = wanted === "real" ? false : wanted === "simulated" ? true : await defaultSimulated();
  const day = today();
  const first = new Date(day.slice(0, 8) + "01T00:00:00Z");
  first.setUTCMonth(first.getUTCMonth() - 5);
  const [s, months, balance, counts, urgent, n, job] = await Promise.all([
    summary({ simulated }),
    monthly(simulated, first.toISOString().slice(0, 10)),
    provider.simulated === simulated ? provider.balance().catch(() => null) : null,
    many<{ status: string; n: number }>(
      `SELECT l.monitor_status status, count(*)::int n FROM loans l JOIN payouts p ON p.loan_id=l.id AND p.status='succeeded' AND p.simulated=$1 GROUP BY 1`, [simulated]),
    many<{ id: string; ref: string; full_name: string; monitor_status: string; days_overdue: number }>(
      `SELECT l.id, l.ref, b.full_name, l.monitor_status, l.days_overdue FROM loans l JOIN borrower_profiles b ON b.user_id=l.borrower_id
       WHERE l.monitor_status IN ('critical','overdue','at_risk')
       ORDER BY array_position('{critical,overdue,at_risk}', l.monitor_status), l.days_overdue DESC LIMIT 10`),
    one<{ repayments: number; payouts: number }>(`SELECT (SELECT count(*)::int FROM repayments WHERE status='submitted') repayments,
      (SELECT count(*)::int FROM loans WHERE status='awaiting_payout') payouts`),
    one<{ day: string; at: Date }>("SELECT day, at FROM job_runs WHERE job='daily_check'"),
  ]);
  const byStatus = STATUSES.map((status) => ({ status, n: counts.find((c) => c.status === status)?.n ?? 0 }));
  const most = Math.max(1, ...byStatus.map((b) => b.n));
  const todo: [string, number, string][] = [
    ["Applications to review", s.pending, "/admin/applications"], ["Loans waiting for payout", n!.payouts, "/admin/loans?status=awaiting_payout"], ["Payments to verify", n!.repayments, "/admin/repayments"],
  ];
  const money: [string, string][] = [
    ["Total sent", peso(s.disbursed)], ["Outstanding principal", peso(s.outstandingPrincipal)], ["Repayments collected", peso(s.collected)],
    ...(provider.simulated === simulated ? [["Available funding balance", balance === null ? "Unavailable" : peso(balance)] as [string, string]] : []),
  ];
  const people: [string, number, string][] = [
    ["Registered borrowers", s.borrowers, "/admin/borrowers"], ["Loan applications", s.applications, "/admin/applications"], ["Approved loans", s.approved, "/admin/loans"], ["Overdue loans", s.overdueLoans, "/admin/reports/overdue"],
  ];
  return (
    <Page title="Dashboard" aside={<Link href="/admin/reports">Reports</Link>}>
      {job?.day !== day && <p className="message error">The daily loan check has not run today{job && ` (last run ${formatDateTime(job.at)})`}. Statuses and penalties may be out of date. Make sure the worker is running.</p>}
      <section className="figures todo">{todo.map(([label, value, href]) => <Link key={label} href={href}><span>{label}</span><strong>{value}</strong></Link>)}</section>
      <p className="message">{simulated ? <><Simulated /> The money figures below come from simulated payouts. <Link href="/admin?money=real">Show real money</Link></>
        : <>The money figures below are real money only. {provider.simulated && "Your own GCash balance is not shown, because the app has no access to it. "}<Link href="/admin?money=simulated">Show simulated money</Link></>}</p>
      <section className="figures">{money.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</section>
      <section className="figures">{people.map(([label, value, href]) => <Link key={label} href={href}><span>{label}</span><strong>{value}</strong></Link>)}</section>
      <div className="split wide">
        <Panel title="Money sent and collected (₱)">
          <MoneyChart months={months.map((m) => ({
            label: new Intl.DateTimeFormat("en-PH", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(m.month + "T00:00:00Z")), sent: Number(m.sent), collected: Number(m.collected) }))} />
        </Panel>
        <Panel title="Loans by status">
          <ul className="bars">{byStatus.map((b) => (
            <li key={b.status}><Link href={`/admin/loans?status=${b.status}`}><span>{b.status.replaceAll("_", " ")}</span><i><b style={{ width: `${(b.n / most) * 100}%` }} /></i><strong>{b.n}</strong></Link></li>
          ))}</ul>
        </Panel>
      </div>
      <Panel title="Needs attention">
        <Table empty="No loans are late or at risk." head={["Loan", "Borrower", "Status", "Days late"]}
          rows={urgent.map((l) => [<Link key="l" href={`/admin/loans/${l.id}`}>{l.ref}</Link>, l.full_name, <Status key="s" value={l.monitor_status} />, l.days_overdue || ""])} />
      </Panel>
    </Page>
  );
}
