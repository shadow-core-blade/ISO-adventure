import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegionBatcher } from './region-batcher.js';

function makeMockTHREE() {
  class Vector3 {
    x = 0; y = 0; z = 0;
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v: Vector3) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  }
  class Box3 {
    min = new Vector3(Infinity, Infinity, Infinity);
    max = new Vector3(-Infinity, -Infinity, -Infinity);
    clone() {
      const b = new Box3();
      b.min.copy(this.min);
      b.max.copy(this.max);
      return b;
    }
    getBoundingSphere(s: Sphere) {
      s.center.set(
        (this.min.x + this.max.x) * 0.5,
        (this.min.y + this.max.y) * 0.5,
        (this.min.z + this.max.z) * 0.5
      );
      return s;
    }
  }
  class Sphere {
    center = new Vector3();
    radius = 0;
    clone() {
      const s = new Sphere();
      s.center.copy(this.center);
      s.radius = this.radius;
      return s;
    }
  }
  class BufferAttribute {
    array: any;
    itemSize: number;
    normalized: boolean;
    needsUpdate = false;
    updateRanges: Array<{ start: number; count: number }> = [];
    constructor(array: any, itemSize: number, normalized = false) {
      this.array = array;
      this.itemSize = itemSize;
      this.normalized = normalized;
    }
    addUpdateRange(start: number, count: number) {
      this.updateRanges.push({ start, count });
    }
  }
  class BufferGeometry {
    attributes: Record<string, BufferAttribute> = {};
    index: BufferAttribute | null = null;
    drawRange = { start: 0, count: Infinity };
    boundingBox: Box3 | null = null;
    boundingSphere: Sphere | null = null;
    setAttribute(name: string, attr: BufferAttribute) { this.attributes[name] = attr; }
    deleteAttribute(name: string) { delete this.attributes[name]; }
    setIndex(attr: BufferAttribute | null) { this.index = attr; }
    setDrawRange(start: number, count: number) { this.drawRange = { start, count }; }
    dispose() {}
  }
  class Mesh {
    geometry: BufferGeometry;
    material: any;
    position = new Vector3();
    scale = new Vector3(1, 1, 1);
    frustumCulled = true;
    receiveShadow = false;
    castShadow = false;
    matrixAutoUpdate = true;
    matrixWorldAutoUpdate = true;
    visible = true;
    renderOrder = 0;
    userData: Record<string, any> = {};
    layers = {
      mask: 1,
      set(l: number) { this.mask = 1 << l; },
      enable(l: number) { this.mask |= (1 << l); }
    };
    constructor(geometry: BufferGeometry, material: any) {
      this.geometry = geometry;
      this.material = material;
    }
    updateMatrix() {}
    updateMatrixWorld() {}
  }
  return { Vector3, Box3, Sphere, BufferAttribute, BufferGeometry, Mesh };
}

function makeChunkData(cx: number, cz: number, isEdited = false, yOffset = 64) {
  const x0 = cx * 16, z0 = cz * 16;
  // Two quads: one +Y top quad (dir 2) and one +X cliff quad with 0.75 band (dir 0)
  const positions = new Float32Array([
    x0, yOffset + 1, z0 + 1, x0 + 1, yOffset + 1, z0 + 1, x0 + 1, yOffset + 1, z0, x0, yOffset + 1, z0,
    x0 + 1, yOffset + 0.75, z0, x0 + 1, yOffset + 1, z0, x0 + 1, yOffset + 1, z0 + 1, x0 + 1, yOffset + 0.75, z0 + 1
  ]);
  const normals = new Int8Array([
    0, 127, 0, 0, 127, 0, 0, 127, 0, 0, 127, 0,
    127, 0, 0, 127, 0, 0, 127, 0, 0, 127, 0, 0
  ]);
  const colors = new Uint8Array(8 * 3).fill(180);
  const aoLights = new Uint8Array(8).fill(255);
  const skyLights = new Uint8Array(8).fill(255);
  // Pre-sorted 6-direction buckets: 0:+X (6), 1:-X (0), 2:+Y (6), 3:-Y (0), 4:+Z (0), 5:-Z (0)
  const indices = new Uint16Array([
    4, 5, 6, 4, 6, 7,
    0, 1, 2, 0, 2, 3
  ]);
  const dirCounts = new Uint32Array([6, 0, 6, 0, 0, 0]);
  return {
    cx, cz, isEdited,
    minSurfaceH: yOffset,
    minY: yOffset + 0.75,
    maxY: yOffset + 1,
    positions, normals, colors, aoLights, skyLights, indices, dirCounts,
    edgePositions: new Float32Array(0),
    edgeSkyLights: new Uint8Array(0)
  };
}

