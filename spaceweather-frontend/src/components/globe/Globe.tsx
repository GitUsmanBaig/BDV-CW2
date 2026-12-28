"use client";

import { Component, useEffect, useMemo, useRef, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { geoEquirectangular, geoPath } from "d3-geo";
import landTopo from "world-atlas/land-110m.json";
import { kpRgbSmooth, kpColor } from "@/lib/kp";
import { mulberry32 } from "@/lib/derive";
import { AURORA_FLOOR, AURORA_FULL, AURORA_GAMMA } from "@/lib/aurora";

export interface GlobeProps {
  /** Kp: colours the aurora and, without a NOAA map, sizes the illustrative ring. null hides the ring. */
  kp: number | null;
  /**
   * NOAA OVATION map as bytes (percent, 360 × 181, rows by latitude from -90°).
   * When given it replaces the illustrative Kp ring.
   */
  ovation?: Uint8Array | null;
  /** Draw the illustrative Kp ring when there is no NOAA map (default true). */
  ring?: boolean;
  /** Dim the aurora when the reading is old. */
  dim?: boolean;
  /** Accessible description of what the globe shows. */
  label?: string;
  /** Render loop on/off (pause when off-screen). */
  active?: boolean;
  reducedMotion?: boolean;
  /** Initial longitude facing the camera. */
  facingLon?: number;
}

const DEG = Math.PI / 180;
// Geomagnetic north pole (IGRF dipole, ~2025). The aurora ovals are centred on it.
const MAG_POLE = { lat: 80.8, lon: -72.6 };

function latLonToVec3(lat: number, lon: number, r = 1): THREE.Vector3 {
  const phi = (90 - lat) * DEG;
  const theta = (lon + 180) * DEG;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
}

// ---------------------------------------------------------------- land dots
function buildLandDots(count: number): { positions: Float32Array; rand: Float32Array } {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { positions: new Float32Array(), rand: new Float32Array() };
  const topo = landTopo as unknown as Topology<{ land: GeometryCollection }>;
  const land = feature(topo, topo.objects.land);
  const projection = geoEquirectangular().scale(w / (2 * Math.PI)).translate([w / 2, h / 2]);
  const path = geoPath(projection, ctx);
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  path(land);
  ctx.fill();
  const mask = ctx.getImageData(0, 0, w, h).data;

  const rng = mulberry32(7);
  const pos: number[] = [];
  const rnd: number[] = [];
  const golden = 180 * (3 - Math.sqrt(5)); // golden angle in degrees
  for (let i = 0; i < count; i++) {
    const lat = Math.asin(1 - (2 * (i + 0.5)) / count) / DEG;
    const lon = ((i * golden) % 360) - 180;
    const px = Math.min(w - 1, Math.floor(((lon + 180) / 360) * w));
    const py = Math.min(h - 1, Math.floor(((90 - lat) / 180) * h));
    if (mask[(py * w + px) * 4 + 3] > 120) {
      const v = latLonToVec3(lat, lon, 1.004);
      pos.push(v.x, v.y, v.z);
      rnd.push(rng());
    }
  }
  return { positions: new Float32Array(pos), rand: new Float32Array(rnd) };
}

const dotVertex = /* glsl */ `
  uniform float uSize;
  uniform float uPixelRatio;
  attribute float aRand;
  varying float vFacing;
  varying float vRand;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normalize(position));
    vFacing = dot(n, normalize(-mv.xyz));
    vRand = aRand;
    gl_PointSize = uSize * uPixelRatio * (0.7 + 0.6 * aRand) * (3.6 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;
const dotFragment = /* glsl */ `
  uniform vec3 uColor;
  varying float vFacing;
  varying float vRand;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float a = smoothstep(0.5, 0.1, d);
    float f = clamp(vFacing, 0.0, 1.0);
    float rim = pow(1.0 - f, 2.0);
    vec3 col = mix(uColor, vec3(0.78, 0.9, 1.0), rim * 0.55 + vRand * 0.12);
    gl_FragColor = vec4(col, a * (0.35 + 0.65 * f));
  }
`;

// ---------------------------------------------------------------- shaders: ocean & atmosphere
const oceanVertex = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vWorldN;
  void main() {
    vN = normalize(normalMatrix * normal);
    vWorldN = normalize(mat3(modelMatrix) * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const oceanFragment = /* glsl */ `
  uniform vec3 uSun;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vWorldN;
  void main() {
    float fres = pow(1.0 - max(dot(vN, vV), 0.0), 3.0);
    float lit = max(dot(vWorldN, normalize(uSun)), 0.0);
    vec3 base = vec3(0.015, 0.03, 0.075) + vec3(0.03, 0.06, 0.13) * lit;
    vec3 rim = vec3(0.2, 0.42, 0.95) * fres * 0.9;
    gl_FragColor = vec4(base + rim, 1.0);
  }
