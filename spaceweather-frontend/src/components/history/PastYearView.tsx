"use client";

import { useMemo, useState } from "react";
import { STUDY, exportUrl } from "@/lib/api";
import { STUDY_MONTHS, lastDayOfMonth } from "@/lib/derive";
import { fmtDate, fmtInt, fmtMonthKey, fmtPct } from "@/lib/format";
import { fmtKp, kpBand } from "@/lib/kp";
import { useDashboard } from "@/components/state";
import { Button, DataTag, ErrorNotice, Kpi, LoadingBlock, PageIntro, Panel, Select, buttonClass, cx } from "@/components/ui";
import YearCalendar from "./YearCalendar";
import DayDetail from "./DayDetail";
import { KpDistributionChart, MonthlyStormChart } from "./YearCharts";
import StormsPanel from "@/components/storms/StormsPanel";
import SolarWindExplorer from "@/components/explorer/SolarWindExplorer";

const PRESETS = [
  { id: "full", label: "Full year (Nov 2025 – Oct 2026)", start: STUDY.start, end: STUDY.end },
  { id: "q1", label: "Nov 2025 – Jan 2026", start: "2025-11-01", end: "2026-01-31" },
  { id: "q2", label: "Feb – Apr 2026", start: "2026-02-01", end: "2026-04-30" },
  { id: "q3", label: "May – Jul 2026", start: "2026-05-01", end: "2026-07-31" },
  { id: "q4", label: "Aug – Oct 2026", start: "2026-08-01", end: "2026-10-31" },
  ...STUDY_MONTHS.map((m) => ({ id: m, label: fmtMonthKey(m, true), start: `${m}-01`, end: lastDayOfMonth(m) })),
];

/** One filter row above everything it scopes: every chart on this tab follows it. */
function FilterBar() {
  const { range, setRange, filtered, filteredLoading, isFullYear } = useDashboard();
  const [draft, setDraft] = useState(range);
  const [msg, setMsg] = useState<string | null>(null);
  const preset = PRESETS.find((p) => p.start === range.start && p.end === range.end)?.id ?? "custom";

  // Keep the date inputs in step when a preset or reset changes the range.
  const [prevRange, setPrevRange] = useState(range);
  if (prevRange !== range) {
    setPrevRange(range);
    setDraft(range);
    setMsg(null);
  }

  function apply(start: string, end: string) {
    setDraft({ start, end });
    if (!start || !end) return;
    if (start < STUDY.start || end > STUDY.end) return setMsg("Dates must fall between 1 Nov 2025 and 31 Oct 2026.");
    if (start > end) return setMsg("The start date must be on or before the end date.");
    setMsg(null);
    setRange({ start, end });
  }

  const dateInput = "h-8 rounded-md border border-line-strong bg-surface-2 px-2 text-[13px] text-ink tabular hover:border-[#4a5884]";

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 card border border-line bg-surface px-4 py-3">
      <Select
        id="preset"
        label="Period"
        value={preset}
        onChange={(v) => {
          const p = PRESETS.find((x) => x.id === v);
          if (p) setRange({ start: p.start, end: p.end });
        }}
        options={[...PRESETS.map((p) => ({ id: p.id, label: p.label })), ...(preset === "custom" ? [{ id: "custom", label: "Custom dates" }] : [])]}
      />
      <div className="flex items-center gap-2 text-[12.5px] text-ink-3">
        <label htmlFor="start">From</label>
        <input id="start" type="date" min={STUDY.start} max={STUDY.end} value={draft.start} onChange={(e) => apply(e.target.value, draft.end)} className={dateInput} />
        <label htmlFor="end">to</label>
        <input id="end" type="date" min={STUDY.start} max={STUDY.end} value={draft.end} onChange={(e) => apply(draft.start, e.target.value)} className={dateInput} />
      </div>
      {!isFullYear && (
        <Button variant="ghost" size="sm" onClick={() => setRange(STUDY)}>
          Reset to full year
        </Button>
      )}
      <span className={cx("text-[12.5px] text-ink-3 tabular", filteredLoading && "opacity-60")} aria-live="polite">
        {msg ? (
          <span className="text-warn">{msg}</span>
        ) : filtered ? (
          `${fmtInt(filtered.summary.intervals)} three-hour periods · end date included`
        ) : (
          "Loading…"
        )}
      </span>
      <a href={exportUrl(range)} download className={cx(buttonClass("secondary"), "ml-auto")}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
          <path d="M6 1v7M3 5.5L6 8.5 9 5.5M1.5 10.5h9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Download CSV
      </a>
    </div>
  );
}

