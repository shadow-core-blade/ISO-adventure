import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_HEIGHT_PROFILE,
  PROFILE_PRESETS,
  sanitizeProfilePoints,
  createPerlin2D,
  evaluateHeightProfile,
} from './perlin.js';
import {
  DEFAULT_TERRAIN_CONFIG,
  SEA_LEVEL,
  WATER_KIND,
  NO_WATER_TOP,
  setTerrainConfig,
  getTerrainConfigVersion,
  getSeaLevel,
  height,
  biome,
  hydrologyAt,
  staticWaterAt,
  isSubmergedSandAt,
  defaultHeightAt,
  sampleTerrainSlice,
} from './terrain.js';

test('2D Perlin noise stays strictly in [0, 1], is deterministic per seed, and varies across seeds', () => {
  const a = createPerlin2D(12345);
  const b = createPerlin2D(12345);
  const c = createPerlin2D(67890);

  let min = Infinity;
  let max = -Infinity;
  let diffSeedCount = 0;

  for (let x = -120; x <= 120; x += 3) {
    for (let z = -120; z <= 120; z += 3) {
      const v1 = a.noise01(x * 0.037, z * 0.037);
      const v2 = b.noise01(x * 0.037, z * 0.037);
      const v3 = c.noise01(x * 0.037, z * 0.037);
      assert.equal(v1, v2, 'same seed must produce identical output');
      assert.ok(v1 >= 0 && v1 <= 1, `noise01 out of [0,1]: ${v1}`);
      if (v1 < min) min = v1;
      if (v1 > max) max = v1;
      if (Math.abs(v1 - v3) > 1e-4) diffSeedCount++;
    }
  }

  assert.ok(min < 0.25 && max > 0.75, `expected strong dynamic range, got [${min.toFixed(3)}, ${max.toFixed(3)}]`);
  assert.ok(diffSeedCount > 1000, 'different seeds must produce distinct terrain fields');
});

test('RMS-normalized Multi-Octave FBM preserves contrast across octaves and adds crisp fine detail', () => {
  const p = createPerlin2D(424242);
  let detailDiff = 0;
  let highFreqDelta1 = 0;
  let highFreqDelta5 = 0;
  let var1 = 0;
  let var5 = 0;
  const n = 400;
  for (let i = 0; i < n; i++) {
    const x = i * 1.15;
    const z = i * 0.73;
    const a1 = p.fbm01(x, z, 1, 0.04, 2.0, 0.5);
    const b1 = p.fbm01(x + 0.35, z, 1, 0.04, 2.0, 0.5);
    const a5 = p.fbm01(x, z, 5, 0.04, 2.0, 0.5);
    const b5 = p.fbm01(x + 0.35, z, 5, 0.04, 2.0, 0.5);
    assert.ok(a1 >= 0 && a1 <= 1);
    assert.ok(a5 >= 0 && a5 <= 1);
    detailDiff += Math.abs(a5 - a1);
    highFreqDelta1 += Math.abs(b1 - a1);
    highFreqDelta5 += Math.abs(b5 - a5);
    var1 += (a1 - 0.5) * (a1 - 0.5);
    var5 += (a5 - 0.5) * (a5 - 0.5);
  }
  assert.ok(detailDiff > 10, `expected 5 octaves to add distinct organic detail (diff=${detailDiff.toFixed(3)})`);
  assert.ok(highFreqDelta5 > highFreqDelta1 * 1.25, `expected 5 octaves (${highFreqDelta5.toFixed(3)}) to have crisper fine detail than 1 octave (${highFreqDelta1.toFixed(3)})`);
  // RMS normalization must preserve octave-1 variance without washing it out toward 0.5
  assert.ok(var5 / var1 > 0.75, `expected RMS normalization to preserve contrast (ratio=${(var5 / var1).toFixed(3)})`);
});

