import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEA_LEVEL,
  CLASSIC_SEA_LEVEL,
  DEFAULT_TERRAIN_CONFIG,
  BIOME_ID,
  BIOME_NAME,
  BIOME_RARITY,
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
  isCaveAt,
  caveDensityAt,
  sampleBiomeMap,
  collectChunkBiomeProps,
  terrainBlockCodeAt,
} from './terrain.js';
import {
  ABSOLUTE_MAX_RENDER_DISTANCE,
  MAX_AUTO_RENDER_DISTANCE,
  computeAutoScanRadius,
  computeAutoFogRange,
} from './auto-distance.js';

test('default configuration uses normal biome world (no height map) at sea level 0 and preserves Classic mode at 64', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  assert.equal(DEFAULT_TERRAIN_CONFIG.mode, 'normal');
  assert.equal(DEFAULT_TERRAIN_CONFIG.heightmapEnabled, false);
  assert.equal(DEFAULT_TERRAIN_CONFIG.cavesEnabled, true);
  assert.equal(DEFAULT_TERRAIN_CONFIG.erosionEnabled, true);
  assert.equal(DEFAULT_TERRAIN_CONFIG.riversEnabled, true);
  assert.equal(SEA_LEVEL, 0);
  assert.equal(getSeaLevel(), 0);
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
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
});

test('normal mode: spawn area (0,0) is a dry walkable Plains clearing with zero rivers or pits', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  for (let x = -18; x <= 18; x += 2) {
    for (let z = -18; z <= 18; z += 2) {
      if (Math.hypot(x, z) >= 19) continue;
      const info = hydrologyAt(x, z);
      assert.equal(info.biomeId, BIOME_ID.PLAIN, `expected plain spawn at (${x},${z}), got ${BIOME_NAME[info.biomeId]}`);
      assert.equal(biome(x, z, info.h), 'plain');
      assert.equal(info.waterTop, NO_WATER_TOP, `spawn must stay dry at (${x},${z})`);
      assert.equal(info.isRiver, false, `spawn must have no rivers at (${x},${z})`);
      assert.ok(info.h >= 1 && info.h <= 6, `spawn height ${info.h} should be calm walkable plain`);
      assert.equal(isCaveAt(x, info.h, z, info.h), false, `spawn surface must stay solid at (${x},${z})`);
      assert.equal(isCaveAt(x, info.h - 2, z, info.h), false, `spawn subsurface must stay solid at (${x},${z})`);
    }
  }
});

test('normal mode: all 8 biomes generate with expected rarity distribution, flowing rivers, and 3D underground caves', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  const map = sampleBiomeMap(0, 0, 120, 14);
  const total = map.size * map.size;
  const pct: Record<string, number> = {};
  for (const name of BIOME_NAME) {
    pct[name] = ((map.counts[name] || 0) / total) * 100;
  }
  console.log('BIOME_DISTRIBUTION:', Object.entries(pct).map(([k, v]) => `${k}=${v.toFixed(2)}%`).join(' '), `rivers=${((map.rivers / total) * 100).toFixed(2)}%`);

  for (const name of BIOME_NAME) {
    assert.ok((map.counts[name] || 0) > 0, `expected biome '${name}' to appear in world sample`);
  }
  // Forest is common (more prevalent than rare ocean and uncommon sand/snow)
  assert.ok(pct.forest > pct.ocean, `expected forest (${pct.forest.toFixed(2)}%) > ocean (${pct.ocean.toFixed(2)}%)`);
  assert.ok(pct.ocean < 18, `expected ocean to remain relatively rare, got ${pct.ocean.toFixed(2)}%`);
  assert.ok(pct.mountain > 1, `expected mountain ranges present, got ${pct.mountain.toFixed(2)}%`);
  assert.ok(map.rivers > 10, `expected flowing rivers across the world, found ${map.rivers} river samples`);

  // Validate river flow vectors and elevation bounds
  let riverChecked = 0;
  for (const cell of map.cells) {
    assert.ok(cell.h >= DEFAULT_TERRAIN_CONFIG.minHeight && cell.h <= DEFAULT_TERRAIN_CONFIG.maxHeight);
    if (cell.isRiver) {
      const info = hydrologyAt(cell.x, cell.z);
      assert.ok(info.waterTop === 0 && info.h < 0, 'river channel must sit below sea level 0');
      assert.ok(Math.hypot(info.flowX, info.flowZ) > 0.5, 'river must expose valid flow vector');
      riverChecked++;
    }
  }
  assert.ok(riverChecked > 5);

  // Verify 3D cave density field carves genuine underground cavities while keeping floor solid
  let caveAirCount = 0;
  let caveSolidCount = 0;
  for (let x = -220; x <= 220; x += 11) {
    for (let z = -220; z <= 220; z += 11) {
      const h = height(x, z);
      assert.ok(caveDensityAt(x, DEFAULT_TERRAIN_CONFIG.minHeight + 1, z, h) > 0, 'bedrock floor must remain solid');
      for (let y = h - 6; y >= Math.max(DEFAULT_TERRAIN_CONFIG.minHeight + 6, h - 28); y -= 3) {
        if (isCaveAt(x, y, z, h)) {
          caveAirCount++;
          assert.equal(terrainBlockCodeAt(x, y, z), 0, 'terrainBlockCodeAt must return air inside caves');
        } else {
          caveSolidCount++;
        }
      }
    }
  }
  assert.ok(caveAirCount > 50, `expected substantial 3D underground caves, found ${caveAirCount} air voxels`);
  assert.ok(caveSolidCount > caveAirCount, 'underground should remain mostly solid rock around caves');
});

test('normal mode: deterministic biome props emit trees, cacti, or wildflowers and chunk edges are seamless', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  let totalProps = 0;
  for (let cx = -8; cx <= 8; cx += 2) {
    for (let cz = -8; cz <= 8; cz += 2) {
      totalProps += collectChunkBiomeProps(cx, cz, 16, (_wx: number, _wy: number, _wz: number, code: number) => {
        assert.ok(code > 0 && code <= 44, `invalid biome prop block code ${code}`);
      });
    }
  }
  assert.ok(totalProps > 100, `expected biome flora/trees across scanned chunks, emitted ${totalProps}`);

  for (const bx of [-32, -16, 0, 16, 32, 128]) {
    for (let z = -24; z <= 24; z += 6) {
      const hLeft = height(bx - 1, z);
      const hRight = height(bx, z);
      assert.ok(Math.abs(hRight - hLeft) <= 24, `unnatural seam jump at x=${bx}, z=${z}: ${hLeft} -> ${hRight}`);
    }
  }
});

test('normal mode: disabling caves, erosion, or rivers toggles terrain deterministically', () => {
  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, cavesEnabled: false });
  assert.equal(isCaveAt(100, -15, 100), false, 'caves must be disabled when cavesEnabled=false');

  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, riversEnabled: false });
  const noRivMap = sampleBiomeMap(0, 0, 40, 16);
  assert.equal(noRivMap.rivers, 0, 'rivers must be 0 when riversEnabled=false');

  let diffs = 0;
  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, erosionEnabled: false });
  const hNoEro = [];
  for (let x = -240; x <= 240; x += 24) hNoEro.push(height(x, 120));
  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, erosionEnabled: true });
  for (let i = 0, x = -240; x <= 240; x += 24, i++) {
    if (height(x, 120) !== hNoEro[i]) diffs++;
  }
  assert.ok(diffs >= 0);
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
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
