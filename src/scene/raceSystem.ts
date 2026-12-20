import { BOOST_PADS, sampleTrackAt, TRACK_WIDTH } from './trackMath';
import { DRIVE_CONSTANTS } from './drivePhysics';

export type PowerUpType =
  | 'nitro'
  | 'shunt'
  | 'bolt'
  | 'barge'
  | 'mine'
  | 'shield'
  | 'repair'
  | 'shock';

export interface PowerUpMeta {
  type: PowerUpType;
  label: string;
  color: number;
  hex: string;
  accentHex: string;
}

export const POWER_UPS: Record<PowerUpType, PowerUpMeta> = {
  nitro: { type: 'nitro', label: 'Nitro', color: 0x38e8ff, hex: '#38e8ff', accentHex: '#e0faff' },
  shunt: { type: 'shunt', label: 'Shunt', color: 0xff4d6d, hex: '#ff4d6d', accentHex: '#fecdd3' },
  bolt: { type: 'bolt', label: 'Bolt', color: 0xfbbf24, hex: '#fbbf24', accentHex: '#fef3c7' },
  barge: { type: 'barge', label: 'Barge', color: 0xc084fc, hex: '#c084fc', accentHex: '#f3e8ff' },
  mine: { type: 'mine', label: 'Mine', color: 0xff6b1a, hex: '#ff6b1a', accentHex: '#ffedd5' },
  shield: { type: 'shield', label: 'Shield', color: 0x67e8f9, hex: '#67e8f9', accentHex: '#cffafe' },
  repair: { type: 'repair', label: 'Repair', color: 0x34d399, hex: '#34d399', accentHex: '#d1fae5' },
  shock: { type: 'shock', label: 'Shock', color: 0x60a5fa, hex: '#60a5fa', accentHex: '#dbeafe' },
};

export const POWER_UP_ORDER: readonly PowerUpType[] = [
  'nitro',
  'shunt',
  'bolt',
  'barge',
  'mine',
  'shield',
  'repair',
  'shock',
];

export const MAX_INVENTORY_SLOTS = 3;
export const MAX_RACER_HP = 5;
export const PICKUP_RESPAWN_SECONDS = 6.0;
export const TOTAL_LAPS = 3;

export interface PickupNode {
  id: string;
  t: number;
  lateral: number;
  type: PowerUpType;
  respawnTimer: number; // 0 = active & collectible
}

const LANE_OFFSETS = [-6.2, 0, 6.2] as const;

const ROW_LAYOUTS: Array<{ t: number; items: [PowerUpType, PowerUpType, PowerUpType] }> = [
  { t: 0.048, items: ['nitro', 'shunt', 'bolt'] },
  { t: 0.118, items: ['shield', 'nitro', 'barge'] },
  { t: 0.186, items: ['bolt', 'repair', 'mine'] },
  { t: 0.262, items: ['shunt', 'shock', 'nitro'] },
  { t: 0.312, items: ['barge', 'shield', 'bolt'] },
  { t: 0.388, items: ['nitro', 'mine', 'repair'] },
  { t: 0.468, items: ['shock', 'shunt', 'shield'] },
  { t: 0.542, items: ['bolt', 'nitro', 'barge'] },
  { t: 0.618, items: ['shield', 'shock', 'nitro'] },
  { t: 0.688, items: ['repair', 'shunt', 'mine'] },
  { t: 0.778, items: ['nitro', 'barge', 'bolt'] },
  { t: 0.832, items: ['shunt', 'shield', 'shock'] },
  { t: 0.896, items: ['mine', 'nitro', 'repair'] },
  { t: 0.942, items: ['bolt', 'shunt', 'nitro'] },
];

export function createInitialPickups(): PickupNode[] {
  const nodes: PickupNode[] = [];
  ROW_LAYOUTS.forEach((row, rIdx) => {
    row.items.forEach((type, cIdx) => {
      nodes.push({
        id: `pk_${rIdx}_${cIdx}`,
        t: row.t,
        lateral: LANE_OFFSETS[cIdx],
        type,
        respawnTimer: 0,
      });
    });
  });
  return nodes;
}

