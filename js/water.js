/**
 * Pure, DOM-free voxel water simulation and mesh/flow helpers.
 *
 * Water cell state:
 *   level: 0 (source) .. 7 (farthest horizontal flow)
 *   falling: true when dropping vertically from water above
 *
 * No natural lakes/oceans/rivers are generated here; this module only
 * simulates water placed/removed by players or gameplay interactions.
 */

export const WATER_MAX_LEVEL = 7;
export const WATER_TICK_MS = 200;
export const SLOPE_SEARCH_DIST = 4;

const HORIZONTAL_DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/**
 * Canonical string key for integer voxel coordinates.
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @returns {string}
 */
export function waterKey(x, y, z) {
  return `${x},${y},${z}`;
}

/**
 * Parse a canonical voxel key back into integer coordinates.
 * @param {string} key
 * @returns {[number, number, number]}
 */
export function parseWaterKey(key) {
  const i1 = key.indexOf(',');
  const i2 = key.indexOf(',', i1 + 1);
  return [
    parseInt(key.slice(0, i1), 10),
    parseInt(key.slice(i1 + 1, i2), 10),
    parseInt(key.slice(i2 + 1), 10),
  ];
}

/**
 * Returns true if the cell is a still source block (not falling).
 * @param {{level:number, falling:boolean}|null|undefined} cell
 * @returns {boolean}
 */
export function isWaterSource(cell) {
  return Boolean(cell && cell.level === 0 && !cell.falling);
}

/**
 * Visual top surface height within a voxel (0..1).
 * Full 1.0 when falling or submerged under another water block.
 * @param {number} level
 * @param {boolean} falling
 * @param {boolean} hasWaterAbove
 * @returns {number}
 */
export function getWaterSurfaceHeight(level, falling, hasWaterAbove = false) {
  if (hasWaterAbove || falling) return 1.0;
  const clamped = Math.max(0, Math.min(WATER_MAX_LEVEL, level));
  return (8 - clamped) / 9;
}

/**
 * Compute horizontal flow direction vector for UV animation and player current.
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {(x:number,y:number,z:number)=>{level:number,falling:boolean}|null|undefined} getWater
 * @param {(x:number,y:number,z:number)=>boolean} isSolid
 * @returns {{x:number, z:number, mag:number}}
 */
export function computeFlowVector(x, y, z, getWater, isSolid) {
  const center = getWater(x, y, z);
  if (!center) return { x: 0, z: 0, mag: 0 };

  const centerDepth = center.falling ? 0 : center.level;
  let fx = 0;
  let fz = 0;

  for (let i = 0; i < 4; i++) {
    const dx = HORIZONTAL_DIRS[i][0];
    const dz = HORIZONTAL_DIRS[i][1];
    const nx = x + dx;
    const nz = z + dz;
    if (isSolid(nx, y, nz)) continue;

    const nw = getWater(nx, y, nz);
    if (!nw) {
      // Open air neighbor: pull toward it if it drops off (or is open next to a supported cell)
      if (!isSolid(nx, y - 1, nz)) {
        const belowWater = getWater(nx, y - 1, nz);
        if (!belowWater || belowWater.falling || belowWater.level > 0) {
          fx += dx * 2;
          fz += dz * 2;
        }
      }
      continue;
    }

    const nDepth = nw.falling ? 8 : nw.level;
    const diff = nDepth - centerDepth;
    if (diff !== 0) {
      // Skip pulling from air-like or upward-opposite extreme unless valid slope
      fx += dx * diff;
      fz += dz * diff;
    } else if (nw.falling && !center.falling && center.level > 0) {
      fx += dx;
      fz += dz;
    }
  }

  // If this is a source block and nothing is actively sloping away, keep still
  const mag = Math.hypot(fx, fz);
  if (mag < 1e-4) return { x: 0, z: 0, mag: 0 };
  // Scale magnitude smoothly by local slope steepness (0.35 on gentle 1-step slope, 1.0 on drop-offs)
  const scaledMag = Math.min(1, 0.30 + (mag / 3.0) * 0.70);
  return { x: fx / mag, z: fz / mag, mag: scaledMag };
}

