/**
 * The loan ledger. Everything a borrower owes is worked out by replaying the loan day by day
 * from three inputs: its fixed terms, its payout date and its verified payments. Because nothing
 * depends on earlier results, a payment verified late but dated earlier gives the right answer.
 *
 * Order within a day: penalties are charged, then payments apply, then the next period's interest is fixed.
 */
import { addDays, daysBetween } from "./dates";
import { centavo, D, min, sum, ZERO, type Money } from "./money";
import Decimal from "decimal.js";

export type Terms = {
  principal: Money;
  monthlyRate: Money;
  installments: number;
  intervalDays: number;
  penaltyRate: Money;
  penaltyBase: "overdue_amount" | "remaining_principal";
  penaltyIntervalDays: number;
};
export type Payment = { id: string; paidOn: string; amount: Money };
export type Penalty = { chargeNo: number; chargedOn: string; base: Money; amount: Money; paid: Money };
export type InstallmentStatus = "unpaid" | "partially_paid" | "fully_paid" | "overdue";
export type Installment = {
  seq: number;
  dueDate: string;
  principalDue: Money;
  interestDue: Money;
  principalPaid: Money;
  interestPaid: Money;
  penalties: Penalty[];
  status: InstallmentStatus;
};
export type Allocation = { paymentId: string; seq: number; kind: "penalty" | "interest" | "principal"; chargeNo?: number; amount: Money };
export type MonitorStatus = "active" | "upcoming_due" | "at_risk" | "overdue" | "critical" | "fully_paid";
export type Ledger = {
  installments: Installment[];
  allocations: Allocation[];
  /** Money left over after everything owed was covered. Must be zero for a payment to be accepted. */
  unapplied: Money;
  remainingPrincipal: Money;
  /** Overdue amounts plus penalties. */
  overdueAmount: Money;
  /** What settles the loan in full on the as-of date: no interest for periods that have not started. */
  payoffAmount: Money;
  /** Total still to be paid if the borrower follows the schedule from here. */
  scheduledBalance: Money;
  missed: number;
  daysOverdue: number;
  nextDue: { seq: number; dueDate: string; amount: Money } | null;
  monitor: MonitorStatus;
};

export const UPCOMING_DAYS = 5;
export const AT_RISK_DAYS = 2;
export const CRITICAL_MISSED = 2;

const principalLeft = (i: Installment) => i.principalDue.minus(i.principalPaid);
const interestLeft = (i: Installment) => i.interestDue.minus(i.interestPaid);
const scheduledLeft = (i: Installment) => principalLeft(i).plus(interestLeft(i));
const penaltyLeft = (i: Installment) => sum(i.penalties.map((p) => p.amount.minus(p.paid)));
export const installmentLeft = (i: Installment) => scheduledLeft(i).plus(penaltyLeft(i));

