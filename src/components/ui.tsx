import Link from "next/link";
import type { ReactNode } from "react";

const TONES: Record<string, string> = {
  pending: "wait", under_review: "wait", submitted: "wait", awaiting_payout: "wait", upcoming_due: "wait", partially_paid: "wait",
  approved: "good", disbursed: "good", succeeded: "good", verified: "good", active: "good", fully_paid: "good",
  at_risk: "warn", overdue: "bad", critical: "critical", rejected: "bad", failed: "bad", cancelled: "off", disabled: "off", unpaid: "off",
};
export function Status({ value }: { value: string }) {
  return <span className={`status ${TONES[value] ?? "off"}`}>{value.replaceAll("_", " ")}</span>;
}

export const Simulated = () => <span className="status simulated" title="No real money moved">Simulated</span>;

export const PayoutKind = ({ p }: { p: { provider: string; simulated: boolean } }) =>
  p.simulated ? <Simulated /> : p.provider === "manual" ? <span className="status manual" title="Real money, sent by the administrator and confirmed by the borrower">Sent by hand</span> : null;

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function Page({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return <><header className="page-head"><h1>{title}</h1>{aside}</header>{children}</>;
}

export function Panel({ title, children }: { title?: string; children: ReactNode }) {
  return <section className="panel">{title && <h2>{title}</h2>}{children}</section>;
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className="facts">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

/** Column names ending in "(₱)" are right-aligned amounts. */
export function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <p className="empty">{empty}</p>;
  const cls = (i: number) => (head[i]!.endsWith("(₱)") ? "num" : undefined);
  return (
    <div className="scroll" tabIndex={0}>
      <table>
        <thead><tr>{head.map((h, i) => <th key={h} className={cls(i)}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, i) => <td key={i} className={cls(i)}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Filters({ path, param, options, current }: { path: string; param: string; options: string[]; current?: string }) {
  return (
    <nav className="filters" aria-label="Filter">
      <Link href={path} aria-current={!current ? "true" : undefined}>all</Link>
      {options.map((o) => <Link key={o} href={`${path}?${param}=${o}`} aria-current={current === o ? "true" : undefined}>{o.replaceAll("_", " ")}</Link>)}
    </nav>
  );
}
