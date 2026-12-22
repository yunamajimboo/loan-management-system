import {
  authorizePayout, checkPayout, confirmGcash, confirmReceipt, recordManualPayout, reportNotReceived, withdrawManualPayout,
} from "@/app/actions";
import { decrypt } from "@/lib/crypto";
import { formatDate, formatDateTime, today } from "@/lib/dates";
import { many, one } from "@/lib/db";
import { D, peso } from "@/lib/money";
import { payoutProvider } from "@/providers";
import type { Loan } from "@/services/loans";
import { MANUAL } from "@/services/manual-payouts";
import type { Payout } from "@/services/payouts";
import { hasBorrowerQr } from "@/services/qr-pictures";
import { ActionForm } from "./action-form";
import { QrUpload, ScanToPay } from "./qr";
import { Field, Panel, PayoutKind, Simulated, Status, Table } from "./ui";

type Row = Payout & { sent_on: string | null; missing: boolean };
const payoutsFor = (loanId: string) => many<Row>(
  `SELECT p.*, EXISTS (SELECT 1 FROM payout_events e WHERE e.payout_id=p.id AND e.result='not_received') missing
   FROM payouts p WHERE loan_id=$1 ORDER BY created_at DESC`, [loanId]);

function PayoutHistory({ rows, admin }: { rows: Row[]; admin: boolean }) {
  return (
    <Table empty="Nothing has been sent yet." head={["Started", "Status", "Amount (₱)", "GCash number", "Reference"]}
      rows={rows.map((p) => [formatDateTime(p.created_at),
        <span key="s"><Status value={p.status === "created" ? "pending" : p.status} /> <PayoutKind p={p} />{admin && p.failure_reason && <small> {p.failure_reason}</small>}</span>,
        p.amount, p.gcash_last4 ? `••••••• ${p.gcash_last4}` : "", p.provider_reference ?? ""])} />
  );
}

async function gcashFor(loanId: string) {
  const r = (await one<{ enc: string; full_name: string }>(
    "SELECT coalesce(l.gcash_number_enc, a.gcash_number_enc) enc, a.full_name FROM loans l JOIN applications a ON a.id=l.application_id WHERE l.id=$1", [loanId]))!;
  return { number: decrypt(r.enc), name: r.full_name };
}

export async function AdminPayout({ loan }: { loan: Loan }) {
  const rows = await payoutsFor(loan.id);
  const history = rows.length > 0 && <Panel title="Payouts"><PayoutHistory rows={rows} admin /></Panel>;
  if (loan.status !== "awaiting_payout") return history || null;
  const live = rows.find((p) => p.status !== "failed");

  if (live?.provider === MANUAL) {
    return (
      <>
        <Panel title="Waiting for the borrower to confirm">
          {live.missing && <p className="message error">The borrower says the money has not arrived. Check your GCash history before you send anything again.</p>}
          <p>You recorded sending {peso(live.amount)} on {formatDate(live.sent_on!)}, reference <b>{live.provider_reference}</b>. The loan starts when the borrower opens it and confirms the money arrived.</p>
          <details><summary>This record is wrong, or the money came back</summary>
            <ActionForm action={withdrawManualPayout} submit="Withdraw this record" tone="danger" className="form gap">
              <input type="hidden" name="id" value={live.id} />
              <Field label="Reason" hint="Only withdraw it if the money did not leave your GCash, or was returned."><input name="reason" required maxLength={500} /></Field>
            </ActionForm>
          </details>
        </Panel>
        {history}
      </>
    );
  }
  if (live) {
    return (
      <>
        <Panel title="Waiting for the provider">
          <p>{live.simulated && <Simulated />} The payout was sent to the provider. The loan starts only once the provider confirms it.</p>
          <ActionForm action={checkPayout} submit="Check status now" className="inline"><input type="hidden" name="id" value={live.id} /></ActionForm>
        </Panel>
        {history}
      </>
    );
  }
  if (!loan.gcash_confirmed_at) return <Panel title="Send the money"><p>Waiting for the borrower to confirm their GCash number.</p></Panel>;

  const provider = payoutProvider();
  const [to, balance, hasQr] = await Promise.all([gcashFor(loan.id), provider.balance().catch(() => null), hasBorrowerQr(loan.borrower_id)]);
  const enough = balance !== null && D(balance).gte(loan.principal);
  return (
    <>
      <div className="split">
        <Panel title="Send it yourself with GCash">
          <p><PayoutKind p={{ provider: MANUAL, simulated: false }} /> This is real money from your own GCash.</p>
          {hasQr ? <ScanToPay src={`/qr/borrower/${loan.borrower_id}`} amount={loan.principal} name={to.name} /> : <p><small>The borrower has not added a GCash QR picture, so use their number. They can add one under My information.</small></p>}
          <ol>
            <li>In your GCash app, send exactly <b>{peso(loan.principal)}</b> to <b>{to.number}</b>{hasQr && ", or scan the QR above"}. Before you send, check that GCash shows the name of {to.name} and a number ending in {to.number.slice(-4)}.</li>
            <li>Enter the reference number from the GCash receipt here.</li>
          </ol>
          <ActionForm action={recordManualPayout} submit="I have sent it">
            <input type="hidden" name="id" value={loan.id} />
            <Field label="Amount sent (₱)"><input name="amount" inputMode="decimal" defaultValue={loan.principal} required /></Field>
            <Field label="GCash reference number"><input name="reference" required maxLength={100} /></Field>
            <Field label="Date sent"><input name="sentOn" type="date" defaultValue={today()} max={today()} min={today(loan.created_at)} required /></Field>
          </ActionForm>
        </Panel>
        <Panel title={provider.simulated ? "Or only pretend" : "Send through the provider"}>
          {provider.simulated && <p><Simulated /> For practice. No money moves.</p>}
          <p>{balance === null ? "The provider could not confirm the available balance. Try again later." : <>Available balance: <b>{peso(balance)}</b>{!enough && ", which is not enough for this loan"}.</>}</p>
          {enough && <ActionForm action={authorizePayout} tone="quiet" submit={`Send ${peso(loan.principal)}${provider.simulated ? " (simulated)" : ""}`} className="inline"><input type="hidden" name="id" value={loan.id} /></ActionForm>}
        </Panel>
      </div>
      {history}
    </>
  );
}

