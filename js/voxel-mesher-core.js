// Binary Greedy Meshing 4.0 — Pure bitwise face culling, single-pass heightmap meshing,
// and full 6-direction 2D/3D quad coalescing for both procedural terrain and edited voxel chunks.
// Zero Three.js / DOM dependencies so it runs identically in Workers, main thread, and node:test.

export const BGM_VERSION = '4.0';
export const CH_SIZE = 16;

const AO_LEVELS = new Float32Array([0.42, 0.64, 0.84, 1.0]);

/**
 * Counts trailing zero bits in a non-zero 32-bit integer (unsigned).
 * Runs in constant time using Math.clz32.
 */
export function ctz32(x) {
  const v = x | 0;
  if (v === 0) return 32;
  return 31 - Math.clz32(v & -v);
}

/**
 * Computes the length of consecutive set 1-bits starting at bit `start` inside `mask`.
 */
export function runLen32(mask, start) {
  const shifted = mask >>> start;
  return ctz32(~shifted);
}

/**
 * Packs four integer AO corner levels (each 0..3) into an 8-bit key.
 */
export function packAOKey(a0, a1, a2, a3) {
  return ((a0 & 3) << 6) | ((a1 & 3) << 4) | ((a2 & 3) << 2) | (a3 & 3);
}

/**
 * Computes integer Minecraft-style vertex AO level (0..3).
 */
export function calcAOLevel(s1, s2, c) {
  return (s1 && s2) ? 0 : (3 - (s1 + s2 + c));
}

export function aoLevelToFloat(level) {
  return AO_LEVELS[level & 3];
}

/**
 * Bitwise 1D+2D greedy rectangle extractor on a 16-row (or up to 32-row) Uint32Array bitmask.
 * Mutates `rows` in-place (clearing merged bits via `rows[r] &= ~runMask`).
 * Calls `onRect(rStart, cStart, rLen, cLen)` for each maximal axis-aligned rectangle.
 */
export function extractBinaryGreedyRects(rows, rowCount, onRect) {
  let rects = 0;
  for (let r = 0; r < rowCount; r++) {
    let mask = rows[r] >>> 0;
    while (mask !== 0) {
      const c = ctz32(mask);
      const len = runLen32(mask, c);
      const runMask = len >= 32 ? 0xffffffff : (((1 << len) - 1) << c) >>> 0;

      let h = 1;
      while (r + h < rowCount && ((((rows[r + h] >>> 0) & runMask) >>> 0) === runMask)) {
        h++;
      }

      for (let dr = 0; dr < h; dr++) {
        rows[r + dr] = ((rows[r + dr] >>> 0) & ~runMask) >>> 0;
      }
      mask = (mask & ~runMask) >>> 0;

      onRect(r, c, h, len);
      rects++;
    }
  }
  return rects;
}

/**
 * Zero-GC open-addressed flat Int32 bucket index table for Binary Greedy 4.0.
 * Avoids JS Map hashing/boxing overhead inside tight 256-cell loops.
 */
function createFlatBucketTable(ch, tableSize = 512) {
  const mask = tableSize - 1;
  return {
    ch,
    mask,
    keys: new Int32Array(tableSize).fill(-1),
    slots: new Int32Array(tableSize).fill(-1),
    usedSlots: new Int32Array(tableSize),
    usedCount: 0,
    masks: [], // Array of Uint32Array(ch)
    activeKeys: new Int32Array(tableSize),
    activeMaskIdx: new Int32Array(tableSize),
    activeCount: 0
  };
}

function resetFlatBucketTable(tbl) {
  for (let i = 0; i < tbl.usedCount; i++) {
    const slot = tbl.usedSlots[i];
    tbl.keys[slot] = -1;
    tbl.slots[slot] = -1;
  }
  tbl.usedCount = 0;
  tbl.activeCount = 0;
}

