"use client";

import { useId, useMemo, useState } from "react";
import { scaleLinear } from "d3-scale";
import { area, line } from "d3-shape";
import { HOUR, STEP } from "@/lib/derive";
import { fmtDayMonth, fmtNum, fmtSigned, fmtTime } from "@/lib/format";
import { fmtKp, kpBand, kpThirds, STORM_KP } from "@/lib/kp";
import { useElementSize } from "@/lib/hooks";
import type { Interval } from "@/lib/types";
import { AXIS_TEXT, LABEL_TEXT, barPathUp } from "@/components/charts/common";
import { Tooltip, TooltipRow } from "@/components/ui";

interface Props {
  rows: Interval[];
  /** Playhead position in intervals from the window start (0..rows.length). */
  pos: number;
  runSpan: [number, number];
  onSeek: (pos: number) => void;
  /** Optional fixed scales so small multiples can share them. */
  windDomain?: [number, number];
  bzLimit?: number;
  compact?: boolean;
  xDomain?: [number, number];
  showPlayhead?: boolean;
}

/** Kp, solar-wind speed and Bz as small multiples on one shared time axis (never a dual axis). */
export default function ReplayCharts({ rows, pos, runSpan, onSeek, windDomain, bzLimit, compact = false, xDomain, showPlayhead = true }: Props) {
  const uid = useId().replace(/:/g, "");
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const m = { l: compact ? 34 : 44, r: 10 };
  const hKp = compact ? 96 : 150;
  const hWind = compact ? 70 : 104;
  const hBz = compact ? 80 : 116;
  const pad = { t: 14, b: 8 };

  const t0 = rows[0]?.t ?? 0;
  const tEnd = rows.length ? rows[rows.length - 1].t + STEP : 1;
  const [d0, d1] = xDomain ?? [t0, tEnd];
  const x = useMemo(() => scaleLinear().domain([d0, d1]).range([m.l, Math.max(m.l + 1, width - m.r)]), [d0, d1, width, m.l, m.r]);
  const playT = t0 + pos * STEP;

  const winds = rows.map((r) => r.wind).filter((v): v is number => v !== null);
  const wDom: [number, number] = windDomain ?? [
    Math.floor((Math.min(...winds, 400) - 30) / 50) * 50,
    Math.ceil((Math.max(...winds, 500) + 30) / 50) * 50,
  ];
  const bzs = rows.map((r) => r.bz).filter((v): v is number => v !== null);
  const bzL = bzLimit ?? Math.max(5, Math.ceil(Math.max(...bzs.map(Math.abs), 1) / 5) * 5);

  const yKp = scaleLinear().domain([0, 9]).range([hKp - pad.b, pad.t]);
  const yW = scaleLinear().domain(wDom).range([hWind - pad.b, pad.t]);
  const yBz = scaleLinear().domain([-bzL, bzL]).range([hBz - pad.b, pad.t]);

  const mid = (r: Interval) => r.t + 1.5 * HOUR;
  const windLine = line<Interval>().defined((r) => r.wind !== null).x((r) => x(mid(r))).y((r) => yW(r.wind ?? 0))(rows) ?? "";
  const bzLine = line<Interval>().defined((r) => r.bz !== null).x((r) => x(mid(r))).y((r) => yBz(r.bz ?? 0))(rows) ?? "";
  const bzArea = area<Interval>().defined((r) => r.bz !== null).x((r) => x(mid(r))).y0(yBz(0)).y1((r) => yBz(r.bz ?? 0))(rows) ?? "";

  // Absolute UTC ticks for the replay; hours-from-start ticks for comparison multiples.
  const dayTicks = useMemo(() => {
    const out: number[] = [];
    const step = (d1 - d0) / HOUR > 120 ? 24 * HOUR : 12 * HOUR;
    const first = compact ? d0 : Math.ceil(d0 / step) * step;
    for (let t = first; t <= d1; t += step) out.push(t);
    return out;
  }, [d0, d1, compact]);
  // Tick labels need room: drop any that would collide with the previous one or the right edge.
  const labelTicks = useMemo(() => {
    const half = compact ? 16 : 38;
    const kept: number[] = [];
    let lastRight = -Infinity;
    for (const t of dayTicks) {
      const tx = x(t);
      const left = Math.max(tx - half, m.l - 4);
      if (left < lastRight + 6 || tx + half > width + 2) continue;
      kept.push(t);
      lastRight = left + 2 * half;
    }
    return kept;
  }, [dayTicks, x, compact, width, m.l]);

  const cur = rows[Math.min(rows.length - 1, Math.max(0, Math.floor(pos)))];
  const hv = hover !== null ? rows[hover] : null;
  const px = x(playT);
  const bw = Math.max(1, x(t0 + STEP) - x(t0) - 2); // 2px surface gap between touching bars

  function idxAt(clientX: number, rect: DOMRect) {
    const t = x.invert(clientX - rect.left);
    return Math.max(0, Math.min(rows.length - 1, Math.floor((t - t0) / STEP)));
  }

  const runRect = (h: number) =>
    runSpan[1] > runSpan[0] ? <rect x={x(runSpan[0])} y={0} width={Math.max(0, x(runSpan[1]) - x(runSpan[0]))} height={h} fill="rgba(255,255,255,0.035)" /> : null;
  const playLine = (h: number) =>
    showPlayhead ? <line x1={px} x2={px} y1={0} y2={h} stroke="#ffffff" strokeOpacity={0.8} strokeWidth={1.5} /> : null;
  const hoverLine = (h: number) => (hv ? <line x1={x(mid(hv))} x2={x(mid(hv))} y1={0} y2={h} stroke="var(--axis)" /> : null);
  const grid = (h: number) => dayTicks.map((t) => <line key={t} x1={x(t)} x2={x(t)} y1={0} y2={h} stroke="var(--grid)" />);

  const panelLabel = (text: string) =>
    !compact && (
      <text x={m.l} y={10} className="fill-[var(--ink-2)] text-[10px] font-medium">
        {text}
      </text>
    );

  return (
    <div
      ref={ref}
      className="relative touch-none select-none"
      onPointerMove={(e) => setHover(idxAt(e.clientX, e.currentTarget.getBoundingClientRect()))}
      onPointerLeave={() => setHover(null)}
      onPointerDown={(e) => onSeek(idxAt(e.clientX, e.currentTarget.getBoundingClientRect()))}
    >
      {width > 0 && rows.length > 0 && (
        <>
          {/* Kp */}
          <svg width={width} height={hKp} role="img" aria-label="Three-hour Kp during the replay window" className="block">
            {runRect(hKp)}
            {grid(hKp)}
            {[0, 5, 9].map((v) => (
              <g key={v}>
                <line x1={m.l} x2={width - m.r} y1={yKp(v)} y2={yKp(v)} stroke="var(--grid)" />
                <text x={m.l - 6} y={yKp(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                  {v}
                </text>
              </g>
            ))}
            {rows.map((r) => (
              <path
                key={r.t}
                d={barPathUp(x(r.t) + 1, yKp(r.kp), bw, yKp(0) - yKp(r.kp), compact ? 2 : 4)}
                fill={kpBand(r.kp).color}
                opacity={!showPlayhead || r.t < playT ? 1 : 0.3}
              />
            ))}
            <line x1={m.l} x2={width - m.r} y1={yKp(STORM_KP)} y2={yKp(STORM_KP)} stroke="var(--ink-2)" strokeWidth={1.5} strokeDasharray="6 4" />
            {!compact && (
              <text x={width - m.r} y={yKp(STORM_KP) - 4} textAnchor="end" className={LABEL_TEXT}>
                Storm level · Kp 5
              </text>
            )}
            {panelLabel("Kp (GFZ, three-hour)")}
            {hoverLine(hKp)}
            {playLine(hKp)}
          </svg>

          {/* Wind */}
          <svg width={width} height={hWind} role="img" aria-label="Solar-wind speed during the replay window" className="mt-1 block">
            <defs>
              <clipPath id={`played-w-${uid}`}>
                <rect x={0} y={0} width={showPlayhead ? Math.max(0, px) : width} height={hWind} />
              </clipPath>
            </defs>
            {runRect(hWind)}
            {grid(hWind)}
            {yW.ticks(3).map((v) => (
              <g key={v}>
                <line x1={m.l} x2={width - m.r} y1={yW(v)} y2={yW(v)} stroke="var(--grid)" />
                <text x={m.l - 6} y={yW(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                  {v}
                </text>
              </g>
            ))}
            <path d={windLine} fill="none" stroke="var(--wind)" strokeWidth={2} strokeOpacity={0.3} strokeLinejoin="round" strokeLinecap="round" />
            <path d={windLine} fill="none" stroke="var(--wind)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" clipPath={`url(#played-w-${uid})`} />
            {panelLabel("Solar-wind speed (km/s)")}
            {hoverLine(hWind)}
            {playLine(hWind)}
            {showPlayhead && cur?.wind !== null && cur && (
              <circle cx={x(mid(cur))} cy={yW(cur.wind!)} r={4} fill="var(--wind)" stroke="var(--surface)" strokeWidth={2} />
            )}
          </svg>

          {/* Bz */}
          <svg width={width} height={hBz} role="img" aria-label="Interplanetary magnetic field Bz during the replay window" className="mt-1 block">
            <defs>
              <clipPath id={`north-${uid}`}>
                <rect x={0} y={0} width={width} height={yBz(0)} />
              </clipPath>
              <clipPath id={`south-${uid}`}>
                <rect x={0} y={yBz(0)} width={width} height={hBz - yBz(0)} />
              </clipPath>
              <clipPath id={`played-b-${uid}`}>
                <rect x={0} y={0} width={showPlayhead ? Math.max(0, px) : width} height={hBz} />
              </clipPath>
            </defs>
            {runRect(hBz)}
            {grid(hBz)}
            {[-bzL, 0, bzL].map((v) => (
              <g key={v}>
                <line x1={m.l} x2={width - m.r} y1={yBz(v)} y2={yBz(v)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} />
                <text x={m.l - 6} y={yBz(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                  {v > 0 ? `+${v}` : v < 0 ? `−${-v}` : 0}
                </text>
              </g>
            ))}
            <path d={bzArea} fill="var(--bz-north)" fillOpacity={0.16} clipPath={`url(#north-${uid})`} />
            <path d={bzArea} fill="var(--bz-south)" fillOpacity={0.2} clipPath={`url(#south-${uid})`} />
            <path d={bzLine} fill="none" stroke="#c9d1e4" strokeWidth={2} strokeOpacity={0.3} strokeLinejoin="round" />
            <path d={bzLine} fill="none" stroke="#c9d1e4" strokeWidth={2} strokeLinejoin="round" clipPath={`url(#played-b-${uid})`} />
            {!compact && (
              <>
                <text x={width - m.r} y={pad.t + 2} textAnchor="end" className={LABEL_TEXT}>
                  Northward (+)
                </text>
                <text x={width - m.r} y={hBz - pad.b - 3} textAnchor="end" className={LABEL_TEXT}>
                  Southward (−), drives storms
                </text>
              </>
            )}
            {panelLabel("Bz, GSM (nT)")}
            {hoverLine(hBz)}
            {playLine(hBz)}
            {showPlayhead && cur?.bz !== null && cur && <circle cx={x(mid(cur))} cy={yBz(cur.bz!)} r={4} fill="#c9d1e4" stroke="var(--surface)" strokeWidth={2} />}
          </svg>

          {/* Time axis */}
          <svg width={width} height={18} className="block" aria-hidden>
            {labelTicks.map((t) => {
              const tx = x(t);
              const anchor = tx < m.l + (compact ? 16 : 38) ? "start" : "middle";
              return (
                <text key={t} x={tx} y={12} textAnchor={anchor} className={AXIS_TEXT}>
                  {compact ? `${Math.round((t - d0) / HOUR)} h` : `${fmtDayMonth(t)} ${fmtTime(t)}`}
                </text>
              );
            })}
          </svg>
        </>
      )}
      {hv && hover !== null && (
        <Tooltip x={x(mid(hv))} y={24} width={width}>
          <div className="mb-1 text-ink-3">
            {fmtDayMonth(hv.t)} · {fmtTime(hv.t)}–{fmtTime(hv.t + STEP)} UTC
          </div>
          <TooltipRow label="Kp" value={`${fmtKp(hv.kp)} (${kpThirds(hv.kp)})`} keyColor={kpBand(hv.kp).color} keyShape="box" />
          <TooltipRow label="Wind speed" value={fmtNum(hv.wind, 0, "km/s")} keyColor="var(--wind)" />
          <TooltipRow label="Bz" value={fmtSigned(hv.bz, 1, "nT")} keyColor="#c9d1e4" />
          {!compact && <div className="mt-1 text-[10px] text-ink-3">Click to move the playhead here</div>}
        </Tooltip>
      )}
    </div>
  );
}
