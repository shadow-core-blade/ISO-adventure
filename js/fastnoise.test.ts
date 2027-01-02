import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FastNoiseLite,
  openSimplex2D,
  openSimplex3D,
  voronoi2D,
  computeAnalyticalErosionDelta,
  simulateHydraulicErosion,
} from './fastnoise.js';

test('openSimplex2D and openSimplex3D are deterministic, bounded to [-1, 1], and vary across seeds', () => {
  let min2 = Infinity;
  let max2 = -Infinity;
  let diff2 = 0;

  for (let x = -40; x <= 40; x += 2) {
    for (let z = -40; z <= 40; z += 2) {
      const a = openSimplex2D(101, x * 0.08, z * 0.08);
      const b = openSimplex2D(101, x * 0.08, z * 0.08);
      const c = openSimplex2D(202, x * 0.08, z * 0.08);
      assert.equal(a, b, 'same seed must yield identical 2D simplex sample');
      assert.ok(a >= -1 && a <= 1, `openSimplex2D out of bounds: ${a}`);
      if (a < min2) min2 = a;
      if (a > max2) max2 = a;
      if (Math.abs(a - c) > 1e-4) diff2++;
    }
  }
  assert.ok(min2 < -0.5 && max2 > 0.5, `expected broad 2D dynamic range, got [${min2.toFixed(3)}, ${max2.toFixed(3)}]`);
  assert.ok(diff2 > 1000, 'different seeds must produce distinct 2D fields');

  let min3 = Infinity;
  let max3 = -Infinity;
  let diff3 = 0;
  for (let x = -10; x <= 10; x += 2) {
    for (let y = -10; y <= 10; y += 2) {
      for (let z = -10; z <= 10; z += 2) {
        const a = openSimplex3D(303, x * 0.17, y * 0.17, z * 0.17);
        const b = openSimplex3D(303, x * 0.17, y * 0.17, z * 0.17);
        const c = openSimplex3D(404, x * 0.17, y * 0.17, z * 0.17);
        assert.equal(a, b, 'same seed must yield identical 3D simplex sample');
        assert.ok(a >= -1 && a <= 1, `openSimplex3D out of bounds: ${a}`);
        if (a < min3) min3 = a;
        if (a > max3) max3 = a;
        if (Math.abs(a - c) > 1e-4) diff3++;
      }
    }
  }
  assert.ok(min3 < -0.45 && max3 > 0.45, `expected broad 3D dynamic range, got [${min3.toFixed(3)}, ${max3.toFixed(3)}]`);
  assert.ok(diff3 > 800, 'different seeds must produce distinct 3D fields');
});

