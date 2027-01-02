// Procedural terrain & deterministic hydrology core.
// Pure, DOM-free, zero-allocation cached math shared by main thread, terrain workers, and unit tests.
//
//  - Two selectable terrain generators sharing one cached O(1) contract:
//      1. 'perlin' (DEFAULT): 2D gradient Perlin noise + Multi-Octave FBM +
//         piecewise-linear DefaultHeight(x, z) profile curve anchored at sea level 0
//         with flat basins (-10), meadows (0..+2), crisp cliff plateaus (+5, +25),
//         underwater sand beds, and air below sea level filled with water.
//      2. 'classic': Legacy terraced meadow/mountain/hydrology generator at sea level 64.

import {
  DEFAULT_HEIGHT_PROFILE,
  createPerlin2D,
  evaluateHeightProfile,
  sanitizeProfilePoints,
} from './perlin.js';

export const WORLD_SEED = 191943758;
export const CLASSIC_SEA_LEVEL = 64;
export const SEA_LEVEL = 0;
export const PLAIN_BASE_Y = 0;
export const PLAIN_MIN_Y = -2;
export const PLAIN_MAX_Y = 6;
export const WATER_RARITY = 1.3;

export const DEFAULT_TERRAIN_CONFIG = Object.freeze({
  mode: 'perlin',
  seed: WORLD_SEED,
  heightmapEnabled: true,
  perlinEnabled: true,
  octaves: 2,
  frequency: 0.020,
  lacunarity: 2.0,
  persistence: 0.34,
  amplitude: 1.0,
  scale: 1.0,
  cliffAngle: 72,
  mapRotation: 0,
  cliffSharpness: 0.0,
  warpStrength: 10,
  minHeight: -16,
  maxHeight: 32,
  seaLevel: 0,
  sandBiomesEnabled: true,
  sandCoverage: 0.14,
  cliffStyle: 'dirt',
  profilePoints: DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]),
});

const perlinProfileSampler = createPerlin2D(WORLD_SEED);
const perlinDetailSampler = createPerlin2D((WORLD_SEED ^ 0x5bd1e995) | 0);
const perlinCoastSampler = createPerlin2D((WORLD_SEED ^ 0x27d4eb2f) | 0);
const perlinBiomeSampler = createPerlin2D((WORLD_SEED ^ 0x94d049bb) | 0);

let activeConfig = {
  ...DEFAULT_TERRAIN_CONFIG,
  profilePoints: DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]),
};
let activeRotCos = 1;
let activeRotSin = 0;
let terrainConfigVersion = 1;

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

function hash(x, z) {
  const n = Math.sin(x * 127.1 + z * 311.7 + 19.19) * 43758.5453;
  return n - Math.floor(n);
}

