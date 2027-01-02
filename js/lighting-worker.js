import { height } from './terrain.js';

const LIGHT_R = 12;
const LIGHT_DIM = LIGHT_R * 2 + 1; // 25
const ATLAS_SIZE = LIGHT_DIM * 5;  // 125
const ATLAS_BYTES = ATLAS_SIZE * ATLAS_SIZE * 4;
const MIN_Y = -64;
const CELL_COUNT = LIGHT_DIM * LIGHT_DIM * LIGHT_DIM;
const STRIDE_X = LIGHT_DIM * LIGHT_DIM;
const STRIDE_Y = LIGHT_DIM;
const MAX_AIR_STEPS = LIGHT_R + 2;
const LIGHT_R_SQ = LIGHT_R * LIGHT_R;
const START_IDX = (LIGHT_R * LIGHT_DIM + LIGHT_R) * LIGHT_DIM + LIGHT_R;

// Pre-allocated scratch buffers eliminate per-update GC and string Map lookups.
const hCache = new Int16Array(LIGHT_DIM * LIGHT_DIM);
const editOverride = new Int8Array(CELL_COUNT);
const solid = new Uint8Array(CELL_COUNT);
const distMap = new Int8Array(CELL_COUNT);
const queue = new Int32Array(CELL_COUNT);

function hasLineOfSight(tx, ty, tz) {
  const dx = tx - LIGHT_R;
  const dy = ty - LIGHT_R;
  const dz = tz - LIGHT_R;
  let ix = LIGHT_R;
  let iy = LIGHT_R;
  let iz = LIGHT_R;
  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
  const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : 1e9;
  const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : 1e9;
  const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : 1e9;
  let tMaxX = stepX !== 0 ? 0.5 * tDeltaX : 1e9;
  let tMaxY = stepY !== 0 ? 0.5 * tDeltaY : 1e9;
  let tMaxZ = stepZ !== 0 ? 0.5 * tDeltaZ : 1e9;

  for (let steps = 0; steps < 48; steps++) {
    if (ix === tx && iy === ty && iz === tz) return true;
    if (tMaxX < tMaxY) {
      if (tMaxX < tMaxZ) {
        ix += stepX;
        tMaxX += tDeltaX;
      } else {
        iz += stepZ;
        tMaxZ += tDeltaZ;
      }
    } else if (tMaxY < tMaxZ) {
      iy += stepY;
      tMaxY += tDeltaY;
    } else {
      iz += stepZ;
      tMaxZ += tDeltaZ;
    }
    if (ix === tx && iy === ty && iz === tz) return true;
    if (ix < 0 || ix >= LIGHT_DIM || iy < 0 || iy >= LIGHT_DIM || iz < 0 || iz >= LIGHT_DIM) return false;
    if (solid[(ix * LIGHT_DIM + iy) * LIGHT_DIM + iz]) return false;
  }
  return true;
}

