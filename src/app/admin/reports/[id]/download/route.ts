import { audit } from "@/lib/audit";
import { today } from "@/lib/dates";
import { pool } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { findReport } from "@/reports/definitions";
import { toExcel, toPdf } from "@/reports/render";
import { scopeFrom } from "@/reports/scope";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requireRole("admin");
  const q = new URL(request.url).searchParams;
  const report = findReport((await params).id);
  const format = q.get("format");
  if (!report || (format !== "xlsx" && format !== "pdf")) return new Response("Not found", { status: 404 });
  const scope = await scopeFrom({ from: q.get("from"), to: q.get("to"), money: q.get("money") });
  const rows = await report.rows(scope);
  const file = await (format === "xlsx" ? toExcel : toPdf)(report, rows, scope);
  await audit(pool(), actor.id, "report.downloaded", "report", report.id, undefined, { format, ...scope });
  const name = `${report.id}${report.neutral ? "" : scope.simulated ? "-SIMULATED" : ""}-${report.dated ? `${scope.from}-to-${scope.to}` : today()}.${format}`;
  return new Response(new Uint8Array(file), {
    headers: {
      "content-type": format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${name}"`,
    },
  });
}
