import "./env";
import { addDays, today } from "../src/lib/dates";
import { inTx, one, pool } from "../src/lib/db";
import { D } from "../src/lib/money";
import { createAdmin, registerBorrower, type Actor } from "../src/services/accounts";
import { approveApplication, startReview, submitApplication } from "../src/services/applications";
import { activateLoan, runDailyCheck } from "../src/services/loans";
import { listProducts } from "../src/services/products";
import { recordRepayment } from "../src/services/repayments";

// Fictional people and simulated payouts, for trying the app out. Never run this against real data.
if (process.env.NODE_ENV === "production") throw new Error("Demo data cannot be loaded in production.");
const password = process.env.DEMO_PASSWORD ?? "";
if (password.length < 12) throw new Error("Set DEMO_PASSWORD to at least 12 characters.");

const admin: Actor = { id: await createAdmin("admin@example.com", password), role: "admin", email: "admin@example.com" };
const product = (await listProducts(true))[0]!;
const people = [
  { name: "Ana Demo", amount: "50", daysAgo: 4, paid: 0 },
  { name: "Ben Demo", amount: "40", daysAgo: 13, paid: 0 },
  { name: "Carla Demo", amount: "50", daysAgo: 20, paid: 0 },
  { name: "Dan Demo", amount: "30", daysAgo: 35, paid: 0 },
  { name: "Ella Demo", amount: "50", daysAgo: 17, paid: 1 },
  { name: "Fe Demo", amount: "25", daysAgo: null, paid: 0 },
];
for (const [n, p] of people.entries()) {
  const email = `${p.name.split(" ")[0]!.toLowerCase()}@example.com`;
  const mobile = `0900000000${n}`;
  const borrower: Actor = { id: await registerBorrower({ email, fullName: p.name, mobile, password }), role: "borrower", email };
  const app = await submitApplication(borrower, {
    email, fullName: p.name, mobile, gcash: mobile, address: "1 Sample Street, Quezon City", productId: product.id,
    amount: p.amount, purpose: "Demo loan", installments: 4,
  });
  if (p.daysAgo === null) continue;
  await startReview(admin, app.id);
  const loanId = await approveApplication(admin, app.id, { amount: p.amount, installments: 4 });
  const start = addDays(today(), -p.daysAgo);
  await inTx(async (tx) => {
    const payout = await one<{ id: string }>(
      "INSERT INTO payouts (loan_id, amount, status, provider, simulated, provider_reference, completed_at) VALUES ($1,$2,'succeeded','demo',true,$3,now()) RETURNING id",
      [loanId, p.amount, `DEMO-${n}`], tx);
    await activateLoan(tx, payout!.id, start);
  });
  if (p.paid) {
    const first = await one<{ due: string }>("SELECT principal_due + interest_due AS due FROM installments WHERE loan_id=$1 AND seq=1", [loanId]);
    await recordRepayment(admin, { loanId, amount: D(first!.due).toFixed(2), method: "gcash", reference: `DEMOPAY${n}`, paidOn: addDays(start, 15) });
  }
}
await runDailyCheck();
console.log("Demo data loaded. Sign in as admin@example.com or ana@example.com with DEMO_PASSWORD.");
await pool().end();