/**
 * Compute continuous submersion fraction (0..1) of a vertical body spanning
 * [feetY, feetY + bodyHeight] at column (x, z).
 * @param {number} feetY
 * @param {number} bodyHeight
 * @param {number} x
 * @param {number} z
 * @param {(x:number,y:number,z:number)=>{level:number,falling:boolean}|null|undefined} getWater
 * @returns {{submersion:number, waterTopY:number, inFalling:boolean, cell:{level:number,falling:boolean}|null, cellY:number}}
 */
export function computeWaterSubmersion(feetY, bodyHeight, x, z, getWater) {
  const h = Math.max(0.1, bodyHeight);
  const topY = feetY + h;
  const minCY = Math.floor(feetY);
  const maxCY = Math.floor(topY);

  let submergedLen = 0;
  let waterTopY = -Infinity;
  let inFalling = false;
  let primaryCell = null;
  let primaryY = minCY;

  for (let cy = minCY; cy <= maxCY; cy++) {
    const cell = getWater(x, cy, z);
    if (!cell) continue;
    const hasAbove = Boolean(getWater(x, cy + 1, z));
    const surf = cy + getWaterSurfaceHeight(cell.level, cell.falling, hasAbove);
    const segBottom = Math.max(feetY, cy);
    const segTop = Math.min(topY, surf);
    if (segTop > segBottom) {
      submergedLen += segTop - segBottom;
      if (surf > waterTopY) waterTopY = surf;
      if (cell.falling) inFalling = true;
      if (!primaryCell || cy > primaryY) {
        primaryCell = cell;
        primaryY = cy;
      }
    }
  }

  return {
    submersion: Math.max(0, Math.min(1, submergedLen / h)),
    waterTopY,
    inFalling,
    cell: primaryCell,
    cellY: primaryY,
  };
}

/**
 * Compute one realistic hydrodynamic physics step for a body in water.
 * Models Archimedes buoyancy, linear + quadratic fluid drag, waterfall downdraft,
 * smooth horizontal inertia, current advection, and shoreline ledge hopping.
 *
 * @param {object} p
 * @param {number} p.vx - current horizontal X velocity (blocks/sec)
 * @param {number} p.vy - current vertical Y velocity (blocks/sec)
 * @param {number} p.vz - current horizontal Z velocity (blocks/sec)
 * @param {number} p.desiredVx - player input target X velocity (blocks/sec)
 * @param {number} p.desiredVz - player input target Z velocity (blocks/sec)
 * @param {number} p.flowX - normalized water current X
 * @param {number} p.flowZ - normalized water current Z
 * @param {number} p.flowMag - water current magnitude (0..1)
 * @param {number} p.submersion - continuous submersion fraction (0..1)
 * @param {boolean} p.inFalling - true if inside a vertical waterfall column
 * @param {boolean} p.jumpDown - jump/swim-up input held
 * @param {boolean} p.diveDown - sneak/dive input held
 * @param {boolean} p.headSubmerged - true if eye/head level is under water
 * @param {boolean} p.movingHorizontally - true if horizontal movement input is active
 * @param {number} p.dt - timestep in seconds
 * @returns {{vx:number, vy:number, vz:number}}
 */
