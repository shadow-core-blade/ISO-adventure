import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEA_LEVEL,
  DEFAULT_BASE_HEIGHT,
  DEFAULT_TERRAIN_CONFIG,
  BIOME_ID,
  BIOME_NAME,
  BIOME_RARITY,
  setTerrainConfig,
  getSeaLevel,
  WATER_KIND,
  NO_WATER_TOP,
  height,
  biome,
  hydrologyAt,
  sampleClimate,
  sampleRiverNetwork,
  staticWaterAt,
  isSubmergedSandAt,
  isCaveAt,
  caveDensityAt,
  overhangCarveAt,
  hasExposedCaveInColumn,
  sampleBiomePropAnchor,
  sampleBiomeMap,
  sampleTerrainCrossSection2D,
  collectChunkBiomeProps,
  terrainBlockCodeAt,
} from './terrain.js';
import {
  ABSOLUTE_MAX_RENDER_DISTANCE,
  MAX_AUTO_RENDER_DISTANCE,
  computeAutoScanRadius,
  computeAutoFogRange,
} from './auto-distance.js';

test('configuration enforces single Plains biome, seaLevel 0, default terrain height 1, zero caves, and zero natural water', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  assert.equal(SEA_LEVEL, 0);
  assert.equal(DEFAULT_BASE_HEIGHT, 1);
  assert.equal(getSeaLevel(), 0);
  assert.equal(DEFAULT_TERRAIN_CONFIG.seaLevel, 0);
  assert.equal(DEFAULT_TERRAIN_CONFIG.cavesEnabled, false);
  assert.equal(DEFAULT_TERRAIN_CONFIG.riversEnabled, false);
  assert.equal(DEFAULT_TERRAIN_CONFIG.erosionEnabled, true);

  assert.equal(BIOME_RARITY.plain, 'active');
  for (const name of ['forest', 'sand', 'snow', 'meadow', 'mountain', 'ocean', 'island'] as const) {
    assert.equal(BIOME_RARITY[name], 'removed', `biome '${name}' must be removed`);
  }

  // Trying to re-enable caves or natural rivers is sanitized back to false
  const cfg = setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, cavesEnabled: true, riversEnabled: true });
  assert.equal(cfg.cavesEnabled, false);
  assert.equal(cfg.riversEnabled, false);
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
});

test('spawn area (0,0) is a flat, dry, walkable Plains clearing at exact height 1', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  for (let x = -10; x <= 10; x++) {
    for (let z = -10; z <= 10; z++) {
      if (Math.hypot(x, z) > 10) continue;
      const info = hydrologyAt(x, z);
      assert.equal(info.biomeId, BIOME_ID.PLAIN);
      assert.equal(biome(x, z, info.h), 'plain');
      assert.equal(info.h, 1, `expected spawn pad at exact height 1 at (${x},${z}), got ${info.h}`);
      assert.equal(info.waterTop, NO_WATER_TOP);
      assert.equal(info.kind, WATER_KIND.NONE);
      assert.equal(info.isRiver, false);
      assert.equal(isCaveAt(x, info.h - 2, z, info.h, 0), false);
    }
  }
  // Verify smooth transitions everywhere near spawn (max step <= 1 block!)
  let maxStep = 0;
  for (let i = -300; i < 300; i++) {
    maxStep = Math.max(maxStep, Math.abs(height(i + 1, 0) - height(i, 0)));
    maxStep = Math.max(maxStep, Math.abs(height(0, i + 1) - height(0, i)));
  }
  assert.ok(maxStep <= 1, `expected ultra-smooth plains terrain near spawn (max step <= 1), got ${maxStep}`);
});

