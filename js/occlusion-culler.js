// Conservative 360-degree 256-Bin Angular Horizon & Cave-Slice Occlusion Culler (Zero-GC, Zero-Popping).
// Sweeps front-to-back mega-sectors using O(N log N) ordering and inserts tight 16x16 per-chunk
// conservative ridge blockers so distant hidden terrain is skipped before any WebGL draw call is queued.

export function createHorizonOcclusionCuller({ binCount = 256 } = {}) {
  const bins = Math.max(32, binCount | 0);
  const halfBins = bins * 0.5;
  const horizonSlope = new Float32Array(bins);
  const horizonFarDist = new Float32Array(bins);
  const TWO_PI = Math.PI * 2;
  const BIN_SCALE = bins / TWO_PI;

  // Reusable scalar output for getAngularSpan (eliminates per-call object heap allocation)
  let spanStart = 0;
  let spanCount = 0;

  function reset() {
    horizonSlope.fill(-1e9);
    horizonFarDist.fill(1e9);
  }

  function angleToBin(dx, dz) {
    let a = Math.atan2(dz, dx);
    if (a < 0) a += TWO_PI;
    let b = Math.floor(a * BIN_SCALE);
    if (b >= bins) b = bins - 1;
    return b;
  }

  /**
   * Computes conservative angular bin span into module scalars (spanStart, spanCount).
   * Returns false when camera sits inside/adjacent to the XZ box.
   */
  function computeAngularSpan(camX, camZ, minX, maxX, minZ, maxZ) {
    if (camX >= minX - 2 && camX <= maxX + 2 && camZ >= minZ - 2 && camZ <= maxZ + 2) {
      return false;
    }
    const b0 = angleToBin(minX - camX, minZ - camZ);
    const b1 = angleToBin(maxX - camX, minZ - camZ);
    const b2 = angleToBin(maxX - camX, maxZ - camZ);
    const b3 = angleToBin(minX - camX, maxZ - camZ);

    let minA = b0;
    let maxA = b0;
    let d1 = b1 - b0;
    if (d1 > halfBins) d1 -= bins;
    else if (d1 < -halfBins) d1 += bins;
    const i1 = b0 + d1;
    if (i1 < minA) minA = i1;
    if (i1 > maxA) maxA = i1;
    let d2 = b2 - b0;
    if (d2 > halfBins) d2 -= bins;
    else if (d2 < -halfBins) d2 += bins;
    const i2 = b0 + d2;
    if (i2 < minA) minA = i2;
    if (i2 > maxA) maxA = i2;
    let d3 = b3 - b0;
    if (d3 > halfBins) d3 -= bins;
    else if (d3 < -halfBins) d3 += bins;
    const i3 = b0 + d3;
    if (i3 < minA) minA = i3;
    if (i3 > maxA) maxA = i3;

    spanStart = ((minA % bins) + bins) % bins;
    const rawCount = (maxA - minA) + 1;
    spanCount = rawCount > bins ? bins : rawCount;
    return true;
  }

  /**
   * Evaluates whether a distant box is strictly behind AND completely below every occluding horizon ray.
   * Checks both nearDist and farDist depth extremes and enforces nearDist > horizonFarDist[bin]
   * so downward-looking cameras can never falsely occlude adjacent or higher terrain.
   */
  function isBoxOccludedByHorizon(camX, camY, camZ, minX, minY, minZ, maxX, maxY, maxZ, margin = 0.02) {
    if (!computeAngularSpan(camX, camZ, minX, maxX, minZ, maxZ) || spanCount >= bins * 0.45) {
      return false;
    }

    const cx = camX < minX ? minX : camX > maxX ? maxX : camX;
    const cz = camZ < minZ ? minZ : camZ > maxZ ? maxZ : camZ;
    const ndx = cx - camX, ndz = cz - camZ;
    const nearDist = Math.sqrt(ndx * ndx + ndz * ndz);
    if (nearDist < 32) return false;

    const fx = Math.abs(maxX - camX) > Math.abs(minX - camX) ? maxX : minX;
    const fz = Math.abs(maxZ - camZ) > Math.abs(minZ - camZ) ? maxZ : minZ;
    const fdx = fx - camX, fdz = fz - camZ;
    const farDist = Math.max(nearDist, Math.sqrt(fdx * fdx + fdz * fdz));

    const nearSlope = (maxY - camY) / nearDist;
    const farSlope = (maxY - camY) / farDist;

    for (let i = 0; i < spanCount; i++) {
      let bin = spanStart + i;
      if (bin >= bins) bin -= bins;
      if (nearDist <= horizonFarDist[bin]) {
        return false;
      }
      const hSlope = horizonSlope[bin];
      if (nearSlope + margin >= hSlope || farSlope + margin >= hSlope) {
        return false;
      }
    }
    return true;
  }

  /**
   * Inserts a complete, solid foreground sector or 16x16 chunk's minimum terrain height
   * as a conservative horizon blocker.
   */
  function insertSolidSectorOccluder(camX, camY, camZ, minX, minZ, maxX, maxZ, occluderTopY) {
    if (!Number.isFinite(occluderTopY)) return;
    if (!computeAngularSpan(camX, camZ, minX, maxX, minZ, maxZ) || spanCount <= 2 || spanCount >= bins * 0.45) {
      return;
    }

    const cx = camX < minX ? minX : camX > maxX ? maxX : camX;
    const cz = camZ < minZ ? minZ : camZ > maxZ ? maxZ : camZ;
    const ndx = cx - camX, ndz = cz - camZ;
    const nearDist = Math.sqrt(ndx * ndx + ndz * ndz);

    const fx = Math.abs(maxX - camX) > Math.abs(minX - camX) ? maxX : minX;
    const fz = Math.abs(maxZ - camZ) > Math.abs(minZ - camZ) ? maxZ : minZ;
    const fdx = fx - camX, fdz = fz - camZ;
    const farDist = Math.sqrt(fdx * fdx + fdz * fdz);
    if (nearDist < 16 || farDist < 16) return;

    const dy = occluderTopY - camY;
    const blockerSlope = dy < 0 ? (dy / nearDist) : (dy / farDist);

    const end = spanCount - 1;
    for (let i = 1; i < end; i++) {
      let bin = spanStart + i;
      if (bin >= bins) bin -= bins;
      if (blockerSlope > horizonSlope[bin]) {
        horizonSlope[bin] = blockerSlope;
        horizonFarDist[bin] = farDist;
      } else if (horizonFarDist[bin] > farDist && blockerSlope > horizonSlope[bin] - 0.005) {
        horizonFarDist[bin] = farDist;
      }
    }
  }

  // Zero-allocation in-place Shell/Insertion hybrid sort (fast O(N^1.2) on 1..500 sector items)
  function sortItemsByDistSq(items, count) {
    if (count <= 24) {
      for (let i = 1; i < count; i++) {
        const cur = items[i];
        const d = cur.distSq;
        let j = i - 1;
        while (j >= 0 && items[j].distSq > d) {
          items[j + 1] = items[j];
          j--;
        }
        items[j + 1] = cur;
      }
      return;
    }
    let gap = 1;
    while (gap < count / 3) gap = gap * 3 + 1;
    while (gap >= 1) {
      for (let i = gap; i < count; i++) {
        const cur = items[i];
        const d = cur.distSq;
        let j = i;
        while (j >= gap && items[j - gap].distSq > d) {
          items[j] = items[j - gap];
          j -= gap;
        }
        items[j] = cur;
      }
      gap = (gap / 3) | 0;
    }
  }

  /**
   * Full pass over sector descriptors (pure array, avoids Three.js coupling).
   * Supports optional per-chunk 16x16 conservative blockers via `item.chunkOccluders`.
   */
  function cullVisibleSectors({
    camX, camY, camZ,
    playerX, playerZ,
    fogOn, fogLimitSq,
    miningActive = false, caveRadius = 20,
    items, count
  }) {
    reset();
    if (count > 1) sortItemsByDistSq(items, count);

    const caveLimit = caveRadius + 1.5;
    let culled = 0;

    for (let i = 0; i < count; i++) {
      const item = items[i];
      item.occluded = false;

      // 1. Mining / Cave Cylinder Slice exact CPU culling
      if (miningActive) {
        if (
          item.maxX < playerX - caveLimit ||
          item.minX > playerX + caveLimit ||
          item.maxZ < playerZ - caveLimit ||
          item.minZ > playerZ + caveLimit
        ) {
          item.occluded = true;
          culled++;
          continue;
        }
      }

      // 2. Radial Fog-Limit AABB culling
      if (fogOn) {
        const cx = playerX < item.minX ? item.minX : playerX > item.maxX ? item.maxX : playerX;
        const cz = playerZ < item.minZ ? item.minZ : playerZ > item.maxZ ? item.maxZ : playerZ;
        const dx = cx - playerX;
        const dz = cz - playerZ;
        if (dx * dx + dz * dz > fogLimitSq) {
          item.occluded = true;
          culled++;
          continue;
        }
      }

      // 3. Conservative 360-degree 256-bin Horizon Occlusion Check
      if (isBoxOccludedByHorizon(
        camX, camY, camZ,
        item.minX, item.minY, item.minZ,
        item.maxX, item.maxY, item.maxZ
      )) {
        item.occluded = true;
        culled++;
        continue;
      }

      // 4. Register tight 16x16 per-chunk blockers if present, else fall back to sector blocker
      const cOcc = item.chunkOccluders;
      if (cOcc && cOcc.length > 0) {
        for (let k = 0; k < cOcc.length; k++) {
          const co = cOcc[k];
          if (co && Number.isFinite(co.topY)) {
            insertSolidSectorOccluder(camX, camY, camZ, co.minX, co.minZ, co.maxX, co.maxZ, co.topY);
          }
        }
      } else if (item.isCompleteSolid && Number.isFinite(item.occluderTopY)) {
        insertSolidSectorOccluder(
          camX, camY, camZ,
          item.minX, item.minZ, item.maxX, item.maxZ,
          item.occluderTopY
        );
      }
    }

    return culled;
  }

  return {
    reset,
    isBoxOccludedByHorizon,
    insertSolidSectorOccluder,
    cullVisibleSectors
  };
}
