import { apply } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { PersonFields } from "@/components/person-fields";
import { Field, Page, Panel } from "@/components/ui";
import { requireRole } from "@/lib/session";
import { listProducts } from "@/services/products";
import { ownProfile } from "@/services/profile";
import { LoanChoice } from "./loan-choice";

export default async function Apply() {
  const actor = await requireRole("borrower");
  const [products, profile] = await Promise.all([listProducts(true), ownProfile(actor.id)]);
  if (!products.length) return <Page title="Apply for a loan"><p className="empty">No loans are open for application right now.</p></Page>;
  return (
    <Page title="Apply for a loan">
      <Panel>
        <ActionForm action={apply} submit="Submit application">
          <h2>The loan</h2>
          <LoanChoice products={products} />
          <Field label="What is the loan for?"><textarea name="purpose" required maxLength={500} rows={3} /></Field>
          <h2>About you</h2>
          <PersonFields p={profile ?? {}} />
          <Field label="Email"><input name="email" type="email" defaultValue={actor.email} required /></Field>
        </ActionForm>
      </Panel>
    </Page>
  );
}
