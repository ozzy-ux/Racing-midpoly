import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addPickupToInventory,
  consumeSelectedPowerUp,
  createAiRacers,
  createInitialPickups,
  cycleInventorySlot,
  MAX_INVENTORY_SLOTS,
  POWER_UP_ORDER,
  POWER_UPS,
  sortRaceStandings,
  stepAiRacer,
} from './raceSystem';
import { getTrackMetadata, TRACK_WIDTH } from './trackMath';

const TOTAL_LEN = getTrackMetadata().totalLengthMeters;

test('all 8 Blur-style power-ups exist and spawn cleanly across the 3.5 km circuit', () => {
  assert.equal(POWER_UP_ORDER.length, 8);
  const pickups = createInitialPickups();
  assert.ok(pickups.length >= 36, `expected rich pickup coverage, got ${pickups.length}`);
  const seen = new Set(pickups.map((p) => p.type));
  for (const type of POWER_UP_ORDER) {
    assert.ok(POWER_UPS[type], `missing metadata for ${type}`);
    assert.ok(seen.has(type), `power-up ${type} should spawn on track`);
  }
  for (const pk of pickups) {
    assert.ok(pk.t >= 0 && pk.t < 1, `pickup t out of range: ${pk.t}`);
    assert.ok(Math.abs(pk.lateral) < TRACK_WIDTH * 0.5 - 1.0, `pickup too close to wall: ${pk.lateral}`);
  }
});

test('3-slot Blur power-up inventory adds, cycles, caps at 3, and consumes cleanly', () => {
  const inv = { slots: [], selectedIndex: 0 };
  assert.equal(addPickupToInventory(inv, 'nitro'), true);
  assert.equal(addPickupToInventory(inv, 'shunt'), true);
  assert.equal(addPickupToInventory(inv, 'shield'), true);
  assert.equal(addPickupToInventory(inv, 'bolt'), false, 'inventory must cap at 3 slots');
  assert.equal(inv.slots.length, MAX_INVENTORY_SLOTS);

  cycleInventorySlot(inv, 1);
  assert.equal(inv.selectedIndex, 1);
  assert.equal(consumeSelectedPowerUp(inv), 'shunt');
  assert.equal(inv.slots.length, 2);
  assert.deepEqual(inv.slots, ['nitro', 'shield']);
});

test('AI racers never duplicate player driver, stay inside road bounds, and rank accurately', () => {
  const roster = [
    { driverId: 'fox', name: 'Fox', primaryColor: 0xff6b1a },
    { driverId: 'penguin', name: 'Penguin', primaryColor: 0x1f2f6b },
    { driverId: 'duck', name: 'Duck', primaryColor: 0xffd23f },
    { driverId: 'elephant', name: 'Elephant', primaryColor: 0x8c7cf0 },
    { driverId: 'frog', name: 'Frog', primaryColor: 0x43c65e },
    { driverId: 'lion', name: 'Lion', primaryColor: 0xf4a236 },
  ];
  const ais = createAiRacers(roster, 'fox');
  assert.equal(ais.length, 5);
  assert.ok(ais.every((a) => a.driverId !== 'fox'));

  const pickups = createInitialPickups();
  for (let i = 0; i < 120; i++) {
    for (const ai of ais) {
      stepAiRacer(ai, 0.05, [], pickups, 1 / 60, TOTAL_LEN, true);
      assert.ok(Math.abs(ai.lateral) <= TRACK_WIDTH * 0.5, `AI escaped road: ${ai.lateral}`);
    }
  }
  assert.ok(ais[0].speed > 20, 'AI should accelerate smoothly onto circuit');

  const sorted = sortRaceStandings(
    ais.map((a) => ({
      id: a.id,
      isPlayer: false,
      t: a.t,
      lateral: a.lateral,
      lapProgress: a.lapProgress,
      speed: a.speed,
      hp: a.hp,
      shieldTimer: a.shieldTimer,
      primaryColor: a.primaryColor,
      name: a.name,
    }))
  );
  assert.ok(sorted[0].lapProgress >= sorted[sorted.length - 1].lapProgress);
});
