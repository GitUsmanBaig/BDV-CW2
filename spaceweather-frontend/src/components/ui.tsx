"use client";

import { useId, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { KP_BANDS, STORM_KP, kpBand, kpThirds, fmtKp } from "@/lib/kp";

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

// ---------------------------------------------------------------- layout

/** Opens each tab: what kind of data it holds, the question it answers, and a short explanation. */
export function PageIntro({ badge, context, title, highlight, children }: { badge: string; context: string; title: string; highlight: string; children: ReactNode }) {
  return (
    <div className="pb-4">
      <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-1 pl-1.5 pr-3.5 text-[12.5px] text-ink-2">
        <span className="shrink-0 rounded-full bg-accent/[0.16] px-2 py-0.5 text-[11.5px] font-semibold text-accent">{badge}</span>
        <span className="min-w-0 truncate">{context}</span>
      </div>
      <h1 className="mt-4 text-balance text-[clamp(1.75rem,3.6vw,2.75rem)] font-semibold leading-[1.1] tracking-[-0.035em] text-ink">
        {title} <span className="text-sky-gradient">{highlight}</span>
      </h1>
      <p className="mt-3 max-w-3xl text-[14.5px] leading-relaxed text-ink-2">{children}</p>
    </div>
  );
}

/** The one card used for every chart and table: title, optional subtitle and actions, body, source footer. */
export function Panel({
  title,
  subtitle,
  actions,
  footer,
  children,
  className,
  bodyClassName,
  id,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  const hid = useId();
  return (
    <section id={id} aria-labelledby={title ? hid : undefined} className={cx("card flex min-w-0 flex-col border border-line bg-surface", className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 pt-4">
          <div className="min-w-0">
            {title && (
              <h2 id={hid} className="text-[14px] font-semibold leading-snug text-ink">
                {title}
              </h2>
            )}
            {subtitle && <p className="mt-0.5 text-[12.5px] leading-snug text-ink-3">{subtitle}</p>}
          </div>
          {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx("min-w-0 flex-1 p-4", bodyClassName)}>{children}</div>
      {footer && <footer className="border-t border-line px-4 py-2.5 text-[11.5px] leading-snug text-ink-3">{footer}</footer>}
    </section>
  );
}

/** A headline number. Label above, value, one line of plain-language context below. */
export function Kpi({ label, value, sub, swatch }: { label: ReactNode; value: ReactNode; sub?: ReactNode; swatch?: string }) {
  return (
    <div className="card min-w-0 border border-line bg-surface px-4 py-3.5">
      <div className="text-[12.5px] text-ink-3">{label}</div>
      <div className="mt-1 flex items-center gap-2 text-[26px] font-semibold leading-tight tracking-tight text-ink tabular">
        {swatch && <span className="h-3 w-3 shrink-0 rounded-[3px]" style={{ background: swatch }} aria-hidden />}
        <span className="min-w-0 truncate">{value}</span>
      </div>
      {sub && <div className="mt-1 text-[12.5px] leading-snug text-ink-2">{sub}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- controls

type Variant = "primary" | "secondary" | "ghost";

export function buttonClass(variant: Variant = "secondary", size: "sm" | "md" = "md") {
  return cx(
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors disabled:pointer-events-none disabled:opacity-40",
    size === "sm" ? "h-7 px-2.5 text-[12.5px]" : "h-8 px-3 text-[13px]",
    variant === "primary" && "bg-accent text-[#0a0e1a] hover:bg-[#a9c7ff]",
    variant === "secondary" && "border border-line-strong bg-surface-2 text-ink hover:border-[#4a5884] hover:bg-[#1d2642]",
    variant === "ghost" && "text-ink-2 hover:bg-surface-2 hover:text-ink",
  );
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" }) {
  return <button type="button" {...rest} className={cx(buttonClass(variant, size), className)} />;
}

/** Connected button group for 2–4 mutually exclusive choices. The active choice is inverted. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = "md",
}: {
  options: { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-md border border-line-strong">
      {options.map((o, i) => {
        const active = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.id)}
            className={cx(
              "whitespace-nowrap transition-colors",
              size === "sm" ? "h-7 px-2.5 text-[12.5px]" : "h-8 px-3 text-[13px]",
              i > 0 && "border-l border-line-strong",
              active ? "bg-ink font-medium text-[#0a0e1a]" : "bg-surface-2 text-ink-2 hover:text-ink",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Native select with a visible label. */
export function Select<T extends string>({
  label,
  value,
  onChange,
  options,
  hideLabel = false,
  id,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { id: T; label: string }[];
  hideLabel?: boolean;
  id?: string;
}) {
  const auto = useId();
  const sid = id ?? auto;
  return (
    <div className="inline-flex items-center gap-2">
      <label htmlFor={sid} className={cx("text-[12.5px] text-ink-3", hideLabel && "sr-only")}>
        {label}
      </label>
      <select
        id={sid}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="h-8 max-w-full rounded-md border border-line-strong bg-surface-2 pl-2.5 pr-7 text-[13px] text-ink hover:border-[#4a5884]"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

// ---------------------------------------------------------------- data labels

/** Says what kind of data a panel shows. Plain text in the panel footer. */
export function DataTag({ kind, short = false }: { kind: "observed" | "live" | "estimate" | "forecast" | "outlook" | "noaa" | "model" | "illustration"; short?: boolean }) {
  const map = {
    observed: { text: "Observed data · GFZ Potsdam (Kp), NASA OMNI (solar wind)", short: "Observed", color: "#a3aec7" },
    live: { text: "Live measurements · NOAA SWPC", short: "Live measurement", color: "var(--status-good)" },
    estimate: { text: "Live estimate · NOAA SWPC", short: "Live estimate", color: "var(--status-good)" },
    forecast: { text: "Model forecast · NOAA OVATION", short: "Model forecast", color: "var(--accent)" },
    outlook: { text: "Experimental live prediction by our model · not an official warning", short: "Live prediction", color: "var(--model)" },
    noaa: { text: "Official forecast · NOAA SWPC", short: "Official forecast", color: "var(--actual)" },
    model: { text: "Model prediction, tested on past data · not a live forecast", short: "Model prediction", color: "var(--model)" },
    illustration: { text: "Illustration, not a forecast", short: "Illustration", color: "#7d88a3" },
  } as const;
  const m = map[kind];
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: m.color }} aria-hidden />
      {short ? m.short : m.text}
    </span>
  );
}

export function KpSwatch({ kp, size = 10 }: { kp: number; size?: number }) {
  return <span className="inline-block shrink-0 rounded-[3px]" style={{ width: size, height: size, background: kpBand(kp).color }} aria-hidden />;
}

/** Kp value with its band, e.g. "8.67 (9−) · G4+". */
export function KpValue({ kp, showBand = true }: { kp: number; showBand?: boolean }) {
  const b = kpBand(kp);
  return (
    <span className="inline-flex items-center gap-1.5 tabular">
      <KpSwatch kp={kp} />
      <span className="font-semibold text-ink">{fmtKp(kp)}</span>
      <span className="text-ink-3">({kpThirds(kp)})</span>
      {showBand && <span className="text-ink-2">· {b.short}</span>}
    </span>
  );
}

/** The one legend for the one Kp scale. Optionally interactive (show/hide bands). */
export function KpLegend({ hidden, onToggle }: { hidden?: Set<string>; onToggle?: (id: string) => void }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1.5" aria-label="Kp colour scale">
      {KP_BANDS.map((b) => {
        const off = hidden?.has(b.id);
        const body = (
          <>
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
              style={off ? { boxShadow: `inset 0 0 0 1.5px ${b.color}` } : { background: b.color }}
              aria-hidden
            />
            <span className={cx("whitespace-nowrap", off ? "text-ink-3" : "text-ink-2")}>
              {b.short} <span className="text-ink-3">{b.range.replace("Kp ", "")}</span>
            </span>
          </>
        );
        return (
          <li key={b.id}>
            {onToggle ? (
              <button
                type="button"
                onClick={() => onToggle(b.id)}
                aria-pressed={!off}
                title={off ? `Show ${b.label}` : `Hide ${b.label}`}
                className="inline-flex items-center gap-1.5 rounded px-1 py-0.5 text-[12px] hover:bg-surface-2"
              >
                {body}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[12px]">{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The Kp scale as a ruler, so a newcomer can see where a value sits: calm on the left,
 * storms (Kp 5 and above) on the right.
 */
export function KpScaleBar({ kp, label = "Now" }: { kp: number | null; label?: string }) {
  const pct = (v: number) => `${(Math.min(9, Math.max(0, v)) / 9) * 100}%`;
  return (
    <div className="select-none" role="img" aria-label={kp === null ? "Kp scale 0 to 9; no current value" : `Kp scale 0 to 9; ${label.toLowerCase()} ${fmtKp(kp)}, ${kpBand(kp).label}`}>
      <div className="relative h-7">
        {kp !== null && (
          <div className="absolute bottom-0 -translate-x-1/2 text-center" style={{ left: pct(kp) }}>
            <div className="whitespace-nowrap text-[11.5px] font-semibold text-ink tabular">
              {label} {fmtKp(kp)}
            </div>
            <div className="mx-auto h-1.5 w-px bg-ink" />
          </div>
        )}
      </div>
      <div className="flex h-2.5 gap-[2px] overflow-hidden rounded-[3px]">
        {KP_BANDS.map((b, i) => {
          const hi = KP_BANDS[i + 1]?.min ?? 9;
          return <div key={b.id} style={{ flexGrow: hi - b.min, background: b.color }} title={`${b.label} (${b.range})`} />;
        })}
      </div>
      <div className="relative mt-1 h-4 text-[10.5px] text-ink-3 tabular">
        {[0, 3, 4, 5, 6, 7, 8, 9].map((v) => (
          <span key={v} className="absolute -translate-x-1/2" style={{ left: pct(v) }}>
            {v}
          </span>
        ))}
      </div>
      <div className="mt-0.5 flex text-[11.5px]">
        <span className="text-ink-3" style={{ width: pct(STORM_KP) }}>
          Below storm level
        </span>
        <span className="border-l border-ink-3 pl-1.5 text-ink-2">Storm (G1–G5)</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- tables & tooltips

/** Every chart has a table twin, so no value is hidden behind hover or colour. */
export function TableToggle({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        className="inline-flex items-center gap-1.5 rounded text-left text-[12.5px] text-ink-2 hover:text-ink"
      >
        <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden className={cx("shrink-0 transition-transform", open && "rotate-90")}>
          <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>
          {open ? "Hide" : "Show"} data table <span className="text-ink-3">· {label}</span>
        </span>
      </button>
      {open && (
        <div id={id} className="scroll-thin mt-2 max-h-72 overflow-auto rounded-md border border-line">
          {children}
        </div>
      )}
    </div>
  );
}

export function DataTable({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <table className="w-full border-collapse text-left text-[12.5px] tabular">
      <thead className="sticky top-0 bg-surface-2">
        <tr>
          {head.map((h) => (
            <th key={h} scope="col" className="border-b border-line px-3 py-2 font-medium text-ink-2">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j} className="border-b border-line/60 px-3 py-1.5 text-ink">
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Pointer-following tooltip. Values lead, labels follow. */
export function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const flip = x > width - 200;
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-20 min-w-[150px] rounded-md border border-line-strong bg-[#0d1222] px-3 py-2 text-[12px] shadow-lg"
      style={{ left: flip ? undefined : x + 14, right: flip ? width - x + 14 : undefined, top: Math.max(0, y - 10) }}
    >
      {children}
    </div>
  );
}

export function TooltipRow({ label, value, keyColor, keyShape = "line" }: { label: string; value: ReactNode; keyColor?: string; keyShape?: "line" | "box" }) {
  return (
    <div className="flex items-center justify-between gap-4 py-0.5">
      <span className="flex items-center gap-1.5 text-ink-3">
        {keyColor &&
          (keyShape === "line" ? (
            <span className="inline-block h-[2px] w-3 rounded" style={{ background: keyColor }} aria-hidden />
          ) : (
            <span className="inline-block h-2 w-2 rounded-[2px]" style={{ background: keyColor }} aria-hidden />
          ))}
        {label}
      </span>
      <span className="font-semibold text-ink tabular">{value}</span>
    </div>
  );
}

// ---------------------------------------------------------------- states

export function ErrorNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card flex flex-wrap items-start gap-3 border border-line border-l-[3px] border-l-crit bg-surface p-4">
      <div className="min-w-0 flex-1 text-[13px]">
        <div className="font-medium text-ink">{message}</div>
        <div className="mt-1 text-ink-2">
          Start the FastAPI backend (<code className="font-mono text-[12px]">uvicorn main:app --port 8000</code>) or check{" "}
          <code className="font-mono text-[12px]">BACKEND_URL</code>. Missing data is never drawn as zero.
        </div>
      </div>
      {onRetry && <Button onClick={onRetry}>Retry</Button>}
    </div>
  );
}

export function LoadingBlock({ height = 240, label = "Loading…" }: { height?: number; label?: string }) {
  return (
    <div className="flex items-center justify-center rounded-md bg-surface-2/50 text-[12.5px] text-ink-3 motion-safe:animate-pulse" style={{ height }}>
      {label}
    </div>
  );
}