function acquireBucketMask(tbl, key) {
  const m = tbl.mask;
  let slot = (Math.imul(key, 2654435761) >>> 0) & m;
  while (true) {
    const k = tbl.keys[slot];
    if (k === key) {
      return tbl.masks[tbl.slots[slot]];
    }
    if (k === -1) {
      const idx = tbl.activeCount;
      let arr = tbl.masks[idx];
      if (!arr) {
        arr = new Uint32Array(tbl.ch);
        tbl.masks[idx] = arr;
      } else {
        arr.fill(0);
      }
      tbl.keys[slot] = key;
      tbl.slots[slot] = idx;
      tbl.usedSlots[tbl.usedCount++] = slot;
      tbl.activeKeys[idx] = key;
      tbl.activeMaskIdx[idx] = idx;
      tbl.activeCount = idx + 1;
      return arr;
    }
    slot = (slot + 1) & m;
  }
}

/**
 * Reusable workspace for zero-GC Binary Greedy 4.0 heightmap meshing.
 */
export function createHeightmapGreedyWorkspace(ch = CH_SIZE) {
  const stride = ch + 2;
  return {
    ch,
    stride,
    heights: new Int16Array(stride * stride),
    topTable: createFlatBucketTable(ch, 1024),
    cliffTable: createFlatBucketTable(ch, 512),
    outlineTable: createFlatBucketTable(ch, 256),
    // Single-pass directional cliff bitmasks computed simultaneously with AO
    cliffDirMasks: [
      new Uint32Array(ch),
      new Uint32Array(ch),
      new Uint32Array(ch),
      new Uint32Array(ch)
    ]
  };
}

/**
 * Binary Greedy Meshing 4.0 for procedural terrain heightmaps.
 * Improvements over 3.0:
 *  - Single 16x16 pass computes AO, flat top buckets, AND all 4 directional cliff bitmasks simultaneously.
 *  - Zero JS Map allocations/lookups inside inner loops (uses open-addressed Int32 typed hash tables).
 *  - Sparse ctz32 bit-scanning on cliff masks skips 100% of flat terrain columns.
 *  - Outline extraction reuses pre-built cliff masks (zero redundant 18x18 neighbor rescan).
 *  - Reports `minSurfaceH` and `maxSurfaceH` for Horizon Occlusion Culling.
 */
