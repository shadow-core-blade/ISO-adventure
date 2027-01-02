// 10-Stage Procedural Terrain, Biome, 3D Density Field, Hydraulic Erosion & River Network Engine.
// Pure, DOM-free, zero-allocation cached math shared identically by main thread,
// terrain Web Workers, developer map visualizers, and unit tests.
//
// Zero height map — world geometry & biomes are built from:
//   1. FastNoiseLite        6. Multi-Scale Voronoi Regions (300-450 macro, 200-300 sand, 90-200 snow)
//   2. OpenSimplex2 2D/3D   7. Smooth Temperature & Moisture Climate Belts (climate-coherent placement)
//   3. Domain Warping       8. 3D Density Fields (mountain overhangs + underground tunnels & caverns)
//   4. FBM                  9. Hydraulic Erosion (slope incision, alluvial valleys, foothill smoothing)
//   5. Ridged Multifractal 10. River Network Generation (rare meandering rivers with flow vectors)

import {
  FastNoiseLite,
  openSimplex2D,
  openSimplex3D,
  voronoi2D,
  hashFloat01,
  computeAnalyticalErosionDelta,
  clamp01,
  smoothstep,
  lerp,
} from './fastnoise.js';
import { BLOCK_TYPE_CODE } from './items.js';

export const WORLD_SEED = 191943758;
export const SEA_LEVEL = 0;
export const WATER_RARITY = 2.4;

export const BIOME_ID = Object.freeze({
  PLAIN: 0,
  FOREST: 1,
  SAND: 2,
  SNOW: 3,
  MEADOW: 4,
  MOUNTAIN: 5,
  OCEAN: 6,
  ISLAND: 7,
});

export const BIOME_NAME = Object.freeze([
  'plain',
  'forest',
  'sand',
  'snow',
  'meadow',
  'mountain',
  'ocean',
  'island',
]);

export const BIOME_LABEL = Object.freeze({
  plain: 'Plains',
  forest: 'Forest',
  sand: 'Sand',
  snow: 'Snow',
  meadow: 'Meadow',
  mountain: 'Mountain',
  ocean: 'Ocean',
  island: 'Island',
});

export const BIOME_RARITY = Object.freeze({
  plain: 'spawn',
  forest: 'common',
  sand: 'uncommon',
  snow: 'uncommon',
  meadow: 'normal',
  mountain: 'unrare',
  ocean: 'rare',
  island: 'normal',
});

export const BIOME_SCALE_SPEC = Object.freeze({
  macroMin: 300,
  macroMax: 450,
  sandMin: 200,
  sandMax: 300,
  snowMin: 90,
  snowMax: 200,
});

export const BIOME_MAP_COLORS = Object.freeze({
  plain: '#62c84e',
  forest: '#2b7d34',
  sand: '#ebd075',
  snow: '#eaf3fa',
  meadow: '#86da57',
  mountain: '#7d8794',
  ocean: '#1f749c',
  island: '#46bf72',
});

export const WATER_KIND = {
  NONE: 0,
  LAKE: 1,
  OCEAN: 2,
  RIVER: 3,
  WATERFALL: 4,
};

export const MOUNTAIN_KIND = {
  NONE: 0,
  SHARP_PEAK: 1,
  ROUNDED: 2,
  FLAT_TOP: 3,
  JAGGED: 4,
  MASSIVE_RANGE: 5,
};

export const NO_WATER_TOP = -32768;

const CODE_GRASS = BLOCK_TYPE_CODE.grass;
const CODE_DIRT = BLOCK_TYPE_CODE.dirt;
const CODE_STONE = BLOCK_TYPE_CODE.stone;
const CODE_SAND = BLOCK_TYPE_CODE.sand;
const CODE_SNOW = BLOCK_TYPE_CODE.snow;
const CODE_FOREST_GRASS = BLOCK_TYPE_CODE.forest_grass;
const CODE_MEADOW_GRASS = BLOCK_TYPE_CODE.meadow_grass;
const CODE_ISLAND_GRASS = BLOCK_TYPE_CODE.island_grass;
const CODE_ALPINE_STONE = BLOCK_TYPE_CODE.alpine_stone;
const CODE_SANDSTONE = BLOCK_TYPE_CODE.sandstone;
const CODE_GRAVEL = BLOCK_TYPE_CODE.gravel;
const CODE_ICE = BLOCK_TYPE_CODE.ice;

export const DEFAULT_TERRAIN_CONFIG = Object.freeze({
  seed: WORLD_SEED,
  cavesEnabled: true,
  erosionEnabled: true,
  riversEnabled: true,
  octaves: 4,
  frequency: 0.0095,
  lacunarity: 2.05,
  persistence: 0.48,
  amplitude: 1.0,
  scale: 1.0,
  warpStrength: 26,
  minHeight: -48,
  maxHeight: 96,
  seaLevel: 0,
  cliffStyle: 'dirt',
});

// Dedicated FastNoiseLite samplers for each stage of the 10-part pipeline
const fnlWarp = new FastNoiseLite(WORLD_SEED ^ 0x13579bdf);
const fnlContinent = new FastNoiseLite(WORLD_SEED ^ 0x2468ace0);
const fnlDetail = new FastNoiseLite(WORLD_SEED ^ 0x5bd1e995);
const fnlHills = new FastNoiseLite(WORLD_SEED ^ 0x41a7e2c9);
const fnlRidge = new FastNoiseLite(WORLD_SEED ^ 0x9e3779b9);
const fnlTectonic = new FastNoiseLite(WORLD_SEED ^ 0x7f4a7c15);
const fnlTemp = new FastNoiseLite(WORLD_SEED ^ 0x3c6ef372);
const fnlMoisture = new FastNoiseLite(WORLD_SEED ^ 0xa54ff53a);
const fnlIsland = new FastNoiseLite(WORLD_SEED ^ 0x85ebca6b);
const fnlRiverMain = new FastNoiseLite(WORLD_SEED ^ 0xc2b2ae35);
const fnlRiverTrib = new FastNoiseLite(WORLD_SEED ^ 0x27d4eb2f);
const fnlCaveWormA = new FastNoiseLite(WORLD_SEED ^ 0x165667b1);
const fnlCaveWormB = new FastNoiseLite(WORLD_SEED ^ 0xd3a2646c);
const fnlCaveChamber = new FastNoiseLite(WORLD_SEED ^ 0x94d049bb);

// Exact Voronoi cellular frequencies tuned to user's biome block spans:
// - Macro biomes (Forest, Plains, Meadow, Mountain): ~300..450 blocks (avg cell ~375)
// - Sand biome pockets: ~200..300 blocks (avg cell ~250)
// - Snow biome pockets: ~90..200 blocks (avg cell ~145)
// - Island archipelago pockets inside rare oceans: ~135 blocks
const MACRO_VORONOI_FREQ = 1 / 380;
const ISLAND_VORONOI_FREQ = 1 / 135;

