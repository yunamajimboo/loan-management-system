import type { z } from "zod";
import { audit } from "../lib/audit";
import { decrypt, encrypt } from "../lib/crypto";
import { today } from "../lib/dates";
import { inTx, many, one, type Tx } from "../lib/db";
import { isUniqueViolation, UserError } from "../lib/errors";
import { D, peso } from "../lib/money";
import type { gcashInput } from "../lib/validation";
import { payoutProvider } from "../providers";
import type { PayoutProvider, ProviderPayout } from "../providers/types";
import { requireAdmin, type Actor } from "./accounts";
import { activateLoan, lockLoan } from "./loans";
import { notify, notifyAdmins } from "./notifications";

export type Payout = {
  id: string; loan_id: string; amount: string; status: "created" | "pending" | "succeeded" | "failed"; provider: string; simulated: boolean;
  provider_reference: string | null; failure_reason: string | null; gcash_last4: string | null; created_at: Date; completed_at: Date | null;
};
type Source = "request" | "webhook" | "status_check";
/** How long a request may be in flight before a status check steps in. */
const SETTLE_SECONDS = 60;

const event = (tx: Tx, payoutId: string, source: Source, result: string, detail?: string) =>
  tx.query("INSERT INTO payout_events (payout_id, source, result, detail) VALUES ($1,$2,$3,$4)", [payoutId, source, result, detail ?? null]);

/** The borrower confirms, or corrects, the GCash number for an approved loan. */
export async function confirmGcash(actor: Actor, loanId: string, gcash: z.infer<typeof gcashInput>) {
  await inTx(async (tx) => {
    const loan = await lockLoan(tx, loanId);
    if (loan.borrower_id !== actor.id) throw new UserError("Loan not found.");
    if (loan.status !== "awaiting_payout") throw new UserError("This loan is not waiting for a payout.");
    if (await one("SELECT 1 FROM payouts WHERE loan_id=$1 AND status <> 'failed'", [loanId], tx)) {
      throw new UserError("The money is already being sent, so the number can no longer be changed.");
    }
    await tx.query("UPDATE loans SET gcash_number_enc=$2, gcash_last4=$3, gcash_confirmed_at=now() WHERE id=$1", [loanId, encrypt(gcash), gcash.slice(-4)]);
    await audit(tx, actor.id, "loan.gcash_confirmed", "loan", loanId, undefined, { gcash_last4: gcash.slice(-4) });
    await notifyAdmins(tx, { type: "loan_ready_for_payout", borrowerId: actor.id, loanId, key: `loan:${loanId}:ready`,
      message: `Loan ${loan.ref} is ready to be sent. The borrower confirmed their GCash number.` });
  });
}

/**
 * Send the money for an approved loan. The payout is saved before the provider is called, so a crash
 * or a lost reply leaves a record that blocks a second payout until the first is settled.
 */
export async function authorizePayout(actor: Actor, loanId: string, provider: PayoutProvider = payoutProvider()): Promise<Payout["status"]> {
  requireAdmin(actor);
  let balance: string;
  try {
    balance = await provider.balance();
  } catch (e) {
    console.error("balance check failed", e);
    throw new UserError("The payment provider could not confirm the available balance. Nothing was sent.");
  }
  let request: { id: string; amount: string; mobile: string; recipientName: string };
  try {
    request = await inTx(async (tx) => {
      const loan = await lockLoan(tx, loanId);
      if (loan.status !== "awaiting_payout") throw new UserError("This loan is not waiting for a payout.");
      const extra = (await one<{ gcash_number_enc: string | null; gcash_last4: string; full_name: string }>(
        "SELECT l.gcash_number_enc, l.gcash_last4, a.full_name FROM loans l JOIN applications a ON a.id=l.application_id WHERE l.id=$1", [loanId], tx))!;
      if (!extra.gcash_number_enc) throw new UserError("The borrower has not confirmed their GCash number yet.");
      if (D(balance).lt(loan.principal)) throw new UserError(`Not enough funds. ${peso(balance)} is available and ${peso(loan.principal)} is needed.`);
      const p = await one<{ id: string }>(
        "INSERT INTO payouts (loan_id, amount, provider, simulated, gcash_last4, authorized_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
        [loanId, loan.principal, provider.name, provider.simulated, extra.gcash_last4, actor.id], tx);
      await audit(tx, actor.id, "payout.authorized", "payout", p!.id, undefined,
        { loan: loan.ref, amount: loan.principal, provider: provider.name, simulated: provider.simulated, gcash_last4: extra.gcash_last4 });
      return { id: p!.id, amount: loan.principal, mobile: decrypt(extra.gcash_number_enc), recipientName: extra.full_name };
    });
  } catch (e) {
    if (isUniqueViolation(e, "payouts_one_live")) throw new UserError("A payout for this loan is already in progress.");
    throw e;
  }
  return submit(provider, request, "request");
}