export function meshHeightmapBinaryGreedy4(ws, opts) {
  const {
    disableAO = false,
    halfOW = 0,
    surfaceCodes = null,
    onTopQuad,
    onCliffSpan,
    onOutlineSpan
  } = opts;

  const CH = ws.ch;
  const H_STRIDE = ws.stride;
  const heights = ws.heights;

  // Fast uniform-flat check across the padded 18x18 heightmap
  const hFirst = heights[0];
  let allFlat = true;
  const totalPadded = H_STRIDE * H_STRIDE;
  for (let i = 1; i < totalPadded; i++) {
    if (heights[i] !== hFirst) {
      allFlat = false;
      break;
    }
  }
  if (allFlat) {
    const scFirst = surfaceCodes ? (surfaceCodes[H_STRIDE + 1] & 63) : 0;
    let uniformMat = true;
    if (surfaceCodes) {
      for (let x = 0; x < CH && uniformMat; x++) {
        const row = (x + 1) * H_STRIDE + 1;
        for (let z = 0; z < CH; z++) {
          if ((surfaceCodes[row + z] & 63) !== scFirst) {
            uniformMat = false;
            break;
          }
        }
      }
    }
    if (uniformMat) {
      onTopQuad(0, 0, CH, CH, hFirst, 1, 1, 1, 1, scFirst);
      return {
        topQuads: 1,
        cliffQuads: 0,
        outlineSpans: 0,
        flatFastPath: true,
        naiveTopFaces: CH * CH,
        naiveCliffFaces: 0,
        minSurfaceH: hFirst,
        maxSurfaceH: hFirst
      };
    }
  }

  resetFlatBucketTable(ws.topTable);
  const cMasks = ws.cliffDirMasks;
  cMasks[0].fill(0);
  cMasks[1].fill(0);
  cMasks[2].fill(0);
  cMasks[3].fill(0);

  let topQuads = 0;
  let minSurfaceH = 32767;
  let maxSurfaceH = -32768;

  // Stage 1: Unified single pass — min/max height, AO corners, uniform-AO top buckets, and directional cliff bitmasks.
  for (let x = 0; x < CH; x++) {
    const row = (x + 1) * H_STRIDE;
    const rowM = row - H_STRIDE;
    const rowP = row + H_STRIDE;
    const bitX = (1 << x) >>> 0;

    for (let z = 0; z < CH; z++) {
      const zp = z + 1;
      const h = heights[row + zp];
      if (h < minSurfaceH) minSurfaceH = h;
      if (h > maxSurfaceH) maxSurfaceH = h;

      const hW = heights[rowM + zp];
      const hE = heights[rowP + zp];
      const hN = heights[row + z];
      const hS = heights[row + zp + 1];
      const bitZ = (1 << z) >>> 0;

      // Record cliff presence bits for all 4 directions in this exact pass
      if (h > hE) cMasks[0][x] = (cMasks[0][x] | bitZ) >>> 0;
      if (h > hW) cMasks[1][x] = (cMasks[1][x] | bitZ) >>> 0;
      if (h > hS) cMasks[2][z] = (cMasks[2][z] | bitX) >>> 0;
      if (h > hN) cMasks[3][z] = (cMasks[3][z] | bitX) >>> 0;

      let k0 = 3, k1 = 3, k2 = 3, k3 = 3;
      if (!disableAO) {
        const ny = h + 1;
        const nW = ny <= hW ? 1 : 0;
        const nE = ny <= hE ? 1 : 0;
        const nN = ny <= hN ? 1 : 0;
        const nS = ny <= hS ? 1 : 0;
        const nSW = ny <= heights[rowM + zp + 1] ? 1 : 0;
        const nSE = ny <= heights[rowP + zp + 1] ? 1 : 0;
        const nNE = ny <= heights[rowP + z] ? 1 : 0;
        const nNW = ny <= heights[rowM + z] ? 1 : 0;
        k0 = calcAOLevel(nW, nS, nSW);
        k1 = calcAOLevel(nE, nS, nSE);
        k2 = calcAOLevel(nE, nN, nNE);
        k3 = calcAOLevel(nW, nN, nNW);
      }

      const sc = surfaceCodes ? (surfaceCodes[row + zp] & 63) : 0;
      if (k0 === k1 && k1 === k2 && k2 === k3) {
        const bucketKey = (((h + 512) << 8) | (sc << 2) | (k0 & 3));
        const rows = acquireBucketMask(ws.topTable, bucketKey);
        rows[x] = (rows[x] | bitZ) >>> 0;
      } else {
        onTopQuad(
          x, z, 1, 1, h,
          AO_LEVELS[k0], AO_LEVELS[k1], AO_LEVELS[k2], AO_LEVELS[k3], sc
        );
        topQuads++;
      }
    }
  }

  // Extract maximal 2D rectangles per (height, material, uniformAO) bucket using binary greedy bit scans.
  const topTbl = ws.topTable;
  for (let i = 0; i < topTbl.activeCount; i++) {
    const bucketKey = topTbl.activeKeys[i];
    const h = (bucketKey >>> 8) - 512;
    const sc = (bucketKey >>> 2) & 63;
    const aoF = AO_LEVELS[bucketKey & 3];
    const rows = topTbl.masks[i];
    topQuads += extractBinaryGreedyRects(rows, CH, (x, z, width, depth) => {
      onTopQuad(x, z, width, depth, h, aoF, aoF, aoF, aoF, sc);
    });
  }

  // Stage 2 & 3 Combined: Walk ONLY sparse set bits in cliffDirMasks[dir] for cliffs AND outlines!
  let cliffQuads = 0;
  let outlineSpans = 0;
  let naiveCliffFaces = 0;
  const doOutlines = halfOW > 0 && Boolean(onOutlineSpan);
  const isSolidLocal = (lx, wy, lz) => {
    if (lx < -1 || lx > CH || lz < -1 || lz > CH) return 0;
    return wy <= heights[(lx + 1) * H_STRIDE + (lz + 1)] ? 1 : 0;
  };

  for (let dir = 0; dir < 4; dir++) {
    const dirMaskArr = cMasks[dir];
    let anyBits = 0;
    for (let a = 0; a < CH; a++) anyBits |= dirMaskArr[a];
    if (anyBits === 0) continue;

    resetFlatBucketTable(ws.cliffTable);
    if (doOutlines) resetFlatBucketTable(ws.outlineTable);

    const alongZ = dir < 2;
    const nxOff = dir === 0 ? 1 : dir === 1 ? -1 : 0;
    const nzOff = dir === 2 ? 1 : dir === 3 ? -1 : 0;

    for (let a = 0; a < CH; a++) {
      let mask = dirMaskArr[a] >>> 0;
      while (mask !== 0) {
        const b = ctz32(mask);
        mask = (mask & ~(1 << b)) >>> 0;

        const x = alongZ ? a : b;
        const z = alongZ ? b : a;
        const h = heights[(x + 1) * H_STRIDE + (z + 1)];
        const nb = heights[(x + nxOff + 1) * H_STRIDE + (z + nzOff + 1)];
        naiveCliffFaces += (h - nb);

        if (doOutlines) {
          const outRows = acquireBucketMask(ws.outlineTable, h + 512);
          outRows[a] = (outRows[a] | (1 << b)) >>> 0;
        }

        const lo = nb + 1;
        if (!disableAO) {
          let sL, sR, tlHit, trHit;
          if (dir === 0) {
            sL = isSolidLocal(x + 1, lo, z + 1);
            sR = isSolidLocal(x + 1, lo, z - 1);
            tlHit = isSolidLocal(x + 1, h, z + 1);
            trHit = isSolidLocal(x + 1, h, z - 1);
          } else if (dir === 1) {
            sL = isSolidLocal(x - 1, lo, z - 1);
            sR = isSolidLocal(x - 1, lo, z + 1);
            tlHit = isSolidLocal(x - 1, h, z - 1);
            trHit = isSolidLocal(x - 1, h, z + 1);
          } else if (dir === 2) {
            sL = isSolidLocal(x - 1, lo, z + 1);
            sR = isSolidLocal(x + 1, lo, z + 1);
            tlHit = isSolidLocal(x - 1, h, z + 1);
            trHit = isSolidLocal(x + 1, h, z + 1);
          } else {
            sL = isSolidLocal(x + 1, lo, z - 1);
            sR = isSolidLocal(x - 1, lo, z - 1);
            tlHit = isSolidLocal(x + 1, h, z - 1);
            trHit = isSolidLocal(x - 1, h, z - 1);
          }
          const bLl = calcAOLevel(1, sL, sL);
          const bRl = calcAOLevel(1, sR, sR);
          if (bLl === bRl && tlHit === trHit) {
            const cKey = (((h + 512) * 1024 + (nb + 512)) << 3) | (bLl << 1) | tlHit;
            const cRows = acquireBucketMask(ws.cliffTable, cKey);
            cRows[a] = (cRows[a] | (1 << b)) >>> 0;
          } else {
            onCliffSpan(dir, x, z, 1, lo, h, AO_LEVELS[bLl], AO_LEVELS[bRl], tlHit ? 0.85 : 1.0, trHit ? 0.85 : 1.0);
            cliffQuads++;
          }
        } else {
          const cKey = ((h + 512) * 1024 + (nb + 512)) << 3;
          const cRows = acquireBucketMask(ws.cliffTable, cKey);
          cRows[a] = (cRows[a] | (1 << b)) >>> 0;
        }
      }
    }

    const cTbl = ws.cliffTable;
    for (let i = 0; i < cTbl.activeCount; i++) {
      const cKey = cTbl.activeKeys[i];
      const packed = cKey >>> 3;
      const nb = (packed & 1023) - 512;
      const h = (packed >>> 10) - 512;
      const bF = AO_LEVELS[disableAO ? 3 : ((cKey >>> 1) & 3)];
      const tF = disableAO ? 1.0 : ((cKey & 1) ? 0.85 : 1.0);
      const lo = nb + 1;
      const sliceMasks = cTbl.masks[i];

      for (let a = 0; a < CH; a++) {
        let mask = sliceMasks[a] >>> 0;
        while (mask !== 0) {
          const b = ctz32(mask);
          const len = runLen32(mask, b);
          const runMask = len >= 32 ? 0xffffffff : (((1 << len) - 1) << b) >>> 0;
          mask = (mask & ~runMask) >>> 0;
          onCliffSpan(dir, alongZ ? a : b, alongZ ? b : a, len, lo, h, bF, bF, tF, tF);
          cliffQuads++;
        }
      }
    }

    if (doOutlines) {
      const oTbl = ws.outlineTable;
      for (let i = 0; i < oTbl.activeCount; i++) {
        const h = oTbl.activeKeys[i] - 512;
        const sliceMasks = oTbl.masks[i];
        for (let a = 0; a < CH; a++) {
          let mask = sliceMasks[a] >>> 0;
          while (mask !== 0) {
            const b = ctz32(mask);
            const len = runLen32(mask, b);
            const runMask = len >= 32 ? 0xffffffff : (((1 << len) - 1) << b) >>> 0;
            mask = (mask & ~runMask) >>> 0;
            onOutlineSpan(dir, alongZ ? a : b, alongZ ? b : a, len, h);
            outlineSpans++;
          }
        }
      }
    }
  }

  return {
    topQuads,
    cliffQuads,
    outlineSpans,
    flatFastPath: false,
    naiveTopFaces: CH * CH,
    naiveCliffFaces,
    minSurfaceH,
    maxSurfaceH
  };
}

