/**
 * Payouts the administrator sends by hand in the GCash app. The app never touches the GCash account.
 * The administrator records what was sent, and the loan starts only when the borrower confirms receipt.
 */
import type { z } from "zod";
import { audit } from "../lib/audit";
import { formatDate, today } from "../lib/dates";
import { inTx, one, type Tx } from "../lib/db";
import { isUniqueViolation, UserError } from "../lib/errors";
import { D, peso } from "../lib/money";
import type { manualPayoutInput } from "../lib/validation";
import { requireAdmin, type Actor } from "./accounts";
import { activateLoan, lockLoan, type Loan } from "./loans";
import { notify, notifyAdmins } from "./notifications";
import type { Payout } from "./payouts";

export const MANUAL = "manual";
type ManualPayout = Payout & { sent_on: string };

const event = (tx: Tx, id: string, source: "administrator" | "borrower", result: string, detail?: string) =>
  tx.query("INSERT INTO payout_events (payout_id, source, result, detail) VALUES ($1,$2,$3,$4)", [id, source, result, detail ?? null]);

export async function recordManualPayout(actor: Actor, loanId: string, input: z.infer<typeof manualPayoutInput>, asOf = today()): Promise<string> {
  requireAdmin(actor);
  try {
    return await inTx(async (tx) => {
      const loan = await lockLoan(tx, loanId);
      if (loan.status !== "awaiting_payout") throw new UserError("This loan is not waiting for a payout.");
      if (!loan.gcash_confirmed_at) throw new UserError("The borrower has not confirmed their GCash number yet.");
      if (!D(input.amount).eq(loan.principal)) throw new UserError(`The amount sent must be exactly ${peso(loan.principal)}, the approved amount.`);
      if (input.sentOn > asOf) throw new UserError("The date sent cannot be in the future.");
      if (input.sentOn < today(loan.created_at)) throw new UserError("The date sent cannot be before the loan was approved.");
      const p = (await one<{ id: string }>(
        `INSERT INTO payouts (loan_id, amount, status, provider, simulated, provider_reference, sent_on, gcash_last4, authorized_by)
         VALUES ($1,$2,'pending',$3,false,$4,$5,$6,$7) RETURNING id`,
        [loanId, loan.principal, MANUAL, input.reference, input.sentOn, loan.gcash_last4, actor.id], tx))!;
      await event(tx, p.id, "administrator", "recorded");
      await audit(tx, actor.id, "payout.recorded_by_hand", "payout", p.id, undefined,
        { loan: loan.ref, amount: loan.principal, reference: input.reference, sent_on: input.sentOn, gcash_last4: loan.gcash_last4 });
      await notify(tx, loan.borrower_id, { type: "confirm_receipt", borrowerId: loan.borrower_id, loanId, key: `payout:${p.id}:sent`,
        message: `${peso(loan.principal)} for loan ${loan.ref} was sent to your GCash (reference ${input.reference}). Check GCash, then open the loan to confirm you received it.` });
      return p.id;
    });
  } catch (e) {
    if (isUniqueViolation(e, "payouts_one_live")) throw new UserError("A payout for this loan is already recorded.");
    if (isUniqueViolation(e, "payouts_reference_once")) throw new UserError("This GCash reference number is already recorded for another payout.");
    throw e;
  }
}

async function lockPending(tx: Tx, payoutId: string, actor: Actor): Promise<{ loan: Loan; payout: ManualPayout }> {
  const found = await one<{ loan_id: string }>("SELECT loan_id FROM payouts WHERE id=$1 AND provider=$2", [payoutId, MANUAL], tx);
  if (!found) throw new UserError("Payout not found.");
  const loan = await lockLoan(tx, found.loan_id);
  if (actor.role !== "admin" && loan.borrower_id !== actor.id) throw new UserError("Payout not found.");
  const payout = (await one<ManualPayout>("SELECT * FROM payouts WHERE id=$1 FOR UPDATE", [payoutId], tx))!;
  if (payout.status !== "pending") throw new UserError("This payout is already settled.");
  return { loan, payout };
}

/** Only the borrower can confirm, so the person who sent the money cannot also vouch for its arrival. */
export async function confirmReceipt(actor: Actor, payoutId: string, asOf = today()) {
  if (actor.role !== "borrower") throw new UserError("Only the borrower can confirm that the money arrived.");
  await inTx(async (tx) => {
    const { loan, payout } = await lockPending(tx, payoutId, actor);
    await tx.query("UPDATE payouts SET status='succeeded', completed_at=now() WHERE id=$1", [payoutId]);
    await event(tx, payoutId, "borrower", "received");
    await audit(tx, actor.id, "payout.receipt_confirmed", "payout", payoutId, { status: payout.status }, { status: "succeeded" });
    await activateLoan(tx, payoutId, payout.sent_on, asOf);
    await notifyAdmins(tx, { type: "receipt_confirmed", borrowerId: actor.id, loanId: loan.id, key: `payout:${payoutId}:received`,
      message: `The borrower confirmed receiving ${peso(payout.amount)} for loan ${loan.ref}. The repayment schedule counts from ${formatDate(payout.sent_on)}.` });
  });
}

/** The payout stays open, because the money may still have left. The administrator decides after checking GCash. */
export async function reportNotReceived(actor: Actor, payoutId: string) {
  if (actor.role !== "borrower") throw new UserError("Only the borrower can report this.");
  await inTx(async (tx) => {
    const { loan, payout } = await lockPending(tx, payoutId, actor);
    await event(tx, payoutId, "borrower", "not_received");
    await audit(tx, actor.id, "payout.reported_missing", "payout", payoutId);
    await notifyAdmins(tx, { type: "money_not_received", highPriority: true, borrowerId: actor.id, loanId: loan.id, key: `payout:${payoutId}:missing`,
      message: `The borrower says ${peso(payout.amount)} for loan ${loan.ref} has not arrived (reference ${payout.provider_reference}). Check your GCash history before sending anything again.` });
  });
}

/** Undo a record that was wrong, or whose money came back. A new payout can then be recorded. */
export async function withdrawManualPayout(actor: Actor, payoutId: string, reason: string) {
  requireAdmin(actor);
  await inTx(async (tx) => {
    const { loan, payout } = await lockPending(tx, payoutId, actor);
    await tx.query("UPDATE payouts SET status='failed', failure_reason=$2, completed_at=now() WHERE id=$1", [payoutId, reason]);
    await event(tx, payoutId, "administrator", "withdrawn", reason);
    await audit(tx, actor.id, "payout.withdrawn", "payout", payoutId, { status: payout.status }, { status: "failed", reason });
    await notify(tx, loan.borrower_id, { type: "payout_withdrawn", borrowerId: loan.borrower_id, loanId: loan.id, key: `payout:${payoutId}:withdrawn`,
      message: `The payment record for loan ${loan.ref} was withdrawn. We will tell you when the money is sent.` });
  });
}
