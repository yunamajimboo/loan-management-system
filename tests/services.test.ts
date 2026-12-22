import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { inTx, many, one, pool } from "../src/lib/db";
import { decrypt } from "../src/lib/crypto";
import { freshDatabase } from "./setup-db";
import { applicationInput, productInput, repaymentInput } from "../src/lib/validation";
import { actorForToken, createAdmin, registerBorrower, setBorrowerStatus, signIn, type Actor } from "../src/services/accounts";
import { approveApplication, cancelApplication, rejectApplication, startReview, submitApplication } from "../src/services/applications";
import { activateLoan, runDailyCheck } from "../src/services/loans";
import { sendQueuedEmails } from "../src/services/notifications";
import { listProducts, saveProduct } from "../src/services/products";
import { recordRepayment, rejectRepayment, verifyRepayment } from "../src/services/repayments";

let admin: Actor, ana: Actor, ben: Actor, productId: string;
const START = "2027-01-04";
const PASSWORD = "correct horse battery";

beforeAll(async () => {
  await freshDatabase("test_services");
});
let run = 0;
beforeEach(async () => {
  await pool().query("UPDATE users SET created_at = now() - interval '2 hours'"); // stay under the hourly limit
  run++;
  const mk = async (n: string): Promise<Actor> => {
    const email = `${n}${run}@example.com`;
    return { id: await registerBorrower({ email, fullName: n, mobile: "09000000000", password: PASSWORD }), role: "borrower", email };
  };
  await pool().query("UPDATE users SET status='disabled' WHERE role='admin'");
  admin = { id: await createAdmin(`admin${run}@example.com`, PASSWORD), role: "admin", email: "" };
  [ana, ben] = [await mk("ana"), await mk("ben")];
  productId = (await listProducts(true))[0]!.id;
});
afterAll(() => pool().end());

const form = (over = {}) => applicationInput.parse({
  fullName: "Ana", mobile: "+63 900 000 0000", email: "ANA@example.com", address: "Quezon City", gcash: "09171234567",
  productId, amount: "50", purpose: "Test", installments: "4", ...over,
});
const payment = (loanId: string, amount: string, paidOn: string, reference: string) =>
  repaymentInput.parse({ loanId, amount, paidOn, reference, method: "gcash" });
const count = async (sql: string, p: unknown[]) => (await one<{ n: number }>(`SELECT count(*)::int n FROM ${sql}`, p))!.n;

async function approved(who = ana) {
  const app = await submitApplication(who, form());
  await startReview(admin, app.id);
  return { app, loanId: await approveApplication(admin, app.id, { amount: "50", installments: 4 }) };
}
async function confirmPayout(loanId: string, asOf = START) {
  await inTx(async (tx) => {
    const p = await one<{ id: string }>("INSERT INTO payouts (loan_id, amount, status, provider, simulated) VALUES ($1,50,'succeeded','test',true) RETURNING id", [loanId], tx);
    await activateLoan(tx, p!.id, START, asOf);
  });
}
async function active(who = ana) {
  const a = await approved(who);
  await confirmPayout(a.loanId);
  return a.loanId;
}
const loan = (id: string) => one("SELECT * FROM loans WHERE id=$1", [id]);

describe("accounts", () => {
  it("signs in, and locks after five failures", async () => {
    const { token, role } = await signIn(ana.email, PASSWORD);
    expect(role).toBe("borrower");
    expect((await actorForToken(token))!.id).toBe(ana.id);
    for (let i = 0; i < 5; i++) await expect(signIn(ana.email, "wrong")).rejects.toThrow("incorrect");
    await expect(signIn(ana.email, PASSWORD)).rejects.toThrow("Too many");
  });
  it("holds the limit when many guesses arrive at once", async () => {
    const r = await Promise.allSettled(Array.from({ length: 12 }, () => signIn(ben.email, "wrong")));
    expect(r.filter((x) => x.status === "rejected" && x.reason.message.includes("incorrect")).length).toBeLessThanOrEqual(5);
  });
  it("limits how many accounts can be created in an hour", async () => {
    await pool().query("INSERT INTO users (email, password_hash, role) SELECT 'bulk'||g||'@example.com', 'x', 'borrower' FROM generate_series(1,30) g");
    await expect(registerBorrower({ email: "late@example.com", fullName: "Late", mobile: "09000000000", password: PASSWORD })).rejects.toThrow("Too many new accounts");
  });
  it("ends sessions when an account is disabled", async () => {
    const { token } = await signIn(ana.email, PASSWORD);
    await setBorrowerStatus(admin, ana.id, "disabled");
    expect(await actorForToken(token)).toBeUndefined();
    await expect(signIn(ana.email, PASSWORD)).rejects.toThrow("disabled");
  });
});