test('Sector arena packs exact Int16 quarter-block coordinates, patches incrementally without full rebuild, and promotes to Float32 on edit', () => {
  const THREE = makeMockTHREE();
  const host = { children: [] as any[], add(o: any) { this.children.push(o); }, remove(o: any) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); } };
  const matCut = { id: 'cut' }, matEZ = { id: 'ez' }, outCut = { id: 'ocut' }, outEZ = { id: 'oez' };
  const batcher = createRegionBatcher({
    THREE,
    worldRoot: host,
    CH: 16,
    terrainMat: matCut,
    terrainMatEarlyZ: matEZ,
    outlineMat: outCut,
    outlineMatEarlyZ: outEZ,
    getSharedQuadIndexAttr: () => new THREE.BufferAttribute(new Uint16Array(6), 1),
    isOutlineChunkVisible: () => true
  });

  // 1. Add first procedural chunk -> builds arena with Int16Array quarter-block positions and growth headroom
  batcher.addChunk(1, makeChunkData(0, 0, false, 64));
  batcher.flush(16, 0, 0, 0, true);
  assert.equal(batcher.stats.rebuilds, 1);
  assert.equal(batcher.stats.arenaPatches, 0);

  const sec = batcher.getSectorList()[0];
  assert.equal(sec.useInt16Pos, true);
  assert.equal(sec.posAttr.array instanceof Int16Array, true);
  assert.equal(sec.dirMeshes[0].scale.x, 0.25);
  // Check exact quarter-block encoding of 64.75 -> 259
  assert.equal(sec.posAttr.array[4 * 3 + 1], 64.75 * 4);
  // Shadow layer (bit 2 -> 4) enabled on all active directional meshes
  assert.equal((sec.dirMeshes[0].layers.mask & 4) !== 0, true);
  assert.equal((sec.dirMeshes[2].layers.mask & 4) !== 0, true);

  // 2. Add second procedural chunk into same sector -> MUST patch in-place via addUpdateRange (ZERO rebuild!)
  batcher.addChunk(2, makeChunkData(1, 0, false, 65));
  batcher.flush(16, 0, 0, 0, true);
  assert.equal(batcher.stats.rebuilds, 1);
  assert.equal(batcher.stats.arenaPatches, 1);
  assert.ok(sec.posAttr.updateRanges.length > 0);
  assert.equal(sec.chunkOccluders.length, 2);

  // 3. Directional back-face bucket culling: camera west of sector hides +X bucket (dir 0) while keeping +Y (dir 2)
  batcher.updateSectorDirMask(sec, -100, 120, 8, true);
  batcher.applySectorMeshVisibility(sec);
  assert.equal(sec.dirMeshes[0].visible, false);
  assert.equal(sec.dirMeshes[2].visible, true);

  // Camera east of sector reveals +X bucket (dir 0)
  batcher.updateSectorDirMask(sec, 100, 120, 8, true);
  batcher.applySectorMeshVisibility(sec);
  assert.equal(sec.dirMeshes[0].visible, true);
  assert.equal(sec.dirMeshes[2].visible, true);

  // 4. Adding an edited chunk seamlessly promotes sector to Float32Array positions and cutout material
  batcher.addChunk(3, makeChunkData(0, 1, true, 64));
  batcher.flush(16, 0, 0, 0, true);
  assert.equal(batcher.stats.rebuilds, 2);
  assert.equal(sec.useInt16Pos, false);
  assert.equal(sec.posAttr.array instanceof Float32Array, true);
  assert.equal(sec.dirMeshes[0].scale.x, 1);
  assert.equal(sec.dirMeshes[0].material, matCut);
  assert.equal(sec.hasEdits, true);
});

function makeLargeChunkData(cx: number, cz: number, quadCount: number, withOutlines = false) {
  const x0 = cx * 16, z0 = cz * 16;
  const vCount = quadCount * 4;
  const iCount = quadCount * 6;
  const positions = new Float32Array(vCount * 3);
  const normals = new Int8Array(vCount * 3);
  const colors = new Uint8Array(vCount * 3).fill(180);
  const aoLights = new Uint8Array(vCount).fill(255);
  const skyLights = new Uint8Array(vCount).fill(255);
  const indices = new Uint16Array(iCount);
  for (let q = 0; q < quadCount; q++) {
    const vb = q * 4;
    const ox = x0 + (q % 16);
    const oz = z0 + Math.floor(q / 16) % 16;
    const v3 = vb * 3;
    positions[v3] = ox; positions[v3 + 1] = 65; positions[v3 + 2] = oz + 1;
    positions[v3 + 3] = ox + 1; positions[v3 + 4] = 65; positions[v3 + 5] = oz + 1;
    positions[v3 + 6] = ox + 1; positions[v3 + 7] = 65; positions[v3 + 8] = oz;
    positions[v3 + 9] = ox; positions[v3 + 10] = 65; positions[v3 + 11] = oz;
    for (let k = 0; k < 4; k++) normals[(vb + k) * 3 + 1] = 127;
    const ib = q * 6;
    indices[ib] = vb; indices[ib + 1] = vb + 1; indices[ib + 2] = vb + 2;
    indices[ib + 3] = vb; indices[ib + 4] = vb + 2; indices[ib + 5] = vb + 3;
  }
  const edgePositions = withOutlines
    ? new Float32Array([x0, 65.004, z0, x0, 65.004, z0 + 1, x0 + 0.08, 65.004, z0 + 1, x0 + 0.08, 65.004, z0])
    : new Float32Array(0);
  const edgeSkyLights = withOutlines ? new Uint8Array(4).fill(255) : new Uint8Array(0);
  return {
    cx, cz, isEdited: false,
    minSurfaceH: 64, minY: 64, maxY: 65,
    positions, normals, colors, aoLights, skyLights, indices,
    dirCounts: new Uint32Array([0, 0, iCount, 0, 0, 0]),
    edgePositions, edgeSkyLights
  };
}