// Keep alias so existing imports work transparently with 4.0 performance
export const meshHeightmapBinaryGreedy3 = meshHeightmapBinaryGreedy4;

/**
 * Binary Greedy 4.0 2D Slice Coalescer for arbitrary 3D edited chunk faces.
 * Supports:
 *  - Horizontal planes (`+Y`, `-Y`) where U=lx (0..15) and V=lz (0..15): 2D binary greedy rects
 *    grouped by `(wy, matCode, aoLevel, skyByte)`.
 *  - Vertical planes (`+X`, `-X`, `+Z`, `-Z`) where U=horiz (0..15) and V=wy (-64..128):
 *    16-bit bitwise horizontal runs via ctz32 + consecutive vertical Y-row merging grouped by
 *    `(planeCoord, matCode, aoLevel, skyByte)`!
 */
export function createEditedSliceMerger(ch = CH_SIZE) {
  return {
    ch,
    horizBuckets: new Map(), // key -> Uint32Array(ch)
    horizPool: [],
    vertBuckets: new Map(), // sigKey -> Map<wy, u16Bitmask>
    vertMapPool: [],
    yBuf: new Int16Array(256)
  };
}

export function resetHorizBuckets(merger) {
  for (const arr of merger.horizBuckets.values()) merger.horizPool.push(arr);
  merger.horizBuckets.clear();
}

