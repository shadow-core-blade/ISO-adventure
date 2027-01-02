// Sub-Allocated Super-Chunk Mega-Sector Arena Batcher (Zero Visual Change, WebGL 1 + WebGL 2).
// Key features:
//  - Per-sector growable vertex & 6-direction normal-bucketed index arenas (0:+X,1:-X,2:+Y,3:-Y,4:+Z,5:-Z)
//  - Partial GPU uploads via BufferAttribute.addUpdateRange() (gl.bufferSubData) on single-chunk edits/arrivals
//  - Exact Int16Array quarter-block positions for unedited procedural sectors (50% VRAM savings, zero error),
//    automatically promoted to Float32Array if any edited chunk (e.g. torches) joins the sector
//  - CPU directional back-face bucket culling for both main camera AND orthographic sun shadow pass
//  - Shadow-caster layer tagging (layer 2) so shadow passes skip sky, outlines, particles & overlays
//  - Per-chunk 16x16 conservative ridge occluders exported for the 256-bin horizon culler
//  - Single-copy chunk data intake: accepts raw worker typed arrays directly without wrapping in THREE.Mesh

export const SECTOR_SHIFT = 2; // 2^2 = 4 chunks per side (4x4 = 16 chunks = 64x64 blocks)
const SECTOR_KEY_BIAS = 524288;
const SECTOR_KEY_SPAN = 1048576;
const FULL_SECTOR_CHUNKS = 1 << (SECTOR_SHIFT * 2);
const DIR_COUNT = 6;
const SHADOW_LAYER = 2;

function sectorKey(sx, sz) {
  return (sx + SECTOR_KEY_BIAS) * SECTOR_KEY_SPAN + (sz + SECTOR_KEY_BIAS);
}

function nextPow2(v, minCap) {
  let c = minCap;
  while (c < v) c *= 2;
  return c;
}

function calcDirFromNormals(nrmArr, i0) {
  const nx = nrmArr[i0 * 3];
  const ny = nrmArr[i0 * 3 + 1];
  const nz = nrmArr[i0 * 3 + 2];
  if (nx > 0) return 0;
  if (nx < 0) return 1;
  if (ny > 0) return 2;
  if (ny < 0) return 3;
  if (nz > 0) return 4;
  return 5;
}

function normalizeChunkBuffers(input) {
  // Supports both raw chunk data packets (from worker / fast fallback) and legacy THREE.Mesh wrappers.
  if (input && input.geometry) {
    const g = input.geometry;
    const ch = input.userData.chunk;
    const pos = g.attributes.position ? g.attributes.position.array : null;
    const nrm = g.attributes.normal ? g.attributes.normal.array : null;
    const col = g.attributes.color ? g.attributes.color.array : null;
    const ao = g.attributes.aAO ? g.attributes.aAO.array : null;
    const sky = g.attributes.aSkyLight ? g.attributes.aSkyLight.array : null;
    const idx = g.index ? g.index.array : null;
    let edgePos = null, edgeSky = null, edgeIdx = null, edgeShared = false;
    if (input.children && input.children.length) {
      for (let i = 0; i < input.children.length; i++) {
        const c = input.children[i];
        if (!c || !c.geometry || !c.geometry.attributes.position) continue;
        edgePos = c.geometry.attributes.position.array;
        edgeSky = c.geometry.attributes.aSkyLight ? c.geometry.attributes.aSkyLight.array : null;
        edgeShared = Boolean(c.userData && c.userData.sharedQuadIndex);
        edgeIdx = edgeShared ? null : (c.geometry.index ? c.geometry.index.array : null);
        break;
      }
    }
    const wb = input.userData.worldBox;
    return {
      cx: ch[0],
      cz: ch[1],
      isEdited: Boolean(input.userData.isEdited),
      useFloatPos: Boolean(input.userData.useFloatPos),
      minSurfaceH: Number.isFinite(input.userData.minSurfaceH) ? input.userData.minSurfaceH : -Infinity,
      minY: wb ? wb.min.y : (g.boundingBox ? g.boundingBox.min.y : -64),
      maxY: wb ? wb.max.y : (g.boundingBox ? g.boundingBox.max.y : 128),
      positions: pos,
      normals: nrm,
      colors: col,
      aoLights: ao,
      skyLights: sky,
      indices: idx,
      dirCounts: input.userData.dirCounts || null,
      edgePositions: edgePos,
      edgeSkyLights: edgeSky,
      edgeIndices: edgeIdx,
      edgeShared
    };
  }
  return input;
}