test('DefaultHeight profile defines exact reference plateaus [-10, 5, 25] and transitions [0.25-0.33, 0.57-0.62] with 88 deg default', () => {
  // Exact piecewise mapping at default 88 deg:
  assert.equal(evaluateHeightProfile(0.00, DEFAULT_HEIGHT_PROFILE), -10);
  assert.equal(evaluateHeightProfile(0.25, DEFAULT_HEIGHT_PROFILE), -10);
  // Smooth transition 0.25..0.33 from -10 to 5
  const t1 = evaluateHeightProfile(0.29, DEFAULT_HEIGHT_PROFILE);
  assert.ok(Math.abs(t1 - (-2.5)) < 1e-6, `expected midpoint -2.5 at 0.29, got ${t1}`);
  assert.equal(evaluateHeightProfile(0.33, DEFAULT_HEIGHT_PROFILE), 5);
  assert.equal(evaluateHeightProfile(0.57, DEFAULT_HEIGHT_PROFILE), 5);
  // Smooth transition 0.57..0.62 from 5 to 25
  const t2 = evaluateHeightProfile(0.595, DEFAULT_HEIGHT_PROFILE);
  assert.ok(Math.abs(t2 - 15) < 1e-6, `expected midpoint 15 at 0.595, got ${t2}`);
  assert.equal(evaluateHeightProfile(0.62, DEFAULT_HEIGHT_PROFILE), 25);
  assert.equal(evaluateHeightProfile(1.00, DEFAULT_HEIGHT_PROFILE), 25);

  // Explicit 90 deg sharpens transitions to vertical steps at segment midpoints (0.29 and 0.595)
  assert.equal(evaluateHeightProfile(0.27, DEFAULT_HEIGHT_PROFILE, 90), -10);
  assert.equal(evaluateHeightProfile(0.31, DEFAULT_HEIGHT_PROFILE, 90), 5);
  assert.equal(evaluateHeightProfile(0.58, DEFAULT_HEIGHT_PROFILE, 90), 5);
  assert.equal(evaluateHeightProfile(0.61, DEFAULT_HEIGHT_PROFILE, 90), 25);

  // Lower cliff angles (e.g. 45 deg, 20 deg) produce wider smooth angled slopes without overlapping adjacent steps
  const mid45 = evaluateHeightProfile(0.29, DEFAULT_HEIGHT_PROFILE, 45);
  assert.ok(Math.abs(mid45 - (-2.5)) < 1e-6, `expected midpoint at -2.5 for 45 deg slope, got ${mid45}`);
  assert.ok(evaluateHeightProfile(0.20, DEFAULT_HEIGHT_PROFILE, 45) > -10);
  const gentleSlope = [0.05, 0.14, 0.22, 0.29, 0.36, 0.42].map((n) =>
    evaluateHeightProfile(n, DEFAULT_HEIGHT_PROFILE, 20)
  );
  for (let i = 1; i < gentleSlope.length; i++) {
    assert.ok(gentleSlope[i] >= gentleSlope[i - 1], 'angled height profile slope must be monotonic non-decreasing');
  }
  assert.ok(gentleSlope[gentleSlope.length - 1] > gentleSlope[0], 'angled slope must span transition cleanly');

  for (const [name, pts] of Object.entries(PROFILE_PRESETS)) {
    const clean = sanitizeProfilePoints(pts);
    assert.ok(clean.length >= 2, `preset ${name} must have >= 2 points`);
    assert.equal(clean[0][0], 0);
    assert.equal(clean[clean.length - 1][0], 1);
  }
  const unsanitized = [[0.8, 99], [0.2, -50]];
  const fixed = sanitizeProfilePoints(unsanitized);
  assert.equal(fixed[0][0], 0);
  assert.equal(fixed[0][1], -16);
  assert.equal(fixed[1][0], 1);
  assert.equal(fixed[1][1], 32);
});

