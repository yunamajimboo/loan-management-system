import { audit } from "../lib/audit";
import { formatDate, today } from "../lib/dates";
import { inTx, many, one, type Tx } from "../lib/db";
import { UserError } from "../lib/errors";
import { installmentLeft, replay, termsFromRow, AT_RISK_DAYS, UPCOMING_DAYS, type Ledger } from "../lib/ledger";
import { daysBetween } from "../lib/dates";
import { D, peso } from "../lib/money";
import { notify, notifyAdmins } from "./notifications";

export type Loan = {
  id: string; ref: string; application_id: string; borrower_id: string; principal: string; monthly_rate: string;
  installments: number; interval_days: number; penalty_rate: string; penalty_base: string; penalty_interval_days: number;
  status: "awaiting_payout" | "active" | "fully_paid" | "cancelled"; monitor_status: string | null; days_overdue: number;
  disbursed_on: string | null; created_at: Date; gcash_last4: string | null; gcash_confirmed_at: Date | null;
};

export async function lockLoan(tx: Tx, id: string): Promise<Loan> {
  const loan = await one<Loan>("SELECT * FROM loans WHERE id=$1 FOR UPDATE", [id], tx);
  if (!loan) throw new UserError("Loan not found.");
  return loan;
}

export async function ledgerFor(loan: Loan, asOf: string, tx?: Tx): Promise<Ledger> {
  if (!loan.disbursed_on) throw new Error("loan has not been paid out");
  const payments = await many<{ id: string; paid_on: string; amount: string }>(
    "SELECT id, paid_on, amount FROM repayments WHERE loan_id=$1 AND status='verified' ORDER BY paid_on, created_at, id", [loan.id], tx);
  return replay(termsFromRow(loan), loan.disbursed_on, payments.map((p) => ({ id: p.id, paidOn: p.paid_on, amount: D(p.amount) })), asOf);
}

