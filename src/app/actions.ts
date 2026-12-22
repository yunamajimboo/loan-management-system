"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { UserError } from "@/lib/errors";
import { clearSessionCookie, currentToken, homeFor, requireRole, setSessionCookie } from "@/lib/session";
import {
  applicationInput, approvalInput, email, productInput, profileInput, reasonInput, registerInput, repaymentInput,
} from "@/lib/validation";
import * as accounts from "@/services/accounts";
import * as applications from "@/services/applications";
import { markAllRead } from "@/services/notifications";
import { saveProduct } from "@/services/products";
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
