import Link from "next/link";
import { Page, Status, Table } from "@/components/ui";
import { many } from "@/lib/db";
import { requireRole } from "@/lib/session";

export default async function Borrowers({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireRole("admin");
  const { q = "" } = await searchParams;
  const rows = await many<{ id: string; full_name: string; email: string; mobile: string; status: string; loans: number }>(
    `SELECT u.id, u.email, u.status, b.full_name, b.mobile, (SELECT count(*)::int FROM loans l WHERE l.borrower_id=u.id AND l.status <> 'cancelled') loans
     FROM users u JOIN borrower_profiles b ON b.user_id=u.id WHERE $1='' OR b.full_name ILIKE '%'||$1||'%' OR u.email ILIKE '%'||$1||'%'
     ORDER BY b.full_name LIMIT 200`, [q.replace(/[\\%_]/g, "\\$&")]);
  return (
    <Page title="Borrowers">
      <form className="search"><label>Name or email<input name="q" defaultValue={q} /></label><button className="button quiet">Search</button></form>
      <Table empty="No borrowers match." head={["Borrower", "Email", "Mobile", "Loans", "Account"]}
        rows={rows.map((b) => [<Link key="l" href={`/admin/borrowers/${b.id}`}>{b.full_name}</Link>, b.email, b.mobile, b.loans, <Status key="s" value={b.status} />])} />
    </Page>
  );
}
