"use client";

import { useState, type PointerEvent } from "react";
import { scaleLinear } from "d3-scale";
import { HOUR, STEP } from "@/lib/derive";
import { fmtDayMonth, fmtMonthKey, fmtTime, fmtWeekday } from "@/lib/format";
import { useElementSize } from "@/lib/hooks";
import { STORM_KP, fmtKp, kpBand } from "@/lib/kp";
import type { OutlookMonth, OutlookResponse, SkillLead } from "@/lib/types";
import { AXIS_TEXT, HALO, LABEL_TEXT, barPathUp } from "@/components/charts/common";
import { DataTable, TableToggle, Tooltip, TooltipRow } from "@/components/ui";

const DAY = 24 * HOUR;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const pointerX = (e: PointerEvent<Element>) => e.clientX - e.currentTarget.getBoundingClientRect().left;
export const fmtPeriod = (t: number) => `${fmtDayMonth(t)}, ${fmtTime(t)}–${fmtTime(t + STEP)} UTC`;

function StormLine({ x1, x2, y }: { x1: number; x2: number; y: number }) {
  return (
    <>
      <line x1={x1} x2={x2} y1={y} y2={y} stroke="var(--ink-2)" strokeWidth={1.25} strokeDasharray="6 4" />
      <text x={x1 + 4} y={y - 6} className={LABEL_TEXT} style={HALO}>
        Storm level · Kp 5
      </text>
    </>
  );
}

// ---------------------------------------------------------------- last three days, next three days

const T = { t: 20, r: 8, b: 24, l: 24, h: 290 };

interface Slot {
  t: number;
  observed: number | null;
  recalculated: number | null;
  noaa: number | null;
  current: boolean;
}

