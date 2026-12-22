import { many } from "../lib/db";
import { D, sum } from "../lib/money";
import { payoutProvider } from "../providers";

export type ColumnType = "text" | "money" | "count" | "date" | "datetime";
export type Column = { key: string; label: string; type?: ColumnType; total?: boolean };
export type Scope = {
  /** Simulated and real money are never added together: a report covers one or the other. */
  simulated: boolean;
  from: string; to: string;
};
export type Row = Record<string, string | number | Date | null>;
export type Report = {
  id: string; title: string; description: string;
  /** Limited to the chosen dates. Otherwise the report shows the position now. */
  dated: boolean;
  /** Counts people or requests rather than money, so the simulated label does not apply. */
  neutral?: boolean;
  columns: Column[];
  rows: (s: Scope) => Promise<Row[]>;
};

const day = (col: string) => `(${col} AT TIME ZONE 'Asia/Manila')::date`;
/** Loans that were paid out, of the chosen kind, with what is still owed on each. */
const PAID_OUT = `paid_out AS (
  SELECT l.*, b.full_name, b.mobile,
    i.principal_left, i.interest_left, i.next_due, coalesce(p.penalty_left, 0) penalty_left, i.oldest_overdue, i.missed, i.overdue + coalesce(p.penalty_overdue, 0) overdue_amount
  FROM loans l JOIN borrower_profiles b ON b.user_id=l.borrower_id
  JOIN payouts po ON po.loan_id=l.id AND po.status='succeeded' AND po.simulated=$1
  JOIN LATERAL (SELECT sum(principal_due-principal_paid) principal_left, sum(interest_due-interest_paid) interest_left,
      min(due_date) FILTER (WHERE status <> 'fully_paid') next_due, min(due_date) FILTER (WHERE status='overdue') oldest_overdue,
      count(*) FILTER (WHERE status='overdue')::int missed,
      coalesce(sum(principal_due-principal_paid+interest_due-interest_paid) FILTER (WHERE status='overdue'),0) overdue
    FROM installments WHERE loan_id=l.id) i ON true
  LEFT JOIN LATERAL (SELECT sum(amount-paid) penalty_left, sum(amount-paid) FILTER (WHERE n.status='overdue') penalty_overdue
    FROM penalties x JOIN installments n ON n.id=x.installment_id WHERE n.loan_id=l.id) p ON true)`;

const collections = (unit: "day" | "month") => (s: Scope) => many<Row>(
  `SELECT date_trunc('${unit}', r.paid_on)::date period, count(*)::int payments, sum(r.amount) amount,
     sum(a.principal) principal, sum(a.interest) interest, sum(a.penalty) penalty
   FROM repayments r JOIN payouts po ON po.loan_id=r.loan_id AND po.status='succeeded' AND po.simulated=$1
   JOIN LATERAL (SELECT coalesce(sum(amount) FILTER (WHERE kind='principal'),0) principal, coalesce(sum(amount) FILTER (WHERE kind='interest'),0) interest,
     coalesce(sum(amount) FILTER (WHERE kind='penalty'),0) penalty FROM repayment_allocations WHERE repayment_id=r.id) a ON true
   WHERE r.status='verified' AND r.paid_on BETWEEN $2 AND $3 GROUP BY 1 ORDER BY 1`, [s.simulated, s.from, s.to]);
const collectionColumns = (label: string, type: ColumnType): Column[] => [
  { key: "period", label, type }, { key: "payments", label: "Payments", type: "count", total: true }, { key: "amount", label: "Collected", type: "money", total: true },
  { key: "principal", label: "Principal", type: "money", total: true }, { key: "interest", label: "Interest", type: "money", total: true },
  { key: "penalty", label: "Penalties", type: "money", total: true },
];

