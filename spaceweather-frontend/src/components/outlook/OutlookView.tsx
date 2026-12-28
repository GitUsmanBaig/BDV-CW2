"use client";

import { useState, type ReactNode } from "react";
import { useOutlook } from "@/lib/api";
import { STEP } from "@/lib/derive";
import { fmtDate, fmtDateTime, fmtDayMonth, fmtMonthKey, fmtNum, fmtSigned, fmtTime } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { STORM_KP, fmtKp, kpBand } from "@/lib/kp";
import type { OutlookResponse } from "@/lib/types";
import { useDashboard } from "@/components/state";
import { DataTag, ErrorNotice, Kpi, LoadingBlock, PageIntro, Panel } from "@/components/ui";
import { DailyOutlook, MonthlyOutlook, SkillBars, Timeline, fmtPeriod } from "./OutlookCharts";

const LIMITS = [
  "Most storms begin with activity on the Sun that hasn't happened yet, so nobody can give reliable storm dates months ahead.",
  "Our model usually predicts strong storms too low. Use NOAA for official warnings.",
  "The live solar wind is less thoroughly checked than the NASA data the model learned from, so live accuracy may be a little lower than in the tests.",
  "GFZ's newest Kp values are preliminary and can be revised. Predictions aren't stored; the last day's are recalculated from today's data.",
];

function notices(data: OutlookResponse): string[] {
  const old = (what: string, at: string | null) => `${what} could not be updated. Showing the copy fetched at ${at ? `${fmtTime(at)} UTC` : "an earlier time"}.`;
  const out: string[] = [];
  const { prediction: p, noaa_3day: three, noaa_27day: month, solar_wind: wind } = data;
  if (p.state === "unavailable") out.push(`Our prediction is unavailable. ${p.error ?? ""}`);
  else if (p.state === "stale") out.push(p.error ?? "Our prediction is out of date.");
  else if (p.state === "cached_after_error") out.push(old("GFZ's Kp", p.retrieved_at_utc));
  if (p.inputs && !p.inputs.solar_wind_complete)
    out.push(
      wind.state === "current"
        ? "Some recent solar-wind measurements are missing, so our prediction relies more on Kp history."
        : "NOAA's live solar wind could not be updated, so our prediction relies more on Kp history.",
    );
  if (three.state === "unavailable") out.push(`NOAA's three-day forecast is unavailable. ${three.error ?? ""}`);
  else if (three.state !== "current") out.push(old("NOAA's three-day forecast", three.retrieved_at_utc));
  if (month.state === "unavailable") out.push(`NOAA's 27-day outlook is unavailable. ${month.error ?? ""}`);
  else if (month.state !== "current") out.push(old("NOAA's 27-day outlook", month.retrieved_at_utc));
  return out;
}

