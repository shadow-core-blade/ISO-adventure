import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WATER_MAX_LEVEL,
  createWaterSim,
  getWaterSurfaceHeight,
  buildWaterGeometryData,
  computeWaterSubmersion,
  stepWaterBuoyancyAndDrag,
} from './water.js';

function createFlatWorld(groundY = 0) {
  const solids = new Set<string>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  return {
    setSolid(x: number, y: number, z: number) {
      solids.add(key(x, y, z));
    },
    removeSolid(x: number, y: number, z: number) {
      solids.delete(key(x, y, z));
    },
    isSolid(x: number, y: number, z: number) {
      if (y <= groundY) return true;
      return solids.has(key(x, y, z));
    },
  };
}

test('source spreads horizontally up to 7 blocks on flat ground and stops', () => {
  const world = createFlatWorld(0);
  const sim = createWaterSim({ isSolid: world.isSolid });

  assert.equal(sim.placeSource(0, 1, 0), true);
  sim.settle(20);

  assert.deepEqual(sim.get(0, 1, 0), { level: 0, falling: false });
  for (let d = 1; d <= WATER_MAX_LEVEL; d++) {
    const cell = sim.get(d, 1, 0);
    assert.ok(cell, `Expected water at distance ${d}`);
    assert.equal(cell.level, d);
    assert.equal(cell.falling, false);
  }
  assert.equal(sim.get(WATER_MAX_LEVEL + 1, 1, 0), null);
});

test('solid walls block water flow', () => {
  const world = createFlatWorld(0);
  world.setSolid(2, 1, 0);
  world.setSolid(2, 1, 1);
  world.setSolid(2, 1, -1);
  const sim = createWaterSim({ isSolid: world.isSolid });

  sim.placeSource(0, 1, 0);
  sim.settle(20);

  assert.equal(sim.get(1, 1, 0)?.level, 1);
  assert.equal(sim.get(2, 1, 0), null);
});

test('falling water drops straight down and spreads horizontally on the floor below', () => {
  const solids = new Set<string>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  // Platform at y=5 under (0,5,0) only? No, open shaft below (0,5,0) down to solid floor at y=0
  const isSolid = (x: number, y: number, z: number) => y <= 0 || solids.has(key(x, y, z));
  const sim = createWaterSim({ isSolid });

  sim.placeSource(0, 4, 0);
  sim.settle(30);

  // Mid-air falling cells stay falling and do NOT spread horizontally
  assert.deepEqual(sim.get(0, 3, 0), { level: 0, falling: true });
  assert.equal(sim.get(1, 3, 0), null);

  // Bottom falling cell touches solid floor y=0 and spreads horizontally at level 1
  assert.deepEqual(sim.get(0, 1, 0), { level: 0, falling: true });
  assert.deepEqual(sim.get(1, 1, 0), { level: 1, falling: false });
  assert.deepEqual(sim.get(-1, 1, 0), { level: 1, falling: false });
});

test('shortest-path slope search prefers flowing toward a nearby drop-off', () => {
  const holes = new Set<string>(['2,0,0']);
  const isSolid = (x: number, y: number, z: number) => {
    if (y <= -5) return true;
    if (y === 0) return !holes.has(`${x},${y},${z}`);
    return y < 0;
  };
  const sim = createWaterSim({ isSolid });

  sim.placeSource(0, 1, 0);
  sim.settle(25);

  // Flows straight toward the hole at x=2, and does NOT spread sideways along -X, +Z, -Z
  assert.equal(sim.get(1, 1, 0)?.level, 1);
  assert.equal(sim.get(2, 1, 0)?.level, 2);
  assert.equal(sim.get(2, 0, 0)?.falling, true);
  assert.equal(sim.get(-1, 1, 0), null);
  assert.equal(sim.get(0, 1, 1), null);
  assert.equal(sim.get(0, 1, -1), null);
});