export type Summary = {
  borrowers: number; applications: number; pending: number; approved: number; disbursed: string; outstandingPrincipal: string;
  collected: string; interest: string; penalties: string; overdueLoans: number; overdueAmount: string; loansSent: number;
};
/** Whole-system figures. With dates, the flows are limited to them; balances are always as of now. */
export async function summary(s: { simulated: boolean; from?: string; to?: string }): Promise<Summary> {
  const [r] = await many<Summary>(
    `WITH ${PAID_OUT}, range AS (SELECT coalesce($2::date, '-infinity') f, coalesce($3::date, 'infinity') t),
     paid AS (SELECT r.id, r.amount FROM repayments r, range WHERE r.status='verified' AND r.paid_on BETWEEN f AND t
       AND EXISTS (SELECT 1 FROM payouts po WHERE po.loan_id=r.loan_id AND po.status='succeeded' AND po.simulated=$1)),
     sent AS (SELECT po.amount FROM payouts po, range WHERE po.status='succeeded' AND po.simulated=$1 AND ${day("po.completed_at")} BETWEEN f AND t)
     SELECT (SELECT count(*)::int FROM users, range WHERE role='borrower' AND ${day("created_at")} BETWEEN f AND t) borrowers,
       (SELECT count(*)::int FROM applications, range WHERE ${day("created_at")} BETWEEN f AND t) applications,
       (SELECT count(*)::int FROM applications WHERE status IN ('pending','under_review')) pending,
       (SELECT count(*)::int FROM loans, range WHERE status <> 'cancelled' AND ${day("created_at")} BETWEEN f AND t) approved,
       (SELECT count(*)::int FROM sent) "loansSent", (SELECT coalesce(sum(amount),0) FROM sent) disbursed,
       (SELECT coalesce(sum(principal_left),0) FROM paid_out) "outstandingPrincipal",
       (SELECT coalesce(sum(amount),0) FROM paid) collected,
       (SELECT coalesce(sum(a.amount),0) FROM repayment_allocations a JOIN paid ON paid.id=a.repayment_id WHERE a.kind='interest') interest,
       (SELECT coalesce(sum(a.amount),0) FROM repayment_allocations a JOIN paid ON paid.id=a.repayment_id WHERE a.kind='penalty') penalties,
       (SELECT count(*)::int FROM paid_out WHERE missed > 0) "overdueLoans", (SELECT coalesce(sum(overdue_amount),0) FROM paid_out) "overdueAmount"`,
    [s.simulated, s.from ?? null, s.to ?? null]);
  return r!;
}

export const monthly = (simulated: boolean, firstMonth: string) =>
  many<{ month: string; sent: string; collected: string }>(
    `SELECT m::date AS month,
       (SELECT coalesce(sum(amount),0) FROM payouts WHERE status='succeeded' AND simulated=$1 AND date_trunc('month', ${day("completed_at")})=m) sent,
       (SELECT coalesce(sum(r.amount),0) FROM repayments r JOIN payouts po ON po.loan_id=r.loan_id AND po.status='succeeded' AND po.simulated=$1
         WHERE r.status='verified' AND date_trunc('month', r.paid_on)=m) collected
     FROM generate_series($2::date, $2::date + interval '5 months', interval '1 month') m ORDER BY m`, [simulated, firstMonth]);

