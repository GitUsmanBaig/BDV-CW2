"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { STUDY, useHistory, type ApiError } from "@/lib/api";
import { dailyAggregates, parseRows, runKey, type DayAggregate } from "@/lib/derive";
import type { DateRange, HistoryResponse, Interval, StormRun } from "@/lib/types";

export type TabId = "live" | "history" | "methods";

export const TABS: { id: TabId; label: string; hash: string }[] = [
  { id: "live", label: "Live now", hash: "#live" },
  { id: "history", label: "Past 12 months", hash: "#past-year" },
  { id: "methods", label: "Data & methods", hash: "#methods" },
];

function tabFromHash(hash: string): TabId {
  return TABS.find((t) => t.hash === hash)?.id ?? "live";
}

interface StormSelection {
  key: string | null;
  autoplay: boolean;
  /** Changes on every request, so asking for the same storm again restarts it. */
  nonce: number;
}

interface DashboardState {
  tab: TabId;
  setTab: (t: TabId) => void;

  /** The study-window filter; scopes every historical view. */
  range: DateRange;
  setRange: (r: DateRange) => void;
  isFullYear: boolean;

  /** Full-year data (calendar, storm windows, live comparison). */
  full: HistoryResponse | undefined;
  fullIntervals: Interval[];
  days: Map<string, DayAggregate>;

  /** Data for the selected window (summary, runs, explorer). */
  filtered: HistoryResponse | undefined;
  filteredIntervals: Interval[];
  filteredLoading: boolean;
  error: ApiError | undefined;
  retry: () => void;

  /** Interval start times selected in the solar-wind explorer (null = none). */
  brushed: Set<number> | null;
  setBrushed: (s: Set<number> | null) => void;

  selectedDay: string | null;
  setSelectedDay: (d: string | null) => void;

  storm: StormSelection;
  selectStorm: (run: StormRun, opts?: { autoplay?: boolean; reveal?: boolean }) => void;
}

const Ctx = createContext<DashboardState | null>(null);

export function DashboardProvider({ children }: { children: ReactNode }) {
  const [tab, setTabState] = useState<TabId>(() => tabFromHash(window.location.hash));
  const [range, setRangeState] = useState<DateRange>(STUDY);
  const [brushed, setBrushed] = useState<Set<number> | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [storm, setStorm] = useState<StormSelection>({ key: null, autoplay: false, nonce: 0 });

  // Back/forward buttons and shared links move between tabs.
  useEffect(() => {
    const onHash = () => setTabState(tabFromHash(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const setTab = useCallback((t: TabId) => {
    setTabState(t);
    const hash = TABS.find((x) => x.id === t)?.hash ?? "#live";
    if (window.location.hash !== hash) window.history.pushState(null, "", hash);
    window.scrollTo({ top: 0 });
  }, []);

  const fullQ = useHistory(STUDY);
  const isFullYear = range.start === STUDY.start && range.end === STUDY.end;
  const rangeQ = useHistory(range);

  const fullIntervals = useMemo(() => (fullQ.data ? parseRows(fullQ.data.rows) : []), [fullQ.data]);
  const days = useMemo(() => dailyAggregates(fullIntervals), [fullIntervals]);
  const filtered = isFullYear ? fullQ.data : rangeQ.data;
  const filteredIntervals = useMemo(
    () => (isFullYear ? fullIntervals : filtered ? parseRows(filtered.rows) : []),
    [isFullYear, fullIntervals, filtered],
  );

  const setRange = useCallback((r: DateRange) => {
    setRangeState(r);
    setBrushed(null); // a selection made on another window would be misleading
  }, []);

  const selectStorm = useCallback(
    (run: StormRun, opts?: { autoplay?: boolean; reveal?: boolean }) => {
      setStorm((s) => ({ key: runKey(run), autoplay: !!opts?.autoplay, nonce: s.nonce + 1 }));
      if (opts?.reveal) {
        setTabState("history");
        if (window.location.hash !== "#past-year") window.history.pushState(null, "", "#past-year");
        // Wait for the tab to render before scrolling to the storms panel.
        window.setTimeout(() => document.getElementById("storms")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
      }
    },
    [],
  );

  const { mutate: mutateFull } = fullQ;
  const { mutate: mutateRange } = rangeQ;
  const retry = useCallback(() => {
    void mutateFull();
    void mutateRange();
  }, [mutateFull, mutateRange]);

  const value: DashboardState = {
    tab,
    setTab,
    range,
    setRange,
    isFullYear,
    full: fullQ.data,
    fullIntervals,
    days,
    filtered,
    filteredIntervals,
    filteredLoading: isFullYear ? fullQ.isLoading : rangeQ.isValidating,
    error: fullQ.error ?? rangeQ.error,
    retry,
    brushed,
    setBrushed,
    selectedDay,
    setSelectedDay,
    storm,
    selectStorm,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDashboard(): DashboardState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDashboard must be used inside DashboardProvider");
  return v;
}
