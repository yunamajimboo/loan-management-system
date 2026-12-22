import { describe, expect, it } from "vitest";
import { replay, type Payment, type Terms } from "../src/lib/ledger";
import { addDays } from "../src/lib/dates";
import { D, sum } from "../src/lib/money";

const terms = (over: Partial<Terms> = {}): Terms => ({
  principal: D(50), monthlyRate: D("0.05"), installments: 4, intervalDays: 15,
  penaltyRate: D("0.05"), penaltyBase: "overdue_amount", penaltyIntervalDays: 30, ...over,
});
const start = "2027-01-04";
const pay = (paidOn: string, amount: string, id = paidOn): Payment => ({ id, paidOn, amount: D(amount) });
const f = (v: { toFixed(n: number): string }) => v.toFixed(2);

describe("schedule from the design document", () => {
  it("matches the worked example", () => {
    const l = replay(terms(), start, [], start);
    expect(l.installments.map((i) => [i.dueDate, f(i.principalDue), f(i.interestDue)])).toEqual([
      ["2027-01-19", "12.50", "1.25"], ["2027-02-03", "12.50", "0.94"],
      ["2027-02-18", "12.50", "0.63"], ["2027-03-05", "12.50", "0.31"],
    ]);
    expect(f(l.scheduledBalance)).toBe("53.13");
  });

  it("settles in full when every installment is paid on its due date", () => {
    const ps = [pay("2027-01-19", "13.75"), pay("2027-02-03", "13.44"), pay("2027-02-18", "13.13"), pay("2027-03-05", "12.81")];
    const l = replay(terms(), start, ps, "2027-04-30");
    expect(l.monitor).toBe("fully_paid");
    expect(f(l.unapplied)).toBe("0.00");
    expect(l.installments.every((i) => i.status === "fully_paid" && i.penalties.length === 0)).toBe(true);
  });

  it("puts the rounding difference on the last installment", () => {
    const l = replay(terms({ installments: 3 }), start, [], start);
    expect(l.installments.map((i) => f(i.principalDue))).toEqual(["16.66", "16.66", "16.68"]);
  });
});

describe("late payments", () => {
  const first = pay("2027-01-19", "13.75");

  it("charges nothing on the due date and 5% of the overdue amount the day after", () => {
    expect(replay(terms(), start, [first], "2027-02-03").installments[1]!.penalties).toHaveLength(0);
    const l = replay(terms(), start, [first], "2027-02-04");
    expect(f(l.installments[1]!.penalties[0]!.amount)).toBe("0.67");
    expect(f(l.overdueAmount)).toBe("14.11");
    expect(l.monitor).toBe("overdue");
    expect(l.daysOverdue).toBe(1);
  });

  it("charges the next period on the principal actually owed", () => {
    expect(f(replay(terms(), start, [first], "2027-02-04").installments[2]!.interestDue)).toBe("0.94");
  });

  it("charges again after 30 days, never on earlier penalties", () => {
    expect(replay(terms(), start, [first], "2027-03-05").installments[1]!.penalties).toHaveLength(1);
    const p = replay(terms(), start, [first], "2027-03-06").installments[1]!.penalties;
    expect(p.map((x) => f(x.amount))).toEqual(["0.67", "0.67"]);
  });

  it("supports the remaining-principal base, once per loan", () => {
    const l = replay(terms({ penaltyBase: "remaining_principal" }), start, [first], "2027-02-19");
    expect(f(l.installments[1]!.penalties[0]!.amount)).toBe("1.88");
    expect(l.installments[2]!.penalties).toHaveLength(0);
  });

  it("removes a penalty when an on-time payment is verified later", () => {
    const l = replay(terms(), start, [first, pay("2027-02-03", "13.44")], "2027-02-10");
    expect(l.installments[1]!.penalties).toHaveLength(0);
    expect(f(l.installments[2]!.interestDue)).toBe("0.63");
  });

  it("applies penalty, then interest, then principal to the oldest installment", () => {
    const l = replay(terms(), start, [first, pay("2027-02-10", "2.00")], "2027-02-10");
    expect(l.allocations.filter((a) => a.paymentId === "2027-02-10").map((a) => [a.seq, a.kind, f(a.amount)])).toEqual([
      [2, "penalty", "0.67"], [2, "interest", "0.94"], [2, "principal", "0.39"],
    ]);
  });
});

describe("status", () => {
  it("moves through the monitoring labels", () => {
    const at = (d: string) => replay(terms(), start, [], d).monitor;
    expect(at("2027-01-13")).toBe("active");
    expect(at("2027-01-14")).toBe("upcoming_due");
    expect(at("2027-01-16")).toBe("upcoming_due");
    expect(at("2027-01-17")).toBe("at_risk");
    expect(at("2027-01-19")).toBe("at_risk");
    expect(at("2027-01-20")).toBe("overdue");
    expect(at("2027-02-04")).toBe("critical");
  });
  it("marks a part payment", () => {
    expect(replay(terms(), start, [pay("2027-01-10", "5")], "2027-01-10").installments[0]!.status).toBe("partially_paid");
  });
});

describe("early payment", () => {
  it("settles the loan for principal plus the running period's interest", () => {
    const owed = replay(terms(), start, [], "2027-01-08").payoffAmount;
    expect(f(owed)).toBe("51.25");
    const l = replay(terms(), start, [pay("2027-01-08", "51.25")], "2027-01-08");
    expect(l.monitor).toBe("fully_paid");
    expect(f(l.scheduledBalance)).toBe("0.00");
  });
  it("reports money beyond what is owed", () => {
    expect(f(replay(terms(), start, [pay("2027-01-08", "60")], "2027-01-08").unapplied)).toBe("8.75");
  });
});

it("always balances, for many random payment histories", () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let run = 0; run < 300; run++) {
    const n = 1 + rnd(8);
    const t = terms({
      principal: D(100 + rnd(500000)).div(100), installments: n,
      penaltyBase: rnd(2) ? "overdue_amount" : "remaining_principal",
    });
    const payments: Payment[] = Array.from({ length: rnd(8) }, (_, i) => ({
      id: String(i), paidOn: addDays(start, rnd(150)), amount: D(1 + rnd(100000)).div(100),
    }));
    const l = replay(t, start, payments, addDays(start, 150));
    const paid = sum(payments.map((p) => p.amount));
    expect(sum(l.allocations.map((a) => a.amount)).plus(l.unapplied).eq(paid)).toBe(true);
    expect(sum(l.installments.map((i) => i.principalDue)).eq(t.principal)).toBe(true);
    for (const i of l.installments) {
      expect(i.principalPaid.lte(i.principalDue) && i.interestPaid.lte(i.interestDue)).toBe(true);
    }
    if (l.unapplied.gt(0)) expect(l.payoffAmount.isZero()).toBe(true);
  }
});