export function stepWaterBuoyancyAndDrag(p) {
  const dt = Math.max(0, Math.min(0.05, p.dt || 0));
  const sub = Math.max(0, Math.min(1, p.submersion || 0));

  // Horizontal acceleration with water resistance + continuous current force
  const accelRate = 6.2 + (1 - sub) * 8.5; // responsive ankle-deep, weighty deep swimming
  const blend = 1 - Math.exp(-accelRate * dt);
  const currentSpeed = (p.inFalling ? 1.8 : 3.2) * (p.flowMag || 0) * (0.28 + 0.72 * sub);
  const targetVx = p.desiredVx + (p.flowX || 0) * currentSpeed;
  const targetVz = p.desiredVz + (p.flowZ || 0) * currentSpeed;

  let vx = p.vx + (targetVx - p.vx) * blend;
  let vz = p.vz + (targetVz - p.vz) * blend;

  // Quadratic fluid drag slows excessively fast entry velocities naturally
  const hSpeed = Math.hypot(vx, vz);
  if (hSpeed > 0.001) {
    const qDrag = Math.exp(-0.32 * sub * hSpeed * dt);
    vx *= qDrag;
    vz *= qDrag;
  }

  // Vertical forces: gravity + Archimedes buoyancy + optional waterfall downdraft + swim/dive
  const gravity = 22.0;
  // Buoyancy exceeds gravity when deeply submerged (> ~0.62) so player gently floats up to breathe
  const buoyancy = 26.5 * sub * (0.62 + 0.38 * sub);
  let vy = p.vy + (buoyancy - gravity) * dt;

  if (p.inFalling) {
    vy -= 9.5 * dt;
  }

  if (p.jumpDown) {
    // Allow crisp shoreline hop when waist-deep near surface moving forward
    if (!p.headSubmerged && sub >= 0.25 && sub <= 0.85 && p.movingHorizontally) {
      vy = Math.max(vy, 5.1);
    } else {
      vy = Math.min(4.6, vy + 20.5 * dt);
    }
  } else if (p.diveDown) {
    vy = Math.max(-4.5, vy - 17.5 * dt);
  }

  // Linear viscous damping + quadratic splash damping scaled by submersion depth
  const linDrag = 1.4 + 3.8 * sub;
  vy *= Math.exp(-linDrag * dt);
  const vDrag = 1 / (1 + 0.48 * sub * Math.abs(vy) * dt);
  vy *= vDrag;

  // Clamp extreme vertical speeds inside water
  if (vy > 5.8) vy = 5.8;
  if (vy < -5.2) vy = -5.2;

  return { vx, vy, vz };
}

/**
 * Compute averaged corner top height for a water top vertex at integer grid corner (vx, y, vz).
 * Corner (vx, y, vz) touches the 4 horizontal cells:
 *   (vx - 1, y, vz - 1), (vx, y, vz - 1), (vx - 1, y, vz), (vx, y, vz)
 * @param {number} vx
 * @param {number} y
 * @param {number} vz
 * @param {(x:number,y:number,z:number)=>{level:number,falling:boolean}|null|undefined} getWater
 * @param {(x:number,y:number,z:number)=>boolean} isSolid
 * @returns {number}
 */
export function getWaterCornerHeight(vx, y, vz, getWater, isSolid) {
  let sum = 0;
  let weight = 0;
  let hasSourceOrFalling = false;
  let sourceHeight = 0;

  for (let ox = -1; ox <= 0; ox++) {
    for (let oz = -1; oz <= 0; oz++) {
      const cx = vx + ox;
      const cz = vz + oz;
      if (getWater(cx, y + 1, cz)) return 1.0;
      const cell = getWater(cx, y, cz);
      if (cell) {
        const h = getWaterSurfaceHeight(cell.level, cell.falling, false);
        if (cell.falling || cell.level === 0) {
          hasSourceOrFalling = true;
          sourceHeight = Math.max(sourceHeight, h);
          sum += h * 10;
          weight += 10;
        } else {
          sum += h;
          weight += 1;
        }
      } else if (!isSolid(cx, y, cz)) {
        // Taper flowing outer edges gently downward while keeping standalone sources crisp
        sum += 0.04;
        weight += 1;
      }
    }
  }

  if (weight === 0) return getWaterSurfaceHeight(0, false, false);
  // Standalone source blocks stay flat and clean at source height rather than pyramiding
  if (hasSourceOrFalling) {
    let anyLowerFlowing = false;
    for (let ox = -1; ox <= 0; ox++) {
      for (let oz = -1; oz <= 0; oz++) {
        const cell = getWater(vx + ox, y, vz + oz);
        if (cell && !cell.falling && cell.level > 0) {
          anyLowerFlowing = true;
        }
      }
    }
    if (!anyLowerFlowing) return sourceHeight;
  }
  return sum / weight;
}

