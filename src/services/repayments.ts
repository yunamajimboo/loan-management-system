import type { z } from "zod";
import { audit } from "../lib/audit";
import { today } from "../lib/dates";
import { inTx, one, type Tx } from "../lib/db";
import { isUniqueViolation, UserError } from "../lib/errors";
import { peso } from "../lib/money";
import type { repaymentInput } from "../lib/validation";
import { requireAdmin, type Actor } from "./accounts";
import { ledgerFor, lockLoan, syncLoan } from "./loans";
import { notify, notifyAdmins } from "./notifications";

type Repayment = { id: string; ref: string; loan_id: string; amount: string; status: string; paid_on: string };

/**
 * Record a payment. A borrower's entry waits for the administrator to verify it;
 * the administrator's own entry is verified straight away.
 */
export async function recordRepayment(actor: Actor, input: z.infer<typeof repaymentInput>, asOf = today()): Promise<string> {
  try {
    return await inTx(async (tx) => {
      const loan = await lockLoan(tx, input.loanId);
      if (actor.role !== "admin" && loan.borrower_id !== actor.id) throw new UserError("Loan not found.");
      if (loan.status !== "active") throw new UserError("This loan is not open for repayment.");
      if (input.paidOn > asOf) throw new UserError("The payment date cannot be in the future.");
      if (input.paidOn < loan.disbursed_on!) throw new UserError("The payment date cannot be before the loan was paid out.");
      const r = await one<Repayment>(
        "INSERT INTO repayments (loan_id, amount, method, reference, paid_on, submitted_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
        [loan.id, input.amount, input.method, input.reference, input.paidOn, actor.id], tx);
      await audit(tx, actor.id, "repayment.recorded", "repayment", r!.id, undefined, r);
      if (actor.role === "admin") await verify(tx, actor, r!, asOf);
      else {
        await notifyAdmins(tx, { type: "repayment_to_verify", borrowerId: loan.borrower_id, loanId: loan.id, key: `repayment:${r!.id}:new`,
          message: `A payment of ${peso(r!.amount)} on loan ${loan.ref} is waiting to be verified (${r!.ref}).` });
      }
      return r!.id;
    });
  } catch (e) {
    if (isUniqueViolation(e, "repayments_reference_once")) throw new UserError("A payment with this reference number is already recorded.");
    throw e;
  }
}

async function verify(tx: Tx, actor: Actor, r: Repayment, asOf: string) {
  const loan = await lockLoan(tx, r.loan_id);
  if (loan.status !== "active") throw new UserError("This loan is not open for repayment.");
  await tx.query("UPDATE repayments SET status='verified', decided_by=$2, decided_at=now() WHERE id=$1", [r.id, actor.id]);
  const l = await ledgerFor(loan, asOf, tx);
  if (l.unapplied.gt(0)) {
    throw new UserError(`This payment is ${peso(l.unapplied)} more than the borrower owes. Check the amount.`);
  }
  await syncLoan(tx, loan, asOf);
  await audit(tx, actor.id, "repayment.verified", "repayment", r.id, { status: r.status }, { status: "verified", remaining: l.payoffAmount.toFixed(2) });
  await notify(tx, loan.borrower_id, { type: "repayment_verified", borrowerId: loan.borrower_id, loanId: loan.id, key: `repayment:${r.id}:decision`,
    message: `Your payment of ${peso(r.amount)} on loan ${loan.ref} is confirmed. ${l.monitor === "fully_paid" ? "Your loan is fully paid." : `You still owe ${peso(l.scheduledBalance)} on schedule.`}` });
}

/** Lock the loan before the payment, the same order used when recording, so the two cannot deadlock. */
async function lockSubmitted(tx: Tx, id: string): Promise<Repayment> {
  const found = await one<Repayment>("SELECT * FROM repayments WHERE id=$1", [id], tx);
  if (!found) throw new UserError("Payment not found.");
  await lockLoan(tx, found.loan_id);
  const r = (await one<Repayment>("SELECT * FROM repayments WHERE id=$1 FOR UPDATE", [id], tx))!;
  if (r.status !== "submitted") throw new UserError(`This payment was already ${r.status}.`);
  return r;
}

export async function verifyRepayment(actor: Actor, id: string, asOf = today()) {
  requireAdmin(actor);
  await inTx(async (tx) => verify(tx, actor, await lockSubmitted(tx, id), asOf));
}

export async function rejectRepayment(actor: Actor, id: string, reason: string) {
  requireAdmin(actor);
  await inTx(async (tx) => {
    const r = await lockSubmitted(tx, id);
    await tx.query("UPDATE repayments SET status='rejected', reject_reason=$2, decided_by=$3, decided_at=now() WHERE id=$1", [id, reason, actor.id]);
    await audit(tx, actor.id, "repayment.rejected", "repayment", id, { status: r.status }, { status: "rejected", reason });
    const loan = await lockLoan(tx, r.loan_id);
    await notify(tx, loan.borrower_id, { type: "repayment_rejected", borrowerId: loan.borrower_id, loanId: loan.id, key: `repayment:${id}:decision`,
      message: `Your payment of ${peso(r.amount)} on loan ${loan.ref} could not be confirmed. Reason: ${reason}` });
  });
}