test('Perlin Profile terrain matches Image 4: DefaultHeight + FBM Perlin detail, water below 0, sand ONLY underwater', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  assert.equal(SEA_LEVEL, 0);
  assert.equal(getSeaLevel(), 0);
  assert.equal(DEFAULT_TERRAIN_CONFIG.cliffAngle, 88);
  assert.equal(DEFAULT_TERRAIN_CONFIG.mapRotation, 0);

  // Immediate spawn foothold stays dry and walkable
  const spawnInfo = hydrologyAt(0, 0);
  assert.equal(spawnInfo.waterTop, NO_WATER_TOP, 'spawn (0,0) must be dry');
  assert.ok(spawnInfo.h >= 0 && spawnInfo.h <= 32, `spawn height ${spawnInfo.h} must be valid walkable land`);
  assert.equal(spawnInfo.isSand, false);

  let waterCols = 0;
  let drySand = 0;
  let dryGrass = 0;
  let maxCliffStep = 0;
  let minH = Infinity;
  let maxH = -Infinity;

  for (let x = -400; x <= 400; x += 4) {
    for (let z = -400; z <= 400; z += 4) {
      const info = hydrologyAt(x, z);
      if (info.h < minH) minH = info.h;
      if (info.h > maxH) maxH = info.h;
      assert.ok(info.h >= DEFAULT_TERRAIN_CONFIG.minHeight, `got h=${info.h} below minHeight at (${x},${z})`);
      assert.ok(info.h <= DEFAULT_TERRAIN_CONFIG.maxHeight, `got h=${info.h} above maxHeight at (${x},${z})`);
      assert.equal(biome(x, z, info.h), info.isSand ? 'sand' : 'grass');
      if (info.h < 0) {
        waterCols++;
        assert.equal(info.waterTop, 0, 'air below sea level 0 must become water');
        assert.equal(info.kind, WATER_KIND.LAKE);
        assert.equal(info.isSand, true);
        assert.equal(isSubmergedSandAt(x, info.h, z), true);
        const w = staticWaterAt(x, 0, z);
        assert.ok(w && w.static && w.topY === 0);
      } else {
        assert.equal(info.waterTop, NO_WATER_TOP, 'dry ground at or above 0 must not have water');
        if (info.isSand) {
          drySand++;
        } else {
          dryGrass++;
        }
        assert.equal(isSubmergedSandAt(x, info.h, z), false);
      }

      const nb = height(x + 1, z);
      const step = Math.abs(nb - info.h);
      if (step > maxCliffStep) maxCliffStep = step;
    }
  }

  assert.equal(drySand, 0, `sand MUST NEVER generate outside water on dry terrain (found ${drySand})`);
  assert.ok(minH <= -8 && maxH >= 23, `expected reference -10..25 plateau range, got [${minH}..${maxH}]`);
  assert.ok(waterCols > 200, `expected natural calm water lakes/inlets, found ${waterCols}`);
  assert.ok(dryGrass > 2000, `expected broad lush green grass meadows and cliffs, found ${dryGrass}`);
  assert.ok(maxCliffStep >= 2, `expected crisp stepped dirt/stone cliffs, got max step ${maxCliffStep}`);
});

test('Custom cliffAngle and 360-degree mapRotation customize heightmap cleanly while preserving water-only sand', () => {
  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, cliffAngle: 35, mapRotation: 215 });
  let drySand = 0;
  let diffsFromUnrotated = 0;
  const hRotated = [];
  for (let x = -80; x <= 80; x += 8) {
    const info = hydrologyAt(x, 32);
    hRotated.push(info.h);
    if (info.waterTop === NO_WATER_TOP && info.isSand) drySand++;
  }
  assert.equal(drySand, 0, 'dry sand must remain 0 under custom cliffAngle & mapRotation');

  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, cliffAngle: 90, mapRotation: 0 });
  for (let i = 0, x = -80; x <= 80; x += 8, i++) {
    if (height(x, 32) !== hRotated[i]) diffsFromUnrotated++;
  }
  assert.ok(diffsFromUnrotated > 3, 'rotating heightmap and changing cliff angle must reshape terrain elevations');
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
});

test('sampleTerrainSlice returns valid cross-section data matching hydrologyAt, FBM bounds, and water-only sand', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  const slice = sampleTerrainSlice(-96, 12, 96, 2);
  assert.equal(slice.length, 96);
  for (const pt of slice) {
    const info = hydrologyAt(pt.x, 12);
    assert.equal(pt.h, info.h);
    assert.equal(pt.isSand, info.isSand);
    assert.ok(pt.detail >= 0 && pt.detail <= 1);
    if (pt.waterTop === NO_WATER_TOP || pt.h >= pt.waterTop) {
      assert.equal(pt.isSand, false, 'sand must never appear outside water in terrain slice');
    }
  }
});