self.onmessage = ({ data }) => {
  const { jobId, ox, oy, oz, localEdits, recycleAtlas } = data;
  try {
    const baseX = ox - LIGHT_R;
    const baseY = oy - LIGHT_R;
    const baseZ = oz - LIGHT_R;
    for (let lx = 0; lx < LIGHT_DIM; lx++) {
      const wx = baseX + lx;
      const row = lx * LIGHT_DIM;
      for (let lz = 0; lz < LIGHT_DIM; lz++) {
        hCache[row + lz] = height(wx, baseZ + lz);
      }
    }

    const hasEdits = localEdits && localEdits.length > 0;
    if (hasEdits) {
      editOverride.fill(-1);
      for (let i = 0; i < localEdits.length; i += 4) {
        const lx = localEdits[i] - baseX;
        const ly = localEdits[i + 1] - baseY;
        const lz = localEdits[i + 2] - baseZ;
        if (lx >= 0 && lx < LIGHT_DIM && ly >= 0 && ly < LIGHT_DIM && lz >= 0 && lz < LIGHT_DIM) {
          editOverride[(lx * LIGHT_DIM + ly) * LIGHT_DIM + lz] = localEdits[i + 3] === 1 ? 1 : 0;
        }
      }
    }

    for (let lx = 0; lx < LIGHT_DIM; lx++) {
      const hRow = lx * LIGHT_DIM;
      const xBase = lx * STRIDE_X;
      for (let ly = 0; ly < LIGHT_DIM; ly++) {
        const wy = baseY + ly;
        const cellBase = xBase + ly * STRIDE_Y;
        if (wy < MIN_Y) {
          solid.fill(1, cellBase, cellBase + LIGHT_DIM);
          continue;
        }
        if (hasEdits) {
          for (let lz = 0; lz < LIGHT_DIM; lz++) {
            const c = cellBase + lz;
            const ov = editOverride[c];
            solid[c] = ov !== -1 ? ov : (wy <= hCache[hRow + lz] ? 1 : 0);
          }
        } else {
          for (let lz = 0; lz < LIGHT_DIM; lz++) {
            solid[cellBase + lz] = wy <= hCache[hRow + lz] ? 1 : 0;
          }
        }
      }
    }

    distMap.fill(-1);
    let qHead = 0;
    let qTail = 0;
    if (!solid[START_IDX]) {
      distMap[START_IDX] = 0;
      queue[qTail++] = START_IDX;
    }

    while (qHead < qTail) {
      const idx = queue[qHead++];
      const d = distMap[idx];
      if (d >= MAX_AIR_STEPS) continue;
      const nd = d + 1;
      const lx = (idx / STRIDE_X) | 0;
      const rem = idx - lx * STRIDE_X;
      const ly = (rem / STRIDE_Y) | 0;
      const lz = rem - ly * STRIDE_Y;

      if (lx + 1 < LIGHT_DIM) { const ni = idx + STRIDE_X; if (!solid[ni] && distMap[ni] === -1) { distMap[ni] = nd; queue[qTail++] = ni; } }
      if (lx - 1 >= 0)        { const ni = idx - STRIDE_X; if (!solid[ni] && distMap[ni] === -1) { distMap[ni] = nd; queue[qTail++] = ni; } }
      if (ly + 1 < LIGHT_DIM) { const ni = idx + STRIDE_Y; if (!solid[ni] && distMap[ni] === -1) { distMap[ni] = nd; queue[qTail++] = ni; } }
      if (ly - 1 >= 0)        { const ni = idx - STRIDE_Y; if (!solid[ni] && distMap[ni] === -1) { distMap[ni] = nd; queue[qTail++] = ni; } }
      if (lz + 1 < LIGHT_DIM) { const ni = idx + 1;        if (!solid[ni] && distMap[ni] === -1) { distMap[ni] = nd; queue[qTail++] = ni; } }
      if (lz - 1 >= 0)        { const ni = idx - 1;        if (!solid[ni] && distMap[ni] === -1) { distMap[ni] = nd; queue[qTail++] = ni; } }
    }

    let atlas;
    if (recycleAtlas instanceof Uint8Array && recycleAtlas.length === ATLAS_BYTES) {
      atlas = recycleAtlas;
      atlas.fill(0);
    } else {
      atlas = new Uint8Array(ATLAS_BYTES);
    }
    const invMaxSteps = 1 / (MAX_AIR_STEPS + 0.5);
    for (let i = 0; i < qTail; i++) {
      const idx = queue[i];
      const airDist = distMap[idx];
      const lx = (idx / STRIDE_X) | 0;
      const rem = idx - lx * STRIDE_X;
      const ly = (rem / STRIDE_Y) | 0;
      const lz = rem - ly * STRIDE_Y;

      const dx = lx - LIGHT_R;
      const dy = ly - LIGHT_R;
      const dz = lz - LIGHT_R;
      if (dx * dx + dy * dy + dz * dz > LIGHT_R_SQ) continue;

      const bounce = 1 - airDist * invMaxSteps;
      const sx = ly % 5;
      const sy = (ly / 5) | 0;
      const outIdx = ((sy * LIGHT_DIM + lz) * ATLAS_SIZE + sx * LIGHT_DIM + lx) * 4;
      atlas[outIdx] = (airDist <= 1 || hasLineOfSight(lx, ly, lz)) ? 255 : 0;
      atlas[outIdx + 1] = bounce > 0 ? Math.round(bounce * bounce * 255) : 0;
      atlas[outIdx + 3] = 255;
    }

    self.postMessage({ jobId, ox, oy, oz, atlas }, [atlas.buffer]);
  } catch (err) {
    self.postMessage({ jobId, error: String((err && err.message) || err) });
  }
};
