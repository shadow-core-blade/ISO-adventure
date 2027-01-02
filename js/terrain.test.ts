import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEA_LEVEL,
  DEFAULT_TERRAIN_CONFIG,
  BIOME_ID,
  BIOME_NAME,
  BIOME_RARITY,
  BIOME_SCALE_SPEC,
  setTerrainConfig,
  getSeaLevel,
  WATER_KIND,
  WATER_RARITY,
  NO_WATER_TOP,
  height,
  biome,
  hydrologyAt,
  sampleClimate,
  sampleRiverNetwork,
  staticWaterAt,
  isCaveAt,
  caveDensityAt,
  overhangCarveAt,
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

test('pure procedural configuration removes height map and defines exact biome scales & rarities', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  assert.equal((DEFAULT_TERRAIN_CONFIG as Record<string, unknown>).mode, undefined);
  assert.equal((DEFAULT_TERRAIN_CONFIG as Record<string, unknown>).heightmapEnabled, undefined);
  assert.equal((DEFAULT_TERRAIN_CONFIG as Record<string, unknown>).perlinEnabled, undefined);
  assert.equal((DEFAULT_TERRAIN_CONFIG as Record<string, unknown>).profilePoints, undefined);
  assert.equal(DEFAULT_TERRAIN_CONFIG.cavesEnabled, true);
  assert.equal(DEFAULT_TERRAIN_CONFIG.erosionEnabled, true);
  assert.equal(DEFAULT_TERRAIN_CONFIG.riversEnabled, true);
  assert.equal(SEA_LEVEL, 0);
  assert.equal(getSeaLevel(), 0);
  assert.ok(WATER_RARITY >= 2.0);
  assert.deepEqual(BIOME_RARITY, {
    plain: 'spawn',
    forest: 'common',
    sand: 'uncommon',
    snow: 'uncommon',
    meadow: 'normal',
    mountain: 'unrare',
    ocean: 'rare',
    island: 'normal',
  });
  assert.deepEqual(BIOME_SCALE_SPEC, {
    macroMin: 300,
    macroMax: 450,
    sandMin: 200,
    sandMax: 300,
    snowMin: 90,
    snowMax: 200,
  });
});

test('spawn area (0,0) is a dry walkable Plains clearing with zero rivers or caves', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  for (let x = -18; x <= 18; x += 2) {
    for (let z = -18; z <= 18; z += 2) {
      if (Math.hypot(x, z) >= 19) continue;
      const info = hydrologyAt(x, z);
      assert.equal(info.biomeId, BIOME_ID.PLAIN, `expected plain spawn at (${x},${z}), got ${BIOME_NAME[info.biomeId]}`);
      assert.equal(biome(x, z, info.h), 'plain');
      assert.equal(info.waterTop, NO_WATER_TOP, `spawn must stay dry at (${x},${z})`);
      assert.equal(info.isRiver, false, `spawn must have no rivers at (${x},${z})`);
      assert.ok(info.h >= 1 && info.h <= 7, `spawn height ${info.h} should be calm walkable plain`);
      assert.equal(isCaveAt(x, info.h, z, info.h, info.mtnMask), false, `spawn surface must stay solid at (${x},${z})`);
      assert.equal(isCaveAt(x, info.h - 2, z, info.h, info.mtnMask), false, `spawn subsurface must stay solid at (${x},${z})`);
    }
  }
});

