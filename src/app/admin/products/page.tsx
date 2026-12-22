import Link from "next/link";
import { Page, Table } from "@/components/ui";
import { percent } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { listProducts } from "@/services/products";

export default async function Products() {
  await requireRole("admin");
  return (
    <Page title="Loan terms" aside={<Link className="button primary" href="/admin/products/new">Add a loan product</Link>}>
      <p>Changes apply to loans approved from now on. Loans that are already approved keep their terms.</p>
      <Table empty="No loan products yet." head={["Product", "Minimum (₱)", "Maximum (₱)", "Interest a month", "Late penalty", "Payments", "Open"]}
        rows={(await listProducts()).map((p) => [<Link key="l" href={`/admin/products/${p.id}`}>{p.name}</Link>, p.min_amount, p.max_amount,
          percent(p.monthly_rate), percent(p.penalty_rate), `${p.term_options.join(", ")}, every ${p.interval_days} days`, p.active ? "Yes" : "No"])} />
    </Page>
  );
}