export default function PastYearView() {
  const { filtered, filteredIntervals, filteredLoading, error, retry, full, days, range } = useDashboard();
  const s = filtered?.summary;

  const peak = useMemo(() => {
    let best = filteredIntervals[0];
    for (const iv of filteredIntervals) if (iv.kp > best.kp) best = iv;
    return best;
  }, [filteredIntervals]);
  const longest = useMemo(() => (filtered?.runs.length ? filtered.runs.reduce((a, b) => (b.observed_hours > a.observed_hours ? b : a)) : null), [filtered]);

  // Plain-language takeaways for the chart titles.
  const stormDays = useMemo(() => {
    let n = 0;
    for (const d of days.values()) if (d.day >= range.start && d.day <= range.end && d.stormIntervals > 0) n++;
    return n;
  }, [days, range]);
  const topMonth = useMemo(() => {
    const m = filtered?.monthly ?? [];
    if (m.length < 2) return null;
    return m.reduce((a, b) => (b.storm_pct > a.storm_pct ? b : a));
  }, [filtered]);
  const quietShare = useMemo(() => {
    const h = filtered?.histogram ?? [];
    const total = h.reduce((t, b) => t + b.count, 0);
    const quiet = h.slice(0, 3).reduce((t, b) => t + b.count, 0);
    return total ? (100 * quiet) / total : null;
  }, [filtered]);

  return (
    <div className="space-y-4">
      <PageIntro badge="Observed" context="1 November 2025 to 31 October 2026" title="A year of geomagnetic activity," highlight="three hours at a time">
        Final (definitive) Kp values from GFZ Potsdam for every three-hour period from 1 November 2025 to 31 October 2026, matched with NASA solar-wind
        measurements. Change the period below and every chart on this tab updates.
      </PageIntro>

      <FilterBar />

      {error && !full ? (
        <ErrorNotice message={error.message} onRetry={retry} />
      ) : !s || !filtered ? (
        <LoadingBlock height={420} label="Loading observations…" />
      ) : (
        <div className={cx("space-y-4 transition-opacity", filteredLoading && "opacity-60")}>
          {error && <ErrorNotice message={error.message} onRetry={retry} />}

          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <Kpi
              label="Time at storm level"
              value={fmtPct(s.storm_pct)}
              swatch={kpBand(5).color}
              sub={`${fmtInt(s.storm_intervals)} of ${fmtInt(s.intervals)} three-hour periods`}
            />
            <Kpi label="Separate storm periods" value={s.run_count} sub="Runs of back-to-back periods at Kp 5+" />
            <Kpi label="Longest storm period" value={`${s.longest_run_hours} h`} sub={longest ? `Starting ${fmtDate(longest.start_utc)}` : "No storm periods"} />
            <Kpi label="Strongest Kp" value={fmtKp(s.peak_kp)} swatch={kpBand(s.peak_kp).color} sub={peak ? `${kpBand(s.peak_kp).label}, ${fmtDate(peak.t)}` : undefined} />
            <Kpi label="Typical Kp (median)" value={fmtKp(s.median_kp)} swatch={kpBand(s.median_kp).color} sub={`${kpBand(s.median_kp).label}: half of all periods were calmer`} />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <Panel
              className="xl:col-span-8"
              title="Daily highest Kp"
              subtitle={`${stormDays} days in this period reached storm level (dotted tiles). Click a day to see its eight three-hour values.`}
              footer={<DataTag kind="observed" />}
            >
              <YearCalendar />
            </Panel>
            <DayDetail className="xl:col-span-4" />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel
              title="Share of time at storm level, by month"
              subtitle={topMonth ? `Highest in ${fmtMonthKey(topMonth.month, true)}: ${fmtPct(topMonth.storm_pct)} of three-hour periods.` : "Percentage of three-hour periods with Kp 5 or more."}
              footer={<DataTag kind="observed" />}
            >
              <MonthlyStormChart monthly={filtered.monthly} />
            </Panel>
            <Panel
              title="How often each Kp level occurred"
              subtitle={quietShare !== null ? `Mostly calm: ${fmtPct(quietShare, 0)} of periods had Kp below 3. Storm levels (5+) are rare.` : undefined}
              footer={<DataTag kind="observed" />}
            >
              <KpDistributionChart histogram={filtered.histogram} />
            </Panel>
          </div>

          <StormsPanel />
          <SolarWindExplorer />
        </div>
      )}
    </div>
  );
}
