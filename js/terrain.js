// Procedural Terrain, Biome, 3D Cave, Hydraulic Erosion & River Network Engine.
// Pure, DOM-free, zero-allocation cached math shared identically by main thread,
// terrain Web Workers, developer map visualizers, and unit tests.
//
// Default mode ('normal') uses NO height map — world geometry is generated directly from:
//   1. FastNoiseLite        6. Voronoi Noise (biome regions & islands)
//   2. OpenSimplex2 2D/3D   7. Temperature & Moisture Maps
//   3. Domain Warping       8. 3D Density Fields (underground caves & caverns)
//   4. FBM                  9. Hydraulic Erosion (valleys, gullies, sediment)
//   5. Ridged Multifractal 10. River Network Generation (flowing trunk + tributaries)
//
// Legacy 'perlin' (stepped profile curve) and 'classic' (sea level 64) modes remain available.

import {
  DEFAULT_HEIGHT_PROFILE,
  createPerlin2D,
  evaluateHeightProfile,
  sanitizeProfilePoints,
} from './perlin.js';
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
export const CLASSIC_SEA_LEVEL = 64;
export const SEA_LEVEL = 0;
export const PLAIN_BASE_Y = 0;
export const PLAIN_MIN_Y = -2;
export const PLAIN_MAX_Y = 6;
export const WATER_RARITY = 1.3;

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

export const BIOME_MAP_COLORS = Object.freeze({
  plain: '#62c84e',
  forest: '#2e8037',
  sand: '#ead17d',
  snow: '#e8f1f8',
  meadow: '#86d959',
  mountain: '#7c8692',
  ocean: '#257da3',
  island: '#4dc273',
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

export const MOUNTAIN_RARITY = {
  sharp_peak: 0.8,
  rounded: 0.9,
  flat_top: 1.0,
  jagged: 1.0,
  massive_range: 1.3,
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
  mode: 'normal',
  seed: WORLD_SEED,
  heightmapEnabled: false,
  perlinEnabled: true,
  cavesEnabled: true,
  erosionEnabled: true,
  riversEnabled: true,
  octaves: 4,
  frequency: 0.011,
  lacunarity: 2.05,
  persistence: 0.48,
  amplitude: 1.5,
  scale: 1.0,
  cliffAngle: 88,
  mapRotation: 0,
  cliffSharpness: 0.0,
  warpStrength: 28,
  minHeight: -48,
  maxHeight: 96,
  seaLevel: 0,
  sandBiomesEnabled: true,
  sandCoverage: 14,
  cliffStyle: 'dirt',
  profilePoints: DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]),
});

// Dedicated FastNoiseLite samplers for each stage of the 10-part pipeline
const fnlWarp = new FastNoiseLite(WORLD_SEED ^ 0x13579bdf);
const fnlContinent = new FastNoiseLite(WORLD_SEED ^ 0x2468ace0);
const fnlDetail = new FastNoiseLite(WORLD_SEED ^ 0x5bd1e995);
const fnlRidge = new FastNoiseLite(WORLD_SEED ^ 0x9e3779b9);
const fnlTectonic = new FastNoiseLite(WORLD_SEED ^ 0x7f4a7c15);
const fnlTemp = new FastNoiseLite(WORLD_SEED ^ 0x3c6ef372);
const fnlMoisture = new FastNoiseLite(WORLD_SEED ^ 0xa54ff53a);
const fnlVoronoi = new FastNoiseLite(WORLD_SEED ^ 0x61c88647);
const fnlIsland = new FastNoiseLite(WORLD_SEED ^ 0x85ebca6b);
const fnlRiverMain = new FastNoiseLite(WORLD_SEED ^ 0xc2b2ae35);
const fnlRiverTrib = new FastNoiseLite(WORLD_SEED ^ 0x27d4eb2f);
const fnlCaveWormA = new FastNoiseLite(WORLD_SEED ^ 0x165667b1);
const fnlCaveWormB = new FastNoiseLite(WORLD_SEED ^ 0xd3a2646c);
const fnlCaveChamber = new FastNoiseLite(WORLD_SEED ^ 0x94d049bb);

// Legacy Perlin samplers kept strictly for optional 'perlin' mode
const perlinProfileSampler = createPerlin2D(WORLD_SEED);
const perlinDetailSampler = createPerlin2D((WORLD_SEED ^ 0x5bd1e995) | 0);
const perlinCoastSampler = createPerlin2D((WORLD_SEED ^ 0x27d4eb2f) | 0);
const perlinBiomeSampler = createPerlin2D((WORLD_SEED ^ 0x94d049bb) | 0);

function configureNoiseSamplers(seed, cfg) {
  const s = seed | 0;
  fnlWarp.setSeed(s ^ 0x13579bdf).setFrequency(0.0042).setFractalOctaves(2).setFractalLacunarity(2.0).setFractalGain(0.5).setDomainWarpAmp(cfg.warpStrength || 28);
  fnlContinent.setSeed(s ^ 0x2468ace0).setNoiseType('OpenSimplex2').setFractalType('FBm').setFrequency(0.0022).setFractalOctaves(4).setFractalLacunarity(2.05).setFractalGain(0.48);
  fnlDetail.setSeed(s ^ 0x5bd1e995).setNoiseType('OpenSimplex2').setFractalType('FBm').setFrequency(cfg.frequency || 0.011).setFractalOctaves(Math.max(1, Math.min(6, cfg.octaves || 4))).setFractalLacunarity(cfg.lacunarity || 2.05).setFractalGain(cfg.persistence || 0.48);
  fnlRidge.setSeed(s ^ 0x9e3779b9).setNoiseType('OpenSimplex2').setFractalType('Ridged').setFrequency(0.0068).setFractalOctaves(4).setFractalLacunarity(2.15).setFractalGain(0.52).setFractalWeightedStrength(0.65);
  fnlTectonic.setSeed(s ^ 0x7f4a7c15).setNoiseType('OpenSimplex2').setFractalType('FBm').setFrequency(0.0028).setFractalOctaves(3).setFractalLacunarity(2.0).setFractalGain(0.5);
  fnlTemp.setSeed(s ^ 0x3c6ef372).setNoiseType('OpenSimplex2').setFractalType('FBm').setFrequency(0.0017).setFractalOctaves(3).setFractalLacunarity(2.0).setFractalGain(0.48);
  fnlMoisture.setSeed(s ^ 0xa54ff53a).setNoiseType('OpenSimplex2').setFractalType('FBm').setFrequency(0.0019).setFractalOctaves(3).setFractalLacunarity(2.0).setFractalGain(0.5);
  fnlVoronoi.setSeed(s ^ 0x61c88647).setNoiseType('Cellular').setFrequency(0.0044).setCellularJitter(0.88);
  fnlIsland.setSeed(s ^ 0x85ebca6b).setNoiseType('OpenSimplex2').setFractalType('FBm').setFrequency(0.0115).setFractalOctaves(3).setFractalLacunarity(2.05).setFractalGain(0.5);
  fnlRiverMain.setSeed(s ^ 0xc2b2ae35).setNoiseType('OpenSimplex2').setFractalType('FBm').setFrequency(0.0027).setFractalOctaves(2).setFractalLacunarity(2.0).setFractalGain(0.42);
  fnlRiverTrib.setSeed(s ^ 0x27d4eb2f).setNoiseType('OpenSimplex2').setFractalType('FBm').setFrequency(0.0058).setFractalOctaves(2).setFractalLacunarity(2.0).setFractalGain(0.45);
  fnlCaveWormA.setSeed(s ^ 0x165667b1).setNoiseType('OpenSimplex2').setFractalType('FBm').setFrequency(0.029).setFractalOctaves(2).setFractalLacunarity(2.0).setFractalGain(0.5);
  fnlCaveWormB.setSeed(s ^ 0xd3a2646c).setNoiseType('OpenSimplex2').setFractalType('FBm').setFrequency(0.029).setFractalOctaves(2).setFractalLacunarity(2.0).setFractalGain(0.5);
  fnlCaveChamber.setSeed(s ^ 0x94d049bb).setNoiseType('OpenSimplex2').setFractalType('FBm').setFrequency(0.021).setFractalOctaves(3).setFractalLacunarity(2.05).setFractalGain(0.5);
}

let activeConfig = {
  ...DEFAULT_TERRAIN_CONFIG,
  profilePoints: DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]),
};
let activeRotCos = 1;
let activeRotSin = 0;
let terrainConfigVersion = 1;
configureNoiseSamplers(WORLD_SEED, activeConfig);

function smooth(t) {
  return t * t * (3 - 2 * t);
}

function hash(x, z) {
  const n = Math.sin(x * 127.1 + z * 311.7 + 19.19) * 43758.5453;
  return n - Math.floor(n);
}