test('infinite water source forms between two adjacent sources on solid ground', () => {
  const world = createFlatWorld(0);
  const sim = createWaterSim({ isSolid: world.isSolid });

  sim.placeSource(0, 1, 0);
  sim.placeSource(2, 1, 0);
  sim.settle(10);

  const mid = sim.get(1, 1, 0);
  assert.ok(mid);
  assert.equal(mid.level, 0);
  assert.equal(mid.falling, false);
});

test('infinite water source does NOT form over open air', () => {
  const isSolid = (_x: number, y: number, _z: number) => y <= -10;
  const sim = createWaterSim({ isSolid });

  sim.placeSource(0, 1, 0);
  sim.placeSource(2, 1, 0);
  sim.settle(10);

  assert.equal(sim.get(1, 1, 0), null);
});

test('removing a source drains downstream flowing water completely', () => {
  const world = createFlatWorld(0);
  const sim = createWaterSim({ isSolid: world.isSolid });

  sim.placeSource(0, 1, 0);
  sim.settle(20);
  assert.equal(sim.get(4, 1, 0)?.level, 4);

  assert.equal(sim.removeWater(0, 1, 0), true);
  sim.settle(40);

  assert.equal(sim.getStats().total, 0);
});

test('surface height, flow vector, and translucent geometry data behave cleanly', () => {
  assert.ok(getWaterSurfaceHeight(0, false, false) > getWaterSurfaceHeight(3, false, false));
  assert.ok(getWaterSurfaceHeight(3, false, false) > getWaterSurfaceHeight(7, false, false));
  assert.equal(getWaterSurfaceHeight(5, true, false), 1.0);
  assert.equal(getWaterSurfaceHeight(5, false, true), 1.0);

  const world = createFlatWorld(0);
  const sim = createWaterSim({ isSolid: world.isSolid });
  sim.placeSource(0, 1, 0);
  sim.settle(15);

  const flow = sim.computeFlowVector(2, 1, 0);
  assert.ok(flow.x > 0.9, `Expected positive X flow, got ${flow.x}`);
  assert.ok(Math.abs(flow.z) < 0.05);

  const geo = buildWaterGeometryData(sim.cells, world.isSolid);
  assert.ok(geo.vertexCount > 0);
  assert.equal(geo.positions.length, geo.vertexCount * 3);
  assert.equal(geo.normals.length, geo.vertexCount * 3);
  assert.equal(geo.uvs.length, geo.vertexCount * 2);
  assert.equal(geo.flows.length, geo.vertexCount * 2);
  assert.equal(geo.skyLights.length, geo.vertexCount);
  assert.ok(geo.indices.length > 0);
});

test('water washes away washable non-solid blocks like torches', () => {
  const world = createFlatWorld(0);
  const torches = new Set(['1,1,0']);
  const washed: string[] = [];
  const sim = createWaterSim({
    isSolid: world.isSolid,
    isWashable: (x, y, z) => torches.has(`${x},${y},${z}`),
    onWashAway: (x, y, z) => {
      torches.delete(`${x},${y},${z}`);
      washed.push(`${x},${y},${z}`);
    },
  });

  sim.placeSource(0, 1, 0);
  sim.settle(10);

  assert.equal(washed.includes('1,1,0'), true);
  assert.equal(sim.get(1, 1, 0)?.level, 1);
});

test('breaking a block nearby redirects water into the newly dug trench', () => {
  const world = createFlatWorld(0);
  // Start with solid floor at y=0, water placed at (0,1,0)
  const sim = createWaterSim({ isSolid: world.isSolid });
  sim.placeSource(0, 1, 0);
  sim.settle(20);
  assert.equal(sim.get(0, 1, 2)?.level, 2);

  // Now carve a wall with a hole right next to (0,1,0) at (1,0,0) - use custom floor map
  let hasHole = false;
  const sim2 = createWaterSim({
    isSolid: (x, y, z) => {
      if (y <= -5) return true;
      if (y === 0) return !(hasHole && x === 1 && z === 0);
      return y < 0;
    },
  });
  sim2.placeSource(0, 1, 0);
  sim2.settle(20);
  assert.equal(sim2.get(-1, 1, 0)?.level, 1);

  hasHole = true;
  sim2.notifyBlockChange(1, 0, 0);
  sim2.settle(20);
  assert.equal(sim2.get(1, 0, 0)?.falling, true);
  assert.equal(sim2.get(-1, 1, 0), null);
});

