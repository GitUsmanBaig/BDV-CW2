// All times are UTC. Never convert through the visitor's local time zone.

const dateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const dateOnly = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const dayMonth = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
const timeOnly = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hour12: false });
const timeSec = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const monthYear = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });
const monthShort = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "short" });
const weekdayLong = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long" });

export const toMs = (v: string | number): number => (typeof v === "number" ? v : Date.parse(v));

export const fmtDateTime = (v: string | number) => `${dateTime.format(toMs(v))} UTC`;
export const fmtDate = (v: string | number) => dateOnly.format(toMs(v));
export const fmtDayMonth = (v: string | number) => dayMonth.format(toMs(v));
export const fmtTime = (v: string | number) => timeOnly.format(toMs(v));
export const fmtTimeSec = (v: string | number) => timeSec.format(toMs(v));
export const fmtMonthYear = (v: string | number) => monthYear.format(toMs(v));
export const fmtMonthShort = (v: string | number) => monthShort.format(toMs(v));
export const fmtWeekday = (v: string | number) => weekdayLong.format(toMs(v));

/** "2026-01" -> "Jan 2026" */
export function fmtMonthKey(key: string, long = false): string {
  const ms = Date.parse(`${key}-01T00:00:00Z`);
  return long ? monthYear.format(ms) : `${monthShort.format(ms)} ${key.slice(0, 4)}`;
}

/** YYYY-MM-DD for a UTC epoch ms. */
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function fmtAge(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)} s ago`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min ${Math.round(seconds % 60)} s ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${m % 60} min ago`;
  return `${Math.floor(h / 24)} days ago`;
}

export const fmtInt = (n: number) => n.toLocaleString("en-GB");
export const fmtPct = (n: number, digits = 1) => `${n.toFixed(digits)}%`;

export function fmtNum(n: number | null | undefined, digits = 0, unit = ""): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "no data";
  const s = n.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return unit ? `${s} ${unit}` : s;
}

/** Signed value with a real minus sign, e.g. "−4.2 nT". */
export function fmtSigned(n: number | null | undefined, digits = 1, unit = ""): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "no data";
  const abs = Math.abs(n).toFixed(digits);
  const s = n < 0 && Number(abs) !== 0 ? `−${abs}` : n > 0 && Number(abs) !== 0 ? `+${abs}` : abs;
  return unit ? `${s} ${unit}` : s;
}

export function fmtHours(h: number): string {
  return h === 1 ? "1 hour" : `${h} hours`;
}
