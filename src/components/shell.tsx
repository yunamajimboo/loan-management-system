import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "@/app/actions";
import type { Actor } from "@/services/accounts";
import { unreadCount } from "@/services/notifications";
import { NavLink } from "./nav-link";

const LINKS: Record<Actor["role"], [string, string][]> = {
  admin: [["/admin", "Dashboard"], ["/admin/applications", "Applications"], ["/admin/loans", "Loans"], ["/admin/payouts", "Payouts"], ["/admin/repayments", "Repayments"],
    ["/admin/borrowers", "Borrowers"], ["/admin/products", "Loan terms"], ["/admin/reports", "Reports"], ["/admin/audit", "Audit trail"]],
  borrower: [["/my", "My loans"], ["/my/apply", "Apply"], ["/my/profile", "My information"]],
};

export async function Shell({ actor, children }: { actor: Actor; children: ReactNode }) {
  const unread = await unreadCount(actor.id);
  return (
    <div className="shell">
      <aside>
        <Link href="/" className="brand">Loan Management</Link>
        <nav aria-label="Main">
          {LINKS[actor.role].map(([href, label]) => <NavLink key={href} href={href}>{label}</NavLink>)}
          <NavLink href="/alerts">Alerts{unread > 0 && <b className="count">{unread}</b>}</NavLink>
        </nav>
        <form action={signOut} className="account"><span>{actor.email}</span><button className="link">Sign out</button></form>
      </aside>
      <main>{children}</main>
    </div>
  );
}
