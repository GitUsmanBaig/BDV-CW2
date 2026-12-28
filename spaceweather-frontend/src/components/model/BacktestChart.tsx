"use client";

import { useMemo, useState } from "react";
import { scaleLinear } from "d3-scale";
import { area, curveStep, line } from "d3-shape";
import { HOUR, STEP } from "@/lib/derive";
import { fmtDateTime, fmtDayMonth, fmtInt, fmtSigned, fmtTime } from "@/lib/format";
import { useElementSize } from "@/lib/hooks";
import { STORM_KP, fmtKp } from "@/lib/kp";
import type { BacktestRow } from "@/lib/types";
import { AXIS_TEXT, HALO, LABEL_TEXT } from "@/components/charts/common";
import { Button, DataTable, Segmented, TableToggle, Tooltip, TooltipRow, cx } from "@/components/ui";

export interface Point extends BacktestRow {
  t: number;
}

const DAY = 24 * HOUR;
const PER_DAY = 8;
type WindowId = "7" | "14" | "all";
const WINDOWS: { id: WindowId; label: string }[] = [
  { id: "7", label: "1 week" },
  { id: "14", label: "2 weeks" },
  { id: "all", label: "Whole period" },
];

const M = { t: 16, r: 10, b: 24, l: 30 };
const HEIGHT = 300;
const STRIP_H = 56;