function configureNoiseSamplers(seed, cfg) {
  const s = seed | 0;
  fnlWarp
    .setSeed(s ^ 0x13579bdf)
    .setFrequency(0.0036)
    .setFractalOctaves(2)
    .setFractalLacunarity(2.0)
    .setFractalGain(0.5)
    .setDomainWarpAmp(cfg.warpStrength ?? 26);
  fnlContinent
    .setSeed(s ^ 0x2468ace0)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.00145)
    .setFractalOctaves(4)
    .setFractalLacunarity(2.05)
    .setFractalGain(0.48);
  fnlDetail
    .setSeed(s ^ 0x5bd1e995)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(cfg.frequency || 0.0095)
    .setFractalOctaves(Math.max(1, Math.min(6, cfg.octaves || 4)))
    .setFractalLacunarity(cfg.lacunarity || 2.05)
    .setFractalGain(cfg.persistence || 0.48);
  fnlHills
    .setSeed(s ^ 0x41a7e2c9)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.0042)
    .setFractalOctaves(3)
    .setFractalLacunarity(2.0)
    .setFractalGain(0.48);
  fnlRidge
    .setSeed(s ^ 0x9e3779b9)
    .setNoiseType('OpenSimplex2')
    .setFractalType('Ridged')
    .setFrequency(0.0062)
    .setFractalOctaves(4)
    .setFractalLacunarity(2.15)
    .setFractalGain(0.52)
    .setFractalWeightedStrength(0.65);
  fnlTectonic
    .setSeed(s ^ 0x7f4a7c15)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.0019)
    .setFractalOctaves(3)
    .setFractalLacunarity(2.0)
    .setFractalGain(0.5);
  // Smooth continuous planetary climate bands (~1100-1500 block belts) so freezing & hot biomes never collide
  fnlTemp
    .setSeed(s ^ 0x3c6ef372)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.00088)
    .setFractalOctaves(3)
    .setFractalLacunarity(2.0)
    .setFractalGain(0.46);
  fnlMoisture
    .setSeed(s ^ 0xa54ff53a)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.00115)
    .setFractalOctaves(3)
    .setFractalLacunarity(2.0)
    .setFractalGain(0.48);
  fnlIsland
    .setSeed(s ^ 0x85ebca6b)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.011)
    .setFractalOctaves(3)
    .setFractalLacunarity(2.05)
    .setFractalGain(0.5);
  // Sparse winding river network (rare, purposeful waterways draining valleys to sea)
  fnlRiverMain
    .setSeed(s ^ 0xc2b2ae35)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.00115)
    .setFractalOctaves(2)
    .setFractalLacunarity(2.0)
    .setFractalGain(0.38);
  fnlRiverTrib
    .setSeed(s ^ 0x27d4eb2f)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.0024)
    .setFractalOctaves(2)
    .setFractalLacunarity(2.0)
    .setFractalGain(0.42);
  fnlCaveWormA
    .setSeed(s ^ 0x165667b1)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.028)
    .setFractalOctaves(2)
    .setFractalLacunarity(2.0)
    .setFractalGain(0.5);
  fnlCaveWormB
    .setSeed(s ^ 0xd3a2646c)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.028)
    .setFractalOctaves(2)
    .setFractalLacunarity(2.0)
    .setFractalGain(0.5);
  fnlCaveChamber
    .setSeed(s ^ 0x94d049bb)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.021)
    .setFractalOctaves(3)
    .setFractalLacunarity(2.05)
    .setFractalGain(0.5);
}

let activeConfig = { ...DEFAULT_TERRAIN_CONFIG };
let terrainConfigVersion = 1;
configureNoiseSamplers(WORLD_SEED, activeConfig);

export function smooth(t) {
  return t * t * (3 - 2 * t);
}

export function hash(x, z) {
  const n = Math.sin(x * 127.1 + z * 311.7 + 19.19) * 43758.5453;
  return n - Math.floor(n);
}

export function noise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smooth(x - ix);
  const fz = smooth(z - iz);
  const a = hash(ix, iz);
  const b = hash(ix + 1, iz);
  const c = hash(ix, iz + 1);
  const d = hash(ix + 1, iz + 1);
  return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
}

// Reusable scratch objects (zero GC per sample)
const _warpOut = { x: 0, z: 0 };
const _riverWarp = { x: 0, z: 0 };
const _macroVor = { cellId: 0, cx: 0, cz: 0, f1: 0, f2: 0, edge: 0, cellValue: 0 };
const _sandVor = { cellId: 0, cx: 0, cz: 0, f1: 0, f2: 0, edge: 0, cellValue: 0 };
const _snowVor = { cellId: 0, cx: 0, cz: 0, f1: 0, f2: 0, edge: 0, cellValue: 0 };
const _islVor = { cellId: 0, cx: 0, cz: 0, f1: 0, f2: 0, edge: 0, cellValue: 0 };

// Direct-mapped 65536-slot typed-array cache for O(1) column lookups
const CACHE_SIZE = 65536;
const CACHE_MASK = CACHE_SIZE - 1;
const cX = new Int32Array(CACHE_SIZE);
const cZ = new Int32Array(CACHE_SIZE);
const cH = new Int16Array(CACHE_SIZE);
const cWTop = new Int16Array(CACHE_SIZE);
const cWBase = new Int16Array(CACHE_SIZE);
const cKind = new Uint8Array(CACHE_SIZE);
const cMtnKind = new Uint8Array(CACHE_SIZE);
const cIsSand = new Uint8Array(CACHE_SIZE);
const cBiomeId = new Uint8Array(CACHE_SIZE);
const cSurfaceCode = new Uint8Array(CACHE_SIZE);
const cTempU8 = new Uint8Array(CACHE_SIZE);
const cMoistU8 = new Uint8Array(CACHE_SIZE);
const cIsRiver = new Uint8Array(CACHE_SIZE);
const cFlowX = new Int8Array(CACHE_SIZE);
const cFlowZ = new Int8Array(CACHE_SIZE);
const cMtnMaskU8 = new Uint8Array(CACHE_SIZE);
cH.fill(-32768);
const macroCellCache = new Map();

export function clearTerrainCache() {
  cH.fill(-32768);
  macroCellCache.clear();
}

function sanitizeTerrainConfig(raw = {}) {
  const seed = Number.isFinite(Number(raw.seed)) ? (Math.round(Number(raw.seed)) | 0) : DEFAULT_TERRAIN_CONFIG.seed;
  const cavesEnabled = raw.cavesEnabled !== false;
  const erosionEnabled = raw.erosionEnabled !== false;
  const riversEnabled = raw.riversEnabled !== false;
  const octaves = Math.max(1, Math.min(6, Math.round(Number(raw.octaves) || DEFAULT_TERRAIN_CONFIG.octaves)));
  const frequency = Math.max(0.004, Math.min(0.05, Number.isFinite(Number(raw.frequency)) ? Number(raw.frequency) : DEFAULT_TERRAIN_CONFIG.frequency));
  const lacunarity = Math.max(1.2, Math.min(3.5, Number.isFinite(Number(raw.lacunarity)) ? Number(raw.lacunarity) : DEFAULT_TERRAIN_CONFIG.lacunarity));
  const persistence = Math.max(0.2, Math.min(0.85, Number.isFinite(Number(raw.persistence)) ? Number(raw.persistence) : DEFAULT_TERRAIN_CONFIG.persistence));
  const amplitude = Math.max(0.25, Math.min(3.0, Number.isFinite(Number(raw.amplitude)) ? Number(raw.amplitude) : DEFAULT_TERRAIN_CONFIG.amplitude));
  const scale = Math.max(0.25, Math.min(4.0, Number.isFinite(Number(raw.scale)) ? Number(raw.scale) : DEFAULT_TERRAIN_CONFIG.scale));
  const warpStrength = Math.max(0, Math.min(64, Number.isFinite(Number(raw.warpStrength)) ? Number(raw.warpStrength) : DEFAULT_TERRAIN_CONFIG.warpStrength));
  const minHeight = Math.max(-64, Math.min(-12, Number.isFinite(Number(raw.minHeight)) ? Math.round(Number(raw.minHeight)) : DEFAULT_TERRAIN_CONFIG.minHeight));
  const maxHeight = Math.max(Math.max(minHeight + 24, 32), Math.min(128, Number.isFinite(Number(raw.maxHeight)) ? Math.round(Number(raw.maxHeight)) : DEFAULT_TERRAIN_CONFIG.maxHeight));
  const seaLevel = Number.isFinite(Number(raw.seaLevel))
    ? Math.max(minHeight + 4, Math.min(maxHeight - 16, Math.round(Number(raw.seaLevel))))
    : DEFAULT_TERRAIN_CONFIG.seaLevel;
  const cliffStyle = raw.cliffStyle === 'stone' ? 'stone' : 'dirt';
  return {
    seed,
    cavesEnabled,
    erosionEnabled,
    riversEnabled,
    octaves,
    frequency,
    lacunarity,
    persistence,
    amplitude,
    scale,
    warpStrength,
    minHeight,
    maxHeight,
    seaLevel,
    cliffStyle,
  };
}

export function getTerrainConfig() {
  return { ...activeConfig };
}

export function getTerrainConfigVersion() {
  return terrainConfigVersion;
}

export function getSeaLevel() {
  return activeConfig.seaLevel;
}