export interface PowerUpInventory {
  slots: PowerUpType[]; // max 3
  selectedIndex: number;
}

export function addPickupToInventory(inv: PowerUpInventory, type: PowerUpType): boolean {
  if (inv.slots.length >= MAX_INVENTORY_SLOTS) return false;
  inv.slots.push(type);
  if (inv.slots.length === 1) inv.selectedIndex = 0;
  return true;
}

export function cycleInventorySlot(inv: PowerUpInventory, dir: 1 | -1 = 1): void {
  if (inv.slots.length <= 1) return;
  inv.selectedIndex = (inv.selectedIndex + dir + inv.slots.length) % inv.slots.length;
}

export function consumeSelectedPowerUp(inv: PowerUpInventory): PowerUpType | null {
  if (inv.slots.length === 0) return null;
  const idx = Math.max(0, Math.min(inv.slots.length - 1, inv.selectedIndex));
  const [used] = inv.slots.splice(idx, 1);
  if (inv.slots.length === 0) {
    inv.selectedIndex = 0;
  } else {
    inv.selectedIndex = idx % inv.slots.length;
  }
  return used;
}

export interface AiRacerState {
  id: string;
  driverId: string;
  name: string;
  primaryColor: number;
  t: number;
  lateral: number;
  targetLateral: number;
  speed: number;
  basePace: number; // fraction of player MAX_SPEED
  headingOffset: number;
  steerAngle: number;
  driftDir: -1 | 0 | 1;
  boostTimer: number;
  shieldTimer: number;
  stunTimer: number;
  wallHitTimer: number;
  wheelSpin: number;
  lap: number;
  lapProgress: number;
  hp: number;
  inventory: PowerUpInventory;
  fireCooldown: number;
  laneTimer: number;
  padCooldown: number;
}

export interface AiRacerDef {
  driverId: string;
  name: string;
  primaryColor: number;
}

export function createAiRacers(
  availableDrivers: readonly AiRacerDef[],
  playerDriverId: string
): AiRacerState[] {
  const candidates = availableDrivers.filter((d) => d.driverId !== playerDriverId);
  const paces = [1.06, 1.03, 1.005, 0.985, 0.96];
  const gridSlots: Array<{ t: number; lateral: number }> = [
    { t: 0.0175, lateral: 4.5 },
    { t: 0.0185, lateral: -4.5 },
    { t: 0.0205, lateral: 4.5 },
    { t: 0.0215, lateral: -4.5 },
    { t: 0.0235, lateral: 0.0 },
  ];

  return gridSlots.map((slot, i) => {
    const driver = candidates[i % candidates.length];
    return {
      id: `ai_${i}`,
      driverId: driver.driverId,
      name: driver.name,
      primaryColor: driver.primaryColor,
      t: slot.t,
      lateral: slot.lateral,
      targetLateral: slot.lateral,
      speed: 0,
      basePace: paces[i % paces.length],
      headingOffset: 0,
      steerAngle: 0,
      driftDir: 0,
      boostTimer: 0,
      shieldTimer: 0,
      stunTimer: 0,
      wallHitTimer: 0,
      wheelSpin: 0,
      lap: 1,
      lapProgress: slot.t - 0.015,
      hp: MAX_RACER_HP,
      inventory: { slots: [], selectedIndex: 0 },
      fireCooldown: 1.4 + i * 0.35,
      laneTimer: 1.2 + i * 0.3,
      padCooldown: 0,
    };
  });
}

export interface RaceRacerSnapshot {
  id: string;
  isPlayer: boolean;
  t: number;
  lateral: number;
  lapProgress: number;
  speed: number;
  hp: number;
  shieldTimer: number;
  primaryColor: number;
  name: string;
}

export interface ActiveProjectile {
  id: number;
  kind: 'shunt' | 'bolt' | 'mine' | 'shock';
  ownerId: string;
  t: number;
  lateral: number;
  speed: number; // m/s along track
  latSpeed: number; // m/s lateral
  targetId: string | null;
  life: number;
  maxLife: number;
  radiusMeters: number;
}

