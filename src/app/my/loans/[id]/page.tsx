import { notFound } from "next/navigation";
import { z } from "zod";
import { LoanDetail } from "@/components/loan-detail";
import { BorrowerPayout } from "@/components/payout-panels";
import { Page, Status } from "@/components/ui";
import { one } from "@/lib/db";
import { requireRole } from "@/lib/session";
import type { Loan } from "@/services/loans";

export default async function MyLoan({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireRole("borrower");
  const { id } = await params;
  const loan = z.uuid().safeParse(id).success ? await one<Loan>("SELECT * FROM loans WHERE id=$1 AND borrower_id=$2", [id, actor.id]) : undefined;
  if (!loan) notFound();
  return <Page title={`Loan ${loan.ref}`} aside={<Status value={loan.monitor_status ?? loan.status} />}><BorrowerPayout loan={loan} /><LoanDetail loan={loan} admin={false} /></Page>;
}