export function setTerrainConfig(nextPartial, forcedVersion) {
  const merged = sanitizeTerrainConfig({ ...activeConfig, ...(nextPartial || {}) });
  const changed =
    merged.seed !== activeConfig.seed ||
    merged.cavesEnabled !== activeConfig.cavesEnabled ||
    merged.erosionEnabled !== activeConfig.erosionEnabled ||
    merged.riversEnabled !== activeConfig.riversEnabled ||
    merged.octaves !== activeConfig.octaves ||
    merged.frequency !== activeConfig.frequency ||
    merged.lacunarity !== activeConfig.lacunarity ||
    merged.persistence !== activeConfig.persistence ||
    merged.amplitude !== activeConfig.amplitude ||
    merged.scale !== activeConfig.scale ||
    merged.warpStrength !== activeConfig.warpStrength ||
    merged.minHeight !== activeConfig.minHeight ||
    merged.maxHeight !== activeConfig.maxHeight ||
    merged.seaLevel !== activeConfig.seaLevel ||
    merged.cliffStyle !== activeConfig.cliffStyle;
  activeConfig = merged;
  configureNoiseSamplers(merged.seed, merged);
  const hasForcedVersion = typeof forcedVersion === 'number' && Number.isInteger(forcedVersion) && forcedVersion >= 1;
  if (hasForcedVersion) {
    if (changed || terrainConfigVersion !== forcedVersion) {
      terrainConfigVersion = forcedVersion;
      clearTerrainCache();
    }
  } else if (changed) {
    terrainConfigVersion++;
    clearTerrainCache();
  }
  return getTerrainConfig();
}

// ---------- Smooth Climate Map (Temperature & Moisture) ----------

function sampleContinuousClimate(wx, wz, distSpawn) {
  // Smooth continuous climate curves spanning ~1,100-1,500 block belts
  // Guarantees Snow (cold) and Sand (hot/dry) NEVER collide abruptly!
  const tRaw = fnlTemp.getNoise2D(wx, wz);
  const mRaw = fnlMoisture.getNoise2D(wx + 290, wz - 210);
  // Gentle contrast curve spreads extremes cleanly without hard clipping
  let temp = clamp01(0.5 + tRaw * 1.08);
  let moisture = clamp01(0.5 + mRaw * 0.98);

  // Keep immediate spawn region temperate (~0.50 temp, ~0.34 moisture)
  if (distSpawn < 240) {
    const spawnTemper = 1 - smoothstep(90, 240, distSpawn);
    temp = lerp(temp, 0.50, spawnTemper * 0.85);
    moisture = lerp(moisture, 0.34, spawnTemper * 0.65);
  }
  return { temp, moisture };
}

/**
 * Sample Temperature & Moisture climate maps + Voronoi macro biome cell info at world (x, z).
 */
export function sampleClimate(x, z) {
  const invScale = 1 / activeConfig.scale;
  const sx = x * invScale;
  const sz = z * invScale;
  fnlWarp.domainWarp2D(sx, sz, _warpOut, 2);
  const wx = _warpOut.x;
  const wz = _warpOut.z;
  const distSpawn = Math.hypot(x, z);
  const clim = sampleContinuousClimate(wx, wz, distSpawn);
  const vor = voronoi2D(activeConfig.seed ^ 0x61c88647, wx, wz, MACRO_VORONOI_FREQ, 0.34, _macroVor);
  return {
    temp: clim.temp,
    moisture: clim.moisture,
    cellId: vor.cellId,
    edge: vor.edge,
    f1: vor.f1,
    wx,
    wz,
  };
}

// ---------- Rare River Network Generation ----------

/**
 * Sample the River Network (rare meandering trunk rivers + subtle tributaries) with flow vectors.
 */
export function sampleRiverNetwork(x, z, wx, wz, distSpawn) {
  if (!activeConfig.riversEnabled || distSpawn < 110) {
    return { isRiver: false, mask: 0, depth: 0, flowX: 0, flowZ: 0 };
  }

  fnlWarp.domainWarp2D(wx * 1.05 + 310, wz * 1.05 - 240, _riverWarp, 2);
  const rx = _riverWarp.x;
  const rz = _riverWarp.z;

  // Low-frequency river valleys -> water stays RARE and never floods everywhere
  const nMain = fnlRiverMain.getNoise2D(rx, rz);
  const mainDist = Math.abs(nMain);
  const mainHalfW = 0.019;

  const nTrib = fnlRiverTrib.getNoise2D(rx - 470, rz + 530);
  const tribDist = Math.abs(nTrib);
  const tribHalfW = 0.013;

  const mainMask = 1 - smoothstep(mainHalfW * 0.35, mainHalfW * 1.75, mainDist);
  const tribMask = (1 - smoothstep(tribHalfW * 0.30, tribHalfW * 1.55, tribDist)) * 0.68;
  const spawnFade = smoothstep(110, 175, distSpawn);
  const mask = Math.max(mainMask, tribMask) * spawnFade;

  if (mask <= 0.01) {
    return { isRiver: false, mask: 0, depth: 0, flowX: 0, flowZ: 0 };
  }

  const useMain = mainMask >= tribMask;
  const eps = 3.0;
  let gx, gz;
  if (useMain) {
    gx = fnlRiverMain.getNoise2D(rx + eps, rz) - fnlRiverMain.getNoise2D(rx - eps, rz);
    gz = fnlRiverMain.getNoise2D(rx, rz + eps) - fnlRiverMain.getNoise2D(rx, rz - eps);
  } else {
    gx = fnlRiverTrib.getNoise2D(rx - 470 + eps, rz + 530) - fnlRiverTrib.getNoise2D(rx - 470 - eps, rz + 530);
    gz = fnlRiverTrib.getNoise2D(rx - 470, rz + 530 + eps) - fnlRiverTrib.getNoise2D(rx - 470, rz + 530 - eps);
  }
  const tx = -gz;
  const tz = gx;
  const tLen = Math.hypot(tx, tz) || 1;
  const depth = (useMain ? 3.8 : 2.6) * mask;
  const isRiver = (useMain ? mainDist < mainHalfW * 0.92 : tribDist < tribHalfW * 0.85) && spawnFade > 0.45;

  return {
    isRiver,
    mask,
    depth,
    flowX: tx / tLen,
    flowZ: tz / tLen,
  };
}

// ---------- Multi-Scale Voronoi Biome Classifier & Continuous Raw Elevation ----------

function classifyMacroCellBiome(cellCx, cellCz) {
  const mk = (Math.round(cellCx) + 1048576) * 2097152 + (Math.round(cellCz) + 1048576);
  const cached = macroCellCache.get(mk);
  if (cached !== undefined) return cached;

  const cellDistSpawn = Math.hypot(cellCx, cellCz);
  // Spawn macro Voronoi region (300..450 blocks across) is guaranteed dry Plains!
  if (cellDistSpawn < 225) {
    const res = { biomeId: BIOME_ID.PLAIN, isSeaBasin: false, mtnStrength: 0, cellTemp: 0.50, cellMoist: 0.34, cellRand: 0.5 };
    if (macroCellCache.size > 1024) macroCellCache.clear();
    macroCellCache.set(mk, res);
    return res;
  }

  const s = activeConfig.seed | 0;
  const cellClim = sampleContinuousClimate(cellCx, cellCz, cellDistSpawn);
  const contN = fnlContinent.getNoise2D(cellCx, cellCz);
  const cont01 = clamp01(0.5 + contN * 0.72);
  const tectonicN = fnlTectonic.getNoise2D(cellCx + 530, cellCz - 310);
  const tectonic01 = clamp01(0.5 + tectonicN * 0.75);
  const qx = Math.round(cellCx * 0.01);
  const qz = Math.round(cellCz * 0.01);
  const cellRand = hashFloat01(s ^ 0x41a7e2c9, qx, qz);

  let res;
  // 1. Rare Ocean Basins (~6.5% of macro cells, hosting off-center organic islands + deep open sea)
  if (cellDistSpawn > 480 && cont01 < 0.192) {
    res = {
      biomeId: BIOME_ID.OCEAN,
      isSeaBasin: true,
      mtnStrength: 0,
      cellTemp: cellClim.temp,
      cellMoist: cellClim.moisture,
      cellRand,
    };
  } else if (cellDistSpawn > 280 && tectonic01 > 0.69) {
    // 2. Unrare Ridged Mountain Ranges (~13-16% of macro Voronoi cells)
    res = {
      biomeId: BIOME_ID.MOUNTAIN,
      isSeaBasin: false,
      mtnStrength: clamp01(0.45 + (tectonic01 - 0.69) * 2.1),
      cellTemp: cellClim.temp,
      cellMoist: cellClim.moisture,
      cellRand,
    };
  } else if (cellClim.moisture >= 0.485 && (cellClim.moisture >= 0.58 || cellRand >= 0.22)) {
    // 3. Climate-balanced Voronoi macro biomes (300..450 blocks each):
    //    Forest (common ~31%), Meadow (normal ~17%), Plains (spawn/temperate ~19%)
    res = {
      biomeId: BIOME_ID.FOREST,
      isSeaBasin: false,
      mtnStrength: 0,
      cellTemp: cellClim.temp,
      cellMoist: cellClim.moisture,
      cellRand,
    };
  } else if ((cellClim.moisture >= 0.34 && cellRand >= 0.25) || (cellClim.temp <= 0.48 && cellRand >= 0.34)) {
    res = {
      biomeId: BIOME_ID.MEADOW,
      isSeaBasin: false,
      mtnStrength: 0,
      cellTemp: cellClim.temp,
      cellMoist: cellClim.moisture,
      cellRand,
    };
  } else {
    res = {
      biomeId: BIOME_ID.PLAIN,
      isSeaBasin: false,
      mtnStrength: 0,
      cellTemp: cellClim.temp,
      cellMoist: cellClim.moisture,
      cellRand,
    };
  }
  if (macroCellCache.size > 1024) macroCellCache.clear();
  macroCellCache.set(mk, res);
  return res;
}