function cellHash(cx, cz, salt) {
  let h = Math.imul(cx, 374761393) ^ Math.imul(cz, 668265263) ^ Math.imul(salt, 2147483647) ^ (activeConfig.seed | 0);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x, z) {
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

function fbm2(x, z) {
  return noise(x, z) * 0.65 + noise(x * 2.03 + 17.1, z * 2.03 - 9.4) * 0.35;
}

function ridgedNoise(x, z) {
  return 1 - Math.abs(noise(x, z) * 2 - 1);
}

// Reusable scratch objects (zero GC per sample)
const _warpOut = { x: 0, z: 0 };
const _riverWarp = { x: 0, z: 0 };
const _voronoiOut = { cellId: 0, cx: 0, cz: 0, f1: 0, f2: 0, edge: 0, cellValue: 0 };

// Direct-mapped 65536-slot typed-array cache for O(1) hydrology + biome lookups.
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
const cWfDrop = new Uint8Array(CACHE_SIZE);
const cWfTop = new Int16Array(CACHE_SIZE);
const cWfBase = new Int16Array(CACHE_SIZE);
cH.fill(-32768);

export function clearTerrainCache() {
  cH.fill(-32768);
}

function profilePointsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) return false;
  }
  return true;
}

function sanitizeTerrainConfig(raw = {}) {
  const rawMode = raw.mode;
  const mode = rawMode === 'classic' ? 'classic' : rawMode === 'perlin' ? 'perlin' : 'normal';
  const seed = Number.isFinite(Number(raw.seed)) ? (Math.round(Number(raw.seed)) | 0) : DEFAULT_TERRAIN_CONFIG.seed;
  const heightmapEnabled = mode === 'normal' ? Boolean(raw.heightmapEnabled === true) : raw.heightmapEnabled !== false;
  const perlinEnabled = raw.perlinEnabled !== false;
  const cavesEnabled = raw.cavesEnabled !== false;
  const erosionEnabled = raw.erosionEnabled !== false;
  const riversEnabled = raw.riversEnabled !== false;
  const octaves = Math.max(1, Math.min(6, Math.round(Number(raw.octaves) || DEFAULT_TERRAIN_CONFIG.octaves)));
  const frequency = Math.max(0.004, Math.min(0.06, Number.isFinite(Number(raw.frequency)) ? Number(raw.frequency) : DEFAULT_TERRAIN_CONFIG.frequency));
  const lacunarity = Math.max(1.2, Math.min(3.5, Number.isFinite(Number(raw.lacunarity)) ? Number(raw.lacunarity) : DEFAULT_TERRAIN_CONFIG.lacunarity));
  const persistence = Math.max(0.2, Math.min(0.85, Number.isFinite(Number(raw.persistence)) ? Number(raw.persistence) : DEFAULT_TERRAIN_CONFIG.persistence));
  const amplitude = Math.max(0, Math.min(16, Number.isFinite(Number(raw.amplitude)) ? Number(raw.amplitude) : DEFAULT_TERRAIN_CONFIG.amplitude));
  const scale = Math.max(0.25, Math.min(4.0, Number.isFinite(Number(raw.scale)) ? Number(raw.scale) : DEFAULT_TERRAIN_CONFIG.scale));
  const cliffAngle = Math.max(1, Math.min(90, Number.isFinite(Number(raw.cliffAngle)) ? Math.round(Number(raw.cliffAngle)) : DEFAULT_TERRAIN_CONFIG.cliffAngle));
  const mapRotation = ((Math.round(Number.isFinite(Number(raw.mapRotation)) ? Number(raw.mapRotation) : DEFAULT_TERRAIN_CONFIG.mapRotation) % 360) + 360) % 360;
  const cliffSharpness = Math.max(0, Math.min(0.45, Number.isFinite(Number(raw.cliffSharpness)) ? Number(raw.cliffSharpness) : DEFAULT_TERRAIN_CONFIG.cliffSharpness));
  const warpStrength = Math.max(0, Math.min(64, Number.isFinite(Number(raw.warpStrength)) ? Number(raw.warpStrength) : DEFAULT_TERRAIN_CONFIG.warpStrength));
  const minHeight = Math.max(-64, Math.min(-8, Number.isFinite(Number(raw.minHeight)) ? Math.round(Number(raw.minHeight)) : DEFAULT_TERRAIN_CONFIG.minHeight));
  const maxHeight = Math.max(Math.max(minHeight + 16, 24), Math.min(128, Number.isFinite(Number(raw.maxHeight)) ? Math.round(Number(raw.maxHeight)) : DEFAULT_TERRAIN_CONFIG.maxHeight));
  const seaLevel = mode === 'classic'
    ? CLASSIC_SEA_LEVEL
    : (Number.isFinite(Number(raw.seaLevel)) ? Math.max(minHeight + 2, Math.min(maxHeight - 8, Math.round(Number(raw.seaLevel)))) : DEFAULT_TERRAIN_CONFIG.seaLevel);
  const sandBiomesEnabled = raw.sandBiomesEnabled !== false;
  const sandCoverage = Math.max(0, Math.min(0.65, Number.isFinite(Number(raw.sandCoverage)) ? Number(raw.sandCoverage) : DEFAULT_TERRAIN_CONFIG.sandCoverage));
  const cliffStyle = raw.cliffStyle === 'stone' ? 'stone' : 'dirt';
  const profilePoints = sanitizeProfilePoints(raw.profilePoints);
  return {
    mode,
    seed,
    heightmapEnabled,
    perlinEnabled,
    cavesEnabled,
    erosionEnabled,
    riversEnabled,
    octaves,
    frequency,
    lacunarity,
    persistence,
    amplitude,
    scale,
    cliffAngle,
    mapRotation,
    cliffSharpness,
    warpStrength,
    minHeight,
    maxHeight,
    seaLevel,
    sandBiomesEnabled,
    sandCoverage,
    cliffStyle,
    profilePoints,
  };
}

