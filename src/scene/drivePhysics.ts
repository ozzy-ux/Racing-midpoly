import { BOOST_PADS, sampleTrackAt, TRACK_WIDTH } from './trackMath';

export interface DriveInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  drift: boolean;
  brakeOrDrift?: boolean; // smart single pedal: drifts when steering at speed, otherwise brakes/reverses
}

export interface DriveState {
  t: number; // normalized [0, 1) around closed loop
  lateral: number; // signed offset across road deck (m), + = right (+binormal)
  headingOffset: number; // yaw relative to track tangent (rad), + = turned right
  speed: number; // forward speed (m/s), negative = reverse
  steerAngle: number; // smoothed visual front wheel steer angle (rad)
  driftDir: -1 | 0 | 1; // active drift direction
  driftCharge: number; // 0..1 charge meter (release >= 0.45 for mini-turbo)
  boostTimer: number; // seconds of active boost remaining
  wallHitTimer: number; // seconds of wall-scrape feedback remaining
  wheelSpin: number; // accumulated wheel rotation angle (rad)
  distanceDriven: number; // total meters traveled forward
  lap: number; // current lap (1-indexed)
  lapProgress: number; // total continuous laps since spawn
  boostPadCooldown?: number; // seconds before another pad trigger can fire
  padHitCounter?: number; // increments each time kart hits a boost pad (for VFX pulse)
}

export const DRIVE_CONSTANTS = {
  START_T: 0.015,
  MAX_LATERAL: TRACK_WIDTH * 0.5 - 1.75, // ~9.25 m before gentle guardrail bounce (matches 0.145 kart scale)
  MAX_SPEED: 62, // ~223 km/h arcade cruise
  BOOST_MAX_SPEED: 82, // ~295 km/h mini-turbo
  MAX_REVERSE_SPEED: -18,
  ACCEL: 34,
  BRAKE_DECEL: 52,
  REVERSE_ACCEL: 22,
  COAST_DRAG: 12,
  MAX_STEER_ANGLE: 0.46,
  HEADING_LIMIT: 0.92, // keeps kart pointing down track without awkward backwards spins
  WHEEL_RADIUS: 0.3625, // KART_SCALE (0.145) * tire radius (2.5)
} as const;

export function createInitialDriveState(startT: number = DRIVE_CONSTANTS.START_T): DriveState {
  return {
    t: ((startT % 1) + 1) % 1,
    lateral: 0,
    headingOffset: 0,
    speed: 0,
    steerAngle: 0,
    driftDir: 0,
    driftCharge: 0,
    boostTimer: 0,
    wallHitTimer: 0,
    wheelSpin: 0,
    distanceDriven: 0,
    lap: 1,
    lapProgress: 0,
    boostPadCooldown: 0,
    padHitCounter: 0,
  };
}

