import Link from "next/link";
import { Page, Table } from "@/components/ui";
import { formatDateTime } from "@/lib/dates";
import { many } from "@/lib/db";
import { requireRole } from "@/lib/session";

const SIZE = 100;
export default async function Audit({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  await requireRole("admin");
  const { before } = await searchParams;
  const rows = await many<{ id: string; at: Date; email: string | null; action: string; entity: string; before: unknown; after: unknown }>(
    "SELECT a.*, u.email FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id WHERE ($1::bigint IS NULL OR a.id < $1) ORDER BY a.id DESC LIMIT $2",
    [/^\d{1,18}$/.test(before ?? "") ? before : null, SIZE]);
  return (
    <Page title="Audit trail">
      <p>Every account, loan and payment change. Entries cannot be edited or deleted in the app.</p>
      <Table empty="No entries." head={["When", "Who", "Action", "Details"]}
        rows={rows.map((r) => [formatDateTime(r.at), r.email ?? "System", r.action.replace(".", ": ").replaceAll("_", " "),
          r.before || r.after ? <details key="d"><summary>Show</summary><pre>{JSON.stringify({ before: r.before, after: r.after }, null, 2)}</pre></details> : ""])} />
      {rows.length === SIZE && <p><Link href={`/admin/audit?before=${rows.at(-1)!.id}`}>Older entries</Link></p>}
    </Page>
  );
}
