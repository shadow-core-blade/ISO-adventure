import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_AUTO_RENDER_DISTANCE,
  MAX_AUTO_RENDER_DISTANCE,
  computeAutoScanRadius,
  expandFrameWithHalo,
  computeAutoFogRange,
  compareChunkPriority,
  computeResidencyLimit
} from './auto-distance.js';

test('computeAutoScanRadius clamps strictly to [MIN, MAX=30]', () => {
  const tiny = computeAutoScanRadius({
    isPerspective: true,
    fovDeg: 5,
    cameraDistance: 10,
    zoom: 4,
    cameraPitch: 1.5
  });
  assert.equal(tiny, MIN_AUTO_RENDER_DISTANCE);

  const huge = computeAutoScanRadius({
    isPerspective: true,
    fovDeg: 115,
    cameraDistance: 900,
    zoom: 0.4,
    cameraPitch: 0.25
  });
  assert.equal(huge, MAX_AUTO_RENDER_DISTANCE);
  assert.equal(MAX_AUTO_RENDER_DISTANCE, 30);
});

test('computeAutoScanRadius grows with FOV and includes halo margin', () => {
  const narrow = computeAutoScanRadius({ fovDeg: 40, cameraDistance: 180, haloMargin: 0 });
  const wide = computeAutoScanRadius({ fovDeg: 85, cameraDistance: 180, haloMargin: 0 });
  const wideWithHalo = computeAutoScanRadius({ fovDeg: 85, cameraDistance: 180, haloMargin: 1 });
  assert.ok(wide >= narrow, `expected wide (${wide}) >= narrow (${narrow})`);
  assert.ok(wideWithHalo >= wide, `expected halo (${wideWithHalo}) >= no-halo (${wide})`);
});

test('computeAutoScanRadius scales up to MAX (30 chunks) at 115 deg UI FOV', () => {
  const standard = computeAutoScanRadius({
    isPerspective: true,
    fovDeg: 10.7,
    uiFovDeg: 55,
    cameraDistance: 192
  });
  const wide115 = computeAutoScanRadius({
    isPerspective: true,
    fovDeg: 31.56,
    uiFovDeg: 115,
    cameraDistance: 192
  });
  assert.ok(standard <= 14, `expected standard 55 deg FOV to stay compact (${standard})`);
  assert.equal(wide115, MAX_AUTO_RENDER_DISTANCE);
});

test('expandFrameWithHalo emits exact +1 ring without duplicates and respects maxRadius=30', () => {
  const expanded = expandFrameWithHalo([[0, 0]], 0, 0, { haloMargin: 1, maxRadius: 30 });
  assert.equal(expanded.length, 9);
  const frameEntries = expanded.filter(c => c.inFrame);
  const haloEntries = expanded.filter(c => c.isHalo);
  assert.equal(frameEntries.length, 1);
  assert.equal(haloEntries.length, 8);

  // Overlapping frame chunks must never duplicate coordinates
  const twoAdj = expandFrameWithHalo([[0, 0], [1, 0]], 0, 0, { haloMargin: 1, maxRadius: 30 });
  const keys = new Set(twoAdj.map(c => `${c.cx},${c.cz}`));
  assert.equal(keys.size, twoAdj.length);
  assert.equal(twoAdj.length, 12); // 4x3 block around [0,0] and [1,0]

  // Edge clamping at maxRadius = 30
  const edge = expandFrameWithHalo([[30, 0]], 0, 0, { haloMargin: 1, maxRadius: 30 });
  assert.ok(edge.every(c => Math.hypot(c.cx, c.cz) <= 30.501));
});

test('compareChunkPriority orders bootCore > core > frame > halo > distance', () => {
  const list = [
    { id: 'halo-far', bootCore: false, core: false, frame: false, priority: 200 },
    { id: 'halo-near', bootCore: false, core: false, frame: false, priority: 10 },
    { id: 'frame-far', bootCore: false, core: false, frame: true, priority: 500 },
    { id: 'frame-near', bootCore: false, core: false, frame: true, priority: 5 },
    { id: 'core', bootCore: false, core: true, frame: true, priority: 900 },
    { id: 'boot', bootCore: true, core: false, frame: false, priority: 999 }
  ];
  list.sort(compareChunkPriority);
  assert.deepEqual(
    list.map(x => x.id),
    ['boot', 'core', 'frame-near', 'frame-far', 'halo-near', 'halo-far']
  );
});

test('computeAutoFogRange and computeResidencyLimit remain bounded and monotonic', () => {
  const near = computeAutoFogRange(8, 16, 1);
  const far = computeAutoFogRange(30, 16, 1);
  assert.ok(near.fogStart < near.fogEnd);
  assert.ok(far.fogEnd > near.fogEnd);

  const res = computeResidencyLimit(30, 420, 81);
  assert.ok(res >= 420);
  assert.ok(res <= 1600);
});