`;
const atmoVertex = /* glsl */ `
  varying vec3 vN;
  void main() {
    vN = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const atmoFragment = /* glsl */ `
  varying vec3 vN;
  void main() {
    float i = pow(max(0.68 - dot(vN, vec3(0.0, 0.0, 1.0)), 0.0), 2.6);
    gl_FragColor = vec4(0.32, 0.56, 1.0, 1.0) * i * 1.4;
  }
`;

// ---------------------------------------------------------------- aurora
// Geometry stores (across, phi, up); the vertex shader places it on the sphere so
// oval size, width and height tween smoothly from uniforms.
function buildAuroraGeometry(kind: "glow" | "curtain"): THREE.BufferGeometry {
  const segs = 256;
  const rows = kind === "glow" ? 12 : 10;
  const across: number[] = [];
  const phi: number[] = [];
  const up: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    for (let i = 0; i <= segs; i++) {
      phi.push((i / segs) * Math.PI * 2);
      if (kind === "glow") {
        across.push(t * 2 - 1);
        up.push(0);
      } else {
        across.push(0);
        up.push(t);
      }
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * (segs + 1) + i;
      const b = a + segs + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  const n = across.length;
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3)); // placed in shader
  g.setAttribute("aAcross", new THREE.BufferAttribute(new Float32Array(across), 1));
  g.setAttribute("aPhi", new THREE.BufferAttribute(new Float32Array(phi), 1));
  g.setAttribute("aUp", new THREE.BufferAttribute(new Float32Array(up), 1));
  g.setIndex(index);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.3);
  return g;
}

const auroraVertex = /* glsl */ `
  uniform float uColat;
  uniform float uWidth;
  uniform float uHeight;
  uniform float uTime;
  attribute float aAcross;
  attribute float aPhi;
  attribute float aUp;
  varying float vAcross;
  varying float vUp;
  varying float vPhi;
  void main() {
    vAcross = aAcross;
    vUp = aUp;
    vPhi = aPhi;
    float wobble = 0.018 * sin(aPhi * 3.0 + uTime * 0.25) + 0.01 * sin(aPhi * 7.0 - uTime * 0.4);
    float colat = uColat + aAcross * uWidth + wobble;
    float r = 1.012 + aUp * uHeight;
    vec3 p = vec3(sin(colat) * cos(aPhi), cos(colat), sin(colat) * sin(aPhi)) * r;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;
const auroraFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uTime;
  uniform float uCurtain;
  varying float vAcross;
  varying float vUp;
  varying float vPhi;
  void main() {
    float shimmer = 0.6 + 0.4 * sin(vPhi * 11.0 + uTime * 0.9) * sin(vPhi * 5.0 - uTime * 0.5);
    float a;
    if (uCurtain > 0.5) {
      float rays = 0.55 + 0.45 * sin(vPhi * 90.0 + uTime * 1.6 + sin(vPhi * 13.0) * 2.0);
      a = pow(1.0 - vUp, 1.6) * smoothstep(0.0, 0.12, vUp) * rays * shimmer * 0.75;
    } else {
      a = pow(1.0 - abs(vAcross), 2.2) * shimmer;
    }
    vec3 col = mix(uColor, vec3(1.0), 0.12 * (1.0 - vUp));
    // Additive blending multiplies by alpha once (SrcAlpha, One): don't premultiply here.
    gl_FragColor = vec4(col, clamp(a * uIntensity, 0.0, 1.0));
  }
`;

function auroraTargets(kp: number) {
  const k = Math.min(9, Math.max(0, kp));
  return {
    colat: (18 + 2.4 * k) * DEG, // oval centre moves equatorward as Kp rises
    width: (2.4 + 0.8 * k) * DEG,
    height: 0.035 + 0.013 * k,
    intensity: 0.7 + 0.045 * k,
  };
}

function makeUniforms(curtain: number) {
  return {
    uColat: { value: 0.35 },
    uWidth: { value: 0.05 },
    uHeight: { value: 0.04 },
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(0.2, 0.7, 0.4) },
    uIntensity: { value: 0 },
    uCurtain: { value: curtain },
  };
}

