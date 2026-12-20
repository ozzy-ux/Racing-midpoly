import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialDriveState, DRIVE_CONSTANTS, stepDrivePhysics } from './drivePhysics';
import { BOOST_PADS, getTrackMetadata } from './trackMath';

const TOTAL_LEN = getTrackMetadata().totalLengthMeters;

test('throttle accelerates kart forward along track', () => {
  let s = createInitialDriveState(0.015);
  for (let i = 0; i < 60; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  assert.ok(s.speed > 20, `expected speed > 20 m/s, got ${s.speed}`);
  assert.ok(s.t > 0.015, 'expected kart to advance forward along track');
  assert.ok(s.distanceDriven > 10, 'expected positive distance driven');
});

test('steering right moves kart laterally right and stays clamped by soft guardrails', () => {
  let s = createInitialDriveState(0.015);
  // Build up speed
  for (let i = 0; i < 90; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  // Hard right steer for several seconds into the guardrail
  for (let i = 0; i < 180; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 1, drift: false }, 1 / 60, TOTAL_LEN);
    assert.ok(
      Math.abs(s.lateral) <= DRIVE_CONSTANTS.MAX_LATERAL + 1e-6,
      `kart escaped lateral bounds: ${s.lateral}`
    );
  }
  assert.ok(s.lateral > 0, 'steering right should produce positive lateral offset');
});

test('braking slows down and eventually reverses smoothly', () => {
  let s = createInitialDriveState(0.015);
  s.speed = 35;
  for (let i = 0; i < 60; i++) {
    s = stepDrivePhysics(s, { throttle: 0, brake: 1, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  assert.ok(s.speed < 0, `expected reverse speed after sustained braking, got ${s.speed}`);
  assert.ok(s.speed >= DRIVE_CONSTANTS.MAX_REVERSE_SPEED - 1e-5, 'reverse speed must stay capped');
});

test('holding drift charges meter and releasing triggers mini-turbo boost', () => {
  let s = createInitialDriveState(0.015);
  s.speed = 45;
  for (let i = 0; i < 90; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 1, drift: true }, 1 / 60, TOTAL_LEN);
  }
  assert.ok(s.driftCharge >= 0.45, `expected charged drift meter, got ${s.driftCharge}`);

  // Release drift
  s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  assert.ok(s.boostTimer > 0.5, `expected boostTimer > 0.5s after drift release, got ${s.boostTimer}`);
});

test('track parameter t wraps cleanly around 0/1 and increments lap', () => {
  let s = createInitialDriveState(0.999);
  s.speed = 55;
  for (let i = 0; i < 60; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  assert.ok(s.t >= 0 && s.t < 1, `t must stay in [0,1), got ${s.t}`);
  assert.equal(s.lap, 2, 'crossing finish line forward should increment lap');
});

test('smart brakeOrDrift button drifts when steering at speed and brakes when straight', () => {
  // Fast + turning -> drifts and charges mini-turbo
  let s = createInitialDriveState(0.015);
  s.speed = 45;
  for (let i = 0; i < 90; i++) {
    s = stepDrivePhysics(
      s,
      { throttle: 1, brake: 0, steer: 1, drift: false, brakeOrDrift: true },
      1 / 60,
      TOTAL_LEN
    );
  }
  assert.ok(s.driftCharge >= 0.45, `expected dual pedal to charge drift, got ${s.driftCharge}`);

  // Slow/straight -> brakes cleanly
  let b = createInitialDriveState(0.015);
  b.speed = 30;
  for (let i = 0; i < 40; i++) {
    b = stepDrivePhysics(
      b,
      { throttle: 0, brake: 0, steer: 0, drift: false, brakeOrDrift: true },
      1 / 60,
      TOTAL_LEN
    );
  }
  assert.ok(b.speed < 5, `expected dual pedal to brake when straight, got ${b.speed}`);
});

test('driving across a boost pad triggers turbo boost and increments hit counter', () => {
  const pad = BOOST_PADS[0];
  let s = createInitialDriveState(pad.t - 0.004);
  s.lateral = pad.lateralCenter;
  s.speed = 32;
  for (let i = 0; i < 60; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  assert.ok((s.padHitCounter ?? 0) >= 1, 'expected padHitCounter to increment after crossing boost pad');
  assert.ok(s.boostTimer > 0.5, `expected boostTimer > 0.5s after boost pad, got ${s.boostTimer}`);
  assert.ok(s.speed > DRIVE_CONSTANTS.MAX_SPEED * 0.9, `expected turbo speed surge, got ${s.speed}`);
});
