"use client";

import { useMemo, useState } from "react";
import { scaleBand, scaleLinear } from "d3-scale";
import { fmtInt, fmtMonthKey, fmtPct } from "@/lib/format";
import { KP_BANDS, fmtKp, kpBand, kpThirds } from "@/lib/kp";
import { useElementSize } from "@/lib/hooks";
import type { HistogramBin, MonthlyRate } from "@/lib/types";
import { AXIS_TEXT, barPathUp } from "@/components/charts/common";
import { DataTable, TableToggle, Tooltip, TooltipRow } from "@/components/ui";

const STORM_COLOR = KP_BANDS[3].color; // storm level starts at G1

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

/** Share of three-hour intervals at storm level, by month. */
export function MonthlyStormChart({ monthly }: { monthly: MonthlyRate[] }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 220;
  const m = { t: 22, r: 8, b: 24, l: 34 };
  const yMax = niceMax(Math.max(...monthly.map((d) => d.storm_pct), 1));
  const x = useMemo(
    () => scaleBand<string>().domain(monthly.map((d) => d.month)).range([m.l, Math.max(m.l + 1, width - m.r)]).padding(0.3),
    [monthly, width, m.l, m.r],
  );
  const y = useMemo(() => scaleLinear().domain([0, yMax]).range([height - m.b, m.t]), [yMax, m.b, m.t]);
  const maxIdx = monthly.reduce((bi, d, i, a) => (d.storm_pct > a[bi].storm_pct ? i : bi), 0);
  const bw = Math.min(24, x.bandwidth());
  const hv = hover !== null ? monthly[hover] : null;

  if (monthly.length < 2) {
    const d = monthly[0];
    return d ? (
      <div className="py-6">
        <div className="text-4xl font-semibold text-ink">{fmtPct(d.storm_pct)}</div>
        <div className="mt-1 text-sm text-ink-2">
          of {fmtInt(d.intervals)} intervals in {fmtMonthKey(d.month, true)} were at storm level ({d.storm_intervals} intervals). Widen the study window to compare months.
        </div>
      </div>
    ) : null;
  }

  return (
    <div>
      <div ref={ref} className="relative" onPointerLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label="Storm-level share of intervals by month">
            {y.ticks(4).map((v) => (
              <g key={v}>
                <line x1={m.l} x2={width - m.r} y1={y(v)} y2={y(v)} stroke="var(--grid)" />
                <text x={m.l - 6} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                  {v}%
                </text>
              </g>
            ))}
            {monthly.map((d, i) => {
              const bx = (x(d.month) ?? 0) + (x.bandwidth() - bw) / 2;
              return (
                <g key={d.month} onPointerEnter={() => setHover(i)}>
                  <rect x={x(d.month)} y={m.t} width={x.bandwidth()} height={height - m.t - m.b} fill="transparent" />
                  <path d={barPathUp(bx, y(d.storm_pct), bw, y(0) - y(d.storm_pct))} fill={STORM_COLOR} opacity={hover === null || hover === i ? 1 : 0.5} />
                  {i === maxIdx && d.storm_pct > 0 && (
                    <text x={bx + bw / 2} y={y(d.storm_pct) - 5} textAnchor="middle" className="fill-[var(--ink)] text-[10px] font-semibold tabular">
                      {fmtPct(d.storm_pct)}
                    </text>
                  )}
                  <text x={bx + bw / 2} y={height - 6} textAnchor="middle" className={AXIS_TEXT}>
                    {fmtMonthKey(d.month).slice(0, 3)}
                  </text>
                </g>
              );
            })}
            <line x1={m.l} x2={width - m.r} y1={y(0)} y2={y(0)} stroke="var(--axis)" />
          </svg>
        )}
        {hv && hover !== null && (
          <Tooltip x={(x(hv.month) ?? 0) + x.bandwidth() / 2} y={20} width={width}>
            <div className="mb-1 font-medium text-ink">{fmtMonthKey(hv.month, true)}</div>
            <TooltipRow label="Storm-level share" value={fmtPct(hv.storm_pct)} keyColor={STORM_COLOR} keyShape="box" />
            <TooltipRow label="Storm-level intervals" value={`${hv.storm_intervals} of ${hv.intervals}`} />
            <TooltipRow label="Highest Kp" value={`${fmtKp(hv.peak_kp)} (${kpThirds(hv.peak_kp)})`} />
          </Tooltip>
        )}
      </div>
      <TableToggle label="monthly storm-level share">
        <DataTable
          head={["Month", "Intervals", "Storm-level intervals", "Share", "Highest Kp"]}
          rows={monthly.map((d) => [fmtMonthKey(d.month, true), d.intervals, d.storm_intervals, fmtPct(d.storm_pct), `${fmtKp(d.peak_kp)} (${kpThirds(d.peak_kp)})`])}
        />
      </TableToggle>
    </div>
  );
}

