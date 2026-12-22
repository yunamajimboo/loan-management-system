import Link from "next/link";
import { markAlertsRead } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Shell } from "@/components/shell";
import { Page } from "@/components/ui";
import { formatDateTime } from "@/lib/dates";
import { requireRole } from "@/lib/session";
import { inbox } from "@/services/notifications";

export default async function Alerts() {
  const actor = await requireRole();
  const items = await inbox(actor.id);
  const loans = actor.role === "admin" ? "/admin/loans" : "/my/loans";
  return (
    <Shell actor={actor}>
      <Page title="Alerts" aside={items.some((i) => !i.read_at) && <ActionForm action={markAlertsRead} submit="Mark all as read" tone="quiet" className="inline" />}>
        {!items.length && <p className="empty">No alerts yet.</p>}
        <ul className="alerts">
          {items.map((i) => (
            <li key={i.id} className={`${i.read_at ? "" : "unread"} ${i.high_priority ? "high" : ""}`}>
              <p>{i.high_priority && <b>High priority: </b>}{i.message} {i.loan_id && <Link href={`${loans}/${i.loan_id}`}>View loan</Link>}</p>
              <time>{formatDateTime(i.created_at)}</time>
            </li>
          ))}
        </ul>
      </Page>
    </Shell>
  );
}