export function createRegionBatcher({
  THREE,
  worldRoot,
  sectorParent = worldRoot,
  CH,
  terrainMat,
  terrainMatEarlyZ,
  terrainMatStd = terrainMat,
  terrainMatStdEarlyZ = terrainMatEarlyZ,
  outlineMat,
  outlineMatEarlyZ,
  getSharedQuadIndexAttr,
  isOutlineChunkVisible
}) {
  const sectorHost = sectorParent || worldRoot;
  const sectors = new Map();
  const dirtySectors = new Set();
  const sectorList = [];
  let sectorListDirty = true;
  let version = 0;

  let activeTerrainMat = terrainMat;
  let activeTerrainMatEarlyZ = terrainMatEarlyZ;
  let activeTerrainMatStd = terrainMatStd;
  let activeTerrainMatStdEarlyZ = terrainMatStdEarlyZ;
  let activeOutlineMat = outlineMat;
  let activeOutlineMatEarlyZ = outlineMatEarlyZ;

  let earlyZMode = true;
  let enhancedShadersMode = true;
  let flushTick = 0;

  // Scratch bucket arrays for sorting legacy non-bucketed chunk indices without allocation
  const bucketScratch = [
    new Uint32Array(2048),
    new Uint32Array(2048),
    new Uint32Array(2048),
    new Uint32Array(2048),
    new Uint32Array(2048),
    new Uint32Array(2048)
  ];
  const bucketCounts = new Uint32Array(6);

  const compareDirtySectors = (a, b) => {
    const aMissing = a.arenaBuilt ? 1 : 0;
    const bMissing = b.arenaBuilt ? 1 : 0;
    if (aMissing !== bMissing) return aMissing - bMissing;
    return a._flushDistSq - b._flushDistSq;
  };

  const stats = {
    sectorCount: 0,
    dirtyCount: 0,
    rebuilds: 0,
    arenaPatches: 0,
    coalescedSkips: 0,
    dirCulledBuckets: 0,
    shadowDirCulled: 0,
    lastRebuildMs: 0,
    earlyZActive: true
  };

  function resolveTerrainMaterial(useEZ) {
    if (enhancedShadersMode) return useEZ ? activeTerrainMatEarlyZ : activeTerrainMat;
    return useEZ ? activeTerrainMatStdEarlyZ : activeTerrainMatStd;
  }

  function resolveOutlineMaterial(useEZ) {
    return useEZ ? activeOutlineMatEarlyZ : activeOutlineMat;
  }

  function getOrCreateSector(sx, sz) {
    const sk = sectorKey(sx, sz);
    let sec = sectors.get(sk);
    if (!sec) {
      const originX = sx * (1 << SECTOR_SHIFT) * CH;
      const originZ = sz * (1 << SECTOR_SHIFT) * CH;
      sec = {
        key: sk,
        sx,
        sz,
        originX,
        originZ,
        midX: originX + (1 << (SECTOR_SHIFT - 1)) * CH,
        midZ: originZ + (1 << (SECTOR_SHIFT - 1)) * CH,
        chunks: new Map(),      // id -> chunkPayload (only held until flushed when compacting or fallback needed)
        pendingAdd: new Map(),  // id -> chunkPayload queued for arena patch
        pendingRemove: new Set(),
        slots: new Map(),       // id -> { id, cx, cz, vOff, vCap, vUsed, dOff[6], dCap[6], dUsed[6], oVOff, oVCap, oVUsed, oIOff, oICap, oIUsed, isEdited, minSurfaceH, minY, maxY, showOut }
        chunkOccluders: [],
        // GPU Arena state
        arenaBuilt: false,
        useInt16Pos: true,
        posAttr: null,
        nrmAttr: null,
        colAttr: null,
        aoAttr: null,
        skyAttr: null,
        vertCap: 0,
        vertTail: 0,
        dirIdxAttrs: [null, null, null, null, null, null],
        dirIdxCaps: new Uint32Array(6),
        dirIdxTails: new Uint32Array(6),
        dirDeadIdx: new Uint32Array(6),
        dirActiveCounts: new Uint32Array(6),
        dirMeshes: [null, null, null, null, null, null],
        freeVertSlots: [],
        freeDirSlots: [[], [], [], [], [], []],
        // Outline arena
        outBuilt: false,
        outVertCap: 0,
        outVertTail: 0,
        outIdxCap: 0,
        outIdxTail: 0,
        outDeadIdx: 0,
        outPosAttr: null,
        outSkyAttr: null,
        outIdxAttr: null,
        outSharedIdx: false,
        freeOutVSlots: [],
        freeOutISlots: [],
        terrainMesh: null,      // primary representative handle (+Y or first non-empty bucket)
        outlineMesh: null,
        worldBox: new THREE.Box3(),
        occluderTopY: NaN,
        isCompleteSolid: false,
        hasEdits: false,
        hasFloatPos: false,
        hasVisible: true,
        dirVisMask: 63,
        shadowSavedVis: true,
        shadowSavedDirMask: 63,
        dirty: false,
        fullRebuildNeeded: true,
        dirtyTick: 0,
        renderOrderBucket: -9999,
        version: 0
      };
      sectors.set(sk, sec);
      sectorListDirty = true;
      stats.sectorCount = sectors.size;
    }
    return sec;
  }

  function disposeArenaMeshes(sec) {
    for (let d = 0; d < DIR_COUNT; d++) {
      const dm = sec.dirMeshes[d];
      if (dm) {
        sectorHost.remove(dm);
        if (dm.geometry) {
          // Detach shared vertex attributes before disposing geometry shell
          dm.geometry.deleteAttribute('position');
          dm.geometry.deleteAttribute('normal');
          dm.geometry.deleteAttribute('color');
          dm.geometry.deleteAttribute('aAO');
          dm.geometry.deleteAttribute('aSkyLight');
          dm.geometry.dispose();
        }
        sec.dirMeshes[d] = null;
      }
      sec.dirIdxAttrs[d] = null;
    }
    sec.posAttr = null;
    sec.nrmAttr = null;
    sec.colAttr = null;
    sec.aoAttr = null;
    sec.skyAttr = null;
    sec.vertCap = 0;
    sec.vertTail = 0;
    sec.dirIdxCaps.fill(0);
    sec.dirIdxTails.fill(0);
    sec.dirDeadIdx.fill(0);
    sec.dirActiveCounts.fill(0);
    sec.freeVertSlots.length = 0;
    for (let d = 0; d < DIR_COUNT; d++) sec.freeDirSlots[d].length = 0;
    sec.terrainMesh = null;
    sec.arenaBuilt = false;

    if (sec.outlineMesh) {
      sectorHost.remove(sec.outlineMesh);
      if (sec.outlineMesh.geometry) {
        if (sec.outSharedIdx) sec.outlineMesh.geometry.setIndex(null);
        sec.outlineMesh.geometry.dispose();
      }
      sec.outlineMesh = null;
    }
    sec.outPosAttr = null;
    sec.outSkyAttr = null;
    sec.outIdxAttr = null;
    sec.outVertCap = 0;
    sec.outVertTail = 0;
    sec.outIdxCap = 0;
    sec.outIdxTail = 0;
    sec.outDeadIdx = 0;
    sec.freeOutVSlots.length = 0;
    sec.freeOutISlots.length = 0;
    sec.outBuilt = false;
  }

  function markDirty(sec) {
    if (!sec) return;
    if (sec.dirty) return;
    sec.dirtyTick = flushTick;
    sec.dirty = true;
    dirtySectors.add(sec.key);
    stats.dirtyCount = dirtySectors.size;
  }

  function recomputeSectorMetadata(sec) {
    let anyEdits = false;
    let anyFloatPos = false;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let minSurfaceH = Infinity;
    let allCompleteSurf = sec.slots.size === FULL_SECTOR_CHUNKS;
    const occ = sec.chunkOccluders;
    occ.length = 0;
    for (const s of sec.slots.values()) {
      if (s.useFloatPos) anyFloatPos = true;
      if (s.isEdited) {
        anyEdits = true;
        anyFloatPos = true;
        allCompleteSurf = false;
      } else if (Number.isFinite(s.minSurfaceH)) {
        if (s.minSurfaceH < minSurfaceH) minSurfaceH = s.minSurfaceH;
        occ.push({
          minX: s.cx * CH,
          minZ: s.cz * CH,
          maxX: (s.cx + 1) * CH,
          maxZ: (s.cz + 1) * CH,
          topY: s.minSurfaceH
        });
      } else {
        allCompleteSurf = false;
      }
      const x0 = s.cx * CH, z0 = s.cz * CH;
      if (x0 < minX) minX = x0;
      if (x0 + CH > maxX) maxX = x0 + CH;
      if (z0 < minZ) minZ = z0;
      if (z0 + CH > maxZ) maxZ = z0 + CH;
      if (s.minY < minY) minY = s.minY;
      if (s.maxY > maxY) maxY = s.maxY;
    }
    sec.hasEdits = anyEdits;
    sec.hasFloatPos = anyFloatPos;
    sec.occluderTopY = (!anyEdits && allCompleteSurf && Number.isFinite(minSurfaceH)) ? minSurfaceH : NaN;
    sec.isCompleteSolid = Number.isFinite(sec.occluderTopY);
    if (Number.isFinite(minX)) {
      sec.worldBox.min.set(minX, minY, minZ);
      sec.worldBox.max.set(maxX, maxY + 1.01, maxZ);
    }
  }

  function applySectorMeshVisibility(sec) {
    const vis = sec.hasVisible;
    const mask = sec.dirVisMask;
    for (let d = 0; d < DIR_COUNT; d++) {
      const dm = sec.dirMeshes[d];
      if (!dm) continue;
      dm.visible = vis && sec.dirIdxTails[d] > 0 && ((mask & (1 << d)) !== 0);
    }
    if (sec.outlineMesh) {
      sec.outlineMesh.visible = vis && sec.outIdxTail > 0;
    }
  }

  function ensureBucketedIndices(c) {
    const idx = c.indices;
    if (!idx || !idx.length) {
      bucketCounts.fill(0);
      return null;
    }
    if (c.dirCounts && c.dirCounts.length === 6) {
      let sum = 0;
      for (let d = 0; d < 6; d++) {
        bucketCounts[d] = c.dirCounts[d];
        sum += c.dirCounts[d];
      }
      if (sum === idx.length) return idx; // already pre-sorted contiguously by worker!
    }
    // Fallback for legacy unbucketed chunk indices: sort into 6 cardinal buckets by triangle normal
    bucketCounts.fill(0);
    const nrm = c.normals;
    for (let i = 0; i < idx.length; i += 3) {
      const i0 = idx[i], i1 = idx[i + 1], i2 = idx[i + 2];
      const d = nrm ? calcDirFromNormals(nrm, i0) : 2;
      let dc = bucketCounts[d];
      if (dc + 3 > bucketScratch[d].length) {
        const next = new Uint32Array(bucketScratch[d].length * 2);
        next.set(bucketScratch[d]);
        bucketScratch[d] = next;
      }
      bucketScratch[d][dc] = i0;
      bucketScratch[d][dc + 1] = i1;
      bucketScratch[d][dc + 2] = i2;
      bucketCounts[d] = dc + 3;
    }
    return null;
  }

  function writeChunkIntoArena(sec, slot, c, patchGPU) {
    const vCount = c.positions ? (c.positions.length / 3) | 0 : 0;
    const vOff = slot.vOff;
    const v3 = vOff * 3;
    const posArr = sec.posAttr.array;
    const nrmArr = sec.nrmAttr.array;
    const colArr = sec.colAttr.array;
    const aoArr = sec.aoAttr.array;
    const skyArr = sec.skyAttr.array;

    if (vCount > 0) {
      if (sec.useInt16Pos) {
        const ox = sec.originX, oz = sec.originZ;
        const srcP = c.positions;
        for (let i = 0; i < vCount * 3; i += 3) {
          posArr[v3 + i] = Math.round((srcP[i] - ox) * 4);
          posArr[v3 + i + 1] = Math.round(srcP[i + 1] * 4);
          posArr[v3 + i + 2] = Math.round((srcP[i + 2] - oz) * 4);
        }
      } else {
        posArr.set(c.positions, v3);
      }
      if (c.normals instanceof Int8Array) {
        nrmArr.set(c.normals, v3);
      } else if (c.normals) {
        for (let i = 0; i < vCount * 3; i++) nrmArr[v3 + i] = Math.round(c.normals[i] * 127);
      }
      if (c.colors instanceof Uint8Array) {
        colArr.set(c.colors, v3);
      } else if (c.colors) {
        for (let i = 0; i < vCount * 3; i++) {
          const n = Math.round(c.colors[i] * 255);
          colArr[v3 + i] = n < 0 ? 0 : n > 255 ? 255 : n;
        }
      }
      if (c.aoLights instanceof Uint8Array) {
        aoArr.set(c.aoLights, vOff);
      } else if (c.aoLights) {
        for (let i = 0; i < vCount; i++) {
          const n = Math.round(c.aoLights[i] * 255);
          aoArr[vOff + i] = n < 0 ? 0 : n > 255 ? 255 : n;
        }
      } else {
        aoArr.fill(255, vOff, vOff + vCount);
      }
      if (c.skyLights instanceof Uint8Array) {
        skyArr.set(c.skyLights, vOff);
      } else if (c.skyLights) {
        for (let i = 0; i < vCount; i++) {
          const n = Math.round(c.skyLights[i] * 255);
          skyArr[vOff + i] = n < 0 ? 0 : n > 255 ? 255 : n;
        }
      } else {
        skyArr.fill(255, vOff, vOff + vCount);
      }

      if (patchGPU) {
        sec.posAttr.addUpdateRange(v3, vCount * 3);
        sec.posAttr.needsUpdate = true;
        sec.nrmAttr.addUpdateRange(v3, vCount * 3);
        sec.nrmAttr.needsUpdate = true;
        sec.colAttr.addUpdateRange(v3, vCount * 3);
        sec.colAttr.needsUpdate = true;
        sec.aoAttr.addUpdateRange(vOff, vCount);
        sec.aoAttr.needsUpdate = true;
        sec.skyAttr.addUpdateRange(vOff, vCount);
        sec.skyAttr.needsUpdate = true;
      }
    }

    const preSorted = ensureBucketedIndices(c);
    let srcOff = 0;
    for (let d = 0; d < DIR_COUNT; d++) {
      const dc = bucketCounts[d];
      const dAttr = sec.dirIdxAttrs[d];
      const dOff = slot.dOff[d];
      const prevUsed = slot.dUsed[d];
      if (dc > 0) {
        const dst = dAttr.array;
        const src = preSorted || bucketScratch[d];
        const sBase = preSorted ? srcOff : 0;
        for (let i = 0; i < dc; i++) dst[dOff + i] = src[sBase + i] + vOff;
        if (prevUsed > dc) {
          dst.fill(0, dOff + dc, dOff + prevUsed);
        }
        if (patchGPU) {
          dAttr.addUpdateRange(dOff, Math.max(dc, prevUsed));
          dAttr.needsUpdate = true;
        }
        srcOff += dc;
      } else if (prevUsed > 0) {
        dAttr.array.fill(0, dOff, dOff + prevUsed);
        if (patchGPU) {
          dAttr.addUpdateRange(dOff, prevUsed);
          dAttr.needsUpdate = true;
        }
      }
      sec.dirActiveCounts[d] += (dc - prevUsed);
      slot.dUsed[d] = dc;
      const dm = sec.dirMeshes[d];
      if (dm) dm.geometry.setDrawRange(0, sec.dirIdxTails[d]);
    }
    slot.vUsed = vCount;
  }

  function freeChunkSlot(sec, slot, patchGPU) {
    if (!slot) return;
    if (slot.vCap > 0) sec.freeVertSlots.push({ off: slot.vOff, cap: slot.vCap });
    for (let d = 0; d < DIR_COUNT; d++) {
      const used = slot.dUsed[d];
      if (used > 0 && sec.dirIdxAttrs[d]) {
        sec.dirIdxAttrs[d].array.fill(0, slot.dOff[d], slot.dOff[d] + used);
        if (patchGPU) {
          sec.dirIdxAttrs[d].addUpdateRange(slot.dOff[d], used);
          sec.dirIdxAttrs[d].needsUpdate = true;
        }
        sec.dirDeadIdx[d] += used;
        sec.dirActiveCounts[d] -= used;
      }
      if (slot.dCap[d] > 0) {
        sec.freeDirSlots[d].push({ off: slot.dOff[d], cap: slot.dCap[d] });
      }
      slot.dUsed[d] = 0;
    }
    // Zero outline indices belonging to removed chunk
    if (slot.oIUsed > 0 && sec.outIdxAttr) {
      sec.outIdxAttr.array.fill(0, slot.oIOff, slot.oIOff + slot.oIUsed);
      if (patchGPU) {
        sec.outIdxAttr.addUpdateRange(slot.oIOff, slot.oIUsed);
        sec.outIdxAttr.needsUpdate = true;
      }
      sec.outDeadIdx += slot.oIUsed;
    }
    if (slot.oVCap > 0) sec.freeOutVSlots.push({ off: slot.oVOff, cap: slot.oVCap });
    if (slot.oICap > 0) sec.freeOutISlots.push({ off: slot.oIOff, cap: slot.oICap });
    slot.oIUsed = 0;
    slot.oVUsed = 0;
  }

  function tryAllocFromFree(list, needed) {
    let bestIdx = -1;
    let bestCap = Infinity;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (f.cap >= needed && f.cap < bestCap) {
        bestCap = f.cap;
        bestIdx = i;
        if (bestCap === needed) break;
      }
    }
    if (bestIdx < 0) return null;
    const picked = list[bestIdx];
    list[bestIdx] = list[list.length - 1];
    list.pop();
    return picked;
  }

  function writeOutlineIntoArena(sec, slot, c, showOut, patchGPU) {
    if (!sec.outBuilt) return;
    const hasOut = showOut && c.edgePositions && c.edgePositions.length > 0;
    const prevUsed = slot.oIUsed || 0;
    if (!hasOut) {
      if (prevUsed > 0 && sec.outIdxAttr) {
        sec.outIdxAttr.array.fill(0, slot.oIOff, slot.oIOff + prevUsed);
        if (patchGPU) {
          sec.outIdxAttr.addUpdateRange(slot.oIOff, prevUsed);
          sec.outIdxAttr.needsUpdate = true;
        }
        sec.outDeadIdx += prevUsed;
      }
      slot.oVUsed = 0;
      slot.oIUsed = 0;
      return;
    }
    const ovc = (c.edgePositions.length / 3) | 0;
    const oic = c.edgeIndices ? c.edgeIndices.length : ((ovc >> 2) * 6);
    const vOff = slot.oVOff;
    const iOff = slot.oIOff;
    sec.outPosAttr.array.set(c.edgePositions, vOff * 3);
    if (c.edgeSkyLights instanceof Uint8Array && c.edgeSkyLights.length === ovc) {
      sec.outSkyAttr.array.set(c.edgeSkyLights, vOff);
    } else if (c.edgeSkyLights && c.edgeSkyLights.length === ovc) {
      const sArr = sec.outSkyAttr.array;
      for (let i = 0; i < ovc; i++) {
        const n = Math.round(c.edgeSkyLights[i] * 255);
        sArr[vOff + i] = n < 0 ? 0 : n > 255 ? 255 : n;
      }
    } else {
      sec.outSkyAttr.array.fill(255, vOff, vOff + ovc);
    }
    const iArr = sec.outIdxAttr.array;
    if (c.edgeIndices) {
      for (let i = 0; i < oic; i++) iArr[iOff + i] = c.edgeIndices[i] + vOff;
    } else {
      const qc = ovc >> 2;
      for (let q = 0; q < qc; q++) {
        const b = vOff + q * 4;
        const o = iOff + q * 6;
        iArr[o] = b; iArr[o + 1] = b + 1; iArr[o + 2] = b + 2;
        iArr[o + 3] = b; iArr[o + 4] = b + 2; iArr[o + 5] = b + 3;
      }
    }
    if (prevUsed > oic) iArr.fill(0, iOff + oic, iOff + prevUsed);
    if (patchGPU) {
      sec.outPosAttr.addUpdateRange(vOff * 3, ovc * 3);
      sec.outPosAttr.needsUpdate = true;
      sec.outSkyAttr.addUpdateRange(vOff, ovc);
      sec.outSkyAttr.needsUpdate = true;
      sec.outIdxAttr.addUpdateRange(iOff, Math.max(oic, prevUsed));
      sec.outIdxAttr.needsUpdate = true;
    }
    slot.oVUsed = ovc;
    slot.oIUsed = oic;
    if (sec.outlineMesh) sec.outlineMesh.geometry.setDrawRange(0, sec.outIdxTail);
  }

  function tryPatchSectorArena(sec) {
    if (!sec.arenaBuilt || sec.fullRebuildNeeded) return false;
    // Check if any pending chunk requires Int16 -> Float32 promotion
    for (const c of sec.pendingAdd.values()) {
      if ((c.isEdited || c.useFloatPos) && sec.useInt16Pos) return false;
    }

    // Apply removals first so freed slots can be reused immediately
    for (const id of sec.pendingRemove) {
      const oldSlot = sec.slots.get(id);
      if (oldSlot) {
        freeChunkSlot(sec, oldSlot, true);
        sec.slots.delete(id);
      }
    }

    // Check if all pending additions fit cumulatively within current arena capacities (including outlines)
    // Tracks simulated tail growth and reserved free-list slots so multi-chunk batches can never overflow.
    let simVertTail = sec.vertTail;
    const simDirTails = [
      sec.dirIdxTails[0], sec.dirIdxTails[1], sec.dirIdxTails[2],
      sec.dirIdxTails[3], sec.dirIdxTails[4], sec.dirIdxTails[5]
    ];
    let simOutVertTail = sec.outVertTail;
    let simOutIdxTail = sec.outIdxTail;
    const usedFreeV = [];
    const usedFreeD = [[], [], [], [], [], []];
    const usedFreeOV = [];
    const usedFreeOI = [];

    for (const [id, c] of sec.pendingAdd) {
      const vNeed = c.positions ? (c.positions.length / 3) | 0 : 0;
      const oldSlot = sec.slots.get(id);
      if (vNeed > 0 && !(oldSlot && oldSlot.vCap >= vNeed)) {
        if (!tryReserveFree(sec.freeVertSlots, vNeed, usedFreeV)) {
          if (simVertTail + vNeed > sec.vertCap) return false;
          simVertTail += vNeed;
        }
      }

      ensureBucketedIndices(c);
      for (let d = 0; d < DIR_COUNT; d++) {
        const dNeed = bucketCounts[d];
        if (dNeed === 0) continue;
        if (!(oldSlot && oldSlot.dCap[d] >= dNeed)) {
          if (!tryReserveFree(sec.freeDirSlots[d], dNeed, usedFreeD[d])) {
            if (simDirTails[d] + dNeed > sec.dirIdxCaps[d]) return false;
            simDirTails[d] += dNeed;
          }
        }
      }

      const showOut = !isOutlineChunkVisible || isOutlineChunkVisible(c.cx, c.cz);
      const hasOut = showOut && c.edgePositions && c.edgePositions.length > 0;
      if (hasOut) {
        if (!sec.outBuilt || !sec.outlineMesh) return false;
        const ovNeed = (c.edgePositions.length / 3) | 0;
        const oiNeed = c.edgeIndices ? c.edgeIndices.length : ((ovNeed >> 2) * 6);
        if (!(oldSlot && oldSlot.oVCap >= ovNeed)) {
          if (!tryReserveFree(sec.freeOutVSlots, ovNeed, usedFreeOV)) {
            if (simOutVertTail + ovNeed > sec.outVertCap) return false;
            simOutVertTail += ovNeed;
          }
        }
        if (!(oldSlot && oldSlot.oICap >= oiNeed)) {
          if (!tryReserveFree(sec.freeOutISlots, oiNeed, usedFreeOI)) {
            if (simOutIdxTail + oiNeed > sec.outIdxCap) return false;
            simOutIdxTail += oiNeed;
          }
        }
      }
    }

    // Check excessive dead-index fragmentation (> 40% dead with > 3072 wasted indices)
    for (let d = 0; d < DIR_COUNT; d++) {
      if (sec.dirDeadIdx[d] > 3072 && sec.dirDeadIdx[d] > simDirTails[d] * 0.4) {
        return false;
      }
    }

    // Commit all pending chunk additions directly via partial bufferSubData writes!
    for (const [id, c] of sec.pendingAdd) {
      const vNeed = c.positions ? (c.positions.length / 3) | 0 : 0;
      ensureBucketedIndices(c);
      let slot = sec.slots.get(id);
      if (!slot) {
        slot = {
          id,
          cx: c.cx,
          cz: c.cz,
          vOff: 0,
          vCap: 0,
          vUsed: 0,
          dOff: new Uint32Array(6),
          dCap: new Uint32Array(6),
          dUsed: new Uint32Array(6),
          oVOff: 0,
          oVCap: 0,
          oVUsed: 0,
          oIOff: 0,
          oICap: 0,
          oIUsed: 0,
          isEdited: Boolean(c.isEdited),
          useFloatPos: Boolean(c.useFloatPos),
          minSurfaceH: c.minSurfaceH,
          minY: c.minY,
          maxY: c.maxY,
          showOut: true
        };
        sec.slots.set(id, slot);
      } else {
        slot.isEdited = Boolean(c.isEdited);
        slot.useFloatPos = Boolean(c.useFloatPos);
        slot.minSurfaceH = c.minSurfaceH;
        slot.minY = c.minY;
        slot.maxY = c.maxY;
      }

      if (vNeed > slot.vCap) {
        if (slot.vCap > 0) sec.freeVertSlots.push({ off: slot.vOff, cap: slot.vCap });
        const reuse = tryAllocFromFree(sec.freeVertSlots, vNeed);
        if (reuse) {
          slot.vOff = reuse.off;
          slot.vCap = reuse.cap;
        } else {
          slot.vOff = sec.vertTail;
          slot.vCap = vNeed;
          sec.vertTail += vNeed;
        }
        // Re-assign all index buffers when vertex base shifts
        for (let d = 0; d < DIR_COUNT; d++) {
          if (slot.dUsed[d] > 0 && sec.dirIdxAttrs[d]) {
            sec.dirIdxAttrs[d].array.fill(0, slot.dOff[d], slot.dOff[d] + slot.dUsed[d]);
            sec.dirIdxAttrs[d].addUpdateRange(slot.dOff[d], slot.dUsed[d]);
            sec.dirIdxAttrs[d].needsUpdate = true;
            sec.dirDeadIdx[d] += slot.dUsed[d];
            sec.dirActiveCounts[d] -= slot.dUsed[d];
            slot.dUsed[d] = 0;
          }
        }
      }

      for (let d = 0; d < DIR_COUNT; d++) {
        const dNeed = bucketCounts[d];
        if (dNeed > slot.dCap[d]) {
          if (slot.dUsed[d] > 0 && sec.dirIdxAttrs[d]) {
            sec.dirIdxAttrs[d].array.fill(0, slot.dOff[d], slot.dOff[d] + slot.dUsed[d]);
            sec.dirIdxAttrs[d].addUpdateRange(slot.dOff[d], slot.dUsed[d]);
            sec.dirIdxAttrs[d].needsUpdate = true;
            sec.dirDeadIdx[d] += slot.dUsed[d];
            sec.dirActiveCounts[d] -= slot.dUsed[d];
            slot.dUsed[d] = 0;
          }
          if (slot.dCap[d] > 0) sec.freeDirSlots[d].push({ off: slot.dOff[d], cap: slot.dCap[d] });
          const reuseD = tryAllocFromFree(sec.freeDirSlots[d], dNeed);
          if (reuseD) {
            slot.dOff[d] = reuseD.off;
            slot.dCap[d] = reuseD.cap;
          } else {
            slot.dOff[d] = sec.dirIdxTails[d];
            slot.dCap[d] = dNeed;
            sec.dirIdxTails[d] += dNeed;
          }
        }
      }

      writeChunkIntoArena(sec, slot, c, true);

      const showOut = !isOutlineChunkVisible || isOutlineChunkVisible(c.cx, c.cz);
      slot.showOut = showOut;
      const hasOut = showOut && c.edgePositions && c.edgePositions.length > 0;
      if (hasOut) {
        const ovNeed = (c.edgePositions.length / 3) | 0;
        const oiNeed = c.edgeIndices ? c.edgeIndices.length : ((ovNeed >> 2) * 6);
        if (ovNeed > slot.oVCap) {
          if (slot.oVCap > 0) sec.freeOutVSlots.push({ off: slot.oVOff, cap: slot.oVCap });
          const reuseOV = tryAllocFromFree(sec.freeOutVSlots, ovNeed);
          if (reuseOV) { slot.oVOff = reuseOV.off; slot.oVCap = reuseOV.cap; }
          else { slot.oVOff = sec.outVertTail; slot.oVCap = ovNeed; sec.outVertTail += ovNeed; }
        }
        if (oiNeed > slot.oICap) {
          if (slot.oIUsed > 0 && sec.outIdxAttr) {
            sec.outIdxAttr.array.fill(0, slot.oIOff, slot.oIOff + slot.oIUsed);
            sec.outIdxAttr.addUpdateRange(slot.oIOff, slot.oIUsed);
            sec.outIdxAttr.needsUpdate = true;
            sec.outDeadIdx += slot.oIUsed;
            slot.oIUsed = 0;
          }
          if (slot.oICap > 0) sec.freeOutISlots.push({ off: slot.oIOff, cap: slot.oICap });
          const reuseOI = tryAllocFromFree(sec.freeOutISlots, oiNeed);
          if (reuseOI) { slot.oIOff = reuseOI.off; slot.oICap = reuseOI.cap; }
          else { slot.oIOff = sec.outIdxTail; slot.oICap = oiNeed; sec.outIdxTail += oiNeed; }
        }
      }
      writeOutlineIntoArena(sec, slot, c, showOut, true);
    }

    sec.pendingAdd.clear();
    sec.pendingRemove.clear();
    sec.dirty = false;
    recomputeSectorMetadata(sec);
    applySectorMeshVisibility(sec);
    sec.version++;
    stats.arenaPatches++;
    return true;
  }

  function tryReserveFree(list, needed, usedIndices) {
    let bestIdx = -1;
    let bestCap = Infinity;
    for (let i = 0; i < list.length; i++) {
      if (usedIndices.indexOf(i) !== -1) continue;
      const cap = list[i].cap;
      if (cap >= needed && cap < bestCap) {
        bestCap = cap;
        bestIdx = i;
        if (bestCap === needed) break;
      }
    }
    if (bestIdx < 0) return false;
    usedIndices.push(bestIdx);
    return true;
  }

  function rebuildSector(sec) {
    disposeArenaMeshes(sec);
    sec.pendingAdd.clear();
    sec.pendingRemove.clear();
    sec.slots.clear();
    sec.dirty = false;
    sec.fullRebuildNeeded = false;
    if (!sec.chunks.size) {
      sec.chunkOccluders.length = 0;
      return;
    }

    // Pass 1: size exact vertex, 6-direction index, and outline arenas
    let tVerts = 0;
    const tDirInds = new Uint32Array(6);
    let oVerts = 0;
    let oInds = 0;
    let anyEdits = false;
    let anyFloatPos = false;
    const showOutMap = [];

    for (const [id, c] of sec.chunks) {
      const vc = c.positions ? (c.positions.length / 3) | 0 : 0;
      tVerts += vc;
      if (c.useFloatPos) anyFloatPos = true;
      if (c.isEdited) {
        anyEdits = true;
        anyFloatPos = true;
      }
      ensureBucketedIndices(c);
      for (let d = 0; d < DIR_COUNT; d++) tDirInds[d] += bucketCounts[d];
      const showOut = !isOutlineChunkVisible || isOutlineChunkVisible(c.cx, c.cz);
      showOutMap.push(showOut);
      if (showOut && c.edgePositions && c.edgePositions.length > 0) {
        const ovc = (c.edgePositions.length / 3) | 0;
        oVerts += ovc;
        oInds += c.edgeIndices ? c.edgeIndices.length : ((ovc >> 2) * 6);
      }
    }

    if (tVerts === 0) return;

    // Reserve ~25% growth headroom when sector is incomplete so arriving neighbors patch via bufferSubData
    const isComplete = sec.chunks.size === FULL_SECTOR_CHUNKS;
    const vertCap = isComplete ? tVerts : nextPow2(Math.ceil(tVerts * 1.25), 1024);
    const useInt16Pos = !anyFloatPos;
    const useU16Idx = vertCap <= 65535;

    sec.useInt16Pos = useInt16Pos;
    sec.vertCap = vertCap;
    sec.vertTail = 0;
    sec.posAttr = new THREE.BufferAttribute(
      useInt16Pos ? new Int16Array(vertCap * 3) : new Float32Array(vertCap * 3),
      3
    );
    sec.nrmAttr = new THREE.BufferAttribute(new Int8Array(vertCap * 3), 3, true);
    sec.colAttr = new THREE.BufferAttribute(new Uint8Array(vertCap * 3), 3, true);
    sec.aoAttr = new THREE.BufferAttribute(new Uint8Array(vertCap), 1, true);
    sec.skyAttr = new THREE.BufferAttribute(new Uint8Array(vertCap), 1, true);

    for (let d = 0; d < DIR_COUNT; d++) {
      const need = tDirInds[d];
      const cap = need === 0 ? 0 : (isComplete ? need : nextPow2(Math.ceil(need * 1.25), 512));
      sec.dirIdxCaps[d] = cap;
      sec.dirIdxTails[d] = 0;
      sec.dirDeadIdx[d] = 0;
      sec.dirActiveCounts[d] = 0;
      sec.dirIdxAttrs[d] = cap > 0
        ? new THREE.BufferAttribute(useU16Idx ? new Uint16Array(cap) : new Uint32Array(cap), 1)
        : null;
    }

    // Create outline arena with growth headroom if incomplete
    if (oVerts > 0 || !isComplete) {
      const ovCap = oVerts === 0 ? 512 : (isComplete ? oVerts : nextPow2(Math.ceil(oVerts * 1.25), 512));
      const oiCap = oInds === 0 ? 768 : (isComplete ? oInds : nextPow2(Math.ceil(oInds * 1.25), 768));
      const oU16 = ovCap <= 65535;
      sec.outVertCap = ovCap;
      sec.outVertTail = 0;
      sec.outIdxCap = oiCap;
      sec.outIdxTail = 0;
      sec.outDeadIdx = 0;
      sec.outPosAttr = new THREE.BufferAttribute(new Float32Array(ovCap * 3), 3);
      sec.outSkyAttr = new THREE.BufferAttribute(new Uint8Array(ovCap), 1, true);
      sec.outIdxAttr = new THREE.BufferAttribute(oU16 ? new Uint16Array(oiCap) : new Uint32Array(oiCap), 1);
      sec.outSharedIdx = false;
      sec.outBuilt = true;
    }

    // Pass 2: pack every chunk into its own arena slot
    let ci = 0;
    for (const [id, c] of sec.chunks) {
      const vNeed = c.positions ? (c.positions.length / 3) | 0 : 0;
      ensureBucketedIndices(c);
      const slot = {
        id,
        cx: c.cx,
        cz: c.cz,
        vOff: sec.vertTail,
        vCap: vNeed,
        vUsed: 0,
        dOff: new Uint32Array(6),
        dCap: new Uint32Array(6),
        dUsed: new Uint32Array(6),
        oVOff: 0,
        oVCap: 0,
        oVUsed: 0,
        oIOff: 0,
        oICap: 0,
        oIUsed: 0,
        isEdited: Boolean(c.isEdited),
        useFloatPos: Boolean(c.useFloatPos),
        minSurfaceH: c.minSurfaceH,
        minY: c.minY,
        maxY: c.maxY,
        showOut: showOutMap[ci++]
      };
      sec.vertTail += vNeed;
      for (let d = 0; d < DIR_COUNT; d++) {
        slot.dOff[d] = sec.dirIdxTails[d];
        slot.dCap[d] = bucketCounts[d];
        sec.dirIdxTails[d] += bucketCounts[d];
      }
      sec.slots.set(id, slot);
      writeChunkIntoArena(sec, slot, c, false);

      if (sec.outBuilt && slot.showOut && c.edgePositions && c.edgePositions.length > 0) {
        const ovNeed = (c.edgePositions.length / 3) | 0;
        const oiNeed = c.edgeIndices ? c.edgeIndices.length : ((ovNeed >> 2) * 6);
        slot.oVOff = sec.outVertTail;
        slot.oVCap = ovNeed;
        slot.oIOff = sec.outIdxTail;
        slot.oICap = oiNeed;
        sec.outVertTail += ovNeed;
        sec.outIdxTail += oiNeed;
        writeOutlineIntoArena(sec, slot, c, true, false);
      }
    }

    recomputeSectorMetadata(sec);
    const sphere = new THREE.Sphere();
    sec.worldBox.getBoundingSphere(sphere);

    const useEZ = earlyZMode && !sec.hasEdits;
    const tMat = resolveTerrainMaterial(useEZ);

    // Create up to 6 lightweight directional sub-meshes sharing the exact same vertex VBOs
    let firstMesh = null;
    for (let d = 0; d < DIR_COUNT; d++) {
      const dAttr = sec.dirIdxAttrs[d];
      if (!dAttr) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', sec.posAttr);
      g.setAttribute('normal', sec.nrmAttr);
      g.setAttribute('color', sec.colAttr);
      g.setAttribute('aAO', sec.aoAttr);
      g.setAttribute('aSkyLight', sec.skyAttr);
      g.setIndex(dAttr);
      g.setDrawRange(0, sec.dirIdxTails[d]);
      g.boundingBox = sec.worldBox.clone();
      g.boundingSphere = sphere.clone();
      if (useInt16Pos) {
        // Transform Int16 quarter-block bounds into local space for consistency
        g.boundingBox.min.set(0, sec.worldBox.min.y * 4, 0);
        g.boundingBox.max.set(CH * (1 << SECTOR_SHIFT) * 4, sec.worldBox.max.y * 4, CH * (1 << SECTOR_SHIFT) * 4);
      }

      const dm = new THREE.Mesh(g, tMat);
      dm.frustumCulled = false; // Handled hierarchically at sector + directional bucket level
      dm.receiveShadow = false;
      dm.castShadow = false;
      dm.layers.enable(SHADOW_LAYER);
      if (useInt16Pos) {
        dm.position.set(sec.originX, 0, sec.originZ);
        dm.scale.set(0.25, 0.25, 0.25);
      }
      dm.matrixAutoUpdate = false;
      dm.matrixWorldAutoUpdate = false;
      dm.updateMatrix();
      dm.updateMatrixWorld(true);
      dm.userData.isSector = true;
      dm.userData.dirBucket = d;
      if (sec.renderOrderBucket !== -9999) dm.renderOrder = sec.renderOrderBucket;
      sec.dirMeshes[d] = dm;
      sectorHost.add(dm);
      if (!firstMesh || d === 2) firstMesh = dm;
    }
    sec.terrainMesh = firstMesh;
    sec.arenaBuilt = true;

    if (sec.outBuilt) {
      const og = new THREE.BufferGeometry();
      og.setAttribute('position', sec.outPosAttr);
      og.setAttribute('aSkyLight', sec.outSkyAttr);
      og.setIndex(sec.outIdxAttr);
      og.setDrawRange(0, sec.outIdxTail);
      og.boundingSphere = sphere.clone();
      const oMesh = new THREE.Mesh(og, resolveOutlineMaterial(useEZ));
      oMesh.frustumCulled = false;
      oMesh.renderOrder = 3;
      oMesh.layers.set(1);
      oMesh.matrixAutoUpdate = false;
      oMesh.matrixWorldAutoUpdate = false;
      oMesh.updateMatrix();
      oMesh.updateMatrixWorld(true);
      oMesh.userData.isSectorOutline = true;
      sec.outlineMesh = oMesh;
      sectorHost.add(oMesh);
    }

    applySectorMeshVisibility(sec);
    sec.version++;
    stats.rebuilds++;
  }

  function addChunk(id, meshOrData) {
    const c = normalizeChunkBuffers(meshOrData);
    if (!c || !Number.isFinite(c.cx) || !Number.isFinite(c.cz)) return;
    c._source = meshOrData;
    const sx = c.cx >> SECTOR_SHIFT;
    const sz = c.cz >> SECTOR_SHIFT;
    const sec = getOrCreateSector(sx, sz);
    sec.chunks.set(id, c);
    sec.pendingRemove.delete(id);
    sec.pendingAdd.set(id, c);
    markDirty(sec);
    version++;
  }

  function removeChunk(id, meshOrData) {
    const c = meshOrData ? normalizeChunkBuffers(meshOrData) : null;
    if (!c) return;
    const sk = sectorKey(c.cx >> SECTOR_SHIFT, c.cz >> SECTOR_SHIFT);
    const sec = sectors.get(sk);
    if (!sec) return;
    if (sec.chunks.has(id)) {
      const existing = sec.chunks.get(id);
      if (existing && existing._source && meshOrData && existing._source !== meshOrData) {
        return;
      }
      sec.chunks.delete(id);
      sec.pendingAdd.delete(id);
      if (sec.chunks.size === 0) {
        disposeArenaMeshes(sec);
        dirtySectors.delete(sk);
        sectors.delete(sk);
        sectorListDirty = true;
        stats.sectorCount = sectors.size;
        stats.dirtyCount = dirtySectors.size;
      } else {
        sec.pendingRemove.add(id);
        markDirty(sec);
      }
      version++;
    }
  }

  function markAllDirty() {
    for (const sec of sectors.values()) {
      sec.fullRebuildNeeded = true;
      markDirty(sec);
    }
  }

  function markOutlineRangeDirty(pcx, pcz, prevPCX, prevPCZ, maxDist) {
    const r = Math.max(0, Math.round(maxDist));
    if (r <= 0) return;
    const rSq = r * r;
    const size = 1 << SECTOR_SHIFT;
    const hasPrev = Number.isFinite(prevPCX) && Number.isFinite(prevPCZ);
    const list = getSectorList();
    for (let i = 0; i < list.length; i++) {
      const sec = list[i];
      if (!hasPrev) { sec.fullRebuildNeeded = true; markDirty(sec); continue; }
      const cMinX = sec.sx * size;
      const cMaxX = cMinX + size - 1;
      const cMinZ = sec.sz * size;
      const cMaxZ = cMinZ + size - 1;
      const ncx = pcx < cMinX ? cMinX : pcx > cMaxX ? cMaxX : pcx;
      const ncz = pcz < cMinZ ? cMinZ : pcz > cMaxZ ? cMaxZ : pcz;
      const minNewSq = (ncx - pcx) * (ncx - pcx) + (ncz - pcz) * (ncz - pcz);
      const fcx = Math.abs(cMaxX - pcx) > Math.abs(cMinX - pcx) ? cMaxX : cMinX;
      const fcz = Math.abs(cMaxZ - pcz) > Math.abs(cMinZ - pcz) ? cMaxZ : cMinZ;
      const maxNewSq = (fcx - pcx) * (fcx - pcx) + (fcz - pcz) * (fcz - pcz);
      const opcx = prevPCX < cMinX ? cMinX : prevPCX > cMaxX ? cMaxX : prevPCX;
      const opcz = prevPCZ < cMinZ ? cMinZ : prevPCZ > cMaxZ ? cMaxZ : prevPCZ;
      const minOldSq = (opcx - prevPCX) * (opcx - prevPCX) + (opcz - prevPCZ) * (opcz - prevPCZ);
      const ofcx = Math.abs(cMaxX - prevPCX) > Math.abs(cMinX - prevPCX) ? cMaxX : cMinX;
      const ofcz = Math.abs(cMaxZ - prevPCZ) > Math.abs(cMinZ - prevPCZ) ? cMaxZ : cMinZ;
      const maxOldSq = (ofcx - prevPCX) * (ofcx - prevPCX) + (ofcz - prevPCZ) * (ofcz - prevPCZ);
      const allInOld = maxOldSq <= rSq;
      const allInNew = maxNewSq <= rSq;
      const allOutOld = minOldSq > rSq;
      const allOutNew = minNewSq > rSq;
      if ((allInOld && allInNew) || (allOutOld && allOutNew)) continue;
      sec.fullRebuildNeeded = true;
      markDirty(sec);
    }
  }

  const dirtyBatchList = [];

  function flush(maxSectors = 24, maxMs = 0, centerX = NaN, centerZ = NaN, forceFlush = false) {
    if (!dirtySectors.size) return 0;
    flushTick++;
    const t0 = performance.now();
    const hasCenter = Number.isFinite(centerX) && Number.isFinite(centerZ);
    const immediateRadiusSq = (CH * 7) * (CH * 7);

    dirtyBatchList.length = 0;
    for (const sk of dirtySectors) {
      const sec = sectors.get(sk);
      if (!sec) {
        dirtySectors.delete(sk);
        continue;
      }
      if (hasCenter) {
        const dx = sec.midX - centerX;
        const dz = sec.midZ - centerZ;
        sec._flushDistSq = dx * dx + dz * dz;
      } else {
        sec._flushDistSq = 0;
      }
      dirtyBatchList.push(sec);
    }

    if (dirtyBatchList.length > 1) {
      dirtyBatchList.sort(compareDirtySectors);
    }

    let count = 0;
    for (let i = 0; i < dirtyBatchList.length; i++) {
      const sec = dirtyBatchList[i];
      if (!forceFlush && hasCenter && sec.arenaBuilt && sec.chunks.size > 0 && sec.chunks.size < FULL_SECTOR_CHUNKS && !sec.hasEdits) {
        const age = flushTick - (sec.dirtyTick || 0);
        if (sec._flushDistSq > immediateRadiusSq && age < 2) {
          stats.coalescedSkips++;
          continue;
        }
      }
      dirtySectors.delete(sec.key);
      if (!tryPatchSectorArena(sec)) {
        rebuildSector(sec);
      }
      count++;
      if (count >= maxSectors) break;
      if (maxMs > 0 && performance.now() - t0 >= maxMs) break;
    }
    dirtyBatchList.length = 0;
    stats.dirtyCount = dirtySectors.size;
    stats.lastRebuildMs = performance.now() - t0;
    if (count > 0) version++;
    return count;
  }

  function refreshAllMaterials() {
    for (const sec of sectors.values()) {
      const useEZ = earlyZMode && !sec.hasEdits;
      const targetT = resolveTerrainMaterial(useEZ);
      for (let d = 0; d < DIR_COUNT; d++) {
        const dm = sec.dirMeshes[d];
        if (dm && dm.material !== targetT) dm.material = targetT;
      }
      if (sec.outlineMesh) {
        const targetO = resolveOutlineMaterial(useEZ);
        if (sec.outlineMesh.material !== targetO) sec.outlineMesh.material = targetO;
      }
    }
  }

  function setEarlyZMode(enabled) {
    const next = Boolean(enabled);
    if (next === earlyZMode) return;
    earlyZMode = next;
    stats.earlyZActive = next;
    refreshAllMaterials();
  }

  function setEnhancedShaders(enabled) {
    const next = Boolean(enabled);
    if (next === enhancedShadersMode) return;
    enhancedShadersMode = next;
    refreshAllMaterials();
  }

  function setMaterials({ cutout, earlyZ, cutoutStd, earlyZStd, outline, outlineEarlyZ }) {
    let changed = false;
    if (cutout && cutout !== activeTerrainMat) { activeTerrainMat = cutout; changed = true; }
    if (earlyZ && earlyZ !== activeTerrainMatEarlyZ) { activeTerrainMatEarlyZ = earlyZ; changed = true; }
    if (cutoutStd && cutoutStd !== activeTerrainMatStd) { activeTerrainMatStd = cutoutStd; changed = true; }
    if (earlyZStd && earlyZStd !== activeTerrainMatStdEarlyZ) { activeTerrainMatStdEarlyZ = earlyZStd; changed = true; }
    if (outline && outline !== activeOutlineMat) { activeOutlineMat = outline; changed = true; }
    if (outlineEarlyZ && outlineEarlyZ !== activeOutlineMatEarlyZ) { activeOutlineMatEarlyZ = outlineEarlyZ; changed = true; }
    if (changed) refreshAllMaterials();
  }

  /**
   * Computes exact 6-direction normal bucket visibility mask for a sector relative to the camera.
   * Mathematically airtight for FrontSide terrain: skips entire sides before the vertex shader runs.
   */
  function updateSectorDirMask(sec, camX, camY, camZ, allowCull) {
    if (!allowCull) {
      sec.dirVisMask = 63;
      return;
    }
    const wb = sec.worldBox;
    let mask = 0;
    let culled = 0;
    if (sec.dirActiveCounts[0] > 0) { if (camX > wb.min.x - 0.01) mask |= 1; else culled++; }
    if (sec.dirActiveCounts[1] > 0) { if (camX < wb.max.x + 0.01) mask |= 2; else culled++; }
    if (sec.dirActiveCounts[2] > 0) { if (camY > wb.min.y - 0.01) mask |= 4; else culled++; }
    if (sec.dirActiveCounts[3] > 0) { if (camY < wb.max.y + 0.01) mask |= 8; else culled++; }
    if (sec.dirActiveCounts[4] > 0) { if (camZ > wb.min.z - 0.01) mask |= 16; else culled++; }
    if (sec.dirActiveCounts[5] > 0) { if (camZ < wb.max.z + 0.01) mask |= 32; else culled++; }
    sec.dirVisMask = mask;
    stats.dirCulledBuckets += culled;
  }

  function updateSectorRenderOrders(playerX, playerZ) {
    const list = getSectorList();
    const invStep = 1 / (CH * 2);
    for (let i = 0; i < list.length; i++) {
      const sec = list[i];
      if (!sec.arenaBuilt) continue;
      const dx = sec.midX - playerX;
      const dz = sec.midZ - playerZ;
      const bucket = Math.floor(Math.sqrt(dx * dx + dz * dz) * invStep);
      const nextOrder = -200 + (bucket > 199 ? 199 : bucket);
      if (sec.renderOrderBucket === nextOrder) continue;
      sec.renderOrderBucket = nextOrder;
      for (let d = 0; d < DIR_COUNT; d++) {
        const dm = sec.dirMeshes[d];
        if (dm) dm.renderOrder = nextOrder;
      }
    }
  }

  function getSectorList() {
    if (sectorListDirty) {
      sectorList.length = 0;
      for (const sec of sectors.values()) sectorList.push(sec);
      sectorListDirty = false;
    }
    return sectorList;
  }

  function clear() {
    for (const sec of sectors.values()) disposeArenaMeshes(sec);
    sectors.clear();
    dirtySectors.clear();
    sectorList.length = 0;
    sectorListDirty = true;
    stats.sectorCount = 0;
    stats.dirtyCount = 0;
    version++;
  }

  return {
    addChunk,
    removeChunk,
    markAllDirty,
    markOutlineRangeDirty,
    flush,
    setEarlyZMode,
    setEnhancedShaders,
    setMaterials,
    applySectorMeshVisibility,
    updateSectorDirMask,
    updateSectorRenderOrders,
    getSectorList,
    getVersion: () => version,
    stats,
    clear
  };
}