function sampleRawTerrainFields(wx, wz, rawX, rawZ) {
  const s = activeConfig.seed | 0;
  const distSpawn = Math.hypot(rawX, rawZ);

  // Curved geological boundary warp (+/- 24 blocks) eliminates square checker lines while keeping 300-450 macro integrity
  const bwx = wx + openSimplex2D(s ^ 0x1a2b3c4d, wx * 0.0052, wz * 0.0052) * 24;
  const bwz = wz + openSimplex2D(s ^ 0x4d3c2b1a, wx * 0.0052 + 71, wz * 0.0052 - 53) * 24;

  // Macro Voronoi cells (~300..450 blocks diameter, organic 0.68 jitter)
  const macroVor = voronoi2D(s ^ 0x61c88647, bwx, bwz, MACRO_VORONOI_FREQ, 0.68, _macroVor);
  const macroInfo = classifyMacroCellBiome(macroVor.cx, macroVor.cz);
  const cellDistSpawn = Math.hypot(macroVor.cx, macroVor.cz);
  const edgeFade = smoothstep(0.0, 0.20, macroVor.edge);

  // Smooth continuous climate at column
  const clim = sampleContinuousClimate(wx, wz, distSpawn);

  // Ridged Multifractal mountain uplift strictly anchored inside MOUNTAIN Voronoi cells
  const ridgeRaw = fnlRidge.getNoise2D01(wx, wz);
  const tectonicCont = clamp01(0.5 + fnlTectonic.getNoise2D(wx + 530, wz - 310) * 0.75);
  const rawMtnMask = macroInfo.biomeId === BIOME_ID.MOUNTAIN
    ? smoothstep(0.04, 0.24, macroVor.edge) * macroInfo.mtnStrength
    : 0;

  // Bounded interior geometry inside each Voronoi cell so Sand (200-300) and Snow (90-200) never touch or clip
  const dxC = bwx - macroVor.cx;
  const dzC = bwz - macroVor.cz;
  const radialC = Math.hypot(dxC, dzC);
  const shapeJitter = 1 + openSimplex2D(s ^ 0x89abcdef, bwx * 0.011, bwz * 0.011) * 0.095;
  const shapedRadius = radialC * shapeJitter;

  // Sand Desert (min 200x200, max 300x300 -> radius 104..138) strictly inside warm/dry macro cells
  const isWarmDryCell =
    cellDistSpawn > 280 &&
    !macroInfo.isSeaBasin &&
    macroInfo.biomeId !== BIOME_ID.MOUNTAIN &&
    macroInfo.cellTemp >= 0.525 &&
    macroInfo.cellMoist <= 0.56 &&
    macroInfo.cellRand < 0.86;
  const sandTargetRadius = lerp(104, 138, macroInfo.cellRand); // diameter ~208..276 blocks!
  const inSandRegion = isWarmDryCell && shapedRadius < sandTargetRadius && macroVor.edge > 0.08;
  const sandEdgeMask = inSandRegion ? smoothstep(sandTargetRadius, sandTargetRadius * 0.70, shapedRadius) : 0;

  // Snow Biome (min 90x90, max 200x200 -> radius 52..88) strictly inside cold/cool macro cells
  const isColdCell =
    cellDistSpawn > 260 &&
    !macroInfo.isSeaBasin &&
    macroInfo.biomeId !== BIOME_ID.MOUNTAIN &&
    macroInfo.cellTemp <= 0.445 &&
    macroInfo.cellRand < 0.86;
  const snowTargetRadius = lerp(52, 88, macroInfo.cellRand); // diameter ~104..176 blocks!
  const inSnowRegion = isColdCell && shapedRadius < snowTargetRadius && macroVor.edge > 0.08;

  // Rare Ocean Basins + Asymmetric Organic Emerald Islands (not bullseye moats)
  const seaZone = macroInfo.isSeaBasin ? smoothstep(0.03, 0.20, macroVor.edge) : 0;
  const qCx = Math.round(macroVor.cx * 0.01);
  const qCz = Math.round(macroVor.cz * 0.01);
  const islandSeedVal = hashFloat01(s ^ 0x85ebca6b, qCx, qCz);
  const offAngle = hashFloat01(s ^ 0x2c1b3c6d, qCx, qCz) * Math.PI * 2;
  const offDist = hashFloat01(s ^ 0x9e3779b1, qCx, qCz) * 44;
  const islDx = (bwx - (macroVor.cx + Math.cos(offAngle) * offDist));
  const islDz = (bwz - (macroVor.cz + Math.sin(offAngle) * offDist));
  const islDist = Math.hypot(islDx, islDz);
  const islandTargetRadius = lerp(68, 108, islandSeedVal);
  const islandFbm = clamp01(0.5 + fnlIsland.getNoise2D(wx - 170, wz + 290) * 0.52);
  const hasIsland = macroInfo.isSeaBasin && islandSeedVal > 0.36;
  const islandMask = hasIsland
    ? smoothstep(islandTargetRadius + 16, islandTargetRadius - 14, islDist + (islandFbm - 0.5) * 32)
    : 0;

  // Multi-octave FBM Terrain Elevation (pure noise, ZERO heightmap)
  const detailN = fnlDetail.getNoise2D(wx, wz);
  const hillN = fnlHills.getNoise2D(wx, wz);
  const ampScale = activeConfig.amplitude || 1.0;

  // Base dry land sits cleanly at +2..+9 blocks above sea level so random lakes never flood forests/plains
  let landElev = (4.2 + hillN * 3.1 + detailN * 2.2) * ampScale;

  if (macroInfo.biomeId === BIOME_ID.PLAIN && rawMtnMask < 0.1) {
    landElev = lerp(landElev, 2.5 + detailN * 1.4 * ampScale, 0.7);
  }
  if (inSandRegion) {
    const dune = Math.abs(openSimplex2D(s ^ 0x55aa33, wx * 0.034, wz * 0.014));
    landElev += sandEdgeMask * (dune * 3.2 - 0.4);
  }
  if (rawMtnMask > 0.005) {
    const mtnLift = Math.pow(rawMtnMask, 1.18) * (20 + ridgeRaw * 35 + Math.max(0, hillN) * 6.5) * ampScale;
    landElev += mtnLift;
  }

  // Sea bed & Island elevation inside rare ocean basins
  const oceanDepth = -11.0 + detailN * 2.6;
  const islandElev = 1.6 + Math.pow(islandMask, 1.1) * 6.8 + detailN * 1.2;
  const seaElev = lerp(oceanDepth, islandElev, islandMask);

  const elev = seaZone > 0.01 ? lerp(landElev, seaElev, seaZone) : landElev;

  return {
    elev,
    macroBiomeId: macroInfo.biomeId,
    seaZone,
    hasIsland,
    islandField: islandFbm,
    islandMask,
    inSandRegion,
    inSnowRegion,
    ridgeRaw,
    tectonicCont,
    mtnMask: rawMtnMask,
    edgeFade,
    detailN,
    hillN,
    clim,
    distSpawn,
    inSandEdge: sandEdgeMask,
    islandElev,
    ampScale,
    mtnPow: rawMtnMask > 0.005 ? Math.pow(rawMtnMask, 1.18) : 0,
  };
}