test('entire world is 100% dry Plains biome at height >= 1 with zero rivers, lakes, or oceans', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  const map = sampleBiomeMap(0, 0, 120, 40); // 4,800 x 4,800 blocks
  const total = map.size * map.size;

  assert.equal(map.counts.plain, total, '100% of world cells must be plain biome');
  assert.equal(map.rivers, 0, 'rivers must be 0');
  for (const name of BIOME_NAME) {
    if (name === 'plain') continue;
    assert.equal(map.counts[name] || 0, 0, `removed biome '${name}' must have 0 cells`);
  }

  let heightOneCount = 0;
  let minH = Infinity;
  let maxH = -Infinity;

  for (const cell of map.cells) {
    if (cell.h === 1) heightOneCount++;
    if (cell.h < minH) minH = cell.h;
    if (cell.h > maxH) maxH = cell.h;
    assert.equal(cell.biomeId, BIOME_ID.PLAIN);
    assert.equal(cell.biomeName, 'plain');
    assert.equal(cell.isRiver, false);
    assert.equal(cell.waterTop, NO_WATER_TOP, `cell (${cell.x},${cell.z}) must have no natural water`);
    assert.equal(staticWaterAt(cell.x, SEA_LEVEL, cell.z), null);
    assert.equal(staticWaterAt(cell.x, cell.h, cell.z), null);
    assert.equal(isSubmergedSandAt(cell.x, cell.h, cell.z), false);
    assert.ok(cell.h >= 1, `dry plains must stay >= 1 at (${cell.x},${cell.z}), got ${cell.h}`);
  }

  const heightOnePct = (heightOneCount / total) * 100;
  assert.ok(heightOnePct >= 30, `default terrain height 1 should dominate plains, got ${heightOnePct.toFixed(1)}%`);
  assert.equal(minH, 1);
  assert.ok(maxH <= 8, `plains hills must stay gentle (<=8), got ${maxH}`);

  const rivSample = sampleRiverNetwork(350, 350, 350, 350, 495);
  assert.equal(rivSample.isRiver, false);
  assert.equal(rivSample.mask, 0);
});

test('caves, overhangs, trees, flowers, and cacti are completely removed', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  for (let x = -800; x <= 800; x += 80) {
    for (let z = -800; z <= 800; z += 80) {
      const info = hydrologyAt(x, z);
      assert.equal(info.mtnMask, 0);
      assert.equal(sampleBiomePropAnchor(x, z), null);
      assert.equal(hasExposedCaveInColumn(x, z, info.h, 0), false);
      assert.equal(overhangCarveAt(x, info.h - 2, z, info.h, 0.9), false);
      for (let y = info.h; y >= Math.max(DEFAULT_TERRAIN_CONFIG.minHeight + 2, info.h - 16); y -= 4) {
        assert.equal(caveDensityAt(x, y, z, info.h, 0), 1.0);
        assert.equal(isCaveAt(x, y, z, info.h, 0), false);
        assert.ok(terrainBlockCodeAt(x, y, z) > 0, `solid ground must have no cave air at (${x},${y},${z})`);
      }
    }
  }
  let totalProps = 0;
  for (let cx = -12; cx <= 12; cx += 2) {
    for (let cz = -12; cz <= 12; cz += 2) {
      totalProps += collectChunkBiomeProps(cx, cz, 16, () => { totalProps++; });
    }
  }
  assert.equal(totalProps, 0, 'zero trees, flowers, or cacti should be emitted');

  const slice = sampleTerrainCrossSection2D(-160, 0, 96, 3, -28, 36);
  assert.equal(slice.caveCount, 0);
  assert.equal(slice.overhangCount, 0);
});

test('sampleClimate returns normalized temperate Plains climate values', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  for (let x = -1200; x <= 1200; x += 600) {
    for (let z = -1200; z <= 1200; z += 600) {
      const c = sampleClimate(x, z);
      assert.ok(c.temp >= 0 && c.temp <= 1);
      assert.ok(c.moisture >= 0 && c.moisture <= 1);
    }
  }
});

test('height() matches cached hydrologyAt().h identically and chunk boundaries stay seamless', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  for (const [x, z] of [[0, 0], [24, -4], [42, -26], [50, -33], [-1329, 1808], [120, -200], [-450, 380], [900, 900]]) {
    assert.equal(height(x, z), hydrologyAt(x, z).h);
  }
  for (const bx of [-64, -32, -16, 0, 16, 32, 64, 128, 512]) {
    for (let z = -32; z <= 32; z += 4) {
      assert.ok(Math.abs(height(bx, z) - height(bx - 1, z)) <= 1, `unexpected seam step at x=${bx}, z=${z}`);
    }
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
});