async function submit(provider: PayoutProvider, request: Parameters<PayoutProvider["send"]>[0], source: Source): Promise<Payout["status"]> {
  let reply: ProviderPayout;
  try {
    reply = await provider.send(request);
  } catch (e) {
    // No reply does not mean it failed: the money may have moved. Keep it pending and ask later.
    console.error("no usable reply for payout", request.id, (e as Error).message);
    await inTx(async (tx) => {
      await tx.query("UPDATE payouts SET status='pending' WHERE id=$1 AND status='created'", [request.id]);
      await event(tx, request.id, source, "no_reply");
    });
    return "pending";
  }
  return applyReply(provider, request.id, reply, source);
}

/** Record what the provider says. This is the only place a payout, and so a loan, becomes successful. */
async function applyReply(provider: PayoutProvider, id: string, r: ProviderPayout, source: Source): Promise<Payout["status"]> {
  return inTx(async (tx) => {
    const found = await one<{ loan_id: string }>("SELECT loan_id FROM payouts WHERE id=$1 AND provider=$2", [id, provider.name], tx);
    if (!found) throw new Error(`unknown payout ${id}`);
    // Always lock the loan before its payouts, as authorizePayout does. The other order can deadlock with a second click.
    await lockLoan(tx, found.loan_id);
    const p = (await one<Payout>("SELECT * FROM payouts WHERE id=$1 FOR UPDATE", [id], tx))!;
    if (p.status === r.status && p.status !== "pending") return p.status; // a repeated message changes nothing

    const problem = r.id !== id || !D(r.amount).eq(p.amount) ? `the provider reports ${peso(r.amount)} instead of ${peso(p.amount)}`
      : p.status === "succeeded" || p.status === "failed" ? `the provider now says ${r.status}, but it was recorded as ${p.status}` : null;
    if (problem) {
      const last = await one<{ result: string; detail: string }>("SELECT result, detail FROM payout_events WHERE payout_id=$1 ORDER BY id DESC LIMIT 1", [id], tx);
      if (last?.detail !== problem) await event(tx, id, source, "conflict", problem); // do not log the same conflict every minute
      if (p.status === "created") await tx.query("UPDATE payouts SET status='pending' WHERE id=$1", [id]);
      await notifyAdmins(tx, { type: "payout_conflict", loanId: p.loan_id, highPriority: true, key: `payout:${id}:conflict:${r.status}`,
        message: `Payout ${r.reference} needs your review: ${problem}. Nothing was changed automatically.` });
      return p.status === "created" ? "pending" : p.status;
    }

    if (p.status !== r.status || source !== "status_check") await event(tx, id, source, r.status, r.failureReason);
    if (p.status === r.status) return p.status;
    await tx.query("UPDATE payouts SET status=$2, provider_reference=$3, failure_reason=$4, completed_at=$5 WHERE id=$1",
      [id, r.status, r.reference, r.failureReason ?? null, r.status === "pending" ? null : (r.completedAt ?? new Date())]);
    await audit(tx, null, "payout.status_changed", "payout", id, { status: p.status }, { status: r.status, reference: r.reference, reason: r.failureReason });

    if (r.status === "succeeded") await activateLoan(tx, id, today(r.completedAt ?? new Date()));
    if (r.status === "failed") {
      const loan = await lockLoan(tx, p.loan_id);
      await notifyAdmins(tx, { type: "payout_failed", borrowerId: loan.borrower_id, loanId: loan.id, highPriority: true, key: `payout:${id}:failed`,
        message: `The ${p.simulated ? "simulated " : ""}payout of ${peso(p.amount)} for loan ${loan.ref} failed: ${r.failureReason ?? "no reason given"}. You can try again.` });
      await notify(tx, loan.borrower_id, { type: "payout_delayed", borrowerId: loan.borrower_id, loanId: loan.id, key: `payout:${id}:failed`,
        message: `We could not send the money for loan ${loan.ref} yet. Please check that your GCash number is correct.` });
    }
    return r.status;
  });
}