/** How often each Kp level occurred (backend bins [0,1) … [8,9), 9). */
export function KpDistributionChart({ histogram }: { histogram: HistogramBin[] }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 220;
  const m = { t: 22, r: 8, b: 24, l: 40 };
  const total = histogram.reduce((s, b) => s + b.count, 0);
  const yMax = niceMax(Math.max(...histogram.map((b) => b.count), 1));
  const x = useMemo(
    () => scaleBand<number>().domain(histogram.map((_, i) => i)).range([m.l, Math.max(m.l + 1, width - m.r)]).padding(0.2),
    [histogram, width, m.l, m.r],
  );
  const y = useMemo(() => scaleLinear().domain([0, yMax]).range([height - m.b, m.t]), [yMax, m.b, m.t]);
  const bw = Math.min(24, x.bandwidth());
  const hv = hover !== null ? histogram[hover] : null;

  return (
    <div>
      <div ref={ref} className="relative" onPointerLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label="Distribution of three-hour Kp values">
            {y.ticks(4).map((v) => (
              <g key={v}>
                <line x1={m.l} x2={width - m.r} y1={y(v)} y2={y(v)} stroke="var(--grid)" />
                <text x={m.l - 6} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                  {fmtInt(v)}
                </text>
              </g>
            ))}
            {histogram.map((b, i) => {
              const bx = (x(i) ?? 0) + (x.bandwidth() - bw) / 2;
              return (
                <g key={b.bin} onPointerEnter={() => setHover(i)}>
                  <rect x={x(i)} y={m.t} width={x.bandwidth()} height={height - m.t - m.b} fill="transparent" />
                  <path d={barPathUp(bx, y(b.count), bw, y(0) - y(b.count))} fill={kpBand(i).color} opacity={hover === null || hover === i ? 1 : 0.5} />
                  <text x={bx + bw / 2} y={y(b.count) - 5} textAnchor="middle" className="fill-[var(--ink-2)] text-[10px] tabular">
                    {b.count}
                  </text>
                  <text x={bx + bw / 2} y={height - 6} textAnchor="middle" className={AXIS_TEXT}>
                    {i}
                  </text>
                </g>
              );
            })}
            <line x1={m.l} x2={width - m.r} y1={y(0)} y2={y(0)} stroke="var(--axis)" />
          </svg>
        )}
        {hv && hover !== null && (
          <Tooltip x={(x(hover) ?? 0) + x.bandwidth() / 2} y={20} width={width}>
            <div className="mb-1 font-medium text-ink">Kp {hv.bin}</div>
            <TooltipRow label="Intervals" value={fmtInt(hv.count)} keyColor={kpBand(hover).color} keyShape="box" />
            <TooltipRow label="Share" value={total ? fmtPct((100 * hv.count) / total) : "—"} />
            <TooltipRow label="Band" value={kpBand(hover).short} />
          </Tooltip>
        )}
      </div>
      <div className="text-[10px] text-ink-3">Kp bin (lower bound); the last bin is exactly 9</div>
      <TableToggle label="Kp distribution">
        <DataTable head={["Kp bin", "Intervals", "Share"]} rows={histogram.map((b) => [b.bin, b.count, total ? fmtPct((100 * b.count) / total) : "—"])} />
      </TableToggle>
    </div>
  );
}
