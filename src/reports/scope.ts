import { isDate, today } from "../lib/dates";
import { payoutProvider } from "../providers";
import type { Scope } from "./definitions";

/** Read the report choices from a web address, falling back to this month and the connected provider's kind of money. */
export function scopeFrom(q: { from?: string | null; to?: string | null; money?: string | null }): Scope {
  const day = today();
  const to = q.to && isDate(q.to) ? q.to : day;
  const from = q.from && isDate(q.from) ? q.from : to.slice(0, 8) + "01";
  return { from: from <= to ? from : to, to, simulated: q.money === "real" ? false : q.money === "simulated" ? true : payoutProvider().simulated };
}
export const scopeQuery = (s: Scope) => new URLSearchParams({ from: s.from, to: s.to, money: s.simulated ? "simulated" : "real" }).toString();