/** Observed Kp up to now, our prediction for the period in progress, then NOAA's three-day forecast. */
export function Timeline({ data, now }: { data: OutlookResponse; now: number }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const p = data.prediction;
  const target = p.target_start_utc ? Date.parse(p.target_start_utc) : null;

  const slots = new Map<number, Slot>();
  const slot = (t: number) => {
    const s = slots.get(t) ?? { t, observed: null, recalculated: null, noaa: null, current: t === target };
    slots.set(t, s);
    return s;
  };
  for (const r of data.recent) Object.assign(slot(Date.parse(r.time_utc)), { observed: r.kp, recalculated: r.recalculated });
  if (target !== null) slot(target);
  for (const r of data.noaa_3day.rows) slot(Date.parse(r.time_utc)).noaa = r.kp;
  const rows = [...slots.values()].sort((a, b) => a.t - b.t);
  if (!rows.length) return <p className="text-[13px] text-ink-2">No recent Kp and no forecast are available. This is not the same as calm conditions.</p>;

  const t0 = rows[0].t;
  const t1 = rows[rows.length - 1].t + STEP;
  const right = Math.max(T.l + 1, width - T.r);
  const x = scaleLinear().domain([t0, t1]).range([T.l, right]);
  const y = scaleLinear().domain([0, 9]).range([T.h - T.b, T.t]);
  const step = (get: (s: Slot) => number | null) =>
    rows
      .map((s, i) => {
        const v = get(s);
        if (v === null) return "";
        const joined = i > 0 && rows[i - 1].t === s.t - STEP && get(rows[i - 1]) !== null;
        return `${joined ? "V" : `M${x(s.t)},`}${y(v)}H${x(s.t + STEP)}`;
      })
      .join("");
  const ticks: number[] = [];
  for (let t = Math.ceil(t0 / DAY) * DAY; t < t1; t += DAY) ticks.push(t);
  const nowX = now >= t0 && now <= t1 ? x(now) : null;
  const hv = hover === null ? null : (rows.find((s) => s.t <= hover && hover < s.t + STEP) ?? null);

  return (
    <div>
      <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-ink-2" aria-label="Marks on this chart">
        <li className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-4 border-t-2" style={{ borderColor: "var(--actual)", background: "rgba(201,209,228,0.16)" }} aria-hidden />
          Observed Kp
        </li>
        <li className="inline-flex items-center gap-1.5">
          <svg width="12" height="16" aria-hidden>
            <line x1="6" x2="6" y1="1" y2="15" stroke="var(--model)" strokeWidth="2" strokeLinecap="round" />
            <circle cx="6" cy="8" r="4" fill="var(--model)" />
          </svg>
          Our prediction, with its likely range
        </li>
        <li className="inline-flex items-center gap-1.5">
          <svg width="10" height="10" aria-hidden>
            <circle cx="5" cy="5" r="3.25" fill="var(--surface)" stroke="var(--model)" strokeWidth="1.75" />
          </svg>
          Recalculated for the last day
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span className="w-4 border-t-2 border-dashed" style={{ borderColor: "var(--actual)" }} aria-hidden />
          NOAA forecast
        </li>
      </ul>
      <div ref={ref} className="relative" onPointerMove={(e) => setHover(x.invert(pointerX(e)))} onPointerLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={T.h} role="img" aria-label="Observed Kp for the last three days, our prediction for the current period and NOAA's forecast for the next three days" className="block">
            {[0, 3, 6, 9].map((v) => (
              <g key={v}>
                <line x1={T.l} x2={right} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} />
                <text x={T.l - 6} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                  {v}
                </text>
              </g>
            ))}
            {ticks.map((t) => (
              <g key={t}>
                <line x1={x(t)} x2={x(t)} y1={T.t} y2={y(0)} stroke="var(--grid)" />
                {x(t) + 34 < width && (
                  <text x={x(t) + 3} y={T.h - 8} className={AXIS_TEXT}>
                    {fmtDayMonth(t)}
                  </text>
                )}
              </g>
            ))}
            {rows.map((s) => s.observed !== null && <rect key={s.t} x={x(s.t)} y={y(s.observed)} width={x(s.t + STEP) - x(s.t)} height={y(0) - y(s.observed)} fill="var(--actual)" fillOpacity={0.12} />)}
            <path d={step((s) => s.observed)} fill="none" stroke="var(--actual)" strokeWidth={2} strokeLinejoin="round" />
            <path d={step((s) => s.noaa)} fill="none" stroke="var(--actual)" strokeWidth={2} strokeDasharray="4 3" strokeLinejoin="round" />
            <StormLine x1={T.l} x2={right} y={y(STORM_KP)} />
            {nowX !== null && (
              <>
                <line x1={nowX} x2={nowX} y1={T.t - 6} y2={y(0)} stroke="var(--ink)" strokeOpacity={0.7} />
                <text x={nowX} y={T.t - 10} textAnchor="middle" className="fill-[var(--ink)] text-[11px] font-medium">
                  Now
                </text>
              </>
            )}
            {hv && <rect x={x(hv.t)} y={T.t} width={x(hv.t + STEP) - x(hv.t)} height={y(0) - T.t} fill="#fff" fillOpacity={0.06} />}
            {rows.map(
              (s) => s.recalculated !== null && <circle key={s.t} cx={x(s.t + STEP / 2)} cy={y(s.recalculated)} r={3.25} fill="var(--surface)" stroke="var(--model)" strokeWidth={1.75} />,
            )}
            {target !== null && p.predicted !== undefined && p.similar && (
              <>
                <line x1={x(target + STEP / 2)} x2={x(target + STEP / 2)} y1={y(p.similar.low)} y2={y(p.similar.high)} stroke="var(--model)" strokeWidth={2.5} strokeLinecap="round" />
                <circle cx={x(target + STEP / 2)} cy={y(p.predicted)} r={5} fill="var(--model)" stroke="var(--surface)" strokeWidth={2} />
              </>
            )}
          </svg>
        )}
        {hv && (
          <Tooltip x={x(hv.t + STEP / 2)} y={24} width={width}>
            <div className="mb-1 text-ink-3">{fmtPeriod(hv.t)}</div>
            {hv.observed !== null && <TooltipRow label="Observed" value={fmtKp(hv.observed)} keyColor="var(--actual)" />}
            {hv.recalculated !== null && <TooltipRow label="Our model (recalculated)" value={fmtKp(hv.recalculated, 1)} keyColor="var(--model)" />}
            {hv.current && p.predicted !== undefined && <TooltipRow label="Our prediction" value={fmtKp(p.predicted, 1)} keyColor="var(--model)" />}
            {hv.current && p.similar && <TooltipRow label="Likely range" value={`${fmtKp(p.similar.low, 1)}–${fmtKp(p.similar.high, 1)}`} />}
            {hv.noaa !== null && <TooltipRow label="NOAA forecast" value={fmtKp(hv.noaa)} keyColor="var(--actual)" />}
            {hv.observed === null && hv.noaa === null && !hv.current && <div className="text-ink-2">Missing</div>}
          </Tooltip>
        )}
      </div>
      <TableToggle label="observed, predicted and forecast Kp">
        <DataTable
          head={["Period (UTC)", "Observed", "Our model", "NOAA forecast"]}
          rows={rows.map((s) => [
            fmtPeriod(s.t),
            s.observed === null ? "—" : fmtKp(s.observed),
            s.current && p.predicted !== undefined ? `${fmtKp(p.predicted, 1)} (live)` : s.recalculated === null ? "—" : `${fmtKp(s.recalculated, 1)} (recalculated)`,
            s.noaa === null ? "—" : fmtKp(s.noaa),
          ])}
        />
      </TableToggle>
    </div>
  );
}

