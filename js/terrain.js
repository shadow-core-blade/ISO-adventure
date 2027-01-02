// Single-Biome Dry Rolling Plains Procedural Terrain Engine.
// Pure, DOM-free, zero-allocation cached math shared identically by main thread,
// terrain Web Workers, developer map visualizers, and unit tests.
//
// Features:
//   - Single active biome: Plains (all other biomes disabled)
//   - Water level reference = 0 (SEA_LEVEL = 0); all natural rivers, lakes, and oceans removed
//   - Default base terrain height = 1 (DEFAULT_BASE_HEIGHT = 1), flat spawn pad at h = 1
//   - Smooth rolling organic hills (max 1-block neighbor steps, zero cliffs/walls)
//   - Zero mountains, zero caves/overhangs, zero trees/flowers/cacti, zero natural water
//   - Ultra-fast minimal noise evaluation & O(1) 65536-slot typed-array cache

import {
  FastNoiseLite,
  computeAnalyticalErosionDelta,
  smoothstep,
  lerp,
} from './fastnoise.js';
import { BLOCK_TYPE_CODE } from './items.js';

export const WORLD_SEED = 191943758;
export const SEA_LEVEL = 0;
export const DEFAULT_BASE_HEIGHT = 1;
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
  plain: 'active',
  forest: 'removed',
  sand: 'removed',
  snow: 'removed',
  meadow: 'removed',
  mountain: 'removed',
  ocean: 'removed',
  island: 'removed',
});