function sampleFastLocalElev(wx, wz, fields) {
  const s = activeConfig.seed | 0;
  const ampScale = fields.ampScale;
  const detailN = fnlDetail.getNoise2D(wx, wz);
  const hillN = fnlHills.getNoise2D(wx, wz);
  let landElev = (4.2 + hillN * 3.1 + detailN * 2.2) * ampScale;
  if (fields.macroBiomeId === BIOME_ID.PLAIN && fields.mtnMask < 0.1) {
    landElev = lerp(landElev, 2.5 + detailN * 1.4 * ampScale, 0.7);
  }
  if (fields.inSandRegion) {
    const dune = Math.abs(openSimplex2D(s ^ 0x55aa33, wx * 0.034, wz * 0.014));
    landElev += fields.inSandEdge * (dune * 3.2 - 0.4);
  }
  if (fields.mtnPow > 0) {
    const ridgeR = fnlRidge.getNoise2D01(wx, wz);
    landElev += fields.mtnPow * (20 + ridgeR * 35 + Math.max(0, hillN) * 6.5) * ampScale;
  }
  if (fields.seaZone > 0.01) {
    const oceanDepth = -11.0 + detailN * 2.6;
    const islElev = 1.6 + Math.pow(fields.islandMask, 1.1) * 6.8 + detailN * 1.2;
    return lerp(landElev, lerp(oceanDepth, islElev, fields.islandMask), fields.seaZone);
  }
  return landElev;
}

function classifyBiome(fields, finalH, seaLevel, isRiver) {
  const { distSpawn, macroBiomeId, seaZone, hasIsland, islandMask, inSandRegion, inSnowRegion, mtnMask } = fields;

  // 1. Spawn Plains (full 300-450 macro Voronoi region centered at (0,0))
  if (distSpawn < 185) return BIOME_ID.PLAIN;

  // 2. Rare Ocean & Islands inside sea basins (unified threshold eliminates 16x16 rim artifacts)
  if (seaZone > 0.28) {
    if (hasIsland && islandMask > 0.22 && finalH >= seaLevel) return BIOME_ID.ISLAND;
    if (finalH < seaLevel && !isRiver) return BIOME_ID.OCEAN;
  }

  // 3. Unrare Alpine Mountain Ranges
  if (macroBiomeId === BIOME_ID.MOUNTAIN && mtnMask > 0.16) {
    return BIOME_ID.MOUNTAIN;
  }

  // 4. Climate-locked Sand (200x200..300x300) and Snow (90x90..200x200)
  if (inSnowRegion) return BIOME_ID.SNOW;
  if (inSandRegion) return BIOME_ID.SAND;

  // 5. Large Macro Biomes (300x300..450x450): Forest / Meadow / Plains
  if (macroBiomeId === BIOME_ID.FOREST || macroBiomeId === BIOME_ID.MEADOW || macroBiomeId === BIOME_ID.PLAIN) {
    return macroBiomeId;
  }
  if (fields.clim.moisture >= 0.48) return BIOME_ID.FOREST;
  if (fields.clim.moisture >= 0.34) return BIOME_ID.MEADOW;
  return BIOME_ID.PLAIN;
}

function selectSurfaceBlockCode(biomeId, h, seaLevel, slope, isRiver, temp) {
  if (h < seaLevel) {
    if (biomeId === BIOME_ID.SNOW && h === seaLevel - 1 && temp < 0.28) return CODE_ICE;
    if (isRiver && slope > 1.1) return CODE_GRAVEL;
    return CODE_SAND;
  }
  if (biomeId === BIOME_ID.OCEAN) return CODE_SAND;
  if (biomeId === BIOME_ID.ISLAND) return h <= seaLevel + 1 ? CODE_SAND : CODE_ISLAND_GRASS;
  if (biomeId === BIOME_ID.SAND) return CODE_SAND;
  if (biomeId === BIOME_ID.SNOW) return slope > 2.2 ? CODE_ALPINE_STONE : CODE_SNOW;
  if (biomeId === BIOME_ID.MOUNTAIN) {
    if (h >= seaLevel + 26) return CODE_SNOW;
    if (slope > 1.25 || h >= seaLevel + 15) return CODE_ALPINE_STONE;
    if (h >= seaLevel + 12 && temp < 0.38) return CODE_SNOW;
    return CODE_GRASS;
  }
  if (biomeId === BIOME_ID.FOREST) return CODE_FOREST_GRASS;
  if (biomeId === BIOME_ID.MEADOW) return CODE_MEADOW_GRASS;
  if (isRiver && h === seaLevel) return CODE_SAND;
  return CODE_GRASS;
}

function computeTerrainColumn(x, z) {
  const cfg = activeConfig;
  const seaLevel = cfg.seaLevel;
  const invScale = 1 / cfg.scale;
  const sx = x * invScale;
  const sz = z * invScale;

  // 1-3. FastNoiseLite + OpenSimplex2 + Domain Warping
  fnlWarp.domainWarp2D(sx, sz, _warpOut, 2);
  const wx = _warpOut.x;
  const wz = _warpOut.z;

  // 4-7. FBM + Ridged Multifractal + Multi-Scale Voronoi + Smooth Climate
  const fields = sampleRawTerrainFields(wx, wz, x, z);
  let elevF = fields.elev;

  // 9. Hydraulic Erosion (analytical slope incision & valley alluvium)
  let slope = 0;
  if (cfg.erosionEnabled) {
    const eps = 3.5;
    const eX = sampleFastLocalElev(wx + eps, wz, fields);
    const eZ = sampleFastLocalElev(wx, wz + eps, fields);
    const gx = (eX - elevF) / eps;
    const gz = (eZ - elevF) / eps;
    slope = Math.hypot(gx, gz);
    if (fields.distSpawn > 48) {
      const eroDelta = computeAnalyticalErosionDelta(
        elevF,
        gx,
        gz,
        fields.clim.moisture,
        fields.mtnMask,
        seaLevel
      );
      elevF += eroDelta * (1 - fields.seaZone * 0.85);
    }
  }

  // 10. Rare River Network Generation
  let flowX = 0;
  let flowZ = 0;
  let isRiver = false;
  if (cfg.riversEnabled && fields.seaZone < 0.45 && fields.mtnMask < 0.65) {
    const riv = sampleRiverNetwork(x, z, wx, wz, fields.distSpawn);
    if (riv.mask > 0.01) {
      const mtnDamp = 1 - smoothstep(0.32, 0.72, fields.mtnMask) * 0.88;
      const dryDamp = fields.inSandRegion ? 0.35 : 1.0;
      const bankTarget = seaLevel - riv.depth;
      const carved = lerp(elevF, Math.min(elevF - riv.depth * 0.6, bankTarget), riv.mask * mtnDamp * dryDamp);
      elevF = lerp(elevF, carved, clamp01(riv.mask * 1.15));
      if (riv.isRiver && carved < seaLevel + 0.25 && mtnDamp > 0.35 && dryDamp > 0.5) {
        isRiver = true;
        flowX = riv.flowX;
        flowZ = riv.flowZ;
      }
    }
  }

  // Keep immediate spawn clearing calm, dry, walkable (+2) with zero sudden 1-block pit
  if (fields.distSpawn < 36) {
    const safeBlend = 1 - smoothstep(12, 36, fields.distSpawn);
    const innerPad = 1 - smoothstep(8, 15, fields.distSpawn);
    const gentleSpawn = lerp(seaLevel + 1.9 + fields.detailN * 0.85, seaLevel + 2.0, innerPad);
    elevF = lerp(elevF, gentleSpawn, safeBlend);
    isRiver = false;
  }

  // Guard inland dry land against accidental puddles (non-ocean, non-river ground stays >= seaLevel + 1)
  if (!isRiver && (fields.seaZone <= 0.28 || (fields.hasIsland && fields.islandMask > 0.22)) && elevF < seaLevel + 1.0) {
    elevF = seaLevel + 1.0 + Math.abs(fields.detailN) * 0.6;
  }

  const h = Math.max(cfg.minHeight, Math.min(cfg.maxHeight, Math.floor(elevF + 0.5)));
  const temp = clamp01(fields.clim.temp - Math.max(0, h - seaLevel - 10) * 0.012);

  let waterTop = NO_WATER_TOP;
  let waterBase = NO_WATER_TOP;
  let waterKind = WATER_KIND.NONE;
  if (h < seaLevel) {
    waterTop = seaLevel;
    waterBase = h + 1;
    if (isRiver && fields.seaZone <= 0.28) {
      waterKind = WATER_KIND.RIVER;
    } else if (fields.seaZone > 0.28) {
      waterKind = WATER_KIND.OCEAN;
      isRiver = false;
    } else {
      waterKind = WATER_KIND.LAKE;
    }
  } else {
    isRiver = false;
  }

  const biomeId = classifyBiome(fields, h, seaLevel, isRiver);
  const surfaceCode = selectSurfaceBlockCode(biomeId, h, seaLevel, slope, isRiver, temp);
  const isSand = surfaceCode === CODE_SAND;

  let mtnKind = MOUNTAIN_KIND.NONE;
  if (biomeId === BIOME_ID.MOUNTAIN) {
    if (fields.ridgeRaw > 0.72) mtnKind = MOUNTAIN_KIND.SHARP_PEAK;
    else if (fields.tectonicCont > 0.78) mtnKind = MOUNTAIN_KIND.MASSIVE_RANGE;
    else if (fields.ridgeRaw > 0.52) mtnKind = MOUNTAIN_KIND.JAGGED;
    else mtnKind = MOUNTAIN_KIND.ROUNDED;
  }

  return {
    h,
    waterTop,
    waterBase,
    kind: waterKind,
    mountainKind: mtnKind,
    isSand,
    biomeId,
    surfaceCode,
    temp,
    moisture: fields.clim.moisture,
    isRiver,
    flowX: isRiver ? flowX : 0,
    flowZ: isRiver ? flowZ : 0,
    ridge: fields.ridgeRaw,
    slope,
    mtnMask: fields.mtnMask,
    wfDrop: 0,
    wfTop: NO_WATER_TOP,
    wfBase: NO_WATER_TOP,
  };
}

