import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getTrackMetadata,
  sampleTrackAt,
  sampleTrackArray,
  TRACK_WIDTH,
} from './trackMath';

test('track length is approximately one full Blur circuit (~3.5 km)', () => {
  const meta = getTrackMetadata();
  assert.ok(
    meta.totalLengthMeters >= 3300 && meta.totalLengthMeters <= 3700,
    `Expected track length between 3300m and 3700m, got ${meta.totalLengthMeters.toFixed(1)}m`
  );
  assert.ok(TRACK_WIDTH >= 18 && TRACK_WIDTH <= 26, 'Wide Blur-style racing road width');
});

test('track forms a seamless closed loop in position and tangent', () => {
  const start = sampleTrackAt(0);
  const justBeforeEnd = sampleTrackAt(0.9999);

  const posGap = Math.hypot(
    start.position.x - justBeforeEnd.position.x,
    start.position.y - justBeforeEnd.position.y,
    start.position.z - justBeforeEnd.position.z
  );
  assert.ok(posGap < 1.5, `Expected closed loop seam < 1.5m, got ${posGap.toFixed(3)}m`);

  const tanDot =
    start.tangent.x * justBeforeEnd.tangent.x +
    start.tangent.y * justBeforeEnd.tangent.y +
    start.tangent.z * justBeforeEnd.tangent.z;
  assert.ok(tanDot > 0.99, `Expected tangent continuity dot > 0.99, got ${tanDot.toFixed(4)}`);
});

test('track has dramatic elevation range, twists, and smooth bounded banking', () => {
  const meta = getTrackMetadata();
  assert.ok(
    meta.elevationSpanMeters >= 75,
    `Expected elevation span >= 75m, got ${meta.elevationSpanMeters.toFixed(1)}m`
  );
  assert.ok(
    meta.cumulativeTurnDegrees >= 900,
    `Expected rich twists & turns (>= 900 deg total), got ${meta.cumulativeTurnDegrees.toFixed(1)} deg`
  );
  assert.ok(
    meta.maxBankDegrees <= 24,
    `Expected comfortable max bank <= 24 deg, got ${meta.maxBankDegrees.toFixed(1)} deg`
  );
});

test('sampled track frames are orthonormal everywhere', () => {
  const frames = sampleTrackArray(120);
  for (const f of frames) {
    const tLen = Math.hypot(f.tangent.x, f.tangent.y, f.tangent.z);
    const nLen = Math.hypot(f.normal.x, f.normal.y, f.normal.z);
    const bLen = Math.hypot(f.binormal.x, f.binormal.y, f.binormal.z);
    assert.ok(Math.abs(tLen - 1) < 1e-4);
    assert.ok(Math.abs(nLen - 1) < 1e-4);
    assert.ok(Math.abs(bLen - 1) < 1e-4);

    const tn = f.tangent.x * f.normal.x + f.tangent.y * f.normal.y + f.tangent.z * f.normal.z;
    const tb = f.tangent.x * f.binormal.x + f.tangent.y * f.binormal.y + f.tangent.z * f.binormal.z;
    const nb = f.normal.x * f.binormal.x + f.normal.y * f.binormal.y + f.normal.z * f.binormal.z;
    assert.ok(Math.abs(tn) < 1e-4, `tangent·normal = ${tn}`);
    assert.ok(Math.abs(tb) < 1e-4, `tangent·binormal = ${tb}`);
    assert.ok(Math.abs(nb) < 1e-4, `normal·binormal = ${nb}`);
  }
});

test('non-adjacent track segments never collide (overpass has safe vertical clearance)', () => {
  const N = 400;
  const frames = sampleTrackArray(N);
  const minSafeHoriz = TRACK_WIDTH * 1.1; // decks overlap horizontally below this
  const minSafeVert = 14; // generous vertical clearance for deck thickness + headroom

  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      const idxDiff = Math.min(j - i, N - (j - i));
      if (idxDiff < 20) continue; // skip adjacent segments along same turn

      const a = frames[i].position;
      const b = frames[j].position;
      const hDist = Math.hypot(a.x - b.x, a.z - b.z);
      const vDist = Math.abs(a.y - b.y);

      if (hDist < minSafeHoriz) {
        assert.ok(
          vDist >= minSafeVert,
          `Track clearance violation between i=${i} (${a.x.toFixed(0)},${a.y.toFixed(0)},${a.z.toFixed(0)}) and j=${j} (${b.x.toFixed(0)},${b.y.toFixed(0)},${b.z.toFixed(0)}): h=${hDist.toFixed(1)}m v=${vDist.toFixed(1)}m`
        );
      }
    }
  }
});

test('turns have generous radius with zero pinched or folded inner shoulders', () => {
  const N = 720;
  const frames = sampleTrackArray(N);
  const meta = getTrackMetadata();
  const segLen = meta.totalLengthMeters / N;
  const outerShoulder = TRACK_WIDTH * 0.5 + 1.4;

  let minShoulderAlong = Infinity;
  let maxBankStepPer5m = 0;

  for (let i = 0; i < N; i++) {
    const f = frames[i];
    const next = frames[(i + 1) % N];
    const dBankDeg = Math.abs(next.bankAngle - f.bankAngle) * (180 / Math.PI);
    const per5m = dBankDeg * (5 / segLen);
    if (per5m > maxBankStepPer5m) maxBankStepPer5m = per5m;

    for (const side of [-1, 1]) {
      const dx =
        next.position.x + next.binormal.x * side * outerShoulder - (f.position.x + f.binormal.x * side * outerShoulder);
      const dy =
        next.position.y + next.binormal.y * side * outerShoulder - (f.position.y + f.binormal.y * side * outerShoulder);
      const dz =
        next.position.z + next.binormal.z * side * outerShoulder - (f.position.z + f.binormal.z * side * outerShoulder);
      const along = dx * f.tangent.x + dy * f.tangent.y + dz * f.tangent.z;
      if (along < minShoulderAlong) minShoulderAlong = along;
    }
  }

  assert.ok(
    minShoulderAlong > 1.0,
    `Expected smooth forward shoulder progression > 1.0m per segment, got ${minShoulderAlong.toFixed(2)}m`
  );
  assert.ok(
    maxBankStepPer5m <= 2.2,
    `Expected silky bank rate <= 2.2 deg per 5m, got ${maxBankStepPer5m.toFixed(2)} deg`
  );
});

