"use client";

import { use } from "react";
import { browser } from "react-dom";
import { DashboardProvider, TABS, useDashboard } from "@/components/state";
import Header from "@/components/Header";
import LiveView from "@/components/live/LiveView";
import PastYearView from "@/components/history/PastYearView";
import MethodsView from "@/components/methods/MethodsView";

function Shell() {
  const { tab } = useDashboard();
  const views = { live: <LiveView />, history: <PastYearView />, methods: <MethodsView /> };
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-ink focus:px-3 focus:py-2 focus:text-[#0a0e1a]"
      >
        Skip to content
      </a>
      <Header />
      <main id="main" className="mx-auto max-w-[1400px] px-4 pb-14 pt-5 sm:px-6">
        {/* Views stay mounted so filters and selections survive switching tabs; hidden ones pause their animation. */}
        {TABS.map((t) => (
          <div key={t.id} role="tabpanel" id={`panel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={t.id !== tab}>
            {views[t.id]}
          </div>
        ))}
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-2 px-4 py-5 text-[12px] text-ink-3 sm:px-6">
          <span>Big Data Visualisation · CW2 · Space weather dashboard</span>
          <span>Data: GFZ Potsdam (Kp), NASA SPDF OMNI2 (solar wind), NOAA SWPC (live Kp and aurora forecast)</span>
        </div>
      </footer>
    </>
  );
}

export default function Dashboard() {
  use(browser("The dashboard renders in the browser: WebGL globe, live clock and polling."));
  return (
    <DashboardProvider>
      <Shell />
    </DashboardProvider>
  );
}