export const BIOME_SCALE_SPEC = Object.freeze({
  macroMin: 1200,
  macroMax: 1800,
  sandMin: 800,
  sandMax: 1200,
  snowMin: 360,
  snowMax: 800,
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

export const DEFAULT_TERRAIN_CONFIG = Object.freeze({
  seed: WORLD_SEED,
  cavesEnabled: false,
  erosionEnabled: true,
  riversEnabled: false,
  octaves: 3,
  frequency: 0.0085,
  lacunarity: 2.02,
  persistence: 0.46,
  amplitude: 1.0,
  scale: 1.0,
  warpStrength: 28,
  minHeight: -48,
  maxHeight: 96,
  seaLevel: 0,
  cliffStyle: 'dirt',
});

// Minimal dedicated FastNoiseLite samplers for crisp, ultra-fast dry Plains world generation
const fnlWarp = new FastNoiseLite(WORLD_SEED ^ 0x13579bdf);
const fnlHills = new FastNoiseLite(WORLD_SEED ^ 0x41a7e2c9);
const fnlDetail = new FastNoiseLite(WORLD_SEED ^ 0x5bd1e995);

// Spawn clearing: flat, calm, dry Plains pad at h = 1 blending seamlessly into rolling hills
const SPAWN_CALM_INNER = 10;
const SPAWN_CALM_OUTER = 28;

function configureNoiseSamplers(seed, cfg) {
  const s = seed | 0;

  // Gentle organic warp for natural curves on rolling hills
  fnlWarp
    .setSeed(s ^ 0x13579bdf)
    .setFrequency(0.0032)
    .setFractalOctaves(2)
    .setFractalLacunarity(2.0)
    .setFractalGain(0.5)
    .setDomainWarpAmp(cfg.warpStrength ?? 28);

  // Broad rolling plains hills (graceful wide curves, gentle terraces)
  fnlHills
    .setSeed(s ^ 0x41a7e2c9)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(0.0062)
    .setFractalOctaves(2)
    .setFractalLacunarity(2.0)
    .setFractalGain(0.45);

  // Subtle surface undulation detail
  fnlDetail
    .setSeed(s ^ 0x5bd1e995)
    .setNoiseType('OpenSimplex2')
    .setFractalType('FBm')
    .setFrequency(cfg.frequency || 0.0085)
    .setFractalOctaves(Math.max(1, Math.min(4, cfg.octaves || 3)))
    .setFractalLacunarity(cfg.lacunarity || 2.02)
    .setFractalGain(cfg.persistence || 0.46);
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

// Reusable scratch object (zero GC per sample)
const _warpOut = { x: 0, z: 0 };

// Direct-mapped 65536-slot typed-array cache for O(1) column lookups
const CACHE_SIZE = 65536;
const CACHE_MASK = CACHE_SIZE - 1;
const cX = new Int32Array(CACHE_SIZE);
const cZ = new Int32Array(CACHE_SIZE);
const cH = new Int16Array(CACHE_SIZE);
cH.fill(-32768);

export function clearTerrainCache() {
  cH.fill(-32768);
}

function sanitizeTerrainConfig(raw = {}) {
  const seed = Number.isFinite(Number(raw.seed)) ? (Math.round(Number(raw.seed)) | 0) : DEFAULT_TERRAIN_CONFIG.seed;
  // Caves and natural spawned water (rivers, lakes, oceans) are completely removed
  const cavesEnabled = false;
  const riversEnabled = false;
  const erosionEnabled = raw.erosionEnabled !== false;
  const octaves = Math.max(1, Math.min(4, Math.round(Number(raw.octaves) || DEFAULT_TERRAIN_CONFIG.octaves)));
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

// ---------- Temperate Plains Climate Stub ----------

/**
 * Sample normalized temperate climate fields (fixed temperate Plains world).
 */
export function sampleClimate(x, z) {
  return {
    temp: 0.5,
    moisture: 0.42,
    cellId: 0,
    edge: 1,
    f1: 0,
    wx: x,
    wz: z,
  };
}

// ---------- Natural Water (Completely Removed) ----------

/**
 * Natural river, lake, and ocean generation is disabled.
 */
export function sampleRiverNetwork(_x, _z, _wx, _wz, _distSpawn) {
  return { isRiver: false, mask: 0, depth: 0, flowX: 0, flowZ: 0 };
}

// ---------- Zero-Allocation Core Column Generator (Dry Plains Only) ----------

function computeTerrainHeight(x, z) {
  const cfg = activeConfig;
  const seaLevel = cfg.seaLevel; // default 0
  const baseHeight = seaLevel + DEFAULT_BASE_HEIGHT; // default 1
  const invScale = 1 / cfg.scale;
  const sx = x * invScale;
  const sz = z * invScale;
  const ampScale = cfg.amplitude || 1.0;

  const distSq = x * x + z * z;
  const distSpawn = distSq > 0 ? Math.sqrt(distSq) : 0;

  // 1. Single gentle domain warp for organic curved hills
  fnlWarp.domainWarp2D(sx, sz, _warpOut, 1);
  const wx = _warpOut.x;
  const wz = _warpOut.z;

  // 2. Smooth rolling Plains elevation anchored cleanly on default height = 1
  //    Broad open plains plateaus stay crisp and flat at h = 1; gentle knolls rise smoothly to h = 2..5
  const hillN = fnlHills.getNoise2D(wx, wz);
  const detailN = fnlDetail.getNoise2D(wx, wz);
  const hillRise = Math.max(0, hillN + 0.12);
  const smoothKnoll = smoothstep(0.0, 0.78, hillRise) * 3.4;
  const subtleRipple = detailN * 0.52;
  let elevF = baseHeight + (smoothKnoll + subtleRipple) * ampScale;

  // 3. Gentle analytical hydraulic erosion (silky valleys, no cliffs)
  if (cfg.erosionEnabled && distSpawn > SPAWN_CALM_OUTER) {
    const eps = 4.0;
    const hX = fnlHills.getNoise2D(wx + eps, wz) - hillN;
    const hZ = fnlHills.getNoise2D(wx, wz + eps) - hillN;
    const dX = fnlDetail.getNoise2D(wx + eps, wz) - detailN;
    const dZ = fnlDetail.getNoise2D(wx, wz + eps) - detailN;
    const gx = ((hX * 1.9 + dX * 0.7) * ampScale) / eps;
    const gz = ((hZ * 1.9 + dZ * 0.7) * ampScale) / eps;
    const eroDelta = computeAnalyticalErosionDelta(elevF, gx, gz, 0.42, 0, seaLevel);
    elevF += eroDelta * 0.45;
  }

  // 4. Flat, dry, crisp spawn clearing right around (0, 0) at exact default height = 1
  if (distSpawn < SPAWN_CALM_OUTER) {
    const safeBlend = 1 - smoothstep(SPAWN_CALM_INNER, SPAWN_CALM_OUTER, distSpawn);
    elevF = lerp(elevF, baseHeight, safeBlend);
  }

  // Enforce dry plains floor >= baseHeight (1) everywhere — zero lakes, rivers, or oceans
  if (elevF < baseHeight) {
    elevF = baseHeight;
  }

  return Math.max(cfg.minHeight, Math.min(cfg.maxHeight, Math.floor(elevF + 0.5)));
}

function makeColumnResult(h) {
  return {
    h,
    waterTop: NO_WATER_TOP,
    waterBase: NO_WATER_TOP,
    kind: WATER_KIND.NONE,
    mountainKind: MOUNTAIN_KIND.NONE,
    isSand: false,
    biomeId: BIOME_ID.PLAIN,
    surfaceCode: CODE_GRASS,
    temp: 0.5,
    moisture: 0.42,
    isRiver: false,
    flowX: 0,
    flowZ: 0,
    ridge: 0,
    slope: 0,
    mtnMask: 0,
    wfDrop: 0,
    wfTop: NO_WATER_TOP,
    wfBase: NO_WATER_TOP,
  };
}

// ---------- Caves & Overhangs (Completely Removed) ----------

/**
 * @param {number} _x
 * @param {number} _y
 * @param {number} _z
 * @param {number} _surfaceH
 * @param {number} [_mtnMask]
 */
export function overhangCarveAt(_x, _y, _z, _surfaceH, _mtnMask = 0) {
  return false;
}

/**
 * @param {number} _x
 * @param {number} _y
 * @param {number} _z
 * @param {number | null} [_surfaceH]
 * @param {number | null} [_mtnMask]
 */
export function caveDensityAt(_x, _y, _z, _surfaceH = null, _mtnMask = null) {
  return 1.0;
}

/**
 * @param {number} _x
 * @param {number} _y
 * @param {number} _z
 * @param {number | null} [_surfaceH]
 * @param {number | null} [_mtnMask]
 */
export function isCaveAt(_x, _y, _z, _surfaceH = null, _mtnMask = null) {
  return false;
}

/**
 * @param {number} _x
 * @param {number} _z
 * @param {number} _h
 * @param {number | null} [_mtnMask]
 */
export function hasExposedCaveInColumn(_x, _z, _h, _mtnMask = null) {
  return false;
}

// ---------- Trees, Flowers & Cacti (Completely Removed) ----------

export function sampleBiomePropAnchor(_x, _z) {
  return null;
}

export function collectChunkBiomeProps(_cx, _cz, _ch = 16, _onBlock, _onHaloSolid = null) {
  return 0;
}

// ---------- Visualizers & Cross-Sections ----------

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
    const h = height(wx, wz);
    const detailN = fbmSample01(wx, wz);
    out.push({
      x: wx,
      h,
      waterTop: NO_WATER_TOP,
      isSand: false,
      biomeId: BIOME_ID.PLAIN,
      biomeName: 'plain',
      temp: 0.5,
      moisture: 0.42,
      isRiver: false,
      ridge: 0,
      mtnMask: 0,
      detail: detailN,
    });
  }
  return out;
}

/**
 * Sample a 2D map grid centered at (centerX, centerZ) for testing and Developer Mode preview.
 */
export function sampleBiomeMap(centerX = 0, centerZ = 0, size = 96, step = 125) {
  const half = Math.floor(size / 2);
  const cells = new Array(size * size);
  /** @type {Record<string, number>} */
  const counts = {};
  for (const name of BIOME_NAME) counts[name] = 0;

  for (let gz = 0; gz < size; gz++) {
    const wz = Math.round(centerZ + (gz - half) * step);
    for (let gx = 0; gx < size; gx++) {
      const wx = Math.round(centerX + (gx - half) * step);
      const h = height(wx, wz);
      counts.plain++;
      cells[gz * size + gx] = {
        x: wx,
        z: wz,
        h,
        biomeId: BIOME_ID.PLAIN,
        biomeName: 'plain',
        isRiver: false,
        waterTop: NO_WATER_TOP,
        temp: 0.5,
        moisture: 0.42,
      };
    }
  }
  return { size, step, cells, counts, rivers: 0 };
}

/**
 * Sample a 2D vertical slice (X by Y) for strata preview in Developer Mode.
 */
export function sampleTerrainCrossSection2D(startX, z, cols = 96, stepX = 2, yMin = -28, yMax = 36) {
  const wz = Math.round(z);
  const ySpan = yMax - yMin + 1;
  const columns = new Array(cols);
  const solidMask = new Uint8Array(cols * ySpan);

  for (let gx = 0; gx < cols; gx++) {
    const wx = Math.round(startX + gx * stepX);
    const h = height(wx, wz);
    columns[gx] = {
      x: wx,
      h,
      waterTop: NO_WATER_TOP,
      biomeName: 'plain',
      surfaceCode: CODE_GRASS,
      temp: 0.5,
      moisture: 0.42,
      isRiver: false,
      isSand: false,
      mtnMask: 0,
    };
    const topSolid = Math.min(yMax, h);
    for (let y = yMin; y <= topSolid; y++) {
      solidMask[gx * ySpan + (y - yMin)] = 1;
    }
  }
  return { startX, stepX, z: wz, cols, yMin, yMax, ySpan, columns, solidMask, caveCount: 0, overhangCount: 0 };
}

function fillCache(x, z, slot) {
  const h = computeTerrainHeight(x, z);
  cX[slot] = x;
  cZ[slot] = z;
  cH[slot] = h;
  return h;
}

/**
 * Cached O(1) hydrology + Plains column lookup for integer world coordinates.
 */
export function hydrologyAt(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const slot = ((Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) >>> 0) & CACHE_MASK;
  if (cH[slot] !== -32768 && cX[slot] === ix && cZ[slot] === iz) {
    return makeColumnResult(cH[slot]);
  }
  return makeColumnResult(fillCache(ix, iz, slot));
}

/**
 * Solid ground top integer Y for column (x, z).
 */
export function height(x, z) {
  const cacheable = (x | 0) === x && (z | 0) === z;
  if (cacheable) {
    const slot = ((Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) >>> 0) & CACHE_MASK;
    if (cH[slot] !== -32768 && cX[slot] === x && cZ[slot] === z) return cH[slot];
    return fillCache(x, z, slot);
  }
  return computeTerrainHeight(Math.floor(x), Math.floor(z));
}

/**
 * Biome name helper (always 'plain' while single-biome mode is active).
 */
export function biome(_x, _z, _h) {
  return 'plain';
}

/**
 * Check if a voxel (x, y, z) lies in a submerged underwater sand bed layer.
 * Always false while natural water is removed.
 */
export function isSubmergedSandAt(_x, _y, _z) {
  return false;
}

/**
 * Full 3D subsurface block lookup (dry Plains strata, zero caves/mountains/natural water).
 */
export function terrainBlockCodeAt(x, y, z) {
  if (y < activeConfig.minHeight) return 0;
  const h = height(x, z);
  if (y > h) return 0;
  if (y === h) return CODE_GRASS;
  if (y > h - 4) return CODE_DIRT;
  return CODE_STONE;
}

/**
 * O(1) analytic static water query at voxel (x, y, z).
 * Always null while natural water (rivers, lakes, oceans) is removed.
 */
export function staticWaterAt(_x, _y, _z) {
  return null;
}
