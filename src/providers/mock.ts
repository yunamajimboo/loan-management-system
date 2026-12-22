/** A pretend payment provider that keeps its own books in the database, so failures and delays can be tried safely. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { inTx, many, one, type Tx } from "../lib/db";
import { UserError } from "../lib/errors";
import { D } from "../lib/money";
import type { PayoutProvider, ProviderPayout } from "./types";

type Row = { id: string; reference: string; amount: string; status: ProviderPayout["status"]; failure_reason: string | null; completed_at: Date | null };
const fromRow = (r: Row): ProviderPayout => ({
  id: r.id, reference: r.reference, amount: r.amount, status: r.status,
  failureReason: r.failure_reason ?? undefined, completedAt: r.completed_at ?? undefined,
});
const SIGNATURE = "x-mock-signature";
const TIMESTAMP = "x-mock-timestamp";
const MAX_AGE_MS = 5 * 60_000;

function sign(timestamp: string, body: string) {
  if (!process.env.DATA_ENCRYPTION_KEY) throw new Error("DATA_ENCRYPTION_KEY is not set");
  return createHmac("sha256", "mock-webhook:" + process.env.DATA_ENCRYPTION_KEY).update(`${timestamp}.${body}`).digest();
}

const record = (tx: Tx, kind: string, amount: string, balance: string, reference: string | null = null) =>
  tx.query("INSERT INTO mock_provider_transactions (kind, amount, balance_after, reference) VALUES ($1,$2,$3,$4)", [kind, amount, balance, reference]);

/** Take the money when a payout succeeds, or fail it when there is not enough. */
async function settle(tx: Tx, id: string, wanted: "succeeded" | "failed"): Promise<Row> {
  const p = (await one<Row>("SELECT * FROM mock_provider_payouts WHERE id=$1 FOR UPDATE", [id], tx))!;
  if (p.status !== "pending") return p;
  let status = wanted, reason = wanted === "failed" ? "The simulated wallet refused the transfer" : null;
  if (wanted === "succeeded") {
    const paid = await one("UPDATE mock_provider_account SET balance=balance-$1 WHERE balance >= $1 RETURNING balance", [p.amount], tx);
    if (!paid) [status, reason] = ["failed", "Not enough simulated funds"];
    else await record(tx, "payout", D(p.amount).neg().toFixed(2), (paid as { balance: string }).balance, p.reference);
  }
  return (await one<Row>("UPDATE mock_provider_payouts SET status=$2, failure_reason=$3, completed_at=now() WHERE id=$1 RETURNING *", [id, status, reason], tx))!;
}

export const mockProvider: PayoutProvider = {
  name: "mock",
  simulated: true,
  balance: async () => (await one<{ balance: string }>("SELECT balance FROM mock_provider_account"))!.balance,

  async send({ id, amount }) {
    const { row, result } = await inTx(async (tx) => {
      const account = (await one<{ next_result: string }>("SELECT next_result FROM mock_provider_account FOR UPDATE", [], tx))!;
      const existing = await one<Row>("SELECT * FROM mock_provider_payouts WHERE id=$1", [id], tx);
      if (existing) {
        if (!D(existing.amount).eq(amount)) throw new Error("this id was already used for a different amount");
        return { row: existing, result: "repeat" };
      }
      await tx.query("INSERT INTO mock_provider_payouts (id, reference, amount, status) VALUES ($1,$2,$3,'pending')",
        [id, "SIM-" + id.replaceAll("-", "").slice(0, 16).toUpperCase(), amount]);
      const r = account.next_result === "pending"
        ? (await one<Row>("SELECT * FROM mock_provider_payouts WHERE id=$1", [id], tx))!
        : await settle(tx, id, account.next_result === "failed" ? "failed" : "succeeded");
      return { row: r, result: account.next_result };
    });
    if (result === "no_reply") throw new Error("simulated timeout: no reply from the provider");
    return fromRow(row);
  },

  async find(id) {
    const r = await one<Row>("SELECT * FROM mock_provider_payouts WHERE id=$1", [id]);
    return r ? fromRow(r) : null;
  },
  list: async () => (await many<Row>("SELECT * FROM mock_provider_payouts ORDER BY created_at")).map(fromRow),
  transactions: (from, to) => many(
    `SELECT at, kind, amount, balance_after AS "balanceAfter", reference FROM mock_provider_transactions
     WHERE (at AT TIME ZONE 'Asia/Manila')::date BETWEEN $1 AND $2 ORDER BY id`, [from, to]),

  readWebhook(body, headers) {
    const timestamp = headers.get(TIMESTAMP) ?? "";
    const given = Buffer.from(headers.get(SIGNATURE) ?? "", "hex");
    const expected = sign(timestamp, body);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    if (!(Math.abs(Date.now() - Number(timestamp)) <= MAX_AGE_MS)) return null;
    const id = (JSON.parse(body) as { payoutId?: unknown }).payoutId;
    return typeof id === "string" ? id : null;
  },
};

// Controls for the simulator screen. They act on the pretend provider, never on loans.

export type MockResult = "success" | "pending" | "failed" | "no_reply";
export const mockSettings = async () => (await one<{ balance: string; next_result: MockResult }>("SELECT * FROM mock_provider_account"))!;
export async function setMockSettings(tx: Tx, balance: string, next: MockResult) {
  const before = (await one<{ balance: string }>("SELECT balance FROM mock_provider_account FOR UPDATE", [], tx))!.balance;
  await tx.query("UPDATE mock_provider_account SET balance=$1, next_result=$2", [balance, next]);
  if (!D(before).eq(balance)) await record(tx, "adjustment", D(balance).minus(before).toFixed(2), balance);
}
export const pendingMockPayouts = () =>
  many<Row>("SELECT * FROM mock_provider_payouts WHERE status='pending' ORDER BY created_at");

/** Finish a pending payout and return the signed message a provider would send about it. */
export async function finishMockPayout(tx: Tx, id: string, as: "succeeded" | "failed"): Promise<{ body: string; headers: Headers }> {
  if (!(await one("SELECT 1 FROM mock_provider_payouts WHERE id=$1 AND status='pending' FOR UPDATE", [id], tx))) {
    throw new UserError("This simulated payout is already finished.");
  }
  await settle(tx, id, as);
  return mockWebhook(id);
}
export function mockWebhook(id: string, at = Date.now()): { body: string; headers: Headers } {
  const body = JSON.stringify({ payoutId: id });
  return { body, headers: new Headers({ [TIMESTAMP]: String(at), [SIGNATURE]: sign(String(at), body).toString("hex") }) };
}
