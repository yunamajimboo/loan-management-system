import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { addDays, today } from "../src/lib/dates";
import { many, one, pool } from "../src/lib/db";
import { UserError } from "../src/lib/errors";
import { manualPayoutInput, repaymentInput } from "../src/lib/validation";
import { findReport, summary } from "../src/reports/definitions";
import { defaultSimulated } from "../src/reports/scope";
import { createAdmin, registerBorrower, type Actor } from "../src/services/accounts";
import { approveApplication, startReview, submitApplication } from "../src/services/applications";
import { confirmReceipt, recordManualPayout, reportNotReceived, withdrawManualPayout } from "../src/services/manual-payouts";
import { authorizePayout, checkUnfinishedPayouts, confirmGcash, reconcile } from "../src/services/payouts";
import { listProducts } from "../src/services/products";
import { recordRepayment, verifyRepayment } from "../src/services/repayments";
import { freshDatabase } from "./setup-db";

let admin: Actor, friend: Actor, stranger: Actor, loanId: string, n = 0;
beforeAll(async () => {
  await freshDatabase("test_manual");
  const mk = async (name: string): Promise<Actor> => ({ id: await registerBorrower({ email: `${name}@example.com`, fullName: name, mobile: "09000000000", password: "x".repeat(12) }), role: "borrower", email: "" });
  admin = { id: await createAdmin("admin@example.com", "x".repeat(12)), role: "admin", email: "" };
  [friend, stranger] = [await mk("friend"), await mk("stranger")];
});
afterAll(() => pool().end());
beforeEach(async () => {
  n++;
  const app = await submitApplication(friend, { email: "f@example.com", fullName: "Friend", mobile: "09000000000", gcash: "09000000000", address: "x",
    productId: (await listProducts(true))[0]!.id, amount: "50", purpose: "x", installments: 4 });
  await startReview(admin, app.id);
  loanId = await approveApplication(admin, app.id, { amount: "50", installments: 4 });
});
const sent = (over = {}) => manualPayoutInput.parse({ amount: "50", reference: `gc 100${n}`, sentOn: today(), ...over });
const status = async () => (await one("SELECT status FROM loans WHERE id=$1", [loanId]))!.status;
const confirmed = () => confirmGcash(friend, loanId, "09170000000");

it("starts the loan only when the borrower confirms, then runs to full repayment", async () => {
  expect(await defaultSimulated()).toBe(true);
  await confirmed();
  const id = await recordManualPayout(admin, loanId, sent());
  expect(await status()).toBe("awaiting_payout");
  await expect(confirmReceipt(admin, id)).rejects.toThrow("Only the borrower");
  await expect(confirmReceipt(stranger, id)).rejects.toThrow("not found");
  await confirmReceipt(friend, id);
  expect(await one("SELECT status, disbursed_on FROM loans WHERE id=$1", [loanId])).toEqual({ status: "active", disbursed_on: today() });
  await expect(confirmReceipt(friend, id)).rejects.toThrow("already settled");

  const r = await recordRepayment(friend, repaymentInput.parse({ loanId, amount: "51.25", method: "gcash", reference: "RP1", paidOn: today() }));
  await verifyRepayment(admin, r);
  expect(await status()).toBe("fully_paid");
  const all = { simulated: false, from: today(), to: today() };
  expect(await summary(all)).toMatchObject({ disbursed: "50.00", collected: "51.25" });
  expect(await summary({ ...all, simulated: true })).toMatchObject({ disbursed: "0", collected: "0" });
  expect((await findReport("funding")!.rows(all)).map((x) => [x.kind, x.in, x.out])).toEqual([["loan sent by hand", null, "50.00"], ["repayment by GCash", "51.25", null]]);
  expect((await findReport("disbursements")!.rows(all))[0]!.method).toBe("sent by hand");
  expect(await defaultSimulated()).toBe(false);
});

it("refuses wrong amounts, dates, people, and an unconfirmed number", async () => {
  await expect(recordManualPayout(admin, loanId, sent())).rejects.toThrow("not confirmed");
  await confirmed();
  await expect(recordManualPayout(friend, loanId, sent())).rejects.toThrow("Only the administrator");
  await expect(recordManualPayout(admin, loanId, sent({ amount: "49.99" }))).rejects.toThrow("exactly");
  await expect(recordManualPayout(admin, loanId, sent({ sentOn: addDays(today(), 1) }))).rejects.toThrow("future");
  await expect(recordManualPayout(admin, loanId, sent({ sentOn: addDays(today(), -1) }))).rejects.toThrow("before the loan");
  await expect(recordManualPayout(admin, loanId, sent({ reference: "GC1001" }))).rejects.toThrow("reference number is already");
  expect(await many("SELECT 1 FROM payouts WHERE loan_id=$1", [loanId])).toHaveLength(0);
});

it("allows one payout per loan, by hand or simulated", async () => {
  await confirmed();
  const r = await Promise.allSettled([recordManualPayout(admin, loanId, sent()), recordManualPayout(admin, loanId, sent({ reference: "OTHER" })), authorizePayout(admin, loanId)]);
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  for (const x of r) if (x.status === "rejected") expect(x.reason).toBeInstanceOf(UserError);
});

it("keeps a missing payment open until the administrator withdraws it, then the reference can be used again", async () => {
  await confirmed();
  const id = await recordManualPayout(admin, loanId, sent());
  await reportNotReceived(friend, id);
  await expect(recordManualPayout(admin, loanId, sent({ reference: "AGAIN" }))).rejects.toThrow("already recorded");
  await expect(withdrawManualPayout(friend, id, "x")).rejects.toThrow("Only the administrator");
  await withdrawManualPayout(admin, id, "Sent to the wrong number and returned");
  const again = await recordManualPayout(admin, loanId, sent());
  await confirmReceipt(friend, again);
  expect(await status()).toBe("active");
});

it("is left alone by the provider's status checks and reconciliation", async () => {
  await confirmed();
  const id = await recordManualPayout(admin, loanId, sent());
  await pool().query("UPDATE payouts SET created_at = now() - interval '1 hour' WHERE id=$1", [id]);
  await checkUnfinishedPayouts();
  expect((await one("SELECT status FROM payouts WHERE id=$1", [id]))!.status).toBe("pending");
  expect((await reconcile()).find((m) => m.payoutId === id)).toBeUndefined();
});
