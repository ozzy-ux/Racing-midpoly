/**
 * Pure 3D closed floating race track spline math (zero DOM/WebGL dependencies).
 * Scale: 1 world unit = 1 meter. Target circuit length ~3,500 m (full Blur-style circuit).
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface TrackFrame {
  t: number; // normalized [0, 1) arc-length parameter
  distance: number; // meters from start line
  position: Vec3;
  tangent: Vec3; // forward unit vector
  normal: Vec3; // banked up unit vector
  binormal: Vec3; // right unit vector (pointing outward to right edge)
  bankAngle: number; // radians, positive tilts right side down
  curvature: number; // signed horizontal curvature (rad/m)
}

export interface TrackLandmark {
  id: string;
  label: string;
  t: number;
}

export interface TrackMetadata {
  totalLengthMeters: number;
  trackWidthMeters: number;
  minY: number;
  maxY: number;
  elevationSpanMeters: number;
  maxBankDegrees: number;
  cumulativeTurnDegrees: number;
  bounds: { min: Vec3; max: Vec3; center: Vec3 };
  landmarks: TrackLandmark[];
}

export const TRACK_WIDTH = 22; // Wide Blur-style arcade racing deck (meters)
export const TRACK_DECK_THICKNESS = 4.6;

export interface BoostPadDef {
  id: string;
  t: number; // center arc-length parameter [0, 1)
  lengthMeters: number;
  lateralCenter: number; // offset from centerline (m), + = right
  widthMeters: number;
}

/**
 * Strategic arcade boost pads shared by physics collision and 3D ribbon rendering.
 */
export const BOOST_PADS: readonly BoostPadDef[] = [
  { id: 'pad_underpass', t: 0.34, lengthMeters: 24, lateralCenter: 0, widthMeters: 7.8 },
  { id: 'pad_spiral_exit', t: 0.515, lengthMeters: 22, lateralCenter: 3.2, widthMeters: 6.8 },
  { id: 'pad_tunnel_out', t: 0.655, lengthMeters: 22, lateralCenter: 0, widthMeters: 7.4 },
  { id: 'pad_overpass', t: 0.748, lengthMeters: 24, lateralCenter: 0, widthMeters: 8.0 },
  { id: 'pad_final', t: 0.962, lengthMeters: 24, lateralCenter: 0, widthMeters: 7.8 },
];

/**
 * Hand-crafted control loop forming a scenic figure-8 sky circuit with sweeping
 * S-curves, banked hairpins, dramatic elevation drops, and a high-clearance overpass.
 * Coordinates in meters. Scaled uniformly via WORLD_SCALE to total ~3,500 m.
 */
const CONTROL_POINTS: readonly Vec3[] = [
  // Start / Finish Citadel Straight (heading +X along Z = 130)
  { x: -120, y: 26, z: 145 },
  { x: 0, y: 26, z: 145 },
  { x: 130, y: 24, z: 142 },

  // Turn 1: Wide sweeping right-hand descent past East Waterfall Island
  { x: 255, y: 12, z: 112 },
  { x: 325, y: -4, z: 22 },
  { x: 295, y: -14, z: -88 },

  // Sector 1: Fast rhythmic S-curves weaving between spire islands
  { x: 200, y: -18, z: -158 },
  { x: 105, y: -12, z: -115 },
  { x: 38, y: -4, z: -18 }, // LOWER PASS under the skybridge overpass!

  // Plunging canyon hairpin behind the central crystal sanctum
  { x: -20, y: -6, z: 68 },
  { x: -95, y: -16, z: 45 },
  { x: -190, y: -22, z: -28 },
  { x: -285, y: -12, z: -115 },

  // West Spiral Climb toward Crystal Arch Ridge
  { x: -335, y: 12, z: -215 },
  { x: -255, y: 40, z: -290 },
  { x: -130, y: 62, z: -275 },

  // High Ridge Crystal Tunnel Bend
  { x: -15, y: 74, z: -210 },
  { x: 52, y: 70, z: -118 },
  { x: 40, y: 50, z: -18 }, // UPPER SKYBRIDGE OVERPASS (+54m above lower deck!)

  // Dramatic downhill sweeping left return arc
  { x: -18, y: 38, z: 72 },
  { x: -118, y: 34, z: 10 },
  { x: -220, y: 42, z: 68 },

  // Final sunset hairpin slingshot back onto the Start/Finish straight (widened to prevent inner-edge pinch)
  { x: -316, y: 40, z: 168 },
  { x: -268, y: 32, z: 226 },
  { x: -202, y: 28, z: 182 },
];

