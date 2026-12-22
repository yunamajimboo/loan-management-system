import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { cancelApplication } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { APPLICATION_SQL, ApplicationFacts, type ApplicationRow } from "@/components/application-facts";
import { Page, Panel } from "@/components/ui";
import { one } from "@/lib/db";
import { requireRole } from "@/lib/session";

export default async function Application({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireRole("borrower");
  const { id } = await params;
  const a = z.uuid().safeParse(id).success ? await one<ApplicationRow>(APPLICATION_SQL, [id]) : undefined;
  if (!a || a.borrower_id !== actor.id) notFound();
  return (
    <Page title={`Application ${a.ref}`}>
      <Panel><ApplicationFacts a={a} /></Panel>
      {a.loan_id && a.status !== "cancelled" && <p><Link href={`/my/loans/${a.loan_id}`}>View the loan and its schedule</Link></p>}
      {["pending", "under_review", "approved"].includes(a.status) && (
        <ActionForm action={cancelApplication} submit="Cancel this application" tone="danger"><input type="hidden" name="id" value={a.id} /></ActionForm>
      )}
    </Page>
  );
}
