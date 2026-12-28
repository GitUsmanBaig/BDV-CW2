"use client";

import type { ReactNode } from "react";
import { STUDY, exportUrl, useQuality } from "@/lib/api";
import { NOAA_SCALES_URL } from "@/lib/kp";
import BrandMark from "@/components/BrandMark";
import { SOURCES, sourceUrl } from "@/components/methods/MethodsView";
import { TABS, useDashboard } from "@/components/state";

const LINK = "rounded text-left text-ink-2 transition-colors hover:text-ink";

function Column({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="text-[12.5px] font-semibold text-ink">{title}</h2>
      <ul className="mt-3 space-y-2 text-[13px]">{children}</ul>
    </div>
  );
}

export default function Footer() {
  const { setTab, revealStorms } = useDashboard();
  const { data: quality } = useQuality();
  return (
    <footer className="border-t border-line bg-[#080b15]">
      <div className="mx-auto max-w-[1400px] px-4 pb-6 pt-10 sm:px-6">
        <div className="grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1.2fr_1fr]">
          <div>
            <div className="flex items-center gap-2.5">
              <BrandMark size={26} />
              <span className="text-[15px] font-semibold tracking-[-0.025em] text-ink">
                space<span className="text-accent">weather</span>
              </span>
            </div>
            <p className="mt-3 max-w-xs text-[13px] leading-relaxed text-ink-3">Earth&apos;s geomagnetic activity, aurora and solar wind in one place. All times are UTC.</p>
          </div>
          <Column title="Dashboard">
            {TABS.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => setTab(t.id)} className={LINK}>
                  {t.label}
                </button>
              </li>
            ))}
            <li>
              <button type="button" onClick={revealStorms} className={LINK}>
                Explore storms
              </button>
            </li>
          </Column>
          <Column title="Data sources">
            {SOURCES.map((s) => (
              <li key={s.name}>
                <a href={sourceUrl(quality, s)} target="_blank" rel="noreferrer" className={LINK}>
                  {s.name}
                </a>
              </li>
            ))}
          </Column>
          <Column title="Resources">
            <li>
              <a href={exportUrl(STUDY)} download className={LINK}>
                Full-year CSV
              </a>
            </li>
            <li>
              <a href={NOAA_SCALES_URL} target="_blank" rel="noreferrer" className={LINK}>
                NOAA storm scales
              </a>
            </li>
          </Column>
        </div>
        <div className="mt-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-line pt-5 text-[12px] text-ink-3">
          <span>Big Data Visualisation · CW2 · Space weather dashboard</span>
          <button type="button" onClick={() => window.scrollTo({ top: 0 })} className="inline-flex items-center gap-1.5 rounded transition-colors hover:text-ink">
            Back to top
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden>
              <path d="M6 10.5v-9M2.5 5 6 1.5 9.5 5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </div>
    </footer>
  );
}