function Aurora({ kp, dim, reducedMotion }: { kp: number | null; dim?: boolean; reducedMotion?: boolean }) {
  const glowGeo = useMemo(() => buildAuroraGeometry("glow"), []);
  const curtainGeo = useMemo(() => buildAuroraGeometry("curtain"), []);
  const glowUniforms = useMemo(() => makeUniforms(0), []);
  const curtainUniforms = useMemo(() => makeUniforms(1), []);
  const north = useMemo(() => {
    const q = new THREE.Quaternion();
    q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), latLonToVec3(MAG_POLE.lat, MAG_POLE.lon).normalize());
    return q;
  }, []);
  const south = useMemo(() => {
    const q = new THREE.Quaternion();
    q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), latLonToVec3(-MAG_POLE.lat, MAG_POLE.lon + 180).normalize());
    return q;
  }, []);

  const mats = useRef<(THREE.ShaderMaterial | null)[]>([]);
  const state = useRef({ kp: kp ?? 0, intensity: 0, time: 0 });

  useFrame((_, delta) => {
    const s = state.current;
    const dt = Math.min(delta, 0.1);
    const ease = 1 - Math.exp(-dt * 2.2);
    if (kp !== null) s.kp += (kp - s.kp) * ease;
    const t = auroraTargets(s.kp);
    const targetI = kp === null ? 0 : t.intensity * (dim ? 0.5 : 1);
    s.intensity += (targetI - s.intensity) * ease;
    if (!reducedMotion) s.time += dt;
    const [r, g, b] = kpRgbSmooth(s.kp);
    for (const m of mats.current) {
      if (!m) continue;
      m.uniforms.uColat.value = t.colat;
      m.uniforms.uWidth.value = t.width;
      m.uniforms.uHeight.value = t.height;
      m.uniforms.uTime.value = s.time;
      m.uniforms.uIntensity.value = s.intensity;
      (m.uniforms.uColor.value as THREE.Color).setRGB(r, g, b);
    }
  });

  const material = (i: number, uniforms: ReturnType<typeof makeUniforms>) => (
    <shaderMaterial
      ref={(m) => {
        mats.current[i] = m;
      }}
      vertexShader={auroraVertex}
      fragmentShader={auroraFragment}
      uniforms={uniforms}
      transparent
      depthWrite={false}
      side={THREE.DoubleSide}
      blending={THREE.AdditiveBlending}
    />
  );

  return (
    <>
      {[north, south].map((q, k) => (
        <group key={k} quaternion={q}>
          <mesh geometry={glowGeo} renderOrder={2}>
            {material(k * 2, glowUniforms)}
          </mesh>
          <mesh geometry={curtainGeo} renderOrder={3}>
            {material(k * 2 + 1, curtainUniforms)}
          </mesh>
        </group>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- NOAA OVATION aurora map
// A shell just above the surface samples the 1° grid at each fragment's own
// latitude/longitude (the inverse of latLonToVec3), so the map lines up with the
// land dots exactly. The base shell is the data; the outer halo is decoration.
const GRID_W = 360;
const GRID_H = 181;

const ovationVertex = /* glsl */ `
  varying vec3 vPos;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vPos = position;
    vN = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const ovationFragment = /* glsl */ `
  uniform sampler2D uPrev;
  uniform sampler2D uNext;
  uniform float uMix;
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uFloor;
  uniform float uFull;
  uniform float uGamma;
  uniform float uHalo;
  uniform float uTime;
  varying vec3 vPos;
  varying vec3 vN;
  varying vec3 vV;

  // Light 5-tap smoothing so 1° cells read as a continuous glow, not squares.
  float percentAt(sampler2D t, vec2 uv) {
    vec2 px = vec2(0.7 / ${GRID_W}.0, 0.7 / ${GRID_H}.0);
    float c = texture2D(t, uv).r * 2.0;
    c += texture2D(t, uv + vec2(px.x, 0.0)).r + texture2D(t, uv - vec2(px.x, 0.0)).r;
    c += texture2D(t, uv + vec2(0.0, px.y)).r + texture2D(t, uv - vec2(0.0, px.y)).r;
    return c / 6.0 * 255.0;
  }

  void main() {
    vec3 p = normalize(vPos);
    float lat = degrees(asin(clamp(p.y, -1.0, 1.0)));
    float lon = mod(degrees(atan(p.z, -p.x)) - 180.0 + 720.0, 360.0);
    vec2 uv = vec2((lon + 0.5) / ${GRID_W}.0, (lat + 90.0 + 0.5) / ${GRID_H}.0);
    float percent = mix(percentAt(uPrev, uv), percentAt(uNext, uv), uMix);
    float b = pow(clamp((percent - uFloor) / (uFull - uFloor), 0.0, 1.0), uGamma);
    float facing = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
    float a = b * uIntensity * mix(1.5, 1.0, facing); // grazing views look through more aurora
    if (uHalo > 0.5) {
      float rays = 0.75 + 0.25 * sin(lon * 1.7 + uTime * 0.7) * sin(lon * 0.45 - uTime * 0.35);
      a *= 0.32 * rays;
    }
    vec3 col = mix(uColor, vec3(1.0), 0.18 * b);
    gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
  }
`;

function makeGridTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(GRID_W * GRID_H), GRID_W, GRID_H, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.wrapS = THREE.RepeatWrapping; // longitude wraps 359° → 0°
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

const NO_KP_COLOR = new THREE.Color("#a3aec7");

function OvationAurora({ grid, kp, dim, reducedMotion }: { grid: Uint8Array; kp: number | null; dim?: boolean; reducedMotion?: boolean }) {
  const shared = useMemo(() => {
    const prev = makeGridTexture();
    const next = makeGridTexture();
    const make = (halo: number) => ({
      uPrev: { value: prev },
      uNext: { value: next },
      uMix: { value: 1 },
      uColor: { value: new THREE.Color(0.2, 0.7, 0.6) },
      uIntensity: { value: 0 },
      uFloor: { value: AURORA_FLOOR },
      uFull: { value: AURORA_FULL },
      uGamma: { value: AURORA_GAMMA },
      uHalo: { value: halo },
      uTime: { value: 0 },
    });
    return { prev, next, base: make(0), halo: make(1) };
  }, []);
  useEffect(() => () => [shared.prev, shared.next].forEach((t) => t.dispose()), [shared]);

  const mats = useRef<(THREE.ShaderMaterial | null)[]>([]);
  const applied = useRef<Uint8Array | null>(null);
  const state = useRef({ mix: 1, intensity: 0, kp: kp ?? 0, time: 0 });

  useFrame((_, delta) => {
    const m0 = mats.current[0];
    if (!m0) return;
    const s = state.current;
    const dt = Math.min(delta, 0.1);
    const ease = 1 - Math.exp(-dt * 2.2);
    if (applied.current !== grid) {
      // New map: the shown one becomes "prev", the new one "next", then cross-fade.
      const prev = m0.uniforms.uPrev.value as THREE.DataTexture;
      const next = m0.uniforms.uNext.value as THREE.DataTexture;
      (prev.image.data as Uint8Array).set(next.image.data as Uint8Array);
      (next.image.data as Uint8Array).set(grid);
      prev.needsUpdate = true;
      next.needsUpdate = true;
      s.mix = applied.current === null || reducedMotion ? 1 : 0;
      applied.current = grid;
    }
    s.mix += (1 - s.mix) * (1 - Math.exp(-dt * 1.6));
    if (kp !== null) s.kp += (kp - s.kp) * ease;
    s.intensity += ((dim ? 0.5 : 1) - s.intensity) * ease;
    if (!reducedMotion) s.time += dt;
    const [r, g, b] = kpRgbSmooth(s.kp);
    for (const m of mats.current) {
      if (!m) continue;
      m.uniforms.uMix.value = s.mix;
      m.uniforms.uIntensity.value = s.intensity;
      m.uniforms.uTime.value = s.time;
      const c = m.uniforms.uColor.value as THREE.Color;
      if (kp === null) c.copy(NO_KP_COLOR);
      else c.setRGB(r, g, b);
    }
  });

  const material = (i: number, uniforms: typeof shared.base) => (
    <shaderMaterial
      ref={(m) => {
        mats.current[i] = m;
      }}
      vertexShader={ovationVertex}
      fragmentShader={ovationFragment}
      uniforms={uniforms}
      transparent
      depthWrite={false}
      blending={THREE.AdditiveBlending}
    />
  );

  return (
    <>
      <mesh renderOrder={2}>
        <sphereGeometry args={[1.012, 160, 120]} />
        {material(0, shared.base)}
      </mesh>
      <mesh renderOrder={3}>
        <sphereGeometry args={[1.04, 128, 96]} />
        {material(1, shared.halo)}
      </mesh>
    </>
  );
}

// ---------------------------------------------------------------- earth
function Earth({ kp, ovation, ring = true, dim, reducedMotion, facingLon = 0 }: Omit<GlobeProps, "active" | "label">) {
  const spin = useRef<THREE.Group>(null);
  const dots = useMemo(() => buildLandDots(42000), []);
  const { gl } = useThree();
  const dotUniforms = useMemo(
    () => ({ uSize: { value: 2.3 }, uPixelRatio: { value: 1 }, uColor: { value: new THREE.Color("#5f8fd6") } }),
    [],
  );
  const dotMat = useRef<THREE.ShaderMaterial>(null);
  const oceanUniforms = useMemo(() => ({ uSun: { value: new THREE.Vector3(-0.6, 0.35, 0.75) } }), []);

  useFrame((_, delta) => {
    if (spin.current && !reducedMotion) spin.current.rotation.y += Math.min(delta, 0.1) * 0.045;
    if (dotMat.current) dotMat.current.uniforms.uPixelRatio.value = gl.getPixelRatio();
  });

  // Rotate so `facingLon` faces the camera (+z): lon 0 sits on +x, hence the -90° offset.
  const initialY = -(90 + facingLon) * DEG;

  return (
    <group rotation={[0, 0, 23.4 * DEG]}>
      <group ref={spin} rotation={[0, initialY, 0]}>
        <mesh>
          <sphereGeometry args={[1, 96, 96]} />
          <shaderMaterial vertexShader={oceanVertex} fragmentShader={oceanFragment} uniforms={oceanUniforms} />
        </mesh>
        <points>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[dots.positions, 3]} />
            <bufferAttribute attach="attributes-aRand" args={[dots.rand, 1]} />
          </bufferGeometry>
          <shaderMaterial
            ref={dotMat}
            vertexShader={dotVertex}
            fragmentShader={dotFragment}
            uniforms={dotUniforms}
            transparent
            depthWrite={false}
          />
        </points>
        {ovation ? (
          <OvationAurora grid={ovation} kp={kp} dim={dim} reducedMotion={reducedMotion} />
        ) : (
          ring && <Aurora kp={kp} dim={dim} reducedMotion={reducedMotion} />
        )}
      </group>
    </group>
  );
}

function Atmosphere() {
  return (
    <mesh scale={1.17}>
      <sphereGeometry args={[1, 64, 64]} />
      <shaderMaterial
        vertexShader={atmoVertex}
        fragmentShader={atmoFragment}
        side={THREE.BackSide}
        blending={THREE.AdditiveBlending}
        transparent
        depthWrite={false}
      />
    </mesh>
  );
}

// ---------------------------------------------------------------- fallback
function FlatGlobe({ kp }: { kp: number | null }) {
  const c = kp === null ? "transparent" : kpColor(kp);
  return (
    <svg viewBox="0 0 200 200" className="h-full w-full" role="img" aria-label="Globe (WebGL unavailable)">
      <defs>
        <radialGradient id="flat-earth" cx="40%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#14254a" />
          <stop offset="100%" stopColor="#050a18" />
        </radialGradient>
      </defs>
      <circle cx="100" cy="100" r="70" fill="url(#flat-earth)" stroke="rgba(120,170,255,0.35)" />
      <ellipse cx="100" cy="52" rx={26 + (kp ?? 0) * 2.5} ry={7 + (kp ?? 0) * 0.6} fill="none" stroke={c} strokeWidth="3" opacity="0.85" />
    </svg>
  );
}

class GlobeBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function hasWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

export default function Globe({ kp, ovation, ring, dim, label, active = true, reducedMotion, facingLon }: GlobeProps) {
  const webgl = useMemo(() => hasWebGL(), []);
  if (!webgl) return <FlatGlobe kp={kp} />;
  return (
    <GlobeBoundary fallback={<FlatGlobe kp={kp} />}>
      <Canvas
        frameloop={active ? "always" : "never"}
        dpr={[1, 2]}
        camera={{ position: [0, 1.25, 3.62], fov: 40, near: 0.1, far: 50 }}
        gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
        style={{ touchAction: "pan-y" }}
        aria-label={label ?? "Rotating globe with an illustrative aurora ring"}
      >
        <Earth kp={kp} ovation={ovation} ring={ring} dim={dim} reducedMotion={reducedMotion} facingLon={facingLon} />
        <Atmosphere />
        <OrbitControls enableZoom={false} enablePan={false} rotateSpeed={0.5} enableDamping dampingFactor={0.08} minPolarAngle={0.5} maxPolarAngle={2.6} />
      </Canvas>
    </GlobeBoundary>
  );
}
