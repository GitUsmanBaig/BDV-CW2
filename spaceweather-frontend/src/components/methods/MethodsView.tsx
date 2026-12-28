"use client";

import { useMemo, type ReactNode } from "react";
import { scaleLinear } from "d3-scale";
import { STUDY_END_MS, STUDY_START_MS, useAurora, useLive, useQuality } from "@/lib/api";
import { AURORA_FLOOR, AURORA_FULL } from "@/lib/aurora";
import { STUDY_MONTHS } from "@/lib/derive";
import { fmtDateTime, fmtInt, fmtMonthKey } from "@/lib/format";
import { useElementSize } from "@/lib/hooks";
import type { Interval, QualityReport } from "@/lib/types";
import { AXIS_TEXT } from "@/components/charts/common";
import { useDashboard } from "@/components/state";
import { DataTable, DataTag, KpLegend, PageIntro, Panel, TableToggle } from "@/components/ui";

export const SOURCES: { name: string; match: string; measures: string; usedFor: string; kind: "observed" | "live" | "estimate" | "forecast" | "noaa"; url: string }[] = [
  {
    name: "GFZ Potsdam Kp index",
    match: "GFZ Kp",
    measures: "Three-hour planetary Kp; definitive values, except on Live outlook",
    usedFor: "Every chart on Past 12 months; training and testing the prediction model; recent Kp on Live outlook (preliminary values)",
    kind: "observed",
    url: "https://kp.gfz.de/en/data",
  },
  {
    name: "NASA SPDF OMNI2",
    match: "NASA SPDF OMNI2",
    measures: "Hourly solar-wind speed and Bz near Earth, averaged to three hours",
    usedFor: "Storm replay, solar-wind chart and prediction model",
    kind: "observed",
    url: "https://omniweb.gsfc.nasa.gov/",
  },
  {
    name: "NOAA SWPC planetary K-index",
    match: "NOAA SWPC",
    measures: "Estimated Kp, updated every minute",
    usedFor: "Live now: Kp, storm level, recent chart",
    kind: "estimate",
    url: "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json",
  },
  {
    name: "NOAA SWPC OVATION aurora model",
    match: "NOAA OVATION",
    measures: "Chance of visible aurora on a 1° grid, about 30–90 minutes ahead",
    usedFor: "Live now: aurora globe",
    kind: "forecast",
    url: "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json",
  },
  {
    name: "NOAA SWPC real-time solar wind",
    match: "NOAA RTSW",
    measures: "Solar-wind speed and Bz every minute, for the last 24 hours",
    usedFor: "Live outlook: input to our prediction",
    kind: "live",
    url: "https://services.swpc.noaa.gov/json/rtsw/",
  },
  {
    name: "NOAA SWPC Kp forecasts",
    match: "NOAA forecasts",
    measures: "Expected Kp for the next 3 days, and the highest Kp for each of the next 27 days",
    usedFor: "Live outlook: NOAA's forecasts",
    kind: "noaa",
    url: "https://services.swpc.noaa.gov/text/27-day-outlook.txt",
  },
];

/** The link recorded in the backend's quality report, or the built-in one until it loads. */
export function sourceUrl(q: QualityReport | undefined, source: { match: string; url: string }) {
  return q?.sources.find((s) => s.name === source.match)?.url || source.url;
}

const PIPELINE = [
  { title: "Clean in Power Query", text: "GFZ Kp and NASA OMNI files cleaned; NASA fill values (9999, 999.9) removed, not treated as measurements." },
  { title: "Combine NASA files", text: "Hourly OMNI files appended into one table on UTC timestamps." },
  { title: "Three-hour means", text: "A mean is calculated only when all three hourly values are valid; otherwise it stays empty." },
  { title: "Match to GFZ", text: "Left outer join on UTC interval starts, so every GFZ period is kept and no daylight-saving shift creeps in." },
  { title: "Validate", text: "The backend rejects duplicates, off-grid times, incomplete coverage and inconsistent hourly counts, and checks the file's SHA-256." },
  { title: "Serve", text: "FastAPI filters dates, computes statistics and storm periods, exports CSV, and cleans the two live NOAA feeds separately." },
];

