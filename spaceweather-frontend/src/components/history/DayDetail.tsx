"use client";

import { useMemo, useState } from "react";
import { scaleBand, scaleLinear } from "d3-scale";
import { runEnd, runStart } from "@/lib/derive";
import { fmtDate, fmtDateTime, fmtNum, fmtSigned, fmtTime, fmtWeekday } from "@/lib/format";
import { fmtKp, kpBand, kpThirds, STORM_KP } from "@/lib/kp";
import { useElementSize } from "@/lib/hooks";
import { barPathUp, AXIS_TEXT, LABEL_TEXT } from "@/components/charts/common";
import { useDashboard } from "@/components/state";
import { Button, DataTable, KpValue, Panel, TableToggle, Tooltip, TooltipRow } from "@/components/ui";

export default function DayDetail({ className }: { className?: string }) {
  const { days, selectedDay, full, selectStorm } = useDashboard();
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);

  // Default to the most active day so the panel is never empty.
  const peakDay = useMemo(() => {
    let best: string | null = null;
    let bk = -1;
    for (const d of days.values()) {
      if (d.maxKp > bk || (d.maxKp === bk && best !== null && d.stormIntervals > (days.get(best)?.stormIntervals ?? 0))) {
        bk = d.maxKp;
        best = d.day;
      }
    }
    return best;
  }, [days]);
  const dayKey = selectedDay ?? peakDay;
  const day = dayKey ? days.get(dayKey) : undefined;

  const runs = useMemo(() => {
    if (!day || !full) return [];
    const t0 = day.t;
    const t1 = t0 + 86_400_000;
    return full.runs.filter((r) => runStart(r) < t1 && runEnd(r) > t0);
  }, [day, full]);

  const height = 170;
  const m = { t: 18, r: 6, b: 20, l: 22 };
  const x = useMemo(
    () => scaleBand<number>().domain(day ? day.intervals.map((_, i) => i) : []).range([m.l, Math.max(m.l + 1, width - m.r)]).padding(0.25),
    [day, width, m.l, m.r],
  );
  const y = useMemo(() => scaleLinear().domain([0, 9]).range([height - m.b, m.t]), [m.b, m.t]);

  if (!day) {
    return (
      <Panel className={className} title="Day detail">
        <p className="text-[13px] text-ink-2">Loading…</p>
      </Panel>
    );
  }
  const maxIdx = day.intervals.reduce((bi, iv, i, a) => (iv.kp > a[bi].kp ? i : bi), 0);
  const bw = Math.min(24, x.bandwidth());
  const hv = hover !== null ? day.intervals[hover] : null;

  return (
    <Panel
      className={className}
      title={`${fmtWeekday(day.t)}, ${fmtDate(day.t)}`}
      subtitle={selectedDay ? "Selected day" : "Most active day of the year. Click any day in the calendar to change it."}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
        <span className="text-ink-3">Highest</span> <KpValue kp={day.maxKp} />
        <span className="text-ink-2">
          {day.stormIntervals} of {day.intervals.length} periods at storm level
        </span>
      </div>

      <div ref={ref} className="relative mt-3">
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={`Three-hour Kp on ${fmtDate(day.t)}`} onPointerLeave={() => setHover(null)}>
            {[0, 5, 9].map((v) => (
              <g key={v}>
                <line x1={m.l} x2={width - m.r} y1={y(v)} y2={y(v)} stroke="var(--grid)" />
                <text x={m.l - 6} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                  {v}
                </text>
              </g>
            ))}
            {day.intervals.map((iv, i) => {
              const bx = (x(i) ?? 0) + (x.bandwidth() - bw) / 2;
              return (
                <g key={iv.t} onPointerEnter={() => setHover(i)}>
                  <rect x={x(i)} y={m.t} width={x.bandwidth()} height={height - m.t - m.b} fill="transparent" />
                  <path d={barPathUp(bx, y(iv.kp), bw, y(0) - y(iv.kp))} fill={kpBand(iv.kp).color} opacity={hover === null || hover === i ? 1 : 0.55} />
                  {i === maxIdx && (
                    <text x={bx + bw / 2} y={y(iv.kp) - 5} textAnchor="middle" className="fill-[var(--ink)] text-[10px] font-semibold tabular">
                      {fmtKp(iv.kp)}
                    </text>
                  )}
                  <text x={bx + bw / 2} y={height - 5} textAnchor="middle" className={AXIS_TEXT}>
                    {fmtTime(iv.t).slice(0, 2)}
                  </text>
                </g>
              );
            })}
            <line x1={m.l} x2={width - m.r} y1={y(STORM_KP)} y2={y(STORM_KP)} stroke="var(--ink-2)" strokeWidth={1.25} strokeDasharray="5 4" pointerEvents="none" />
            <text x={width - m.r} y={y(STORM_KP) - 4} textAnchor="end" className={LABEL_TEXT} pointerEvents="none">
              Storm level
            </text>
          </svg>
        )}
        {hv && hover !== null && (
          <Tooltip x={(x(hover) ?? 0) + x.bandwidth() / 2} y={20} width={width}>
            <div className="mb-1 text-ink-3">
              {fmtTime(hv.t)}–{fmtTime(hv.t + 3 * 3_600_000)} UTC
            </div>
            <TooltipRow label="Kp" value={`${fmtKp(hv.kp)} (${kpThirds(hv.kp)})`} keyColor={kpBand(hv.kp).color} keyShape="box" />
            <TooltipRow label="Wind speed" value={fmtNum(hv.wind, 0, "km/s")} />
            <TooltipRow label="Bz (GSM)" value={fmtSigned(hv.bz, 1, "nT")} />
          </Tooltip>
        )}
      </div>
      <div className="text-[11px] text-ink-3">Start hour of each three-hour period (UTC)</div>

      {runs.map((r) => (
        <div key={r.start_utc} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface-2/60 px-3 py-2 text-[12.5px]">
          <div>
            <div className="font-medium text-ink">Part of a {r.observed_hours}-hour storm period</div>
            <div className="text-ink-3 tabular">
              {fmtDateTime(r.start_utc)} → {fmtDateTime(r.end_exclusive_utc)}
            </div>
          </div>
          <Button size="sm" onClick={() => selectStorm(r, { autoplay: true, reveal: true })}>
            View this storm
          </Button>
        </div>
      ))}

      <TableToggle label="this day">
        <DataTable
          head={["UTC", "Kp", "Wind km/s", "Bz nT"]}
          rows={day.intervals.map((iv) => [
            fmtTime(iv.t),
            `${fmtKp(iv.kp)} (${kpThirds(iv.kp)})`,
            iv.wind === null ? <span className="text-ink-3">no data</span> : fmtNum(iv.wind, 0),
            iv.bz === null ? <span className="text-ink-3">no data</span> : fmtSigned(iv.bz, 1),
          ])}
        />
      </TableToggle>
    </Panel>
  );
}
