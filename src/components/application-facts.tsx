import { formatDateTime } from "@/lib/dates";
import { peso } from "@/lib/money";
import { Facts, Status } from "./ui";

export type ApplicationRow = {
  id: string; ref: string; borrower_id: string; full_name: string; mobile: string; email: string; address: string; gcash_last4: string;
  amount: string; purpose: string; installments: number; status: string; decision_reason: string | null; created_at: Date;
  product_id: string; product_name: string; loan_id: string | null;
};
export const APPLICATION_SQL = `SELECT a.*, p.name AS product_name, l.id AS loan_id FROM applications a
  JOIN loan_products p ON p.id=a.product_id LEFT JOIN loans l ON l.application_id=a.id WHERE a.id=$1`;

export function ApplicationFacts({ a }: { a: ApplicationRow }) {
  return <Facts items={[
    ["Status", <Status key="s" value={a.status} />],
    ...(a.decision_reason ? [["Reason", a.decision_reason] as [string, string]] : []),
    ["Amount requested", peso(a.amount)], ["Repayment term", `${a.installments} payments`], ["Loan product", a.product_name], ["Purpose", a.purpose],
    ["Submitted", formatDateTime(a.created_at)], ["Full name", a.full_name], ["Mobile", a.mobile], ["Email", a.email], ["Address", a.address],
    ["GCash number", `••••••• ${a.gcash_last4}`],
  ]} />;
}
