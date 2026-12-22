import path from "node:path";
import PDFDocument from "pdfkit";
import writeExcelFile, { type SheetData } from "write-excel-file/node";
import { formatDate, formatDateTime } from "../lib/dates";
import { D } from "../lib/money";
import { totals, type Column, type Report, type Row, type Scope } from "./definitions";

const grouped = (v: string | number) => {
  const [whole, cents] = D(v).toFixed(2).split(".") as [string, string];
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + cents;
};
export const isNumber = (c: Column) => c.type === "money" || c.type === "count";
export const heading = (c: Column) => (c.type === "money" ? `${c.label} (₱)` : c.label);

export function display(c: Column, v: Row[string] | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  if (v === "Total") return "Total";
  if (c.type === "money") return grouped(v as string);
  if (c.type === "date") return formatDate(v as string);
  if (c.type === "datetime") return formatDateTime(v as Date);
  return String(v).replaceAll("_", " ");
}

/** Lines under the title that say exactly what the figures cover. */
export function caption(report: Report, s: Scope, made: Date): string[] {
  return [
    report.dated ? `${formatDate(s.from)} to ${formatDate(s.to)}` : `As of ${formatDateTime(made)}`,
    ...(report.neutral ? [] : [s.simulated ? "SIMULATED: these payouts were tests and no real money was sent." : "Real money only, including payouts sent by hand and confirmed by the borrower. Simulated payouts are not included."]),
    `Created ${formatDateTime(made)}, Philippine time`,
  ];
}

export async function toExcel(report: Report, rows: Row[], s: Scope, made = new Date()): Promise<Buffer> {
  const cell = (c: Column, v: Row[string] | undefined, bold = false) => {
    const fontWeight = bold ? ("bold" as const) : undefined;
    if (v === null || v === undefined || v === "") return null;
    if (isNumber(c)) return { value: Number(v), type: Number, format: c.type === "money" ? "#,##0.00" : "0", fontWeight };
    if (c.type === "date" && v !== "Total") return { value: new Date(`${v}T00:00:00Z`), type: Date, format: "yyyy-mm-dd", fontWeight };
    // Excel has no time zones, so shift to show Philippine wall-clock time.
    if (c.type === "datetime" && v instanceof Date) return { value: new Date(v.getTime() + 8 * 3_600_000), type: Date, format: "yyyy-mm-dd hh:mm", fontWeight };
    return { value: display(c, v), type: String, fontWeight }; // written as text, so it can never run as a formula
  };
  const total = totals(report, rows);
  const data = [
    [{ value: report.title, type: String, fontWeight: "bold" as const, fontSize: 14 }],
    ...caption(report, s, made).map((t) => [{ value: t, type: String }]),
    [],
    report.columns.map((c) => ({ value: heading(c), type: String, fontWeight: "bold" as const, backgroundColor: "#dce9ef", align: isNumber(c) ? ("right" as const) : undefined })),
    ...rows.map((r) => report.columns.map((c) => cell(c, r[c.key]))),
    ...(total ? [report.columns.map((c) => cell(c, total[c.key], true))] : []),
  ];
  const columns = report.columns.map((c) => ({ width: Math.min(40, Math.max(heading(c).length + 2, 12, ...rows.map((r) => display(c, r[c.key]).length + 2))) }));
  return writeExcelFile(data as SheetData, { sheet: report.title.slice(0, 31), columns }).toBuffer();
}

const FONTS = path.join(process.cwd(), "assets/fonts");
const SIZE = 8, PAD = 4;

export function toPdf(report: Report, rows: Row[], s: Scope, made = new Date()): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 36, bufferPages: true, info: { Title: report.title }, font: path.join(FONTS, "NotoSans_400Regular.ttf") });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c)).on("end", () => resolve(Buffer.concat(chunks))).on("error", reject);
    doc.registerFont("regular", path.join(FONTS, "NotoSans_400Regular.ttf")).registerFont("bold", path.join(FONTS, "NotoSans_700Bold.ttf"));

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const bottom = doc.page.height - doc.page.margins.bottom - 14;
    doc.font("bold").fontSize(16).fillColor("#16263a").text(report.title);
    doc.font("regular").fontSize(9).fillColor("#5a6879");
    for (const line of caption(report, s, made)) doc.text(line);
    doc.moveDown(0.8);

    // Give each column what its content needs, then shrink the widest text columns until the table fits.
    doc.font("bold").fontSize(SIZE);
    const natural = report.columns.map((c) => Math.max(...heading(c).split(" ").map((w) => doc.widthOfString(w)), ...rows.slice(0, 500).map((r) => doc.widthOfString(display(c, r[c.key])))) + PAD * 2 + 2);
    const widths = natural.map((w) => Math.min(w, 220));
    for (let over = widths.reduce((a, b) => a + b, 0) - width; over > 0.5; over = widths.reduce((a, b) => a + b, 0) - width) {
      const text = report.columns.map((c, i) => ({ i, c })).filter(({ c }) => !c.type || c.type === "text");
      const widest = (text.length ? text : report.columns.map((c, i) => ({ i, c }))).reduce((a, b) => (widths[b.i]! > widths[a.i]! ? b : a)).i;
      widths[widest] = widths[widest]! - Math.min(over, 4);
    }
    const spare = width - widths.reduce((a, b) => a + b, 0);
    widths.forEach((w, i) => (widths[i] = w + spare / widths.length));

    const drawRow = (cells: string[], bold: boolean, fill?: string) => {
      doc.font(bold ? "bold" : "regular").fontSize(SIZE);
      const height = Math.max(...cells.map((t, i) => doc.heightOfString(t || " ", { width: widths[i]! - PAD * 2 }))) + PAD * 2;
      if (doc.y + height > bottom) {
        doc.addPage();
        if (!fill) drawRow(report.columns.map(heading), true, "#dce9ef");
        doc.font(bold ? "bold" : "regular").fontSize(SIZE);
      }
      const y = doc.y;
      if (fill) doc.rect(left, y, width, height).fill(fill);
      let x = left;
      cells.forEach((t, i) => {
        doc.fillColor("#16263a").text(t, x + PAD, y + PAD, { width: widths[i]! - PAD * 2, align: isNumber(report.columns[i]!) ? "right" : "left" });
        x += widths[i]!;
      });
      doc.moveTo(left, y + height).lineTo(left + width, y + height).lineWidth(0.5).strokeColor("#d9dfe6").stroke();
      doc.x = left;
      doc.y = y + height;
    };
    drawRow(report.columns.map(heading), true, "#dce9ef");
    for (const r of rows) drawRow(report.columns.map((c) => display(c, r[c.key])), false);
    const total = totals(report, rows);
    if (total) drawRow(report.columns.map((c) => display(c, total[c.key])), true);
    if (!rows.length) doc.moveDown().font("regular").fontSize(10).text("Nothing to show for this report.");

    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0; // write in the footer without starting a new page
      doc.font("regular").fontSize(8).fillColor("#5a6879").text(`${report.title}, page ${i + 1} of ${pages.count}`, left, doc.page.height - 30, { width, align: "right" });
    }
    doc.end();
  });
}
