// One Kp colour scale for the whole site: 7 bands of "semantic heat".
// Validated with the dataviz palette checker on the navy surface (#0b1122):
// worst adjacent CVD dE 10.1 (target 8), normal-vision dE 16.0 (floor 15), all >= 3:1.
// Colour is never the only channel: every use also carries a number or band label.

export interface KpBand {
  id: "quiet" | "unsettled" | "active" | "g1" | "g2" | "g3" | "g4";
  label: string;
  short: string;
  range: string;
  min: number; // inclusive
  color: string;
  /** Text colour for a label placed inside a filled tile of this band. */
  onColor: string;
}

export const KP_BANDS: KpBand[] = [
  { id: "quiet", label: "Quiet", short: "Quiet", range: "Kp 0–2", min: 0, color: "#00a99c", onColor: "#0b0b0b" },
  { id: "unsettled", label: "Unsettled", short: "Unsettled", range: "Kp 3", min: 3, color: "#37b600", onColor: "#0b0b0b" },
  { id: "active", label: "Active", short: "Active", range: "Kp 4", min: 4, color: "#e7e800", onColor: "#0b0b0b" },
  { id: "g1", label: "G1 minor storm", short: "G1", range: "Kp 5", min: 5, color: "#fea92f", onColor: "#0b0b0b" },
  { id: "g2", label: "G2 moderate storm", short: "G2", range: "Kp 6", min: 6, color: "#fa5d36", onColor: "#0b0b0b" },
  { id: "g3", label: "G3 strong storm", short: "G3", range: "Kp 7", min: 7, color: "#c9002e", onColor: "#ffffff" },
  { id: "g4", label: "G4–G5 severe or extreme storm", short: "G4+", range: "Kp 8–9", min: 8, color: "#c740c0", onColor: "#ffffff" },
];

/** Kp >= 5 is storm level, matching the backend. 4.667 (5−) is not a storm interval. */
export const STORM_KP = 5;

const EPS = 1e-6;

export function kpBandIndex(kp: number): number {
  for (let i = KP_BANDS.length - 1; i >= 0; i--) if (kp + EPS >= KP_BANDS[i].min) return i;
  return 0;
}

export function kpBand(kp: number): KpBand {
  return KP_BANDS[kpBandIndex(kp)];
}

export function kpColor(kp: number): string {
  return kpBand(kp).color;
}

/** NOAA G-scale level (0 = below storm level). G4 includes 9−, matching NOAA. */
export function gLevel(kp: number): 0 | 1 | 2 | 3 | 4 | 5 {
  if (kp + EPS >= 9) return 5;
  if (kp + EPS >= 8) return 4;
  if (kp + EPS >= 7) return 3;
  if (kp + EPS >= 6) return 2;
  if (kp + EPS >= 5) return 1;
  return 0;
}

/** GFZ/NOAA thirds notation: 2.667 -> "3−", 2.333 -> "2+", 3 -> "3o". */
export function kpThirds(kp: number): string {
  const n = Math.round(kp * 3);
  const whole = Math.round(n / 3);
  const rem = n - whole * 3;
  return `${whole}${rem < 0 ? "−" : rem > 0 ? "+" : "o"}`;
}

export function fmtKp(kp: number | null | undefined, digits = 2): string {
  if (kp === null || kp === undefined || Number.isNaN(kp)) return "—";
  return kp.toFixed(digits);
}

// ---- Smooth version of the same scale (for the aurora ring and gradients) ----

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

// Anchors sit at the centre of each band, so the smooth scale agrees with the bands.
const ANCHORS: [number, [number, number, number]][] = [
  [0, hexToRgb(KP_BANDS[0].color)],
  [2.5, hexToRgb(KP_BANDS[0].color)],
  [3.5, hexToRgb(KP_BANDS[1].color)],
  [4.5, hexToRgb(KP_BANDS[2].color)],
  [5.5, hexToRgb(KP_BANDS[3].color)],
  [6.5, hexToRgb(KP_BANDS[4].color)],
  [7.5, hexToRgb(KP_BANDS[5].color)],
  [8.5, hexToRgb(KP_BANDS[6].color)],
  [9, hexToRgb(KP_BANDS[6].color)],
];

