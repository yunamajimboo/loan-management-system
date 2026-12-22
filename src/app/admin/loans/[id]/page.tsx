import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { LoanDetail } from "@/components/loan-detail";
import { Page, Status } from "@/components/ui";
import { one } from "@/lib/db";
import { requireRole } from "@/lib/session";
import type { Loan } from "@/services/loans";

export default async function AdminLoan({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("admin");
  const { id } = await params;
  const loan = z.uuid().safeParse(id).success
    ? await one<Loan & { full_name: string }>("SELECT l.*, b.full_name FROM loans l JOIN borrower_profiles b ON b.user_id=l.borrower_id WHERE l.id=$1", [id]) : undefined;
  if (!loan) notFound();
  return (
    <Page title={`Loan ${loan.ref}`} aside={<Status value={loan.monitor_status ?? loan.status} />}>
      <p>Borrower: <Link href={`/admin/borrowers/${loan.borrower_id}`}>{loan.full_name}</Link> · <Link href={`/admin/applications/${loan.application_id}`}>Application</Link></p>
      {loan.status === "awaiting_payout" && <p className="message">This loan is approved. Sending the money is not available yet; it comes with the GCash payout step.</p>}
      <LoanDetail loan={loan} admin />
    </Page>
  );
}