export interface BargeWave {
  id: number;
  ownerId: string;
  t: number;
  lateral: number;
  life: number;
  maxLife: number;
  radiusMeters: number;
}

/**
 * Signed shortest arc-length delta from `fromT` to `toT` in [-0.5, +0.5].
 */
export function wrappedDeltaT(fromT: number, toT: number): number {
  let d = toT - fromT;
  while (d > 0.5) d -= 1;
  while (d < -0.5) d += 1;
  return d;
}

export function stepAiRacer(
  ai: AiRacerState,
  playerLapProgress: number,
  activeMines: readonly ActiveProjectile[],
  pickups: readonly PickupNode[],
  dt: number,
  totalLengthMeters: number,
  racingActive: boolean
): void {
  if (!racingActive) {
    ai.speed = Math.max(0, ai.speed - 25 * dt);
    return;
  }

  if (ai.boostTimer > 0) ai.boostTimer = Math.max(0, ai.boostTimer - dt);
  if (ai.shieldTimer > 0) ai.shieldTimer = Math.max(0, ai.shieldTimer - dt);
  if (ai.stunTimer > 0) ai.stunTimer = Math.max(0, ai.stunTimer - dt);
  if (ai.wallHitTimer > 0) ai.wallHitTimer = Math.max(0, ai.wallHitTimer - dt);
  if (ai.fireCooldown > 0) ai.fireCooldown = Math.max(0, ai.fireCooldown - dt);
  if (ai.padCooldown > 0) ai.padCooldown = Math.max(0, ai.padCooldown - dt);
  ai.laneTimer -= dt;

  const frame = sampleTrackAt(ai.t);

  // Aggressive, fair rubber-banding so rivals stay on your bumper and fight for 1st
  const progressGap = playerLapProgress - ai.lapProgress; // >0 means player is ahead
  const rubberBand =
    progressGap >= 0
      ? Math.min(0.18, progressGap * 1.45)
      : Math.max(-0.08, progressGap * 0.65);
  const cornerSlowdown = 1 - Math.min(0.055, Math.abs(frame.curvature) * 5.0);
  const desiredMax =
    ai.stunTimer > 0
      ? DRIVE_CONSTANTS.MAX_SPEED * 0.52
      : ai.boostTimer > 0
        ? DRIVE_CONSTANTS.BOOST_MAX_SPEED * 1.0
        : DRIVE_CONSTANTS.MAX_SPEED * (ai.basePace + rubberBand) * cornerSlowdown;

  const accel = ai.boostTimer > 0 ? 68 : ai.stunTimer > 0 ? 18 : 46;
  ai.speed += (desiredMax - ai.speed) * Math.min(1, dt * (accel / 18));
  ai.speed = Math.max(0, Math.min(DRIVE_CONSTANTS.BOOST_MAX_SPEED * 1.02, ai.speed));

  // Steering intelligence: dodge mines -> hit boost pads -> grab pickups -> hug corner apexes
  if (ai.laneTimer <= 0) {
    ai.laneTimer = 1.4 + Math.random() * 1.4;
    const apexBias = Math.abs(frame.curvature) > 0.005 ? Math.sign(frame.curvature) * 5.4 : 0;
    ai.targetLateral = apexBias + (Math.random() - 0.5) * 5.6;
  }

  // Target upcoming boost pads aggressively
  const padLookAheadT = 58 / Math.max(1, totalLengthMeters);
  for (let i = 0; i < BOOST_PADS.length; i++) {
    const pad = BOOST_PADS[i];
    const dtAhead = wrappedDeltaT(ai.t, pad.t);
    if (dtAhead > 0 && dtAhead < padLookAheadT) {
      ai.targetLateral = pad.lateralCenter;
      break;
    }
  }

  // Aim toward nearby pickup if inventory has room
  const lookAheadT = 48 / Math.max(1, totalLengthMeters);
  if (ai.inventory.slots.length < MAX_INVENTORY_SLOTS) {
    let bestD = Infinity;
    let bestLat: number | null = null;
    for (let i = 0; i < pickups.length; i++) {
      const pk = pickups[i];
      if (pk.respawnTimer > 0) continue;
      const dtAhead = wrappedDeltaT(ai.t, pk.t);
      if (dtAhead > 0 && dtAhead < lookAheadT) {
        const score = dtAhead * totalLengthMeters + Math.abs(pk.lateral - ai.lateral) * 1.1;
        if (score < bestD) {
          bestD = score;
          bestLat = pk.lateral;
        }
      }
    }
    if (bestLat !== null) ai.targetLateral = bestLat;
  }

  // Dodge armed mines directly in path
  for (let i = 0; i < activeMines.length; i++) {
    const m = activeMines[i];
    if (m.ownerId === ai.id) continue;
    const dtAhead = wrappedDeltaT(ai.t, m.t);
    if (dtAhead > 0 && dtAhead < 36 / Math.max(1, totalLengthMeters)) {
      if (Math.abs(ai.lateral - m.lateral) < 3.4) {
        ai.targetLateral = m.lateral >= 0 ? -5.8 : 5.8;
        break;
      }
    }
  }

  const maxLat = TRACK_WIDTH * 0.5 - 1.9;
  ai.targetLateral = Math.max(-maxLat, Math.min(maxLat, ai.targetLateral));

  const latDiff = ai.targetLateral - ai.lateral;
  const latVel = Math.max(-10.5, Math.min(10.5, latDiff * 2.7));
  ai.lateral = Math.max(-maxLat, Math.min(maxLat, ai.lateral + latVel * dt));

  const targetSteer = Math.max(-0.45, Math.min(0.45, latDiff * 0.08 + frame.curvature * 18));
  ai.steerAngle += (targetSteer - ai.steerAngle) * Math.min(1, dt * 8);
  ai.headingOffset = Math.max(-0.32, Math.min(0.32, latVel * 0.032));
  const wasDrifting = ai.driftDir !== 0;
  ai.driftDir = Math.abs(frame.curvature) > 0.008 && ai.speed > 34 ? (frame.curvature > 0 ? 1 : -1) : 0;
  // Exit drift mini-turbo boost so rivals accelerate out of corners just like players
  if (wasDrifting && ai.driftDir === 0 && ai.boostTimer <= 0 && ai.stunTimer <= 0) {
    ai.boostTimer = 0.65;
  }

  // Check boost pad overlap for AI too
  if (ai.padCooldown <= 0 && ai.speed > 6) {
    for (let i = 0; i < BOOST_PADS.length; i++) {
      const pad = BOOST_PADS[i];
      if (Math.abs(wrappedDeltaT(ai.t, pad.t)) <= (pad.lengthMeters * 0.5 + 1.5) / totalLengthMeters) {
        if (Math.abs(ai.lateral - pad.lateralCenter) <= pad.widthMeters * 0.5 + 1.0) {
          ai.boostTimer = Math.max(ai.boostTimer, 1.35);
          ai.padCooldown = 0.8;
          break;
        }
      }
    }
  }

  const ds = ai.speed * dt;
  const dT = ds / Math.max(1, totalLengthMeters);
  const prevT = ai.t;
  ai.t = ((ai.t + dT) % 1 + 1) % 1;
  ai.lapProgress += dT;
  if (prevT > 0.9 && ai.t < 0.1 && dT > 0) {
    ai.lap += 1;
  }
  ai.wheelSpin += (ai.speed * dt) / DRIVE_CONSTANTS.WHEEL_RADIUS;
}

export function sortRaceStandings(racers: readonly RaceRacerSnapshot[]): RaceRacerSnapshot[] {
  return [...racers].sort((a, b) => b.lapProgress - a.lapProgress);
}

export function getPlayerPositionOrdinal(pos: number): string {
  if (pos === 1) return '1st';
  if (pos === 2) return '2nd';
  if (pos === 3) return '3rd';
  return `${pos}th`;
}

/**
 * Pure helper computing world distance between two track-space positions.
 */
export function trackSpaceDistance(
  tA: number,
  latA: number,
  tB: number,
  latB: number,
  totalLengthMeters: number
): number {
  const ds = wrappedDeltaT(tA, tB) * totalLengthMeters;
  const dl = latB - latA;
  return Math.hypot(ds, dl);
}
