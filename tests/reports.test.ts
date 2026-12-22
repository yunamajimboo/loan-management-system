import { afterAll, beforeAll, expect, it } from "vitest";
import { inTx, one, pool } from "../src/lib/db";
import { setMockSettings } from "../src/providers/mock";
import { findReport, monthly, REPORTS, summary, totals, type Scope } from "../src/reports/definitions";
import { toExcel, toPdf } from "../src/reports/render";
import { createAdmin, registerBorrower, type Actor } from "../src/services/accounts";
import { approveApplication, rejectApplication, startReview, submitApplication } from "../src/services/applications";
import { activateLoan, runDailyCheck } from "../src/services/loans";
import { authorizePayout, confirmGcash } from "../src/services/payouts";
import { listProducts } from "../src/services/products";
import { recordRepayment } from "../src/services/repayments";
import { addDays, today } from "../src/lib/dates";
import { freshDatabase } from "./setup-db";

const now = today();
const scope = (simulated: boolean): Scope => ({ simulated, from: addDays(now, -60), to: now });
const total = async (id: string, s: Scope) => { const r = findReport(id)!; return totals(r, await r.rows(s)); };

beforeAll(async () => {
  await freshDatabase("test_reports");
  const admin: Actor = { id: await createAdmin("a@example.com", "x".repeat(12)), role: "admin", email: "" };
  const who: Actor = { id: await registerBorrower({ email: "b@example.com", fullName: "=Niño ₱ Test", mobile: "09000000000", password: "x".repeat(12) }), role: "borrower", email: "" };
  const product = (await listProducts(true))[0]!.id;
  const apply = async () => {
    const { id } = await submitApplication(who, { email: "b@example.com", fullName: "=Niño ₱ Test", mobile: "09000000000", gcash: "09000000000", address: "x", productId: product, amount: "50", purpose: "x", installments: 4 });
    await startReview(admin, id);
    return id;
  };
  const approve = async () => approveApplication(admin, await apply(), { amount: "50", installments: 4 });
  await rejectApplication(admin, await apply(), "Incomplete");
  // A simulated loan 20 days old with one payment, one sent through the mock provider, and one marked as real.
  for (const [simulated, ref] of [[true, "S"], [false, "R"]] as const) {
    const loanId = await approve();
    await inTx(async (tx) => {
      const p = await one<{ id: string }>("INSERT INTO payouts (loan_id, amount, status, provider, simulated, completed_at) VALUES ($1,50,'succeeded','other',$2, now() - interval '20 days') RETURNING id", [loanId, simulated], tx);
      await activateLoan(tx, p!.id, addDays(now, -20));
    });
    if (simulated) await recordRepayment(admin, { loanId, amount: "10", method: "cash", reference: ref, paidOn: addDays(now, -6) });
  }
  const loanId = await approve();
  await confirmGcash(who, loanId, "09000000000");
  await authorizePayout(admin, loanId);
  await inTx((tx) => setMockSettings(tx, "2000", "success"));
  await runDailyCheck();
});
afterAll(() => pool().end());

it("never mixes simulated and real money", async () => {
  expect(await summary(scope(true))).toMatchObject({ disbursed: "100.00", collected: "10.00", loansSent: 2, overdueLoans: 1 });
  expect(await summary(scope(false))).toMatchObject({ disbursed: "50.00", collected: "0", loansSent: 1, overdueLoans: 1 });
  expect((await total("disbursements", scope(true)))!.sent).toBe("100.00");
  expect(await findReport("funding")!.rows(scope(false))).toEqual([]);
});

it("agrees across reports, the summary and the loans themselves", async () => {
  const s = await summary({ simulated: true });
  const balances = (await total("balances", scope(true)))!;
  expect(Number(balances.principal_left)).toBe(Number(s.outstandingPrincipal));
  expect(Number((await total("overdue", scope(true)))!.overdue_amount)).toBe(Number(s.overdueAmount));
  // 10.00 paid on a 13.75 installment leaves 3.75, plus a 5% penalty of 0.19.
  expect(Number(s.overdueAmount)).toBe(3.94);
  const c = (await total("daily-collections", scope(true)))!;
  expect([c.amount, c.interest, c.principal]).toEqual(["10.00", "1.25", "8.75"]);
  expect((await total("monthly-collections", scope(true)))!.amount).toBe("10.00");
  const months = await monthly(true, addDays(now.slice(0, 8) + "01", -150).slice(0, 8) + "01");
  expect(months).toHaveLength(6);
});

it("limits dated reports to the chosen dates", async () => {
  const early = { simulated: true, from: "2020-01-01", to: "2020-12-31" };
  for (const r of REPORTS.filter((x) => x.dated && x.id !== "summary")) expect(await r.rows(early), r.id).toEqual([]);
  expect(await summary(early)).toMatchObject({ applications: 0, disbursed: "0", collected: "0" });
});

it("shows a funding history that adds up to the balance", async () => {
  const rows = await findReport("funding")!.rows(scope(true));
  expect(rows.map((r) => [r.kind, r.in, r.out, r.balance])).toEqual([
    ["opening balance", "1000.00", null, "1000.00"], ["payout", null, "50.00", "950.00"], ["adjustment", "1050.00", null, "2000.00"],
  ]);
});

it("writes every report as Excel and PDF", async () => {
  for (const r of REPORTS) {
    const rows = await r.rows(scope(true));
    expect(rows.length, r.id).toBeGreaterThan(0);
    expect((await toExcel(r, rows, scope(true))).subarray(0, 2).toString()).toBe("PK");
    expect((await toPdf(r, rows, scope(true))).subarray(0, 5).toString()).toBe("%PDF-");
  }
});