describe("applications", () => {
  it("stores the GCash number encrypted and normalises phone numbers", async () => {
    const { id } = await submitApplication(ana, form());
    const a = (await one("SELECT * FROM applications WHERE id=$1", [id]))!;
    expect(a.gcash_number_enc).not.toContain("1234567");
    expect(decrypt(a.gcash_number_enc)).toBe("09171234567");
    expect(a.mobile).toBe("09000000000");
  });
  it("enforces product limits", async () => {
    await expect(submitApplication(ana, form({ amount: "50.01" }))).rejects.toThrow("between");
    await expect(submitApplication(ana, form({ installments: "3" }))).rejects.toThrow("terms");
  });
  it("only lets the administrator decide, and only in order", async () => {
    const { id } = await submitApplication(ana, form());
    await expect(startReview(ana, id)).rejects.toThrow("Only the administrator");
    await expect(approveApplication(admin, id, { amount: "50", installments: 4 })).rejects.toThrow("pending");
    await startReview(admin, id);
    await expect(approveApplication(ana, id, { amount: "50", installments: 4 })).rejects.toThrow("Only the administrator");
    await rejectApplication(admin, id, "Incomplete");
    await expect(approveApplication(admin, id, { amount: "50", installments: 4 })).rejects.toThrow("rejected");
  });
  it("creates one loan when approved twice at once", async () => {
    const { id } = await submitApplication(ana, form());
    await startReview(admin, id);
    const r = await Promise.allSettled([1, 2, 3].map(() => approveApplication(admin, id, { amount: "50", installments: 4 })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });
  it("lets only the owner cancel, and not once a payout exists", async () => {
    const { app, loanId } = await approved();
    await expect(cancelApplication(ben, app.id)).rejects.toThrow("not found");
    await one("INSERT INTO payouts (loan_id, amount, status, provider, simulated) VALUES ($1,50,'pending','test',true)", [loanId]);
    await expect(cancelApplication(ana, app.id)).rejects.toThrow("payout");
  });
});

describe("loans", () => {
  it("keeps approved terms when the product changes", async () => {
    const { loanId } = await approved();
    const p = (await listProducts())[0]!;
    const edit = (rate: string) => productInput.parse({
      name: p.name, minAmount: "10", maxAmount: "50", monthlyRate: rate, termOptions: "2,4,6", intervalDays: "15",
      penaltyRate: "5", penaltyBase: "overdue_amount", penaltyIntervalDays: "30", active: "on" });
    await saveProduct(admin, p.id, edit("9"));
    expect(Number((await loan(loanId))!.monthly_rate)).toBe(0.05);
    await saveProduct(admin, p.id, edit("5"));
    await expect(saveProduct(ana, p.id, edit("1"))).rejects.toThrow("Only the administrator");
  });
  it("cannot start before the payout is confirmed, or be paid out twice", async () => {
    const { loanId } = await approved();
    await expect(inTx(async (tx) => {
      const p = await one<{ id: string }>("INSERT INTO payouts (loan_id, amount, status, provider, simulated) VALUES ($1,50,'pending','test',true) RETURNING id", [loanId], tx);
      await activateLoan(tx, p!.id, START, START);
    })).rejects.toThrow("not confirmed");
    expect((await loan(loanId))!.status).toBe("awaiting_payout");
    await confirmPayout(loanId);
    expect((await loan(loanId))!.status).toBe("active");
    await expect(confirmPayout(loanId)).rejects.toThrow("payouts_one_live");
  });
});

describe("repayments", () => {
  it("changes nothing until verified, then updates the balance", async () => {
    const id = await active();
    const r = await recordRepayment(ana, payment(id, "13.75", "2027-01-19", "R1"), "2027-01-19");
    expect(await count("installments WHERE loan_id=$1 AND status='fully_paid'", [id])).toBe(0);
    await expect(verifyRepayment(ana, r)).rejects.toThrow("Only the administrator");
    await verifyRepayment(admin, r, "2027-01-20");
    expect(await count("installments WHERE loan_id=$1 AND status='fully_paid'", [id])).toBe(1);
    await expect(verifyRepayment(admin, r, "2027-01-20")).rejects.toThrow("already verified");
  });
  it("refuses duplicates, other people's loans, future dates and overpayment", async () => {
    const id = await active();
    await recordRepayment(ana, payment(id, "5", "2027-01-10", "dup 1"), "2027-01-10");
    await expect(recordRepayment(ana, payment(id, "5", "2027-01-10", "DUP1"), "2027-01-10")).rejects.toThrow("already recorded");
    await expect(recordRepayment(ben, payment(id, "5", "2027-01-10", "R2"), "2027-01-10")).rejects.toThrow("not found");
    await expect(recordRepayment(ana, payment(id, "5", "2027-01-11", "R3"), "2027-01-10")).rejects.toThrow("future");
    await expect(recordRepayment(admin, payment(id, "60", "2027-01-10", "R4"), "2027-01-10")).rejects.toThrow("more than");
    expect(await count("repayments WHERE loan_id=$1", [id])).toBe(1);
  });
  it("verifies a payment once when two clicks race", async () => {
    const id = await active();
    const r = await recordRepayment(ana, payment(id, "13.75", "2027-01-19", "RACE"), "2027-01-19");
    const out = await Promise.allSettled([1, 2, 3].map(() => verifyRepayment(admin, r, "2027-01-19")));
    expect(out.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(Number((await one("SELECT sum(principal_paid + interest_paid) s FROM installments WHERE loan_id=$1", [id]))!.s)).toBe(13.75);
  });
  it("removes the penalty when an on-time payment is verified late", async () => {
    const id = await active();
    const r = await recordRepayment(ana, payment(id, "13.75", "2027-01-19", "LATE1"), "2027-01-19");
    await runDailyCheck("2027-01-21");
    expect(await count("penalties p JOIN installments i ON i.id=p.installment_id WHERE i.loan_id=$1", [id])).toBe(1);
    await verifyRepayment(admin, r, "2027-01-22");
    expect(await count("penalties p JOIN installments i ON i.id=p.installment_id WHERE i.loan_id=$1", [id])).toBe(0);
    expect((await loan(id))!.monitor_status).toBe("active");
  });
  it("lets a rejected reference be entered again", async () => {
    const id = await active();
    const r = await recordRepayment(ana, payment(id, "5", "2027-01-10", "AGAIN"), "2027-01-10");
    await rejectRepayment(admin, r, "Wrong amount");
    await recordRepayment(ana, payment(id, "6", "2027-01-10", "AGAIN"), "2027-01-10");
  });
  it("closes the loan when everything is paid", async () => {
    const id = await active();
    await recordRepayment(admin, payment(id, "51.25", "2027-01-08", "FULL"), "2027-01-08");
    expect(await loan(id)).toMatchObject({ status: "fully_paid", monitor_status: "fully_paid" });
  });
});

describe("daily check", () => {
  const types = async (loanId: string, who: string) =>
    (await many<{ type: string }>("SELECT type FROM notifications WHERE loan_id=$1 AND recipient_id=$2 AND channel='in_app' AND type LIKE ANY('{payment_%,loan_at_%,loan_over%,loan_crit%}') ORDER BY created_at, type", [loanId, who])).map((r) => r.type);

  it("sends each reminder once, on the right day", async () => {
    const id = await active();
    for (const d of ["2027-01-13", "2027-01-14", "2027-01-14", "2027-01-15", "2027-01-17", "2027-01-18", "2027-01-19", "2027-01-20", "2027-01-21"]) {
      await runDailyCheck(d);
    }
    expect(await types(id, ana.id)).toEqual(["payment_reminder", "payment_reminder", "payment_due_today", "payment_overdue"]);
    expect(await types(id, admin.id)).toEqual(["loan_at_risk", "loan_overdue"]);
    expect(await loan(id)).toMatchObject({ monitor_status: "overdue", days_overdue: 2 });
    await runDailyCheck("2027-02-04");
    expect(await loan(id)).toMatchObject({ monitor_status: "critical", days_overdue: 16 });
    expect(await count("notifications WHERE loan_id=$1 AND high_priority AND channel='in_app'", [id])).toBe(1);
  });
  it("logs email as not configured without SMTP, and sends queued email once", async () => {
    const id = await active();
    expect(await count("notifications WHERE loan_id=$1 AND channel='email' AND delivery_status='not_configured'", [id])).toBeGreaterThan(0);
    await pool().query("UPDATE notifications SET delivery_status='queued' WHERE loan_id=$1 AND channel='email'", [id]);
    const sent: string[] = [];
    await sendQueuedEmails(async (to) => void sent.push(to));
    await sendQueuedEmails(async (to) => void sent.push(to));
    expect(sent).toEqual([ana.email, ana.email]);
  });
});

it("never allows the audit trail to be changed", async () => {
  await expect(pool().query("DELETE FROM audit_log")).rejects.toThrow("append-only");
  await expect(pool().query("UPDATE audit_log SET action='x'")).rejects.toThrow("append-only");
});
