import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { approve, cancelApplication, reject, startReview } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { APPLICATION_SQL, ApplicationFacts, type ApplicationRow } from "@/components/application-facts";
import { Field, Page, Panel } from "@/components/ui";
import { one } from "@/lib/db";
import { percent } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { getProduct } from "@/services/products";

export default async function ReviewApplication({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("admin");
  const { id } = await params;
  const a = z.uuid().safeParse(id).success ? await one<ApplicationRow>(APPLICATION_SQL, [id]) : undefined;
  if (!a) notFound();
  const product = (await getProduct(a.product_id))!;
  const hidden = <input type="hidden" name="id" value={a.id} />;
  return (
    <Page title={`Application ${a.ref}`} aside={<Link href={`/admin/borrowers/${a.borrower_id}`}>View borrower</Link>}>
      <Panel><ApplicationFacts a={a} /></Panel>
      {a.loan_id && <p><Link href={`/admin/loans/${a.loan_id}`}>View the loan</Link></p>}
      {a.status === "pending" && <ActionForm action={startReview} submit="Start review">{hidden}</ActionForm>}
      {a.status === "under_review" && (
        <div className="split">
          <Panel title="Approve">
            <p>The loan keeps today&apos;s terms for good: {percent(product.monthly_rate)} interest a month and a {percent(product.penalty_rate)} late penalty.</p>
            <ActionForm action={approve} submit="Approve loan">
              {hidden}
              <Field label="Approved amount (₱)" hint="Up to the amount requested."><input name="amount" inputMode="decimal" defaultValue={a.amount} required /></Field>
              <Field label="Number of payments"><select name="installments" defaultValue={a.installments}>{product.term_options.map((n) => <option key={n}>{n}</option>)}</select></Field>
            </ActionForm>
          </Panel>
          <Panel title="Reject">
            <ActionForm action={reject} submit="Reject application" tone="danger">
              {hidden}
              <Field label="Reason" hint="The borrower will see this."><textarea name="reason" rows={3} required maxLength={500} /></Field>
            </ActionForm>
          </Panel>
        </div>
      )}
      {a.status === "approved" && <ActionForm action={cancelApplication} submit="Cancel this loan" tone="danger">{hidden}</ActionForm>}
    </Page>
  );
}