// ---------- 8. 3D Density Fields (Surface Overhangs & Underground Caves) ----------

/**
 * Volumetric 3D mountain cliff overhang / rock arch carving factor in [0, 1].
 * Non-zero near rugged mountain slopes & cliff faces above seaLevel + 4.
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number} surfaceH
 * @param {number} mtnMask
 */
export function overhangCarveAt(x, y, z, surfaceH, mtnMask = 0) {
  if (!activeConfig.cavesEnabled || mtnMask < 0.28) return false;
  if (y > surfaceH || y < activeConfig.seaLevel + 4 || y >= surfaceH - 1) return false;
  if (surfaceH - y > 10) return false;
  if (Math.hypot(x, z) < 200) return false;
  const invScale = 1 / activeConfig.scale;
  const n3 = openSimplex3D(activeConfig.seed ^ 0x71b3e291, x * 0.048 * invScale, y * 0.075, z * 0.048 * invScale);
  const strength = smoothstep(0.28, 0.72, mtnMask);
  // Carves natural rock undercuts/alcoves along cliff faces without floating micro-dust
  return n3 > 0.56 - strength * 0.14 && surfaceH - y <= 7;
}

/**
 * True 3D underground density field at voxel (x, y, z).
 * Positive values = solid terrain; negative values = carved cave or cliff undercut air.
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number | null} [surfaceH]
 * @param {number} [mtnMask]
 */
export function caveDensityAt(x, y, z, surfaceH = null, mtnMask = null) {
  if (!activeConfig.cavesEnabled) return 1.0;
  let h = surfaceH;
  let mask = mtnMask;
  if (h === null || mask === null) {
    const info = hydrologyAt(x, z);
    if (h === null) h = info.h;
    if (mask === null) mask = info.mtnMask || 0;
  }
  const minY = activeConfig.minHeight;
  const seaLevel = activeConfig.seaLevel;

  if (y <= minY + 3) return 1.0;
  if (y > h) return -1.0;

  const distSpawn = Math.hypot(x, z);
  // Keep spawn clearing floor rock solid down to depth 8
  if (distSpawn < 36 && y > h - 8) return 1.0;
  // Keep water basins watertight
  if (h < seaLevel && y >= h - 3) return 1.0;

  if (overhangCarveAt(x, y, z, h, mask)) return -0.25;

  const invScale = 1 / activeConfig.scale;
  const sx = x * invScale;
  const sz = z * invScale;

  // Dual 3D OpenSimplex2 worm intersection (spaghetti tunnels)
  const wa = fnlCaveWormA.getNoise3D(sx, y * 1.15, sz);
  const wb = fnlCaveWormB.getNoise3D(sx + 190, y * 1.15 - 120, sz + 310);
  const tunnelDist = wa * wa + wb * wb;

  // 3D Cavern chambers deep underground
  const chamberN = fnlCaveChamber.getNoise3D(sx * 0.9, y * 1.25, sz * 0.9);
  const depth = h - y;
  const deepMask = smoothstep(4, 14, depth);
  const mouthMask = h >= seaLevel + 3 && distSpawn > 52 ? smoothstep(48, 84, distSpawn) : 0;

  const tunnelRadiusSq = lerp(0.0042 * mouthMask, 0.026, deepMask);
  const tunnelDensity = tunnelDist - tunnelRadiusSq;

  const chamberDensity = depth >= 7
    ? 0.34 - chamberN + 0.14 * (1 - deepMask)
    : 1.0;

  return Math.min(tunnelDensity, chamberDensity);
}

/**
 * Boolean check: is voxel (x, y, z) carved out as a 3D cave or overhang?
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number | null} [surfaceH]
 * @param {number | null} [mtnMask]
 */
export function isCaveAt(x, y, z, surfaceH = null, mtnMask = null) {
  return caveDensityAt(x, y, z, surfaceH, mtnMask) < 0;
}

/**
 * Fast coarse probe checking if a column likely has an exposed surface cave or 3D mountain overhang.
 */
export function hasExposedCaveInColumn(x, z, h, mtnMask = null) {
  if (!activeConfig.cavesEnabled) return false;
  if (h < activeConfig.seaLevel + 3) return false;
  if (x * x + z * z < 1600) return false;
  const mask = mtnMask === null ? (hydrologyAt(x, z).mtnMask || 0) : mtnMask;
  const maxDy = mask >= 0.28 ? 6 : 1;
  for (let dy = 0; dy <= maxDy; dy++) {
    if (caveDensityAt(x, h - dy, z, h, mask) < 0) return true;
  }
  return false;
}

// ---------- Deterministic Biome Flora & Surface Props ----------

const PROP_CODES = Object.freeze({
  LOG: BLOCK_TYPE_CODE.log,
  BIRCH_LOG: BLOCK_TYPE_CODE.birch_log,
  LEAVES: BLOCK_TYPE_CODE.leaves,
  SPRUCE_LEAVES: BLOCK_TYPE_CODE.spruce_leaves,
  SNOW: BLOCK_TYPE_CODE.snow,
  CACTUS: BLOCK_TYPE_CODE.cactus,
  FLOWER_RED: BLOCK_TYPE_CODE.flower_red,
  FLOWER_YELLOW: BLOCK_TYPE_CODE.flower_yellow,
  FLOWER_BLUE: BLOCK_TYPE_CODE.flower_blue,
  FLOWER_WHITE: BLOCK_TYPE_CODE.flower_white,
});

/**
 * Deterministic biome flora/tree anchor lookup at world (x, z).
 * Fast-rejects ~90% of columns via cheap integer hash BEFORE calling hydrologyAt().
 */