export function addHorizGreedyCell(merger, bucketKey, lx, lz) {
  let rows = merger.horizBuckets.get(bucketKey);
  if (!rows) {
    rows = merger.horizPool.length ? merger.horizPool.pop() : new Uint32Array(merger.ch);
    rows.fill(0);
    merger.horizBuckets.set(bucketKey, rows);
  }
  rows[lx] = (rows[lx] | (1 << lz)) >>> 0;
}

export function flushHorizGreedyBuckets(merger, onRect) {
  let quads = 0;
  for (const [bucketKey, rows] of merger.horizBuckets) {
    extractBinaryGreedyRects(rows, merger.ch, (lx, lz, w, d) => {
      onRect(bucketKey, lx, lz, w, d);
      quads++;
    });
  }
  resetHorizBuckets(merger);
  return quads;
}

export function resetVertBuckets(merger) {
  for (const ym of merger.vertBuckets.values()) {
    ym.clear();
    merger.vertMapPool.push(ym);
  }
  merger.vertBuckets.clear();
}

export function addVertGreedyCell(merger, sigKey, wy, horizBit) {
  let ym = merger.vertBuckets.get(sigKey);
  if (!ym) {
    ym = merger.vertMapPool.length ? merger.vertMapPool.pop() : new Map();
    merger.vertBuckets.set(sigKey, ym);
  }
  ym.set(wy, (ym.get(wy) || 0) | (1 << horizBit));
}