/**
 * Create a voxel water simulation engine.
 *
 * @param {object} opts
 * @param {(x:number,y:number,z:number)=>boolean} opts.isSolid - true for opaque/solid terrain blocks
 * @param {(x:number,y:number,z:number)=>boolean} [opts.isWashable] - true for fragile non-solid blocks (e.g., torch)
 * @param {(x:number,y:number,z:number)=>void} [opts.onWashAway] - called when water replaces a washable block
 * @param {(x:number,y:number,z:number, prev:{level:number,falling:boolean}|null, next:{level:number,falling:boolean}|null)=>void} [opts.onCellChange]
 * @param {number} [opts.minY=-64]
 * @param {number} [opts.maxY=255]
 * @param {number} [opts.maxUpdatesPerTick=400]
 */
export function createWaterSim(opts) {
  const isSolid = opts.isSolid;
  const isWashable = opts.isWashable || (() => false);
  const onWashAway = opts.onWashAway || (() => {});
  const onCellChange = opts.onCellChange || (() => {});
  const minY = Number.isFinite(opts.minY) ? opts.minY : -64;
  const maxY = Number.isFinite(opts.maxY) ? opts.maxY : 255;
  const maxUpdatesPerTick = Math.max(16, opts.maxUpdatesPerTick || 400);

  /** @type {Map<string, {level:number, falling:boolean}>} */
  const cells = new Map();
  /** @type {Set<string>} */
  const dirtySet = new Set();
  /** @type {string[]} */
  const dirtyQueue = [];

  let version = 0;

  function canEnter(x, y, z) {
    if (y < minY || y > maxY) return false;
    return !isSolid(x, y, z);
  }

  function get(x, y, z) {
    return cells.get(waterKey(x, y, z)) || null;
  }

  function has(x, y, z) {
    return cells.has(waterKey(x, y, z));
  }

  function enqueue(x, y, z) {
    if (y < minY || y > maxY) return;
    const k = waterKey(x, y, z);
    if (dirtySet.has(k)) return;
    dirtySet.add(k);
    dirtyQueue.push(k);
  }

  function enqueueNeighbors(x, y, z) {
    enqueue(x + 1, y, z);
    enqueue(x - 1, y, z);
    enqueue(x, y, z + 1);
    enqueue(x, y, z - 1);
    enqueue(x, y - 1, z);
    enqueue(x, y + 1, z);
  }

  function setRaw(x, y, z, next) {
    const k = waterKey(x, y, z);
    const prev = cells.get(k) || null;
    if (!prev && !next) return false;
    if (prev && next && prev.level === next.level && prev.falling === next.falling) return false;

    if (next) {
      if (!prev && isWashable(x, y, z)) {
        onWashAway(x, y, z);
      }
      cells.set(k, { level: next.level, falling: Boolean(next.falling) });
    } else {
      cells.delete(k);
    }
    version++;
    onCellChange(x, y, z, prev, next ? { level: next.level, falling: Boolean(next.falling) } : null);
    return true;
  }

  /**
   * Returns true if a cell resting at (x, y, z) can spread horizontally:
   * solid floor directly underneath, OR a source water block directly underneath.
   */
  function canSpreadHorizontallyFrom(x, y, z) {
    if (isSolid(x, y - 1, z)) return true;
    const below = get(x, y - 1, z);
    return isWaterSource(below);
  }

  /**
   * BFS shortest-path search (depth <= SLOPE_SEARCH_DIST) from (sx, y, sz)
   * to find distance to the nearest drop-off cell.
   * Returns Infinity if no drop-off is reachable within SLOPE_SEARCH_DIST steps.
   */
  function distToDropOff(sx, y, sz) {
    if (!canEnter(sx, y, sz)) return Infinity;
    if (!isSolid(sx, y - 1, sz) && !isWaterSource(get(sx, y - 1, sz))) {
      return 0;
    }
    if (SLOPE_SEARCH_DIST <= 0) return Infinity;

    const visited = new Set([waterKey(sx, y, sz)]);
    /** @type {Array<[number, number, number]>} */
    const queue = [[sx, y, sz, 0]];
    let qi = 0;

    while (qi < queue.length) {
      const item = queue[qi++];
      const cx = item[0];
      const cy = item[1];
      const cz = item[2];
      const dist = item[3];
      if (dist >= SLOPE_SEARCH_DIST) continue;

      for (let i = 0; i < 4; i++) {
        const nx = cx + HORIZONTAL_DIRS[i][0];
        const nz = cz + HORIZONTAL_DIRS[i][1];
        if (!canEnter(nx, cy, nz)) continue;
        const nk = waterKey(nx, cy, nz);
        if (visited.has(nk)) continue;
        visited.add(nk);

        if (!isSolid(nx, cy - 1, nz) && !isWaterSource(get(nx, cy - 1, nz))) {
          return dist + 1;
        }
        queue.push([nx, cy, nz, dist + 1]);
      }
    }

    return Infinity;
  }

  /**
   * Compute a 4-bit mask of HORIZONTAL_DIRS toward the nearest drop-off(s)
   * from cell (x, y, z). If no drop-off is found within SLOPE_SEARCH_DIST,
   * returns 0b1111 (spread equally in all open directions).
   */
  function computeSlopeMask(x, y, z) {
    let best = Infinity;
    const dists = [Infinity, Infinity, Infinity, Infinity];

    for (let i = 0; i < 4; i++) {
      const d = distToDropOff(x + HORIZONTAL_DIRS[i][0], y, z + HORIZONTAL_DIRS[i][1]);
      dists[i] = d;
      if (d < best) best = d;
    }

    if (!Number.isFinite(best)) return 0b1111;
    let mask = 0;
    for (let i = 0; i < 4; i++) {
      if (dists[i] === best) mask |= 1 << i;
    }
    return mask;
  }

  /**
   * Returns true if neighbor (nx, y, nz) is allowed to push water into (x, y, z).
   */
  function neighborFeedsInto(nx, y, nz, x, z) {
    const nw = get(nx, y, nz);
    if (!nw) return false;
    if (!canSpreadHorizontallyFrom(nx, y, nz)) return false;

    const effLevel = nw.falling ? 0 : nw.level;
    if (effLevel >= WATER_MAX_LEVEL) return false;

    // Determine direction index from neighbor -> target
    let dirIdx = -1;
    const dx = x - nx;
    const dz = z - nz;
    for (let i = 0; i < 4; i++) {
      if (HORIZONTAL_DIRS[i][0] === dx && HORIZONTAL_DIRS[i][1] === dz) {
        dirIdx = i;
        break;
      }
    }
    if (dirIdx === -1) return false;

    // Source blocks always feed toward nearest drop-off(s), or all directions if flat.
    // Flowing blocks also obey slope preference from their own cell.
    const mask = computeSlopeMask(nx, y, nz);
    return (mask & (1 << dirIdx)) !== 0;
  }

  /**
   * Compute desired water state at (x, y, z) purely from its neighbors.
   */
  function computeDesiredState(x, y, z) {
    if (!canEnter(x, y, z)) return null;

    const existing = get(x, y, z);
    // Source blocks persist until removed explicitly or replaced by a solid block
    if (isWaterSource(existing)) return existing;

    // Count horizontal source neighbors for infinite water source rule
    let adjacentSources = 0;
    for (let i = 0; i < 4; i++) {
      const nw = get(x + HORIZONTAL_DIRS[i][0], y, z + HORIZONTAL_DIRS[i][1]);
      if (isWaterSource(nw)) adjacentSources++;
    }

    // Infinite source: 2+ horizontal sources over a solid block or water source
    if (adjacentSources >= 2 && canSpreadHorizontallyFrom(x, y, z)) {
      return { level: 0, falling: false };
    }

    // Vertical feed from water directly above
    if (get(x, y + 1, z)) {
      return { level: 0, falling: true };
    }

    // Horizontal feed from valid neighbors
    let bestLevel = Infinity;
    for (let i = 0; i < 4; i++) {
      const nx = x + HORIZONTAL_DIRS[i][0];
      const nz = z + HORIZONTAL_DIRS[i][1];
      const nw = get(nx, y, nz);
      if (!nw) continue;
      if (!neighborFeedsInto(nx, y, nz, x, z)) continue;
      const candLevel = (nw.falling ? 0 : nw.level) + 1;
      if (candLevel < bestLevel) bestLevel = candLevel;
    }

    if (bestLevel <= WATER_MAX_LEVEL) {
      return { level: bestLevel, falling: false };
    }
    return null;
  }

  function processCell(x, y, z) {
    const prev = get(x, y, z);
    const next = computeDesiredState(x, y, z);

    const changed = setRaw(x, y, z, next);
    if (changed) {
      enqueueNeighbors(x, y, z);
      // If a cell drained/increased level or vanished, wake horizontal ring for prompt drainage
      if (!next || (prev && next.level > prev.level)) {
        for (let i = 0; i < 4; i++) {
          const nx = x + HORIZONTAL_DIRS[i][0];
          const nz = z + HORIZONTAL_DIRS[i][1];
          if (has(nx, y, nz)) enqueue(nx, y, nz);
        }
      }
    } else if (next) {
      // Ensure newly reachable air/water cells under or beside active cells are queued on initial ticks
      if (canEnter(x, y - 1, z) && !has(x, y - 1, z)) {
        enqueue(x, y - 1, z);
      }
    }
    return changed;
  }

  /**
   * Place a water source block (level 0, not falling) at (x, y, z).
   * Returns true if placed/upgraded.
   */
  function placeSource(x, y, z) {
    if (!canEnter(x, y, z)) return false;
    const changed = setRaw(x, y, z, { level: 0, falling: false });
    enqueue(x, y, z);
    enqueueNeighbors(x, y, z);
    return changed;
  }

  /**
   * Remove a water block at (x, y, z) (typically when scooped by an empty bucket).
   * Returns true if a cell was removed.
   */
  function removeWater(x, y, z) {
    if (!has(x, y, z)) return false;
    const changed = setRaw(x, y, z, null);
    enqueue(x, y, z);
    enqueueNeighbors(x, y, z);
    return changed;
  }

  /**
   * Call whenever a solid (or washable) block is placed or broken at (x, y, z).
   * Clears water if solid was placed there, and wakes nearby water so slopes re-evaluate.
   */
  function notifyBlockChange(x, y, z) {
    if (isSolid(x, y, z) && has(x, y, z)) {
      setRaw(x, y, z, null);
    }
    enqueue(x, y, z);
    enqueueNeighbors(x, y, z);

    // Wake nearby water within slope search radius so breaking a trench redirects flow cleanly
    const r = SLOPE_SEARCH_DIST + 1;
    for (let dy = 0; dy <= 1; dy++) {
      const wy = y + dy;
      for (let dx = -r; dx <= r; dx++) {
        const rem = r - Math.abs(dx);
        for (let dz = -rem; dz <= rem; dz++) {
          const wx = x + dx;
          const wz = z + dz;
          if (has(wx, wy, wz)) {
            enqueue(wx, wy, wz);
            enqueueNeighbors(wx, wy, wz);
          }
        }
      }
    }
  }

  /**
   * Execute one simulation tick, processing the current wave of dirty cells.
   * Returns the number of cells that actually changed.
   */
  function stepTick() {
    if (dirtyQueue.length === 0) return 0;

    // Drain current wave snapshot so newly enqueued neighbors update on the *next* tick,
    // creating natural wave-by-wave flowing motion instead of instant teleporting.
    const count = Math.min(dirtyQueue.length, maxUpdatesPerTick);
    const wave = dirtyQueue.splice(0, count);
    for (let i = 0; i < wave.length; i++) {
      dirtySet.delete(wave[i]);
    }

    let changedCount = 0;
    for (let i = 0; i < wave.length; i++) {
      const [x, y, z] = parseWaterKey(wave[i]);
      if (processCell(x, y, z)) changedCount++;
    }
    return changedCount;
  }

  /**
   * Run ticks until idle or maxTicks reached (useful for tests or settle).
   */
  function settle(maxTicks = 64) {
    let total = 0;
    for (let t = 0; t < maxTicks; t++) {
      if (dirtyQueue.length === 0) break;
      total += stepTick();
    }
    return total;
  }

  function clear() {
    if (cells.size === 0 && dirtyQueue.length === 0) return;
    cells.clear();
    dirtySet.clear();
    dirtyQueue.length = 0;
    version++;
  }

  function serialize() {
    /** @type {Array<[number, number, number, number, number]>} */
    const out = [];
    for (const [k, cell] of cells.entries()) {
      const [x, y, z] = parseWaterKey(k);
      out.push([x, y, z, cell.level, cell.falling ? 1 : 0]);
    }
    return out;
  }

  function loadSerialized(entries, legacySourceCoords = []) {
    clear();
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (!Array.isArray(entry) || entry.length < 4) continue;
        const x = entry[0] | 0;
        const y = entry[1] | 0;
        const z = entry[2] | 0;
        const level = Math.max(0, Math.min(WATER_MAX_LEVEL, entry[3] | 0));
        const falling = Boolean(entry[4]);
        if (canEnter(x, y, z)) {
          cells.set(waterKey(x, y, z), { level, falling });
          enqueueNeighbors(x, y, z);
        }
      }
    }
    if (Array.isArray(legacySourceCoords)) {
      for (const coord of legacySourceCoords) {
        if (!Array.isArray(coord) || coord.length < 3) continue;
        const x = coord[0] | 0;
        const y = coord[1] | 0;
        const z = coord[2] | 0;
        if (canEnter(x, y, z) && !has(x, y, z)) {
          cells.set(waterKey(x, y, z), { level: 0, falling: false });
          enqueueNeighbors(x, y, z);
        }
      }
    }
    version++;
  }

  function getStats() {
    let sources = 0;
    for (const cell of cells.values()) {
      if (isWaterSource(cell)) sources++;
    }
    return {
      total: cells.size,
      sources,
      pending: dirtyQueue.length,
    };
  }

  return {
    cells,
    get,
    has,
    isSource: (x, y, z) => isWaterSource(get(x, y, z)),
    placeSource,
    removeWater,
    notifyBlockChange,
    stepTick,
    settle,
    clear,
    serialize,
    loadSerialized,
    getStats,
    computeFlowVector: (x, y, z) => computeFlowVector(x, y, z, get, isSolid),
    getCornerHeight: (vx, y, vz) => getWaterCornerHeight(vx, y, vz, get, isSolid),
    getVersion: () => version,
    hasPending: () => dirtyQueue.length > 0,
  };
}

