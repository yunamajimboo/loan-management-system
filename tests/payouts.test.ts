import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { inTx, many, one, pool } from "../src/lib/db";
import { UserError } from "../src/lib/errors";
import { today } from "../src/lib/dates";
import { finishMockPayout, mockProvider, mockWebhook, type MockResult } from "../src/providers/mock";
import type { PayoutProvider } from "../src/providers/types";
import { createAdmin, registerBorrower, type Actor } from "../src/services/accounts";
import { approveApplication, cancelApplication, startReview, submitApplication } from "../src/services/applications";
import { authorizePayout, checkPayout, checkUnfinishedPayouts, confirmGcash, handleWebhook, reconcile } from "../src/services/payouts";
import { listProducts } from "../src/services/products";
import { freshDatabase } from "./setup-db";

let admin: Actor, ana: Actor, loanId: string, appId: string;
beforeAll(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await freshDatabase("test_payouts");
  admin = { id: await createAdmin("admin@example.com", "x".repeat(12)), role: "admin", email: "" };
  ana = { id: await registerBorrower({ email: "ana@example.com", fullName: "Ana", mobile: "09000000000", password: "x".repeat(12) }), role: "borrower", email: "" };
});
afterAll(() => pool().end());
async function newLoan() {
  const p = (await listProducts(true))[0]!;
  appId = (await submitApplication(ana, { email: "ana@example.com", fullName: "Ana", mobile: "09000000000", gcash: "09000000000", address: "x",
    productId: p.id, amount: "50", purpose: "x", installments: 4 })).id;
  await startReview(admin, appId);
  loanId = await approveApplication(admin, appId, { amount: "50", installments: 4 });
}
beforeEach(async () => {
  await set("success", 1000);
  await newLoan();
});

const set = (next: MockResult, balance: number) => pool().query("UPDATE mock_provider_account SET next_result=$1, balance=$2", [next, balance]);
const balance = async () => Number(await mockProvider.balance());
const loan = () => one("SELECT * FROM loans WHERE id=$1", [loanId]);
const payouts = () => many("SELECT * FROM payouts WHERE loan_id=$1 ORDER BY created_at", [loanId]);
const confirm = () => confirmGcash(ana, loanId, "09171112222");
const age = () => pool().query("UPDATE payouts SET created_at = now() - interval '5 minutes' WHERE loan_id=$1", [loanId]);

it("pays out once, then starts the schedule from the confirmed date", async () => {
  await confirm();
  expect(await authorizePayout(admin, loanId)).toBe("succeeded");
  expect(await loan()).toMatchObject({ status: "active", disbursed_on: today() });
  expect((await payouts())[0]).toMatchObject({ simulated: true, status: "succeeded", gcash_last4: "2222" });
  expect((await one("SELECT status FROM applications WHERE id=$1", [appId]))!.status).toBe("disbursed");
  expect(await balance()).toBe(950);
  await expect(authorizePayout(admin, loanId)).rejects.toThrow("not waiting");
});

it("needs an administrator, a confirmed number and enough funds", async () => {
  await expect(authorizePayout(admin, loanId)).rejects.toThrow("not confirmed");
  await expect(confirmGcash({ ...ana, id: randomUUID() }, loanId, "09171112222")).rejects.toThrow("not found");
  await confirm();
  await expect(authorizePayout(ana, loanId)).rejects.toThrow("Only the administrator");
  await set("success", 49.99);
  await expect(authorizePayout(admin, loanId)).rejects.toThrow("Not enough funds");
  expect(await payouts()).toHaveLength(0);
});

it("sends money once when authorised several times at the same moment", async () => {
  await confirm();
  const r = await Promise.allSettled([1, 2, 3, 4].map(() => authorizePayout(admin, loanId)));
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(await payouts()).toHaveLength(1);
  expect(await balance()).toBe(950);
});

it("never deadlocks when authorising, confirming and cancelling collide", async () => {
  for (let round = 0; round < 20; round++) {
    await newLoan();
    await confirm();
    const before = await balance();
    const r = await Promise.allSettled([
      authorizePayout(admin, loanId), cancelApplication(ana, appId), authorizePayout(admin, loanId), confirm(), authorizePayout(admin, loanId), cancelApplication(ana, appId),
    ]);
    for (const x of r) if (x.status === "rejected") expect(x.reason).toBeInstanceOf(UserError);
    const sent = (await loan())!.status === "active";
    expect((await loan())!.status).toBe(sent ? "active" : "cancelled");
    expect(await balance()).toBe(before - (sent ? 50 : 0));
  }
});

