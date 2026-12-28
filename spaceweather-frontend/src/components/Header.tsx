"use client";

import { useEffect, useRef, useState } from "react";
import { fmtKp, kpBand } from "@/lib/kp";
import { fmtTime } from "@/lib/format";
import { useScrolledPast } from "@/lib/hooks";
import type { LiveStatus } from "@/lib/live";
import BrandMark from "@/components/BrandMark";
import { TABS, useDashboard, type TabId } from "@/components/state";
import { useLiveStatus } from "@/components/live/useLiveData";
import { cx } from "@/components/ui";

/** Live / Old data / Unavailable, with the current Kp. Visible from every tab. */
function LiveChip({ status, compact }: { status: LiveStatus; compact: boolean }) {
  const color = { live: "var(--status-good)", old: "var(--status-warn)", unavailable: "var(--status-crit)", loading: "var(--ink-3)" }[status.kind];
  return (
    <div className="flex h-8 items-center gap-2 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.04] px-3 text-[12.5px]" aria-live="polite">
      <span className={cx("h-2 w-2 shrink-0 rounded-full", status.kind === "live" && "live-dot")} style={{ background: color }} aria-hidden />
      <span className="font-medium text-ink">{status.label}</span>
      {status.kp !== null && (
        <span className="hidden items-center gap-1.5 text-ink-2 tabular sm:inline-flex">
          <span className="h-2 w-2 rounded-[2px]" style={{ background: kpBand(status.kp).color }} aria-hidden />
          Kp {fmtKp(status.kp)}
        </span>
      )}
      {status.observedAt && !compact && <span className="hidden text-ink-3 tabular xl:inline">{fmtTime(status.observedAt)} UTC</span>}
    </div>
  );
}

function ArrowIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden className="transition-transform duration-300 group-hover:translate-x-0.5">
      <path d="M2.5 8h10.5M9 3.5 13.5 8 9 12.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const CTA = "group inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-accent font-semibold text-[#0a0e1a] transition-all hover:bg-[#a9c7ff]";

export default function Header() {
  const { tab, setTab, revealStorms } = useDashboard();
  const { status } = useLiveStatus();
  const compact = useScrolledPast(40);
  const [open, setOpen] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  // The mobile menu closes on Escape or a tap anywhere else.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!headerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  function go(t: TabId) {
    setOpen(false);
    setTab(t);
  }

  function goStorms() {
    setOpen(false);
    revealStorms();
  }

  function onKey(e: React.KeyboardEvent, i: number) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + TABS.length) % TABS.length;
    setTab(TABS[next].id);
    refs.current[next]?.focus();
  }

  return (
    <header ref={headerRef} className="fixed inset-x-0 top-0 z-40 px-3 pt-3 sm:px-6">
      <nav
        aria-label="Main"
        className={cx(
          "mx-auto flex h-14 max-w-[1352px] items-center justify-between gap-3 rounded-full border pl-4 pr-2 backdrop-blur-xl backdrop-saturate-150",
          "transition-[max-width,box-shadow,background-color,border-color] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none",
          compact
            ? "border-white/[0.14] bg-[#0d1222]/85 shadow-[0_18px_48px_-18px_rgb(0_0_0/0.85)] lg:max-w-[920px] xl:max-w-[1040px]"
            : "border-white/10 bg-surface/65 shadow-[0_10px_36px_-24px_rgb(138_180_255/0.45)]",
        )}
      >
        <button type="button" onClick={() => go("live")} aria-label="Space weather: go to Live now" className="flex shrink-0 items-center gap-2.5 rounded-full">
          <BrandMark />
          <span className="text-[16px] font-semibold tracking-[-0.025em] text-ink max-[359px]:hidden">
            space<span className="text-accent">weather</span>
          </span>
        </button>

        <div role="tablist" aria-label="Dashboard views" className="hidden items-center lg:flex">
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
                onClick={() => go(t.id)}
                onKeyDown={(e) => onKey(e, i)}
                className={cx(
                  "whitespace-nowrap rounded-full py-2 text-[14px] font-medium transition-[padding,color,background-color] duration-500",
                  active ? "bg-accent/[0.14] text-accent" : "text-ink-2 hover:bg-white/[0.06] hover:text-ink",
                  compact ? "px-3" : "px-3.5",
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <LiveChip status={status} compact={compact} />
          <button type="button" onClick={goStorms} className={cx(CTA, "px-5 text-[14px] hover:-translate-y-px max-xl:hidden")}>
            Explore storms
            <ArrowIcon />
          </button>
          <button
            ref={toggleRef}
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={open ? "nav-menu" : undefined}
            aria-label={open ? "Close menu" : "Open menu"}
            className="flex h-10 w-10 items-center justify-center rounded-full text-ink lg:hidden"
          >
            <span className="relative block h-3 w-4" aria-hidden>
              <span className={cx("absolute left-0 top-0 h-[1.5px] w-full bg-current transition-transform duration-300", open && "translate-y-[5px] rotate-45")} />
              <span className={cx("absolute bottom-0 left-0 h-[1.5px] w-full bg-current transition-transform duration-300", open && "-translate-y-[5px] -rotate-45")} />
            </span>
          </button>
        </div>
      </nav>

      {open && (
        <div id="nav-menu" className="menu-in mt-2 rounded-3xl border border-white/10 bg-[#0d1222]/95 p-3 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.9)] backdrop-blur-xl lg:hidden">
          <ul>
            {TABS.map((t) => {
              const active = t.id === tab;
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => go(t.id)}
                    aria-current={active ? "page" : undefined}
                    className={cx("block w-full rounded-2xl px-4 py-3 text-left text-[16px] font-medium", active ? "bg-accent/[0.14] text-accent" : "text-ink hover:bg-white/[0.06]")}
                  >
                    {t.label}
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" onClick={goStorms} className={cx(CTA, "mt-2 w-full px-5 text-[15px]")}>
            Explore storms
            <ArrowIcon />
          </button>
        </div>
      )}
    </header>
  );
}
