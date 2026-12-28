"use client";

import { use } from "react";
import { browser } from "react-dom";
import { DashboardProvider, TABS, useDashboard } from "@/components/state";
import Footer from "@/components/Footer";
import Header from "@/components/Header";
import LiveView from "@/components/live/LiveView";
import PastYearView from "@/components/history/PastYearView";
import ModelView from "@/components/model/ModelView";
import OutlookView from "@/components/outlook/OutlookView";
import MethodsView from "@/components/methods/MethodsView";

function Shell() {
  const { tab } = useDashboard();
  const views = { live: <LiveView />, outlook: <OutlookView />, history: <PastYearView />, model: <ModelView />, methods: <MethodsView /> };
  return (
    <div className="relative isolate">
      <div className="night-sky" aria-hidden />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-ink focus:px-3 focus:py-2 focus:text-[#0a0e1a]"
      >
        Skip to content
      </a>
      <Header />
      <main id="main" className="mx-auto max-w-[1400px] px-4 pb-16 pt-24 sm:px-6 sm:pt-28">
        {/* Views stay mounted so filters and selections survive switching tabs; hidden ones pause their animation. */}
        {TABS.map((t) => (
          <div key={t.id} role="tabpanel" id={`panel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={t.id !== tab} className="view-in">
            {views[t.id]}
          </div>
        ))}
      </main>
      <Footer />
    </div>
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