function Headlines({ data }: { data: OutlookResponse }) {
  const { prediction: p, noaa_3day: three, noaa_27day: month } = data;
  const start = p.target_start_utc ? Date.parse(p.target_start_utc) : null;
  const peak = three.rows.length ? three.rows.reduce((a, b) => (b.kp > a.kp ? b : a)) : null;
  const top = month.days.length ? month.days.reduce((a, b) => (b.kp > a.kp ? b : a)) : null;
  const stormDays = month.days.filter((d) => d.kp >= STORM_KP);
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi
        label={start === null ? "Our prediction" : `Our prediction for ${fmtTime(start)}–${fmtTime(start + STEP)} UTC`}
        value={p.predicted === undefined ? "—" : `Kp ${fmtKp(p.predicted, 1)}`}
        swatch={p.predicted === undefined ? undefined : kpBand(p.predicted).color}
        sub={p.predicted === undefined || !p.similar ? "Not available right now" : `${kpBand(p.predicted).label} · likely between ${fmtKp(p.similar.low, 1)} and ${fmtKp(p.similar.high, 1)}`}
      />
      <Kpi
        label="Storm risk in that period"
        value={p.alert === undefined ? "—" : p.alert ? "Storm possible" : "No storm expected"}
        sub={p.similar ? `${p.similar.storms} of the ${p.similar.count} most similar past predictions turned into storms` : "Needs a prediction"}
      />
      <Kpi
        label="Next 3 days, from NOAA"
        value={peak ? `Up to Kp ${fmtKp(peak.kp, 1)}` : "—"}
        swatch={peak ? kpBand(peak.kp).color : undefined}
        sub={peak ? `${kpBand(peak.kp).label} · ${fmtPeriod(Date.parse(peak.time_utc))}` : "NOAA's forecast is unavailable"}
      />
      <Kpi
        label="Next 27 days, from NOAA"
        value={top ? `Up to Kp ${top.kp}` : "—"}
        swatch={top ? kpBand(top.kp).color : undefined}
        sub={
          !top
            ? "NOAA's outlook is unavailable"
            : stormDays.length
              ? `${stormDays.length === 1 ? "1 storm day expected" : `${stormDays.length} storm days expected, first`} around ${fmtDayMonth(Date.parse(stormDays[0].date))}`
              : "No storm days expected"
        }
      />
    </div>
  );
}