// Uniform world scale multiplier relative to the base ~2.12 km layout (~3.50 km target circuit)
export const WORLD_SCALE = 1.65;

// Scale factor tuned so the closed circuit length lands right around 3,500 m (Blur length)
const SCALE_XZ = 0.78 * WORLD_SCALE;
const SCALE_Y = 0.92 * WORLD_SCALE;

const SCALED_POINTS: readonly Vec3[] = CONTROL_POINTS.map((p) => ({
  x: p.x * SCALE_XZ,
  y: p.y * SCALE_Y,
  z: p.z * SCALE_XZ,
}));

function vAdd(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function vSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function vScale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function vCross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function vLen(a: Vec3): number {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

function vNorm(a: Vec3): Vec3 {
  const len = vLen(a);
  if (len < 1e-8) return { x: 0, y: 1, z: 0 };
  return { x: a.x / len, y: a.y / len, z: a.z / len };
}

function vDist(a: Vec3, b: Vec3): number {
  return vLen(vSub(a, b));
}

function wrapMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/**
 * True centripetal Catmull-Rom evaluation (alpha = 0.5).
 * Prevents cusps, loops, and bulges when control points are unevenly spaced.
 */
function centripetalCatmullRom(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, u: number): Vec3 {
  const tj = (ti: number, a: Vec3, b: Vec3) => ti + Math.pow(Math.max(vDist(a, b), 1e-4), 0.5);
  const t0 = 0;
  const t1 = tj(t0, p0, p1);
  const t2 = tj(t1, p1, p2);
  const t3 = tj(t2, p2, p3);
  const t = t1 + (t2 - t1) * u;

  const lerpP = (a: Vec3, b: Vec3, ta: number, tb: number): Vec3 => {
    const span = tb - ta;
    const w = Math.abs(span) < 1e-6 ? 0 : (t - ta) / span;
    return {
      x: a.x + (b.x - a.x) * w,
      y: a.y + (b.y - a.y) * w,
      z: a.z + (b.z - a.z) * w,
    };
  };

  const A1 = lerpP(p0, p1, t0, t1);
  const A2 = lerpP(p1, p2, t1, t2);
  const A3 = lerpP(p2, p3, t2, t3);
  const B1 = lerpP(A1, A2, t0, t2);
  const B2 = lerpP(A2, A3, t1, t3);
  return lerpP(B1, B2, t1, t2);
}

function evalControlCurve(u: number): Vec3 {
  const pts = SCALED_POINTS;
  const n = pts.length;
  const wrapped = wrapMod(u, 1) * n;
  const seg = Math.floor(wrapped) % n;
  const localT = wrapped - Math.floor(wrapped);
  const p0 = pts[wrapMod(seg - 1, n)];
  const p1 = pts[seg];
  const p2 = pts[wrapMod(seg + 1, n)];
  const p3 = pts[wrapMod(seg + 2, n)];
  return centripetalCatmullRom(p0, p1, p2, p3, localT);
}

const SMOOTH_RING_SAMPLES = 720;
const ARC_SAMPLES = 2880;

function evalSmoothedRing(ring: readonly Vec3[], u: number): Vec3 {
  const n = ring.length;
  const wrapped = wrapMod(u, 1) * n;
  const seg = Math.floor(wrapped) % n;
  const localT = wrapped - Math.floor(wrapped);
  return centripetalCatmullRom(
    ring[wrapMod(seg - 1, n)],
    ring[seg],
    ring[wrapMod(seg + 1, n)],
    ring[wrapMod(seg + 2, n)],
    localT
  );
}

interface TrackCache {
  smoothedRing: Vec3[];
  arcLengths: number[];
  totalLength: number;
  bankAngles: number[];
  curvatures: number[];
  metadata: TrackMetadata;
}

let cachedTrack: TrackCache | null = null;

function buildTrackCache(): TrackCache {
  // Sample closed centripetal spline and apply gentle closed Laplacian relaxation
  // so tight corners open cleanly with zero cusps, bumps, or folded shoulders.
  let ring: Vec3[] = Array.from({ length: SMOOTH_RING_SAMPLES }, (_, i) =>
    evalControlCurve(i / SMOOTH_RING_SAMPLES)
  );
  for (let pass = 0; pass < 260; pass++) {
    const next: Vec3[] = new Array(SMOOTH_RING_SAMPLES);
    for (let i = 0; i < SMOOTH_RING_SAMPLES; i++) {
      const p = ring[wrapMod(i - 1, SMOOTH_RING_SAMPLES)];
      const c = ring[i];
      const q = ring[wrapMod(i + 1, SMOOTH_RING_SAMPLES)];
      next[i] = {
        x: c.x * 0.5 + (p.x + q.x) * 0.25,
        y: c.y * 0.5 + (p.y + q.y) * 0.25,
        z: c.z * 0.5 + (p.z + q.z) * 0.25,
      };
    }
    ring = next;
  }

  const arcLengths: number[] = new Array(ARC_SAMPLES + 1);
  arcLengths[0] = 0;
  let prevPt = evalSmoothedRing(ring, 0);
  for (let i = 1; i <= ARC_SAMPLES; i++) {
    const p = evalSmoothedRing(ring, i / ARC_SAMPLES);
    arcLengths[i] = arcLengths[i - 1] + vDist(prevPt, p);
    prevPt = p;
  }

  const totalLength = arcLengths[ARC_SAMPLES];

  // Sample evenly by arc length for silky curvature & banking computation
  const N = 720;
  const evenPts: Vec3[] = [];
  for (let i = 0; i < N; i++) {
    const targetDist = (i / N) * totalLength;
    const u = distToRawU(targetDist, arcLengths);
    evenPts.push(evalSmoothedRing(ring, u));
  }

  const rawCurvature = new Array<number>(N).fill(0);
  let cumulativeTurnRad = 0;

  for (let i = 0; i < N; i++) {
    const prev = evenPts[wrapMod(i - 3, N)];
    const curr = evenPts[i];
    const next = evenPts[wrapMod(i + 3, N)];

    const d1x = curr.x - prev.x;
    const d1z = curr.z - prev.z;
    const d2x = next.x - curr.x;
    const d2z = next.z - curr.z;
    const l1 = Math.hypot(d1x, d1z) || 1;
    const l2 = Math.hypot(d2x, d2z) || 1;
    const n1x = d1x / l1;
    const n1z = d1z / l1;
    const n2x = d2x / l2;
    const n2z = d2z / l2;

    const crossY = n1x * n2z - n1z * n2x; // >0 turns right (+Z from +X)
    const dot = Math.max(-1, Math.min(1, n1x * n2x + n1z * n2z));
    const angle = Math.atan2(crossY, dot);
    const ds = (l1 + l2) * 0.5;
    rawCurvature[i] = angle / Math.max(ds, 1e-4);

    // Count cumulative turn using single-step angle
    const pA = evenPts[wrapMod(i - 1, N)];
    const pB = curr;
    const pC = evenPts[wrapMod(i + 1, N)];
    const a1 = Math.atan2(pB.z - pA.z, pB.x - pA.x);
    const a2 = Math.atan2(pC.z - pB.z, pC.x - pB.x);
    let da = a2 - a1;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    cumulativeTurnRad += Math.abs(da);
  }

  // Wide dual-pass curvature smoothing -> silky banking transitions (< 2 deg per 5m!)
  const MAX_BANK_RAD = (21 * Math.PI) / 180;
  const smoothBank = new Array<number>(N).fill(0);
  const windowA = 20;
  for (let i = 0; i < N; i++) {
    let sum = 0;
    for (let k = -windowA; k <= windowA; k++) {
      sum += rawCurvature[wrapMod(i + k, N)];
    }
    const avgK = sum / (windowA * 2 + 1);
    smoothBank[i] = Math.max(-MAX_BANK_RAD, Math.min(MAX_BANK_RAD, avgK * 24 * WORLD_SCALE));
  }

  const bankAngles = new Array<number>(N).fill(0);
  const windowB = 16;
  for (let i = 0; i < N; i++) {
    let sum = 0;
    for (let k = -windowB; k <= windowB; k++) {
      sum += smoothBank[wrapMod(i + k, N)];
    }
    bankAngles[i] = sum / (windowB * 2 + 1);
  }

  // Compute bounds and stats
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  let maxAbsBank = 0;

  for (let i = 0; i < N; i++) {
    const p = evenPts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (p.z > maxZ) maxZ = p.z;
    maxAbsBank = Math.max(maxAbsBank, Math.abs(bankAngles[i]));
  }

  // Find landmark t values based on proximity to signature points
  const findClosestT = (target: Vec3): number => {
    let bestI = 0;
    let bestD = Infinity;
    for (let i = 0; i < N; i++) {
      const d = vDist(evenPts[i], target);
      if (d < bestD) {
        bestD = d;
        bestI = i;
      }
    }
    return bestI / N;
  };

  const metadata: TrackMetadata = {
    totalLengthMeters: totalLength,
    trackWidthMeters: TRACK_WIDTH,
    minY,
    maxY,
    elevationSpanMeters: maxY - minY,
    maxBankDegrees: (maxAbsBank * 180) / Math.PI,
    cumulativeTurnDegrees: (cumulativeTurnRad * 180) / Math.PI,
    bounds: {
      min: { x: minX, y: minY, z: minZ },
      max: { x: maxX, y: maxY, z: maxZ },
      center: {
        x: (minX + maxX) * 0.5,
        y: (minY + maxY) * 0.5,
        z: (minZ + maxZ) * 0.5,
      },
    },
    landmarks: [
      { id: 'start', label: 'Start Gate', t: 0.04 },
      { id: 'falls', label: 'Waterfall Sweep', t: findClosestT({ x: 325 * SCALE_XZ, y: -4 * SCALE_Y, z: 22 * SCALE_XZ }) },
      { id: 'overpass_low', label: 'Lower Underpass', t: findClosestT({ x: 38 * SCALE_XZ, y: -4 * SCALE_Y, z: -18 * SCALE_XZ }) },
      { id: 'crystal_arch', label: 'Crystal Arch', t: findClosestT({ x: -130 * SCALE_XZ, y: 62 * SCALE_Y, z: -275 * SCALE_XZ }) },
      { id: 'overpass_high', label: 'Skybridge Overpass', t: findClosestT({ x: 40 * SCALE_XZ, y: 50 * SCALE_Y, z: -18 * SCALE_XZ }) },
    ],
  };

  return {
    smoothedRing: ring,
    arcLengths,
    totalLength,
    bankAngles,
    curvatures: rawCurvature,
    metadata,
  };
}

function distToRawU(targetDist: number, arcLengths: number[]): number {
  const total = arcLengths[ARC_SAMPLES];
  const d = wrapMod(targetDist, total);
  let lo = 0;
  let hi = ARC_SAMPLES;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arcLengths[mid] < d) lo = mid + 1;
    else hi = mid;
  }
  const idx = Math.max(1, lo);
  const d0 = arcLengths[idx - 1];
  const d1 = arcLengths[idx];
  const f = d1 > d0 ? (d - d0) / (d1 - d0) : 0;
  return (idx - 1 + f) / ARC_SAMPLES;
}