/** Only for the borrower who owns the loan: it shows their full GCash number. */
export async function BorrowerPayout({ loan }: { loan: Loan }) {
  const rows = await payoutsFor(loan.id);
  if (loan.status !== "awaiting_payout") return rows.length ? <Panel title="Money sent to you"><PayoutHistory rows={rows} admin={false} /></Panel> : null;
  const live = rows.find((p) => p.status !== "failed");
  if (live?.provider === MANUAL) {
    return (
      <Panel title="Did you receive your money?">
        <p>{peso(live.amount)} was sent to your GCash number ending in {live.gcash_last4} on {formatDate(live.sent_on!)}. The GCash reference is <b>{live.provider_reference}</b>.</p>
        <p>Check your GCash first. When you confirm, your loan starts and your payment dates count from {formatDate(live.sent_on!)}.</p>
        {live.missing && <p className="message">You told us it has not arrived. If it has now, confirm it here.</p>}
        <div className="inline">
          <ActionForm action={confirmReceipt} submit={`Yes, I received ${peso(live.amount)}`} className="inline"><input type="hidden" name="id" value={live.id} /></ActionForm>
          {!live.missing && <ActionForm action={reportNotReceived} submit="No, it has not arrived" tone="quiet" className="inline"><input type="hidden" name="id" value={live.id} /></ActionForm>}
        </div>
      </Panel>
    );
  }
  if (live) return <Panel title="Your money is on its way"><p>We are waiting for confirmation that it reached your GCash wallet.</p><PayoutHistory rows={rows} admin={false} /></Panel>;
  const [{ number }, hasQr] = await Promise.all([gcashFor(loan.id), hasBorrowerQr(loan.borrower_id)]);
  return (
    <Panel title={loan.gcash_confirmed_at ? "Your GCash number is confirmed" : "Confirm your GCash number"}>
      <p>{loan.gcash_confirmed_at ? "The administrator can now send your money. You can still correct the number until then." : "Your loan is approved. Check that this number is right, because the money will be sent to it."}</p>
      <ActionForm action={confirmGcash} submit={loan.gcash_confirmed_at ? "Change number" : "Confirm number"} tone={loan.gcash_confirmed_at ? "quiet" : "primary"}>
        <input type="hidden" name="id" value={loan.id} />
        <Field label="GCash mobile number"><input name="gcash" type="tel" defaultValue={number} required /></Field>
      </ActionForm>
      <details className="gap" open={!hasQr}><summary>Add your GCash QR code, so the money is easier to send (optional)</summary>
        <div className="gap"><QrUpload whose="borrower" current={hasQr ? `/qr/borrower/${loan.borrower_id}` : null} /></div>
      </details>
      {rows.length > 0 && <PayoutHistory rows={rows} admin={false} />}
    </Panel>
  );
}
