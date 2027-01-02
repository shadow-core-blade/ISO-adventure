import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEA_LEVEL,
  CLASSIC_SEA_LEVEL,
  DEFAULT_TERRAIN_CONFIG,
  setTerrainConfig,
  getSeaLevel,
  WATER_KIND,
  MOUNTAIN_KIND,
  MOUNTAIN_RARITY,
  WATER_RARITY,
  NO_WATER_TOP,
  height,
  biome,
  hydrologyAt,
  staticWaterAt,
  isSubmergedSandAt,
} from './terrain.js';
import {
  ABSOLUTE_MAX_RENDER_DISTANCE,
  MAX_AUTO_RENDER_DISTANCE,
  computeAutoScanRadius,
  computeAutoFogRange,
} from './auto-distance.js';

test('default constants anchor Perlin Profile at sea level 0 and preserve Classic mode at 64', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  assert.equal(SEA_LEVEL, 0);
  assert.equal(getSeaLevel(), 0);
  setTerrainConfig({ mode: 'classic' });
  assert.equal(getSeaLevel(), CLASSIC_SEA_LEVEL);
  assert.equal(CLASSIC_SEA_LEVEL, 64);
  assert.equal(WATER_RARITY, 1.3);
  assert.deepEqual(MOUNTAIN_RARITY, {
    sharp_peak: 0.8,
    rounded: 0.9,
    flat_top: 1.0,
    jagged: 1.0,
    massive_range: 1.3,
  });
});

test('classic mode: spawn area is completely dry grass plains near Y=64 with zero fixed water landmarks', () => {
  setTerrainConfig({ mode: 'classic' });
  for (let x = -19; x <= 19; x++) {
    for (let z = -19; z <= 19; z++) {
      if (Math.hypot(x, z) >= 20) continue;
      const info = hydrologyAt(x, z);
      assert.equal(info.waterTop, NO_WATER_TOP, `expected dry spawn at (${x},${z})`);
      assert.equal(info.kind, WATER_KIND.NONE);
      assert.equal(info.mountainKind, MOUNTAIN_KIND.NONE);
      assert.ok(info.h >= CLASSIC_SEA_LEVEL && info.h <= 68, `unexpected spawn height ${info.h} at (${x},${z})`);
      assert.equal(info.isSand, false, `spawn must stay grass at (${x},${z})`);
      assert.equal(biome(x, z, info.h), 'grass');
      assert.equal(isSubmergedSandAt(x, info.h, z), false);
    }
  }
  assert.notEqual(hydrologyAt(50, -33).kind, WATER_KIND.WATERFALL);
});

test('classic mode: normal plains stay strictly within Y=62..68, center near Y=64, and remain 100% grass', () => {
  setTerrainConfig({ mode: 'classic' });
  let plainCols = 0;
  let plainSum = 0;
  let drySandCount = 0;
  for (let x = -1600; x <= 1600; x += 20) {
    for (let z = -1600; z <= 1600; z += 20) {
      const info = hydrologyAt(x, z);
      if (info.mountainKind !== MOUNTAIN_KIND.NONE || info.kind !== WATER_KIND.NONE) continue;
      plainCols++;
      plainSum += info.h;
      assert.ok(
        info.h >= 62 && info.h <= 68,
        `plain height ${info.h} outside 62..68 at (${x},${z})`
      );
      if (info.isSand) {
        drySandCount++;
      } else {
        assert.equal(biome(x, z, info.h), 'grass');
      }
      assert.equal(isSubmergedSandAt(x, info.h, z), false);
    }
  }
  const avg = plainSum / plainCols;
  assert.ok(plainCols > 10000, 'should sample broad plains');
  assert.ok(avg >= 63.2 && avg <= 66.2, `expected plains mean near 64-65, got ${avg.toFixed(2)}`);
  assert.equal(drySandCount, 0, 'dry plains must have zero sand outside water');
});

