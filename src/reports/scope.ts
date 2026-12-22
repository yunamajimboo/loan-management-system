import { isDate, today } from "../lib/dates";
import { one } from "../lib/db";
import { payoutProvider } from "../providers";
import type { Scope } from "./definitions";

/** Real figures once any real payout exists, or the connected provider's kind before that. */
export async function defaultSimulated(): Promise<boolean> {
  return payoutProvider().simulated && !(await one("SELECT 1 FROM payouts WHERE NOT simulated AND status='succeeded' LIMIT 1"));
}

/** Read the report choices from a web address, falling back to this month and the usual kind of money. */
export async function scopeFrom(q: { from?: string | null; to?: string | null; money?: string | null }): Promise<Scope> {
  const day = today();
  const to = q.to && isDate(q.to) ? q.to : day;
  const from = q.from && isDate(q.from) ? q.from : to.slice(0, 8) + "01";
  return { from: from <= to ? from : to, to, simulated: q.money === "real" ? false : q.money === "simulated" ? true : await defaultSimulated() };
}
export const scopeQuery = (s: Scope) => new URLSearchParams({ from: s.from, to: s.to, money: s.simulated ? "simulated" : "real" }).toString();
