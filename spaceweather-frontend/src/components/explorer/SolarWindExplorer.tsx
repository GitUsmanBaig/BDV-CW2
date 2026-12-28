"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { scaleLinear } from "d3-scale";
import { median } from "@/lib/derive";
import { fmtDateTime, fmtInt, fmtNum, fmtPct, fmtSigned } from "@/lib/format";
import { KP_BANDS, fmtKp, kpBand, kpThirds } from "@/lib/kp";
import { useElementSize } from "@/lib/hooks";
import type { ContextGroup, Interval } from "@/lib/types";
import { AXIS_TEXT, LABEL_TEXT, barPathUp } from "@/components/charts/common";
import { useDashboard } from "@/components/state";
import { Button, DataTable, DataTag, KpLegend, LoadingBlock, Panel, TableToggle, Tooltip, TooltipRow, cx } from "@/components/ui";

interface Region {
  w0: number;
  w1: number;
  b0: number;
  b1: number;
}

const inRegion = (p: Interval, r: Region) => p.wind! >= r.w0 && p.wind! <= r.w1 && p.bz! >= r.b0 && p.bz! <= r.b1;

export default function SolarWindExplorer() {
  const { filtered, filteredIntervals, fullIntervals, brushed, setBrushed } = useDashboard();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [showIqr, setShowIqr] = useState(false);
  const [region, setRegion] = useState<Region | null>(null);

  const points = useMemo(() => filteredIntervals.filter((iv) => iv.wind !== null && iv.bz !== null), [filteredIntervals]);
  const visiblePoints = useMemo(() => points.filter((p) => !hidden.has(kpBand(p.kp).id)), [points, hidden]);

  // Axes are fixed from the full year so they don't jump when the window changes.
  const domains = useMemo(() => {
    const all = fullIntervals.filter((iv) => iv.wind !== null && iv.bz !== null);
    const ws = all.map((p) => p.wind!);
    const bs = all.map((p) => Math.abs(p.bz!));
    return {
      w: [Math.floor((Math.min(...ws, 300) - 10) / 50) * 50, Math.ceil((Math.max(...ws, 800) + 10) / 50) * 50] as [number, number],
      b: Math.ceil((Math.max(...bs, 10) + 0.5) / 5) * 5,
    };
  }, [fullIntervals]);

  function commit(r: Region | null) {
    setRegion(r);
    if (!r) return setBrushed(null);
    const sel = visiblePoints.filter((p) => inRegion(p, r)).map((p) => p.t);
    setBrushed(new Set(sel));
  }

  const selected = useMemo(() => (brushed ? points.filter((p) => brushed.has(p.t)) : null), [brushed, points]);
  // If the global selection was cleared elsewhere, forget the drawn region too.
  const shownRegion = brushed ? region : null;

  const toggleBand = (id: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  if (!filtered) return <LoadingBlock height={480} />;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
      <Panel
        className="xl:col-span-8"
        title="Storms come with fast solar wind and a south-pointing magnetic field"
        subtitle="Each dot is one three-hour period: faster solar wind to the right, magnetic field (Bz) pointing south lower down. Storm dots (orange to purple) tend to sit lower and further right. Drag a box to select dots."
        actions={
          <>
            <Button size="sm" onClick={() => commit({ w0: 600, w1: domains.w[1], b0: -domains.b, b1: domains.b })}>
              Fast wind (600+ km/s)
            </Button>
            <Button size="sm" onClick={() => commit({ w0: domains.w[0], w1: domains.w[1], b0: -domains.b, b1: -5 })}>
              South field (Bz below −5)
            </Button>
            <Button size="sm" onClick={() => commit({ w0: 600, w1: domains.w[1], b0: -domains.b, b1: -5 })}>
              Both
            </Button>
            {brushed && (
              <Button variant="ghost" size="sm" onClick={() => commit(null)}>
                Clear selection
              </Button>
            )}
          </>
        }
        footer={
          <>
            <DataTag kind="observed" /> · {fmtInt(points.length)} of {fmtInt(filteredIntervals.length)} periods have both measurements; the rest are gaps, left out
            rather than filled in. This shows an association, not cause and effect or a forecast.
          </>
        }
      >
        <Scatter points={visiblePoints} domains={domains} selected={brushed} region={shownRegion} onCommit={commit} context={showIqr ? filtered.context : []} />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
            Show levels:
            <KpLegend hidden={hidden} onToggle={toggleBand} />
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-ink-2">
            <input type="checkbox" checked={showIqr} onChange={(e) => setShowIqr(e.target.checked)} className="accent-[var(--accent)]" />
            Show typical ranges (middle 50%)
          </label>
        </div>
      </Panel>

      <LinkedPanel className="xl:col-span-4" points={points} selected={selected} context={filtered.context} />
    </div>
  );
}