test('classic mode: sand mask matches biome(), covers underwater beds ONLY, and never leaks onto dry ground or mountains', () => {
  let wetSandCount = 0;
  let mountainSandCount = 0;
  let drySandCount = 0;
  for (let x = -400; x <= 400; x += 4) {
    for (let z = -400; z <= 400; z += 4) {
      const info = hydrologyAt(x, z);
      assert.equal(biome(x, z, info.h), info.isSand ? 'sand' : 'grass');
      if (info.mountainKind !== MOUNTAIN_KIND.NONE && info.isSand) {
        mountainSandCount++;
      }
      if (info.waterTop !== NO_WATER_TOP && info.kind !== WATER_KIND.WATERFALL && info.h < info.waterTop) {
        if (Math.hypot(x, z) >= 20 && info.mountainKind === MOUNTAIN_KIND.NONE) {
          assert.equal(info.isSand, true, `underwater bed at (${x},${z}) must be sand`);
          assert.equal(isSubmergedSandAt(x, info.h, z), true);
          wetSandCount++;
        }
      } else if (info.isSand) {
        drySandCount++;
      }
    }
  }
  assert.equal(mountainSandCount, 0, 'mountains must never get sand mask');
  assert.ok(wetSandCount > 50, 'should find submerged sand beds under procedural water');
  assert.equal(drySandCount, 0, 'sand must never generate outside water');
});

test('all five mountain archetypes generate and obey target rarity ordering (0.8 > 0.9 > 1.0 > 1.3)', () => {
  let total = 0;
  const counts = {
    [MOUNTAIN_KIND.SHARP_PEAK]: 0,
    [MOUNTAIN_KIND.ROUNDED]: 0,
    [MOUNTAIN_KIND.FLAT_TOP]: 0,
    [MOUNTAIN_KIND.JAGGED]: 0,
    [MOUNTAIN_KIND.MASSIVE_RANGE]: 0,
  };
  const maxH = {
    [MOUNTAIN_KIND.SHARP_PEAK]: 0,
    [MOUNTAIN_KIND.ROUNDED]: 0,
    [MOUNTAIN_KIND.FLAT_TOP]: 0,
    [MOUNTAIN_KIND.JAGGED]: 0,
    [MOUNTAIN_KIND.MASSIVE_RANGE]: 0,
  };

  for (let x = -2400; x <= 2400; x += 20) {
    for (let z = -2400; z <= 2400; z += 20) {
      if (Math.hypot(x, z) < 300) continue;
      total++;
      const info = hydrologyAt(x, z);
      const mk = info.mountainKind;
      if (mk !== MOUNTAIN_KIND.NONE) {
        counts[mk]++;
        if (info.h > maxH[mk]) maxH[mk] = info.h;
      }
    }
  }

  for (const mk of [
    MOUNTAIN_KIND.SHARP_PEAK,
    MOUNTAIN_KIND.ROUNDED,
    MOUNTAIN_KIND.FLAT_TOP,
    MOUNTAIN_KIND.JAGGED,
    MOUNTAIN_KIND.MASSIVE_RANGE,
  ]) {
    assert.ok(counts[mk] > 50, `expected archetype ${mk} to appear across world`);
    assert.ok(maxH[mk] <= 126, `expected archetype ${mk} to stay <= 126, got ${maxH[mk]}`);
  }

  const pSharp = counts[MOUNTAIN_KIND.SHARP_PEAK] / total;
  const pRound = counts[MOUNTAIN_KIND.ROUNDED] / total;
  const pFlat = counts[MOUNTAIN_KIND.FLAT_TOP] / total;
  const pJagged = counts[MOUNTAIN_KIND.JAGGED] / total;
  const pMassive = counts[MOUNTAIN_KIND.MASSIVE_RANGE] / total;

  assert.ok(pSharp > pRound, `Sharp Peak (0.8: ${(pSharp * 100).toFixed(2)}%) > Rounded (0.9: ${(pRound * 100).toFixed(2)}%)`);
  assert.ok(pRound > pFlat, `Rounded (0.9: ${(pRound * 100).toFixed(2)}%) > Flat-Top (1.0: ${(pFlat * 100).toFixed(2)}%)`);
  assert.ok(pRound > pJagged, `Rounded (0.9: ${(pRound * 100).toFixed(2)}%) > Jagged (1.0: ${(pJagged * 100).toFixed(2)}%)`);
  assert.ok(pFlat > pMassive, `Flat-Top (1.0: ${(pFlat * 100).toFixed(2)}%) > Massive Range (1.3: ${(pMassive * 100).toFixed(2)}%)`);
  assert.ok(pJagged > pMassive, `Jagged (1.0: ${(pJagged * 100).toFixed(2)}%) > Massive Range (1.3: ${(pMassive * 100).toFixed(2)}%)`);
  assert.ok(maxH[MOUNTAIN_KIND.MASSIVE_RANGE] >= 110, `Massive Mountain Range should tower >= 110, got ${maxH[MOUNTAIN_KIND.MASSIVE_RANGE]}`);
});

