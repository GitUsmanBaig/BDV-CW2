"use client";

import { useMemo, useState } from "react";
import { useBacktest, useModelMetrics } from "@/lib/api";
import { fmtDate, fmtInt, fmtMonthYear, fmtPct } from "@/lib/format";
import type { ModelMetrics, ModelSplit, RmseDifference } from "@/lib/types";
import { useDashboard } from "@/components/state";
import { DataTag, ErrorNotice, Kpi, LoadingBlock, PageIntro, Panel, Segmented } from "@/components/ui";
import BacktestChart from "./BacktestChart";
import { ModelComparison, PredictedVsActual, StormOutcomes } from "./ModelCharts";

const SPLITS: { id: ModelSplit; label: string }[] = [
  { id: "test", label: "Final test (Sep–Oct 2026)" },
  { id: "validation", label: "Development (Mar–Aug 2026)" },
];

/** "0.061 to 0.132" for a lower error; the backend stores improvements as negative differences. */
const range = (d: RmseDifference) => `${(-d.high).toFixed(3)} to ${(-d.low).toFixed(3)}`;

function solarWindFinding(d: RmseDifference): string {
  if (d.high < 0) return `Adding NASA solar wind to the Kp history lowers RMSE by a further ${(-d.difference).toFixed(3)} (95% range ${range(d)}).`;
  return "Adding NASA solar wind to the Kp history made no clear difference to RMSE in this period.";
}