export function sampleBiomePropAnchor(x, z) {
  const distSq = x * x + z * z;
  if (distSq < 144) return null;

  const s = activeConfig.seed | 0;
  const r = hashFloat01(s ^ 0x517cc1b7, x, z);
  // Union of all biome prop probability bands: [0, 0.072) U (0.979, 1]
  // Rejects ~90.7% of all columns in ~2ns without evaluating noise!
  if (r >= 0.072 && r <= 0.979) return null;

  const info = hydrologyAt(x, z);
  if (info.waterTop !== NO_WATER_TOP && info.h < info.waterTop) return null;

  const v = hashFloat01(s ^ 0x2d4e8f91, x, z);
  const b = info.biomeId;

  if (b === BIOME_ID.FOREST) {
    if (r < 0.036 && (Math.abs(x) & 1) === 0 && (Math.abs(z) & 1) === 0) {
      return {
        kind: v > 0.72 ? 'birch_tree' : 'oak_tree',
        baseY: info.h + 1,
        trunkH: 4 + Math.floor(v * 3),
        variant: v,
      };
    }
    if (r > 0.985) {
      return { kind: v > 0.5 ? 'flower_yellow' : 'flower_red', baseY: info.h + 1, trunkH: 1, variant: v };
    }
  } else if (b === BIOME_ID.SNOW) {
    if (info.surfaceCode === CODE_SNOW && r < 0.015) {
      return { kind: 'spruce_tree', baseY: info.h + 1, trunkH: 5 + Math.floor(v * 3), variant: v };
    }
  } else if (b === BIOME_ID.SAND) {
    if (info.surfaceCode === CODE_SAND && r < 0.0085) {
      return { kind: 'cactus', baseY: info.h + 1, trunkH: 2 + Math.floor(v * 2), variant: v };
    }
  } else if (b === BIOME_ID.ISLAND) {
    if (info.surfaceCode === CODE_ISLAND_GRASS && r < 0.024) {
      return { kind: 'palm_tree', baseY: info.h + 1, trunkH: 4 + Math.floor(v * 2), variant: v };
    }
  } else if (b === BIOME_ID.MEADOW) {
    if (r < 0.072) {
      const fKinds = ['flower_yellow', 'flower_red', 'flower_blue', 'flower_white'];
      return { kind: fKinds[Math.floor(v * 4) & 3], baseY: info.h + 1, trunkH: 1, variant: v };
    }
    if (r > 0.9968) {
      return { kind: 'oak_tree', baseY: info.h + 1, trunkH: 4, variant: v };
    }
  } else if (b === BIOME_ID.PLAIN) {
    if (distSq > 400 && r < 0.0036) {
      return { kind: 'oak_tree', baseY: info.h + 1, trunkH: 4 + Math.floor(v * 2), variant: v };
    }
    if (r > 0.979) {
      return { kind: v > 0.5 ? 'flower_yellow' : 'flower_white', baseY: info.h + 1, trunkH: 1, variant: v };
    }
  }
  return null;
}

/**
 * Emit all voxel blocks `(x, y, z, blockCode)` for a chunk's biome flora/trees.
 */
export function collectChunkBiomeProps(cx, cz, ch = 16, onBlock, onHaloSolid = null) {
  const x0 = cx * ch;
  const z0 = cz * ch;
  const pad = 3;
  let emitted = 0;

  const emitInChunk = (wx, wy, wz, code) => {
    if (wx < x0 || wx >= x0 + ch || wz < z0 || wz >= z0 + ch) {
      if (
        onHaloSolid &&
        wx >= x0 - 1 &&
        wx <= x0 + ch &&
        wz >= z0 - 1 &&
        wz <= z0 + ch &&
        code !== PROP_CODES.FLOWER_RED &&
        code !== PROP_CODES.FLOWER_YELLOW &&
        code !== PROP_CODES.FLOWER_BLUE &&
        code !== PROP_CODES.FLOWER_WHITE
      ) {
        onHaloSolid(wx, wy, wz);
      }
      return;
    }
    onBlock(wx, wy, wz, code);
    emitted++;
  };

  for (let wx = x0 - pad; wx < x0 + ch + pad; wx++) {
    for (let wz = z0 - pad; wz < z0 + ch + pad; wz++) {
      const anchor = sampleBiomePropAnchor(wx, wz);
      if (!anchor) continue;
      const by = anchor.baseY;
      const th = anchor.trunkH;

      if (anchor.kind === 'flower_red') {
        emitInChunk(wx, by, wz, PROP_CODES.FLOWER_RED);
      } else if (anchor.kind === 'flower_yellow') {
        emitInChunk(wx, by, wz, PROP_CODES.FLOWER_YELLOW);
      } else if (anchor.kind === 'flower_blue') {
        emitInChunk(wx, by, wz, PROP_CODES.FLOWER_BLUE);
      } else if (anchor.kind === 'flower_white') {
        emitInChunk(wx, by, wz, PROP_CODES.FLOWER_WHITE);
      } else if (anchor.kind === 'cactus') {
        for (let y = 0; y < th; y++) emitInChunk(wx, by + y, wz, PROP_CODES.CACTUS);
      } else if (anchor.kind === 'oak_tree' || anchor.kind === 'birch_tree') {
        const logCode = anchor.kind === 'birch_tree' ? PROP_CODES.BIRCH_LOG : PROP_CODES.LOG;
        for (let y = 0; y < th; y++) emitInChunk(wx, by + y, wz, logCode);
        const top = by + th;
        for (let dy = -1; dy <= 1; dy++) {
          const r = dy === 1 ? 1 : 2;
          for (let dx = -r; dx <= r; dx++) {
            for (let dz = -r; dz <= r; dz++) {
              if (dy === 0 && dx === 0 && dz === 0 && th > 3) continue;
              if (Math.abs(dx) === 2 && Math.abs(dz) === 2 && dy === -1 && ((dx + dz) & 1) === 0) continue;
              if (Math.abs(dx) === 2 && Math.abs(dz) === 2 && dy === 0) continue;
              emitInChunk(wx + dx, top + dy, wz + dz, PROP_CODES.LEAVES);
            }
          }
        }
        emitInChunk(wx, top + 1, wz, PROP_CODES.LEAVES);
      } else if (anchor.kind === 'spruce_tree') {
        for (let y = 0; y < th; y++) emitInChunk(wx, by + y, wz, PROP_CODES.LOG);
        const layers = [
          { y: by + 2, r: 2 },
          { y: by + 3, r: 1 },
          { y: by + 4, r: 2 },
          { y: by + 5, r: 1 },
          { y: by + th, r: 0 },
        ];
        for (let li = 0; li < layers.length; li++) {
          const ly = layers[li].y;
          const r = layers[li].r;
          if (ly > by + th + 1) continue;
          for (let dx = -r; dx <= r; dx++) {
            for (let dz = -r; dz <= r; dz++) {
              if (r >= 2 && Math.abs(dx) === r && Math.abs(dz) === r) continue;
              if (dx === 0 && dz === 0 && ly < by + th) continue;
              emitInChunk(wx + dx, ly, wz + dz, PROP_CODES.SPRUCE_LEAVES);
            }
          }
        }
        emitInChunk(wx, by + th + 1, wz, PROP_CODES.SNOW);
      } else if (anchor.kind === 'palm_tree') {
        for (let y = 0; y < th; y++) emitInChunk(wx, by + y, wz, PROP_CODES.LOG);
        const top = by + th;
        emitInChunk(wx, top, wz, PROP_CODES.LEAVES);
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
          const ly = Math.abs(dx) === 2 || Math.abs(dz) === 2 ? top - 1 : top;
          emitInChunk(wx + dx, ly, wz + dz, PROP_CODES.LEAVES);
        }
      }
    }
  }
  return emitted;
}

// ---------- Visualizers & Cross-Sections (NO Heightmap) ----------

export function fbmSample01(x, z) {
  const invScale = 1 / activeConfig.scale;
  return fnlDetail.getNoise2D01(x * invScale, z * invScale);
}

/**
 * Sample a 1D cross-section slice across world X at fixed Z for live Developer Mode graphing.
 */
export function sampleTerrainSlice(startX, z, count = 96, step = 4) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const wx = Math.round(startX + i * step);
    const wz = Math.round(z);
    const info = hydrologyAt(wx, wz);
    const detailN = fbmSample01(wx, wz);
    out.push({
      x: wx,
      h: info.h,
      waterTop: info.waterTop,
      isSand: info.isSand,
      biomeId: info.biomeId,
      biomeName: BIOME_NAME[info.biomeId] || 'plain',
      temp: info.temp,
      moisture: info.moisture,
      isRiver: info.isRiver,
      ridge: info.ridge,
      mtnMask: info.mtnMask,
      detail: detailN,
    });
  }
  return out;
}

/**
 * Sample a 2D biome map grid centered at (centerX, centerZ) for testing and Developer Mode preview.
 */
