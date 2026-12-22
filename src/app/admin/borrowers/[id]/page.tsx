import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { setBorrowerStatus } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Facts, Page, Panel, Status, Table } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/dates";
import { many, one } from "@/lib/db";
import { peso } from "@/lib/money";
import { requireRole } from "@/lib/session";

export default async function Borrower({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("admin");
  const { id } = await params;
  const b = z.uuid().safeParse(id).success
    ? await one<{ id: string; email: string; status: string; created_at: Date; full_name: string; mobile: string; address: string; gcash_last4: string | null }>(
        "SELECT u.id, u.email, u.status, u.created_at, b.* FROM users u JOIN borrower_profiles b ON b.user_id=u.id WHERE u.id=$1", [id]) : undefined;
  if (!b) notFound();
  const [loans, stats, payments] = await Promise.all([
    many<{ id: string; ref: string; principal: string; label: string }>("SELECT id, ref, principal, coalesce(monitor_status, status) label FROM loans WHERE borrower_id=$1 ORDER BY created_at DESC", [id]),
    one<{ due: number; late: number; paid: string }>(`SELECT
      (SELECT count(*)::int FROM installments i JOIN loans l ON l.id=i.loan_id WHERE l.borrower_id=$1 AND (i.status IN ('fully_paid','overdue'))) due,
      (SELECT count(DISTINCT i.id)::int FROM installments i JOIN loans l ON l.id=i.loan_id JOIN penalties p ON p.installment_id=i.id WHERE l.borrower_id=$1) late,
      (SELECT coalesce(sum(r.amount),0) FROM repayments r JOIN loans l ON l.id=r.loan_id WHERE l.borrower_id=$1 AND r.status='verified') paid`, [id]),
    many<{ ref: string; loan_ref: string; paid_on: string; amount: string; status: string }>(
      "SELECT r.*, l.ref loan_ref FROM repayments r JOIN loans l ON l.id=r.loan_id WHERE l.borrower_id=$1 ORDER BY r.paid_on DESC, r.created_at DESC", [id]),
  ]);
  const disable = b.status === "active";
  return (
    <Page title={b.full_name} aside={<Status value={b.status} />}>
      <Panel><Facts items={[["Email", b.email], ["Mobile", b.mobile], ["Address", b.address || "Not given yet"],
        ["GCash number", b.gcash_last4 ? `••••••• ${b.gcash_last4}` : "Not given yet"], ["Registered", formatDateTime(b.created_at)],
        ["Total repaid", peso(stats!.paid)], ["Late installments", `${stats!.late} of ${stats!.due} paid or past due`]]} /></Panel>
      <Panel title="Loans"><Table empty="No loans yet." head={["Loan", "Amount (₱)", "Status"]}
        rows={loans.map((l) => [<Link key="l" href={`/admin/loans/${l.id}`}>{l.ref}</Link>, l.principal, <Status key="s" value={l.label} />])} /></Panel>
      <Panel title="Payment history"><Table empty="No payments yet." head={["Payment", "Loan", "Date paid", "Amount (₱)", "Status"]}
        rows={payments.map((r) => [r.ref, r.loan_ref, formatDate(r.paid_on), r.amount, <Status key="s" value={r.status} />])} /></Panel>
      <ActionForm action={setBorrowerStatus} submit={disable ? "Disable this account" : "Enable this account"} tone={disable ? "danger" : "primary"}>
        <input type="hidden" name="id" value={b.id} /><input type="hidden" name="status" value={disable ? "disabled" : "active"} />
      </ActionForm>
    </Page>
  );
}
