"use client";

import { useEffect, useMemo, useState } from "react";
import { STUDY_END_MS, STUDY_START_MS } from "@/lib/api";
import { HOUR, STEP, STUDY_MONTHS, runEnd, runKey, runStart, runStats, sliceTime, type RunStats } from "@/lib/derive";
import { fmtDate, fmtDateTime, fmtDayMonth, fmtMonthKey, fmtNum, fmtSigned, fmtTime } from "@/lib/format";
import { fmtKp, gLevel, kpBand } from "@/lib/kp";
import { useReducedMotion } from "@/lib/hooks";
import type { Interval, StormRun } from "@/lib/types";
import ReplayCharts from "@/components/charts/ReplayCharts";
import { useDashboard } from "@/components/state";
import { Button, DataTable, DataTag, KpValue, LoadingBlock, Panel, Segmented, Select, TableToggle, cx } from "@/components/ui";

const PAD_HOURS = 24;

const STRENGTHS = [
  { id: "5", label: "Any storm (G1+)" },
  { id: "6", label: "G2 or stronger" },
  { id: "7", label: "G3 or stronger" },
  { id: "8", label: "G4 or stronger" },
];
const LENGTHS = [
  { id: "0", label: "Any length" },
  { id: "6", label: "6 hours or more" },
  { id: "12", label: "12 hours or more" },
  { id: "24", label: "24 hours or more" },
];
const SORTS = [
  { id: "peak", label: "Strongest first" },
  { id: "long", label: "Longest first" },
  { id: "date", label: "By date" },
];
const SPEEDS = [
  { id: "1", label: "1×" },
  { id: "2", label: "2×" },
  { id: "4", label: "4×" },
] as const;

const monthOf = (run: StormRun) => run.start_utc.slice(0, 7);

/** Tiny Kp bar strip for a list row. */
function RunStrip({ rows }: { rows: Interval[] }) {
  const w = 72;
  const h = 22;
  const step = w / Math.max(rows.length, 1);
  return (
    <svg width={w} height={h} aria-hidden className="shrink-0">
      {rows.map((r, i) => {
        const bh = Math.max(1, (r.kp / 9) * h);
        return <rect key={r.t} x={i * step} y={h - bh} width={Math.max(1.5, step - 1.5)} height={bh} rx={1} fill={kpBand(r.kp).color} />;
      })}
    </svg>
  );
}