function cellHash(cx, cz, salt) {
  let h = Math.imul(cx, 374761393) ^ Math.imul(cz, 668265263) ^ Math.imul(salt, 2147483647) ^ WORLD_SEED;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

function clamp01(t) {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

function smoothstep(edge0, edge1, x) {
  return smooth(clamp01((x - edge0) / (edge1 - edge0)));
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

// Direct-mapped 65536-slot typed-array cache for O(1) hydrology lookups.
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
  const mode = raw.mode === 'classic' ? 'classic' : 'perlin';
  const seed = Number.isFinite(Number(raw.seed)) ? (Math.round(Number(raw.seed)) | 0) : DEFAULT_TERRAIN_CONFIG.seed;
  const heightmapEnabled = raw.heightmapEnabled !== false;
  const perlinEnabled = raw.perlinEnabled !== false;
  const octaves = Math.max(1, Math.min(6, Math.round(Number(raw.octaves) || DEFAULT_TERRAIN_CONFIG.octaves)));
  const frequency = Math.max(0.005, Math.min(0.06, Number.isFinite(Number(raw.frequency)) ? Number(raw.frequency) : DEFAULT_TERRAIN_CONFIG.frequency));
  const lacunarity = Math.max(1.2, Math.min(3.5, Number.isFinite(Number(raw.lacunarity)) ? Number(raw.lacunarity) : DEFAULT_TERRAIN_CONFIG.lacunarity));
  const persistence = Math.max(0.2, Math.min(0.85, Number.isFinite(Number(raw.persistence)) ? Number(raw.persistence) : DEFAULT_TERRAIN_CONFIG.persistence));
  const amplitude = Math.max(0, Math.min(16, Number.isFinite(Number(raw.amplitude)) ? Number(raw.amplitude) : DEFAULT_TERRAIN_CONFIG.amplitude));
  const scale = Math.max(0.25, Math.min(4.0, Number.isFinite(Number(raw.scale)) ? Number(raw.scale) : DEFAULT_TERRAIN_CONFIG.scale));
  const cliffAngle = Math.max(1, Math.min(90, Number.isFinite(Number(raw.cliffAngle)) ? Math.round(Number(raw.cliffAngle)) : DEFAULT_TERRAIN_CONFIG.cliffAngle));
  const mapRotation = ((Math.round(Number.isFinite(Number(raw.mapRotation)) ? Number(raw.mapRotation) : DEFAULT_TERRAIN_CONFIG.mapRotation) % 360) + 360) % 360;
  const cliffSharpness = Math.max(0, Math.min(0.45, Number.isFinite(Number(raw.cliffSharpness)) ? Number(raw.cliffSharpness) : DEFAULT_TERRAIN_CONFIG.cliffSharpness));
  const warpStrength = Math.max(0, Math.min(48, Number.isFinite(Number(raw.warpStrength)) ? Number(raw.warpStrength) : DEFAULT_TERRAIN_CONFIG.warpStrength));
  const minHeight = Math.max(-64, Math.min(0, Number.isFinite(Number(raw.minHeight)) ? Math.round(Number(raw.minHeight)) : DEFAULT_TERRAIN_CONFIG.minHeight));
  const maxHeight = Math.max(Math.max(minHeight + 8, 6), Math.min(128, Number.isFinite(Number(raw.maxHeight)) ? Math.round(Number(raw.maxHeight)) : DEFAULT_TERRAIN_CONFIG.maxHeight));
  const seaLevel = mode === 'classic'
    ? CLASSIC_SEA_LEVEL
    : (Number.isFinite(Number(raw.seaLevel)) ? Math.max(minHeight + 2, Math.min(maxHeight - 4, Math.round(Number(raw.seaLevel)))) : DEFAULT_TERRAIN_CONFIG.seaLevel);
  const sandBiomesEnabled = raw.sandBiomesEnabled !== false;
  const sandCoverage = Math.max(0, Math.min(0.65, Number.isFinite(Number(raw.sandCoverage)) ? Number(raw.sandCoverage) : DEFAULT_TERRAIN_CONFIG.sandCoverage));
  const cliffStyle = raw.cliffStyle === 'stone' ? 'stone' : 'dirt';
  const profilePoints = sanitizeProfilePoints(raw.profilePoints);
  return {
    mode,
    seed,
    heightmapEnabled,
    perlinEnabled,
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

/**
 * Sample raw 2D Perlin noise normalized in [0, 1] using the active seed, rotation & scale.
 */
export function perlinSample01(x, z) {
  const invScale = 1 / activeConfig.scale;
  const bx = x * invScale;
  const bz = z * invScale;
  const sx = activeRotCos * bx - activeRotSin * bz;
  const sz = activeRotSin * bx + activeRotCos * bz;
  return perlinDetailSampler.noise01(sx * activeConfig.frequency, sz * activeConfig.frequency);
}

/**
 * Sample multi-octave FBM Perlin noise normalized strictly in [0, 1].
 */
export function fbmSample01(x, z, octaves = activeConfig.octaves) {
  const invScale = 1 / activeConfig.scale;
  const bx = x * invScale;
  const bz = z * invScale;
  const sx = activeRotCos * bx - activeRotSin * bz;
  const sz = activeRotSin * bx + activeRotCos * bz;
  return perlinDetailSampler.fbm01(
    sx,
    sz,
    octaves,
    activeConfig.frequency,
    activeConfig.lacunarity,
    activeConfig.persistence
  );
}

/**
 * Shared macro Perlin noise field [0, 1] driving DefaultHeight(x, z) plateaus, coves, and crisp cliff rims.
 */
function sampleProfileNoise01(sx, sz, cfg) {
  const warpAmt = cfg.warpStrength;
  const warpX = warpAmt > 0
    ? (perlinCoastSampler.noise01(sx * 0.009 + 14.3, sz * 0.009 - 22.7) - 0.5) * warpAmt
    : 0;
  const warpZ = warpAmt > 0
    ? (perlinCoastSampler.noise01(sx * 0.009 - 31.1, sz * 0.009 + 9.5) - 0.5) * warpAmt
    : 0;
  return perlinProfileSampler.fbm01(sx + warpX, sz + warpZ, 2, 0.0105, 2.0, 0.30);
}

/**
 * Broad low-frequency biome noise [0, 1] creating rare, cohesive desert/sand biomes
 * completely separate from water shorelines so normal grass banks never leak sand.
 */
function sampleSandBiome01(sx, sz) {
  const warpX = (perlinCoastSampler.noise01(sx * 0.006 - 19.2, sz * 0.006 + 7.4) - 0.5) * 28;
  const warpZ = (perlinCoastSampler.noise01(sx * 0.006 + 27.8, sz * 0.006 - 13.6) - 0.5) * 28;
  return perlinBiomeSampler.fbm01(sx + warpX, sz + warpZ, 2, 0.0045, 2.0, 0.30);
}

/**
 * Sample the stepped DefaultHeight(x, z) profile curve anchored at active sea level.
 */
export function defaultHeightAt(x, z) {
  if (!activeConfig.heightmapEnabled) {
    return activeConfig.seaLevel + 5;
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
  const invScale = 1 / activeConfig.scale;
  for (let i = 0; i < count; i++) {
    const wx = Math.round(startX + i * step);
    const wz = Math.round(z);
    const info = hydrologyAt(wx, wz);
    const bx = wx * invScale;
    const bz = wz * invScale;
    const sx = activeRotCos * bx - activeRotSin * bz;
    const sz = activeRotSin * bx + activeRotCos * bz;
    const detailN = perlinDetailSampler.fbm01(
      sx,
      sz,
      activeConfig.octaves,
      activeConfig.frequency,
      activeConfig.lacunarity,
      activeConfig.persistence
    );
    out.push({ x: wx, h: info.h, waterTop: info.waterTop, isSand: info.isSand, detail: detailN });
  }
  return out;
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
  const alpineB = ridgedNoise(x * 0.068 - info.seed, z * 0.068 + info.seed);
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

// Terrace helper: gives smooth broad meadows with crisp voxel cliff steps (Image 2 & 3 silhouette!)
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

  // Broad meadow plateaus matching Reference Images 2 & 3 (centered at 64, spanning 62-64-68)
  const macro = noise(x * 0.0085 + 120, z * 0.0085 - 70);
  const terraceField = noise(x * 0.021 - 45, z * 0.021 + 90);
  const edgeDetail = noise(x * 0.068 + 30, z * 0.068 - 20);

  // Compose crisp terraced grassland plateaus spanning 64..68 (with natural low dips down to 62)
  const rawOffset = (macro - 0.45) * 4.4 + (terraceField - 0.48) * 3.0 + (edgeDetail - 0.5) * 0.7;
  const stepped = softTerrace(rawOffset, 1.85, 0.24);
  let plainElev = 64.55 + stepped * 0.85;

  plainElev = Math.max(CLASSIC_SEA_LEVEL - 2 + 0.08, Math.min(CLASSIC_SEA_LEVEL + 4 + 0.92, plainElev));

  // Keep spawn meadow calm, open, and guaranteed dry around Y=64..65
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

  // --- 1. Rare Large Oceans with Underwater Sand Beds & Grass Islands (1.3x rarer) ---
  const oceanSuppress = smoothstep(220, 350, distSpawn);
  if (oceanSuppress > 0 && mtnBoost < 12) {
    const continentNoise = fbm2(x * 0.0019 + 540, z * 0.0019 - 410);
    if (continentNoise < 0.275) {
      const depthMask = smoothstep(0.275, 0.145, continentNoise) * oceanSuppress * (1 - mtnMask * 0.8);
      const islandNoise = fbm2(x * 0.018 - 190, z * 0.018 + 270);
      const islandDetail = noise(x * 0.055 + 11, z * 0.055 - 37);
      const islandLift = smoothstep(0.58, 0.76, islandNoise) * (16 + islandDetail * 7);
      // Terraced underwater shelves matching Reference Image 3!
      const rawBed = 49 + (rolling - 0.5) * 4.5 + (detail - 0.5) * 1.4 + islandLift;
      const tieredBed = softTerrace(rawBed, 1.5, 0.25);
      elevF = elevF * (1 - depthMask) + Math.max(46, Math.min(76, tieredBed)) * depthMask;
      if (depthMask > 0.22 && Math.floor(elevF) < CLASSIC_SEA_LEVEL) {
        waterTop = CLASSIC_SEA_LEVEL;
        waterKind = WATER_KIND.OCEAN;
      }
    }
  }

  // --- 2. Rarer Procedural Calm Lakes with Underwater Sand Beds (1.3x rarer) ---
  const lakeAllow = spawnKeepDry * (1 - mtnMask);
  if (lakeAllow > 0.01) {
    const lakeField = fbm2(x * 0.0095 - 240, z * 0.0095 + 330);
    if (lakeField < 0.208) {
      const lakeMask = smoothstep(0.208, 0.125, lakeField) * lakeAllow;
      // Stepped underwater bed transitioning into clear terraced blue-teal water
      const steppedMask = softTerrace(lakeMask * 4.0, 1.0, 0.26) / 4.0;
      const lakeBed = 58.2 + (1 - steppedMask) * 5.8 + (detail - 0.5) * 0.9;
      elevF = elevF * (1 - lakeMask) + Math.min(elevF, lakeBed) * lakeMask;
      if (lakeMask > 0.14 && Math.floor(elevF) < CLASSIC_SEA_LEVEL) {
        waterTop = CLASSIC_SEA_LEVEL;
        waterKind = WATER_KIND.LAKE;
      }
    }
  }

  // --- 3. Rarer Winding Rivers with Grass Banks & Underwater Sand Beds (1.3x rarer) ---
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
      // Terraced river cross-section: flat shallow sand rim -> mid turquoise shelf -> deep channel!
      const normD = rDist / (channelW * 2.2);
      const depthCurve = Math.pow(Math.max(0, 1 - normD), 0.78);
      const shelfLevel = softTerrace(depthCurve * 5.0, 1.0, 0.25); // crisp 1-block underwater steps!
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

  // Clamp dry plains back cleanly inside [62, 68] when no mountain or water body is present
  if (waterKind === WATER_KIND.NONE && mtnKind === MOUNTAIN_KIND.NONE) {
    elevF = Math.max(CLASSIC_SEA_LEVEL - 2 + 0.05, Math.min(CLASSIC_SEA_LEVEL + 4 + 0.90, elevF));
    if (distSpawn < 22 && elevF < CLASSIC_SEA_LEVEL + 0.1) elevF = CLASSIC_SEA_LEVEL + 0.1;
  }

  let h = Math.max(44, Math.min(126, Math.floor(elevF)));

  // --- 4. Rare Cliff-Anchored Mountain Waterfalls ---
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

  // Safety guard: never leave non-waterfall water buried under solid terrain
  if (waterKind !== WATER_KIND.WATERFALL && waterTop !== NO_WATER_TOP && h >= waterTop) {
    waterTop = NO_WATER_TOP;
    waterKind = WATER_KIND.NONE;
    flowX = 0;
    flowZ = 0;
  }

  // Strict water-only sand rule: sand ONLY appears underwater (not on dry land, beaches, cliffs, or plateaus)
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
    flowX,
    flowZ,
    wfDrop,
    wfTop,
    wfBase,
  };
}

/**
 * Exact Image 4 procedural terrain generator: y = DefaultHeight(x, z) + perlin(x, z),
 * turning air below sea level 0 into calm water lakes/inlets with sand ONLY underwater.
 */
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

  // 1. Macro smooth Perlin noise -> stepped DefaultHeight(x, z) plateaus & crisp solid cliff walls
  let defaultH = seaLevel + 1;
  let steepSlopeMask = 0;
  if (hmOn) {
    const profileNoise = sampleProfileNoise01(sx, sz, cfg);
    defaultH = seaLevel + evaluateHeightProfile(profileNoise, cfg.profilePoints, cfg.cliffAngle);

    // Keep cliff walls between plateaus crisp and solid instead of noisy 1x1 pillar teeth
    if (perlinOn && cfg.profilePoints.length >= 2) {
      const hLo = evaluateHeightProfile(clamp01(profileNoise - 0.018), cfg.profilePoints, cfg.cliffAngle);
      const hHi = evaluateHeightProfile(clamp01(profileNoise + 0.018), cfg.profilePoints, cfg.cliffAngle);
      steepSlopeMask = clamp01((Math.abs(hHi - hLo) - 0.8) / 2.6);
    }
  }

  // 2. Smooth Multi-Octave FBM Perlin detail noise strictly in [0, 1]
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
      // Gently steady variation right along cliff rims & underwater shelves for crisp clean voxel terraces
      const cliffDamp = 1 - steepSlopeMask * 0.85;
      const waterDamp = defaultH < seaLevel ? 0.52 : 1.0;
      perlinOffset = (detailN - 0.5) * cfg.amplitude * cliffDamp * waterDamp;
    } else {
      // Pure Perlin mode (y = perlin(x, z)): smooth rolling terraced meadows without plateau cliffs
      perlinOffset = (detailN - 0.5) * (cfg.amplitude * 2.2);
    }
  }

  // Combine active components: DefaultHeight(x, z) + perlin(x, z)
  let elevF = (hmOn ? defaultH : seaLevel + 2) + perlinOffset;
  if (!hmOn && !perlinOn) {
    elevF = seaLevel + 1;
  }

  // Optional terracing only when user raises Cliff Sharpness > 0
  if (cfg.cliffSharpness > 0.005) {
    elevF = softTerrace(elevF, 1.0, cfg.cliffSharpness);
  }

  // Keep only the immediate spawn foothold (radius < 7) dry without flattening surrounding terraces
  const distSpawn = Math.hypot(x, z);
  if (distSpawn < 7 && elevF < seaLevel + 1.0) {
    const safeBlend = 1 - smoothstep(3, 7, distSpawn);
    elevF = Math.max(elevF, elevF * (1 - safeBlend) + (seaLevel + 1.0) * safeBlend);
  }

  // Clamp integer elevation inside configured world bounds
  const h = Math.max(cfg.minHeight, Math.min(cfg.maxHeight, Math.floor(elevF)));

  // 3. Turn air below seaLevel (0) into calm translucent teal water
  let waterTop = NO_WATER_TOP;
  let waterBase = NO_WATER_TOP;
  let waterKind = WATER_KIND.NONE;
  if (h < seaLevel) {
    waterTop = seaLevel;
    waterBase = h + 1;
    waterKind = WATER_KIND.LAKE;
  }

  // 4. Strict sand placement rule:
  //    - Inside water (h < seaLevel): always cream-gold underwater sand bed.
  //    - Outside water: NEVER on normal grass banks or shorelines (zero shoreBias).
  //      Dry sand appears ONLY inside rare, broad, cohesive sand biomes away from spawn.
  let isSand = waterTop !== NO_WATER_TOP && h < waterTop;
  if (!isSand && cfg.sandBiomesEnabled && cfg.sandCoverage > 0.005 && distSpawn >= 56) {
    const biomeVal = sampleSandBiome01(sx, sz);
    const threshold = 0.90 - cfg.sandCoverage * 0.65;
    const spawnFade = smoothstep(56, 76, distSpawn);
    if (biomeVal * spawnFade > threshold) {
      isSand = true;
    }
  }

  return {
    h,
    waterTop,
    waterBase,
    kind: waterKind,
    mountainKind: MOUNTAIN_KIND.NONE,
    isSand,
    flowX: 0,
    flowZ: 0,
    wfDrop: 0,
    wfTop: NO_WATER_TOP,
    wfBase: NO_WATER_TOP,
  };
}

function computeTerrainColumn(x, z) {
  return activeConfig.mode === 'classic'
    ? computeHydrology(x, z)
    : computePerlinHydrology(x, z);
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
  cFlowX[slot] = Math.max(-100, Math.min(100, Math.round(res.flowX * 100)));
  cFlowZ[slot] = Math.max(-100, Math.min(100, Math.round(res.flowZ * 100)));
  cWfDrop[slot] = Math.min(255, res.wfDrop | 0);
  cWfTop[slot] = res.wfTop;
  cWfBase[slot] = res.wfBase;
  return res;
}

/**
 * Cached O(1) hydrology column lookup for integer world coordinates.
 * @param {number} x
 * @param {number} z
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
 * Biome material helper synchronized with Reference Images 2 & 3.
 */
function biome(x, z, _h) {
  return hydrologyAt(x, z).isSand ? 'sand' : 'grass';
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