function Inputs({ data }: { data: OutlookResponse }) {
  const { setTab } = useDashboard();
  const p = data.prediction;
  const i = p.inputs;
  if (!i || !p.target_start_utc || !p.target_end_utc) return <p className="text-[13px] text-ink-2">The model needs GFZ&apos;s recent Kp history, which isn&apos;t available right now.</p>;
  const from = Date.parse(i.period_start_utc);
  const checked = data.recent.flatMap((r) => (r.kp !== null && r.recalculated !== null ? [Math.abs(r.kp - r.recalculated)] : []));
  const rows: [string, string, ReactNode][] = [
    ["Kp", "GFZ, preliminary", i.kp === null ? "missing" : fmtKp(i.kp)],
    ["Solar-wind speed", "NOAA, average", i.wind_speed_kms === null ? "missing" : fmtNum(i.wind_speed_kms, 0, "km/s")],
    ["Bz", "NOAA, average; negative lets more energy in", i.bz_gsm_nt === null ? "missing" : fmtSigned(i.bz_gsm_nt, 1, "nT")],
    ["Kp 27 days earlier", "one turn of the Sun", i.kp_27_days_earlier === null ? "missing" : fmtKp(i.kp_27_days_earlier)],
  ];
  return (
    <div>
      <dl className="divide-y divide-line">
        {rows.map(([name, note, value]) => (
          <div key={name} className="flex items-baseline justify-between gap-4 py-2 first:pt-0">
            <dt className="text-[13px] text-ink">
              {name} <span className="block text-[12px] text-ink-3">{note}</span>
            </dt>
            <dd className="whitespace-nowrap text-[14px] font-semibold text-ink tabular">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2">
        Measured {fmtTime(from)}–{fmtTime(from + STEP)} UTC. The next prediction appears once GFZ has the Kp for {fmtTime(p.target_start_utc)}–{fmtTime(p.target_end_utc)}.
        {checked.length > 0 && ` Over the last day, the model was off by ${(checked.reduce((a, b) => a + b, 0) / checked.length).toFixed(1)} Kp on average (${checked.length} periods).`}
      </p>
      <button type="button" onClick={() => setTab("model")} className="mt-2 text-[12.5px] text-accent underline-offset-2 hover:underline">
        See how this model was tested
      </button>
    </div>
  );
}

function Outlook({ data }: { data: OutlookResponse }) {
  const now = useNow();
  const { monthly, skill, noaa_27day: month } = data;
  const problems = notices(data);
  const first = monthly.months[0].month;
  const last = monthly.months[monthly.months.length - 1].month;
  return (
    <>
      {problems.length > 0 && (
        <div className="space-y-1 rounded-md border border-line border-l-[3px] border-l-warn bg-surface px-3 py-2 text-[12.5px] text-ink" role="status">
          {problems.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </div>
      )}
      <Headlines data={data} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Panel
          className="lg:col-span-8"
          title="The last three days and the next three"
          subtitle="Our model predicts only the current three-hour period. After that, the line is NOAA's forecast."
          footer={
            <span className="flex flex-wrap gap-x-4 gap-y-1">
              <DataTag kind="outlook" />
              <DataTag kind="noaa" />
              <span>Observed Kp: GFZ, preliminary</span>
            </span>
          }
        >
          <Timeline data={data} now={now} />
        </Panel>
        <Panel className="lg:col-span-4" title="What our prediction is based on" footer={data.prediction.retrieved_at_utc ? `Data fetched ${fmtDateTime(data.prediction.retrieved_at_utc)}` : undefined}>
          <Inputs data={data} />
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Panel
          className="lg:col-span-7"
          title="NOAA's outlook for the next 27 days"
          subtitle="The highest Kp expected each day. NOAA updates it about once a week."
          footer={
            <>
              <DataTag kind="noaa" />
              {month.issued_utc && ` · issued ${fmtDate(month.issued_utc)}`}
            </>
          }
        >
          {month.days.length ? <DailyOutlook days={month.days} /> : <p className="text-[13px] text-ink-2">NOAA&apos;s outlook is unavailable right now. This doesn&apos;t mean calm conditions.</p>}
        </Panel>
        <Panel
          className="lg:col-span-5"
          title="Why there are no storm dates months ahead"
          subtitle="In our test, the further ahead we predicted, the closer it came to guessing the average."
          footer={`Tested on ${skill.tested_on}, using Kp history only and trained on ${skill.trained_on}. "Flagged" means predicted Kp ${skill.alert_level} or more.`}
        >
          <SkillBars leads={skill.leads} />
        </Panel>
      </div>

      <Panel
        title={`Storm days to expect each month, ${fmtMonthKey(first)} to ${fmtMonthKey(last)}`}
        subtitle="How many days may reach Kp 5, not which ones. Our estimate: each month's usual count, adjusted for how active the last 12 months were."
        footer={`Based on GFZ Kp, ${fmtMonthKey(monthly.first_month, true)} to ${fmtMonthKey(monthly.last_month, true)}. Checked on past months since ${fmtMonthKey(monthly.check.first_month, true)}: off by ${monthly.check.mean_error_days.toFixed(1)} days on average (${monthly.check.mean_error_days_usual.toFixed(1)} using the usual count alone), and ${Math.round(100 * monthly.check.inside_range)}% fell inside the likely range.`}
      >
        <MonthlyOutlook months={monthly.months} />
      </Panel>

      <Panel title="What this outlook can't tell you">
        <ul className="grid grid-cols-1 gap-x-6 gap-y-2 text-[12.5px] leading-relaxed text-ink-2 md:grid-cols-2">
          {LIMITS.map((l) => (
            <li key={l} className="flex gap-2">
              <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-ink-3" aria-hidden />
              {l}
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

export default function OutlookView() {
  const { tab } = useDashboard();
  // Loads on the first visit, then keeps refreshing in the background.
  const [visited, setVisited] = useState(tab === "outlook");
  if (tab === "outlook" && !visited) setVisited(true);
  const { data, error, mutate } = useOutlook(visited);
  return (
    <div className="space-y-4">
      <PageIntro badge="Outlook" context="Live data, refreshed every 5 minutes" title="What could happen" highlight="next?">
        Our model predicts Kp for the current three hours. NOAA&apos;s forecasts cover the next 3 and 27 days. For the year ahead, there is only an estimate of how
        many storm days each month may bring.
      </PageIntro>
      {data ? <Outlook data={data} /> : error ? <ErrorNotice message={error.message} onRetry={() => void mutate()} /> : <LoadingBlock height={420} label="Loading the outlook…" />}
    </div>
  );
}