const mid = (p: Point) => p.t + STEP / 2;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Actual, predicted and persistence Kp. The strip below shows the whole period and moves the window. */
export default function BacktestChart({ points, alertLevel }: { points: Point[]; alertLevel: number }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [win, setWin] = useState<WindowId>("14");
  const [showBaseline, setShowBaseline] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  // Opens on the strongest storm: the hardest part to predict.
  const [center, setCenter] = useState(() => points.reduce((best, p, i) => (p.actual > points[best].actual ? i : best), 0));

  const size = win === "all" ? points.length : Math.min(points.length, Number(win) * PER_DAY);
  const start = clamp(Math.round(center - size / 2), 0, points.length - size);
  const rows = useMemo(() => points.slice(start, start + size), [points, start, size]);

  const t0 = rows[0].t;
  const t1 = rows[rows.length - 1].t + STEP;
  const right = Math.max(M.l + 1, width - M.r);
  const x = scaleLinear().domain([t0, t1]).range([M.l, right]);
  const y = scaleLinear().domain([0, 9]).range([HEIGHT - M.b, M.t]);
  const xAll = scaleLinear().domain([points[0].t, points[points.length - 1].t + STEP]).range([M.l, right]);
  const yAll = scaleLinear().domain([0, 9]).range([STRIP_H - 2, 4]);

  const path = (get: (p: Point) => number) => line<Point>().x((p) => x(mid(p))).y((p) => y(get(p)));
  const actualLine = path((p) => p.actual).curve(curveStep)(rows) ?? "";
  const actualArea = area<Point>().x((p) => x(mid(p))).y0(y(0)).y1((p) => y(p.actual)).curve(curveStep)(rows) ?? "";
  const predictedLine = path((p) => p.predicted)(rows) ?? "";
  const baselineLine = path((p) => p.persistence)(rows) ?? "";
  const overview = useMemo(() => {
    const sx = scaleLinear().domain([points[0].t, points[points.length - 1].t + STEP]).range([M.l, Math.max(M.l + 1, width - M.r)]);
    const sy = scaleLinear().domain([0, 9]).range([STRIP_H - 2, 4]);
    return area<Point>().x((p) => sx(mid(p))).y0(sy(0)).y1((p) => sy(p.actual)).curve(curveStep)(points) ?? "";
  }, [points, width]);

  const ticks = useMemo(() => {
    const px = (right - M.l) / ((t1 - t0) / DAY);
    const every = [1, 2, 7, 14, 28].find((d) => d * px >= 58) ?? 56;
    const out: number[] = [];
    for (let t = Math.ceil(t0 / DAY) * DAY; t < t1; t += every * DAY) out.push(t);
    return out;
  }, [t0, t1, right]);

  const hv = hover !== null && hover < rows.length ? rows[hover] : null;
  const canMove = size < points.length;
  const move = (dir: 1 | -1) => setCenter(clamp(start + size / 2 + dir * size, size / 2, points.length - size / 2));

  function seek(e: React.PointerEvent<SVGSVGElement>) {
    const t = xAll.invert(e.clientX - e.currentTarget.getBoundingClientRect().left);
    setCenter(clamp(Math.round((t - points[0].t) / STEP), 0, points.length - 1));
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-ink-2" aria-label="Lines on this chart">
          <li className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-4 border-t-2" style={{ borderColor: "var(--actual)", background: "rgba(201,209,228,0.16)" }} aria-hidden />
            Actual Kp
          </li>
          <li className="inline-flex items-center gap-1.5">
            <span className="h-[2px] w-4 rounded" style={{ background: "var(--model)" }} aria-hidden />
            Predicted Kp
          </li>
          <li>
            <button
              type="button"
              aria-pressed={showBaseline}
              onClick={() => setShowBaseline((s) => !s)}
              title={showBaseline ? "Hide persistence" : "Show persistence"}
              className={cx("inline-flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-surface-2", !showBaseline && "text-ink-3 line-through")}
            >
              <span className="w-4 border-t-2 border-dashed" style={{ borderColor: "var(--baseline)" }} aria-hidden />
              Persistence (no change)
            </button>
          </li>
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented size="sm" label="Time window" options={WINDOWS} value={win} onChange={setWin} />
          <Button size="sm" onClick={() => move(-1)} disabled={!canMove || start === 0}>
            <span aria-hidden>←</span> Earlier
          </Button>
          <Button size="sm" onClick={() => move(1)} disabled={!canMove || start + size >= points.length}>
            Later <span aria-hidden>→</span>
          </Button>
        </div>
      </div>

      <div ref={ref}>
        <div
          className="relative"
          onPointerMove={(e) => {
            const t = x.invert(e.clientX - e.currentTarget.getBoundingClientRect().left);
            setHover(clamp(Math.floor((t - t0) / STEP), 0, rows.length - 1));
          }}
          onPointerLeave={() => setHover(null)}
        >
          {width > 0 && (
            <svg width={width} height={HEIGHT} role="img" aria-label={`Actual, predicted and persistence Kp from ${fmtDayMonth(t0)} to ${fmtDayMonth(t1 - 1)}`} className="block">
              {[0, 3, 6, 9].map((v) => (
                <g key={v}>
                  <line x1={M.l} x2={right} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} />
                  <text x={M.l - 6} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                    {v}
                  </text>
                </g>
              ))}
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={x(t)} x2={x(t)} y1={M.t} y2={y(0)} stroke="var(--grid)" />
                  {x(t) + 18 < width && (
                    <text x={x(t)} y={HEIGHT - 7} textAnchor={x(t) < M.l + 16 ? "start" : "middle"} className={AXIS_TEXT}>
                      {fmtDayMonth(t)}
                    </text>
                  )}
                </g>
              ))}
              <text x={M.l} y={9} className={LABEL_TEXT}>
                Kp
              </text>
              <path d={actualArea} fill="var(--actual)" fillOpacity={0.1} />
              {showBaseline && <path d={baselineLine} fill="none" stroke="var(--baseline)" strokeWidth={win === "all" ? 1 : 1.75} strokeDasharray="4 3" strokeLinejoin="round" />}
              <path d={actualLine} fill="none" stroke="var(--actual)" strokeWidth={win === "all" ? 1.25 : 2} strokeLinejoin="round" />
              <path d={predictedLine} fill="none" stroke="var(--model)" strokeWidth={win === "all" ? 1.5 : 2.25} strokeLinejoin="round" strokeLinecap="round" />
              <line x1={M.l} x2={right} y1={y(STORM_KP)} y2={y(STORM_KP)} stroke="var(--ink-2)" strokeWidth={1.5} strokeDasharray="6 4" />
              <text x={right} y={y(STORM_KP) - 6} textAnchor="end" className={LABEL_TEXT} style={HALO}>
                Storm level · actual Kp 5
              </text>
              <line x1={M.l} x2={right} y1={y(alertLevel)} y2={y(alertLevel)} stroke="var(--model)" strokeOpacity={0.75} strokeDasharray="2 4" strokeWidth={1.5} />
              <text x={right} y={y(alertLevel) + 13} textAnchor="end" className={LABEL_TEXT} style={HALO}>
                Storm alert · predicted Kp {alertLevel}
              </text>
              {hv && (
                <>
                  <line x1={x(mid(hv))} x2={x(mid(hv))} y1={M.t} y2={y(0)} stroke="var(--axis)" />
                  <circle cx={x(mid(hv))} cy={y(hv.actual)} r={4} fill="var(--actual)" stroke="var(--surface)" strokeWidth={2} />
                  <circle cx={x(mid(hv))} cy={y(hv.predicted)} r={4} fill="var(--model)" stroke="var(--surface)" strokeWidth={2} />
                </>
              )}
            </svg>
          )}
          {hv && (
            <Tooltip x={x(mid(hv))} y={24} width={width}>
              <div className="mb-1 text-ink-3">
                {fmtDayMonth(hv.t)} · {fmtTime(hv.t)}–{fmtTime(hv.t + STEP)} UTC
              </div>
              <TooltipRow label="Actual" value={fmtKp(hv.actual)} keyColor="var(--actual)" />
              <TooltipRow label="Predicted" value={fmtKp(hv.predicted)} keyColor="var(--model)" />
              <TooltipRow label="Persistence" value={fmtKp(hv.persistence)} keyColor="var(--baseline)" />
              <TooltipRow label="Prediction error" value={fmtSigned(hv.predicted - hv.actual, 2)} />
              {!hv.inputs_complete && <div className="mt-1 text-[11px] text-ink-3">Wind or Bz was missing for this prediction</div>}
            </Tooltip>
          )}
        </div>

        {width > 0 && canMove && (
          <div className="mt-2">
            <svg
              width={width}
              height={STRIP_H}
              role="img"
              aria-label="Actual Kp over the whole period; the outlined part is shown above"
              className="block cursor-pointer touch-none"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                seek(e);
              }}
              onPointerMove={(e) => {
                if (e.buttons & 1) seek(e);
              }}
            >
              <path d={overview} fill="var(--actual)" fillOpacity={0.35} />
              <line x1={M.l} x2={right} y1={yAll(0)} y2={yAll(0)} stroke="var(--axis)" />
              <rect x={xAll(t0)} y={1} width={xAll(t1) - xAll(t0)} height={STRIP_H - 2} rx={3} fill="var(--accent)" fillOpacity={0.12} stroke="var(--accent)" strokeWidth={1.25} />
            </svg>
            <p className="mt-1 text-[11.5px] text-ink-3" aria-live="polite">
              Showing {fmtDayMonth(t0)} to {fmtDayMonth(t1 - 1)}. Drag the outline to move through the whole period.
            </p>
          </div>
        )}
      </div>

      <TableToggle label={`the ${fmtInt(rows.length)} predictions shown above`}>
        <DataTable
          head={["Period start (UTC)", "Actual", "Predicted", "Persistence", "Error", "Wind and Bz"]}
          rows={rows.map((p) => [
            fmtDateTime(p.t),
            fmtKp(p.actual),
            fmtKp(p.predicted),
            fmtKp(p.persistence),
            fmtSigned(p.predicted - p.actual, 2),
            p.inputs_complete ? "complete" : "missing",
          ])}
        />
      </TableToggle>
    </div>
  );
}