// ---------------------------------------------------------------- NOAA's next 27 days

const D = { t: 20, r: 4, b: 24, l: 20, h: 250 };

export function DailyOutlook({ days }: { days: OutlookResponse["noaa_27day"]["days"] }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const right = Math.max(D.l + 1, width - D.r);
  const band = (right - D.l) / days.length;
  const bar = Math.min(24, band - 2);
  const y = scaleLinear().domain([0, 9]).range([D.h - D.b, D.t]);
  const cx = (i: number) => D.l + (i + 0.5) * band;
  const every = [1, 2, 4, 7].find((n) => n * band >= 46) ?? 9;
  const hv = hover === null ? null : days[hover];
  return (
    <div>
      <div ref={ref} className="relative" onPointerMove={(e) => setHover(clamp(Math.floor((pointerX(e) - D.l) / band), 0, days.length - 1))} onPointerLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={D.h} role="img" aria-label="NOAA's highest expected Kp for each of the next 27 days" className="block">
            {[0, 3, 6, 9].map((v) => (
              <g key={v}>
                <line x1={D.l} x2={right} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} />
                <text x={D.l - 6} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                  {v}
                </text>
              </g>
            ))}
            {hover !== null && <rect x={cx(hover) - band / 2} y={D.t} width={band} height={y(0) - D.t} fill="#fff" fillOpacity={0.06} />}
            <StormLine x1={D.l} x2={right} y={y(STORM_KP)} />
            {days.map((d, i) => (
              <g key={d.date}>
                <path d={barPathUp(cx(i) - bar / 2, y(d.kp), bar, y(0) - y(d.kp), 3)} fill={kpBand(d.kp).color} />
                {band >= 9 && (
                  <text x={cx(i)} y={y(d.kp) - 5} textAnchor="middle" className={d.kp >= STORM_KP ? "fill-[var(--ink)] text-[11.5px] font-semibold tabular" : "fill-[var(--ink-2)] text-[10px] tabular"} style={HALO}>
                    {d.kp}
                  </text>
                )}
                {i % every === 0 && cx(i) + 18 < width && (
                  <text x={cx(i)} y={D.h - 8} textAnchor={cx(i) < 34 ? "start" : "middle"} dx={cx(i) < 34 ? -bar / 2 : 0} className={AXIS_TEXT}>
                    {fmtDayMonth(Date.parse(d.date))}
                  </text>
                )}
              </g>
            ))}
          </svg>
        )}
        {hv && hover !== null && (
          <Tooltip x={cx(hover)} y={24} width={width}>
            <div className="mb-1 text-ink-3">
              {fmtWeekday(Date.parse(hv.date))} {fmtDayMonth(Date.parse(hv.date))}
            </div>
            <TooltipRow label="Highest Kp" value={hv.kp} keyColor={kpBand(hv.kp).color} keyShape="box" />
            <TooltipRow label="Level" value={kpBand(hv.kp).label} />
          </Tooltip>
        )}
      </div>
      <TableToggle label="NOAA's daily outlook">
        <DataTable head={["Day (UTC)", "Highest Kp", "Level", "A index"]} rows={days.map((d) => [`${fmtWeekday(Date.parse(d.date))} ${fmtDayMonth(Date.parse(d.date))}`, d.kp, kpBand(d.kp).label, d.a_index])} />
      </TableToggle>
    </div>
  );
}

