"use client";

import { useState } from "react";

export type Month = { label: string; sent: number; collected: number };
const W = 640, H = 240, LEFT = 56, BOTTOM = 26, TOP = 12;
const SERIES = [["sent", "Sent to borrowers", "var(--series-1)"], ["collected", "Collected", "var(--series-2)"]] as const;
const pesos = (n: number) => "₱" + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The next round number at or above the largest value, so gridlines fall on readable amounts. */
function niceMax(v: number) {
  if (v <= 0) return 4;
  const unit = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 4, 5, 8, 10].map((m) => m * unit).find((m) => m >= v)!;
}
/** A column with rounded top corners and a square base. */
const column = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(4, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};

export function MoneyChart({ months }: { months: Month[] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = niceMax(Math.max(...months.flatMap((m) => [m.sent, m.collected])));
  const plot = H - BOTTOM - TOP;
  const y = (v: number) => TOP + plot * (1 - v / max);
  const band = (W - LEFT) / months.length;
  const bar = Math.min(24, band / 3);
  const shown = active === null ? null : months[active]!;
  return (
    <figure className="chart">
      <ul className="legend">{SERIES.map(([k, label, color]) => <li key={k}><i style={{ background: color }} />{label}</li>)}</ul>
      <div className="plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Money sent and collected in each of the last six months" onMouseLeave={() => setActive(null)}>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}><line x1={LEFT} x2={W} y1={y(max * f)} y2={y(max * f)} className={f ? "grid" : "base"} />
              <text x={LEFT - 8} y={y(max * f) + 4} textAnchor="end">{(max * f).toLocaleString("en-PH")}</text></g>
          ))}
          {months.map((m, i) => {
            const middle = LEFT + band * (i + 0.5);
            return (
              <g key={m.label} tabIndex={0} role="img" aria-label={`${m.label}: ${pesos(m.sent)} sent, ${pesos(m.collected)} collected`}
                onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}>
                <rect x={LEFT + band * i} y={0} width={band} height={H} className={active === i ? "hover" : "hit"} />
                {SERIES.map(([k, , color], s) => m[k] > 0 && <path key={k} d={column(s ? middle + 1 : middle - 1 - bar, y(m[k]), bar, y(0) - y(m[k]))} fill={color} />)}
                <text x={middle} y={H - 8} textAnchor="middle">{m.label}</text>
              </g>
            );
          })}
        </svg>
        {shown && (
          <div className="tip" style={active! < months.length / 2 ? { left: `${((LEFT + band * (active! + 1)) / W) * 100}%` } : { right: `${(1 - (LEFT + band * active!) / W) * 100}%` }}>
            <b>{shown.label}</b>{SERIES.map(([k, label, color]) => <span key={k}><i style={{ background: color }} />{label} <b>{pesos(shown[k])}</b></span>)}
          </div>
        )}
      </div>
      <details><summary>Show as a table</summary>
        <table><thead><tr><th>Month</th><th className="num">Sent (₱)</th><th className="num">Collected (₱)</th></tr></thead>
          <tbody>{months.map((m) => <tr key={m.label}><td>{m.label}</td><td className="num">{m.sent.toFixed(2)}</td><td className="num">{m.collected.toFixed(2)}</td></tr>)}</tbody></table>
      </details>
    </figure>
  );
}