const LIMITS = [
  "Kp 5 or more marks a storm-level period. A storm period is back-to-back storm-level periods, not an independently validated storm event.",
  "A date filter can cut a storm period at its edge; such periods are flagged.",
  "Kp is not linear, so medians and counts are used instead of averages.",
  "Three-hour averaging can hide shorter disturbances in the solar wind.",
  "Solar-wind patterns are associations, not causes, forecasts or warnings.",
  "The aurora globe is NOAA's model forecast, not a photo or sighting. Seeing aurora also needs a dark, clear sky.",
  "The live Kp is an estimate; the past-year values are final. Comparing them is approximate.",
  "Live outlook gives expectations, not certainties. Its monthly figures are counts of storm days, never dates.",
];

const PRINCIPLES: { title: string; text: string }[] = [
  { title: "Overview first, details on demand", text: "Headline numbers at the top of each tab, charts below, exact values in tooltips and data tables." },
  { title: "One colour scale for Kp", text: "The same seven colours everywhere, checked for colour-blind separation. Colour is never the only cue: every value also has a number or label." },
  { title: "Honest axes", text: "Bars start at zero. No chart has two y-axes: wind and Bz get their own panels on a shared time axis." },
  { title: "Gaps stay gaps", text: "Missing measurements are never drawn as zero; lines break instead. Only the prediction model fills input gaps, using training-data medians and a missing flag." },
  { title: "Data type always labelled", text: "Each panel says whether it shows observed data, a live estimate, a model forecast or prediction, or an illustration." },
  { title: "Filters scope what is below them", text: "The period filter on Past 12 months drives every chart on that tab." },
  { title: "Titles say what the chart shows", text: "Plain-language titles and subtitles, units on every axis, and UTC throughout." },
  { title: "Accessible by default", text: "Keyboard-operable controls, text alternatives for charts, and a data table behind every chart." },
];

function GapStrip({ intervals }: { intervals: Interval[] }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const m = { l: 92, r: 6 };
  const x = scaleLinear().domain([STUDY_START_MS, STUDY_END_MS]).range([m.l, Math.max(m.l + 1, width - m.r)]);
  const rows = [
    { label: "Kp (GFZ)", missing: [] as Interval[] },
    { label: "Wind speed", missing: intervals.filter((iv) => iv.wind === null) },
    { label: "Bz (GSM)", missing: intervals.filter((iv) => iv.bz === null) },
  ];
  const rowH = 24;
  const height = rows.length * rowH + 22;
  return (
    <div ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Where measurements are missing across the study year">
          {rows.map((r, i) => (
            <g key={r.label} transform={`translate(0 ${i * rowH})`}>
              <text x={0} y={rowH / 2} dy="0.32em" className="fill-[var(--ink-2)] text-[11px]">
                {r.label}
              </text>
              <rect x={m.l} y={5} width={width - m.l - m.r} height={rowH - 10} rx={2} fill="rgba(255,255,255,0.05)" />
              {r.missing.map((iv) => (
                <rect key={iv.t} x={x(iv.t)} y={5} width={Math.max(1.5, x(iv.t + 3 * 3_600_000) - x(iv.t))} height={rowH - 10} fill="var(--status-warn)" />
              ))}
              <text x={width - m.r - 4} y={rowH / 2} dy="0.32em" textAnchor="end" className="fill-[var(--ink)] text-[10.5px] font-medium tabular">
                {r.missing.length} missing
              </text>
            </g>
          ))}
          {STUDY_MONTHS.map((mk, i) =>
            i % 2 === 0 ? (
              <text key={mk} x={x(Date.parse(`${mk}-01T00:00:00Z`))} y={height - 6} className={AXIS_TEXT}>
                {fmtMonthKey(mk).slice(0, 3)}
              </text>
            ) : null,
          )}
        </svg>
      )}
    </div>
  );
}

