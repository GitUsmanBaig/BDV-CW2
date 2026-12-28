"use client";

import { useMemo, useState } from "react";
import { scaleLinear } from "d3-scale";
import { STEP } from "@/lib/derive";
import { fmtDateTime, fmtDayMonth, fmtInt, fmtSigned, fmtTime } from "@/lib/format";
import { useElementSize } from "@/lib/hooks";
import { STORM_KP, fmtKp } from "@/lib/kp";
import type { ModelMetrics, ModelScore, StormScores } from "@/lib/types";
import { AXIS_TEXT, HALO, LABEL_TEXT } from "@/components/charts/common";
import { DataTable, TableToggle, Tooltip, TooltipRow } from "@/components/ui";
import type { Point } from "./BacktestChart";

// ---------------------------------------------------------------- model comparison

/** How much each model lowers RMSE against persistence (the zero line), with its 95% range. */
export function ModelComparison({ metrics, scores }: { metrics: ModelMetrics; scores: Record<string, ModelScore> }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const rows = Object.entries(metrics.models).flatMap(([id, info]) => {
    const s = scores[id];
    const d = s?.rmse_vs_persistence;
    return d ? [{ id, ...info, mae: s.mae, rmse: s.rmse, gain: -d.difference, low: -d.high, high: -d.low, selected: id === metrics.selected_model }] : [];
  });
  const stacked = width < 600; // names above the marks on narrow screens
  const rowH = stacked ? 46 : 34;
  const m = { t: 6, r: 52, b: 40, l: stacked ? 8 : 282 };
  const height = m.t + rows.length * rowH + m.b;
  const right = Math.max(m.l + 1, width - m.r);
  const x = scaleLinear()
    .domain([Math.min(0, ...rows.map((r) => r.low)) - 0.005, Math.max(...rows.map((r) => r.high)) + 0.005])
    .range([m.l, right]);
  const bottom = height - m.b;
  const cy = (i: number) => m.t + i * rowH + (stacked ? 32 : rowH / 2);
  const hv = hover !== null ? rows[hover] : null;
  const base = scores.persistence;

  return (
    <div>
      <div ref={ref} className="relative" onPointerLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label="RMSE improvement over persistence for each model, with 95% ranges">
            {x.ticks(stacked ? 4 : 5).map((v) => (
              <g key={v}>
                <line x1={x(v)} x2={x(v)} y1={m.t} y2={bottom} stroke="var(--grid)" />
                <text x={x(v)} y={bottom + 14} textAnchor="middle" className={AXIS_TEXT}>
                  {v === 0 ? "0" : fmtSigned(v, 2)}
                </text>
              </g>
            ))}
            <line x1={x(0)} x2={x(0)} y1={m.t} y2={bottom} stroke="var(--ink-2)" strokeWidth={1.5} />
            <text x={x(0)} y={bottom + 30} textAnchor="start" className={LABEL_TEXT}>
              0 = persistence · further right = lower error
            </text>
            <text x={width - 2} y={bottom + 14} textAnchor="end" className={LABEL_TEXT}>
              RMSE
            </text>
            {rows.map((r, i) => {
              const color = r.selected ? "var(--model)" : "var(--ink-3)";
              return (
                <g key={r.id} onPointerEnter={() => setHover(i)}>
                  {stacked && <rect x={0} y={m.t + i * rowH} width={width} height={21} fill="var(--surface)" />}
                  <rect x={0} y={m.t + i * rowH} width={width} height={rowH} rx={4} fill={r.selected ? "var(--model)" : "#fff"} fillOpacity={r.selected ? 0.1 : hover === i ? 0.03 : 0} />
                  <text
                    x={8}
                    y={stacked ? m.t + i * rowH + 15 : cy(i)}
                    dy={stacked ? 0 : "0.32em"}
                    className={r.selected ? "fill-[var(--ink)] text-[11.5px] font-semibold" : "fill-[var(--ink-2)] text-[11.5px]"}
                  >
                    {r.label}
                  </text>
                  <line x1={x(r.low)} x2={x(r.high)} y1={cy(i)} y2={cy(i)} stroke={color} strokeWidth={2} strokeLinecap="round" />
                  <circle cx={x(r.gain)} cy={cy(i)} r={5} fill={color} stroke="var(--surface)" strokeWidth={2} />
                  <text x={width - 8} y={cy(i)} dy="0.32em" textAnchor="end" className="fill-[var(--ink)] text-[11.5px] font-medium tabular">
                    {r.rmse.toFixed(3)}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
        {hv && hover !== null && (
          <Tooltip x={x(hv.gain)} y={cy(hover) + 22} width={width}>
            <div className="mb-1 font-medium text-ink">{hv.label}</div>
            <TooltipRow label="RMSE" value={`${hv.rmse.toFixed(3)} (persistence ${base.rmse.toFixed(3)})`} />
            <TooltipRow label="MAE" value={`${hv.mae.toFixed(3)} (persistence ${base.mae.toFixed(3)})`} />
            <TooltipRow label="RMSE improvement" value={`${fmtSigned(hv.gain, 3)} (${fmtSigned(hv.low, 3)} to ${fmtSigned(hv.high, 3)})`} />
            <TooltipRow label="Trained on" value={hv.trained_on} />
          </Tooltip>
        )}
      </div>
      <TableToggle label="scores for every model">
        <DataTable
          head={["Model", "MAE", "RMSE", "RMSE improvement (95% range)", "Trained on"]}
          rows={[
            [metrics.models.persistence.label, base.mae.toFixed(3), base.rmse.toFixed(3), "baseline", "—"],
            ...rows.map((r) => [
              r.selected ? `${r.label} (selected)` : r.label,
              r.mae.toFixed(3),
              r.rmse.toFixed(3),
              `${fmtSigned(r.gain, 3)} (${fmtSigned(r.low, 3)} to ${fmtSigned(r.high, 3)})`,
              r.trained_on,
            ]),
          ]}
        />
      </TableToggle>
    </div>
  );
}

// ---------------------------------------------------------------- storm outcomes

/** Storm-level hits, storm starts and false alarms, as small multiples on their own scales. */
export function StormOutcomes({ model, baseline }: { model: ModelScore; baseline: ModelScore }) {
  const alert = model.storm_alert ?? model.storm_at_kp5;
  const rules: { name: string; s: StormScores; fill: string; outline?: boolean }[] = [
    { name: `Model, alert at predicted Kp ${alert.alert_level}+`, s: alert, fill: "var(--model)" },
    { name: "Model, alert at predicted Kp 5+", s: model.storm_at_kp5, fill: "var(--model)", outline: true },
    { name: "Persistence", s: baseline.storm_at_kp5, fill: "var(--baseline)" },
  ];
  const storms = alert.hits + alert.misses;
  const groups = [
    { title: "Storm-level periods caught", note: "higher is better", max: storms, get: (s: StormScores) => s.hits, text: (v: number) => `${v} of ${storms}` },
    { title: "Storm starts caught", note: "higher is better", max: alert.storm_starts, get: (s: StormScores) => s.storm_starts_caught, text: (v: number) => `${v} of ${alert.storm_starts}` },
    { title: "False alarms", note: "lower is better", max: Math.max(...rules.map((r) => r.s.false_alarms), 1), get: (s: StormScores) => s.false_alarms, text: (v: number) => `${v}` },
  ];
  return (
    <div>
      <div className="space-y-5">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="mb-1.5 text-[12.5px] font-medium text-ink">
              {g.title} <span className="font-normal text-ink-3">· {g.note}</span>
            </div>
            <ul className="space-y-1.5">
              {rules.map((r) => {
                const v = g.get(r.s);
                return (
                  <li key={r.name} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_52px] items-center gap-3 text-[12px]">
                    <span className="text-ink-2">{r.name}</span>
                    <span className="relative h-2.5 rounded-r-[4px] bg-white/[0.05]" aria-hidden>
                      <span
                        className="absolute inset-y-0 left-0 rounded-r-[4px]"
                        style={{ width: `${g.max ? (100 * v) / g.max : 0}%`, ...(r.outline ? { boxShadow: v ? `inset 0 0 0 1.5px ${r.fill}` : undefined } : { background: r.fill }) }}
                      />
                    </span>
                    <span className="text-right font-medium text-ink tabular">{g.text(v)}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <TableToggle label="storm-level hits, misses and false alarms">
        <DataTable
          head={["Rule", "Hits", "Misses", "False alarms", "Correctly quiet", "Storm starts caught"]}
          rows={rules.map((r) => [r.name, r.s.hits, r.s.misses, r.s.false_alarms, r.s.correct_quiet, `${r.s.storm_starts_caught} of ${r.s.storm_starts}`])}
        />
      </TableToggle>
    </div>
  );
}

// ---------------------------------------------------------------- predicted vs actual

type Outcome = "caught" | "missed" | "false" | "quiet";
const OUTCOME: Record<Outcome, string> = { caught: "Storm caught", missed: "Storm missed", false: "False alarm", quiet: "Correctly quiet" };

function Mark({ kind, cx, cy }: { kind: Outcome; cx: number; cy: number }) {
  if (kind === "quiet") return <circle cx={cx} cy={cy} r={3} fill="var(--ink-3)" fillOpacity={0.35} />;
  if (kind === "caught") return <circle cx={cx} cy={cy} r={4.5} fill="var(--model)" stroke="var(--surface)" strokeWidth={1.5} />;
  if (kind === "missed") return <circle cx={cx} cy={cy} r={4} fill="var(--surface)" stroke="var(--model)" strokeWidth={2} />;
  return <path d={`M${cx - 3.5},${cy - 3.5}l7,7m0,-7l-7,7`} stroke="var(--actual)" strokeWidth={2} strokeLinecap="round" />;
}

/** One mark per prediction. Marks below the diagonal were predicted too high, above it too low. */
export function PredictedVsActual({ points, alertLevel }: { points: Point[]; alertLevel: number }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 340;
  const m = { t: 10, r: 10, b: 38, l: 34 };
  const right = Math.max(m.l + 1, width - m.r);
  const x = scaleLinear().domain([0, 9]).range([m.l, right]);
  const y = scaleLinear().domain([0, 9]).range([height - m.b, m.t]);

  const marks = useMemo(() => {
    const kind = (p: Point): Outcome => {
      const storm = p.actual >= STORM_KP;
      const alert = p.predicted >= alertLevel;
      return storm ? (alert ? "caught" : "missed") : alert ? "false" : "quiet";
    };
    // Quiet marks first, so storms are drawn on top.
    return points.map((p) => ({ p, kind: kind(p) })).sort((a, b) => Number(a.kind !== "quiet") - Number(b.kind !== "quiet"));
  }, [points, alertLevel]);
  const count = (k: Outcome) => marks.filter((d) => d.kind === k).length;
  const hv = hover !== null ? marks[hover] : null;

  function nearest(e: React.PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const [px, py] = [e.clientX - r.left, e.clientY - r.top];
    let best = -1;
    let dist = 24 ** 2;
    marks.forEach(({ p }, i) => {
      const d = (x(p.predicted) - px) ** 2 + (y(p.actual) - py) ** 2;
      if (d <= dist) [best, dist] = [i, d];
    });
    setHover(best < 0 ? null : best);
  }

  return (
    <div>
      <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-ink-2" aria-label="Outcome of each prediction">
        {(Object.keys(OUTCOME) as Outcome[]).map((k) => (
          <li key={k} className="inline-flex items-center gap-1.5">
            <svg width="12" height="12" aria-hidden>
              <Mark kind={k} cx={6} cy={6} />
            </svg>
            {OUTCOME[k]} <span className="text-ink-3 tabular">{fmtInt(count(k))}</span>
          </li>
        ))}
      </ul>
      <div ref={ref} className="relative" onPointerMove={nearest} onPointerLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label="Actual Kp against predicted Kp for every prediction" className="block">
            {[0, 3, 6, 9].map((v) => (
              <g key={v}>
                <line x1={m.l} x2={right} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} />
                <line x1={x(v)} x2={x(v)} y1={m.t} y2={y(0)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} />
                <text x={m.l - 6} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
                  {v}
                </text>
                <text x={x(v)} y={y(0) + 14} textAnchor="middle" className={AXIS_TEXT}>
                  {v}
                </text>
              </g>
            ))}
            <line x1={x(0)} y1={y(0)} x2={x(9)} y2={y(9)} stroke="var(--ink-3)" strokeOpacity={0.7} />
            <line x1={m.l} x2={right} y1={y(STORM_KP)} y2={y(STORM_KP)} stroke="var(--ink-2)" strokeWidth={1.25} strokeDasharray="6 4" />
            <line x1={x(alertLevel)} x2={x(alertLevel)} y1={m.t} y2={y(0)} stroke="var(--model)" strokeOpacity={0.75} strokeWidth={1.5} strokeDasharray="2 4" />
            {marks.map(({ p, kind }) => (
              <Mark key={p.t} kind={kind} cx={x(p.predicted)} cy={y(p.actual)} />
            ))}
            <text x={m.l + 6} y={y(STORM_KP) - 6} className={LABEL_TEXT} style={HALO}>
              Storm level · Kp 5
            </text>
            <text x={x(alertLevel) + 6} y={y(0) - 7} className={LABEL_TEXT} style={HALO}>
              Alert · {alertLevel}+
            </text>
            <text x={x(8.1)} y={y(8.1) - 8} textAnchor="end" className={LABEL_TEXT}>
              Perfect prediction
            </text>
            {hv && <circle cx={x(hv.p.predicted)} cy={y(hv.p.actual)} r={8} fill="none" stroke="var(--ink)" strokeWidth={1.5} />}
            <text x={(m.l + right) / 2} y={height - 6} textAnchor="middle" className={LABEL_TEXT}>
              Predicted Kp
            </text>
            <text transform={`translate(10 ${(m.t + y(0)) / 2}) rotate(-90)`} textAnchor="middle" className={LABEL_TEXT}>
              Actual Kp
            </text>
          </svg>
        )}
        {hv && (
          <Tooltip x={x(hv.p.predicted)} y={Math.min(y(hv.p.actual), height - 110)} width={width}>
            <div className="mb-1 text-ink-3">
              {fmtDayMonth(hv.p.t)} · {fmtTime(hv.p.t)}–{fmtTime(hv.p.t + STEP)} UTC
            </div>
            <TooltipRow label="Actual" value={fmtKp(hv.p.actual)} />
            <TooltipRow label="Predicted" value={fmtKp(hv.p.predicted)} />
            <TooltipRow label="Outcome" value={OUTCOME[hv.kind]} />
          </Tooltip>
        )}
      </div>
      <TableToggle label="storm-level periods and false alarms">
        <DataTable
          head={["Period start (UTC)", "Actual", "Predicted", "Outcome"]}
          rows={marks
            .filter((d) => d.kind !== "quiet")
            .sort((a, b) => a.p.t - b.p.t)
            .map(({ p, kind }) => [fmtDateTime(p.t), fmtKp(p.actual), fmtKp(p.predicted), OUTCOME[kind]])}
        />
      </TableToggle>
    </div>
  );
}
