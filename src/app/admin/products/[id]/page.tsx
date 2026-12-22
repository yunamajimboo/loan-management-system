import { notFound } from "next/navigation";
import { z } from "zod";
import { saveLoanProduct } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Field, Page, Panel } from "@/components/ui";
import { D } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { getProduct } from "@/services/products";

const pct = (v: string) => D(v).times(100).toString();

export default async function EditProduct({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("admin");
  const { id } = await params;
  const p = id !== "new" && z.uuid().safeParse(id).success ? await getProduct(id) : undefined;
  if (id !== "new" && !p) notFound();
  return (
    <Page title={p ? p.name : "New loan product"}>
      <Panel>
        <ActionForm action={saveLoanProduct} submit="Save" className="form columns">
          {p && <input type="hidden" name="id" value={p.id} />}
          <Field label="Name"><input name="name" defaultValue={p?.name} required maxLength={100} /></Field>
          <Field label="Interest rate (% a month)"><input name="monthlyRate" inputMode="decimal" defaultValue={p ? pct(p.monthly_rate) : "5"} required /></Field>
          <Field label="Minimum amount (₱)"><input name="minAmount" inputMode="decimal" defaultValue={p?.min_amount} required /></Field>
          <Field label="Maximum amount (₱)"><input name="maxAmount" inputMode="decimal" defaultValue={p?.max_amount} required /></Field>
          <Field label="Number of payments to offer" hint="Separate choices with commas, for example 2, 4, 6."><input name="termOptions" defaultValue={p?.term_options.join(", ")} required /></Field>
          <Field label="Days between payments"><input name="intervalDays" type="number" min={1} max={365} defaultValue={p?.interval_days ?? 15} required /></Field>
          <Field label="Late penalty (%)"><input name="penaltyRate" inputMode="decimal" defaultValue={p ? pct(p.penalty_rate) : "5"} required /></Field>
          <Field label="Penalty is charged on" hint="Charging on the whole remaining principal may be above the reported legal cap for small loans.">
            <select name="penaltyBase" defaultValue={p?.penalty_base}><option value="overdue_amount">The overdue amount</option><option value="remaining_principal">The whole remaining principal</option></select>
          </Field>
          <Field label="Days between penalties"><input name="penaltyIntervalDays" type="number" min={1} max={365} defaultValue={p?.penalty_interval_days ?? 30} required /></Field>
          <label className="check"><input name="active" type="checkbox" defaultChecked={p?.active ?? true} /> Open for applications</label>
        </ActionForm>
      </Panel>
    </Page>
  );
}