// ---------------------------------------------------------------- scatter
function Scatter({
  points,
  domains,
  selected,
  region,
  onCommit,
  context,
}: {
  points: Interval[];
  domains: { w: [number, number]; b: number };
  selected: Set<number> | null;
  region: Region | null;
  onCommit: (r: Region | null) => void;
  context: ContextGroup[];
}) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [hover, setHover] = useState<Interval | null>(null);
  const height = Math.round(Math.min(520, Math.max(320, width * 0.6)));
  const m = { t: 14, r: 14, b: 40, l: 50 };

  const x = useMemo(() => scaleLinear().domain(domains.w).range([m.l, Math.max(m.l + 1, width - m.r)]), [domains.w, width, m.l, m.r]);
  const y = useMemo(() => scaleLinear().domain([-domains.b, domains.b]).range([height - m.b, m.t]), [domains.b, height, m.b, m.t]);

  // Points drawn lowest Kp first so storm intervals sit on top.
  const ordered = useMemo(() => [...points].sort((a, b) => a.kp - b.kp), [points]);

  const dragRegion = useMemo<Region | null>(
    () =>
      drag
        ? {
            w0: x.invert(Math.min(drag.x0, drag.x1)),
            w1: x.invert(Math.max(drag.x0, drag.x1)),
            b0: y.invert(Math.max(drag.y0, drag.y1)),
            b1: y.invert(Math.min(drag.y0, drag.y1)),
          }
        : null,
    [drag, x, y],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const live = dragRegion;
    for (const p of ordered) {
      const isSel = live ? inRegion(p, live) : selected ? selected.has(p.t) : true;
      const r = p.kp >= 5 ? 5 : 4;
      ctx.globalAlpha = isSel ? 0.92 : 0.12;
      ctx.beginPath();
      ctx.arc(x(p.wind!), y(p.bz!), r, 0, Math.PI * 2);
      ctx.fillStyle = kpBand(p.kp).color;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#0b1122"; // surface ring keeps overlapping dots legible
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }, [ordered, width, height, x, y, selected, dragRegion]);

  function local(e: React.PointerEvent) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { px: Math.max(m.l, Math.min(width - m.r, e.clientX - rect.left)), py: Math.max(m.t, Math.min(height - m.b, e.clientY - rect.top)) };
  }

  function nearest(px: number, py: number): Interval | null {
    let best: Interval | null = null;
    let bd = 24 * 24; // 24px hit radius
    for (const p of points) {
      const dx = x(p.wind!) - px;
      const dy = y(p.bz!) - py;
      const d = dx * dx + dy * dy;
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  const shown = dragRegion ?? region;
  // Labels: the quiet group's sits above its box, the storm group's below-right of its box,
  // so the two never collide. A surface-coloured halo keeps them legible over the dots.
  const groupBox = (g: ContextGroup, label: string, dashed: boolean, place: "above" | "below") => {
    if (g.wind.q1 === null || g.wind.q3 === null || g.bz.q1 === null || g.bz.q3 === null || g.wind.median === null || g.bz.median === null) return null;
    const x0 = x(g.wind.q1);
    const x1 = x(g.wind.q3);
    const y0 = y(g.bz.q3);
    const y1 = y(g.bz.q1);
    const lx = place === "above" ? x0 : x1 + 6;
    const ly = place === "above" ? y0 - 20 : y1 + 2;
    const halo = { paintOrder: "stroke" as const, stroke: "#0b1122", strokeWidth: 3, strokeLinejoin: "round" as const };
    return (
      <g pointerEvents="none">
        <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill="none" stroke="#e8ecf6" strokeOpacity={0.8} strokeWidth={1.5} strokeDasharray={dashed ? "6 4" : undefined} rx={3} />
        <line x1={x(g.wind.median) - 6} x2={x(g.wind.median) + 6} y1={y(g.bz.median)} y2={y(g.bz.median)} stroke="#e8ecf6" strokeWidth={1.5} />
        <line x1={x(g.wind.median)} x2={x(g.wind.median)} y1={y(g.bz.median) - 6} y2={y(g.bz.median) + 6} stroke="#e8ecf6" strokeWidth={1.5} />
        <text x={lx} y={ly + 8} className="fill-[var(--ink)] text-[10px] font-medium" style={halo}>
          {label}
        </text>
        <text x={lx} y={ly + 20} className={LABEL_TEXT} style={halo}>
          median {fmtNum(g.wind.median, 0)} km/s, {fmtSigned(g.bz.median, 1)} nT
        </text>
      </g>
    );
  };

  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <>
          <canvas ref={canvasRef} style={{ width, height }} className="absolute left-0 top-0" aria-hidden />
          <svg
            width={width}
            height={height}
            className="relative cursor-crosshair touch-none select-none"
            role="img"
            aria-label={`Scatter plot of ${points.length} intervals: solar-wind speed against Bz, coloured by Kp. Drag to select.`}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              const { px, py } = local(e);
              setDrag({ x0: px, y0: py, x1: px, y1: py });
              setHover(null);
            }}
            onPointerMove={(e) => {
              const { px, py } = local(e);
              if (drag) setDrag({ ...drag, x1: px, y1: py });
              else setHover(nearest(px, py));
            }}
            onPointerUp={() => {
              if (!drag) return;
              const moved = Math.abs(drag.x1 - drag.x0) + Math.abs(drag.y1 - drag.y0);
              onCommit(moved < 6 ? null : dragRegion);
              setDrag(null);
            }}
            onPointerLeave={() => setHover(null)}
          >
            {x.ticks(6).map((v) => (
              <g key={`x${v}`}>
                <line x1={x(v)} x2={x(v)} y1={m.t} y2={height - m.b} stroke="var(--grid)" />
                <text x={x(v)} y={height - m.b + 16} textAnchor="middle" className={AXIS_TEXT}>
                  {v}
                </text>
              </g>
            ))}
            {y.ticks(6).map((v) => (
              <g key={`y${v}`}>
                <line x1={m.l} x2={width - m.r} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} />
                <text x={m.l - 8} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                  {v > 0 ? `+${v}` : v < 0 ? `−${-v}` : 0}
                </text>
              </g>
            ))}
            <text x={(m.l + width - m.r) / 2} y={height - 6} textAnchor="middle" className={LABEL_TEXT}>
              Solar-wind speed (km/s), three-hour mean
            </text>
            <text transform={`translate(12 ${(m.t + height - m.b) / 2}) rotate(-90)`} textAnchor="middle" className={LABEL_TEXT}>
              Bz GSM (nT) · southward below 0
            </text>
            {context.length === 2 && (
              <>
                {groupBox(context[0], "Kp < 5: middle 50%", true, "above")}
                {groupBox(context[1], "Kp ≥ 5: middle 50%", false, "below")}
              </>
            )}
            {shown && (
              <rect
                x={x(shown.w0)}
                y={y(shown.b1)}
                width={Math.max(0, x(shown.w1) - x(shown.w0))}
                height={Math.max(0, y(shown.b0) - y(shown.b1))}
                fill="rgba(138,180,255,0.08)"
                stroke="var(--accent)"
                strokeWidth={1.5}
                pointerEvents="none"
              />
            )}
            {hover && (
              <circle cx={x(hover.wind!)} cy={y(hover.bz!)} r={8} fill="none" stroke="#ffffff" strokeWidth={2} pointerEvents="none" />
            )}
          </svg>
        </>
      )}
      {hover && (
        <Tooltip x={x(hover.wind!)} y={y(hover.bz!) + 10} width={width}>
          <div className="mb-1 text-ink-3">{fmtDateTime(hover.t)}</div>
          <TooltipRow label="Kp" value={`${fmtKp(hover.kp)} (${kpThirds(hover.kp)})`} keyColor={kpBand(hover.kp).color} keyShape="box" />
          <TooltipRow label="Wind speed" value={fmtNum(hover.wind, 0, "km/s")} />
          <TooltipRow label="Bz" value={fmtSigned(hover.bz, 1, "nT")} />
        </Tooltip>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- linked views
function LinkedPanel({ points, selected, context, className }: { points: Interval[]; selected: Interval[] | null; context: ContextGroup[]; className?: string }) {
  const base = points;
  const sel = selected;
  const share = (arr: Interval[]) => (arr.length ? (100 * arr.filter((p) => p.kp >= 5).length) / arr.length : 0);
  const med = (arr: Interval[], f: (p: Interval) => number) => median(arr.map(f));
  const [calm, storm] = context;

  return (
    <div className={cx("flex min-w-0 flex-col gap-4", className)}>
      {calm && storm && (
        <Panel title="Typical values: storm vs no storm" subtitle="Medians for the chosen period">
          <table className="w-full text-[12.5px] tabular">
            <thead>
              <tr className="text-left text-ink-3">
                <th scope="col" className="pb-1.5 font-normal" />
                <th scope="col" className="pb-1.5 text-right font-normal">
                  No storm (Kp &lt; 5)
                </th>
                <th scope="col" className="pb-1.5 text-right font-normal">
                  Storm (Kp 5+)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              <tr>
                <th scope="row" className="py-1.5 text-left font-normal text-ink-2">
                  Solar-wind speed
                </th>
                <td className="py-1.5 text-right text-ink">{fmtNum(calm.wind.median, 0, "km/s")}</td>
                <td className="py-1.5 text-right font-semibold text-ink">{fmtNum(storm.wind.median, 0, "km/s")}</td>
              </tr>
              <tr>
                <th scope="row" className="py-1.5 text-left font-normal text-ink-2">
                  Bz (south is negative)
                </th>
                <td className="py-1.5 text-right text-ink">{fmtSigned(calm.bz.median, 1, "nT")}</td>
                <td className="py-1.5 text-right font-semibold text-ink">{fmtSigned(storm.bz.median, 1, "nT")}</td>
              </tr>
              <tr>
                <th scope="row" className="py-1.5 text-left font-normal text-ink-2">
                  Periods with both values
                </th>
                <td className="py-1.5 text-right text-ink">{fmtInt(calm.wind.n)}</td>
                <td className="py-1.5 text-right text-ink">{fmtInt(storm.wind.n)}</td>
              </tr>
            </tbody>
          </table>
        </Panel>
      )}

      <Panel title={sel ? "Your selection" : "All plotted periods"} subtitle={sel ? undefined : "Drag a box on the chart, or use a quick select, to compare a group."}>
        {sel && sel.length === 0 ? (
          <p className="text-[13px] text-ink-2">No periods in that area. Drag a larger box or use a quick select.</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
              <div>
                <dt className="text-[12px] text-ink-3">Periods</dt>
                <dd className="text-[22px] font-semibold text-ink tabular">{fmtInt((sel ?? base).length)}</dd>
                {sel && <dd className="text-[12px] text-ink-3">of {fmtInt(base.length)} plotted</dd>}
              </div>
              <div>
                <dt className="text-[12px] text-ink-3">At storm level</dt>
                <dd className="text-[22px] font-semibold text-ink tabular">{fmtPct(share(sel ?? base))}</dd>
                {sel && <dd className="text-[12px] text-ink-3">vs {fmtPct(share(base))} overall</dd>}
              </div>
              <div className="col-span-2">
                <dt className="text-[12px] text-ink-3">Median Kp · wind · Bz</dt>
                <dd className="text-[13px] font-medium text-ink tabular">
                  {fmtKp(med(sel ?? base, (p) => p.kp))} · {fmtNum(med(sel ?? base, (p) => p.wind!), 0)} km/s · {fmtSigned(med(sel ?? base, (p) => p.bz!), 1)} nT
                </dd>
              </div>
            </dl>
            <div className="mt-4 text-[12px] text-ink-3">Share of periods at each Kp level</div>
            <CompareHistogram base={base} sel={sel} />
          </>
        )}
        <TableToggle label={sel ? "selected periods" : "plotted periods"}>
          <DataTable
            head={["Period start (UTC)", "Kp", "Wind km/s", "Bz nT"]}
            rows={(sel ?? base).slice(0, 1000).map((p) => [fmtDateTime(p.t), `${fmtKp(p.kp)} · ${kpBand(p.kp).short}`, fmtNum(p.wind, 0), fmtSigned(p.bz, 1)])}
          />
          {(sel ?? base).length > 1000 && <p className="p-3 text-[12px] text-ink-3">First 1,000 rows shown. Use Download CSV above for every row.</p>}
        </TableToggle>
      </Panel>
    </div>
  );
}

function CompareHistogram({ base, sel }: { base: Interval[]; sel: Interval[] | null }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const height = 150;
  const m = { t: 12, r: 4, b: 20, l: 34 };
  const bins = (arr: Interval[]) => {
    const c = Array(10).fill(0) as number[];
    for (const p of arr) c[Math.min(9, Math.floor(p.kp))]++;
    return c.map((v) => (arr.length ? (100 * v) / arr.length : 0));
  };
  const b0 = bins(base);
  const b1 = sel && sel.length ? bins(sel) : null;
  const yMax = Math.max(10, Math.ceil(Math.max(...b0, ...(b1 ?? [0])) / 10) * 10);
  const band = (width - m.l - m.r) / 10;
  const y = scaleLinear().domain([0, yMax]).range([height - m.b, m.t]);
  const bw = Math.min(24, band * 0.7);

  return (
    <div ref={ref} className="mt-2">
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Kp distribution of the selection compared with all plotted intervals">
          {y.ticks(3).map((v) => (
            <g key={v}>
              <line x1={m.l} x2={width - m.r} y1={y(v)} y2={y(v)} stroke="var(--grid)" />
              <text x={m.l - 6} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                {v}%
              </text>
            </g>
          ))}
          {b0.map((v, i) => {
            const cx0 = m.l + band * i + band / 2;
            return (
              <g key={i}>
                <path d={barPathUp(cx0 - bw / 2, y(v), bw, y(0) - y(v))} fill="#a3aec7" opacity={b1 ? 0.22 : 0.55} />
                {b1 && <path d={barPathUp(cx0 - bw / 4, y(b1[i]), bw / 2, y(0) - y(b1[i]), 3)} fill={kpBand(i).color} />}
                <text x={cx0} y={height - 5} textAnchor="middle" className={AXIS_TEXT}>
                  {i}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      <div className="mt-1 flex flex-wrap gap-4 text-xs text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[2px] bg-[#a3aec7]/50" aria-hidden /> All plotted
        </span>
        {b1 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="flex gap-px" aria-hidden>
              {KP_BANDS.slice(0, 4).map((b) => (
                <span key={b.id} className="h-2.5 w-1 rounded-[1px]" style={{ background: b.color }} />
              ))}
            </span>
            Selection (Kp colour)
          </span>
        )}
      </div>
    </div>
  );
}