export function stepDrivePhysics(
  state: DriveState,
  input: DriveInput,
  dtRaw: number,
  totalLengthMeters: number
): DriveState {
  const dt = Math.min(0.05, Math.max(0.001, dtRaw));
  const frame = sampleTrackAt(state.t);

  const throttle = Math.max(0, Math.min(1, input.throttle));
  const steer = Math.max(-1, Math.min(1, input.steer));
  const dualActive = Boolean(input.brakeOrDrift);
  const canStartDrift = state.speed > 20 && Math.abs(steer) > 0.15;
  const dualWantsDrift = dualActive && (state.driftDir !== 0 || canStartDrift);
  const wantDrift = input.drift || dualWantsDrift;
  const brake = Math.max(
    0,
    Math.min(1, Math.max(input.brake, dualActive && !dualWantsDrift ? 1 : 0))
  );

  let {
    t,
    lateral,
    headingOffset,
    speed,
    steerAngle,
    driftDir,
    driftCharge,
    boostTimer,
    wallHitTimer,
    wheelSpin,
    distanceDriven,
    lap,
    lapProgress,
  } = state;

  let boostPadCooldown = state.boostPadCooldown ?? 0;
  let padHitCounter = state.padHitCounter ?? 0;

  // Timers
  if (boostTimer > 0) boostTimer = Math.max(0, boostTimer - dt);
  if (wallHitTimer > 0) wallHitTimer = Math.max(0, wallHitTimer - dt);
  if (boostPadCooldown > 0) boostPadCooldown = Math.max(0, boostPadCooldown - dt);

  // Subtle slope resistance / downhill gravity bonus
  const slopeAccel = -frame.tangent.y * 9.5;
  const targetMaxSpeed = boostTimer > 0 ? DRIVE_CONSTANTS.BOOST_MAX_SPEED : DRIVE_CONSTANTS.MAX_SPEED;

  if (boostTimer > 0) {
    // Turbo boost punches toward boost speed
    speed += (targetMaxSpeed - speed) * Math.min(1, dt * 4.5);
  } else if (brake > 0.01 && !wantDrift) {
    // Braking/reversing takes priority over gas when not actively drifting
    if (speed > 1.5) {
      speed -= DRIVE_CONSTANTS.BRAKE_DECEL * brake * dt;
    } else {
      speed -= DRIVE_CONSTANTS.REVERSE_ACCEL * brake * dt;
    }
  } else if (throttle > 0.01) {
    const accelScale = 1 - Math.max(0, speed / DRIVE_CONSTANTS.MAX_SPEED) * 0.32;
    speed += (DRIVE_CONSTANTS.ACCEL * throttle * accelScale + slopeAccel) * dt;
  } else {
    // Gentle coast drag
    const drag = DRIVE_CONSTANTS.COAST_DRAG * dt;
    if (Math.abs(speed) <= drag) {
      speed = 0;
    } else {
      speed -= Math.sign(speed) * drag;
    }
    speed += slopeAccel * 0.35 * dt;
  }

  // Clamp speed smoothly
  if (speed > targetMaxSpeed) {
    speed += (targetMaxSpeed - speed) * Math.min(1, dt * 3.0);
  }
  if (speed < DRIVE_CONSTANTS.MAX_REVERSE_SPEED) {
    speed = DRIVE_CONSTANTS.MAX_REVERSE_SPEED;
  }

  // Drift engagement & mini-turbo charge
  const canDrift = speed > 20 && Math.abs(steer) > 0.15;
  if (wantDrift && (driftDir !== 0 || canDrift) && speed > 18) {
    if (driftDir === 0) {
      driftDir = steer >= 0 ? 1 : -1;
    }
    const chargeRate = 0.52 + (Math.sign(steer) === driftDir ? 0.32 : -0.1);
    driftCharge = Math.min(1, driftCharge + chargeRate * dt);
    // Slight cornering drag during deep drift
    if (boostTimer <= 0) {
      speed = Math.max(18, speed - 3.5 * dt);
    }
  } else {
    if (driftDir !== 0 && driftCharge >= 0.45) {
      // Release mini-turbo!
      boostTimer = Math.max(boostTimer, 0.75 + driftCharge * 0.95);
    }
    driftDir = 0;
    driftCharge = Math.max(0, driftCharge - dt * 2.5);
  }

  // Smooth visual wheel steer angle
  const targetSteerAngle = steer * DRIVE_CONSTANTS.MAX_STEER_ANGLE;
  steerAngle += (targetSteerAngle - steerAngle) * Math.min(1, dt * 11);

  // Turning rate (arcade responsive, drifting widens yaw & adds juicy slip angle)
  const speedSign = speed >= -0.1 ? 1 : -1;
  const speedSteerFactor = Math.min(1, Math.abs(speed) / 14);
  let turnInput = steer;
  if (driftDir !== 0) {
    // Biased toward drift direction so you can feather wide or tighten the apex
    turnInput = driftDir * 0.72 + steer * 0.62;
  }

  const turnRate = (driftDir !== 0 ? 1.55 : 1.28) * turnInput * speedSteerFactor * speedSign;
  headingOffset += turnRate * dt;

  // Track curvature naturally rotates the road under the kart
  // Curvature > 0 turns right (+binormal), so staying parallel shifts headingOffset opposite
  headingOffset -= frame.curvature * speed * dt;

  // Gentle auto-alignment toward forward tangent so straightaways feel rock-steady
  if (Math.abs(steer) < 0.08 && driftDir === 0 && speed > 4) {
    headingOffset *= Math.exp(-2.8 * dt);
  }

  headingOffset = Math.max(
    -DRIVE_CONSTANTS.HEADING_LIMIT,
    Math.min(DRIVE_CONSTANTS.HEADING_LIMIT, headingOffset)
  );

  // Project motion onto track forward (ds) and lateral right (dl)
  const ds = Math.cos(headingOffset) * speed * dt;
  let dl = Math.sin(headingOffset) * speed * dt;

  // Extra slight outward slide during drift for juicy arcade feel
  if (driftDir !== 0) {
    dl -= driftDir * Math.abs(speed) * 0.09 * dt;
  }

  lateral += dl;

  // Gentle arcade guardrail bounce (never fall off the floating sky track!)
  if (lateral > DRIVE_CONSTANTS.MAX_LATERAL) {
    lateral = DRIVE_CONSTANTS.MAX_LATERAL;
    if (headingOffset > 0) headingOffset *= -0.25;
    if (wallHitTimer <= 0 && speed > 14) {
      speed *= 0.9;
      wallHitTimer = 0.28;
      if (driftDir > 0) driftCharge = Math.max(0, driftCharge - 0.12);
    }
  } else if (lateral < -DRIVE_CONSTANTS.MAX_LATERAL) {
    lateral = -DRIVE_CONSTANTS.MAX_LATERAL;
    if (headingOffset < 0) headingOffset *= -0.25;
    if (wallHitTimer <= 0 && speed > 14) {
      speed *= 0.9;
      wallHitTimer = 0.28;
      if (driftDir < 0) driftCharge = Math.max(0, driftCharge - 0.12);
    }
  }

  // Advance arc-length position around closed circuit
  const dT = ds / Math.max(1, totalLengthMeters);
  const prevT = t;
  t = ((t + dT) % 1 + 1) % 1;
  lapProgress += dT;

  // Count lap crossings when passing the start/finish straight forward
  if (prevT > 0.9 && t < 0.1 && dT > 0) {
    lap += 1;
  }

  if (ds > 0) {
    distanceDriven += ds;
  }

  // Check overlap with glowing track boost pads
  if (boostPadCooldown <= 0 && speed > 4) {
    const kartHalfW = 1.15;
    for (let i = 0; i < BOOST_PADS.length; i++) {
      const pad = BOOST_PADS[i];
      let dtPad = Math.abs(t - pad.t);
      if (dtPad > 0.5) dtPad = 1 - dtPad;
      const halfLenT = (pad.lengthMeters * 0.5 + 1.8) / Math.max(1, totalLengthMeters);
      if (dtPad <= halfLenT && Math.abs(lateral - pad.lateralCenter) <= pad.widthMeters * 0.5 + kartHalfW) {
        boostTimer = Math.max(boostTimer, 1.55);
        speed = Math.max(speed, DRIVE_CONSTANTS.MAX_SPEED * 0.98);
        boostPadCooldown = 0.65;
        padHitCounter += 1;
        break;
      }
    }
  }

  // Wheel rotation
  wheelSpin += (speed * dt) / DRIVE_CONSTANTS.WHEEL_RADIUS;

  return {
    t,
    lateral,
    headingOffset,
    speed,
    steerAngle,
    driftDir,
    driftCharge,
    boostTimer,
    wallHitTimer,
    wheelSpin,
    distanceDriven,
    lap,
    lapProgress,
    boostPadCooldown,
    padHitCounter,
  };
}
