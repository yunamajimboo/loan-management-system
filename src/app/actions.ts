"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { inTx } from "@/lib/db";
import { UserError } from "@/lib/errors";
import { clearSessionCookie, currentToken, homeFor, requireRole, setSessionCookie } from "@/lib/session";
import {
  applicationInput, approvalInput, email, gcashInput, manualPayoutInput, mockInput, productInput, profileInput, reasonInput, registerInput, repaymentAccountInput, repaymentInput,
} from "@/lib/validation";
import { finishMockPayout, setMockSettings } from "@/providers/mock";
import * as accounts from "@/services/accounts";
import * as applications from "@/services/applications";
import * as manual from "@/services/manual-payouts";
import { markAllRead } from "@/services/notifications";
import * as payouts from "@/services/payouts";
import { saveProduct } from "@/services/products";
import * as qr from "@/services/qr-pictures";
import { saveRepaymentAccount as saveAccount } from "@/services/repayment-account";
import * as repayments from "@/services/repayments";

export type FormState = { error?: string; done?: string };

/** Run a change and turn expected problems into a message for the form. Anything unexpected stays private. */
async function attempt<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; state: FormState }> {
  try {
    const value = await fn();
    revalidatePath("/", "layout");
    return { ok: true, value };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, state: { error: e.message } };
    if (e instanceof z.ZodError) return { ok: false, state: { error: e.issues[0]!.message } };
    console.error(e);
    return { ok: false, state: { error: "Something went wrong and nothing was saved. Try again." } };
  }
}
const id = (f: FormData) => z.uuid("This item could not be found.").parse(f.get("id"));

export async function signIn(_: FormState, f: FormData): Promise<FormState> {
  const r = await attempt(async () => {
    const s = await accounts.signIn(email.parse(f.get("email")), String(f.get("password") ?? ""));
    await setSessionCookie(s.token);
    return s.role;
  });
  if (!r.ok) return r.state;
  redirect(homeFor(r.value));
}

export async function register(_: FormState, f: FormData): Promise<FormState> {
  const r = await attempt(async () => {
    const input = registerInput.parse(Object.fromEntries(f));
    await accounts.registerBorrower(input);
    await setSessionCookie((await accounts.signIn(input.email, input.password)).token);
  });
  if (!r.ok) return r.state;
  redirect("/my");
}

export async function signOut() {
  const token = await currentToken();
  if (token) await accounts.signOut(token);
  await clearSessionCookie();
  redirect("/login");
}

export async function saveProfile(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("borrower");
  const r = await attempt(() => accounts.saveProfile(actor, profileInput.parse(Object.fromEntries(f))));
  return r.ok ? { done: "Your information is saved." } : r.state;
}

export async function apply(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("borrower");
  const r = await attempt(() => applications.submitApplication(actor, applicationInput.parse({ ...Object.fromEntries(f), email: f.get("email") })));
  if (!r.ok) return r.state;
  redirect(`/my/applications/${r.value.id}`);
}

export async function cancelApplication(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole();
  const r = await attempt(() => applications.cancelApplication(actor, id(f)));
  return r.ok ? { done: "The application is cancelled." } : r.state;
}

export async function startReview(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => applications.startReview(actor, id(f)));
  return r.ok ? {} : r.state;
}

export async function approve(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => applications.approveApplication(actor, id(f), approvalInput.parse(Object.fromEntries(f))));
  if (!r.ok) return r.state;
  redirect(`/admin/loans/${r.value}`);
}

export async function reject(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => applications.rejectApplication(actor, id(f), reasonInput.parse(f.get("reason"))));
  return r.ok ? { done: "The application is rejected and the borrower was told why." } : r.state;
}

export async function recordRepayment(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole();
  const r = await attempt(() => repayments.recordRepayment(actor, repaymentInput.parse(Object.fromEntries(f))));
  if (!r.ok) return r.state;
  return { done: actor.role === "admin" ? "The payment is recorded and verified." : "Payment submitted. Your balance changes once the administrator verifies it." };
}

export async function verifyRepayment(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => repayments.verifyRepayment(actor, id(f)));
  return r.ok ? { done: "Verified." } : r.state;
}

export async function rejectRepayment(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => repayments.rejectRepayment(actor, id(f), reasonInput.parse(f.get("reason"))));
  return r.ok ? { done: "Rejected." } : r.state;
}

