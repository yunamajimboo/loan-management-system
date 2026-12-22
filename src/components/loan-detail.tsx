import { recordRepayment } from "@/app/actions";
import { formatDate, today } from "@/lib/dates";
import { many, one } from "@/lib/db";
import { installmentLeft, preview, termsFromRow } from "@/lib/ledger";
import { peso, percent, sum } from "@/lib/money";
import { repaymentAccount } from "@/services/repayment-account";
import { ledgerFor, type Loan } from "@/services/loans";
import { ActionForm } from "./action-form";
import { ScanToPay } from "./qr";
import { Facts, Field, Panel, PayoutKind, Status, Table } from "./ui";

/** The loan as both the borrower and the administrator see it. Callers check access first. */
export async function LoanDetail({ loan, admin }: { loan: Loan; admin: boolean }) {
  const now = today();
  const paidOut = loan.disbursed_on !== null;
  const l = paidOut ? await ledgerFor(loan, now) : preview(termsFromRow(loan), now);
  const [payout, payments] = await Promise.all([
    one<{ provider: string; simulated: boolean; provider_reference: string | null }>("SELECT provider, simulated, provider_reference FROM payouts WHERE loan_id=$1 AND status='succeeded'", [loan.id]),
    many<{ ref: string; amount: string; method: string; reference: string; paid_on: string; status: string; reject_reason: string | null }>(
      "SELECT * FROM repayments WHERE loan_id=$1 ORDER BY paid_on DESC, created_at DESC", [loan.id]),
  ]);
  const payTo = loan.status === "active" && !admin ? await repaymentAccount() : null;
  return (
    <>
      {paidOut && loan.status !== "fully_paid" && (
        <section className="figures">
          <div><span>Left to pay on schedule</span><strong>{peso(l.scheduledBalance)}</strong></div>
          <div><span>Overdue now</span><strong className={l.overdueAmount.gt(0) ? "bad-text" : undefined}>{peso(l.overdueAmount)}</strong>
            {l.daysOverdue > 0 && <small>{l.daysOverdue} days late</small>}</div>
          <div><span>Next payment</span><strong>{l.nextDue ? peso(l.nextDue.amount) : "None"}</strong>{l.nextDue && <small>due {formatDate(l.nextDue.dueDate)}</small>}</div>
          <div><span>Pay off in full today</span><strong>{peso(l.payoffAmount)}</strong></div>
        </section>
      )}
      <Panel title={paidOut ? "Repayment schedule" : "Expected schedule"}>
        {!paidOut && loan.status !== "cancelled" && <p>This shows the schedule if the money were sent today. The real dates are set when the payout is confirmed.</p>}
        <Table empty="" head={["Due", "Still owed (₱)", "Status", "Principal (₱)", "Interest (₱)", "Penalty (₱)", "Paid (₱)"]}
          rows={l.installments.map((i) => [
            formatDate(i.dueDate), installmentLeft(i).toFixed(2), <Status key="s" value={i.status} />, i.principalDue.toFixed(2), i.interestDue.toFixed(2), sum(i.penalties.map((p) => p.amount)).toFixed(2),
            i.principalPaid.plus(i.interestPaid).plus(sum(i.penalties.map((p) => p.paid))).toFixed(2),
          ])} />
      </Panel>
      {loan.status === "active" && (
        <Panel title={admin ? "Record a payment" : "Submit a payment"}>
          {payTo?.hasQr && <ScanToPay src="/qr/repayment" name={payTo.name} amount={(l.overdueAmount.gt(0) ? l.overdueAmount : l.nextDue?.amount)?.toFixed(2)} />}
          {payTo && <p className="message">Send your payment with GCash to <b>{payTo.number}</b> ({payTo.name}). Check the name before you send, then enter the reference number from your receipt here.</p>}
          <ActionForm action={recordRepayment} submit={admin ? "Record and verify" : "Submit payment"} className="form columns">
            <input type="hidden" name="loanId" value={loan.id} />
            <Field label="Amount (₱)"><input name="amount" inputMode="decimal" required defaultValue={l.overdueAmount.gt(0) ? l.overdueAmount.toFixed(2) : l.nextDue?.amount.toFixed(2)} /></Field>
            <Field label="Paid through"><select name="method"><option value="gcash">GCash</option><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option></select></Field>
            <Field label="Reference number"><input name="reference" required maxLength={100} /></Field>
            <Field label="Date paid"><input name="paidOn" type="date" required defaultValue={now} min={loan.disbursed_on!} max={now} /></Field>
          </ActionForm>
        </Panel>
      )}
      {paidOut && (
        <Panel title="Payment history">
          <Table empty="No payments yet." head={["Payment", "Date paid", "Amount (₱)", "Reference", "Status"]}
            rows={payments.map((p) => [p.ref, formatDate(p.paid_on), Number(p.amount).toFixed(2), p.reference,
              <span key="s"><Status value={p.status} />{p.reject_reason && <small> {p.reject_reason}</small>}</span>])} />
        </Panel>
      )}
      <Panel title="Loan terms">
        <Facts items={[
          ["Amount", peso(loan.principal)],
          ["Sent on", loan.disbursed_on ? <>{formatDate(loan.disbursed_on)} {payout && <PayoutKind p={payout} />}</> : "Not yet sent"],
          ...(payout?.provider_reference ? [["Payout reference", payout.provider_reference] as [string, string]] : []),
          ["Interest", `${percent(loan.monthly_rate)} a month on the remaining principal`],
          ["Repayment", `${loan.installments} payments, one every ${loan.interval_days} days`],
          ["Late penalty", `${percent(loan.penalty_rate)} of the ${loan.penalty_base === "overdue_amount" ? "overdue amount" : "remaining principal"}, the day after a missed due date and every ${loan.penalty_interval_days} days while unpaid`],
        ]} />
      </Panel>
    </>
  );
}
