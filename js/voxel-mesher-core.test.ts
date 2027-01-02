import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BGM_VERSION,
  CH_SIZE,
  ctz32,
  runLen32,
  packAOKey,
  calcAOLevel,
  extractBinaryGreedyRects,
  createHeightmapGreedyWorkspace,
  meshHeightmapBinaryGreedy3,
  meshHeightmapBinaryGreedy4,
  createEditedSliceMerger,
  addHorizGreedyCell,
  flushHorizGreedyBuckets,
  addVertGreedyCell,
  flushVertGreedyBuckets,
  createOutlineSpanMerger,
  addOutlineEdgeCell,
  flushOutlineEdgeSpans,
  binaryGreedyMesh3D
} from './voxel-mesher-core.js';

test('bit helpers handle normal and full 32-bit masks accurately', () => {
  assert.equal(ctz32(0), 32);
  assert.equal(ctz32(1), 0);
  assert.equal(ctz32(0b101000), 3);
  assert.equal(ctz32(0x80000000), 31);

  assert.equal(runLen32(0b0011100, 2), 3);
  assert.equal(runLen32(0xffffffff, 0), 32);
  assert.equal(runLen32(0xffff0000, 16), 16);

  assert.equal(packAOKey(3, 2, 1, 0), (3 << 6) | (2 << 4) | (1 << 2) | 0);
  assert.equal(calcAOLevel(1, 1, 0), 0);
  assert.equal(calcAOLevel(0, 0, 0), 3);
  assert.equal(calcAOLevel(1, 0, 0), 2);
});

test('extractBinaryGreedyRects handles full 32-bit rows without shift wraparound', () => {
  const rows = new Uint32Array([0xffffffff, 0xffffffff, 0x0000ffff, 0x0000ffff]);
  const rects: Array<[number, number, number, number]> = [];
  let covered = 0;
  extractBinaryGreedyRects(rows, 4, (r: number, c: number, h: number, len: number) => {
    rects.push([r, c, h, len]);
    covered += h * len;
  });
  assert.equal(covered, 32 * 2 + 16 * 2);
  assert.equal(rects.length, 2);
  for (let i = 0; i < 4; i++) assert.equal(rows[i], 0);
});

test('meshHeightmapBinaryGreedy3 emits 1 quad on flat 16x16 terrain', () => {
  const ws = createHeightmapGreedyWorkspace(CH_SIZE);
  ws.heights.fill(64);
  const topQuads: Array<{ w: number; d: number }> = [];
  let cliffs = 0;
  const stats = meshHeightmapBinaryGreedy3(ws, {
    disableAO: false,
    halfOW: 0.04,
    onTopQuad: (_x: number, _z: number, w: number, d: number) => topQuads.push({ w, d }),
    onCliffSpan: () => { cliffs++; },
    onOutlineSpan: () => {}
  });
  assert.equal(stats.flatFastPath, true);
  assert.equal(topQuads.length, 1);
  assert.equal(topQuads[0].w, CH_SIZE);
  assert.equal(topQuads[0].d, CH_SIZE);
  assert.equal(cliffs, 0);
});

test('meshHeightmapBinaryGreedy3 merges stepped terrain and collinear cliffs/outlines exactly', () => {
  const ws = createHeightmapGreedyWorkspace(CH_SIZE);
  const stride = ws.stride;
  // Left half height 60, right half height 64 (vertical 4-block cliff along x=8)
  for (let x = -1; x <= CH_SIZE; x++) {
    for (let z = -1; z <= CH_SIZE; z++) {
      ws.heights[(x + 1) * stride + (z + 1)] = x < 8 ? 60 : 64;
    }
  }
  let topArea = 0;
  let cliffLen = 0;
  let outlineLen = 0;
  const stats = meshHeightmapBinaryGreedy3(ws, {
    disableAO: false,
    halfOW: 0.04,
    onTopQuad: (_x: number, _z: number, w: number, d: number) => { topArea += w * d; },
    onCliffSpan: (_dir: number, _x: number, _z: number, len: number) => { cliffLen += len; },
    onOutlineSpan: (_dir: number, _x: number, _z: number, len: number) => { outlineLen += len; }
  });
  assert.equal(stats.flatFastPath, false);
  assert.equal(topArea, CH_SIZE * CH_SIZE);
  assert.equal(cliffLen, CH_SIZE); // Single 16-block collinear cliff edge
  assert.equal(outlineLen, CH_SIZE); // Single 16-block collinear outline span
  assert.equal(stats.cliffQuads, 1);
  assert.equal(stats.outlineSpans, 1);
  assert.ok(stats.topQuads < 20, `expected strong greedy merge (<20 quads), got ${stats.topQuads}`);
});

test('binaryGreedyMesh3D reduces solid 8x8x8 cube to 6 exact quads', () => {
  const size = 8;
  const voxels = new Uint8Array(size * size * size).fill(1);
  const res = binaryGreedyMesh3D(voxels, size);
  assert.equal(res.quads.length, 6);
  assert.equal(res.naiveFaces, 6 * 8 * 8);
  assert.ok(res.reductionPct > 98, `expected >98% reduction, got ${res.reductionPct}`);
  for (const q of res.quads) {
    assert.equal(q.w, size);
    assert.equal(q.h, size);
    assert.equal(q.material, 1);
  }
});

test('binaryGreedyMesh3D never merges different materials on the same face', () => {
  const size = 4;
  const voxels = new Uint8Array(size * size * size);
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      for (let z = 0; z < size; z++) {
        voxels[(x * size + y) * size + z] = x < 2 ? 1 : 2;
      }
    }
  }
  const res = binaryGreedyMesh3D(voxels, size);
  // +X / -X caps are solid single material (2 quads), the other 4 faces are split in half (8 quads) => 10 quads total
  assert.equal(res.quads.length, 10);
});