export async function saveLoanProduct(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => saveProduct(actor, f.get("id") ? id(f) : null, productInput.parse({ ...Object.fromEntries(f), active: f.get("active") ?? undefined })));
  if (!r.ok) return r.state;
  redirect("/admin/products");
}

export async function setBorrowerStatus(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => accounts.setBorrowerStatus(actor, id(f), z.enum(["active", "disabled"]).parse(f.get("status"))));
  return r.ok ? {} : r.state;
}

export async function markAlertsRead(_: FormState, _f: FormData): Promise<FormState> {
  const actor = await requireRole();
  await attempt(() => markAllRead(actor.id));
  return {};
}

export async function confirmGcash(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("borrower");
  const r = await attempt(() => payouts.confirmGcash(actor, id(f), gcashInput.parse(f.get("gcash"))));
  return r.ok ? { done: "Your GCash number is confirmed." } : r.state;
}

const PAYOUT_MESSAGES = {
  created: "The payout is being sent.",
  pending: "The provider has not confirmed the payout yet. The loan will start once it does.",
  succeeded: "The provider confirmed the payout. The repayment schedule has started.",
};

export async function authorizePayout(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => payouts.authorizePayout(actor, id(f)));
  if (!r.ok) return r.state;
  return r.value === "failed" ? { error: "The payout failed. The reason is in the payout history." } : { done: PAYOUT_MESSAGES[r.value] };
}

export async function checkPayout(_: FormState, f: FormData): Promise<FormState> {
  await requireRole("admin");
  const r = await attempt(() => payouts.checkPayout(id(f)));
  if (!r.ok) return r.state;
  return r.value === "failed" ? { error: "The payout failed. The reason is in the payout history." } : { done: PAYOUT_MESSAGES[r.value] };
}

export async function reconcilePayouts(_: FormState, _f: FormData): Promise<FormState> {
  await requireRole("admin");
  const r = await attempt(() => payouts.reconcile());
  if (!r.ok) return r.state;
  return r.value.length ? { error: `${r.value.length} payouts do not match.` } : { done: "Everything matches." };
}

export async function saveSimulator(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(async () => {
    const input = mockInput.parse(Object.fromEntries(f));
    await inTx(async (tx) => {
      await setMockSettings(tx, input.balance, input.next);
      await audit(tx, actor.id, "simulator.changed", "mock_provider", "mock", undefined, input);
    });
  });
  return r.ok ? { done: "Saved." } : r.state;
}

/** Finish a simulated payout, then deliver its signed message exactly as a real provider's would arrive. */
export async function finishSimulatedPayout(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(async () => {
    const as = z.enum(["succeeded", "failed"]).parse(f.get("as"));
    const message = await inTx(async (tx) => {
      await audit(tx, actor.id, "simulator.payout_finished", "mock_provider", id(f), undefined, { as });
      return finishMockPayout(tx, id(f), as);
    });
    await payouts.handleWebhook(message.body, message.headers);
  });
  return r.ok ? { done: "Done." } : r.state;
}

export async function recordManualPayout(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => manual.recordManualPayout(actor, id(f), manualPayoutInput.parse(Object.fromEntries(f))));
  return r.ok ? { done: "Recorded. The borrower was asked to confirm." } : r.state;
}

export async function withdrawManualPayout(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => manual.withdrawManualPayout(actor, id(f), reasonInput.parse(f.get("reason"))));
  return r.ok ? { done: "The record is withdrawn." } : r.state;
}

export async function confirmReceipt(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("borrower");
  const r = await attempt(() => manual.confirmReceipt(actor, id(f)));
  return r.ok ? { done: "Thank you. Your loan has started." } : r.state;
}

export async function reportNotReceived(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("borrower");
  const r = await attempt(() => manual.reportNotReceived(actor, id(f)));
  return r.ok ? { done: "The administrator was told and will check." } : r.state;
}

export async function saveRepaymentAccount(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => saveAccount(actor, repaymentAccountInput.parse(Object.fromEntries(f))));
  return r.ok ? { done: "Saved. Borrowers with an active loan can see it." } : r.state;
}

export async function saveBorrowerQr(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("borrower");
  const r = await attempt(() => qr.saveBorrowerQr(actor, f.get("picture")));
  return r.ok ? { done: "Your QR picture is saved." } : r.state;
}

export async function saveRepaymentQr(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireRole("admin");
  const r = await attempt(() => qr.saveRepaymentQr(actor, f.get("picture")));
  return r.ok ? { done: "Your QR picture is saved. Borrowers with an active loan can see it." } : r.state;
}