export function flushVertGreedyBuckets(merger, onRect) {
  let quads = 0;
  const yBuf = merger.yBuf;

  for (const [sigKey, ym] of merger.vertBuckets) {
    let yn = 0;
    for (const wy of ym.keys()) yBuf[yn++] = wy;
    if (yn === 0) continue;

    // Insertion sort sparse Y coordinates (typically very small per plane/signature)
    for (let i = 1; i < yn; i++) {
      const v = yBuf[i];
      let j = i - 1;
      while (j >= 0 && yBuf[j] > v) {
        yBuf[j + 1] = yBuf[j];
        j--;
      }
      yBuf[j + 1] = v;
    }

    for (let i = 0; i < yn; i++) {
      const startY = yBuf[i];
      let mask = (ym.get(startY) || 0) >>> 0;
      while (mask !== 0) {
        const hStart = ctz32(mask);
        const hLen = runLen32(mask, hStart);
        const runMask = hLen >= 32 ? 0xffffffff : (((1 << hLen) - 1) << hStart) >>> 0;

        let hY = 1;
        while (i + hY < yn && yBuf[i + hY] === startY + hY) {
          const nextY = startY + hY;
          const nextMask = (ym.get(nextY) || 0) >>> 0;
          if (((nextMask & runMask) >>> 0) !== runMask) break;
          ym.set(nextY, (nextMask & ~runMask) >>> 0);
          hY++;
        }

        mask = (mask & ~runMask) >>> 0;
        ym.set(startY, mask);
        onRect(sigKey, hStart, startY, hLen, hY);
        quads++;
      }
    }
  }

  resetVertBuckets(merger);
  return quads;
}

/**
 * Binary Greedy 4.0 collinear top-edge outline span coalescer for edited voxel chunks.
 * Groups edge cells by `(dir, y, slByte, fixedCoord)` and merges adjacent edge segments
 * along the orthogonal axis using ctz32 + runLen32 bitwise scanning.
 */
export function createOutlineSpanMerger(ch = CH_SIZE) {
  return {
    ch,
    buckets: new Map(), // key -> Uint32Array(ch)
    pool: []
  };
}

export function addOutlineEdgeCell(merger, dir, wy, slByte, a, b) {
  // key packs: dir (2 bits) | fixed-coord not needed since array indexed by `a`, y (9 bits), slByte (8 bits)
  // Layout: (((dir & 3) << 17) | (((wy + 128) & 511) << 8) | (slByte & 255))
  const key = (((dir & 3) << 17) | (((wy + 128) & 511) << 8) | (slByte & 255)) >>> 0;
  let rows = merger.buckets.get(key);
  if (!rows) {
    rows = merger.pool.length ? merger.pool.pop() : new Uint32Array(merger.ch);
    rows.fill(0);
    merger.buckets.set(key, rows);
  }
  rows[a] = (rows[a] | (1 << b)) >>> 0;
}

