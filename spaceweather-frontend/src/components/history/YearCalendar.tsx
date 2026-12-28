"use client";

import { useMemo, useRef, useState } from "react";
import { STUDY_MONTHS } from "@/lib/derive";
import { fmtDate, fmtMonthKey, isoDay } from "@/lib/format";
import { fmtKp, kpBand, kpThirds } from "@/lib/kp";
import { useDashboard } from "@/components/state";
import { DataTable, KpLegend, TableToggle, Tooltip, TooltipRow, cx } from "@/components/ui";

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

export default function YearCalendar() {
  const { days, range, brushed, selectedDay, setSelectedDay } = useDashboard();
  const containerRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ day: string; x: number; y: number } | null>(null);
  const [width, setWidth] = useState(0);

  const brushedDays = useMemo(() => (brushed ? new Set([...brushed].map((t) => isoDay(t))) : null), [brushed]);

  function showTip(day: string, el: HTMLElement) {
    const c = containerRef.current;
    if (!c) return;
    const r = el.getBoundingClientRect();
    const cr = c.getBoundingClientRect();
    setWidth(cr.width);
    setHover({ day, x: r.left - cr.left + r.width / 2, y: r.bottom - cr.top + 14 });
  }

  const hv = hover ? days.get(hover.day) : undefined;
  const allDays = useMemo(() => [...days.values()], [days]);

  return (
    <div>
      <div ref={containerRef} className="relative" onPointerLeave={() => setHover(null)}>
        <div className="grid grid-cols-2 gap-x-5 gap-y-5 sm:grid-cols-3 md:grid-cols-4 2xl:grid-cols-6">
          {STUDY_MONTHS.map((key) => {
            const [y, m] = key.split("-").map(Number);
            const first = new Date(Date.UTC(y, m - 1, 1));
            const offset = (first.getUTCDay() + 6) % 7;
            const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
            return (
              <div key={key}>
                <div className="mb-1.5 text-[12px] font-medium text-ink-2">{fmtMonthKey(key)}</div>
                <div className="grid grid-cols-7 gap-[2px]" role="grid" aria-label={fmtMonthKey(key, true)}>
                  {WEEKDAYS.map((w, i) => (
                    <div key={i} className="pb-0.5 text-center text-[9px] text-ink-3" aria-hidden>
                      {w}
                    </div>
                  ))}
                  {Array.from({ length: offset }, (_, i) => (
                    <div key={`e${i}`} aria-hidden />
                  ))}
                  {Array.from({ length: count }, (_, i) => {
                    const day = `${key}-${String(i + 1).padStart(2, "0")}`;
                    const d = days.get(day);
                    if (!d) return <div key={day} className="aspect-square rounded-[3px] bg-white/[0.03]" />;
                    const band = kpBand(d.maxKp);
                    const inRange = day >= range.start && day <= range.end;
                    const isSel = day === selectedDay;
                    const isBrushed = brushedDays?.has(day);
                    return (
                      <button
                        key={day}
                        onClick={() => setSelectedDay(day === selectedDay ? null : day)}
                        onPointerEnter={(e) => showTip(day, e.currentTarget)}
                        onFocus={(e) => showTip(day, e.currentTarget)}
                        onBlur={() => setHover(null)}
                        aria-pressed={isSel}
                        aria-label={`${fmtDate(d.t)}: highest Kp ${fmtKp(d.maxKp)} (${kpThirds(d.maxKp)}), ${band.label}, ${d.stormIntervals} storm-level interval${d.stormIntervals === 1 ? "" : "s"}`}
                        className={cx(
                          "relative flex aspect-square items-center justify-center rounded-[2px] transition-opacity hover:z-10 hover:outline hover:outline-1 hover:outline-white focus-visible:z-10",
                          !inRange && "opacity-20",
                          brushedDays && !isBrushed && inRange && "opacity-35",
                        )}
                        style={{
                          background: band.color,
                          boxShadow: isSel
                            ? "0 0 0 2px var(--bg), 0 0 0 4px #ffffff"
                            : isBrushed
                              ? "0 0 0 2px var(--bg), 0 0 0 3.5px var(--accent)"
                              : undefined,
                        }}
                      >
                        {d.stormIntervals > 0 && <span className="h-[30%] w-[30%] rounded-full" style={{ background: band.onColor, opacity: 0.85 }} aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
        {hover && hv && (
          <Tooltip x={hover.x} y={hover.y} width={width}>
            <div className="mb-1 font-medium text-ink">{fmtDate(hv.t)}</div>
            <TooltipRow label="Highest Kp" value={`${fmtKp(hv.maxKp)} (${kpThirds(hv.maxKp)})`} keyColor={kpBand(hv.maxKp).color} keyShape="box" />
            <TooltipRow label="Band" value={kpBand(hv.maxKp).short} />
            <TooltipRow label="Storm-level intervals" value={`${hv.stormIntervals} of ${hv.intervals.length}`} />
            {(hv.missingWind > 0 || hv.missingBz > 0) && <TooltipRow label="Missing wind / Bz" value={`${hv.missingWind} / ${hv.missingBz}`} />}
          </Tooltip>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
        <KpLegend />
        <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-2">
          <span className="relative inline-flex h-3 w-3 items-center justify-center rounded-[2px]" style={{ background: "#fea92f" }} aria-hidden>
            <span className="h-1 w-1 rounded-full bg-black/80" />
          </span>
          Dot = storm that day
        </span>
        {brushedDays && (
          <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-2">
            <span className="h-3 w-3 rounded-[2px] ring-2 ring-accent" aria-hidden /> Ringed = has points selected in the solar-wind chart
          </span>
        )}
      </div>
      <p className="mt-2 text-[12px] text-ink-3">Each tile is one UTC day, coloured by its highest three-hour Kp. Days outside the chosen period are faded.</p>

      <TableToggle label="daily highest Kp">
        <DataTable
          head={["Date (UTC)", "Highest Kp", "Band", "Storm-level intervals", "Missing wind", "Missing Bz"]}
          rows={allDays.map((d) => [fmtDate(d.t), `${fmtKp(d.maxKp)} (${kpThirds(d.maxKp)})`, kpBand(d.maxKp).short, d.stormIntervals, d.missingWind, d.missingBz])}
        />
      </TableToggle>
    </div>
  );
}
