import test from 'node:test';
import assert from 'node:assert/strict';
import { createHorizonOcclusionCuller } from './occlusion-culler.js';

test('Mining slice culling hides distant sectors outside cave cylinder without touching inner sector', () => {
  const culler = createHorizonOcclusionCuller({ binCount: 128 });
  const items = [
    {
      id: 'inner', distSq: 100, minX: -16, minY: 50, minZ: -16, maxX: 16, maxY: 70, maxZ: 16,
      occluderTopY: 60, isCompleteSolid: true, occluded: false
    },
    {
      id: 'outer', distSq: 90000, minX: 120, minY: 50, minZ: 120, maxX: 184, maxY: 80, maxZ: 184,
      occluderTopY: 62, isCompleteSolid: true, occluded: false
    }
  ];
  const culled = culler.cullVisibleSectors({
    camX: -100, camY: 180, camZ: -100,
    playerX: 0, playerZ: 0,
    fogOn: false, fogLimitSq: 1e9,
    miningActive: true, caveRadius: 20,
    items, count: 2
  });
  assert.equal(culled, 1);
  assert.equal(items[0].occluded, false);
  assert.equal(items[1].occluded, true);
});

test('Horizon culler conservatively occludes lower terrain behind tall closer ridge while preserving taller mountains', () => {
  const culler = createHorizonOcclusionCuller({ binCount: 128 });
  const items = [
    // Near high cliff wall straight east (+X) from eye-level camera (camY=70)
    {
      id: 'near-ridge', distSq: 64 * 64,
      minX: 48, minY: 0, minZ: -32, maxX: 112, maxY: 120, maxZ: 32,
      occluderTopY: 110, isCompleteSolid: true, occluded: false
    },
    // Low valley directly behind near-ridge -> strictly below shadow slope -> culled!
    {
      id: 'hidden-valley', distSq: 256 * 256,
      minX: 240, minY: 0, minZ: -16, maxX: 272, maxY: 65, maxZ: 16,
      occluderTopY: 60, isCompleteSolid: true, occluded: false
    },
    // Tall peak sticking high above horizon behind near-ridge -> MUST remain visible!
    {
      id: 'tall-peak', distSq: 256 * 256,
      minX: 240, minY: 0, minZ: -16, maxX: 272, maxY: 220, maxZ: 16,
      occluderTopY: 190, isCompleteSolid: true, occluded: false
    }
  ];

  const culled = culler.cullVisibleSectors({
    camX: 0, camY: 70, camZ: 0,
    playerX: 0, playerZ: 0,
    fogOn: false, fogLimitSq: 1e9,
    miningActive: false, caveRadius: 20,
    items, count: 3
  });

  assert.equal(culled, 1);
  assert.equal(items.find(x => x.id === 'near-ridge')?.occluded, false);
  assert.equal(items.find(x => x.id === 'hidden-valley')?.occluded, true);
  assert.equal(items.find(x => x.id === 'tall-peak')?.occluded, false);
});

test('Downward isometric camera never falsely occludes adjacent or overlapping-distance sectors', () => {
  const culler = createHorizonOcclusionCuller({ binCount: 128 });
  const items = [
    {
      id: 'sec-0-0',
      distSq: (32 - 135) ** 2 + (60 - 205) ** 2 + (32 - 145) ** 2,
      minX: 0, minY: 56, minZ: 0, maxX: 64, maxY: 66, maxZ: 64,
      occluderTopY: 58, isCompleteSolid: true, occluded: false
    },
    {
      id: 'sec-neg1-0',
      distSq: (-32 - 135) ** 2 + (60 - 205) ** 2 + (32 - 145) ** 2,
      minX: -64, minY: 56, minZ: 0, maxX: 0, maxY: 66, maxZ: 64,
      occluderTopY: 58, isCompleteSolid: true, occluded: false
    },
    {
      id: 'sec-0-neg1',
      distSq: (32 - 135) ** 2 + (60 - 205) ** 2 + (-32 - 145) ** 2,
      minX: 0, minY: 56, minZ: -64, maxX: 64, maxY: 66, maxZ: 0,
      occluderTopY: 58, isCompleteSolid: true, occluded: false
    }
  ];

  const culled = culler.cullVisibleSectors({
    camX: 135, camY: 205, camZ: 145,
    playerX: 5, playerZ: 9,
    fogOn: false, fogLimitSq: 1e9,
    miningActive: false, caveRadius: 20,
    items, count: 3
  });

  assert.equal(culled, 0);
  assert.equal(items.every(x => x.occluded === false), true);
});

test('Per-chunk 16x16 ridge blockers inside mixed sector occlude distant hidden valleys while keeping peaks visible', () => {
  const culler = createHorizonOcclusionCuller({ binCount: 256 });
  const items = [
    {
      id: 'mixed-sector',
      distSq: 64 * 64,
      minX: 48, minY: 0, minZ: -32, maxX: 112, maxY: 120, maxZ: 32,
      occluderTopY: NaN,
      isCompleteSolid: false,
      chunkOccluders: [
        { minX: 48, minZ: -16, maxX: 64, maxZ: 16, topY: 112 }
      ],
      occluded: false
    },
    {
      id: 'valley-behind-chunk',
      distSq: 260 * 260,
      minX: 240, minY: 0, minZ: -8, maxX: 272, maxY: 64, maxZ: 8,
      occluderTopY: 60, isCompleteSolid: true, occluded: false
    },
    {
      id: 'peak-behind-chunk',
      distSq: 260 * 260,
      minX: 240, minY: 0, minZ: -8, maxX: 272, maxY: 220, maxZ: 8,
      occluderTopY: 180, isCompleteSolid: true, occluded: false
    }
  ];

  const culled = culler.cullVisibleSectors({
    camX: 0, camY: 70, camZ: 0,
    playerX: 0, playerZ: 0,
    fogOn: false, fogLimitSq: 1e9,
    miningActive: false, caveRadius: 20,
    items, count: 3
  });

  assert.equal(culled, 1);
  assert.equal(items.find(x => x.id === 'mixed-sector')?.occluded, false);
  assert.equal(items.find(x => x.id === 'valley-behind-chunk')?.occluded, true);
  assert.equal(items.find(x => x.id === 'peak-behind-chunk')?.occluded, false);
});

test('256-bin culler sorts large sector lists (>24) front-to-back correctly via Shell sort', () => {
  const culler = createHorizonOcclusionCuller({ binCount: 256 });
  const items: any[] = [];
  // Add 30 distant sectors FIRST in unsorted order
  for (let i = 0; i < 30; i++) {
    items.push({
      id: `far-${i}`,
      distSq: (280 + i * 8) ** 2,
      minX: 280 + i * 8, minY: 0, minZ: -12, maxX: 296 + i * 8, maxY: 64, maxZ: 12,
      occluderTopY: 60, isCompleteSolid: true, occluded: false
    });
  }
  // Insert tall near blocker at the very end to verify sorting moves it to the front
  items.push({
    id: 'near-wall',
    distSq: 60 * 60,
    minX: 48, minY: 0, minZ: -32, maxX: 96, maxY: 130, maxZ: 32,
    occluderTopY: 120, isCompleteSolid: true, occluded: false
  });

  const culled = culler.cullVisibleSectors({
    camX: 0, camY: 70, camZ: 0,
    playerX: 0, playerZ: 0,
    fogOn: false, fogLimitSq: 1e9,
    miningActive: false, caveRadius: 20,
    items, count: items.length
  });

  assert.equal(items[0].id, 'near-wall');
  assert.equal(items[0].occluded, false);
  assert.equal(culled, 30);
});
