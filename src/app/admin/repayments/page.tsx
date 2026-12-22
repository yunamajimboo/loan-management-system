import Link from "next/link";
import { rejectRepayment, saveRepaymentAccount, verifyRepayment } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { QrUpload } from "@/components/qr";
import { Field, Page, Panel, Status, Table } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { many } from "@/lib/db";
import { peso } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { repaymentAccount } from "@/services/repayment-account";

type Row = { id: string; ref: string; amount: string; method: string; reference: string; paid_on: string; status: string; loan_id: string; loan_ref: string; full_name: string };
const SQL = `SELECT r.*, l.ref AS loan_ref, b.full_name FROM repayments r JOIN loans l ON l.id=r.loan_id JOIN borrower_profiles b ON b.user_id=l.borrower_id`;

export default async function Repayments() {
  await requireRole("admin");
  const [waiting, done, account] = await Promise.all([
    many<Row>(`${SQL} WHERE r.status='submitted' ORDER BY r.created_at`),
    many<Row>(`${SQL} WHERE r.status <> 'submitted' ORDER BY r.decided_at DESC LIMIT 100`),
    repaymentAccount(),
  ]);
  return (
    <Page title="Repayments">
      <h2>Waiting to be verified</h2>
      {!waiting.length && <p className="empty">Nothing to verify.</p>}
      {waiting.map((r) => (
        <section key={r.id} className="panel verify">
          <div>
            <p><b>{peso(r.amount)}</b> from {r.full_name} for <Link href={`/admin/loans/${r.loan_id}`}>{r.loan_ref}</Link></p>
            <p>{r.method.replace("_", " ")} reference <b>{r.reference}</b>, paid {formatDate(r.paid_on)}</p>
            <small>Check that this payment arrived in your account before verifying it.</small>
          </div>
          <ActionForm action={verifyRepayment} submit="Verify" className="inline"><input type="hidden" name="id" value={r.id} /></ActionForm>
          <ActionForm action={rejectRepayment} submit="Reject" tone="danger" className="inline">
            <input type="hidden" name="id" value={r.id} /><input name="reason" aria-label="Reason for rejecting" placeholder="Reason for rejecting" required maxLength={500} />
          </ActionForm>
        </section>
      ))}
      <Panel title="Where borrowers pay you">
        <p>Borrowers with an active loan see this when they submit a payment.</p>
        <ActionForm action={saveRepaymentAccount} submit="Save" className="form columns">
          <Field label="GCash number"><input name="gcash" type="tel" defaultValue={account?.number} placeholder="09XXXXXXXXX" required /></Field>
          <Field label="Name on the account"><input name="name" defaultValue={account?.name} required maxLength={100} /></Field>
        </ActionForm>
      </Panel>
      {account && <Panel title="Your GCash QR code (optional)"><QrUpload whose="repayment" current={account.hasQr ? "/qr/repayment" : null} /></Panel>}
      <Panel title="Recently decided">
        <Table empty="No payments yet." head={["Payment", "Loan", "Borrower", "Date paid", "Amount (₱)", "Reference", "Status"]}
          rows={done.map((r) => [r.ref, <Link key="l" href={`/admin/loans/${r.loan_id}`}>{r.loan_ref}</Link>, r.full_name, formatDate(r.paid_on), r.amount, r.reference, <Status key="s" value={r.status} />])} />
      </Panel>
    </Page>
  );
}