test('all 8 biomes generate with rare water, zero stray inland lakes, and strict temperature coherence (no snow touching sand)', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  const step = 20;
  const map = sampleBiomeMap(0, 0, 180, step); // 3600 x 3600 blocks
  const total = map.size * map.size;
  const pct: Record<string, number> = {};
  for (const name of BIOME_NAME) {
    pct[name] = ((map.counts[name] || 0) / total) * 100;
  }

  for (const name of BIOME_NAME) {
    assert.ok((map.counts[name] || 0) > 0, `expected biome '${name}' in world sample`);
  }

  // Rarity & scarcity invariants
  assert.ok(pct.forest > pct.plain, `forest (${pct.forest.toFixed(2)}%) should be common`);
  assert.ok(pct.forest > pct.ocean, `forest should exceed rare ocean`);
  assert.ok(pct.ocean > 0.5 && pct.ocean < 12, `ocean must be rare (<12%), got ${pct.ocean.toFixed(2)}%`);
  assert.ok(pct.sand > 0.5 && pct.sand < 12, `sand must be uncommon, got ${pct.sand.toFixed(2)}%`);
  assert.ok(pct.snow > 0.5 && pct.snow < 10, `snow must be uncommon, got ${pct.snow.toFixed(2)}%`);
  assert.ok(pct.mountain > 5, `mountain should be unrare, got ${pct.mountain.toFixed(2)}%`);

  // Rare water + zero stray inland lakes
  let waterCols = 0;
  let strayLakes = 0;
  let snowSandTouches = 0;
  let snowTempSum = 0;
  let snowTempCount = 0;
  let sandTempSum = 0;
  let sandTempCount = 0;

  for (let gz = 0; gz < map.size; gz++) {
    for (let gx = 0; gx < map.size; gx++) {
      const cell = map.cells[gz * map.size + gx];
      assert.ok(cell.h >= DEFAULT_TERRAIN_CONFIG.minHeight && cell.h <= DEFAULT_TERRAIN_CONFIG.maxHeight);
      if (cell.waterTop !== NO_WATER_TOP && cell.h < cell.waterTop) {
        waterCols++;
        const info = hydrologyAt(cell.x, cell.z);
        if (info.kind === WATER_KIND.LAKE) strayLakes++;
      }
      if (cell.biomeId === BIOME_ID.SNOW) {
        snowTempSum += cell.temp;
        snowTempCount++;
      } else if (cell.biomeId === BIOME_ID.SAND) {
        sandTempSum += cell.temp;
        sandTempCount++;
      }
      if (gx + 1 < map.size) {
        const right = map.cells[gz * map.size + (gx + 1)];
        if (
          (cell.biomeId === BIOME_ID.SNOW && right.biomeId === BIOME_ID.SAND) ||
          (cell.biomeId === BIOME_ID.SAND && right.biomeId === BIOME_ID.SNOW)
        ) {
          snowSandTouches++;
        }
      }
      if (gz + 1 < map.size) {
        const down = map.cells[(gz + 1) * map.size + gx];
        if (
          (cell.biomeId === BIOME_ID.SNOW && down.biomeId === BIOME_ID.SAND) ||
          (cell.biomeId === BIOME_ID.SAND && down.biomeId === BIOME_ID.SNOW)
        ) {
          snowSandTouches++;
        }
      }
    }
  }

  const waterPct = (waterCols / total) * 100;
  assert.ok(waterPct < 12, `overall water should stay rare (<12%), got ${waterPct.toFixed(2)}%`);
  assert.equal(strayLakes, 0, 'inland ground must not spawn stray random lakes');
  assert.equal(snowSandTouches, 0, 'freezing snow and hot sand must never touch directly');
  assert.ok(snowTempSum / snowTempCount < 0.36, 'snow biome must sit in cold climate belt');
  assert.ok(sandTempSum / sandTempCount > 0.62, 'sand biome must sit in hot climate belt');
});

test('sampleClimate returns normalized [0,1] temperature and moisture maps', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  for (let x = -800; x <= 800; x += 200) {
    for (let z = -800; z <= 800; z += 200) {
      const c = sampleClimate(x, z);
      assert.ok(c.temp >= 0 && c.temp <= 1);
      assert.ok(c.moisture >= 0 && c.moisture <= 1);
    }
  }
});

test('3D density fields generate underground caves, caverns, and mountain cliff overhangs', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  let caveAir = 0;
  let caveSolid = 0;
  let overhangCarves = 0;

  for (let x = -1200; x <= 1200; x += 24) {
    for (let z = -1200; z <= 1200; z += 24) {
      const info = hydrologyAt(x, z);
      assert.ok(caveDensityAt(x, DEFAULT_TERRAIN_CONFIG.minHeight + 1, z, info.h, info.mtnMask) > 0, 'bedrock stays solid');

      for (let y = info.h - 5; y >= Math.max(DEFAULT_TERRAIN_CONFIG.minHeight + 6, info.h - 26); y -= 3) {
        if (isCaveAt(x, y, z, info.h, info.mtnMask)) {
          caveAir++;
          assert.equal(terrainBlockCodeAt(x, y, z), 0, 'terrainBlockCodeAt returns 0 inside cave air');
        } else {
          caveSolid++;
        }
      }

      if (info.biomeId === BIOME_ID.MOUNTAIN && info.mtnMask > 0.35) {
        for (let y = info.h - 2; y >= info.h - 7; y--) {
          if (overhangCarveAt(x, y, z, info.h, info.mtnMask)) {
            overhangCarves++;
          }
        }
      }
    }
  }

  assert.ok(caveAir > 60, `expected 3D underground caves, found ${caveAir}`);
  assert.ok(caveSolid > caveAir, 'solid rock should outnumber cave air');
  assert.ok(overhangCarves > 5, `expected 3D mountain cliff overhangs, found ${overhangCarves}`);
});