export function getTerrainConfig() {
  return {
    ...activeConfig,
    profilePoints: activeConfig.profilePoints.map(([x, y]) => [x, y]),
  };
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
    merged.mode !== activeConfig.mode ||
    merged.seed !== activeConfig.seed ||
    merged.heightmapEnabled !== activeConfig.heightmapEnabled ||
    merged.perlinEnabled !== activeConfig.perlinEnabled ||
    merged.cavesEnabled !== activeConfig.cavesEnabled ||
    merged.erosionEnabled !== activeConfig.erosionEnabled ||
    merged.riversEnabled !== activeConfig.riversEnabled ||
    merged.octaves !== activeConfig.octaves ||
    merged.frequency !== activeConfig.frequency ||
    merged.lacunarity !== activeConfig.lacunarity ||
    merged.persistence !== activeConfig.persistence ||
    merged.amplitude !== activeConfig.amplitude ||
    merged.scale !== activeConfig.scale ||
    merged.cliffAngle !== activeConfig.cliffAngle ||
    merged.mapRotation !== activeConfig.mapRotation ||
    merged.cliffSharpness !== activeConfig.cliffSharpness ||
    merged.warpStrength !== activeConfig.warpStrength ||
    merged.minHeight !== activeConfig.minHeight ||
    merged.maxHeight !== activeConfig.maxHeight ||
    merged.seaLevel !== activeConfig.seaLevel ||
    merged.sandBiomesEnabled !== activeConfig.sandBiomesEnabled ||
    merged.sandCoverage !== activeConfig.sandCoverage ||
    merged.cliffStyle !== activeConfig.cliffStyle ||
    !profilePointsEqual(merged.profilePoints, activeConfig.profilePoints);
  activeConfig = merged;
  const rotRad = (merged.mapRotation * Math.PI) / 180;
  activeRotCos = Math.cos(rotRad);
  activeRotSin = Math.sin(rotRad);
  configureNoiseSamplers(merged.seed, merged);
  perlinProfileSampler.setSeed(merged.seed);
  perlinDetailSampler.setSeed((merged.seed ^ 0x5bd1e995) | 0);
  perlinCoastSampler.setSeed((merged.seed ^ 0x27d4eb2f) | 0);
  perlinBiomeSampler.setSeed((merged.seed ^ 0x94d049bb) | 0);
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

// ---------- Normal Procedural World Pipeline (10 Stages, NO Heightmap) ----------

function stretchClimate01(n) {
  return clamp01(0.5 + n * 0.85);
}

/**
 * Sample Temperature & Moisture climate maps combining Domain-Warped OpenSimplex2 FBM
 * with Voronoi cell region anchoring so biomes form cohesive natural regions.
 */
export function sampleClimate(x, z) {
  const invScale = 1 / activeConfig.scale;
  const bx = x * invScale;
  const bz = z * invScale;
  const sx = activeRotCos * bx - activeRotSin * bz;
  const sz = activeRotSin * bx + activeRotCos * bz;

  fnlWarp.domainWarp2D(sx, sz, _warpOut, 2);
  const wx = _warpOut.x;
  const wz = _warpOut.z;

  const vor = fnlVoronoi.getVoronoi2D(wx, wz, _voronoiOut);
  const contTemp = stretchClimate01(fnlTemp.getNoise2D(wx, wz));
  const contMoist = stretchClimate01(fnlMoisture.getNoise2D(wx + 240, wz - 180));
  const cellTemp = stretchClimate01(fnlTemp.getNoise2D(vor.cx, vor.cz));
  const cellMoist = stretchClimate01(fnlMoisture.getNoise2D(vor.cx + 240, vor.cz - 180));

  const temp = clamp01(lerp(contTemp, cellTemp, 0.56));
  const moisture = clamp01(lerp(contMoist, cellMoist, 0.56));
  return {
    temp,
    moisture,
    cellId: vor.cellId,
    edge: vor.edge,
    f1: vor.f1,
    wx,
    wz,
  };
}

/**
 * Sample the River Network (trunk rivers + branching tributaries) with downhill flow vector.
 */
export function sampleRiverNetwork(x, z, wx, wz, distSpawn, seaLevel = 0) {
  if (!activeConfig.riversEnabled || distSpawn < 44) {
    return { isRiver: false, mask: 0, depth: 0, flowX: 0, flowZ: 0 };
  }

  // Domain-warp river coordinates strongly for organic meandering river valleys
  fnlWarp.domainWarp2D(wx * 1.15 + 320, wz * 1.15 - 260, _riverWarp, 2);
  const rx = _riverWarp.x;
  const rz = _riverWarp.z;

  const nMain = fnlRiverMain.getNoise2D(rx, rz);
  const mainDist = Math.abs(nMain);
  const mainHalfW = 0.046;

  const nTrib = fnlRiverTrib.getNoise2D(rx - 410, rz + 510);
  const tribDist = Math.abs(nTrib);
  const tribHalfW = 0.032;

  const mainMask = 1 - smoothstep(mainHalfW * 0.35, mainHalfW * 1.85, mainDist);
  const tribMask = (1 - smoothstep(tribHalfW * 0.30, tribHalfW * 1.65, tribDist)) * 0.72;
  const spawnFade = smoothstep(44, 78, distSpawn);
  const mask = Math.max(mainMask, tribMask) * spawnFade;

  if (mask <= 0.01) {
    return { isRiver: false, mask: 0, depth: 0, flowX: 0, flowZ: 0 };
  }

  const useMain = mainMask >= tribMask;
  const eps = 2.5;
  let gx, gz;
  if (useMain) {
    gx = fnlRiverMain.getNoise2D(rx + eps, rz) - fnlRiverMain.getNoise2D(rx - eps, rz);
    gz = fnlRiverMain.getNoise2D(rx, rz + eps) - fnlRiverMain.getNoise2D(rx, rz - eps);
  } else {
    gx = fnlRiverTrib.getNoise2D(rx - 410 + eps, rz + 510) - fnlRiverTrib.getNoise2D(rx - 410 - eps, rz + 510);
    gz = fnlRiverTrib.getNoise2D(rx - 410, rz + 510 + eps) - fnlRiverTrib.getNoise2D(rx - 410, rz + 510 - eps);
  }
  const tx = -gz;
  const tz = gx;
  const tLen = Math.hypot(tx, tz) || 1;
  const depth = (useMain ? 3.8 : 2.6) * mask;
  const isRiver = (useMain ? mainDist < mainHalfW * 1.05 : tribDist < tribHalfW * 0.95) && spawnFade > 0.35;

  return {
    isRiver,
    mask,
    depth,
    flowX: tx / tLen,
    flowZ: tz / tLen,
  };
}

/**
 * Evaluate continuous raw terrain elevation + biome drivers at world (sx, sz)
 * (used both by column generation and analytical hydraulic erosion gradient probes).
 */
function sampleNormalRawFields(wx, wz, rawX, rawZ) {
  const distSpawn = Math.hypot(rawX, rawZ);

  // Continentalness (OpenSimplex2 FBM with domain warp)
  const contN = fnlContinent.getNoise2D(wx, wz);
  const cont01 = clamp01(0.5 + contN * 0.85);

  // Archipelago / Ocean threshold: ocean stays rare (~4-7%), islands sit inside sea zones (~8-11%)
  const seaZone = 1 - smoothstep(0.18, 0.31, cont01);
  const islandN = fnlIsland.getNoise2D(wx - 170, wz + 290);
  const vor = fnlVoronoi.getVoronoi2D(wx * 1.45, wz * 1.45, _voronoiOut);
  const islandVorShape = 1 - smoothstep(0.24, 0.70, vor.f1);
  const islandField = clamp01(0.5 + islandN * 0.72) * 0.52 + islandVorShape * 0.48;
  const islandLift = smoothstep(0.36, 0.64, islandField);

  // Ridged Multifractal mountain spines + Voronoi tectonic uplift
  const ridgeRaw = fnlRidge.getNoise2D01(wx, wz);
  const tectonicRaw = clamp01(0.5 + fnlTectonic.getNoise2D(wx + 530, wz - 310) * 0.95);
  const spawnKeepCalm = smoothstep(54, 128, distSpawn);
  const mountainPotential = clamp01((tectonicRaw * 0.58 + ridgeRaw * 0.42) * spawnKeepCalm * (1 - seaZone * 0.92));
  const mtnMask = smoothstep(0.51, 0.76, mountainPotential);

  // Multi-octave rolling terrain FBM (smooth natural terrain — NO heightmap stepping!)
  const detailN = fnlDetail.getNoise2D(wx, wz);

  // Base land elevation (gentle natural rolling plains/meadows/forests centered around +2..+6)
  let landElev = 2.6 + detailN * 3.8 + (tectonicRaw - 0.45) * 3.2;

  // Dramatic Ridged Multifractal mountains rising naturally up to +32..+54
  const alpineHeight = Math.pow(mtnMask, 1.35) * (20 + ridgeRaw * 30 + Math.max(0, detailN) * 5.0);
  landElev += alpineHeight;

  // Sea bed & rising coastal islands
  const oceanDepth = -9.5 + detailN * 3.5 + (islandField - 0.36) * 2.2;
  const islandElev = 1.8 + Math.pow(islandLift, 1.2) * 6.8 + detailN * 1.6;
  const seaZoneElev = lerp(oceanDepth, islandElev, smoothstep(0.36, 0.48, islandField));

  const elev = lerp(landElev, seaZoneElev, seaZone * smoothstep(38, 92, distSpawn));
  return {
    elev,
    cont01,
    seaZone,
    islandField,
    islandLift,
    ridgeRaw,
    tectonicRaw,
    mtnMask,
    detailN,
    distSpawn,
    cellId: vor.cellId,
    cellCx: vor.cx,
    cellCz: vor.cz,
  };
}

function classifyNormalBiome(fields, climate, finalH, seaLevel, isRiver) {
  const { distSpawn, seaZone, islandField, mtnMask } = fields;

  // Guaranteed spawn clearing in the Plains biome
  if (distSpawn < 32) return BIOME_ID.PLAIN;

  // Archipelago zone -> Deep Ocean (rare) or Sandy/Emerald Island (normal)
  if (seaZone > 0.36 && finalH < seaLevel + 8) {
    if (finalH < seaLevel && !isRiver) return BIOME_ID.OCEAN;
    if (islandField > 0.38 || seaZone > 0.55) return BIOME_ID.ISLAND;
  }

  // Dramatic ridged alpine Mountain ranges (unrare)
  if (mtnMask > 0.18 && finalH >= seaLevel + 7) {
    return BIOME_ID.MOUNTAIN;
  }
  if (mtnMask > 0.34) {
    return BIOME_ID.MOUNTAIN;
  }

  // Inland climate classification (Voronoi + Temperature/Moisture Maps)
  const { temp, moisture } = climate;
  if (temp < 0.16) return BIOME_ID.SNOW;        // Uncommon
  if (temp > 0.72 && moisture < 0.45) return BIOME_ID.SAND; // Uncommon
  if (moisture >= 0.48) return BIOME_ID.FOREST; // Common (largest biome)
  if (moisture >= 0.21) return BIOME_ID.MEADOW; // Normal
  return BIOME_ID.PLAIN;                        // Spawn / temperate plains
}

function selectNormalSurfaceCode(biomeId, h, seaLevel, slope, isRiver, distSpawn, temp) {
  const isUnderWater = h < seaLevel;
  if (isUnderWater) {
    if (biomeId === BIOME_ID.SNOW && h === seaLevel - 1 && temp < 0.24) return CODE_ICE;
    if (isRiver && slope > 1.2) return CODE_GRAVEL;
    return CODE_SAND;
  }
  if (biomeId === BIOME_ID.OCEAN) return CODE_SAND;
  if (biomeId === BIOME_ID.ISLAND) {
    if (h <= seaLevel + 1) return CODE_SAND;
    return CODE_ISLAND_GRASS;
  }
  if (biomeId === BIOME_ID.SAND) return CODE_SAND;
  if (biomeId === BIOME_ID.SNOW) {
    if (slope > 2.1) return CODE_ALPINE_STONE;
    return CODE_SNOW;
  }
  if (biomeId === BIOME_ID.MOUNTAIN) {
    if (h >= seaLevel + 24) return CODE_SNOW;
    if (slope > 1.35 || h >= seaLevel + 15) return CODE_ALPINE_STONE;
    if (h >= seaLevel + 11 && temp < 0.42) return CODE_SNOW;
    return CODE_GRASS;
  }
  if (biomeId === BIOME_ID.FOREST) return CODE_FOREST_GRASS;
  if (biomeId === BIOME_ID.MEADOW) return CODE_MEADOW_GRASS;
  // Riverbank sand fringe only very low next to rivers far from spawn
  if (isRiver && h === seaLevel && distSpawn > 48) return CODE_SAND;
  return CODE_GRASS;
}

function computeNormalHydrology(x, z) {
  const cfg = activeConfig;
  const seaLevel = cfg.seaLevel;
  const invScale = 1 / cfg.scale;
  const bx = x * invScale;
  const bz = z * invScale;
  const sx = activeRotCos * bx - activeRotSin * bz;
  const sz = activeRotSin * bx + activeRotCos * bz;

  // 1-3. FastNoiseLite + OpenSimplex2 + Domain Warping
  fnlWarp.domainWarp2D(sx, sz, _warpOut, 2);
  const wx = _warpOut.x;
  const wz = _warpOut.z;

  // 4-6. FBM + Ridged Multifractal + Voronoi + Island shaping
  const fields = sampleNormalRawFields(wx, wz, x, z);

  // 7. Temperature & Moisture Maps (Voronoi-anchored + warped OpenSimplex2)
  const vor = fnlVoronoi.getVoronoi2D(wx, wz, _voronoiOut);
  const contTemp = stretchClimate01(fnlTemp.getNoise2D(wx, wz));
  const contMoist = stretchClimate01(fnlMoisture.getNoise2D(wx + 240, wz - 180));
  const cellTemp = stretchClimate01(fnlTemp.getNoise2D(vor.cx, vor.cz));
  const cellMoist = stretchClimate01(fnlMoisture.getNoise2D(vor.cx + 240, vor.cz - 180));
  const baseTemp = clamp01(lerp(contTemp, cellTemp, 0.56));
  const moisture = clamp01(lerp(contMoist, cellMoist, 0.56));

  let elevF = fields.elev;

  // 9. Hydraulic Erosion (analytical slope incision & valley deposition)
  let slope = 0;
  if (cfg.erosionEnabled) {
    const eps = 3.0;
    const eX = sampleNormalRawFields(wx + eps, wz, x + eps, z).elev;
    const eZ = sampleNormalRawFields(wx, wz + eps, x, z + eps).elev;
    const gx = (eX - elevF) / eps;
    const gz = (eZ - elevF) / eps;
    slope = Math.hypot(gx, gz);
    if (fields.distSpawn > 36) {
      const eroDelta = computeAnalyticalErosionDelta(elevF, gx, gz, moisture, fields.mtnMask, seaLevel);
      elevF += eroDelta * (1 - fields.seaZone * 0.85);
    }
  }

  // Optional desert dune ripples inside sandy hot/dry zones
  const isWarmDry = baseTemp > 0.72 && moisture < 0.45 && fields.mtnMask < 0.22 && fields.seaZone < 0.35;
  if (isWarmDry && fields.distSpawn > 36) {
    const duneWave = openSimplex2D(cfg.seed ^ 0x55aa33, wx * 0.045, wz * 0.016);
    elevF += Math.abs(duneWave) * 2.4 - 0.6;
  }

  // 10. River Network Generation (multi-scale trunk + tributary flow network)
  let flowX = 0;
  let flowZ = 0;
  let isRiver = false;
  if (cfg.riversEnabled && fields.seaZone < 0.52) {
    const riv = sampleRiverNetwork(x, z, wx, wz, fields.distSpawn, seaLevel);
    if (riv.mask > 0.01) {
      const mtnCarveDamp = 1 - smoothstep(0.45, 0.85, fields.mtnMask) * 0.85;
      const bankTarget = seaLevel - riv.depth;
      const riverElev = lerp(elevF, Math.min(elevF - riv.depth * 0.55, bankTarget), riv.mask * mtnCarveDamp);
      elevF = lerp(elevF, riverElev, clamp01(riv.mask * 1.15));
      if (riv.isRiver && elevF < seaLevel + 0.3) {
        isRiver = true;
        flowX = riv.flowX;
        flowZ = riv.flowZ;
      }
    }
  }

  // Keep immediate spawn plain open, calm, dry, and guaranteed walkable (+2 clearing)
  if (fields.distSpawn < 32) {
    const safeBlend = 1 - smoothstep(12, 32, fields.distSpawn);
    const innerPad = 1 - smoothstep(7, 13, fields.distSpawn);
    const gentleSpawn = lerp(seaLevel + 1.85 + fields.detailN * 0.9, seaLevel + 2.0, innerPad);
    elevF = lerp(elevF, gentleSpawn, safeBlend);
    if (fields.distSpawn < 20 && elevF < seaLevel + 1.0) elevF = seaLevel + 1.0;
    isRiver = false;
  }

  // Optional mild terrace sharpening only when explicitly requested
  if (cfg.cliffSharpness > 0.005) {
    elevF = softTerrace(elevF, 1.0, cfg.cliffSharpness);
  }

  const h = Math.max(cfg.minHeight, Math.min(cfg.maxHeight, Math.floor(elevF + 0.5)));

  // Elevation lapse rate cools high peaks naturally
  const temp = clamp01(baseTemp - Math.max(0, h - seaLevel - 8) * 0.014);

  let waterTop = NO_WATER_TOP;
  let waterBase = NO_WATER_TOP;
  let waterKind = WATER_KIND.NONE;
  if (h < seaLevel) {
    waterTop = seaLevel;
    waterBase = h + 1;
    if (isRiver && fields.seaZone < 0.45) {
      waterKind = WATER_KIND.RIVER;
    } else if (fields.seaZone > 0.30) {
      waterKind = WATER_KIND.OCEAN;
    } else {
      waterKind = WATER_KIND.LAKE;
    }
  } else {
    isRiver = false;
  }

  const climate = { temp, moisture };
  const biomeId = classifyNormalBiome(fields, climate, h, seaLevel, isRiver);
  const surfaceCode = selectNormalSurfaceCode(biomeId, h, seaLevel, slope, isRiver, fields.distSpawn, temp);
  const isSand = surfaceCode === CODE_SAND;

  let mtnKind = MOUNTAIN_KIND.NONE;
  if (biomeId === BIOME_ID.MOUNTAIN) {
    if (fields.ridgeRaw > 0.72) mtnKind = MOUNTAIN_KIND.SHARP_PEAK;
    else if (fields.tectonicRaw > 0.78) mtnKind = MOUNTAIN_KIND.MASSIVE_RANGE;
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
    moisture,
    isRiver,
    flowX: isRiver ? flowX : 0,
    flowZ: isRiver ? flowZ : 0,
    wfDrop: 0,
    wfTop: NO_WATER_TOP,
    wfBase: NO_WATER_TOP,
    ridge: fields.ridgeRaw,
    slope,
  };
}

// ---------- 8. 3D Density Fields (Underground Caves & Overhangs) ----------

/**
 * Sample the true 3D cave/underground density field at voxel (x, y, z).
 * Positive values = solid rock; negative values = carved cave air.
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number | null} [surfaceH]
 */
export function caveDensityAt(x, y, z, surfaceH = null) {
  if (!activeConfig.cavesEnabled || activeConfig.mode === 'classic') return 1.0;
  const h = surfaceH !== null ? surfaceH : height(x, z);
  const minY = activeConfig.minHeight;
  const seaLevel = activeConfig.seaLevel;

  // Solid bedrock barrier near world floor
  if (y <= minY + 3) return 1.0;
  // Never carve directly above surface
  if (y > h) return -1.0;
  // Protect immediate spawn clearing from collapsing into pits
  const distSpawn = Math.hypot(x, z);
  if (distSpawn < 24 && y > h - 7) return 1.0;
  // Prevent carving directly beneath ocean/river water beds (keeps water contained)
  if (h < seaLevel && y >= h - 3) return 1.0;

  const invScale = 1 / activeConfig.scale;
  const sx = x * invScale;
  const sz = z * invScale;

  // 3D spaghetti tunnel intersection: air where BOTH OpenSimplex2 3D fields are near 0
  const wa = fnlCaveWormA.getNoise3D(sx, y * 1.15, sz);
  const wb = fnlCaveWormB.getNoise3D(sx + 190, y * 1.15 - 120, sz + 310);
  const tunnelDist = wa * wa + wb * wb;

  // 3D cavern chamber noise (wider underground halls deep below surface)
  const chamberN = fnlCaveChamber.getNoise3D(sx * 0.9, y * 1.25, sz * 0.9);
  const depth = h - y;
  const deepMask = smoothstep(4, 14, depth);
  const mouthMask = h >= seaLevel + 3 && distSpawn > 36 ? smoothstep(26, 48, distSpawn) : 0;

  // Tunnel radius widens deeper underground and occasionally opens on hillsides/mountains
  const tunnelRadiusSq = lerp(0.011 * mouthMask, 0.026, deepMask);
  const tunnelDensity = tunnelDist - tunnelRadiusSq;

  // Large cavern pockets strictly underground (depth >= 7) — air where 3D FBM exceeds threshold
  const chamberDensity = depth >= 7
    ? 0.34 - chamberN + 0.14 * (1 - deepMask)
    : 1.0;

  return Math.min(tunnelDensity, chamberDensity);
}

/**
 * Boolean check: is voxel (x, y, z) carved out as an underground cave or cave mouth?
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number | null} [surfaceH]
 */
export function isCaveAt(x, y, z, surfaceH = null) {
  return caveDensityAt(x, y, z, surfaceH) < 0;
}

/**
 * Fast coarse probe checking if a column likely has an exposed surface cave entrance (depth 0..5).
 */
export function hasExposedCaveInColumn(x, z, h) {
  if (!activeConfig.cavesEnabled || activeConfig.mode === 'classic') return false;
  if (h < activeConfig.seaLevel + 3) return false;
  if (Math.hypot(x, z) < 36) return false;
  for (let dy = 0; dy <= 3; dy++) {
    if (caveDensityAt(x, h - dy, z, h) < 0) return true;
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
 * Deterministic biome prop/tree anchor lookup for column (x, z).
 * Returns null or `{ kind, height, variant }` for voxel trees, pines, cacti, and wildflowers.
 */
export function sampleBiomePropAnchor(x, z) {
  if (activeConfig.mode !== 'normal') return null;
  const distSpawn = Math.hypot(x, z);
  if (distSpawn < 11) return null;

  const info = hydrologyAt(x, z);
  if (info.waterTop !== NO_WATER_TOP && info.h < info.waterTop) return null;

  const s = activeConfig.seed | 0;
  const r = hashFloat01(s ^ 0x517cc1b7, x, z);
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
    if (info.surfaceCode === CODE_SNOW && r < 0.014) {
      return { kind: 'spruce_tree', baseY: info.h + 1, trunkH: 5 + Math.floor(v * 3), variant: v };
    }
  } else if (b === BIOME_ID.SAND) {
    if (info.surfaceCode === CODE_SAND && r < 0.008) {
      return { kind: 'cactus', baseY: info.h + 1, trunkH: 2 + Math.floor(v * 2), variant: v };
    }
  } else if (b === BIOME_ID.ISLAND) {
    if (info.surfaceCode === CODE_ISLAND_GRASS && r < 0.022) {
      return { kind: 'palm_tree', baseY: info.h + 1, trunkH: 4 + Math.floor(v * 2), variant: v };
    }
  } else if (b === BIOME_ID.MEADOW) {
    if (r < 0.075) {
      const fKinds = ['flower_yellow', 'flower_red', 'flower_blue', 'flower_white'];
      return { kind: fKinds[Math.floor(v * 4) & 3], baseY: info.h + 1, trunkH: 1, variant: v };
    }
    if (r > 0.9965) {
      return { kind: 'oak_tree', baseY: info.h + 1, trunkH: 4, variant: v };
    }
  } else if (b === BIOME_ID.PLAIN) {
    if (distSpawn > 18 && r < 0.0038) {
      return { kind: 'oak_tree', baseY: info.h + 1, trunkH: 4 + Math.floor(v * 2), variant: v };
    }
    if (r > 0.978) {
      return { kind: v > 0.5 ? 'flower_yellow' : 'flower_white', baseY: info.h + 1, trunkH: 1, variant: v };
    }
  }
  return null;
}

/**
 * Emit all voxel blocks `(x, y, z, blockCode)` for a chunk's biome flora/trees
 * (including neighbors overlapping into chunk `[x0..x0+ch-1, z0..z0+ch-1]`).
 */
export function collectChunkBiomeProps(cx, cz, ch = 16, onBlock) {
  if (activeConfig.mode !== 'normal') return 0;
  const x0 = cx * ch;
  const z0 = cz * ch;
  const pad = 3;
  let emitted = 0;

  const emitInChunk = (wx, wy, wz, code) => {
    if (wx < x0 || wx >= x0 + ch || wz < z0 || wz >= z0 + ch) return;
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

// ---------- Legacy Helpers (perlin & classic modes) ----------

export function perlinSample01(x, z) {
  const invScale = 1 / activeConfig.scale;
  const bx = x * invScale;
  const bz = z * invScale;
  const sx = activeRotCos * bx - activeRotSin * bz;
  const sz = activeRotSin * bx + activeRotCos * bz;
  if (activeConfig.mode === 'normal') {
    return fnlDetail.getNoise2D01(sx, sz);
  }
  return perlinDetailSampler.noise01(sx * activeConfig.frequency, sz * activeConfig.frequency);
}

export function fbmSample01(x, z, octaves = activeConfig.octaves) {
  const invScale = 1 / activeConfig.scale;
  const bx = x * invScale;
  const bz = z * invScale;
  const sx = activeRotCos * bx - activeRotSin * bz;
  const sz = activeRotSin * bx + activeRotCos * bz;
  if (activeConfig.mode === 'normal') {
    return fnlDetail.getNoise2D01(sx, sz);
  }
  return perlinDetailSampler.fbm01(
    sx,
    sz,
    octaves,
    activeConfig.frequency,
    activeConfig.lacunarity,
    activeConfig.persistence
  );
}

function sampleProfileNoise01(sx, sz, cfg) {
  const warpAmt = cfg.warpStrength;
  const warpX = warpAmt > 0
    ? (perlinCoastSampler.noise01(sx * 0.011 + 14.3, sz * 0.011 - 22.7) - 0.5) * warpAmt
    : 0;
  const warpZ = warpAmt > 0
    ? (perlinCoastSampler.noise01(sx * 0.011 - 31.1, sz * 0.011 + 9.5) - 0.5) * warpAmt
    : 0;
  return perlinProfileSampler.fbm01(sx + warpX, sz + warpZ, 2, 0.0135, 2.0, 0.32);
}

function sampleSandBiome01(sx, sz) {
  const warpX = (perlinCoastSampler.noise01(sx * 0.015 - 19.2, sz * 0.015 + 7.4) - 0.5) * 14;
  const warpZ = (perlinCoastSampler.noise01(sx * 0.015 + 27.8, sz * 0.015 - 13.6) - 0.5) * 14;
  return perlinBiomeSampler.fbm01(sx + warpX, sz + warpZ, 2, 0.012, 2.0, 0.35);
}

export function defaultHeightAt(x, z) {
  if (!activeConfig.heightmapEnabled) {
    return activeConfig.seaLevel + 1;
  }
  const invScale = 1 / activeConfig.scale;
  const bx = x * invScale;
  const bz = z * invScale;
  const sx = activeRotCos * bx - activeRotSin * bz;
  const sz = activeRotSin * bx + activeRotCos * bz;
  const profileNoise = sampleProfileNoise01(sx, sz, activeConfig);
  return activeConfig.seaLevel + evaluateHeightProfile(profileNoise, activeConfig.profilePoints, activeConfig.cliffAngle);
}

/**
 * Sample a 1D cross-section slice across world X at fixed Z for live Developer Mode graphing.
 */
export function sampleTerrainSlice(startX, z, count = 96, step = 2) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const wx = Math.round(startX + i * step);
    const wz = Math.round(z);
    const info = hydrologyAt(wx, wz);
    const detailN = fbmSample01(wx, wz, activeConfig.octaves);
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
      detail: detailN,
    });
  }
  return out;
}