test('continuous submersion fraction scales accurately from dry to full immersion', () => {
  const world = createFlatWorld(0);
  const sim = createWaterSim({ isSolid: world.isSolid });
  sim.placeSource(0, 1, 0);
  sim.placeSource(0, 2, 0);

  const dry = computeWaterSubmersion(4.0, 1.8, 0, 0, sim.get);
  assert.equal(dry.submersion, 0);

  const ankle = computeWaterSubmersion(2.65, 1.8, 0, 0, sim.get);
  assert.ok(ankle.submersion > 0 && ankle.submersion < 0.25, `Expected ankle submersion, got ${ankle.submersion}`);

  const deep = computeWaterSubmersion(1.0, 1.8, 0, 0, sim.get);
  assert.ok(deep.submersion > 0.95, `Expected full submersion, got ${deep.submersion}`);
});

test('buoyancy floats fully submerged bodies upward, slows high-speed dives, and waterfall pulls downward', () => {
  // Deeply submerged neutral body rises gently from Archimedes buoyancy
  const floatUp = stepWaterBuoyancyAndDrag({
    vx: 0, vy: 0, vz: 0,
    desiredVx: 0, desiredVz: 0,
    flowX: 0, flowZ: 0, flowMag: 0,
    submersion: 1.0, inFalling: false,
    jumpDown: false, diveDown: false, headSubmerged: true, movingHorizontally: false,
    dt: 0.05,
  });
  assert.ok(floatUp.vy > 0, `Expected upward buoyancy lift when fully submerged, got ${floatUp.vy}`);

  // High-speed plunge into water experiences strong splash/drag damping
  const plunge = stepWaterBuoyancyAndDrag({
    vx: 0, vy: -14, vz: 0,
    desiredVx: 0, desiredVz: 0,
    flowX: 0, flowZ: 0, flowMag: 0,
    submersion: 0.9, inFalling: false,
    jumpDown: false, diveDown: false, headSubmerged: false, movingHorizontally: false,
    dt: 0.05,
  });
  assert.ok(plunge.vy > -6, `Expected strong entry drag damping from -14, got ${plunge.vy}`);

  // Waterfall column exerts stronger downward pull than calm pool
  const calm = stepWaterBuoyancyAndDrag({
    vx: 0, vy: 0, vz: 0,
    desiredVx: 0, desiredVz: 0,
    flowX: 0, flowZ: 0, flowMag: 0,
    submersion: 0.5, inFalling: false,
    jumpDown: false, diveDown: false, headSubmerged: false, movingHorizontally: false,
    dt: 0.05,
  });
  const fall = stepWaterBuoyancyAndDrag({
    vx: 0, vy: 0, vz: 0,
    desiredVx: 0, desiredVz: 0,
    flowX: 0, flowZ: 0, flowMag: 0,
    submersion: 0.5, inFalling: true,
    jumpDown: false, diveDown: false, headSubmerged: false, movingHorizontally: false,
    dt: 0.05,
  });
  assert.ok(fall.vy < calm.vy, `Expected waterfall (${fall.vy}) to pull downward harder than calm water (${calm.vy})`);

  // Current pushes horizontally with smooth inertia
  const drift = stepWaterBuoyancyAndDrag({
    vx: 0, vy: 0, vz: 0,
    desiredVx: 0, desiredVz: 0,
    flowX: 1, flowZ: 0, flowMag: 1.0,
    submersion: 0.8, inFalling: false,
    jumpDown: false, diveDown: false, headSubmerged: false, movingHorizontally: false,
    dt: 0.05,
  });
  assert.ok(drift.vx > 0.25, `Expected positive X current drift, got ${drift.vx}`);
});