export default function StormsPanel() {
  const { filtered, full, fullIntervals, storm, selectStorm } = useDashboard();
  const reduced = useReducedMotion();
  const [strength, setStrength] = useState("5");
  const [minLen, setMinLen] = useState("0");
  const [month, setMonth] = useState("all");
  const [sort, setSort] = useState("peak");
  const [compareKey, setCompareKey] = useState("none");

  const runs = useMemo(() => filtered?.runs ?? [], [filtered]);
  const stats = useMemo(() => {
    const map = new Map<string, RunStats>();
    for (const r of full?.runs ?? []) map.set(runKey(r), runStats(r, fullIntervals));
    return map;
  }, [full, fullIntervals]);
  const monthsPresent = useMemo(() => STUDY_MONTHS.filter((m) => runs.some((r) => monthOf(r) === m)), [runs]);

  const results = useMemo(() => {
    const list = runs.filter((r) => r.peak_kp + 1e-6 >= Number(strength) && r.observed_hours >= Number(minLen) && (month === "all" || monthOf(r) === month));
    return list.sort((a, b) =>
      sort === "peak"
        ? b.peak_kp - a.peak_kp || b.observed_hours - a.observed_hours
        : sort === "long"
          ? b.observed_hours - a.observed_hours || b.peak_kp - a.peak_kp
          : a.start_utc.localeCompare(b.start_utc),
    );
  }, [runs, strength, minLen, month, sort]);

  // ---- replay state: a storm chosen anywhere (list, day panel) is shown here
  const [play, setPlay] = useState<{ key: string | null; pos: number; playing: boolean }>({ key: null, pos: 0, playing: false });
  const [seenNonce, setSeenNonce] = useState(storm.nonce);
  if (storm.nonce !== seenNonce) {
    setSeenNonce(storm.nonce);
    setPlay({ key: storm.key, pos: 0, playing: storm.autoplay && !reduced });
  }
  const [speed, setSpeed] = useState<"1" | "2" | "4">("1");

  const run = useMemo(() => {
    if (play.key) {
      const found = runs.find((r) => runKey(r) === play.key) ?? full?.runs.find((r) => runKey(r) === play.key);
      if (found) return found;
    }
    return results[0] ?? runs[0];
  }, [play.key, runs, results, full]);
  const key = run ? runKey(run) : null;

  const rows = useMemo(() => {
    if (!run) return [];
    const from = Math.max(STUDY_START_MS, runStart(run) - PAD_HOURS * HOUR);
    const to = Math.min(STUDY_END_MS, runEnd(run) + PAD_HOURS * HOUR);
    return sliceTime(fullIntervals, from, to);
  }, [run, fullIntervals]);
  const n = rows.length;
  const pos = play.key === key ? play.pos : 0;
  const playing = play.key === key && play.playing;

  useEffect(() => {
    if (!playing || !n) return;
    let raf = 0;
    let last = performance.now();
    const rate = Number(speed) * 2.4; // three-hour periods per second
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setPlay((p) => {
        if (p.key !== key || !p.playing) return p;
        const next = Math.min(n, p.pos + dt * rate);
        return { ...p, pos: next, playing: next < n };
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, key, n, speed]);

  const idx = Math.min(n - 1, Math.max(0, Math.floor(pos)));
  const cur = rows[idx];
  const atEnd = pos >= n;
  const togglePlay = () => setPlay({ key, pos: atEnd ? 0 : pos, playing: !playing });
  const seek = (p: number) => setPlay({ key, pos: Math.max(0, Math.min(n, p)), playing: false });

  const compareRun = compareKey !== "none" ? (full?.runs.find((r) => runKey(r) === compareKey) ?? null) : null;
  const compareOptions = [{ id: "none", label: "Nothing" }, ...runs.filter((r) => runKey(r) !== key).map((r) => ({ id: runKey(r), label: `${fmtDate(r.start_utc)} · Kp ${fmtKp(r.peak_kp)} · ${r.observed_hours} h` }))];

  if (!filtered || !full) return <LoadingBlock height={420} label="Loading storms…" />;

  return (
    <div id="storms" className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* List */}
        <Panel
          className="xl:col-span-5"
          title={`Storm periods (${runs.length})`}
          subtitle="A storm period is a run of back-to-back three-hour periods at Kp 5 or more. Pick one to replay it."
          footer={<DataTag kind="observed" />}
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Select label="Strength" value={strength} onChange={setStrength} options={STRENGTHS} />
            <Select label="Length" value={minLen} onChange={setMinLen} options={LENGTHS} />
            <Select label="Month" value={month} onChange={setMonth} options={[{ id: "all", label: "All months" }, ...monthsPresent.map((m) => ({ id: m, label: fmtMonthKey(m, true) }))]} />
            <Select label="Sort" value={sort} onChange={setSort} options={SORTS} />
          </div>
          <p className="mt-3 text-[12.5px] text-ink-3" aria-live="polite">
            {results.length} of {runs.length} match
          </p>
          {results.length === 0 ? (
            <p className="mt-2 rounded-md border border-line p-4 text-center text-[13px] text-ink-2">No storm periods match. Try a lower strength or a shorter length.</p>
          ) : (
            <ul className="scroll-thin mt-2 max-h-[430px] divide-y divide-line overflow-y-auto rounded-md border border-line">
              {results.map((r) => {
                const k = runKey(r);
                const st = stats.get(k);
                const sel = k === key;
                return (
                  <li key={k}>
                    <button
                      type="button"
                      onClick={() => selectStorm(r)}
                      aria-pressed={sel}
                      className={cx(
                        "flex w-full items-center gap-3 border-l-2 px-3 py-2 text-left transition-colors",
                        sel ? "border-l-accent bg-surface-2" : "border-l-transparent hover:bg-surface-2/60",
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium text-ink">{fmtDate(r.start_utc)}</div>
                        <div className="text-[12px] text-ink-3 tabular">
                          {r.observed_hours} h · from {fmtTime(r.start_utc)} UTC
                        </div>
                      </div>
                      {st && <RunStrip rows={st.rows} />}
                      <div className="w-[118px] shrink-0 text-right text-[12.5px]">
                        <KpValue kp={r.peak_kp} />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <TableToggle label="matching storm periods">
            <DataTable
              head={["Start (UTC)", "End (UTC)", "Hours", "Peak Kp", "Level", "Median wind km/s", "Lowest Bz nT"]}
              rows={results.map((r) => {
                const st = stats.get(runKey(r));
                return [fmtDateTime(r.start_utc), fmtDateTime(r.end_exclusive_utc), r.observed_hours, fmtKp(r.peak_kp), `G${gLevel(r.peak_kp)}`, fmtNum(st?.medianWind, 0), fmtSigned(st?.minBz, 1)];
              })}
            />
          </TableToggle>
        </Panel>

        {/* Replay */}
        {run ? (
          <Panel
            className="xl:col-span-7"
            title={`Replay: storm of ${fmtDate(run.start_utc)}`}
            subtitle={`Peak Kp ${fmtKp(run.peak_kp)} (${kpBand(run.peak_kp).label}) · ${run.observed_hours} hours. The shaded band is the storm, shown with 24 hours either side.`}
            actions={<Select label="Compare with" value={compareKey} onChange={setCompareKey} options={compareOptions} />}
            footer={
              <>
                <DataTag kind="observed" /> · Gaps in the lines are missing measurements, not zero.
                {run.boundary_note !== "Bounded within selection" && " This storm touches the edge of the chosen period and may continue beyond it."}
              </>
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" onClick={togglePlay} aria-label={playing ? "Pause replay" : "Play replay"} className="min-w-[92px]">
                {playing ? (
                  <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden>
                    <rect x="2" y="1.5" width="3" height="9" rx="0.5" fill="currentColor" />
                    <rect x="7" y="1.5" width="3" height="9" rx="0.5" fill="currentColor" />
                  </svg>
                ) : (
                  <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden>
                    <path d="M3 1.5v9l7.5-4.5z" fill="currentColor" />
                  </svg>
                )}
                {playing ? "Pause" : atEnd ? "Play again" : pos > 0 ? "Resume" : "Play"}
              </Button>
              <Button onClick={() => seek(idx - 1)} aria-label="Previous three-hour period">
                ‹ Back
              </Button>
              <Button onClick={() => seek(idx + 1)} aria-label="Next three-hour period">
                Next ›
              </Button>
              <Button variant="ghost" onClick={() => seek(0)}>
                Restart
              </Button>
              <div className="ml-auto flex items-center gap-2 text-[12.5px] text-ink-3">
                Speed
                <Segmented options={SPEEDS.map((s) => ({ id: s.id, label: s.label }))} value={speed} onChange={setSpeed} label="Playback speed" size="sm" />
              </div>
            </div>

            <label className="mt-3 block">
              <span className="sr-only">Replay position</span>
              <input type="range" min={0} max={n} step={0.01} value={pos} onChange={(e) => seek(Number(e.target.value))} className="w-full" aria-valuetext={cur ? fmtDateTime(cur.t) : undefined} />
            </label>

            {cur && (
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border border-line bg-surface-2/50 px-3 py-2 text-[12.5px] sm:grid-cols-4">
                <div>
                  <dt className="text-ink-3">Time (UTC)</dt>
                  <dd className="font-medium text-ink tabular">
                    {fmtDayMonth(cur.t)} {fmtTime(cur.t)}–{fmtTime(cur.t + STEP)}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-3">Kp</dt>
                  <dd>
                    <KpValue kp={cur.kp} />
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-3">Solar-wind speed</dt>
                  <dd className="font-medium text-ink tabular">{fmtNum(cur.wind, 0, "km/s")}</dd>
                </div>
                <div>
                  <dt className="text-ink-3">Bz (magnetic field)</dt>
                  <dd className="font-medium text-ink tabular">
                    {fmtSigned(cur.bz, 1, "nT")}
                    {cur.bz !== null && <span className="ml-1 font-normal text-ink-3">{cur.bz < 0 ? "south" : "north"}</span>}
                  </dd>
                </div>
              </dl>
            )}

            <div className="mt-3">
              <ReplayCharts rows={rows} pos={pos} runSpan={[runStart(run), runEnd(run)]} onSeek={(i) => seek(i + 0.5)} />
            </div>
            <TableToggle label="replay window">
              <DataTable
                head={["Period start (UTC)", "Kp", "Wind km/s", "Bz nT"]}
                rows={rows.map((r) => [fmtDateTime(r.t), `${fmtKp(r.kp)} · ${kpBand(r.kp).short}`, fmtNum(r.wind, 0), fmtSigned(r.bz, 1)])}
              />
            </TableToggle>
          </Panel>
        ) : (
          <Panel className="xl:col-span-7" title="Replay">
            <p className="text-[13px] text-ink-2">No storm periods in the chosen period. Widen it to replay a storm.</p>
          </Panel>
        )}
      </div>

      {run && compareRun && <ComparePanel runs={[run, compareRun]} stats={stats} all={fullIntervals} onClear={() => setCompareKey("none")} />}
    </div>
  );
}

// ---------------------------------------------------------------- comparison
function ComparePanel({ runs, stats, all, onClear }: { runs: StormRun[]; stats: Map<string, RunStats>; all: Interval[]; onClear: () => void }) {
  const PAD = 12 * HOUR;
  const windows = runs.map((r) => sliceTime(all, runStart(r) - PAD, runStart(r) + r.observed_hours * HOUR + PAD));
  const span = Math.max(...runs.map((r) => r.observed_hours * HOUR + 2 * PAD), 1);

  // Shared scales so the two columns compare directly.
  const winds = windows.flat().map((r) => r.wind).filter((v): v is number => v !== null);
  const windDomain: [number, number] = [Math.floor((Math.min(...winds, 400) - 30) / 50) * 50, Math.ceil((Math.max(...winds, 500) + 30) / 50) * 50];
  const bzs = windows.flat().map((r) => r.bz).filter((v): v is number => v !== null);
  const bzLimit = Math.max(5, Math.ceil(Math.max(...bzs.map(Math.abs), 1) / 5) * 5);

  const spec: { label: string; get: (r: StormRun, s: RunStats) => string; num: (r: StormRun, s: RunStats) => number | null; better: "max" | "min" }[] = [
    { label: "Peak Kp", get: (r) => `${fmtKp(r.peak_kp)} · ${kpBand(r.peak_kp).short}`, num: (r) => r.peak_kp, better: "max" },
    { label: "Duration", get: (r) => `${r.observed_hours} hours`, num: (r) => r.observed_hours, better: "max" },
    { label: "Median wind speed", get: (_, s) => fmtNum(s.medianWind, 0, "km/s"), num: (_, s) => s.medianWind, better: "max" },
    { label: "Fastest wind", get: (_, s) => fmtNum(s.maxWind, 0, "km/s"), num: (_, s) => s.maxWind, better: "max" },
    { label: "Most southward Bz", get: (_, s) => fmtSigned(s.minBz, 1, "nT"), num: (_, s) => s.minBz, better: "min" },
    { label: "Missing wind / Bz periods", get: (_, s) => `${s.missingWind} / ${s.missingBz}`, num: () => null, better: "max" },
  ];

  return (
    <Panel
      title="Side-by-side comparison"
      subtitle="Both storms share every axis and start at the same point, so heights and lengths compare directly. Bold marks the more extreme value."
      actions={
        <Button variant="ghost" size="sm" onClick={onClear}>
          Close comparison
        </Button>
      }
      footer={<DataTag kind="observed" />}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {runs.map((r, i) => {
          const s = stats.get(runKey(r));
          const other = runs[1 - i];
          const so = stats.get(runKey(other));
          if (!s || !so) return null;
          const t0 = runStart(r) - PAD;
          return (
            <div key={runKey(r)} className="min-w-0 rounded-md border border-line p-3">
              <div className="text-[13px] font-semibold text-ink">
                {i === 0 ? "Selected" : "Compared"}: {fmtDate(r.start_utc)}
              </div>
              <div className="text-[12px] text-ink-3 tabular">
                {fmtDateTime(r.start_utc)} → {fmtDateTime(r.end_exclusive_utc)}
              </div>
              <dl className="mt-3 divide-y divide-line text-[12.5px]">
                {spec.map((row) => {
                  const a = row.num(r, s);
                  const b = row.num(other, so);
                  const wins = a !== null && b !== null && (row.better === "max" ? a > b : a < b);
                  return (
                    <div key={row.label} className="flex items-center justify-between gap-3 py-1.5">
                      <dt className="text-ink-3">{row.label}</dt>
                      <dd className={cx("tabular", wins ? "font-semibold text-ink" : "text-ink-2")}>
                        {row.get(r, s)}
                        {wins && <span className="sr-only"> (more extreme)</span>}
                      </dd>
                    </div>
                  );
                })}
              </dl>
              <div className="mt-3">
                <ReplayCharts
                  rows={windows[i]}
                  pos={0}
                  runSpan={[runStart(r), runStart(r) + r.observed_hours * HOUR]}
                  onSeek={() => {}}
                  windDomain={windDomain}
                  bzLimit={bzLimit}
                  compact
                  showPlayhead={false}
                  xDomain={[t0, t0 + Math.ceil(span / STEP) * STEP]}
                />
                <div className="mt-1 text-[11px] text-ink-3">Top to bottom: Kp, wind speed (km/s), Bz (nT). Hours from 12 h before the storm starts.</div>
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