/**
 * Build indexed translucent water geometry arrays for all active water cells.
 * Keeps output pure JS typed arrays so it's testable without WebGL.
 *
 * Face attributes:
 *   positions: Float32Array (xyz)
 *   normals:   Float32Array (xyz)
 *   uvs:       Float32Array (uv)
 *   flows:     Float32Array (fx, fz per vertex for animated UV scroll)
 *   skyLights: Float32Array (0..1 per vertex)
 *   indices:   Uint32Array
 *
 * @param {Map<string, {level:number, falling:boolean}>} cells
 * @param {(x:number,y:number,z:number)=>boolean} isSolid
 * @param {(x:number,y:number,z:number)=>number} [getSkyLight] - optional 0..1 sky light sampler
 * @param {(x:number,y:number,z:number)=>({level:number,falling:boolean}|null)} [getStaticWater] - optional static water lookup
 */
export function buildWaterGeometryData(cells, isSolid, getSkyLight, getStaticWater = null) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const flows = [];
  const skyLights = [];
  const indices = [];

  const getDyn = (x, y, z) => cells.get(waterKey(x, y, z)) || null;
  const get = getStaticWater
    ? (x, y, z) => getDyn(x, y, z) || getStaticWater(x, y, z)
    : getDyn;
  const sampleLight = getSkyLight || (() => 1.0);

  let vertCount = 0;

  function emitQuad(p0, p1, p2, p3, nx, ny, nz, u0, v0, u1, v1, fx, fz, light) {
    positions.push(
      p0[0], p0[1], p0[2],
      p1[0], p1[1], p1[2],
      p2[0], p2[1], p2[2],
      p3[0], p3[1], p3[2]
    );
    for (let i = 0; i < 4; i++) {
      normals.push(nx, ny, nz);
      flows.push(fx, fz);
      skyLights.push(light);
    }
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    indices.push(
      vertCount, vertCount + 1, vertCount + 2,
      vertCount, vertCount + 2, vertCount + 3
    );
    vertCount += 4;
  }

  for (const [key, cell] of cells.entries()) {
    const [x, y, z] = parseWaterKey(key);
    if (getStaticWater && getStaticWater(x, y, z)) continue;
    const hasAbove = Boolean(get(x, y + 1, z));
    const flow = computeFlowVector(x, y, z, get, isSolid);
    const light = Math.max(0.28, Math.min(1.0, sampleLight(x, y, z)));

    // Precompute the 4 top corner heights
    const h00 = hasAbove ? 1.0 : getWaterCornerHeight(x, y, z, get, isSolid);
    const h10 = hasAbove ? 1.0 : getWaterCornerHeight(x + 1, y, z, get, isSolid);
    const h01 = hasAbove ? 1.0 : getWaterCornerHeight(x, y, z + 1, get, isSolid);
    const h11 = hasAbove ? 1.0 : getWaterCornerHeight(x + 1, y, z + 1, get, isSolid);

    // Top face (visible if no water directly above)
    if (!hasAbove) {
      // Slight downward offset when against solid block prevents z-fighting on exact edges
      const nx = (h00 - h10 + h01 - h11) * 0.5;
      const nz = (h00 - h01 + h10 - h11) * 0.5;
      const ny = 1.0;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      emitQuad(
        [x, y + h01, z + 1],
        [x + 1, y + h11, z + 1],
        [x + 1, y + h10, z],
        [x, y + h00, z],
        nx / nLen, ny / nLen, nz / nLen,
        0, 0, 1, 1,
        flow.x * 1.1, flow.z * 1.1,
        light
      );
    }

    // Bottom face (visible if below is air / non-solid and not water)
    if (!get(x, y - 1, z) && !isSolid(x, y - 1, z)) {
      emitQuad(
        [x, y, z],
        [x + 1, y, z],
        [x + 1, y, z + 1],
        [x, y, z + 1],
        0, -1, 0,
        0, 0, 1, 1,
        0, 0,
        light * 0.8
      );
    }

    // Side faces: emit whenever neighbor is NOT water and NOT solid
    // +Z (South)
    if (!get(x, y, z + 1) && !isSolid(x, y, z + 1)) {
      emitQuad(
        [x, y, z + 1],
        [x + 1, y, z + 1],
        [x + 1, y + h11, z + 1],
        [x, y + h01, z + 1],
        0, 0, 1,
        0, 0, 1, Math.max(h01, h11),
        0, -1.45, // falling downward scroll along V
        light * 0.92
      );
    }
    // -Z (North)
    if (!get(x, y, z - 1) && !isSolid(x, y, z - 1)) {
      emitQuad(
        [x + 1, y, z],
        [x, y, z],
        [x, y + h00, z],
        [x + 1, y + h10, z],
        0, 0, -1,
        0, 0, 1, Math.max(h00, h10),
        0, -1.45,
        light * 0.92
      );
    }
    // +X (East)
    if (!get(x + 1, y, z) && !isSolid(x + 1, y, z)) {
      emitQuad(
        [x + 1, y, z + 1],
        [x + 1, y, z],
        [x + 1, y + h10, z],
        [x + 1, y + h11, z + 1],
        1, 0, 0,
        0, 0, 1, Math.max(h10, h11),
        0, -1.45,
        light * 0.88
      );
    }
    // -X (West)
    if (!get(x - 1, y, z) && !isSolid(x - 1, y, z)) {
      emitQuad(
        [x, y, z],
        [x, y, z + 1],
        [x, y + h01, z + 1],
        [x, y + h00, z],
        -1, 0, 0,
        0, 0, 1, Math.max(h00, h01),
        0, -1.45,
        light * 0.88
      );
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    flows: new Float32Array(flows),
    skyLights: new Float32Array(skyLights),
    indices: new Uint32Array(indices),
    vertexCount: vertCount,
  };
}