test('Chunk borders are seamless across positive and negative coordinates and config version increments on change', () => {
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
  const v1 = getTerrainConfigVersion();
  const sampleChunks = [-32, -16, 0, 16, 32, 128];
  for (const bx of sampleChunks) {
    for (let z = -16; z <= 16; z += 4) {
      const hLeft = height(bx - 1, z);
      const hRight = height(bx, z);
      assert.ok(Math.abs(hRight - hLeft) <= 22, `unnatural seam jump across chunk border x=${bx}, z=${z}: ${hLeft} -> ${hRight}`);
      assert.equal(height(bx, z), hydrologyAt(bx, z).h);
      assert.ok(Number.isFinite(defaultHeightAt(bx, z)));
    }
  }

  setTerrainConfig({ octaves: 5, amplitude: 4, seed: 987654 });
  const v2 = getTerrainConfigVersion();
  assert.ok(v2 > v1);
  // Rapid updates followed by authoritative forcedVersion must match exactly (worker sync contract)
  setTerrainConfig({ octaves: 3, amplitude: 2 });
  const vTarget = getTerrainConfigVersion() + 5;
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG, vTarget);
  assert.equal(getTerrainConfigVersion(), vTarget);
  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
});

test('Independent heightmapEnabled and perlinEnabled toggles match all 4 terrain states cleanly', () => {
  // 1. Height Map ON + Perlin OFF => exact stepped DefaultHeight(x, z) plateaus (-10, 5, 25)
  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, heightmapEnabled: true, perlinEnabled: false });
  const hmOnlyHeights = new Set();
  for (let x = -180; x <= 180; x += 6) {
    for (let z = -180; z <= 180; z += 6) {
      const hVal = height(x, z);
      hmOnlyHeights.add(hVal);
      if (Math.abs(x) > 10 || Math.abs(z) > 10) {
        const expected = Math.floor(defaultHeightAt(x, z));
        assert.equal(hVal, expected, `Height Map only at (${x},${z}) must equal DefaultHeight=${expected}`);
      }
      assert.equal(hydrologyAt(x, z).isSand, hVal < 0, 'sand must stay underwater-only');
    }
  }
  assert.ok(hmOnlyHeights.has(-10) && hmOnlyHeights.has(5) && hmOnlyHeights.has(25), 'Height Map only must expose -10, 5, and 25 plateaus');

  // 2. Height Map OFF + Perlin ON => rolling Perlin hills without -10..+25 cliff plateaus
  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, heightmapEnabled: false, perlinEnabled: true });
  let minPerlinOnly = Infinity;
  let maxPerlinOnly = -Infinity;
  let drySandPerlinOnly = 0;
  for (let x = -160; x <= 160; x += 6) {
    for (let z = -160; z <= 160; z += 6) {
      const info = hydrologyAt(x, z);
      if (info.h < minPerlinOnly) minPerlinOnly = info.h;
      if (info.h > maxPerlinOnly) maxPerlinOnly = info.h;
      if (info.waterTop === NO_WATER_TOP && info.isSand) drySandPerlinOnly++;
    }
  }
  assert.equal(drySandPerlinOnly, 0, 'Perlin-only hills must never place sand on dry ground');
  assert.ok(minPerlinOnly >= -3 && maxPerlinOnly <= 12, `Perlin-only hills must stay gently bounded without 25-block cliff plateaus (got [${minPerlinOnly}..${maxPerlinOnly}])`);
  assert.ok(maxPerlinOnly - minPerlinOnly >= 3, 'Perlin-only hills must have natural undulation');

  // 3. Both OFF => crisp flat green baseline (+5 above sea level)
  setTerrainConfig({ ...DEFAULT_TERRAIN_CONFIG, heightmapEnabled: false, perlinEnabled: false });
  for (let x = -64; x <= 64; x += 8) {
    for (let z = -64; z <= 64; z += 8) {
      assert.equal(height(x, z), 5, 'Both OFF must produce flat +5 plateau');
      assert.equal(hydrologyAt(x, z).isSand, false);
    }
  }

  setTerrainConfig(DEFAULT_TERRAIN_CONFIG);
});