export function flushOutlineEdgeSpans(merger, onSpan) {
  let spans = 0;
  const ch = merger.ch;
  for (const [key, rows] of merger.buckets) {
    const slByte = key & 255;
    const wy = ((key >>> 8) & 511) - 128;
    const dir = (key >>> 17) & 3;
    for (let a = 0; a < ch; a++) {
      let mask = rows[a] >>> 0;
      while (mask !== 0) {
        const b = ctz32(mask);
        const len = runLen32(mask, b);
        const runMask = len >= 32 ? 0xffffffff : (((1 << len) - 1) << b) >>> 0;
        mask = (mask & ~runMask) >>> 0;
        onSpan(dir, a, b, len, wy, slByte);
        spans++;
      }
    }
    merger.pool.push(rows);
  }
  merger.buckets.clear();
  return spans;
}

/**
 * True 3D Binary Greedy Meshing 4.0 on a voxel volume of size `size` (1..32).
 * Uses 32-bit occupancy columns along each axis:
 *   +face exposed:  col & ~(col >>> 1)
 *   -face exposed:  col & ~(col << 1)
 * Then extracts 2D per-material greedy quads using ctz32 + runMask + vertical AND merging.
 */
export function binaryGreedyMesh3D(voxels, size = 16) {
  if (size < 1 || size > 32) {
    throw new RangeError(`binaryGreedyMesh3D size must be 1..32, got ${size}`);
  }
  const quads = [];
  let naiveFaces = 0;
  const rows = new Uint32Array(size);
  const fullMask = size === 32 ? 0xffffffff : ((1 << size) - 1) >>> 0;

  const getVoxel = (x, y, z) => voxels[(x * size + y) * size + z];
  const isSolid = (x, y, z) => getVoxel(x, y, z) !== 0;

  for (let axis = 0; axis < 3; axis++) {
    const uAxis = axis === 0 ? 1 : 0;
    const vAxis = axis === 2 ? 1 : 2;

    const posCols = new Uint32Array(size * size);
    const negCols = new Uint32Array(size * size);

    const coord = [0, 0, 0];
    for (let u = 0; u < size; u++) {
      coord[uAxis] = u;
      for (let v = 0; v < size; v++) {
        coord[vAxis] = v;
        let col = 0;
        for (let d = 0; d < size; d++) {
          coord[axis] = d;
          if (isSolid(coord[0], coord[1], coord[2])) {
            col = (col | (1 << d)) >>> 0;
          }
        }
        const pos = (col & ~(col >>> 1)) & fullMask;
        const neg = (col & ~(col << 1)) & fullMask;
        const ci = u * size + v;
        posCols[ci] = pos;
        negCols[ci] = neg;
      }
    }

    for (let dirSign = 0; dirSign < 2; dirSign++) {
      const dir = dirSign === 0 ? 1 : -1;
      const cols = dirSign === 0 ? posCols : negCols;
      const buckets = new Map();

      for (let s = 0; s < size; s++) {
        buckets.clear();
        const bit = (1 << s) >>> 0;
        coord[axis] = s;
        for (let u = 0; u < size; u++) {
          coord[uAxis] = u;
          for (let v = 0; v < size; v++) {
            if ((cols[u * size + v] & bit) === 0) continue;
            naiveFaces++;
            coord[vAxis] = v;
            const mat = getVoxel(coord[0], coord[1], coord[2]);
            let matRows = buckets.get(mat);
            if (!matRows) {
              matRows = new Uint32Array(size);
              buckets.set(mat, matRows);
            }
            matRows[u] = (matRows[u] | (1 << v)) >>> 0;
          }
        }

        for (const [material, matRows] of buckets) {
          rows.set(matRows);
          extractBinaryGreedyRects(rows, size, (u, v, w, h) => {
            quads.push({ axis, dir, slice: s, u, v, w, h, material });
          });
        }
      }
    }
  }

  const reductionPct = naiveFaces > 0 ? ((naiveFaces - quads.length) / naiveFaces) * 100 : 0;
  return { quads, naiveFaces, reductionPct };
}