it("keeps a pending payout undisbursed until the provider's genuine message", async () => {
  await confirm();
  await set("pending", 1000);
  expect(await authorizePayout(admin, loanId)).toBe("pending");
  expect((await loan())!.status).toBe("awaiting_payout");
  await expect(authorizePayout(admin, loanId)).rejects.toThrow("already in progress");
  await expect(confirm()).rejects.toThrow("already being sent");
  await expect(cancelApplication(admin, appId)).rejects.toThrow("already in progress");

  const id = (await payouts())[0]!.id;
  const early = mockWebhook(id); // genuine, but the provider still says pending
  expect(await handleWebhook(early.body, early.headers)).toBe("ok");
  expect((await loan())!.status).toBe("awaiting_payout");

  const msg = await inTx((tx) => finishMockPayout(tx, id, "succeeded"));
  expect(await handleWebhook(msg.body.replace(id, randomUUID()), msg.headers)).toBe("rejected");
  expect(await handleWebhook(msg.body, new Headers())).toBe("rejected");
  const old = mockWebhook(id, Date.now() - 3_600_000);
  expect(await handleWebhook(old.body, old.headers)).toBe("rejected");
  expect((await loan())!.status).toBe("awaiting_payout");

  await Promise.all([1, 2, 3].map(() => handleWebhook(msg.body, msg.headers)));
  expect((await loan())!.status).toBe("active");
  expect(await balance()).toBe(950);
  expect(await many("SELECT 1 FROM audit_log WHERE action='loan.disbursed' AND entity_id=$1", [loanId])).toHaveLength(1);
});

it("allows a new attempt, or a corrected number, after a failure", async () => {
  await confirm();
  await set("failed", 1000);
  expect(await authorizePayout(admin, loanId)).toBe("failed");
  expect((await loan())!.status).toBe("awaiting_payout");
  await set("success", 1000);
  await confirmGcash(ana, loanId, "09173334444");
  expect(await authorizePayout(admin, loanId)).toBe("succeeded");
  expect((await payouts()).map((p) => [p.status, p.gcash_last4])).toEqual([["failed", "2222"], ["succeeded", "4444"]]);
});

it("treats a lost reply as pending, then finds the money did move", async () => {
  await confirm();
  await set("no_reply", 1000);
  expect(await authorizePayout(admin, loanId)).toBe("pending");
  await age();
  await checkUnfinishedPayouts();
  expect((await loan())!.status).toBe("active");
  expect(await balance()).toBe(950);
});

it("sends again under the same ID when the provider never received it", async () => {
  await confirm();
  const lost: PayoutProvider = { ...mockProvider, send: async () => { throw new Error("connection lost"); } };
  expect(await authorizePayout(admin, loanId, lost)).toBe("pending");
  const id = (await payouts())[0]!.id;
  expect(await checkPayout(id)).toBe("pending"); // too soon: the first request may still arrive
  await age();
  expect(await checkPayout(id)).toBe("succeeded");
  expect(await payouts()).toHaveLength(1);
  expect(await balance()).toBe(950);
});

it("never marks a loan paid out when the provider reports a different amount", async () => {
  await confirm();
  const odd: PayoutProvider = { ...mockProvider, send: async (p) => ({ ...(await mockProvider.send(p)), amount: "5.00" }) };
  expect(await authorizePayout(admin, loanId, odd)).toBe("pending");
  expect((await loan())!.status).toBe("awaiting_payout");
  expect(await many("SELECT 1 FROM notifications WHERE type='payout_conflict' AND loan_id=$1 AND channel='in_app'", [loanId])).toHaveLength(1);
});

it("does not undo a recorded payout when the provider changes its answer", async () => {
  await confirm();
  await authorizePayout(admin, loanId);
  const id = (await payouts())[0]!.id;
  await pool().query("UPDATE mock_provider_payouts SET status='failed' WHERE id=$1", [id]);
  expect(await checkPayout(id)).toBe("succeeded");
  expect((await loan())!.status).toBe("active");
  expect((await reconcile()).find((m) => m.payoutId === id)!.problem).toContain("succeeded here and failed");
  await pool().query("UPDATE mock_provider_payouts SET status='succeeded' WHERE id=$1", [id]);
});

it("reconciles in both directions", async () => {
  await confirm();
  await authorizePayout(admin, loanId);
  const id = (await payouts())[0]!.id;
  const before = await reconcile();
  expect(before.find((m) => m.payoutId === id)).toBeUndefined();
  const stray = randomUUID();
  await mockProvider.send({ id: stray, amount: "7", mobile: "", recipientName: "" });
  const missing: PayoutProvider = { ...mockProvider, list: async () => (await mockProvider.list()).filter((p) => p.id !== id) };
  const found = await reconcile(missing);
  expect(found.find((m) => m.payoutId === id)!.problem).toContain("no record");
  expect(found.find((m) => m.payoutId === stray)!.problem).toContain("not recorded here");
  expect((await one("SELECT mismatches FROM reconciliations ORDER BY id DESC LIMIT 1"))!.mismatches).toHaveLength(found.length);
});
