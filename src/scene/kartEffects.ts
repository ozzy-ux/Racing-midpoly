import * as THREE from 'three';

export interface KartEffectsUpdateInput {
  pos: THREE.Vector3;
  fwd: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  speed: number;
  drifting: boolean;
  driftDir: -1 | 0 | 1;
  driftCharge: number;
  boosting: boolean;
  wallHit: boolean;
  padTriggered: boolean;
  dt: number;
}

export interface KartEffectsRig {
  group: THREE.Group;
  update: (input: KartEffectsUpdateInput) => void;
  burstAt: (pos: THREE.Vector3, colorHex: number, count?: number, upwardSpeed?: number) => void;
  celebrateAt: (pos: THREE.Vector3, up: THREE.Vector3) => void;
  reset: () => void;
  dispose: () => void;
}

interface ParticleSlot {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: number;
  color: THREE.Color;
}

/**
 * Zero-GC voxel VFX rig mounted to the scene:
 * - Rear-wheel drift sparks (cyan -> amber -> gold when mini-turbo ready)
 * - Guardrail scrape spark burst
 * - Twin exhaust boost streaks
 * - Boost-pad / turbo shockwave ring flush with the road deck
 * - Fading tire skid & cyan boost trail marks
 */
export function createKartEffects(): KartEffectsRig {
  const group = new THREE.Group();
  group.name = 'KartEffects';

  const SPARK_COUNT = 96;
  const STREAK_COUNT = 72;
  const MARK_COUNT = 160;

  // --- 1. Drift & Wall-Scrape Sparks ---
  const sparkGeom = new THREE.BoxGeometry(0.16, 0.16, 0.52);
  const sparkMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sparkMesh = new THREE.InstancedMesh(sparkGeom, sparkMat, SPARK_COUNT);
  sparkMesh.frustumCulled = false;
  sparkMesh.renderOrder = 4;

  const sparks: ParticleSlot[] = Array.from({ length: SPARK_COUNT }, () => ({
    active: false,
    life: 0,
    maxLife: 0.3,
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    scale: 1,
    color: new THREE.Color(0x38e8ff),
  }));
  let sparkCursor = 0;

  // --- 2. Boost Exhaust Streaks ---
  const streakGeom = new THREE.BoxGeometry(0.18, 0.14, 1.35);
  const streakMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const streakMesh = new THREE.InstancedMesh(streakGeom, streakMat, STREAK_COUNT);
  streakMesh.frustumCulled = false;
  streakMesh.renderOrder = 4;

  const streaks: ParticleSlot[] = Array.from({ length: STREAK_COUNT }, () => ({
    active: false,
    life: 0,
    maxLife: 0.25,
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    scale: 1,
    color: new THREE.Color(0x38e8ff),
  }));
  let streakCursor = 0;

  // --- 3. Road-Flush Tire Skid & Boost Marks ---
  const markGeom = new THREE.PlaneGeometry(0.46, 1.5);
  markGeom.rotateX(-Math.PI * 0.5);
  const markMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const markMesh = new THREE.InstancedMesh(markGeom, markMat, MARK_COUNT);
  markMesh.frustumCulled = false;
  markMesh.renderOrder = 2;

  const markAges = new Float32Array(MARK_COUNT);
  const markActive = new Uint8Array(MARK_COUNT);
  const markMatrices = Array.from({ length: MARK_COUNT }, () => new THREE.Matrix4());
  let markCursor = 0;
  let markAccum = 0;

  // --- 4. Expanding Shockwave Ring (boost pad / mini-turbo burst) ---
  const ringGeom = new THREE.RingGeometry(1.4, 2.2, 24);
  ringGeom.rotateX(-Math.PI * 0.5);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const shockRing = new THREE.Mesh(ringGeom, ringMat);
  shockRing.visible = false;
  shockRing.renderOrder = 5;
  let ringLife = 0;
  const RING_MAX_LIFE = 0.42;

  // --- 5. Spinning Voxel Debris & Victory Confetti Burst Pool ---
  const DEBRIS_COUNT = 180;
  const debrisGeom = new THREE.BoxGeometry(0.36, 0.36, 0.36);
  const debrisMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
  });
  const debrisMesh = new THREE.InstancedMesh(debrisGeom, debrisMat, DEBRIS_COUNT);
  debrisMesh.frustumCulled = false;
  debrisMesh.renderOrder = 5;

  const debris: ParticleSlot[] = Array.from({ length: DEBRIS_COUNT }, () => ({
    active: false,
    life: 0,
    maxLife: 0.85,
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    scale: 1,
    color: new THREE.Color(0xff4d6d),
  }));
  const debrisRot = new Float32Array(DEBRIS_COUNT * 3);
  const debrisSpin = new Float32Array(DEBRIS_COUNT * 3);
  const debrisGravity = new Float32Array(DEBRIS_COUNT);
  let debrisCursor = 0;

  group.add(sparkMesh, streakMesh, markMesh, shockRing, debrisMesh);

  // Pre-allocated scratch helpers (zero GC per frame)
  const _mat4 = new THREE.Matrix4();
  const _zeroMat4 = new THREE.Matrix4().makeScale(0, 0, 0);
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _pos = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _zAxis = new THREE.Vector3(0, 0, 1);
  const _basis = new THREE.Matrix4();
  const _leftVec = new THREE.Vector3();
  const _colCyan = new THREE.Color(0x38e8ff);
  const _colGold = new THREE.Color(0xfbbf24);
  const _colWhite = new THREE.Color(0xf8fafc);
  const _colCoral = new THREE.Color(0xff6b4a);
  const _colSkid = new THREE.Color(0x0b1222);
  const _tmpColor = new THREE.Color();

  // Initialize hidden matrices so nothing flashes at world origin
  for (let i = 0; i < SPARK_COUNT; i++) {
    sparkMesh.setMatrixAt(i, _zeroMat4);
    sparkMesh.setColorAt(i, _colCyan);
  }
  for (let i = 0; i < STREAK_COUNT; i++) {
    streakMesh.setMatrixAt(i, _zeroMat4);
    streakMesh.setColorAt(i, _colCyan);
  }
  for (let i = 0; i < MARK_COUNT; i++) {
    markMesh.setMatrixAt(i, _zeroMat4);
    markMesh.setColorAt(i, _colSkid);
  }
  for (let i = 0; i < DEBRIS_COUNT; i++) {
    debrisMesh.setMatrixAt(i, _zeroMat4);
    debrisMesh.setColorAt(i, _colGold);
  }
  sparkMesh.instanceMatrix.needsUpdate = true;
  streakMesh.instanceMatrix.needsUpdate = true;
  markMesh.instanceMatrix.needsUpdate = true;
  debrisMesh.instanceMatrix.needsUpdate = true;
  if (sparkMesh.instanceColor) sparkMesh.instanceColor.needsUpdate = true;
  if (streakMesh.instanceColor) streakMesh.instanceColor.needsUpdate = true;
  if (markMesh.instanceColor) markMesh.instanceColor.needsUpdate = true;
  if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;

  let prevBoosting = false;
  let sparkAccum = 0;
  let streakAccum = 0;
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const spawnSpark = (
    origin: THREE.Vector3,
    vel: THREE.Vector3,
    color: THREE.Color,
    maxLife: number,
    scale: number
  ) => {
    const slot = sparks[sparkCursor];
    sparkCursor = (sparkCursor + 1) % SPARK_COUNT;
    slot.active = true;
    slot.life = 0;
    slot.maxLife = maxLife;
    slot.pos.copy(origin);
    slot.vel.copy(vel);
    slot.scale = scale;
    slot.color.copy(color);
  };

  const spawnStreak = (
    origin: THREE.Vector3,
    vel: THREE.Vector3,
    color: THREE.Color,
    maxLife: number,
    scale: number
  ) => {
    const slot = streaks[streakCursor];
    streakCursor = (streakCursor + 1) % STREAK_COUNT;
    slot.active = true;
    slot.life = 0;
    slot.maxLife = maxLife;
    slot.pos.copy(origin);
    slot.vel.copy(vel);
    slot.scale = scale;
    slot.color.copy(color);
  };

  const triggerRing = (pos: THREE.Vector3, up: THREE.Vector3, color: THREE.Color) => {
    shockRing.position.copy(pos).addScaledVector(up, 0.25);
    shockRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    shockRing.scale.setScalar(1);
    ringMat.color.copy(color);
    ringMat.opacity = 0.92;
    shockRing.visible = true;
    ringLife = RING_MAX_LIFE;
  };

  const _euler = new THREE.Euler();
  const _debrisCol = new THREE.Color();
  const _confettiPalette = [0xfbbf24, 0x38e8ff, 0xff4d6d, 0xc084fc, 0x34d399, 0xf8fafc];

  const burstAt = (pos: THREE.Vector3, colorHex: number, count = 26, upwardSpeed = 12) => {
    _debrisCol.setHex(colorHex);
    for (let k = 0; k < count; k++) {
      const idx = debrisCursor;
      debrisCursor = (debrisCursor + 1) % DEBRIS_COUNT;
      const slot = debris[idx];
      slot.active = true;
      slot.life = 0;
      slot.maxLife = 0.55 + rand() * 0.55;
      slot.pos.copy(pos);
      slot.pos.y += 0.6 + rand() * 0.8;
      const angle = rand() * Math.PI * 2;
      const spd = 6 + rand() * 16;
      slot.vel.set(Math.cos(angle) * spd, upwardSpeed * (0.45 + rand() * 0.9), Math.sin(angle) * spd);
      slot.scale = 0.75 + rand() * 1.15;
      slot.color.copy(rand() > 0.25 ? _debrisCol : _colWhite);
      debrisRot[idx * 3] = rand() * 6.28;
      debrisRot[idx * 3 + 1] = rand() * 6.28;
      debrisRot[idx * 3 + 2] = rand() * 6.28;
      debrisSpin[idx * 3] = (rand() - 0.5) * 14;
      debrisSpin[idx * 3 + 1] = (rand() - 0.5) * 14;
      debrisSpin[idx * 3 + 2] = (rand() - 0.5) * 14;
      debrisGravity[idx] = 26;
    }
  };

  const celebrateAt = (pos: THREE.Vector3, up: THREE.Vector3) => {
    for (let k = 0; k < 56; k++) {
      const idx = debrisCursor;
      debrisCursor = (debrisCursor + 1) % DEBRIS_COUNT;
      const slot = debris[idx];
      slot.active = true;
      slot.life = 0;
      slot.maxLife = 1.8 + rand() * 1.4;
      slot.pos.copy(pos).addScaledVector(up, 2.5 + rand() * 3.5);
      slot.pos.x += (rand() - 0.5) * 12;
      slot.pos.z += (rand() - 0.5) * 12;
      const angle = rand() * Math.PI * 2;
      const spd = 4 + rand() * 12;
      slot.vel.set(Math.cos(angle) * spd, 12 + rand() * 16, Math.sin(angle) * spd);
      slot.scale = 0.7 + rand() * 0.9;
      slot.color.setHex(_confettiPalette[k % _confettiPalette.length]);
      debrisRot[idx * 3] = rand() * 6.28;
      debrisRot[idx * 3 + 1] = rand() * 6.28;
      debrisRot[idx * 3 + 2] = rand() * 6.28;
      debrisSpin[idx * 3] = (rand() - 0.5) * 12;
      debrisSpin[idx * 3 + 1] = (rand() - 0.5) * 12;
      debrisSpin[idx * 3 + 2] = (rand() - 0.5) * 12;
      debrisGravity[idx] = 10.5;
    }
  };

  const reset = () => {
    ringLife = 0;
    shockRing.visible = false;
    prevBoosting = false;
    for (let i = 0; i < SPARK_COUNT; i++) {
      sparks[i].active = false;
      sparkMesh.setMatrixAt(i, _zeroMat4);
    }
    for (let i = 0; i < STREAK_COUNT; i++) {
      streaks[i].active = false;
      streakMesh.setMatrixAt(i, _zeroMat4);
    }
    for (let i = 0; i < MARK_COUNT; i++) {
      markActive[i] = 0;
      markMesh.setMatrixAt(i, _zeroMat4);
    }
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      debris[i].active = false;
      debrisMesh.setMatrixAt(i, _zeroMat4);
    }
    sparkMesh.instanceMatrix.needsUpdate = true;
    streakMesh.instanceMatrix.needsUpdate = true;
    markMesh.instanceMatrix.needsUpdate = true;
    debrisMesh.instanceMatrix.needsUpdate = true;
  };

  const update = (input: KartEffectsUpdateInput) => {
    const { pos, fwd, right, up, speed, drifting, driftCharge, boosting, wallHit, padTriggered, dt } = input;
    const absSpeed = Math.abs(speed);

    // Trigger expanding shockwave on boost pad or fresh mini-turbo
    if (padTriggered || (boosting && !prevBoosting)) {
      triggerRing(pos, up, padTriggered ? _colGold : _colCyan);
    }
    prevBoosting = boosting;

    // Emit rear-wheel drift sparks
    if (drifting && absSpeed > 16) {
      sparkAccum += dt * (driftCharge >= 0.45 ? 110 : 72);
      const sparkColor =
        driftCharge >= 0.8 ? _colWhite : driftCharge >= 0.45 ? _colGold : _colCyan;
      while (sparkAccum >= 1) {
        sparkAccum -= 1;
        const side = rand() > 0.5 ? 1 : -1;
        _pos
          .copy(pos)
          .addScaledVector(fwd, -1.25)
          .addScaledVector(right, side * 1.15)
          .addScaledVector(up, 0.22);
        const spreadR = (rand() - 0.5) * 6 + side * (2.5 + rand() * 3.5);
        const spreadU = 2.8 + rand() * 4.5;
        const spreadB = -6 - absSpeed * 0.22 - rand() * 4;
        _dir
          .set(0, 0, 0)
          .addScaledVector(right, spreadR)
          .addScaledVector(up, spreadU)
          .addScaledVector(fwd, spreadB);
        spawnSpark(_pos, _dir, sparkColor, 0.18 + rand() * 0.16, driftCharge >= 0.45 ? 1.3 : 0.95);
      }
    } else {
      sparkAccum = 0;
    }

    // Emit guardrail scrape sparks
    if (wallHit && absSpeed > 10) {
      for (let k = 0; k < 4; k++) {
        const side = rand() > 0.5 ? 1 : -1;
        _pos
          .copy(pos)
          .addScaledVector(fwd, (rand() - 0.5) * 1.4)
          .addScaledVector(right, side * 1.35)
          .addScaledVector(up, 0.55);
        _dir
          .set(0, 0, 0)
          .addScaledVector(right, -side * (2 + rand() * 4))
          .addScaledVector(up, 3.5 + rand() * 5)
          .addScaledVector(fwd, -4 - rand() * 6);
        spawnSpark(_pos, _dir, rand() > 0.4 ? _colCoral : _colGold, 0.22 + rand() * 0.18, 1.35);
      }
    }

    // Emit twin exhaust boost streaks
    if (boosting) {
      streakAccum += dt * 78;
      while (streakAccum >= 1) {
        streakAccum -= 1;
        const side = rand() > 0.5 ? 1 : -1;
        _pos
          .copy(pos)
          .addScaledVector(fwd, -1.9)
          .addScaledVector(right, side * (0.48 + rand() * 0.18))
          .addScaledVector(up, 0.52 + (rand() - 0.5) * 0.14);
        _dir
          .set(0, 0, 0)
          .addScaledVector(fwd, -26 - rand() * 14)
          .addScaledVector(right, (rand() - 0.5) * 2.5)
          .addScaledVector(up, (rand() - 0.5) * 1.8);
        _tmpColor.copy(rand() > 0.35 ? _colCyan : rand() > 0.4 ? _colGold : _colWhite);
        spawnStreak(_pos, _dir, _tmpColor, 0.14 + rand() * 0.11, 0.9 + rand() * 0.65);
      }
    } else {
      streakAccum = 0;
    }

    // Drop fading tire marks flush on road during drift or boost
    if ((drifting || boosting) && absSpeed > 15) {
      markAccum += dt * absSpeed;
      if (markAccum >= 1.25) {
        markAccum = 0;
        _leftVec.copy(right).negate();
        _basis.makeBasis(_leftVec, up, fwd);
        _quat.setFromRotationMatrix(_basis);
        const markCol = boosting ? _colCyan : _colSkid;
        for (const side of [-1, 1]) {
          const idx = markCursor;
          markCursor = (markCursor + 1) % MARK_COUNT;
          _pos
            .copy(pos)
            .addScaledVector(fwd, -1.25)
            .addScaledVector(right, side * 1.05)
            .addScaledVector(up, 0.09);
          _scale.set(boosting ? 1.15 : 0.95, 1, 1);
          markMatrices[idx].compose(_pos, _quat, _scale);
          markAges[idx] = 0;
          markActive[idx] = 1;
          markMesh.setMatrixAt(idx, markMatrices[idx]);
          markMesh.setColorAt(idx, markCol);
        }
        if (markMesh.instanceColor) markMesh.instanceColor.needsUpdate = true;
      }
    } else {
      markAccum = 0;
    }

    // Advance sparks
    let sparkDirty = false;
    let sparkColorDirty = false;
    for (let i = 0; i < SPARK_COUNT; i++) {
      const p = sparks[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        sparkMesh.setMatrixAt(i, _zeroMat4);
        sparkDirty = true;
        continue;
      }
      p.vel.y -= 18 * dt;
      p.pos.addScaledVector(p.vel, dt);
      const t = p.life / p.maxLife;
      const s = p.scale * (1 - t * 0.72);
      _dir.copy(p.vel).normalize();
      _quat.setFromUnitVectors(_zAxis, _dir);
      _scale.set(s, s, s * (1.2 + (1 - t) * 0.8));
      _mat4.compose(p.pos, _quat, _scale);
      sparkMesh.setMatrixAt(i, _mat4);
      sparkMesh.setColorAt(i, p.color);
      sparkDirty = true;
      sparkColorDirty = true;
    }
    if (sparkDirty) sparkMesh.instanceMatrix.needsUpdate = true;
    if (sparkColorDirty && sparkMesh.instanceColor) sparkMesh.instanceColor.needsUpdate = true;

    // Advance exhaust streaks
    let streakDirty = false;
    let streakColorDirty = false;
    for (let i = 0; i < STREAK_COUNT; i++) {
      const p = streaks[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        streakMesh.setMatrixAt(i, _zeroMat4);
        streakDirty = true;
        continue;
      }
      p.pos.addScaledVector(p.vel, dt);
      const t = p.life / p.maxLife;
      const s = p.scale * (1 - t * 0.85);
      _dir.copy(p.vel).normalize();
      _quat.setFromUnitVectors(_zAxis, _dir);
      _scale.set(s, s, s * (1.3 + t * 1.1));
      _mat4.compose(p.pos, _quat, _scale);
      streakMesh.setMatrixAt(i, _mat4);
      streakMesh.setColorAt(i, p.color);
      streakDirty = true;
      streakColorDirty = true;
    }
    if (streakDirty) streakMesh.instanceMatrix.needsUpdate = true;
    if (streakColorDirty && streakMesh.instanceColor) streakMesh.instanceColor.needsUpdate = true;

    // Fade old tire marks gradually
    let markDirty = false;
    for (let i = 0; i < MARK_COUNT; i++) {
      if (!markActive[i]) continue;
      markAges[i] += dt;
      if (markAges[i] > 3.6) {
        markActive[i] = 0;
        markMesh.setMatrixAt(i, _zeroMat4);
        markDirty = true;
      }
    }
    if (markDirty) markMesh.instanceMatrix.needsUpdate = true;

    // Animate shockwave ring
    if (ringLife > 0) {
      ringLife = Math.max(0, ringLife - dt);
      const progress = 1 - ringLife / RING_MAX_LIFE;
      const ringScale = 1 + progress * 6.5;
      shockRing.scale.setScalar(ringScale);
      ringMat.opacity = (1 - progress) * 0.85;
      if (ringLife <= 0) {
        shockRing.visible = false;
      }
    }
    // Advance spinning debris & victory confetti
    let debrisDirty = false;
    let debrisColorDirty = false;
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const p = debris[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        debrisMesh.setMatrixAt(i, _zeroMat4);
        debrisDirty = true;
        continue;
      }
      p.vel.y -= debrisGravity[i] * dt;
      p.vel.multiplyScalar(1 - Math.min(0.9, dt * (debrisGravity[i] < 15 ? 0.65 : 0.25)));
      p.pos.addScaledVector(p.vel, dt);
      debrisRot[i * 3] += debrisSpin[i * 3] * dt;
      debrisRot[i * 3 + 1] += debrisSpin[i * 3 + 1] * dt;
      debrisRot[i * 3 + 2] += debrisSpin[i * 3 + 2] * dt;
      _euler.set(debrisRot[i * 3], debrisRot[i * 3 + 1], debrisRot[i * 3 + 2]);
      _quat.setFromEuler(_euler);
      const t = p.life / p.maxLife;
      const s = p.scale * (1 - t * 0.7);
      _scale.set(s, s * 0.65, s);
      _mat4.compose(p.pos, _quat, _scale);
      debrisMesh.setMatrixAt(i, _mat4);
      debrisMesh.setColorAt(i, p.color);
      debrisDirty = true;
      debrisColorDirty = true;
    }
    if (debrisDirty) debrisMesh.instanceMatrix.needsUpdate = true;
    if (debrisColorDirty && debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;
  };

  return {
    group,
    update,
    burstAt,
    celebrateAt,
    reset,
    dispose: () => {
      sparkGeom.dispose();
      sparkMat.dispose();
      streakGeom.dispose();
      streakMat.dispose();
      markGeom.dispose();
      markMat.dispose();
      ringGeom.dispose();
      ringMat.dispose();
      debrisGeom.dispose();
      debrisMat.dispose();
    },
  };
}