export function replay(terms: Terms, disbursedOn: string, payments: Payment[], asOf: string): Ledger {
  const { principal, installments: n, intervalDays } = terms;
  if (n < 1 || !Number.isInteger(n)) throw new Error("installments must be a positive whole number");
  const periodRate = terms.monthlyRate.times(intervalDays).div(30);

  // Equal principal rounded down, so the last installment takes the difference and is never negative.
  const share = principal.div(n).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const items: Installment[] = Array.from({ length: n }, (_, k) => ({
    seq: k + 1,
    dueDate: addDays(disbursedOn, intervalDays * (k + 1)),
    principalDue: k < n - 1 ? share : principal.minus(share.times(n - 1)),
    interestDue: ZERO,
    principalPaid: ZERO,
    interestPaid: ZERO,
    penalties: [],
    status: "unpaid",
  }));
  const outstanding = () => sum(items.map(principalLeft));

  const allocations: Allocation[] = [];
  let unapplied = ZERO;
  let started = 0; // periods whose interest is fixed
  const startNextPeriod = () => {
    const item = items[started];
    if (!item) return;
    item.interestDue = centavo(outstanding().times(periodRate));
    started++;
  };

  const pay = (p: Payment) => {
    let left = p.amount;
    const put = (item: Installment, kind: Allocation["kind"], owed: Money, apply: (m: Money) => void, chargeNo?: number) => {
      const amount = min(left, owed);
      if (amount.lte(0)) return;
      apply(amount);
      left = left.minus(amount);
      allocations.push({ paymentId: p.id, seq: item.seq, kind, chargeNo, amount });
    };
    // Installments that are due or running: oldest first, penalties, then interest, then principal.
    for (const item of items.slice(0, started)) {
      for (const pen of item.penalties) {
        put(item, "penalty", pen.amount.minus(pen.paid), (m) => (pen.paid = pen.paid.plus(m)), pen.chargeNo);
      }
      put(item, "interest", interestLeft(item), (m) => (item.interestPaid = item.interestPaid.plus(m)));
      put(item, "principal", principalLeft(item), (m) => (item.principalPaid = item.principalPaid.plus(m)));
    }
    // Anything more pays later principal early, which lowers later interest.
    for (const item of items.slice(started)) {
      put(item, "principal", principalLeft(item), (m) => (item.principalPaid = item.principalPaid.plus(m)));
    }
    unapplied = unapplied.plus(left);
  };

  const chargePenalties = (day: string) => {
    if (terms.penaltyRate.isZero()) return;
    for (const item of items) {
      const late = daysBetween(item.dueDate, day);
      if (late < 1) break;
      if (scheduledLeft(item).isZero()) continue;
      if ((late - 1) % terms.penaltyIntervalDays === 0) {
        const base = terms.penaltyBase === "overdue_amount" ? scheduledLeft(item) : outstanding();
        const amount = centavo(base.times(terms.penaltyRate));
        if (amount.gt(0)) {
          item.penalties.push({
            chargeNo: (late - 1) / terms.penaltyIntervalDays + 1, chargedOn: day, base, amount, paid: ZERO,
          });
        }
      }
      // On the whole remaining principal, only the oldest late installment is charged, so it is never charged twice.
      if (terms.penaltyBase === "remaining_principal") break;
    }
  };

  startNextPeriod();
  const byDay = new Map<string, Payment[]>();
  for (const p of payments) {
    if (p.paidOn < disbursedOn) throw new Error("payment is dated before the payout");
    if (p.paidOn <= asOf) byDay.set(p.paidOn, [...(byDay.get(p.paidOn) ?? []), p]);
  }
  for (let day = disbursedOn; day <= asOf; day = addDays(day, 1)) {
    chargePenalties(day);
    byDay.get(day)?.forEach(pay);
    if (started < n && items[started - 1]!.dueDate === day) startNextPeriod();
  }

  const remainingPrincipal = outstanding();
  const running = items.slice(0, started);
  const payoffAmount = remainingPrincipal.plus(sum(running.map((i) => interestLeft(i).plus(penaltyLeft(i)))));

  // Periods that have not started: expected interest if earlier installments are paid on schedule.
  for (let k = started; k < n; k++) {
    items[k]!.interestDue = centavo(sum(items.slice(k).map(principalLeft)).times(periodRate));
  }

  for (const i of items) {
    const left = installmentLeft(i);
    const paidAny = i.principalPaid.plus(i.interestPaid).plus(sum(i.penalties.map((p) => p.paid))).gt(0);
    i.status = left.isZero() ? "fully_paid" : i.dueDate < asOf ? "overdue" : paidAny ? "partially_paid" : "unpaid";
  }

  const overdue = items.filter((i) => i.status === "overdue");
  const next = items.find((i) => i.status !== "fully_paid" && i.dueDate >= asOf);
  const daysToNext = next ? daysBetween(asOf, next.dueDate) : Infinity;
  const monitor: MonitorStatus =
    payoffAmount.isZero() ? "fully_paid"
    : overdue.length >= CRITICAL_MISSED ? "critical"
    : overdue.length === 1 ? "overdue"
    : daysToNext <= AT_RISK_DAYS ? "at_risk"
    : daysToNext <= UPCOMING_DAYS ? "upcoming_due"
    : "active";

  return {
    installments: items,
    allocations,
    unapplied,
    remainingPrincipal,
    overdueAmount: sum(overdue.map(installmentLeft)),
    payoffAmount,
    scheduledBalance: sum(items.map(installmentLeft)),
    missed: overdue.length,
    daysOverdue: overdue[0] ? daysBetween(overdue[0].dueDate, asOf) : 0,
    nextDue: next ? { seq: next.seq, dueDate: next.dueDate, amount: installmentLeft(next) } : null,
    monitor,
  };
}

/** The schedule a borrower would get if the loan were paid out on the given day. */
export const preview = (terms: Terms, from: string) => replay(terms, from, [], from);

export function termsFromRow(r: {
  principal: string; monthly_rate: string; installments: number; interval_days: number;
  penalty_rate: string; penalty_base: string; penalty_interval_days: number;
}): Terms {
  return {
    principal: D(r.principal), monthlyRate: D(r.monthly_rate), installments: r.installments, intervalDays: r.interval_days,
    penaltyRate: D(r.penalty_rate), penaltyBase: r.penalty_base as Terms["penaltyBase"], penaltyIntervalDays: r.penalty_interval_days,
  };
}