export const REPORTS: Report[] = [
  {
    id: "borrowers", title: "Borrower Master List", description: "Everyone registered, with their contact details and number of loans.", dated: false, neutral: true,
    columns: [{ key: "full_name", label: "Borrower" }, { key: "email", label: "Email" }, { key: "mobile", label: "Mobile" }, { key: "address", label: "Address" },
      { key: "gcash", label: "GCash ending" }, { key: "registered", label: "Registered", type: "date" }, { key: "account", label: "Account" }, { key: "loans", label: "Loans", type: "count", total: true }],
    rows: () => many<Row>(`SELECT b.full_name, u.email, b.mobile, b.address, b.gcash_last4 gcash, ${day("u.created_at")} registered, u.status account,
      (SELECT count(*)::int FROM loans l WHERE l.borrower_id=u.id AND l.status <> 'cancelled') loans
      FROM users u JOIN borrower_profiles b ON b.user_id=u.id ORDER BY b.full_name, u.email`),
  },
  {
    id: "applications", title: "Loan Application Report", description: "Applications submitted in the chosen dates.", dated: true, neutral: true,
    columns: [{ key: "ref", label: "Application" }, { key: "submitted", label: "Submitted", type: "date" }, { key: "full_name", label: "Borrower" }, { key: "product", label: "Product" },
      { key: "purpose", label: "Purpose" }, { key: "installments", label: "Term (payments)", type: "count" }, { key: "amount", label: "Requested", type: "money", total: true }, { key: "status", label: "Status" }],
    rows: (s) => many<Row>(`SELECT a.ref, ${day("a.created_at")} submitted, a.full_name, p.name product, a.purpose, a.installments, a.amount, a.status
      FROM applications a JOIN loan_products p ON p.id=a.product_id WHERE ${day("a.created_at")} BETWEEN $1 AND $2 ORDER BY a.created_at`, [s.from, s.to]),
  },
  {
    id: "decisions", title: "Approved and Rejected Loans", description: "Decisions made in the chosen dates, with reasons for rejection.", dated: true, neutral: true,
    columns: [{ key: "decided", label: "Decided", type: "date" }, { key: "ref", label: "Application" }, { key: "full_name", label: "Borrower" }, { key: "decision", label: "Decision" },
      { key: "requested", label: "Requested", type: "money", total: true }, { key: "approved", label: "Approved", type: "money", total: true }, { key: "loan", label: "Loan" }, { key: "decision_reason", label: "Reason" }],
    rows: (s) => many<Row>(`SELECT ${day("a.decided_at")} decided, a.ref, a.full_name, CASE WHEN l.id IS NULL THEN 'rejected' WHEN l.status='cancelled' THEN 'approved, then cancelled' ELSE 'approved' END decision,
      a.amount requested, l.principal approved, l.ref loan, a.decision_reason FROM applications a LEFT JOIN loans l ON l.application_id=a.id
      WHERE a.decided_at IS NOT NULL AND ${day("a.decided_at")} BETWEEN $1 AND $2 ORDER BY a.decided_at`, [s.from, s.to]),
  },
  {
    id: "disbursements", title: "Loan Disbursement Report", description: "Payouts started in the chosen dates, including failed attempts.", dated: true,
    columns: [{ key: "started", label: "Started", type: "datetime" }, { key: "loan", label: "Loan" }, { key: "full_name", label: "Borrower" }, { key: "gcash", label: "GCash ending" },
      { key: "method", label: "Method" }, { key: "status", label: "Status" }, { key: "requested", label: "Requested", type: "money" }, { key: "sent", label: "Confirmed sent", type: "money", total: true },
      { key: "provider_reference", label: "Reference" }, { key: "completed", label: "Completed", type: "datetime" }],
    rows: (s) => many<Row>(`SELECT po.created_at started, l.ref loan, b.full_name, po.gcash_last4 gcash, CASE WHEN po.simulated THEN 'simulated' WHEN po.provider='manual' THEN 'sent by hand' ELSE po.provider END "method", CASE po.status WHEN 'created' THEN 'pending' ELSE po.status END status, po.amount requested,
      CASE WHEN po.status='succeeded' THEN po.amount END sent, po.provider_reference, po.completed_at completed
      FROM payouts po JOIN loans l ON l.id=po.loan_id JOIN borrower_profiles b ON b.user_id=l.borrower_id
      WHERE po.simulated=$1 AND ${day("po.created_at")} BETWEEN $2 AND $3 ORDER BY po.created_at`, [s.simulated, s.from, s.to]),
  },
  { id: "daily-collections", title: "Daily Collections", description: "Verified repayments for each day.", dated: true, columns: collectionColumns("Date", "date"), rows: collections("day") },
  { id: "monthly-collections", title: "Monthly Collections", description: "Verified repayments for each month, counting only the chosen dates.", dated: true, columns: collectionColumns("Month starting", "date"), rows: collections("month") },
  {
    id: "balances", title: "Outstanding Loan Balances", description: "What is still owed on every open loan today.", dated: false,
    columns: [{ key: "ref", label: "Loan" }, { key: "full_name", label: "Borrower" }, { key: "disbursed_on", label: "Sent", type: "date" }, { key: "principal", label: "Loan amount", type: "money", total: true },
      { key: "principal_left", label: "Principal left", type: "money", total: true }, { key: "interest_left", label: "Scheduled interest", type: "money", total: true }, { key: "penalty_left", label: "Penalties", type: "money", total: true },
      { key: "total", label: "Total to pay", type: "money", total: true }, { key: "next_due", label: "Oldest unpaid due", type: "date" }, { key: "status", label: "Status" }],
    rows: (s) => many<Row>(`WITH ${PAID_OUT} SELECT ref, full_name, disbursed_on, principal, principal_left, interest_left, penalty_left, principal_left+interest_left+penalty_left total, next_due, monitor_status status
      FROM paid_out WHERE status='active' ORDER BY ref`, [s.simulated]),
  },
  {
    id: "overdue", title: "Overdue Loan Report", description: "Loans with a missed payment today, longest overdue first.", dated: false,
    columns: [{ key: "ref", label: "Loan" }, { key: "full_name", label: "Borrower" }, { key: "mobile", label: "Mobile" }, { key: "oldest_overdue", label: "Overdue since", type: "date" }, { key: "days_overdue", label: "Days late", type: "count" },
      { key: "missed", label: "Missed payments", type: "count" }, { key: "overdue_amount", label: "Overdue with penalties", type: "money", total: true }, { key: "principal_left", label: "Principal left", type: "money", total: true }, { key: "status", label: "Status" }],
    rows: (s) => many<Row>(`WITH ${PAID_OUT} SELECT ref, full_name, mobile, oldest_overdue, days_overdue, missed, overdue_amount, principal_left, monitor_status status
      FROM paid_out WHERE missed > 0 ORDER BY days_overdue DESC, ref`, [s.simulated]),
  },
  {
    id: "funding", title: "Main Funding Account Transaction History", description: "Movements on the funding account. Payment provider records are used where there is a provider. Money you send by hand is listed as recorded here, without a balance.", dated: true,
    columns: [{ key: "at", label: "When", type: "datetime" }, { key: "kind", label: "Type" }, { key: "reference", label: "Reference" }, { key: "in", label: "Money in", type: "money", total: true },
      { key: "out", label: "Money out", type: "money", total: true }, { key: "balance", label: "Balance after", type: "money" }],
    rows: async (s) => {
      const provider = payoutProvider();
      if (provider.simulated !== s.simulated) {
        return many<Row>(`SELECT * FROM (
            SELECT po.completed_at at, 'loan sent by hand' kind, po.provider_reference reference, NULL::numeric "in", po.amount "out", NULL::numeric balance
            FROM payouts po WHERE po.provider='manual' AND po.status='succeeded'
            UNION ALL SELECT r.decided_at, 'repayment by GCash', r.reference, r.amount, NULL, NULL
            FROM repayments r JOIN payouts po ON po.loan_id=r.loan_id AND po.status='succeeded' AND po.provider='manual' WHERE r.status='verified' AND r.method='gcash') t
          WHERE ${day("at")} BETWEEN $1 AND $2 ORDER BY at`, [s.from, s.to]);
      }
      return (await provider.transactions(s.from, s.to)).map((t) => ({
        at: t.at, kind: t.kind.replaceAll("_", " "), reference: t.reference, balance: t.balanceAfter,
        in: D(t.amount).gte(0) ? t.amount : null, out: D(t.amount).lt(0) ? D(t.amount).neg().toFixed(2) : null,
      }));
    },
  },
  {
    id: "summary", title: "Overall Financial Summary", description: "Activity in the chosen dates, and balances as they stand now.", dated: true,
    columns: [{ key: "section", label: "Section" }, { key: "item", label: "Item" }, { key: "count", label: "Number", type: "count" }, { key: "amount", label: "Amount", type: "money" }],
    rows: async (s) => {
      const provider = payoutProvider();
      const [r, balance] = await Promise.all([summary(s), provider.simulated === s.simulated ? provider.balance().catch(() => null) : null]);
      const during = "In these dates", now = "Now";
      return [
        { section: during, item: "Borrowers registered", count: r.borrowers, amount: null }, { section: during, item: "Applications received", count: r.applications, amount: null },
        { section: during, item: "Loans approved", count: r.approved, amount: null }, { section: during, item: "Loans sent", count: r.loansSent, amount: r.disbursed },
        { section: during, item: "Repayments collected", count: null, amount: r.collected },
        { section: during, item: "Collected as interest", count: null, amount: r.interest }, { section: during, item: "Collected as penalties", count: null, amount: r.penalties },
        { section: now, item: "Applications waiting", count: r.pending, amount: null }, { section: now, item: "Outstanding principal", count: null, amount: r.outstandingPrincipal },
        { section: now, item: "Overdue loans", count: r.overdueLoans, amount: r.overdueAmount },
        ...(balance === null ? [] : [{ section: now, item: "Funding balance reported by the provider", count: null, amount: balance }]),
      ];
    },
  },
];

export const findReport = (id: string) => REPORTS.find((r) => r.id === id);

export function totals(report: Report, rows: Row[]): Row | null {
  if (!rows.length || !report.columns.some((c) => c.total)) return null;
  return Object.fromEntries(report.columns.map((c, i) => {
    if (!c.total) return [c.key, i === 0 ? "Total" : null];
    const t = sum(rows.map((r) => D((r[c.key] as string | number | null) ?? 0)));
    return [c.key, c.type === "count" ? t.toNumber() : t.toFixed(2)];
  }));
}