test('Multi-chunk pendingAdd never overflows arena buffers and flat sectors render late-arriving outlines', () => {
  const THREE = makeMockTHREE();
  const host = { children: [] as any[], add(o: any) { this.children.push(o); }, remove(o: any) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); } };
  const batcher = createRegionBatcher({
    THREE,
    worldRoot: host,
    CH: 16,
    terrainMat: { id: 'cut' },
    terrainMatEarlyZ: { id: 'ez' },
    outlineMat: { id: 'ocut' },
    outlineMatEarlyZ: { id: 'oez' },
    getSharedQuadIndexAttr: () => new THREE.BufferAttribute(new Uint16Array(6), 1),
    isOutlineChunkVisible: () => true
  });

  // 1. Seed with a flat chunk (160 quads = 640 verts -> vertCap rounds to 1024, leaving only 384 verts free)
  batcher.addChunk(1, makeLargeChunkData(0, 0, 160, false));
  batcher.flush(16, 0, 0, 0, true);
  const sec = batcher.getSectorList()[0];
  assert.equal(sec.vertCap, 1024);
  assert.ok(sec.outlineMesh !== null, 'outlineMesh must exist even when initial chunk is flat');
  assert.equal(sec.outlineMesh.visible, false);

  // 2. Queue TWO chunks in the SAME flush where EACH fits individually (256 <= 384)
  //    but TOGETHER they exceed vertCap (640 + 256 + 256 = 1152 > 1024).
  batcher.addChunk(2, makeLargeChunkData(1, 0, 64, true));
  batcher.addChunk(3, makeLargeChunkData(2, 0, 64, false));
  batcher.flush(16, 0, 0, 0, true);

  assert.equal(batcher.stats.rebuilds, 2, 'must fall back to rebuild instead of overflowing');
  assert.ok(sec.vertTail <= sec.vertCap);
  assert.equal(sec.dirActiveCounts[2], (160 + 64 + 64) * 6);
  assert.equal(sec.dirMeshes[2].geometry.drawRange.count, (160 + 64 + 64) * 6);
  assert.equal(sec.outIdxTail, 6);
  assert.equal(sec.outlineMesh.visible, true);
  assert.equal(sec.outlineMesh.geometry.drawRange.count, 6);
});

test('Chunk edit replacement followed by disposal of previous chunk preserves chunk in sector', () => {
  const THREE = makeMockTHREE();
  const host = { children: [] as any[], add(o: any) { this.children.push(o); }, remove(o: any) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); } };
  const batcher = createRegionBatcher({
    THREE,
    worldRoot: host,
    CH: 16,
    terrainMat: { id: 'cut' },
    terrainMatEarlyZ: { id: 'ez' },
    outlineMat: { id: 'ocut' },
    outlineMatEarlyZ: { id: 'oez' },
    getSharedQuadIndexAttr: () => new THREE.BufferAttribute(new Uint16Array(6), 1),
    isOutlineChunkVisible: () => true
  });

  const oldChunk = makeChunkData(0, 0, false);
  batcher.addChunk(1, oldChunk);
  batcher.flush(16, 0, 0, 0, true);

  const sec = batcher.getSectorList()[0];
  assert.ok(sec, 'sector exists');
  assert.ok(sec.slots.has(1), 'slot 1 exists');
  assert.equal(sec.chunks.has(1), true);

  // User places or breaks a block: new chunk arrives, then old chunk is disposed
  const newChunk = makeChunkData(0, 0, true);
  batcher.addChunk(1, newChunk);
  // Old chunk mesh is disposed, invoking removeChunk with oldChunk reference
  batcher.removeChunk(1, oldChunk);

  assert.equal(sec.chunks.has(1), true, 'chunk must not be deleted from sector chunks');
  assert.equal(sec.pendingRemove.has(1), false, 'chunk must not be queued for removal');

  batcher.flush(16, 0, 0, 0, true);
  assert.ok(batcher.getSectorList()[0], 'sector must still exist after edit flush');
  assert.ok(batcher.getSectorList()[0].slots.has(1), 'chunk 1 slot must remain active');
});