export function sampleBiomeMap(centerX = 0, centerZ = 0, size = 96, step = 30) {
  const half = Math.floor(size / 2);
  const cells = new Array(size * size);
  /** @type {Record<string, number>} */
  const counts = {};
  for (const name of BIOME_NAME) counts[name] = 0;
  let rivers = 0;

  for (let gz = 0; gz < size; gz++) {
    const wz = Math.round(centerZ + (gz - half) * step);
    for (let gx = 0; gx < size; gx++) {
      const wx = Math.round(centerX + (gx - half) * step);
      const info = hydrologyAt(wx, wz);
      const name = BIOME_NAME[info.biomeId] || 'plain';
      counts[name]++;
      if (info.isRiver) rivers++;
      cells[gz * size + gx] = {
        x: wx,
        z: wz,
        h: info.h,
        biomeId: info.biomeId,
        biomeName: name,
        isRiver: info.isRiver,
        waterTop: info.waterTop,
        temp: info.temp,
        moisture: info.moisture,
      };
    }
  }
  return { size, step, cells, counts, rivers };
}

/**
 * Sample a full 2D vertical slice (X by Y) for visualizing 3D density caves,
 * mountain overhangs, strata, and water columns in Developer Mode.
 */
export function sampleTerrainCrossSection2D(startX, z, cols = 96, stepX = 2, yMin = -28, yMax = 48) {
  const wz = Math.round(z);
  const ySpan = yMax - yMin + 1;
  const columns = new Array(cols);
  const solidMask = new Uint8Array(cols * ySpan);
  let caveCount = 0;
  let overhangCount = 0;

  for (let gx = 0; gx < cols; gx++) {
    const wx = Math.round(startX + gx * stepX);
    const info = hydrologyAt(wx, wz);
    const mask = info.mtnMask || 0;
    columns[gx] = {
      x: wx,
      h: info.h,
      waterTop: info.waterTop,
      biomeName: BIOME_NAME[info.biomeId] || 'plain',
      surfaceCode: info.surfaceCode,
      temp: info.temp,
      moisture: info.moisture,
      isRiver: info.isRiver,
      isSand: info.isSand,
      mtnMask: mask,
    };
    const topSolid = Math.min(yMax, info.h);
    for (let y = yMin; y <= topSolid; y++) {
      const idx = gx * ySpan + (y - yMin);
      const cave = activeConfig.cavesEnabled && isCaveAt(wx, y, wz, info.h, mask);
      if (cave) {
        solidMask[idx] = 2; // 2 = carved cave/overhang air
        caveCount++;
        if (mask >= 0.28 && y >= info.h - 7) overhangCount++;
      } else {
        solidMask[idx] = 1; // 1 = solid voxel
      }
    }
  }
  return { startX, stepX, z: wz, cols, yMin, yMax, ySpan, columns, solidMask, caveCount, overhangCount };
}

function fillCache(x, z, slot) {
  const res = computeTerrainColumn(x, z);
  cX[slot] = x;
  cZ[slot] = z;
  cH[slot] = res.h;
  cWTop[slot] = res.waterTop;
  cWBase[slot] = res.waterBase;
  cKind[slot] = res.kind;
  cMtnKind[slot] = res.mountainKind;
  cIsSand[slot] = res.isSand ? 1 : 0;
  cBiomeId[slot] = res.biomeId;
  cSurfaceCode[slot] = res.surfaceCode;
  cTempU8[slot] = Math.max(0, Math.min(255, Math.round(res.temp * 255)));
  cMoistU8[slot] = Math.max(0, Math.min(255, Math.round(res.moisture * 255)));
  cIsRiver[slot] = res.isRiver ? 1 : 0;
  cFlowX[slot] = Math.max(-100, Math.min(100, Math.round(res.flowX * 100)));
  cFlowZ[slot] = Math.max(-100, Math.min(100, Math.round(res.flowZ * 100)));
  cMtnMaskU8[slot] = Math.max(0, Math.min(255, Math.round((res.mtnMask || 0) * 255)));
  res.temp = cTempU8[slot] / 255;
  res.moisture = cMoistU8[slot] / 255;
  res.flowX = cFlowX[slot] * 0.01;
  res.flowZ = cFlowZ[slot] * 0.01;
  res.mtnMask = cMtnMaskU8[slot] / 255;
  return res;
}

/**
 * Cached O(1) hydrology + biome column lookup for integer world coordinates.
 */
export function hydrologyAt(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const slot = ((Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) >>> 0) & CACHE_MASK;
  if (cH[slot] !== -32768 && cX[slot] === ix && cZ[slot] === iz) {
    return {
      h: cH[slot],
      waterTop: cWTop[slot],
      waterBase: cWBase[slot],
      kind: cKind[slot],
      mountainKind: cMtnKind[slot],
      isSand: cIsSand[slot] === 1,
      biomeId: cBiomeId[slot],
      surfaceCode: cSurfaceCode[slot],
      temp: cTempU8[slot] / 255,
      moisture: cMoistU8[slot] / 255,
      isRiver: cIsRiver[slot] === 1,
      flowX: cFlowX[slot] * 0.01,
      flowZ: cFlowZ[slot] * 0.01,
      mtnMask: cMtnMaskU8[slot] / 255,
      wfDrop: 0,
      wfTop: NO_WATER_TOP,
      wfBase: NO_WATER_TOP,
    };
  }
  return fillCache(ix, iz, slot);
}

/**
 * Solid ground top integer Y for column (x, z).
 */
export function height(x, z) {
  const cacheable = (x | 0) === x && (z | 0) === z;
  if (cacheable) {
    const slot = ((Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) >>> 0) & CACHE_MASK;
    if (cH[slot] !== -32768 && cX[slot] === x && cZ[slot] === z) return cH[slot];
    return fillCache(x, z, slot).h;
  }
  return computeTerrainColumn(Math.floor(x), Math.floor(z)).h;
}

/**
 * Biome name helper returning one of:
 *   plain | forest | sand | snow | meadow | mountain | ocean | island
 */
export function biome(x, z, _h) {
  const info = hydrologyAt(x, z);
  return BIOME_NAME[info.biomeId] || 'plain';
}

/**
 * Check if a voxel (x, y, z) lies in a submerged underwater sand bed layer.
 */
export function isSubmergedSandAt(x, y, z) {
  const info = hydrologyAt(x, z);
  if (!info.isSand) return false;
  if (info.waterTop !== NO_WATER_TOP && info.h < info.waterTop) {
    const depth = info.waterTop - info.h;
    if (depth >= 9 && y < info.h) return false;
    return y <= info.h && y >= info.h - 1;
  }
  return false;
}

/**
 * Full 3D subsurface block lookup (respects 3D Density Caves, Overhangs, and Biome Strata).
 */
export function terrainBlockCodeAt(x, y, z) {
  if (y < activeConfig.minHeight) return 0;
  const info = hydrologyAt(x, z);
  if (y > info.h) return 0;
  if (isCaveAt(x, y, z, info.h, info.mtnMask || 0)) return 0;
  if (y === info.h) return info.surfaceCode;
  if (info.biomeId === BIOME_ID.SAND) {
    return y > info.h - 4 ? CODE_SAND : y > info.h - 10 ? CODE_SANDSTONE : CODE_STONE;
  }
  if (info.biomeId === BIOME_ID.MOUNTAIN && (info.h >= activeConfig.seaLevel + 14 || info.surfaceCode === CODE_ALPINE_STONE)) {
    return CODE_ALPINE_STONE;
  }
  if (info.waterTop !== NO_WATER_TOP && info.h < info.waterTop) {
    return y >= info.h - 1 ? CODE_SAND : CODE_STONE;
  }
  if (y > info.h - 4) return CODE_DIRT;
  return CODE_STONE;
}

/**
 * O(1) analytic static water query at voxel (x, y, z).
 */
export function staticWaterAt(x, y, z) {
  const info = hydrologyAt(x, z);
  if (info.waterTop === NO_WATER_TOP) return null;
  if (y > info.waterTop || y <= info.h) return null;
  if (y < info.waterBase) return null;
  return {
    level: 0,
    falling: false,
    static: true,
    topY: info.waterTop,
    kind: info.kind,
    flowX: info.flowX,
    flowZ: info.flowZ,
  };
}
