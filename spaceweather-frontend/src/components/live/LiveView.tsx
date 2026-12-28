"use client";

import { useMemo, useState } from "react";
import { scaleLinear } from "d3-scale";
import { line } from "d3-shape";
import { AURORA_FLOOR, AURORA_FULL, auroraBrightness } from "@/lib/aurora";
import { IMPACT_TOPICS, NOAA_SCALES_URL, fmtKp, gLevel, impactFor, kpBand, kpGradientStops, kpRgbSmooth, kpThirds, STORM_KP, type ImpactTopic } from "@/lib/kp";
import { fmtAge, fmtDateTime, fmtInt, fmtTime, fmtTimeSec } from "@/lib/format";
import { useElementSize } from "@/lib/hooks";
import type { LiveRow } from "@/lib/types";
import GlobeView from "@/components/globe/GlobeView";
import { useDashboard } from "@/components/state";
import { DataTable, DataTag, Kpi, KpLegend, KpScaleBar, PageIntro, Panel, Segmented, TableToggle, Tooltip, TooltipRow } from "@/components/ui";
import { useAuroraMap, useLiveStatus } from "./useLiveData";

// ---------------------------------------------------------------- recent Kp line
function LiveSparkline({ rows }: { rows: LiveRow[] }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 150;
  const m = { t: 10, r: 8, b: 20, l: 22 };
  const pts = useMemo(() => rows.map((r) => ({ t: Date.parse(r.time_utc), kp: r.kp_estimate })), [rows]);
  const x = useMemo(() => {
    const t0 = pts[0]?.t ?? 0;
    const t1 = pts[pts.length - 1]?.t ?? 1;
    return scaleLinear().domain([t0, t1]).range([m.l, Math.max(m.l + 1, width - m.r)]);
  }, [pts, width, m.l, m.r]);
  const y = useMemo(() => scaleLinear().domain([0, 9]).range([height - m.b, m.t]), [m.b, m.t]);
  const path = useMemo(
    () =>
      line<{ t: number; kp: number | null }>()
        .defined((d) => d.kp !== null)
        .x((d) => x(d.t))
        .y((d) => y(d.kp ?? 0))(pts) ?? "",
    [pts, x, y],
  );
  const ticks = useMemo(() => {
    if (!pts.length) return [];
    const out: number[] = [];
    const step = 2 * 3_600_000;
    for (let t = Math.ceil(pts[0].t / step) * step; t <= pts[pts.length - 1].t; t += step) out.push(t);
    return out;
  }, [pts]);
  const stops = kpGradientStops();
  const hv = hover !== null ? pts[hover] : null;

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!pts.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const t = x.invert(e.clientX - rect.left);
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.abs(pts[i].t - t);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    setHover(best);
  }

  return (
    <div ref={ref} className="relative">
      {width > 0 && pts.length > 1 && (
        <svg
          width={width}
          height={height}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={`NOAA estimated Kp over the last ${Math.round((pts[pts.length - 1].t - pts[0].t) / 3_600_000)} hours`}
          className="touch-none"
        >
          <defs>
            <linearGradient id="kp-stroke" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={y(0)} y2={y(9)}>
              {stops.map((s, i) => (
                <stop key={i} offset={s.offset} stopColor={s.color} />
              ))}
            </linearGradient>
          </defs>
          {[0, 3, 6, 9].map((v) => (
            <g key={v}>
              <line x1={m.l} x2={width - m.r} y1={y(v)} y2={y(v)} stroke="var(--grid)" />
              <text x={m.l - 6} y={y(v)} dy="0.32em" textAnchor="end" className="fill-[var(--ink-3)] text-[10px] tabular">
                {v}
              </text>
            </g>
          ))}
          <line x1={m.l} x2={width - m.r} y1={y(STORM_KP)} y2={y(STORM_KP)} stroke="var(--ink-2)" strokeWidth={1.25} strokeDasharray="5 4" />
          <text x={m.l + 4} y={y(STORM_KP) - 5} className="fill-[var(--ink-2)] text-[10px]">
            Storm level (Kp 5)
          </text>
          <path d={path} fill="none" stroke="url(#kp-stroke)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {ticks.map((t) => (
            <text key={t} x={x(t)} y={height - 4} textAnchor="middle" className="fill-[var(--ink-3)] text-[10px] tabular">
              {fmtTime(t)}
            </text>
          ))}
          {hv && (
            <g>
              <line x1={x(hv.t)} x2={x(hv.t)} y1={m.t} y2={height - m.b} stroke="var(--axis)" />
              {hv.kp !== null && <circle cx={x(hv.t)} cy={y(hv.kp)} r={4} fill={kpBand(hv.kp).color} stroke="var(--surface)" strokeWidth={2} />}
            </g>
          )}
        </svg>
      )}
      {hv && (
        <Tooltip x={x(hv.t)} y={8} width={width}>
          <TooltipRow label="Estimated Kp" value={hv.kp === null ? "no estimate" : `${fmtKp(hv.kp)} (${kpThirds(hv.kp)})`} keyColor={hv.kp === null ? undefined : kpBand(hv.kp).color} />
          <div className="mt-0.5 text-ink-3">{fmtTime(hv.t)} UTC</div>
        </Tooltip>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- aurora legend
function auroraCss(kp: number | null): string {
  if (kp === null) return "#a3aec7";
  const [r, g, b] = kpRgbSmooth(kp);
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
}

/** Brightness ramp drawn with the same rule as the globe shader. */
function AuroraLegend({ kp }: { kp: number | null }) {
  const w = 150;
  const max = 80;
  const x = (p: number) => (Math.min(p, max) / max) * w;
  const color = auroraCss(kp);
  const stops = Array.from({ length: 17 }, (_, i) => (i / 16) * max);
  return (
    <div className="flex items-center gap-3 text-[12px] text-ink-2">
      <span>Chance of aurora</span>
      <svg width={w + 16} height={24} role="img" aria-label={`Brighter means a higher chance; below ${AURORA_FLOOR}% is not drawn, ${AURORA_FULL}% and above is fully bright`}>
        <defs>
          <linearGradient id="aurora-ramp" x1="0" x2="1">
            {stops.map((p) => (
              <stop key={p} offset={p / max} stopColor={color} stopOpacity={auroraBrightness(p)} />
            ))}
          </linearGradient>
        </defs>
        <rect x={0.5} y={2} width={w} height={8} rx={2} fill="#070a14" stroke="var(--line-strong)" />
        <rect x={0.5} y={2} width={w} height={8} rx={2} fill="url(#aurora-ramp)" />
        {[10, 30, 50, AURORA_FULL].map((p) => (
          <text key={p} x={x(p)} y={21} textAnchor="middle" className="fill-[var(--ink-3)] text-[9.5px] tabular">
            {p === AURORA_FULL ? `${p}%+` : `${p}%`}
          </text>
        ))}
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------- the tab
export default function LiveView() {
  const { status, data } = useLiveStatus();
  const aurora = useAuroraMap();
  const { fullIntervals, setTab } = useDashboard();
  const [topic, setTopic] = useState<ImpactTopic>("satellites");
  const kp = status.kp;
  const band = kp !== null ? kpBand(kp) : null;
  const g = kp !== null ? gLevel(kp) : null;
  const rows = data?.rows ?? [];
  const s = aurora.data?.summary;
  const impact = kp === null ? null : impactFor(kp, topic);

  // Where today's reading sits among the past year's three-hour values.
  const comparison = useMemo(() => {
    if (kp === null || !fullIntervals.length) return null;
    const n = fullIntervals.length;
    const higher = fullIntervals.filter((iv) => iv.kp > kp + 1e-6).length;
    const lower = fullIntervals.filter((iv) => iv.kp < kp - 1e-6).length;
    return higher >= lower
      ? { value: `Calmer than ${Math.round((100 * higher) / n)}%`, n }
      : { value: `More active than ${Math.round((100 * lower) / n)}%`, n };
  }, [kp, fullIntervals]);

  const notices = [status.reason, aurora.status.reason].filter((r): r is string => !!r);

  return (
    <div className="space-y-4">
      <PageIntro badge="Now" context="NOAA estimate, refreshed every minute" title="How disturbed is Earth’s magnetic field" highlight="right now?">
        The <span className="font-medium text-ink">Kp index</span> measures how disturbed Earth&apos;s magnetic field is, from 0 (calm) to 9 (extreme). From Kp 5 it
        counts as a geomagnetic storm: aurora can be seen further from the poles, and satellites and power grids can be affected.{" "}
        <button type="button" onClick={() => setTab("history")} className="text-accent underline-offset-2 hover:underline">
          See how often that happened in the past 12 months
        </button>
        .
      </PageIntro>

      {notices.length > 0 && (
        <div className="rounded-md border border-line border-l-[3px] border-l-warn bg-surface px-3 py-2 text-[12.5px] text-ink" role="status">
          {notices.join(" ")}
        </div>
      )}

      {/* Headline numbers */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Kp index now"
          value={fmtKp(kp)}
          swatch={band?.color}
          sub={band ? `${band.label} · ${kpThirds(kp!)} on the 0–9 scale` : status.kind === "loading" ? "Contacting NOAA…" : "No live estimate available"}
        />
        <Kpi
          label="Storm level"
          value={g === null ? "—" : g === 0 ? "No storm" : `G${g} storm`}
          sub={g === null ? "Needs a live Kp estimate" : g === 0 ? `Storms start at Kp ${STORM_KP}` : band?.label}
        />
        <Kpi
          label="Highest chance of aurora"
          value={s ? `${s.max_percent}%` : "—"}
          sub={
            !s
              ? aurora.status.kind === "loading"
                ? "Loading NOAA's aurora map…"
                : "NOAA aurora map unavailable"
              : s.north.equatorward_lat_at_reach_percent === null
                ? `No area reaches ${s.reach_percent}% right now`
                : `${s.reach_percent}%+ chance reaches ${s.north.equatorward_lat_at_reach_percent}°N (Edinburgh is 56°N)`
          }
        />
        <Kpi
          label="Compared with the past 12 months"
          value={comparison?.value ?? "—"}
          sub={comparison ? `of ${fmtInt(comparison.n)} three-hour periods (approximate: live estimate vs final values)` : "Waiting for data"}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Aurora globe */}
        <Panel
          className="lg:col-span-7"
          title={aurora.mode === "illustration" ? "Aurora ring (illustration)" : "Where aurora is likely in the next hour"}
          subtitle={
            aurora.mode === "forecast"
              ? `NOAA's forecast for ${aurora.status.forecastAt ? fmtTime(aurora.status.forecastAt) : "—"} UTC. Brighter areas have a higher chance; colour shows the current Kp level.`
              : aurora.mode === "loading"
                ? "Loading NOAA's aurora map…"
                : kp === null
                  ? "No aurora map and no live Kp, so nothing is drawn rather than showing calm."
                  : "NOAA's aurora map is unavailable, so the ring is sized from the live Kp estimate instead."
          }
          footer={
            aurora.mode === "forecast" ? (
              <>
                <DataTag kind="forecast" />
                {aurora.status.observedAt && (
                  <>
                    {" "}
                    · based on solar wind measured at {fmtTime(aurora.status.observedAt)} UTC
                    {aurora.status.ageSeconds !== null && ` (${fmtAge(aurora.status.ageSeconds)})`}. A prediction, not a photo.
                  </>
                )}
              </>
            ) : (
              <DataTag kind="illustration" />
            )
          }
        >
          <GlobeView
            kp={kp}
            ovation={aurora.bytes}
            ring={aurora.mode === "illustration"}
            dim={aurora.mode === "forecast" ? aurora.status.kind === "old" : status.kind === "old"}
            label={
              aurora.mode === "forecast"
                ? "Rotating globe showing NOAA's aurora forecast. Brighter areas have a higher chance of aurora."
                : "Rotating globe with an illustrative aurora ring sized by the live Kp estimate"
            }
            facingLon={-45}
            className="mx-auto aspect-square w-full max-w-[540px]"
          />
          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
            {aurora.mode === "forecast" && <AuroraLegend kp={kp} />}
            {s && (
              <span className="text-[12px] text-ink-2 tabular">
                Highest: {s.north.max_percent}% north · {s.south.max_percent}% south
              </span>
            )}
          </div>
        </Panel>

        <div className="flex min-w-0 flex-col gap-4 lg:col-span-5">
          <Panel
            title="Kp over the last few hours"
            subtitle="NOAA estimate, updated every minute. Above the dashed line is a storm."
            footer={
              <>
                <DataTag kind="estimate" />
                {status.observedAt && (
                  <>
                    {" "}
                    · observed {fmtTime(status.observedAt)} UTC{status.ageSeconds !== null && ` (${fmtAge(status.ageSeconds)})`}
                    {data?.retrieved_at_utc && `, fetched ${fmtTimeSec(data.retrieved_at_utc)} UTC`}
                  </>
                )}
              </>
            }
          >
            <KpScaleBar kp={kp} />
            <div className="mt-4">
              {rows.length > 1 ? <LiveSparkline rows={rows} /> : <div className="h-[150px]" />}
            </div>
            {data?.latest_record_missing && <p className="mt-2 text-[12px] text-ink-2">NOAA&apos;s newest record has no estimate; the value shown is the most recent valid one.</p>}
            {rows.length > 1 && (
              <TableToggle label="recent NOAA estimates">
                <DataTable
                  head={["Time (UTC)", "Estimated Kp", "Level"]}
                  rows={[...rows].reverse().map((r) => [
                    fmtDateTime(r.time_utc),
                    r.kp_estimate === null ? "no estimate" : `${fmtKp(r.kp_estimate)} (${kpThirds(r.kp_estimate)})`,
                    r.kp_estimate === null ? "—" : kpBand(r.kp_estimate).label,
                  ])}
                />
              </TableToggle>
            )}
          </Panel>

          <Panel
            className="flex-1"
            title="What this means"
            actions={<Segmented options={IMPACT_TOPICS} value={topic} onChange={setTopic} label="Impact topic" size="sm" />}
            footer={
              <>
                Paraphrased from the{" "}
                <a href={NOAA_SCALES_URL} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink-2">
                  NOAA Space Weather Scales
                </a>
                . General context, not an operational warning.
              </>
            }
          >
            {impact ? (
              <div aria-live="polite">
                <div className="text-[12.5px] font-medium text-ink-2">{impact.title}</div>
                <p className="mt-1 text-[13.5px] leading-relaxed text-ink">{impact.text}</p>
              </div>
            ) : (
              <p className="text-[13px] text-ink-2">There is no current estimate, so there is nothing to interpret. This is not the same as calm conditions.</p>
            )}
          </Panel>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-ink-3">
        <span>Kp colours used across the dashboard:</span>
        <KpLegend />
      </div>
    </div>
  );
}