export function getTrackCache(): TrackCache {
  if (!cachedTrack) {
    cachedTrack = buildTrackCache();
  }
  return cachedTrack;
}

export function getTrackMetadata(): TrackMetadata {
  return getTrackCache().metadata;
}

export function sampleTrackAt(tInput: number): TrackFrame {
  const cache = getTrackCache();
  const t = wrapMod(tInput, 1);
  const distance = t * cache.totalLength;
  const u = distToRawU(distance, cache.arcLengths);
  const position = evalSmoothedRing(cache.smoothedRing, u);

  const eps = 1 / 1440;
  const pPrev = evalSmoothedRing(cache.smoothedRing, u - eps);
  const pNext = evalSmoothedRing(cache.smoothedRing, u + eps);
  const tangent = vNorm(vSub(pNext, pPrev));

  const worldUp: Vec3 = { x: 0, y: 1, z: 0 };
  const flatRight = vNorm(vCross(tangent, worldUp));
  const flatUp = vNorm(vCross(flatRight, tangent));

  // Interpolate precomputed smooth bank & curvature
  const N = cache.bankAngles.length;
  const fIdx = t * N;
  const i0 = Math.floor(fIdx) % N;
  const i1 = (i0 + 1) % N;
  const frac = fIdx - Math.floor(fIdx);
  const bankAngle = cache.bankAngles[i0] * (1 - frac) + cache.bankAngles[i1] * frac;
  const curvature = cache.curvatures[i0] * (1 - frac) + cache.curvatures[i1] * frac;

  // Apply banking roll around forward tangent
  const cosB = Math.cos(bankAngle);
  const sinB = Math.sin(bankAngle);
  const binormal = vNorm(vAdd(vScale(flatRight, cosB), vScale(flatUp, -sinB)));
  const normal = vNorm(vAdd(vScale(flatUp, cosB), vScale(flatRight, sinB)));

  return {
    t,
    distance,
    position,
    tangent,
    normal,
    binormal,
    bankAngle,
    curvature,
  };
}