test('Binary Greedy 4.0 tracks surface bounds and collapses edited horizontal & vertical faces', () => {
  assert.equal(BGM_VERSION, '4.0');
  const ws = createHeightmapGreedyWorkspace(CH_SIZE);
  const stride = ws.stride;
  for (let x = -1; x <= CH_SIZE; x++) {
    for (let z = -1; z <= CH_SIZE; z++) {
      ws.heights[(x + 1) * stride + (z + 1)] = x < 8 ? 58 : 72;
    }
  }
  const st4 = meshHeightmapBinaryGreedy4(ws, {
    disableAO: false,
    halfOW: 0.04,
    onTopQuad: () => {},
    onCliffSpan: () => {},
    onOutlineSpan: () => {}
  });
  assert.equal(st4.minSurfaceH, 58);
  assert.equal(st4.maxSurfaceH, 72);

  const merger = createEditedSliceMerger(CH_SIZE);
  for (let x = 0; x < 16; x++) {
    for (let z = 0; z < 16; z++) {
      addHorizGreedyCell(merger, 101, x, z);
    }
  }
  let horizArea = 0;
  const hQuads = flushHorizGreedyBuckets(merger, (_k: number, _x: number, _z: number, w: number, d: number) => {
    horizArea += w * d;
  });
  assert.equal(hQuads, 1);
  assert.equal(horizArea, 256);

  for (let y = 50; y < 60; y++) {
    for (let h = 0; h < 16; h++) {
      addVertGreedyCell(merger, 202, y, h);
    }
  }
  let vertArea = 0;
  const vQuads = flushVertGreedyBuckets(merger, (_k: number, _h: number, _y: number, hLen: number, hY: number) => {
    vertArea += hLen * hY;
  });
  assert.equal(vQuads, 1);
  assert.equal(vertArea, 160);
});

test('Binary Greedy 4.0 outline span merger coalesces collinear edges across gaps, heights, and lighting', () => {
  const merger = createOutlineSpanMerger(CH_SIZE);
  // 16 contiguous +X edge cells along z=0..15 at x=8, y=64, sky=255 -> 1 span
  for (let z = 0; z < 16; z++) addOutlineEdgeCell(merger, 0, 64, 255, 8, z);
  // Two split -Z edge spans at z=3, y=65, sky=255 with gap at x=5 -> 2 spans
  for (let x = 0; x < 5; x++) addOutlineEdgeCell(merger, 3, 65, 255, 3, x);
  for (let x = 6; x < 10; x++) addOutlineEdgeCell(merger, 3, 65, 255, 3, x);
  // Different sky light must not merge
  addOutlineEdgeCell(merger, 3, 65, 180, 3, 10);
  // Different height must not merge
  addOutlineEdgeCell(merger, 0, 66, 255, 8, 0);

  const spans: Array<[number, number, number, number, number, number]> = [];
  const count = flushOutlineEdgeSpans(
    merger,
    (dir: number, a: number, b: number, len: number, wy: number, sl: number) => {
      spans.push([dir, a, b, len, wy, sl]);
    }
  );
  assert.equal(count, 5);
  assert.deepEqual(
    spans.sort((p, q) => p[0] - q[0] || p[4] - q[4] || p[5] - q[5] || p[2] - q[2]),
    [
      [0, 8, 0, 16, 64, 255],
      [0, 8, 0, 1, 66, 255],
      [3, 3, 10, 1, 65, 180],
      [3, 3, 0, 5, 65, 255],
      [3, 3, 6, 4, 65, 255]
    ]
  );

  // Full 32-bit vertical slice run should merge cleanly without shift wraparound
  const vm = createEditedSliceMerger(32);
  for (let y = 10; y < 12; y++) {
    for (let h = 0; h < 32; h++) addVertGreedyCell(vm, 303, y, h);
  }
  let area32 = 0;
  const q32 = flushVertGreedyBuckets(vm, (_k: number, _h: number, _y: number, hLen: number, hY: number) => {
    area32 += hLen * hY;
  });
  assert.equal(q32, 1);
  assert.equal(area32, 64);
});

test('Binary Greedy 4.0 surfaceCodes keeps biome boundaries separated while merging identical strips', () => {
  const ws = createHeightmapGreedyWorkspace(CH_SIZE);
  const stride = ws.stride;
  const surfaceCodes = new Uint8Array(stride * stride);
  ws.heights.fill(64);
  for (let x = -1; x <= CH_SIZE; x++) {
    for (let z = -1; z <= CH_SIZE; z++) {
      surfaceCodes[(x + 1) * stride + (z + 1)] = x < 8 ? 3 : 19;
    }
  }
  const quads: Array<{ w: number; d: number; sc: number }> = [];
  const st = meshHeightmapBinaryGreedy4(ws, {
    disableAO: false,
    halfOW: 0,
    surfaceCodes,
    onTopQuad: (_x: number, _z: number, w: number, d: number, _h: number, _a0: number, _a1: number, _a2: number, _a3: number, sc = 0) => {
      quads.push({ w, d, sc });
    },
    onCliffSpan: () => {},
    onOutlineSpan: () => {}
  });
  assert.equal(st.flatFastPath, false);
  assert.equal(st.topQuads, 2);
  assert.equal(quads.length, 2);
  assert.deepEqual(
    quads.map((q) => [q.w, q.d, q.sc]).sort((a, b) => a[2] - b[2]),
    [
      [8, 16, 3],
      [8, 16, 19]
    ]
  );
});