test('oceans, lakes, and rivers stay rarer and report valid waterTop === SEA_LEVEL (64)', () => {
  let total = 0;
  let oceanCols = 0;
  let lakeCols = 0;
  let riverCols = 0;

  for (let x = -2400; x <= 2400; x += 20) {
    for (let z = -2400; z <= 2400; z += 20) {
      if (Math.hypot(x, z) < 300) continue;
      total++;
      const info = hydrologyAt(x, z);
      if (info.kind === WATER_KIND.OCEAN) {
        oceanCols++;
        assert.equal(info.waterTop, CLASSIC_SEA_LEVEL);
        assert.ok(info.h < CLASSIC_SEA_LEVEL);
      } else if (info.kind === WATER_KIND.LAKE) {
        lakeCols++;
        assert.equal(info.waterTop, CLASSIC_SEA_LEVEL);
        assert.ok(info.h < CLASSIC_SEA_LEVEL);
      } else if (info.kind === WATER_KIND.RIVER) {
        riverCols++;
        assert.equal(info.waterTop, CLASSIC_SEA_LEVEL);
        assert.ok(info.h < CLASSIC_SEA_LEVEL);
        assert.ok(Math.hypot(info.flowX, info.flowZ) > 0.5);
      }
    }
  }

  const oceanPct = (oceanCols / total) * 100;
  const lakePct = (lakeCols / total) * 100;
  const riverPct = (riverCols / total) * 100;
  assert.ok(oceanPct > 0.8 && oceanPct < 4.5, `unexpected ocean ratio ${oceanPct.toFixed(2)}%`);
  assert.ok(lakePct > 0.6 && lakePct < 3.5, `unexpected lake ratio ${lakePct.toFixed(2)}%`);
  assert.ok(riverPct > 3.0 && riverPct < 10.5, `unexpected river ratio ${riverPct.toFixed(2)}%`);
});

test('rare cliff waterfalls anchor cleanly to real steep mountain drops', () => {
  let wfCount = 0;
  for (let x = -1200; x <= 1200; x += 2) {
    for (let z = -1200; z <= 1200; z += 2) {
      const info = hydrologyAt(x, z);
      if (info.kind !== WATER_KIND.WATERFALL) continue;
      wfCount++;
      assert.ok(info.mountainKind !== MOUNTAIN_KIND.NONE && info.mountainKind !== MOUNTAIN_KIND.ROUNDED);
      assert.ok(info.wfDrop >= 5, `expected steep waterfall drop >= 5, got ${info.wfDrop}`);
      const mid = staticWaterAt(x, info.wfBase + 1, z);
      assert.ok(mid && mid.falling, 'waterfall column should be marked falling');
    }
  }
  assert.ok(wfCount > 0, 'rare mountain cliff waterfalls should exist across large scan');
  assert.ok(wfCount < 2500, `waterfalls should remain genuinely rare, found ${wfCount}`);
});

test('height() matches cached hydrologyAt().h identically', () => {
  for (const [x, z] of [[0, 0], [24, -4], [42, -26], [50, -33], [-1329, 1808], [120, -200], [-450, 380], [900, 900]]) {
    assert.equal(height(x, z), hydrologyAt(x, z).h);
  }
});

test('auto-distance supports Developer maxRenderDistance up to 400 and configurable fogStartPercent', () => {
  assert.equal(MAX_AUTO_RENDER_DISTANCE, 30);
  assert.equal(ABSOLUTE_MAX_RENDER_DISTANCE, 400);
  const rDefault = computeAutoScanRadius({ cameraDistance: 1200, maxDistance: 30 });
  const rHigh = computeAutoScanRadius({ cameraDistance: 1200, maxDistance: 400 });
  assert.equal(rDefault, 30);
  assert.ok(rHigh > 30 && rHigh <= 400, `expected high radius > 30, got ${rHigh}`);
  const fTight = computeAutoFogRange(40, 16, 1, 20);
  const fFar = computeAutoFogRange(40, 16, 1, 80);
  assert.ok(fTight.fogStart < fFar.fogStart);
  assert.equal(fTight.fogEnd, fFar.fogEnd);
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
});