function QualityGroup({ title, note, rows }: { title: string; note?: string; rows: [string, ReactNode][] }) {
  return (
    <tbody>
      <tr>
        <th colSpan={2} scope="colgroup" className="bg-surface-2 px-3 py-1.5 text-left text-[12px] font-semibold text-ink">
          {title} {note && <span className="font-normal text-ink-3">· {note}</span>}
        </th>
      </tr>
      {rows.map(([k, v]) => (
        <tr key={k} className="border-b border-line/60">
          <th scope="row" className="px-3 py-1.5 text-left font-normal text-ink-2">
            {k}
          </th>
          <td className="px-3 py-1.5 text-right font-medium text-ink tabular">{v}</td>
        </tr>
      ))}
    </tbody>
  );
}

export default function MethodsView() {
  const { data: q } = useQuality();
  const { data: live } = useLive();
  const { data: aurora } = useAurora();
  const { fullIntervals } = useDashboard();
  const gaps = useMemo(() => fullIntervals.filter((iv) => iv.wind === null || iv.bz === null), [fullIntervals]);
  const pending = "—";

  return (
    <div className="space-y-4">
      <PageIntro badge="Sources" context="GFZ Potsdam, NASA and NOAA" title="The data behind the dashboard," highlight="and how it was checked">
        Where every number comes from, how it was cleaned, and what it cannot tell you. Historical and live data are kept apart: live NOAA values are never added
        to the past-year study.
      </PageIntro>

      <Panel title="Where the data comes from" bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-[12.5px]">
            <thead className="bg-surface-2 text-ink-2">
              <tr>
                {["Source", "What it measures", "Used for", "Type", "Link"].map((h) => (
                  <th key={h} scope="col" className="border-y border-line px-4 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {SOURCES.map((s) => {
                const url = sourceUrl(q, s);
                return (
                  <tr key={s.name}>
                    <th scope="row" className="px-4 py-2.5 font-medium text-ink">
                      {s.name}
                    </th>
                    <td className="px-4 py-2.5 text-ink-2">{s.measures}</td>
                    <td className="px-4 py-2.5 text-ink-2">{s.usedFor}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-ink-2">
                      <DataTag kind={s.kind} short />
                    </td>
                    <td className="px-4 py-2.5">
                      <a href={url} target="_blank" rel="noreferrer" className="text-accent underline-offset-2 hover:underline">
                        {url.replace(/^https?:\/\//, "").split("/")[0]}
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="How the historical data was cleaned" subtitle="From raw files to the verified dataset the dashboard reads">
          <ol className="space-y-3">
            {PIPELINE.map((p, i) => (
              <li key={p.title} className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-line-strong text-[12px] font-medium text-ink-2 tabular">{i + 1}</span>
                <div>
                  <div className="text-[13px] font-medium text-ink">{p.title}</div>
                  <p className="text-[12.5px] leading-relaxed text-ink-2">{p.text}</p>
                </div>
              </li>
            ))}
          </ol>
          {q?.rules.length ? (
            <div className="mt-4 border-t border-line pt-3">
              <div className="text-[13px] font-medium text-ink">Validation rules the backend enforces</div>
              <ul className="mt-2 space-y-1.5 text-[12.5px] leading-relaxed text-ink-2">
                {q.rules.map((r) => (
                  <li key={r} className="flex gap-2">
                    <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-ink-3" aria-hidden />
                    {r}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Panel>

        <Panel
          title="Data quality checks"
          subtitle="Counts from the verified file and from the latest live requests"
          bodyClassName="p-0"
          footer={q ? <span className="break-all font-mono text-[10.5px]">CSV SHA-256 {q.csv_sha256} · prepared {fmtDateTime(q.prepared_at_utc)}</span> : undefined}
        >
          <table className="w-full text-[12.5px]">
            <QualityGroup
              title="Past 12 months (verified file)"
              rows={
                q
                  ? [
                      ["Three-hour periods", fmtInt(q.rows)],
                      ["Duplicate or off-grid timestamps", q.duplicate_timestamps + q.off_grid_timestamps],
                      ["Unmatched NASA periods", q.unmatched_nasa_intervals],
                      ["Missing Kp", q.missing_kp],
                      ["Missing wind / Bz means", `${q.missing_wind_means} / ${q.missing_bz_means}`],
                      ...Object.entries(q.status_counts).map(([k, v]): [string, ReactNode] => [`GFZ status "${k}" (definitive)`, fmtInt(v)]),
                    ]
                  : [["Loading", pending]]
              }
            />
            <QualityGroup
              title="Live Kp feed"
              note="latest request"
              rows={
                live?.cleaning
                  ? [
                      ["Rows received", live.cleaning.raw_rows],
                      ["Exact duplicates removed", live.cleaning.exact_duplicates_removed],
                      ["Invalid or future times / conflicting times", `${live.cleaning.invalid_or_future_timestamp_rows} / ${live.cleaning.conflicting_timestamp_rows}`],
                      ["Missing or invalid Kp", live.cleaning.invalid_or_missing_kp],
                      ["Valid estimates", live.cleaning.valid_estimates],
                    ]
                  : [["No live data retrieved yet", pending]]
              }
            />
            <QualityGroup
              title="Aurora map"
              note="latest request"
              rows={
                aurora?.cleaning
                  ? [
                      ["Grid cells received", fmtInt(aurora.cleaning.raw_cells)],
                      ["Invalid cells", aurora.cleaning.invalid_cells],
                      ["Duplicates removed / conflicting rows", `${aurora.cleaning.exact_duplicates_removed} / ${aurora.cleaning.conflicting_cell_rows}`],
                      ["Missing cells", aurora.cleaning.missing_cells],
                      ["Valid cells", fmtInt(aurora.cleaning.valid_cells)],
                    ]
                  : [["No aurora map retrieved yet", pending]]
              }
            />
          </table>
          <p className="px-3 py-2.5 text-[12px] leading-relaxed text-ink-3">
            Live feeds are cached for 55 seconds and marked old after {Math.round((live?.stale_after_seconds ?? 600) / 60)} minutes. Aurora cells must sit on the 1°
            grid with a chance from 0 to 100%; cells listed twice with different values are left out, and a map with under 90% valid cells is rejected. On the
            globe, chances below {AURORA_FLOOR}% are not drawn and {AURORA_FULL}% or more is fully bright.
          </p>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Panel
          className="lg:col-span-7"
          title="Missing measurements across the year"
          subtitle="Kp is complete. Wind and Bz gaps come from NASA hours that were missing or invalid; they are never filled in."
          footer={<DataTag kind="observed" />}
        >
          {fullIntervals.length ? <GapStrip intervals={fullIntervals} /> : <div className="h-24" />}
          <TableToggle label={`periods with a gap (${gaps.length})`}>
            <DataTable
              head={["Period start (UTC)", "Wind", "Bz"]}
              rows={gaps.map((g) => [fmtDateTime(g.t), g.wind === null ? "missing" : "ok", g.bz === null ? "missing" : "ok"])}
            />
          </TableToggle>
        </Panel>

        <Panel className="lg:col-span-5" title="What this data can't tell you">
          <ul className="space-y-2 text-[12.5px] leading-relaxed text-ink-2">
            {LIMITS.map((l) => (
              <li key={l} className="flex gap-2">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-ink-3" aria-hidden />
                {l}
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel title="How the charts were designed" subtitle="Visualisation principles applied throughout the dashboard">
        <ul className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
          {PRINCIPLES.map((p) => (
            <li key={p.title}>
              <div className="text-[13px] font-medium text-ink">{p.title}</div>
              <p className="text-[12.5px] leading-relaxed text-ink-2">{p.text}</p>
            </li>
          ))}
        </ul>
        <div className="mt-4 border-t border-line pt-3">
          <div className="mb-2 text-[12px] text-ink-3">The Kp colour scale (quiet → extreme storm)</div>
          <KpLegend />
        </div>
      </Panel>
    </div>
  );
}