test('river network channels carry downhill flow vectors and respect riversEnabled toggle', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  const map = sampleBiomeMap(0, 0, 100, 16);
  let verifiedRivers = 0;
  for (const cell of map.cells) {
    if (!cell.isRiver) continue;
    const info = hydrologyAt(cell.x, cell.z);
    assert.equal(info.waterTop, SEA_LEVEL);
    assert.ok(info.h < SEA_LEVEL, 'river bed must sit below sea level');
    assert.ok(Math.hypot(info.flowX, info.flowZ) > 0.5, 'river must have normalized flow vector');
    const colWater = staticWaterAt(cell.x, SEA_LEVEL, cell.z);
    assert.ok(colWater && colWater.kind === WATER_KIND.RIVER);
    verifiedRivers++;
  }
  assert.ok(verifiedRivers > 5, `expected active river network channels, found ${verifiedRivers}`);

  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, riversEnabled: false });
  const offSample = sampleRiverNetwork(150, 150, 150, 150, 212);
  assert.equal(offSample.isRiver, false);
  const offMap = sampleBiomeMap(0, 0, 48, 20);
  assert.equal(offMap.rivers, 0, 'rivers must be zero when disabled');
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
});

test('toggling cavesEnabled and erosionEnabled updates terrain deterministically', () => {
  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, cavesEnabled: false });
  assert.equal(isCaveAt(100, -14, 100, 10, 0.8), false);
  assert.equal(overhangCarveAt(100, 6, 100, 10, 0.8), false);

  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, erosionEnabled: false });
  const heightsWithoutErosion: number[] = [];
  for (let x = -400; x <= 400; x += 20) heightsWithoutErosion.push(height(x, 180));

  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, erosionEnabled: true });
  let erosionDiffs = 0;
  for (let i = 0, x = -400; x <= 400; x += 20, i++) {
    if (height(x, 180) !== heightsWithoutErosion[i]) erosionDiffs++;
  }
  assert.ok(erosionDiffs > 0, 'enabling hydraulic erosion should shape hill/valley heights');
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
});

test('sampleTerrainCrossSection2D returns valid geological slice, cave cavities, and chunk boundaries stay continuous', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  const slice = sampleTerrainCrossSection2D(-160, 0, 96, 3, -28, 44);
  assert.equal(slice.cols, 96);
  assert.equal(slice.columns.length, 96);
  assert.equal(slice.solidMask.length, 96 * (44 - -28 + 1));
  assert.ok(slice.caveCount > 0, '2D cross-section should capture 3D caves');

  let totalProps = 0;
  for (let cx = -8; cx <= 8; cx += 2) {
    for (let cz = -8; cz <= 8; cz += 2) {
      totalProps += collectChunkBiomeProps(cx, cz, 16, (_wx: number, _wy: number, _wz: number, code: number) => {
        assert.ok(code > 0 && code <= 46, `invalid biome prop block code ${code}`);
      });
    }
  }
  assert.ok(totalProps > 80, `expected biome flora/trees across chunks, emitted ${totalProps}`);

  for (const bx of [-32, -16, 0, 16, 32, 128]) {
    for (let z = -24; z <= 24; z += 6) {
      const hLeft = height(bx - 1, z);
      const hRight = height(bx, z);
      assert.ok(Math.abs(hRight - hLeft) <= 22, `seam jump at x=${bx}, z=${z}: ${hLeft} -> ${hRight}`);
    }
  }
});

test('height() matches cached hydrologyAt().h identically', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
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
});
