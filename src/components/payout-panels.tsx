import { authorizePayout, checkPayout, confirmGcash } from "@/app/actions";
import { formatDateTime } from "@/lib/dates";
import { many, one } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { D, peso } from "@/lib/money";
import { payoutProvider } from "@/providers";
import type { Loan } from "@/services/loans";
import type { Payout } from "@/services/payouts";
import { ActionForm } from "./action-form";
import { Field, Panel, Simulated, Status, Table } from "./ui";

const payoutsFor = (loanId: string) => many<Payout>("SELECT * FROM payouts WHERE loan_id=$1 ORDER BY created_at DESC", [loanId]);

function PayoutHistory({ rows, admin }: { rows: Payout[]; admin: boolean }) {
  return (
    <Table empty="Nothing has been sent yet." head={["Started", "Status", "Amount (₱)", "GCash number", "Reference"]}
      rows={rows.map((p) => [formatDateTime(p.created_at),
        <span key="s"><Status value={p.status === "created" ? "pending" : p.status} /> {p.simulated && <Simulated />}{admin && p.failure_reason && <small> {p.failure_reason}</small>}</span>,
        p.amount, p.gcash_last4 ? `••••••• ${p.gcash_last4}` : "", p.provider_reference ?? ""])} />
  );
}

export async function AdminPayout({ loan }: { loan: Loan }) {
  const rows = await payoutsFor(loan.id);
  if (loan.status !== "awaiting_payout") return rows.length ? <Panel title="Payouts"><PayoutHistory rows={rows} admin /></Panel> : null;
  const provider = payoutProvider();
  const live = rows.find((p) => p.status !== "failed");
  const balance = await provider.balance().catch(() => null);
  const enough = balance !== null && D(balance).gte(loan.principal);
  return (
    <Panel title="Send the money">
      {provider.simulated && <p className="message"><Simulated /> This uses a pretend provider. No real money moves.</p>}
      {live ? (
        <>
          <p>The payout was sent to the provider and is waiting for its answer. The loan starts only once the provider confirms it.</p>
          <ActionForm action={checkPayout} submit="Check status now" className="inline"><input type="hidden" name="id" value={live.id} /></ActionForm>
        </>
      ) : !loan.gcash_confirmed_at ? (
        <p>Waiting for the borrower to confirm their GCash number.</p>
      ) : (
        <>
          <p>{peso(loan.principal)} will go to the GCash number ending in <b>{loan.gcash_last4}</b>, confirmed by the borrower on {formatDateTime(loan.gcash_confirmed_at)}.</p>
          <p>{balance === null ? "The provider could not confirm the available balance. Try again later." : <>Available balance: <b>{peso(balance)}</b>{!enough && ", which is not enough for this loan"}.</>}</p>
          {enough && <ActionForm action={authorizePayout} submit={`Send ${peso(loan.principal)}${provider.simulated ? " (simulated)" : ""}`} className="inline"><input type="hidden" name="id" value={loan.id} /></ActionForm>}
        </>
      )}
      {rows.length > 0 && <><h2 className="gap">Payout history</h2><PayoutHistory rows={rows} admin /></>}
    </Panel>
  );
}

/** Only for the borrower who owns the loan: it shows their full GCash number. */
export async function BorrowerPayout({ loan }: { loan: Loan }) {
  const rows = await payoutsFor(loan.id);
  if (loan.status !== "awaiting_payout") return rows.length ? <Panel title="Money sent to you"><PayoutHistory rows={rows} admin={false} /></Panel> : null;
  if (rows.some((p) => p.status !== "failed")) return <Panel title="Your money is on its way"><p>We are waiting for confirmation that it reached your GCash wallet.</p><PayoutHistory rows={rows} admin={false} /></Panel>;
  const n = (await one<{ enc: string }>("SELECT coalesce(l.gcash_number_enc, a.gcash_number_enc) enc FROM loans l JOIN applications a ON a.id=l.application_id WHERE l.id=$1", [loan.id]))!;
  return (
    <Panel title={loan.gcash_confirmed_at ? "Your GCash number is confirmed" : "Confirm your GCash number"}>
      <p>{loan.gcash_confirmed_at ? "The administrator can now send your money. You can still correct the number until then." : "Your loan is approved. Check that this number is right, because the money will be sent to it."}</p>
      <ActionForm action={confirmGcash} submit={loan.gcash_confirmed_at ? "Change number" : "Confirm number"} tone={loan.gcash_confirmed_at ? "quiet" : "primary"}>
        <input type="hidden" name="id" value={loan.id} />
        <Field label="GCash mobile number"><input name="gcash" type="tel" defaultValue={decrypt(n.enc)} required /></Field>
      </ActionForm>
      {rows.length > 0 && <PayoutHistory rows={rows} admin={false} />}
    </Panel>
  );
}