test('FastNoiseLite supports FBm, Ridged, PingPong, and Cellular modes cleanly', () => {
  const fnl = new FastNoiseLite(191943758)
    .setFrequency(0.025)
    .setFractalOctaves(4)
    .setFractalLacunarity(2.05)
    .setFractalGain(0.5);

  for (const [noiseType, fractalType] of [
    ['OpenSimplex2', 'None'],
    ['OpenSimplex2', 'FBm'],
    ['OpenSimplex2', 'Ridged'],
    ['OpenSimplex2', 'PingPong'],
    ['Cellular', 'None'],
  ]) {
    fnl.setNoiseType(noiseType).setFractalType(fractalType);
    let min = Infinity;
    let max = -Infinity;
    for (let x = -40; x <= 40; x += 4) {
      for (let z = -40; z <= 40; z += 4) {
        const v = fnl.getNoise2D(x, z);
        const v01 = fnl.getNoise2D01(x, z);
        assert.ok(v >= -1 && v <= 1, `${noiseType}/${fractalType} out of [-1,1]: ${v}`);
        assert.ok(v01 >= 0 && v01 <= 1, `${noiseType}/${fractalType} out of [0,1]: ${v01}`);
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    assert.ok(max - min > 0.4, `${noiseType}/${fractalType} range too flat: [${min.toFixed(3)}, ${max.toFixed(3)}]`);
  }

  // Ridged 3D also bounded
  fnl.setNoiseType('OpenSimplex2').setFractalType('Ridged');
  for (let i = -12; i <= 12; i += 3) {
    const v = fnl.getNoise3D(i, i * 0.5, -i * 0.7);
    assert.ok(v >= -1 && v <= 1);
  }
});

test('FastNoiseLite domainWarp2D displaces coordinates deterministically', () => {
  const warp = new FastNoiseLite(777).setFrequency(0.01).setDomainWarpAmp(24);
  const outA = { x: 0, z: 0 };
  const outB = { x: 0, z: 0 };
  warp.domainWarp2D(100, -50, outA, 2);
  warp.domainWarp2D(100, -50, outB, 2);
  assert.equal(outA.x, outB.x);
  assert.equal(outA.z, outB.z);
  const dist = Math.hypot(outA.x - 100, outA.z - (-50));
  assert.ok(dist > 0.5 && dist < 80, `unexpected domain warp displacement ${dist.toFixed(2)}`);

  warp.setDomainWarpAmp(0);
  warp.domainWarp2D(100, -50, outA, 2);
  assert.equal(outA.x, 100);
  assert.equal(outA.z, -50);
});

test('voronoi2D satisfies f1 <= f2, edge >= 0, cellValue in [0,1], and partitions multiple regions', () => {
  const cellIds = new Set<number>();
  const out = { cellId: 0, cx: 0, cz: 0, f1: 0, f2: 0, edge: 0, cellValue: 0 };
  for (let x = -200; x <= 200; x += 15) {
    for (let z = -200; z <= 200; z += 15) {
      voronoi2D(9911, x, z, 0.012, 0.85, out);
      assert.ok(out.f1 >= 0 && out.f2 >= out.f1, `voronoi f1/f2 invalid: f1=${out.f1}, f2=${out.f2}`);
      assert.ok(Math.abs(out.edge - (out.f2 - out.f1)) < 1e-6);
      assert.ok(out.edge >= 0);
      assert.ok(out.cellValue >= 0 && out.cellValue <= 1);
      cellIds.add(out.cellId);
    }
  }
  assert.ok(cellIds.size >= 8, `expected diverse voronoi biome cells, found ${cellIds.size}`);
});

test('computeAnalyticalErosionDelta incises steep wet mountain slopes and deposits on gentle valleys', () => {
  const gully = computeAnalyticalErosionDelta(24, 2.2, 1.5, 0.8, 0.9, 0);
  const valley = computeAnalyticalErosionDelta(3, 0.08, 0.05, 0.7, 0.0, 0);
  assert.ok(gully < -0.5, `expected steep mountain slope incision, got ${gully}`);
  assert.ok(valley > 0.05, `expected gentle foothill deposition, got ${valley}`);
});

test('simulateHydraulicErosion modifies terrain heightfield with real erosion and deposition', () => {
  const size = 32;
  const grid = new Float32Array(size * size);
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - size / 2) / 10;
      const dz = (z - size / 2) / 10;
      grid[z * size + x] = 20 * Math.exp(-(dx * dx + dz * dz)) + openSimplex2D(55, x * 0.15, z * 0.15) * 1.5;
    }
  }
  const before = new Float32Array(grid);
  const stats = simulateHydraulicErosion(grid, size, size, { droplets: 220, maxSteps: 36, seed: 1234 });
  assert.ok(stats.totalEroded > 0.1, `expected positive erosion, got ${stats.totalEroded}`);
  assert.ok(stats.totalDeposited > 0.1, `expected positive deposition, got ${stats.totalDeposited}`);

  let changedCells = 0;
  for (let i = 0; i < grid.length; i++) {
    assert.ok(Number.isFinite(grid[i]), 'eroded height must stay finite');
    if (Math.abs(grid[i] - before[i]) > 1e-4) changedCells++;
  }
  assert.ok(changedCells > 20, `expected droplet erosion to reshape terrain, changed ${changedCells} cells`);
});