/** Ask the provider about one unfinished payout. If it never arrived, send it again under the same ID. */
export async function checkPayout(id: string, provider: PayoutProvider = payoutProvider(), source: Source = "status_check"): Promise<Payout["status"]> {
  const p = await one<Payout & { gcash_number_enc: string; full_name: string }>(
    `SELECT p.*, l.gcash_number_enc, a.full_name FROM payouts p JOIN loans l ON l.id=p.loan_id JOIN applications a ON a.id=l.application_id
     WHERE p.id=$1 AND p.provider=$2`, [id, provider.name]);
  if (!p) throw new UserError("Payout not found.");
  const found = await provider.find(id);
  if (found) return applyReply(provider, id, found, source);
  if (p.status !== "created" && p.status !== "pending") return p.status;
  if (Date.now() - p.created_at.getTime() < SETTLE_SECONDS * 1000) return p.status; // the first request may still be on its way
  return submit(provider, { id, amount: p.amount, mobile: decrypt(p.gcash_number_enc), recipientName: p.full_name }, source);
}

export async function checkUnfinishedPayouts(provider: PayoutProvider = payoutProvider()): Promise<number> {
  const rows = await many<{ id: string }>(
    "SELECT id FROM payouts WHERE provider=$1 AND status IN ('created','pending') AND created_at < now() - make_interval(secs => $2) ORDER BY created_at LIMIT 100",
    [provider.name, SETTLE_SECONDS]);
  for (const { id } of rows) await checkPayout(id, provider).catch((e) => console.error("status check failed for payout", id, e));
  return rows.length;
}

/** A message from the provider only says which payout changed. The status itself is always fetched from the provider. */
export async function handleWebhook(body: string, headers: Headers, provider: PayoutProvider = payoutProvider()): Promise<"ok" | "rejected"> {
  let id: string | null = null;
  try {
    id = provider.readWebhook(body, headers);
  } catch { /* not a message we can read */ }
  if (!id) return "rejected";
  await checkPayout(id, provider, "webhook");
  return "ok";
}

export type Mismatch = { payoutId: string; reference: string | null; problem: string };

/** Compare our payouts with the provider's records, in both directions. */
export async function reconcile(provider: PayoutProvider = payoutProvider(), day = today()): Promise<Mismatch[]> {
  const theirs = new Map((await provider.list()).map((p) => [p.id, p]));
  const ours = await many<Payout>("SELECT * FROM payouts WHERE provider=$1", [provider.name]);
  const mismatches: Mismatch[] = [];
  for (const p of ours) {
    const t = theirs.get(p.id);
    theirs.delete(p.id);
    const add = (problem: string) => mismatches.push({ payoutId: p.id, reference: t?.reference ?? p.provider_reference, problem });
    if (!t) add(`Recorded here as ${p.status}, but the provider has no record of it`);
    else if (!D(t.amount).eq(p.amount)) add(`Amount is ${peso(p.amount)} here and ${peso(t.amount)} at the provider`);
    else if (t.status !== p.status) add(`Status is ${p.status} here and ${t.status} at the provider`);
    else if (p.status !== "pending" && t.reference !== p.provider_reference) add("The reference numbers differ");
  }
  for (const t of theirs.values()) mismatches.push({ payoutId: t.id, reference: t.reference, problem: `The provider has a ${t.status} payout of ${peso(t.amount)} that is not recorded here` });
  await inTx(async (tx) => {
    await tx.query("INSERT INTO reconciliations (provider, checked, mismatches) VALUES ($1,$2,$3)", [provider.name, ours.length, JSON.stringify(mismatches)]);
    if (mismatches.length) {
      await notifyAdmins(tx, { type: "reconciliation_mismatch", highPriority: true, key: `reconcile:${provider.name}:${day}:${mismatches.length}`,
        message: `${mismatches.length} payout${mismatches.length === 1 ? " does" : "s do"} not match the payment provider's records. Open Payouts to review.` });
    }
  });
  return mismatches;
}