/** Work the loan out afresh and store the result. The caller must hold the loan's row lock. */
export async function syncLoan(tx: Tx, loan: Loan, asOf: string): Promise<Ledger> {
  const l = await ledgerFor(loan, asOf, tx);
  const before = await many<{ seq: number; charge_no: number; amount: string }>(
    "SELECT i.seq, p.charge_no, p.amount FROM penalties p JOIN installments i ON i.id=p.installment_id WHERE i.loan_id=$1 ORDER BY 1,2", [loan.id], tx);
  await tx.query("DELETE FROM repayment_allocations USING installments i WHERE i.id=installment_id AND i.loan_id=$1", [loan.id]);
  await tx.query("DELETE FROM penalties USING installments i WHERE i.id=installment_id AND i.loan_id=$1", [loan.id]);
  const ids = new Map<number, string>();
  for (const i of l.installments) {
    const row = await one<{ id: string }>(
      `INSERT INTO installments (loan_id, seq, due_date, principal_due, interest_due, principal_paid, interest_paid, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (loan_id, seq) DO UPDATE SET interest_due=EXCLUDED.interest_due, principal_paid=EXCLUDED.principal_paid,
         interest_paid=EXCLUDED.interest_paid, status=EXCLUDED.status RETURNING id`,
      [loan.id, i.seq, i.dueDate, i.principalDue.toFixed(2), i.interestDue.toFixed(2), i.principalPaid.toFixed(2), i.interestPaid.toFixed(2), i.status], tx);
    ids.set(i.seq, row!.id);
    for (const p of i.penalties) {
      await tx.query("INSERT INTO penalties (installment_id, charge_no, charged_on, base_amount, rate, amount, paid) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [row!.id, p.chargeNo, p.chargedOn, p.base.toFixed(2), loan.penalty_rate, p.amount.toFixed(2), p.paid.toFixed(2)]);
    }
  }
  for (const a of l.allocations) {
    await tx.query("INSERT INTO repayment_allocations (repayment_id, installment_id, kind, charge_no, amount) VALUES ($1,$2,$3,$4,$5)",
      [a.paymentId, ids.get(a.seq), a.kind, a.chargeNo ?? null, a.amount.toFixed(2)]);
  }
  const after = l.installments.flatMap((i) => i.penalties.map((p) => ({ seq: i.seq, charge_no: p.chargeNo, amount: p.amount.toFixed(2) })));
  if (JSON.stringify(before) !== JSON.stringify(after)) await audit(tx, null, "loan.penalties_changed", "loan", loan.id, before, after);

  const status = l.monitor === "fully_paid" ? "fully_paid" : "active";
  if (status !== loan.status) await audit(tx, null, "loan.status_changed", "loan", loan.id, { status: loan.status }, { status });
  await tx.query("UPDATE loans SET status=$2, monitor_status=$3, days_overdue=$4 WHERE id=$1", [loan.id, status, l.monitor, l.daysOverdue]);
  return l;
}

/** Start repayment. Called only once a payout is confirmed as successful, never when it is merely requested. */
export async function activateLoan(tx: Tx, payoutId: string, disbursedOn: string, asOf = today()) {
  const target = await one<{ loan_id: string }>("SELECT loan_id FROM payouts WHERE id=$1", [payoutId], tx);
  if (!target) throw new Error("payout not found");
  const loan = await lockLoan(tx, target.loan_id);
  const payout = (await one<{ status: string; amount: string; simulated: boolean }>("SELECT * FROM payouts WHERE id=$1 FOR UPDATE", [payoutId], tx))!;
  if (payout.status !== "succeeded") throw new Error("the payout is not confirmed");
  if (loan.status !== "awaiting_payout") throw new Error("the loan is not awaiting a payout");
  if (disbursedOn > asOf) throw new Error("the payout date is in the future");
  const activated: Loan = { ...loan, status: "active", disbursed_on: disbursedOn };
  await tx.query("UPDATE loans SET status='active', disbursed_on=$2 WHERE id=$1", [loan.id, disbursedOn]);
  await tx.query("UPDATE applications SET status='disbursed' WHERE id=$1", [loan.application_id]);
  await audit(tx, null, "loan.disbursed", "loan", loan.id, { status: loan.status }, { status: "active", disbursed_on: disbursedOn, payout: payoutId, simulated: payout.simulated });
  const l = await syncLoan(tx, activated, asOf);
  const first = l.installments[0]!;
  await notify(tx, loan.borrower_id, { type: "loan_disbursed", borrowerId: loan.borrower_id, loanId: loan.id, key: `payout:${payoutId}:confirmed`,
    message: `${payout.simulated ? "SIMULATED: " : ""}${peso(payout.amount)} for loan ${loan.ref} was sent to your GCash wallet. Your first payment is due ${formatDate(first.dueDate)}.` });
}

/** Raise whatever alerts apply today. Each alert has a key, so running this again sends nothing twice. */
async function raiseAlerts(tx: Tx, loan: Loan, l: Ledger, asOf: string) {
  const base = { borrowerId: loan.borrower_id, loanId: loan.id };
  const name = (await one<{ full_name: string }>("SELECT full_name FROM borrower_profiles WHERE user_id=$1", [loan.borrower_id], tx))!.full_name;
  for (const i of l.installments) {
    if (i.status === "fully_paid") continue;
    const left = daysBetween(asOf, i.dueDate);
    const amount = peso(installmentLeft(i));
    const key = `loan:${loan.id}:${i.seq}:`;
    if (left === 0) {
      await notify(tx, loan.borrower_id, { ...base, type: "payment_due_today", key: key + "due", message: `${amount} for loan ${loan.ref} is due today.` });
    } else if (left > 0 && left <= UPCOMING_DAYS) {
      const soon = left <= AT_RISK_DAYS;
      await notify(tx, loan.borrower_id, { ...base, type: "payment_reminder", key: key + (soon ? "2days" : "5days"),
        message: `${amount} for loan ${loan.ref} is due ${formatDate(i.dueDate)}.` });
    } else if (left < 0) {
      await notify(tx, loan.borrower_id, { ...base, type: "payment_overdue", key: key + "overdue",
        message: `Your payment for loan ${loan.ref} was due ${formatDate(i.dueDate)}. ${amount} is now owed, including any late penalty.` });
      await notifyAdmins(tx, { ...base, type: "loan_overdue", key: key + "overdue",
        message: `${name} is ${-left} day${left === -1 ? "" : "s"} late on loan ${loan.ref}. ${amount} is owed.` });
    }
    if (left >= 0 && left <= AT_RISK_DAYS) {
      await notifyAdmins(tx, { ...base, type: "loan_at_risk", key: key + "at-risk",
        message: `${name} has not yet paid ${amount} due ${formatDate(i.dueDate)} on loan ${loan.ref}.` });
    }
  }
  if (l.monitor === "critical") {
    await notifyAdmins(tx, { ...base, type: "loan_critical", highPriority: true, key: `loan:${loan.id}:critical:${l.missed}`,
      message: `${name} has missed ${l.missed} payments on loan ${loan.ref}. ${peso(l.overdueAmount)} is overdue. Please review.` });
  }
}

/** The daily check. Safe to run any number of times, and it catches up after missed days. */
export async function runDailyCheck(asOf = today()): Promise<{ checked: number; failed: number }> {
  let failed = 0;
  const loans = await many<{ id: string }>("SELECT id FROM loans WHERE status='active' ORDER BY created_at");
  for (const { id } of loans) {
    try {
      await inTx(async (tx) => {
        const loan = await lockLoan(tx, id);
        if (loan.status !== "active") return;
        await raiseAlerts(tx, loan, await syncLoan(tx, loan, asOf), asOf);
      });
    } catch (e) {
      failed++; // one bad loan must not stop the others
      console.error("daily check failed for loan", id, e);
    }
  }
  if (!failed) await one("INSERT INTO job_runs (job, day) VALUES ('daily_check', $1) ON CONFLICT (job) DO UPDATE SET day=EXCLUDED.day, at=now()", [asOf]);
  return { checked: loans.length, failed };
}