export function sampleTrackArray(count: number): TrackFrame[] {
  const frames: TrackFrame[] = new Array(count);
  for (let i = 0; i < count; i++) {
    frames[i] = sampleTrackAt(i / count);
  }
  return frames;
}

/**
 * Returns minimum 3D distance from a point to the sampled track centerline.
 * Used to keep floating islands, crystal spires, and trees from clipping the road deck!
 */
export function distanceToTrackCenterline(
  point: Vec3,
  samples?: readonly TrackFrame[]
): { distance: number; horizDistance: number; verticalDiff: number; nearest: TrackFrame } {
  const list = samples ?? sampleTrackArray(320);
  let best = list[0];
  let bestDistSq = Infinity;
  for (let i = 0; i < list.length; i++) {
    const p = list[i].position;
    const dx = point.x - p.x;
    const dy = point.y - p.y;
    const dz = point.z - p.z;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = list[i];
    }
  }
  const dx = point.x - best.position.x;
  const dy = point.y - best.position.y;
  const dz = point.z - best.position.z;
  return {
    distance: Math.sqrt(bestDistSq),
    horizDistance: Math.hypot(dx, dz),
    verticalDiff: dy,
    nearest: best,
  };
}

/**
 * Checks whether a point inside a cylinder/sphere around an island would intrude on ANY track segment.
 */
export function minClearanceFromTrack(
  x: number,
  y: number,
  z: number,
  samples: readonly TrackFrame[]
): number {
  let minD = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i].position;
    const dx = x - p.x;
    const dy = (y - p.y) * 1.1; // slightly stricter vertical clearance for archways/undersides
    const dz = z - p.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < minD) minD = d;
  }
  return minD;
}
