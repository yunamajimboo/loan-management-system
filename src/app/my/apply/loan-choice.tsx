"use client";

import { useState } from "react";
import { Field } from "@/components/ui";
import { formatDate, today } from "@/lib/dates";
import { preview, termsFromRow } from "@/lib/ledger";
import { D, peso, percent } from "@/lib/money";
import type { Product } from "@/services/products";

/** Loan fields with an estimate worked out by the same code that builds the real schedule. */
export function LoanChoice({ products }: { products: Product[] }) {
  const [productId, setProductId] = useState(products[0]!.id);
  const [amount, setAmount] = useState("");
  const p = products.find((x) => x.id === productId)!;
  const [term, setTerm] = useState(p.term_options[0]!);
  const installments = p.term_options.includes(term) ? term : p.term_options[0]!;
  const valid = /^\d+(\.\d{1,2})?$/.test(amount) && D(amount).gte(p.min_amount) && D(amount).lte(p.max_amount);
  const l = valid ? preview(termsFromRow({ ...p, principal: amount, installments }), today()) : null;
  return (
    <>
      <Field label="Loan product">
        <select name="productId" value={productId} onChange={(e) => setProductId(e.target.value)}>{products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      </Field>
      <Field label="Amount (₱)" hint={`From ${peso(p.min_amount)} to ${peso(p.max_amount)}`}>
        <input name="amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label="Repayment term">
        <select name="installments" value={installments} onChange={(e) => setTerm(Number(e.target.value))}>
          {p.term_options.map((n) => <option key={n} value={n}>{n} payments over {n * p.interval_days} days</option>)}
        </select>
      </Field>
      <div className="estimate" aria-live="polite">
        {l ? <>
          <p>You would repay <b>{peso(l.scheduledBalance)}</b>, including {peso(l.scheduledBalance.minus(amount))} interest.</p>
          <p>If the money were sent today, the first payment of {peso(l.installments[0]!.principalDue.plus(l.installments[0]!.interestDue))} would be due {formatDate(l.installments[0]!.dueDate)}.</p>
        </> : <p>Enter an amount to see what you would repay.</p>}
        <p>Interest is {percent(p.monthly_rate)} a month on the remaining principal. Late payments add {percent(p.penalty_rate)} of the {p.penalty_base === "overdue_amount" ? "overdue amount" : "remaining principal"} every {p.penalty_interval_days} days.</p>
      </div>
    </>
  );
}
