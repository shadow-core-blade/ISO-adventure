import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SURVIVAL_MAX_HP,
  SURVIVAL_MAX_HUNGER,
  calcFallDamage,
  getVitalIconStates,
  eatFoodState,
  stepSurvivalNeeds,
  computeTouchCameraDelta,
  computePinchFovDelta,
  clampTouchInertia,
  analyzeSkinDimensions
} from './survival.js';
import { CREATIVE_MENU_IDS, CREATIVE_ITEMS, filterCreativeItems } from './items.js';

test('calcFallDamage obeys safe drop <= 3.25 blocks and scales lethal drops cleanly', () => {
  assert.equal(calcFallDamage(0), 0);
  assert.equal(calcFallDamage(3.25), 0);
  assert.equal(calcFallDamage(4.0), 1);
  assert.equal(calcFallDamage(8.5), 5);
  assert.equal(calcFallDamage(50), SURVIVAL_MAX_HP);
});

test('getVitalIconStates renders 10 crisp full/half/empty states', () => {
  assert.deepEqual(getVitalIconStates(20), Array(10).fill('full'));
  assert.deepEqual(getVitalIconStates(0), Array(10).fill('empty'));
  const mixed = getVitalIconStates(15);
  assert.equal(mixed.filter(s => s === 'full').length, 7);
  assert.equal(mixed[7], 'half');
  assert.equal(mixed[8], 'empty');
  assert.equal(mixed[9], 'empty');
});

test('eatFoodState prevents wasting food when hunger is full and restores when hungry', () => {
  const fullRes = eatFoodState({ hp: 16, hunger: SURVIVAL_MAX_HUNGER, saturation: 2 }, 'apple');
  assert.equal(fullRes.consumed, false);

  const hungryRes = eatFoodState({ hp: 12, hunger: 14, saturation: 0 }, 'cooked_beef');
  assert.equal(hungryRes.consumed, true);
  assert.equal(hungryRes.hunger, SURVIVAL_MAX_HUNGER);
  assert.equal(hungryRes.saturation, 6.4);
});

test('stepSurvivalNeeds drains exhaustion on sprinting, regenerates HP at high hunger, and starves down to 1 HP', () => {
  const afterSprint = stepSurvivalNeeds(
    { hp: 20, hunger: 20, saturation: 0, exhaustion: 3.9, regenTimer: 0, starveTimer: 0 },
    { dt: 0.25, moving: true, sprinting: true, jumped: true, hungerEnabled: true }
  );
  assert.equal(afterSprint.hunger, 19);

  const afterRegen = stepSurvivalNeeds(
    { hp: 14, hunger: 19, saturation: 2, exhaustion: 0, regenTimer: 1.75, starveTimer: 0 },
    { dt: 0.1, moving: false, hungerEnabled: true }
  );
  assert.equal(afterRegen.hp, 15);

  const atOneHp = stepSurvivalNeeds(
    { hp: 1, hunger: 0, saturation: 0, exhaustion: 0, regenTimer: 0, starveTimer: 4.0 },
    { dt: 0.1, moving: false, hungerEnabled: true }
  );
  assert.equal(atOneHp.hp, 1);
});

test('computeTouchCameraDelta moves pitch naturally and computePinchFovDelta zooms FOV smoothly', () => {
  const dragDown = computeTouchCameraDelta(0, 20, 1.0, false);
  assert.ok(dragDown.dPitch > 0);
  const dragUp = computeTouchCameraDelta(0, -20, 1.0, false);
  assert.ok(dragUp.dPitch < 0);
  const inverted = computeTouchCameraDelta(0, 20, 1.0, true);
  assert.ok(inverted.dPitch < 0);
  const swipeRight = computeTouchCameraDelta(20, 0, 1.0, false);
  assert.ok(swipeRight.dYaw < 0);

  // Two-finger spread apart zooms in (decreases FOV), pinch together zooms out (increases FOV)
  assert.ok(computePinchFovDelta(100, 125) < 0);
  assert.ok(computePinchFovDelta(125, 100) > 0);
  // High-frequency tiny moves must not be dropped
  assert.ok(Math.abs(computePinchFovDelta(120, 120.3)) > 0);
  assert.equal(computePinchFovDelta(4, 100), 0);

  const clamped = clampTouchInertia(12, -9);
  assert.equal(clamped.vYaw, 3.6);
  assert.equal(clamped.vPitch, -2.4);
});

test('Creative menu strictly exposes only Grass Block, Dirt, Stone, Torch, Water Bucket, and Empty Bucket', () => {
  assert.deepEqual(CREATIVE_MENU_IDS, ['grass', 'dirt', 'stone', 'torch', 'water_bucket', 'empty_bucket']);
  assert.deepEqual(CREATIVE_ITEMS.map(it => it.id), ['grass', 'dirt', 'stone', 'torch', 'water_bucket', 'empty_bucket']);
  assert.deepEqual(filterCreativeItems('blocks', '').map(it => it.id), ['grass', 'dirt', 'stone']);
  assert.deepEqual(filterCreativeItems('utility', '').map(it => it.id), ['torch', 'water_bucket', 'empty_bucket']);
  assert.deepEqual(filterCreativeItems('all', 'water').map(it => it.id), ['water_bucket']);
  assert.deepEqual(filterCreativeItems('all', 'bucket').map(it => it.id), ['water_bucket', 'empty_bucket']);
});

test('analyzeSkinDimensions validates 64x64 modern, 64x32 legacy, HD multiples, and rejects invalid ratios', () => {
  assert.deepEqual(analyzeSkinDimensions(64, 64), { valid: true, format: 'modern', targetSize: 64, srcWidth: 64, srcHeight: 64 });
  assert.deepEqual(analyzeSkinDimensions(128, 64), { valid: true, format: 'legacy', targetSize: 64, srcWidth: 128, srcHeight: 64 });
  assert.equal(analyzeSkinDimensions(32, 32).valid, false);
  assert.equal(analyzeSkinDimensions(100, 64).valid, false);
});
