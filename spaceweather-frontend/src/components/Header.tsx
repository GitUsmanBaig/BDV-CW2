"use client";

import { useRef } from "react";
import { fmtKp, kpBand } from "@/lib/kp";
import { fmtTime } from "@/lib/format";
import type { LiveStatus } from "@/lib/live";
import { TABS, useDashboard } from "@/components/state";
import { useLiveStatus } from "@/components/live/useLiveData";
import { cx } from "@/components/ui";

function LiveIndicator({ status }: { status: LiveStatus }) {
  const color = { live: "var(--status-good)", old: "var(--status-warn)", unavailable: "var(--status-crit)", loading: "var(--ink-3)" }[status.kind];
  return (
    <div className="flex items-center gap-2 text-[12.5px]" aria-live="polite">
      <span className={cx("h-2 w-2 rounded-full", status.kind === "live" && "live-dot")} style={{ background: color }} aria-hidden />
      <span className="font-medium text-ink">{status.label}</span>
      {status.kp !== null && (
        <span className="hidden items-center gap-1.5 text-ink-2 sm:inline-flex">
          · <span className="h-2 w-2 rounded-[2px]" style={{ background: kpBand(status.kp).color }} aria-hidden />
          Kp {fmtKp(status.kp)}
        </span>
      )}
      {status.observedAt && <span className="hidden text-ink-3 md:inline">· {fmtTime(status.observedAt)} UTC</span>}
    </div>
  );
}

export default function Header() {
  const { tab, setTab } = useDashboard();
  const { status } = useLiveStatus();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKey(e: React.KeyboardEvent, i: number) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + TABS.length) % TABS.length;
    setTab(TABS[next].id);
    refs.current[next]?.focus();
  }

  return (
    <header className="z-40 border-b border-line bg-bg md:sticky md:top-0">
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-6 gap-y-1 px-4 pt-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <h1 className="text-[17px] font-semibold tracking-tight text-ink">Space weather dashboard</h1>
          <p className="text-[12.5px] text-ink-3">Earth&apos;s geomagnetic activity, aurora and solar wind · all times UTC</p>
        </div>
        <LiveIndicator status={status} />
      </div>
      <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
        <div role="tablist" aria-label="Dashboard views" className="scroll-thin -mb-px mt-1 flex gap-6 overflow-x-auto">
          {TABS.map((t, i) => {
            const active = t.id === tab;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                id={`tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`panel-${t.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => onKey(e, i)}
                className={cx(
                  "whitespace-nowrap border-b-2 py-2.5 text-[13.5px] transition-colors",
                  active ? "border-accent font-medium text-ink" : "border-transparent text-ink-2 hover:text-ink",
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>
    </header>
  );
}