/** RGB in 0..1 for WebGL, interpolated between band centres. */
export function kpRgbSmooth(kp: number): [number, number, number] {
  const k = Math.min(9, Math.max(0, kp));
  for (let i = 1; i < ANCHORS.length; i++) {
    const [k1, c1] = ANCHORS[i];
    if (k <= k1) {
      const [k0, c0] = ANCHORS[i - 1];
      const t = k1 === k0 ? 0 : (k - k0) / (k1 - k0);
      return [0, 1, 2].map((j) => (c0[j] + (c1[j] - c0[j]) * t) / 255) as [number, number, number];
    }
  }
  return ANCHORS[ANCHORS.length - 1][1].map((v) => v / 255) as [number, number, number];
}

/** Gradient stops (offset 0..1 along Kp 0..9) with hard edges at band boundaries. */
export function kpGradientStops(): { offset: number; color: string }[] {
  const stops: { offset: number; color: string }[] = [];
  KP_BANDS.forEach((band, i) => {
    const lo = band.min / 9;
    const hi = (KP_BANDS[i + 1]?.min ?? 9) / 9;
    stops.push({ offset: lo, color: band.color }, { offset: hi, color: band.color });
  });
  return stops;
}

// ---- "What does this mean?" ----

export type ImpactTopic = "satellites" | "power" | "radio";

export const IMPACT_TOPICS: { id: ImpactTopic; label: string }[] = [
  { id: "satellites", label: "Satellites" },
  { id: "power", label: "Power grids" },
  { id: "radio", label: "Radio & navigation" },
];

interface ImpactLevel {
  title: string;
  satellites: string;
  power: string;
  radio: string;
}

// Paraphrased from the NOAA SWPC Space Weather Scales (geomagnetic storms, G1–G5).
const IMPACTS: Record<0 | 1 | 2 | 3 | 4 | 5, ImpactLevel> = {
  0: {
    title: "Below storm level",
    satellites: "Below NOAA's G1 threshold (Kp 5). The NOAA scale lists no geomagnetic effects on spacecraft at this level.",
    power: "Below NOAA's G1 threshold (Kp 5). The NOAA scale lists no geomagnetic effects on power systems at this level.",
    radio: "Below NOAA's G1 threshold (Kp 5). The NOAA scale lists no geomagnetic effects on radio or navigation at this level.",
  },
  1: {
    title: "G1 · Minor storm",
    satellites: "Minor impact on satellite operations is possible.",
    power: "Weak power-grid fluctuations can occur.",
    radio: "NOAA lists no radio impacts at G1. Aurora is commonly visible at high latitudes.",
  },
  2: {
    title: "G2 · Moderate storm",
    satellites: "Ground control may need to correct spacecraft orientation; changes in atmospheric drag can affect orbit predictions.",
    power: "High-latitude power systems may see voltage alarms; long-duration storms may damage transformers.",
    radio: "High-frequency (HF) radio propagation can fade at higher latitudes.",
  },
  3: {
    title: "G3 · Strong storm",
    satellites: "Surface charging may occur on satellite components; drag may increase on low-Earth-orbit satellites and orientation corrections may be needed.",
    power: "Voltage corrections may be required; some protection devices may trigger false alarms.",
    radio: "Intermittent satellite-navigation and low-frequency radio-navigation problems may occur; HF radio may be intermittent.",
  },
  4: {
    title: "G4 · Severe storm",
    satellites: "Spacecraft may experience surface charging and tracking problems; orientation corrections may be needed.",
    power: "Widespread voltage-control problems are possible; some protective systems may mistakenly trip key assets off the grid.",
    radio: "HF radio propagation becomes sporadic; satellite navigation can be degraded for hours; low-frequency radio navigation is disrupted.",
  },
  5: {
    title: "G5 · Extreme storm",
    satellites: "Extensive surface charging and problems with orientation, uplink/downlink and tracking are possible.",
    power: "Widespread voltage-control and protective-system problems; some grids may collapse or black out, and transformers may be damaged.",
    radio: "HF radio may be impossible in many areas for one to two days; satellite navigation may be degraded for days.",
  },
};

export function impactFor(kp: number, topic: ImpactTopic): { title: string; text: string } {
  const level = IMPACTS[gLevel(kp)];
  return { title: level.title, text: level[topic] };
}

export const NOAA_SCALES_URL = "https://www.swpc.noaa.gov/noaa-scales-explanation";
