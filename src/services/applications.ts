import type { z } from "zod";
import { audit } from "../lib/audit";
import { encrypt } from "../lib/crypto";
import { inTx, one, type Tx } from "../lib/db";
import { UserError } from "../lib/errors";
import { D, peso } from "../lib/money";
import type { applicationInput, approvalInput } from "../lib/validation";
import { requireAdmin, type Actor } from "./accounts";
import { notify, notifyAdmins } from "./notifications";
import type { Product } from "./products";

type Application = {
  id: string; ref: string; borrower_id: string; product_id: string; amount: string; installments: number; status: string;
};

function checkLimits(p: Product, amount: string, installments: number) {
  if (D(amount).lt(p.min_amount) || D(amount).gt(p.max_amount)) {
    throw new UserError(`The amount must be between ${peso(p.min_amount)} and ${peso(p.max_amount)}.`);
  }
  if (!p.term_options.includes(installments)) throw new UserError("Choose one of the available repayment terms.");
}

export async function submitApplication(actor: Actor, input: z.infer<typeof applicationInput>): Promise<{ id: string; ref: string }> {
  if (actor.role !== "borrower") throw new UserError("Only borrowers can apply for a loan.");
  return inTx(async (tx) => {
    const product = await one<Product>("SELECT * FROM loan_products WHERE id=$1 AND active", [input.productId], tx);
    if (!product) throw new UserError("This loan product is not available.");
    checkLimits(product, input.amount, input.installments);
    const app = await one<{ id: string; ref: string }>(
      `INSERT INTO applications (borrower_id, product_id, full_name, mobile, email, address, gcash_number_enc, gcash_last4, amount, purpose, installments)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, ref`,
      [actor.id, product.id, input.fullName, input.mobile, input.email, input.address, encrypt(input.gcash), input.gcash.slice(-4),
        input.amount, input.purpose, input.installments], tx);
    // Fill in a profile that is still incomplete, without overwriting what the borrower saved there.
    await tx.query("UPDATE borrower_profiles SET address=$2, gcash_number_enc=$3, gcash_last4=$4 WHERE user_id=$1 AND address='' AND gcash_number_enc IS NULL",
      [actor.id, input.address, encrypt(input.gcash), input.gcash.slice(-4)]);
    await audit(tx, actor.id, "application.submitted", "application", app!.id, undefined, { ref: app!.ref, amount: input.amount, installments: input.installments });
    await notifyAdmins(tx, { type: "new_application", borrowerId: actor.id, key: `application:${app!.id}:new`,
      message: `${input.fullName} applied for ${peso(input.amount)} (${app!.ref}).` });
    return app!;
  });
}

async function lock(tx: Tx, id: string, allowed: string[], actor: Actor): Promise<Application> {
  const a = await one<Application>("SELECT * FROM applications WHERE id=$1 FOR UPDATE", [id], tx);
  if (!a || (actor.role !== "admin" && a.borrower_id !== actor.id)) throw new UserError("Application not found.");
  if (!allowed.includes(a.status)) throw new UserError(`This cannot be done while the application is ${a.status.replace("_", " ")}.`);
  return a;
}

export async function startReview(actor: Actor, id: string) {
  requireAdmin(actor);
  await inTx(async (tx) => {
    const a = await lock(tx, id, ["pending"], actor);
    await tx.query("UPDATE applications SET status='under_review' WHERE id=$1", [id]);
    await audit(tx, actor.id, "application.review_started", "application", id, { status: a.status }, { status: "under_review" });
  });
}

/** Approve, fixing the amount and a private copy of today's product terms on a new loan. */
export async function approveApplication(actor: Actor, id: string, input: z.infer<typeof approvalInput>): Promise<string> {
  requireAdmin(actor);
  return inTx(async (tx) => {
    const a = await lock(tx, id, ["under_review"], actor);
    if (D(input.amount).gt(a.amount)) throw new UserError("The approved amount cannot be more than the borrower asked for.");
    const p = (await one<Product>("SELECT * FROM loan_products WHERE id=$1 FOR SHARE", [a.product_id], tx))!;
    checkLimits(p, input.amount, input.installments);
    await tx.query("UPDATE applications SET status='approved', decided_by=$2, decided_at=now() WHERE id=$1", [id, actor.id]);
    const loan = await one<{ id: string; ref: string }>(
      `INSERT INTO loans (application_id, borrower_id, principal, monthly_rate, installments, interval_days, penalty_rate, penalty_base, penalty_interval_days)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [id, a.borrower_id, input.amount, p.monthly_rate, input.installments, p.interval_days, p.penalty_rate, p.penalty_base, p.penalty_interval_days], tx);
    await audit(tx, actor.id, "application.approved", "application", id, { status: a.status }, { status: "approved", loan });
    await notify(tx, a.borrower_id, { type: "application_approved", borrowerId: a.borrower_id, loanId: loan!.id, key: `application:${id}:decision`,
      message: `Your application ${a.ref} was approved for ${peso(input.amount)}. Open the loan and confirm your GCash number so the money can be sent.` });
    return loan!.id;
  });
}

export async function rejectApplication(actor: Actor, id: string, reason: string) {
  requireAdmin(actor);
  await inTx(async (tx) => {
    const a = await lock(tx, id, ["under_review"], actor);
    await tx.query("UPDATE applications SET status='rejected', decision_reason=$2, decided_by=$3, decided_at=now() WHERE id=$1", [id, reason, actor.id]);
    await audit(tx, actor.id, "application.rejected", "application", id, { status: a.status }, { status: "rejected", reason });
    await notify(tx, a.borrower_id, { type: "application_rejected", borrowerId: a.borrower_id, key: `application:${id}:decision`,
      message: `Your application ${a.ref} was not approved. Reason: ${reason}` });
  });
}

export async function cancelApplication(actor: Actor, id: string) {
  await inTx(async (tx) => {
    // The loan is locked before the application, the order used when a payout is confirmed, so the two cannot deadlock.
    await tx.query("SELECT 1 FROM loans WHERE application_id=$1 FOR UPDATE", [id]);
    const a = await lock(tx, id, ["pending", "under_review", "approved"], actor);
    if (a.status === "approved") {
      const loan = (await one<{ id: string }>("SELECT id FROM loans WHERE application_id=$1 FOR UPDATE", [id], tx))!;
      if (await one("SELECT 1 FROM payouts WHERE loan_id=$1 AND status <> 'failed'", [loan.id], tx)) {
        throw new UserError("A payout is already in progress, so this can no longer be cancelled.");
      }
      await tx.query("UPDATE loans SET status='cancelled' WHERE id=$1", [loan.id]);
    }
    await tx.query("UPDATE applications SET status='cancelled' WHERE id=$1", [id]);
    await audit(tx, actor.id, "application.cancelled", "application", id, { status: a.status }, { status: "cancelled" });
  });
}