/**
 * Sample a 2D biome map grid centered at (centerX, centerZ) for live Developer Mode preview.
 */
export function sampleBiomeMap(centerX = 0, centerZ = 0, size = 64, step = 10) {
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

const MTN_CELL_SIZE = 260;
const MTN_SPAWN_CLEARANCE = 110;
const MTN_CELL_SPAWN_CHANCE = 0.44;

const ARCH_THRESHOLDS = {
  sharpPeak: 0.31,
  rounded: 0.54,
  flatTop: 0.74,
  jagged: 0.97,
};

function getMountainCellInfo(cx, cz) {
  const spawnRoll = cellHash(cx, cz, 11);
  if (spawnRoll > MTN_CELL_SPAWN_CHANCE) return null;

  const mx = (cx + 0.24 + cellHash(cx, cz, 23) * 0.52) * MTN_CELL_SIZE;
  const mz = (cz + 0.24 + cellHash(cx, cz, 37) * 0.52) * MTN_CELL_SIZE;
  if (Math.hypot(mx, mz) < MTN_SPAWN_CLEARANCE + 50) return null;

  const typeRoll = cellHash(cx, cz, 53);
  const sizeRoll = cellHash(cx, cz, 71);
  const hRoll = cellHash(cx, cz, 89);
  const ang = cellHash(cx, cz, 107) * Math.PI * 2;

  let kind = MOUNTAIN_KIND.SHARP_PEAK;
  let radius = 44;
  let maxBoost = 36;
  let aspect = 1.0;

  if (typeRoll < ARCH_THRESHOLDS.sharpPeak) {
    kind = MOUNTAIN_KIND.SHARP_PEAK;
    radius = 40 + sizeRoll * 14;
    maxBoost = 30 + hRoll * 18;
    aspect = 1.0 + cellHash(cx, cz, 127) * 0.25;
  } else if (typeRoll < ARCH_THRESHOLDS.rounded) {
    kind = MOUNTAIN_KIND.ROUNDED;
    radius = 42 + sizeRoll * 15;
    maxBoost = 19 + hRoll * 13;
    aspect = 1.0 + cellHash(cx, cz, 127) * 0.28;
  } else if (typeRoll < ARCH_THRESHOLDS.flatTop) {
    kind = MOUNTAIN_KIND.FLAT_TOP;
    radius = 40 + sizeRoll * 13;
    maxBoost = 22 + hRoll * 15;
    aspect = 1.05 + cellHash(cx, cz, 127) * 0.30;
  } else if (typeRoll < ARCH_THRESHOLDS.jagged) {
    kind = MOUNTAIN_KIND.JAGGED;
    radius = 42 + sizeRoll * 14;
    maxBoost = 34 + hRoll * 18;
    aspect = 1.15 + cellHash(cx, cz, 127) * 0.35;
  } else {
    kind = MOUNTAIN_KIND.MASSIVE_RANGE;
    radius = 74 + sizeRoll * 22;
    maxBoost = 56 + hRoll * 16;
    aspect = 2.05 + cellHash(cx, cz, 127) * 0.55;
  }

  return {
    mx,
    mz,
    kind,
    radius,
    maxBoost,
    aspect,
    cosA: Math.cos(ang),
    sinA: Math.sin(ang),
    seed: cellHash(cx, cz, 149) * 1000,
  };
}

function evalMountainShape(info, x, z) {
  const dx = x - info.mx;
  const dz = z - info.mz;
  const rx = dx * info.cosA + dz * info.sinA;
  const rz = -dx * info.sinA + dz * info.cosA;

  const warpX = (noise(x * 0.022 + info.seed, z * 0.022 - info.seed * 0.7) - 0.5) * (info.kind === MOUNTAIN_KIND.MASSIVE_RANGE ? 22 : 12);
  const warpZ = (noise(x * 0.022 - info.seed * 0.5, z * 0.022 + info.seed * 1.1) - 0.5) * (info.kind === MOUNTAIN_KIND.MASSIVE_RANGE ? 22 : 12);

  const nx = (rx + warpX) / (info.radius * info.aspect);
  const nz = (rz + warpZ) / info.radius;
  const d = Math.hypot(nx, nz);
  if (d >= 1.0) return 0;

  const falloff = 1 - d;

  if (info.kind === MOUNTAIN_KIND.SHARP_PEAK) {
    const cone = Math.pow(falloff, 1.45);
    const ribAngle = Math.atan2(rz + warpZ, rx + warpX);
    const ribs = 0.86 + 0.14 * Math.sin(ribAngle * 5.0 + info.seed);
    const ridgeBoost = 0.80 + 0.28 * ridgedNoise(x * 0.045 + info.seed, z * 0.045 - info.seed);
    return info.maxBoost * cone * ribs * ridgeBoost;
  }

  if (info.kind === MOUNTAIN_KIND.ROUNDED) {
    const dome = 0.5 * (1 + Math.cos(Math.PI * d));
    const swell = 0.90 + 0.14 * noise(x * 0.032 - info.seed, z * 0.032 + info.seed);
    return info.maxBoost * Math.pow(dome, 0.95) * swell;
  }

  if (info.kind === MOUNTAIN_KIND.FLAT_TOP) {
    const cliff = smoothstep(0.96, 0.44, d);
    const terraced = Math.floor(cliff * 6.5) / 6.5;
    const flank = cliff * 0.72 + terraced * 0.28;
    const topFlat = smoothstep(0.50, 0.26, d);
    const micro = (noise(x * 0.075 + info.seed, z * 0.075 - info.seed) - 0.5) * 1.1;
    const plateauShape = flank * (1 - topFlat) + topFlat;
    return info.maxBoost * plateauShape + micro * topFlat;
  }

  if (info.kind === MOUNTAIN_KIND.JAGGED) {
    const base = Math.pow(falloff, 1.15);
    const r1 = ridgedNoise(x * 0.042 + info.seed, z * 0.042 - info.seed);
    const r2 = ridgedNoise(x * 0.095 - info.seed * 0.6, z * 0.095 + info.seed * 0.8);
    const crags = Math.pow(r1 * 0.68 + r2 * 0.32, 1.25);
    return info.maxBoost * base * (0.42 + 0.82 * crags);
  }

  const spineEnv = smoothstep(1.0, 0.20, d);
  const crossRidge = Math.pow(Math.max(0, 1 - Math.abs(nz) * 1.25), 1.35);
  const alongWave = 0.72 + 0.34 * Math.sin(nx * 5.2 + info.seed);
  const alpineA = ridgedNoise(x * 0.026 + info.seed, z * 0.026 - info.seed);
  const alpineB = ridgedNoise(x * 0.068 - info.seed * 0.6, z * 0.068 + info.seed * 0.8);
  const detailRidge = alpineA * 0.68 + alpineB * 0.32;
  return info.maxBoost * spineEnv * (0.38 + 0.62 * crossRidge * alongWave) * (0.55 + 0.55 * detailRidge);
}

function sampleMountains(x, z, distSpawn) {
  if (distSpawn < MTN_SPAWN_CLEARANCE) return { boost: 0, kind: MOUNTAIN_KIND.NONE };

  const ccx = Math.floor(x / MTN_CELL_SIZE);
  const ccz = Math.floor(z / MTN_CELL_SIZE);
  let bestBoost = 0;
  let bestKind = MOUNTAIN_KIND.NONE;

  for (let ox = -1; ox <= 1; ox++) {
    for (let oz = -1; oz <= 1; oz++) {
      const mtn = getMountainCellInfo(ccx + ox, ccz + oz);
      if (!mtn) continue;
      const maxR = mtn.radius * mtn.aspect + 24;
      const dx = x - mtn.mx;
      const dz = z - mtn.mz;
      if (dx * dx + dz * dz > maxR * maxR) continue;
      const boost = evalMountainShape(mtn, x, z);
      if (boost > bestBoost) {
        bestBoost = boost;
        bestKind = mtn.kind;
      }
    }
  }

  if (bestBoost <= 0.15) return { boost: 0, kind: MOUNTAIN_KIND.NONE };
  const spawnFade = smoothstep(MTN_SPAWN_CLEARANCE, MTN_SPAWN_CLEARANCE + 36, distSpawn);
  return { boost: bestBoost * spawnFade, kind: spawnFade > 0.05 ? bestKind : MOUNTAIN_KIND.NONE };
}

function softTerrace(val, stepH, sharpness) {
  const scaled = val / stepH;
  const f = Math.floor(scaled);
  const frac = scaled - f;
  const s = smoothstep(0.5 - sharpness, 0.5 + sharpness, frac);
  return (f + s) * stepH;
}

function computeBaseTerrainElev(x, z) {
  const distSpawn = Math.hypot(x, z);
  const spawnWarp = (noise(x * 0.055 + 41, z * 0.055 - 29) - 0.5) * 8.0;
  const effDistSpawn = Math.max(0, distSpawn + spawnWarp);

  const macro = noise(x * 0.0085 + 120, z * 0.0085 - 70);
  const terraceField = noise(x * 0.021 - 45, z * 0.021 + 90);
  const edgeDetail = noise(x * 0.068 + 30, z * 0.068 - 20);

  const rawOffset = (macro - 0.45) * 4.4 + (terraceField - 0.48) * 3.0 + (edgeDetail - 0.5) * 0.7;
  const stepped = softTerrace(rawOffset, 1.85, 0.24);
  let plainElev = 64.55 + stepped * 0.85;

  plainElev = Math.max(CLASSIC_SEA_LEVEL - 2 + 0.08, Math.min(CLASSIC_SEA_LEVEL + 4 + 0.92, plainElev));

  const spawnFlatten = 1 - smoothstep(14, 30, effDistSpawn);
  plainElev = plainElev * (1 - spawnFlatten * 0.76) + (CLASSIC_SEA_LEVEL + 0.65) * (spawnFlatten * 0.76);
  if (distSpawn < 22 && plainElev < CLASSIC_SEA_LEVEL + 0.2) plainElev = CLASSIC_SEA_LEVEL + 0.2;

  const mtn = sampleMountains(x, z, distSpawn);
  return {
    elevF: plainElev + mtn.boost,
    mtnBoost: mtn.boost,
    mtnKind: mtn.kind,
    distSpawn,
    effDistSpawn,
    detail: edgeDetail,
    rolling: terraceField,
  };
}

function computeHydrology(x, z) {
  const base = computeBaseTerrainElev(x, z);
  let elevF = base.elevF;
  const { mtnBoost, mtnKind, distSpawn, effDistSpawn, rolling, detail } = base;

  const spawnKeepDry = smoothstep(24, 42, effDistSpawn);
  const mtnMask = clamp01(mtnBoost / 8.0);

  let waterTop = NO_WATER_TOP;
  let waterKind = WATER_KIND.NONE;
  let flowX = 0;
  let flowZ = 0;
  let wfTop = NO_WATER_TOP;
  let wfBase = NO_WATER_TOP;
  let wfDrop = 0;

  const oceanSuppress = smoothstep(220, 350, distSpawn);
  if (oceanSuppress > 0 && mtnBoost < 12) {
    const continentNoise = fbm2(x * 0.0019 + 540, z * 0.0019 - 410);
    if (continentNoise < 0.275) {
      const depthMask = smoothstep(0.275, 0.145, continentNoise) * oceanSuppress * (1 - mtnMask * 0.8);
      const islandNoise = fbm2(x * 0.018 - 190, z * 0.018 + 270);
      const islandDetail = noise(x * 0.055 + 11, z * 0.055 - 37);
      const islandLift = smoothstep(0.58, 0.76, islandNoise) * (16 + islandDetail * 7);
      const rawBed = 49 + (rolling - 0.5) * 4.5 + (detail - 0.5) * 1.4 + islandLift;
      const tieredBed = softTerrace(rawBed, 1.5, 0.25);
      elevF = elevF * (1 - depthMask) + Math.max(46, Math.min(76, tieredBed)) * depthMask;
      if (depthMask > 0.22 && Math.floor(elevF) < CLASSIC_SEA_LEVEL) {
        waterTop = CLASSIC_SEA_LEVEL;
        waterKind = WATER_KIND.OCEAN;
      }
    }
  }

  const lakeAllow = spawnKeepDry * (1 - mtnMask);
  if (lakeAllow > 0.01) {
    const lakeField = fbm2(x * 0.0095 - 240, z * 0.0095 + 330);
    if (lakeField < 0.208) {
      const lakeMask = smoothstep(0.208, 0.125, lakeField) * lakeAllow;
      const steppedMask = softTerrace(lakeMask * 4.0, 1.0, 0.26) / 4.0;
      const lakeBed = 58.2 + (1 - steppedMask) * 5.8 + (detail - 0.5) * 0.9;
      elevF = elevF * (1 - lakeMask) + Math.min(elevF, lakeBed) * lakeMask;
      if (lakeMask > 0.14 && Math.floor(elevF) < CLASSIC_SEA_LEVEL) {
        waterTop = CLASSIC_SEA_LEVEL;
        waterKind = WATER_KIND.LAKE;
      }
    }
  }

  const riverAllow = smoothstep(42, 72, distSpawn) * (1 - mtnMask * 0.92);
  if (riverAllow > 0.01) {
    const warpX = (noise(x * 0.008 + 12, z * 0.008 - 19) - 0.5) * 26;
    const warpZ = (noise(x * 0.008 - 31, z * 0.008 + 44) - 0.5) * 26;
    const wx = x + warpX;
    const wz = z + warpZ;
    const rScale = 0.0056;
    const rVal = noise(wx * rScale + 75, wz * rScale - 140) * 2 - 1;
    const rDist = Math.abs(rVal);
    const channelW = 0.0305;
    if (rDist < channelW * 2.2) {
      const normD = rDist / (channelW * 2.2);
      const depthCurve = Math.pow(Math.max(0, 1 - normD), 0.78);
      const shelfLevel = softTerrace(depthCurve * 5.0, 1.0, 0.25);
      const targetRiverY = (CLASSIC_SEA_LEVEL + 0.35) - shelfLevel * 1.02 + (detail - 0.5) * 0.35;
      const carve = smoothstep(channelW * 2.2, channelW * 0.75, rDist) * riverAllow;
      elevF = elevF * (1 - carve) + Math.min(elevF, targetRiverY) * carve;
      if (Math.floor(elevF) < CLASSIC_SEA_LEVEL && waterKind === WATER_KIND.NONE) {
        waterTop = CLASSIC_SEA_LEVEL;
        waterKind = WATER_KIND.RIVER;
        const eps = 2;
        const gX = noise((wx + eps) * rScale + 75, wz * rScale - 140) - noise((wx - eps) * rScale + 75, wz * rScale - 140);
        const gZ = noise(wx * rScale + 75, (wz + eps) * rScale - 140) - noise(wx * rScale + 75, (wz - eps) * rScale - 140);
        const tx = -gZ;
        const tz = gX;
        const tLen = Math.hypot(tx, tz) || 1;
        flowX = tx / tLen;
        flowZ = tz / tLen;
      }
    }
  }

  if (waterKind === WATER_KIND.NONE && mtnKind === MOUNTAIN_KIND.NONE) {
    elevF = Math.max(CLASSIC_SEA_LEVEL - 2 + 0.05, Math.min(CLASSIC_SEA_LEVEL + 4 + 0.90, elevF));
    if (distSpawn < 22 && elevF < CLASSIC_SEA_LEVEL + 0.1) elevF = CLASSIC_SEA_LEVEL + 0.1;
  }

  let h = Math.max(44, Math.min(126, Math.floor(elevF)));

  if (
    waterKind === WATER_KIND.NONE &&
    mtnBoost >= 14 &&
    h >= CLASSIC_SEA_LEVEL + 14 &&
    mtnKind !== MOUNTAIN_KIND.ROUNDED
  ) {
    const wfZone = noise(x * 0.036 + 412, z * 0.036 - 318);
    const wfStripe = Math.abs(noise(x * 0.13 - 77, z * 0.13 + 55) - 0.5);
    if (wfZone > 0.72 && wfStripe < 0.055) {
      const nE = Math.floor(computeBaseTerrainElev(x + 3, z).elevF);
      const nW = Math.floor(computeBaseTerrainElev(x - 3, z).elevF);
      const nS = Math.floor(computeBaseTerrainElev(x, z + 3).elevF);
      const nN = Math.floor(computeBaseTerrainElev(x, z - 3).elevF);
      const minNb = Math.min(nE, nW, nS, nN);
      const drop = h - minNb;
      if (drop >= 5) {
        wfTop = h;
        wfBase = Math.max(CLASSIC_SEA_LEVEL, Math.min(minNb + 1, h - 5));
        wfDrop = Math.max(0, wfTop - wfBase);
        waterTop = wfTop;
        h = Math.max(CLASSIC_SEA_LEVEL - 1, wfBase - 1);
        waterKind = WATER_KIND.WATERFALL;
        if (minNb === nE) { flowX = 1; flowZ = 0; }
        else if (minNb === nW) { flowX = -1; flowZ = 0; }
        else if (minNb === nS) { flowX = 0; flowZ = 1; }
        else { flowX = 0; flowZ = -1; }
      }
    }
  }

  if (waterKind !== WATER_KIND.WATERFALL && waterTop !== NO_WATER_TOP && h >= waterTop) {
    waterTop = NO_WATER_TOP;
    waterKind = WATER_KIND.NONE;
    flowX = 0;
    flowZ = 0;
  }

  const isSand =
    distSpawn >= 20 &&
    mtnKind === MOUNTAIN_KIND.NONE &&
    waterTop !== NO_WATER_TOP &&
    waterKind !== WATER_KIND.WATERFALL &&
    h < waterTop;

  const waterBase = waterTop !== NO_WATER_TOP ? h + 1 : NO_WATER_TOP;

  return {
    h,
    waterTop,
    waterBase,
    kind: waterKind,
    mountainKind: mtnKind,
    isSand,
    biomeId: waterKind === WATER_KIND.OCEAN ? BIOME_ID.OCEAN : mtnKind !== MOUNTAIN_KIND.NONE ? BIOME_ID.MOUNTAIN : isSand ? BIOME_ID.SAND : BIOME_ID.PLAIN,
    surfaceCode: isSand ? CODE_SAND : CODE_GRASS,
    temp: 0.5,
    moisture: 0.5,
    isRiver: waterKind === WATER_KIND.RIVER,
    flowX,
    flowZ,
    wfDrop,
    wfTop,
    wfBase,
  };
}

function computePerlinHydrology(x, z) {
  const cfg = activeConfig;
  const seaLevel = cfg.seaLevel;
  const hmOn = cfg.heightmapEnabled !== false;
  const perlinOn = cfg.perlinEnabled !== false;
  const invScale = 1 / cfg.scale;
  const bx = x * invScale;
  const bz = z * invScale;
  const sx = activeRotCos * bx - activeRotSin * bz;
  const sz = activeRotSin * bx + activeRotCos * bz;

  let defaultH = seaLevel + 1;
  let steepSlopeMask = 0;
  if (hmOn) {
    const profileNoise = sampleProfileNoise01(sx, sz, cfg);
    defaultH = seaLevel + evaluateHeightProfile(profileNoise, cfg.profilePoints, cfg.cliffAngle);

    if (perlinOn && cfg.profilePoints.length >= 2) {
      const hLo = evaluateHeightProfile(clamp01(profileNoise - 0.018), cfg.profilePoints, cfg.cliffAngle);
      const hHi = evaluateHeightProfile(clamp01(profileNoise + 0.018), cfg.profilePoints, cfg.cliffAngle);
      steepSlopeMask = clamp01((Math.abs(hHi - hLo) - 0.8) / 2.6);
    }
  }

  let perlinOffset = 0;
  if (perlinOn) {
    const detailN = perlinDetailSampler.fbm01(
      sx,
      sz,
      cfg.octaves,
      cfg.frequency,
      cfg.lacunarity,
      cfg.persistence
    );
    if (hmOn) {
      const cliffDamp = 1 - steepSlopeMask * 0.88;
      const waterDamp = defaultH < seaLevel ? 0.50 : 1.0;
      perlinOffset = (detailN - 0.5) * cfg.amplitude * cliffDamp * waterDamp;
    } else {
      perlinOffset = (detailN - 0.5) * (cfg.amplitude * 2.2);
    }
  }

  let elevF = (hmOn ? defaultH : seaLevel + 1) + perlinOffset;
  if (!hmOn && !perlinOn) elevF = seaLevel + 1;

  if (cfg.cliffSharpness > 0.005) {
    elevF = softTerrace(elevF, 1.0, cfg.cliffSharpness);
  }

  const distSpawn = Math.hypot(x, z);
  if (distSpawn < 7 && elevF < seaLevel + 1.0) {
    const safeBlend = 1 - smoothstep(3, 7, distSpawn);
    elevF = Math.max(elevF, elevF * (1 - safeBlend) + (seaLevel + 1.0) * safeBlend);
  }

  const h = Math.max(cfg.minHeight, Math.min(cfg.maxHeight, Math.floor(elevF + 0.5)));

  let waterTop = NO_WATER_TOP;
  let waterBase = NO_WATER_TOP;
  let waterKind = WATER_KIND.NONE;
  if (h < seaLevel) {
    waterTop = seaLevel;
    waterBase = h + 1;
    waterKind = WATER_KIND.LAKE;
  }

  let isSand = waterTop !== NO_WATER_TOP && h < waterTop;
  if (!isSand && cfg.sandBiomesEnabled && cfg.sandCoverage > 0.005 && distSpawn >= 56) {
    const biomeVal = sampleSandBiome01(sx, sz);
    const threshold = 0.84 - cfg.sandCoverage * 0.65;
    const spawnFade = smoothstep(56, 76, distSpawn);
    if (biomeVal * spawnFade > threshold) isSand = true;
  }

  return {
    h,
    waterTop,
    waterBase,
    kind: waterKind,
    mountainKind: MOUNTAIN_KIND.NONE,
    isSand,
    biomeId: waterKind === WATER_KIND.LAKE ? BIOME_ID.OCEAN : isSand ? BIOME_ID.SAND : BIOME_ID.PLAIN,
    surfaceCode: isSand ? CODE_SAND : CODE_GRASS,
    temp: 0.5,
    moisture: 0.5,
    isRiver: false,
    flowX: 0,
    flowZ: 0,
    wfDrop: 0,
    wfTop: NO_WATER_TOP,
    wfBase: NO_WATER_TOP,
  };
}

function computeTerrainColumn(x, z) {
  if (activeConfig.mode === 'classic') return computeHydrology(x, z);
  if (activeConfig.mode === 'perlin') return computePerlinHydrology(x, z);
  return computeNormalHydrology(x, z);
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
  cBiomeId[slot] = res.biomeId ?? BIOME_ID.PLAIN;
  cSurfaceCode[slot] = res.surfaceCode ?? (res.isSand ? CODE_SAND : CODE_GRASS);
  cTempU8[slot] = Math.max(0, Math.min(255, Math.round((res.temp ?? 0.5) * 255)));
  cMoistU8[slot] = Math.max(0, Math.min(255, Math.round((res.moisture ?? 0.5) * 255)));
  cIsRiver[slot] = res.isRiver ? 1 : 0;
  cFlowX[slot] = Math.max(-100, Math.min(100, Math.round(res.flowX * 100)));
  cFlowZ[slot] = Math.max(-100, Math.min(100, Math.round(res.flowZ * 100)));
  cWfDrop[slot] = Math.min(255, res.wfDrop | 0);
  cWfTop[slot] = res.wfTop;
  cWfBase[slot] = res.wfBase;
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
      wfDrop: cWfDrop[slot],
      wfTop: cWfTop[slot],
      wfBase: cWfBase[slot],
    };
  }
  return fillCache(ix, iz, slot);
}