// ---------------------------------------------------------------- how far ahead

/** Two measures of the same test, each with its own column. */
export function SkillBars({ leads }: { leads: SkillLead[] }) {
  const max = Math.max(...leads.map((l) => l.better_than_average_pct), 1);
  return (
    <table className="w-full text-[12.5px]">
      <thead className="text-left text-[12px] text-ink-3">
        <tr>
          <th scope="col" className="pb-2 pr-3 font-normal">
            How far ahead
          </th>
          <th scope="col" className="w-[45%] pb-2 pr-3 font-normal">
            Better than guessing the average
          </th>
          <th scope="col" className="pb-2 text-right font-normal">
            Storm periods flagged
          </th>
        </tr>
      </thead>
      <tbody>
        {leads.map((l) => (
          <tr key={l.label}>
            <th scope="row" className="whitespace-nowrap py-1 pr-3 text-left font-normal text-ink-2">
              {l.label}
            </th>
            <td className="py-1 pr-3">
              <span className="flex items-center gap-2">
                <span className="h-2.5 flex-1 rounded-r-[4px] bg-white/[0.05]" aria-hidden>
                  <span className="block h-full rounded-r-[4px]" style={{ width: `${(100 * Math.max(0, l.better_than_average_pct)) / max}%`, background: "var(--model)" }} />
                </span>
                <span className="w-9 text-right font-medium text-ink tabular">{l.better_than_average_pct.toFixed(0)}%</span>
              </span>
            </td>
            <td className="whitespace-nowrap py-1 text-right text-ink tabular">
              {l.storm_periods_flagged} <span className="text-ink-3">of {l.storm_periods}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------- storm days by month

const C = { t: 14, r: 4, b: 46, l: 24, h: 320 };

/** Expected storm days per month: our estimate and range, over one dot for every past year. */
export function MonthlyOutlook({ months }: { months: OutlookMonth[] }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const right = Math.max(C.l + 1, width - C.r);
  const band = (right - C.l) / months.length;
  const top = Math.max(...months.flatMap((m) => [m.high, ...m.history.map((h) => h.days)]));
  const y = scaleLinear().domain([0, top + 1]).range([C.h - C.b, C.t]);
  const cx = (i: number) => C.l + (i + 0.5) * band;
  const half = Math.min(30, band / 2 - 2);
  const hv = hover === null ? null : months[hover];

  // Years with the same count sit side by side.
  const dots = (m: OutlookMonth) => {
    const counts = new Map<number, number>();
    for (const h of m.history) counts.set(h.days, (counts.get(h.days) ?? 0) + 1);
    return [...counts].flatMap(([days, n]) => {
      const gap = Math.min(6.5, (band - 6) / Math.max(n, 1));
      return Array.from({ length: n }, (_, k) => ({ key: `${days}-${k}`, days, dx: (k - (n - 1) / 2) * gap }));
    });
  };
  const most = (m: OutlookMonth) => m.history.reduce((a, b) => (b.days > a.days ? b : a));

  return (
    <div>
      <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-ink-2" aria-label="Marks on this chart">
        <li className="inline-flex items-center gap-1.5">
          <span className="relative h-3.5 w-5 rounded-[3px]" style={{ background: "rgba(152,135,239,0.22)" }} aria-hidden>
            <span className="absolute inset-x-0 top-1.5 h-[2.5px] rounded" style={{ background: "var(--model)" }} />
          </span>
          Expected storm days (number below), with the likely range
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: "var(--ink-3)" }} aria-hidden />
          One past year
        </li>
      </ul>
      <div ref={ref} className="relative" onPointerMove={(e) => setHover(clamp(Math.floor((pointerX(e) - C.l) / band), 0, months.length - 1))} onPointerLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={C.h} role="img" aria-label="Expected number of storm days in each of the next 12 months, with past years for comparison" className="block">
            {y.ticks(5).map((v) => (
              <g key={v}>
                <line x1={C.l} x2={right} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} />
                <text x={C.l - 6} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                  {v}
                </text>
              </g>
            ))}
            {months.map((m, i) => (
              <g key={m.month}>
                {hover === i && <rect x={cx(i) - band / 2} y={C.t} width={band} height={y(0) - C.t} fill="#fff" fillOpacity={0.05} />}
                <rect x={cx(i) - half} y={y(m.high)} width={2 * half} height={y(m.low) - y(m.high)} rx={4} fill="var(--model)" fillOpacity={0.2} />
                {dots(m).map((d) => (
                  <circle key={d.key} cx={cx(i) + d.dx} cy={y(d.days)} r={band < 40 ? 1.75 : 2.5} fill="var(--ink-3)" fillOpacity={0.75} />
                ))}
                <line x1={cx(i) - half} x2={cx(i) + half} y1={y(m.expected)} y2={y(m.expected)} stroke="var(--model)" strokeWidth={3} strokeLinecap="round" />
                <text x={cx(i)} y={y(0) + 18} textAnchor="middle" className="fill-[var(--ink)] text-[13px] font-semibold tabular">
                  {Math.round(m.expected)}
                  {band >= 80 && <tspan className="fill-[var(--ink-3)] text-[11px] font-normal"> days</tspan>}
                </text>
                <text x={cx(i)} y={C.h - 8} textAnchor="middle" className={AXIS_TEXT}>
                  {band < 40 ? fmtMonthKey(m.month).slice(0, 1) : band < 62 || (i > 0 && !m.month.endsWith("-01")) ? fmtMonthKey(m.month).slice(0, 3) : fmtMonthKey(m.month)}
                </text>
              </g>
            ))}
          </svg>
        )}
        {hv && hover !== null && (
          <Tooltip x={cx(hover)} y={20} width={width}>
            <div className="mb-1 font-medium text-ink">{fmtMonthKey(hv.month, true)}</div>
            <TooltipRow label="Expected storm days" value={`about ${Math.round(hv.expected)}`} keyColor="var(--model)" />
            <TooltipRow label="Likely range" value={`${hv.low} to ${hv.high}`} />
            <TooltipRow label="Past years with any" value={`${hv.years_with_a_storm} of ${hv.history.length}`} />
            <TooltipRow label="Most in a past year" value={`${most(hv).days} (${most(hv).year})`} />
          </Tooltip>
        )}
      </div>
      <TableToggle label="expected storm days by month">
        <DataTable
          head={["Month", "Expected storm days", "Likely range", "Past years with any", "Most in a past year"]}
          rows={months.map((m) => [fmtMonthKey(m.month, true), `about ${Math.round(m.expected)}`, `${m.low} to ${m.high}`, `${m.years_with_a_storm} of ${m.history.length}`, `${most(m).days} (${most(m).year})`])}
        />
      </TableToggle>
    </div>
  );
}