function HowItWorks({ metrics }: { metrics: ModelMetrics }) {
  const long = metrics.stage1.trained_on;
  const steps = [
    { title: "Start with what is known", text: "Only completed three-hour periods are used. At 09:00 UTC, the latest is 06:00–09:00, and the model predicts 09:00–12:00." },
    {
      title: "Stage 1: how Kp usually behaves",
      text: `Learned from ${fmtInt(long.rows)} earlier periods (${fmtMonthYear(long.first_target_utc)} to ${fmtMonthYear(long.last_target_utc)}, GFZ), including ${fmtInt(long.storm_intervals)} at storm level.`,
    },
    { title: "Stage 2: correct it with the solar wind", text: "Learned from this study's NASA wind speed and Bz. Missing inputs are filled with training-data medians and flagged." },
    { title: "Choose, then test once", text: "The model and alert level were chosen on March–August. September–October was kept aside and used only for the final test." },
  ];
  return (
    <ol className="space-y-3">
      {steps.map((s, i) => (
        <li key={s.title} className="flex gap-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-line-strong text-[12px] font-medium text-ink-2 tabular">{i + 1}</span>
          <div>
            <div className="text-[13px] font-medium text-ink">{s.title}</div>
            <p className="text-[12.5px] leading-relaxed text-ink-2">{s.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Results({ metrics, split }: { metrics: ModelMetrics; split: ModelSplit }) {
  const { data, error, mutate } = useBacktest(split, true);
  const points = useMemo(() => data?.rows.map((r) => ({ ...r, t: Date.parse(r.time_utc) })), [data]);
  const period = metrics[split];
  const model = period.scores[metrics.selected_model];
  const base = period.scores.persistence;
  const gain = model.rmse_vs_persistence;
  const alert = model.storm_alert ?? model.storm_at_kp5;
  const storms = period.storm_intervals;
  const pending = error ? <ErrorNotice message={error.message} onRetry={() => void mutate()} /> : <LoadingBlock height={340} label="Loading predictions…" />;

  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Kpi
          label={model.rmse <= base.rmse ? "Lower RMSE than persistence" : "Higher RMSE than persistence"}
          value={fmtPct(Math.abs(100 * (1 - model.rmse / base.rmse)))}
          sub={gain ? `Improvement ${(-gain.difference).toFixed(3)} (95% range ${range(gain)})` : undefined}
        />
        <Kpi label="Average error (MAE)" value={model.mae.toFixed(3)} sub={`Persistence: ${base.mae.toFixed(3)} Kp`} />
        <Kpi label="RMSE" value={model.rmse.toFixed(3)} sub={`Persistence: ${base.rmse.toFixed(3)}. Large misses count more`} />
        <Kpi label="Storm-level periods caught" value={`${alert.hits} of ${storms}`} sub={`Persistence: ${base.storm_at_kp5.hits} of ${storms}`} />
        <Kpi label="False storm alarms" value={alert.false_alarms} sub={`Persistence: ${base.storm_at_kp5.false_alarms}`} />
      </div>

      <Panel
        title="Actual and predicted Kp"
        subtitle="Each prediction uses only data available before its three-hour period starts. Opens on the strongest storm in this period."
        footer={<DataTag kind="model" />}
      >
        {points ? <BacktestChart key={split} points={points} alertLevel={metrics.alert_level} /> : pending}
      </Panel>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Panel
          className="xl:col-span-7"
          title="Which model predicts best?"
          subtitle={solarWindFinding(split === "test" ? metrics.solar_wind_gain_test : metrics.solar_wind_gain_validation)}
          footer="Lines show 95% ranges from resampling three-day blocks. The highlighted model was chosen on March–August data, before the final test."
        >
          <ModelComparison metrics={metrics} scores={period.scores} />
        </Panel>
        <Panel
          className="xl:col-span-5"
          title="Does it warn of storms?"
          subtitle="Persistence can never catch a storm starting: it only repeats the last Kp."
          footer={
            storms < 30
              ? `Only ${storms} storm-level periods in these months, so treat these counts as indicative.`
              : "The alert level was tuned on these months, so these counts are slightly optimistic."
          }
        >
          <StormOutcomes model={model} baseline={base} />
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Panel
          className="xl:col-span-7"
          title="Storms are usually predicted too low"
          subtitle="One mark per prediction. Marks above the diagonal were predicted too low, below it too high."
          footer={<DataTag kind="model" />}
        >
          {points ? <PredictedVsActual points={points} alertLevel={metrics.alert_level} /> : pending}
        </Panel>
        <Panel className="xl:col-span-5" title="How the model works" footer={`Trained offline on ${fmtDate(metrics.trained_at_utc)}; the dashboard only reads the saved results.`}>
          <HowItWorks metrics={metrics} />
        </Panel>
      </div>
    </>
  );
}

export default function ModelView() {
  const { tab } = useDashboard();
  const [split, setSplit] = useState<ModelSplit>("test");
  // Loads on the first visit, then stays, so switching tabs keeps the chart position.
  const [visited, setVisited] = useState(tab === "model");
  if (tab === "model" && !visited) setVisited(true);
  const { data: metrics, error, mutate } = useModelMetrics(visited);
  const period = metrics?.[split];

  return (
    <div className="space-y-4">
      <PageIntro badge="Model test" context="Past data, not a live forecast" title="Can we predict the" highlight="next three hours?">
        A model uses recent Kp, solar-wind speed and Bz to predict the next three-hour Kp. It is compared with persistence, the simple guess that Kp stays the
        same. If the model can&apos;t beat that, it adds nothing.
      </PageIntro>

      {error && !metrics ? (
        <ErrorNotice message={error.message} onRetry={() => void mutate()} />
      ) : !metrics || !period ? (
        <LoadingBlock height={420} label="Loading model results…" />
      ) : (
        <>
          <div className="card flex flex-wrap items-center gap-x-4 gap-y-3 border border-line bg-surface px-4 py-3">
            <Segmented label="Evaluation period" options={SPLITS} value={split} onChange={setSplit} />
            <span className="text-[12.5px] text-ink-3" aria-live="polite">
              {fmtDate(period.first_target_utc)} to {fmtDate(period.last_target_utc)} · {fmtInt(period.predictions)} predictions, {period.storm_intervals} at storm level.{" "}
              {split === "test" ? "Not used to choose the model." : "Used to choose the model, so scores are slightly optimistic."}
            </span>
          </div>
          <Results metrics={metrics} split={split} />
          <Panel title="What these results can't tell you">
            <ul className="grid grid-cols-1 gap-x-6 gap-y-2 text-[12.5px] leading-relaxed text-ink-2 md:grid-cols-2">
              {metrics.limitations.map((l) => (
                <li key={l} className="flex gap-2">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-ink-3" aria-hidden />
                  {l}
                </li>
              ))}
            </ul>
          </Panel>
        </>
      )}
    </div>
  );
}