/**
 * Solid ground top integer Y for column (x, z).
 */
function height(x, z) {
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
 * (In legacy classic/perlin modes returns 'sand' or 'grass'.)
 */
function biome(x, z, _h) {
  const info = hydrologyAt(x, z);
  if (activeConfig.mode === 'normal') {
    return BIOME_NAME[info.biomeId] || 'plain';
  }
  return info.isSand ? 'sand' : 'grass';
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
 * Subsurface block code helper shared between terrain worker & main thread block().
 */
export function terrainBlockCodeAt(x, y, z) {
  if (y < activeConfig.minHeight) return 0;
  const info = hydrologyAt(x, z);
  if (y > info.h) return 0;
  if (activeConfig.mode === 'normal' && isCaveAt(x, y, z, info.h)) return 0;
  if (y === info.h) return info.surfaceCode;
  if (activeConfig.mode === 'normal') {
    if (info.biomeId === BIOME_ID.SAND) return y > info.h - 4 ? CODE_SAND : y > info.h - 10 ? CODE_SANDSTONE : CODE_STONE;
    if (info.biomeId === BIOME_ID.MOUNTAIN && (info.h >= activeConfig.seaLevel + 14 || info.surfaceCode === CODE_ALPINE_STONE)) {
      return y === info.h - 1 && info.surfaceCode === CODE_SNOW ? CODE_ALPINE_STONE : CODE_ALPINE_STONE;
    }
    if (info.waterTop !== NO_WATER_TOP && info.h < info.waterTop) {
      return y >= info.h - 1 ? CODE_SAND : CODE_STONE;
    }
    if (y > info.h - 4) return CODE_DIRT;
    return CODE_STONE;
  }
  if (info.isSand) {
    if (info.waterTop !== NO_WATER_TOP && info.h < info.waterTop) {
      const depth = info.waterTop - info.h;
      if (depth >= 9 && y < info.h) return CODE_STONE;
      return y >= info.h - 1 ? CODE_SAND : CODE_STONE;
    }
    if (y === info.h) return CODE_SAND;
  }
  return y > info.h - 4 ? CODE_DIRT : CODE_STONE;
}

/**
 * O(1) analytic static water query at voxel (x, y, z).
 */
export function staticWaterAt(x, y, z) {
  const info = hydrologyAt(x, z);
  if (info.waterTop === NO_WATER_TOP) return null;
  if (y > info.waterTop || y <= info.h) return null;
  if (y < info.waterBase) return null;
  const falling = info.kind === WATER_KIND.WATERFALL && info.wfDrop >= 2 && y >= info.wfBase && y < info.wfTop;
  return {
    level: 0,
    falling,
    static: true,
    topY: info.waterTop,
    kind: info.kind,
    flowX: info.flowX,
    flowZ: info.flowZ,
  };
}

export { hash, smooth, noise, height, biome };
