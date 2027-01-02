// Pure, DOM-free, zero-allocation 2D Gradient Perlin Noise & Height-Profile Spline core.
// Shared identically by the main thread, Web Workers, and automated unit tests
// so every chunk border evaluates to bit-exact matching elevations.

// 16 isotropic unit-circle gradient directions eliminate axis/diagonal directional bias.
const GRAD_X = new Float32Array(16);
const GRAD_Z = new Float32Array(16);
for (let i = 0; i < 16; i++) {
  const angle = (i * Math.PI * 2) / 16;
  GRAD_X[i] = Math.cos(angle);
  GRAD_Z[i] = Math.sin(angle);
}

/**
 * Perfected stepped piecewise-linear DefaultHeight(x, z) profile curve anchored at sea level 0:
 *   - Rare calm stepped water basin (-4 deep shelf, -2 shallow underwater sand shelf; ~6.5% water)
 *   - Broad flat emerald meadow plateau (+1; ~60% of world)
 *   - Bold upper cliff plateau (+5; 4-block warm dirt cliff walls)
 *   - High rare mesa plateau (+10; 5-block warm dirt cliff walls)
 * Each entry is [normalizedNoiseValue01, baseElevationY].
 */
export const DEFAULT_HEIGHT_PROFILE = [
  [0.00, -4],
  [0.13, -4],
  [0.16, -2],
  [0.19, -2],
  [0.22, 1],
  [0.60, 1],
  [0.63, 5],
  [0.80, 5],
  [0.83, 10],
  [1.00, 10],
];

export const PROFILE_PRESETS = Object.freeze({
  reference: [
    [0.00, -4],
    [0.13, -4],
    [0.16, -2],
    [0.19, -2],
    [0.22, 1],
    [0.60, 1],
    [0.63, 5],
    [0.80, 5],
    [0.83, 10],
    [1.00, 10],
  ],
  tall_cliffs: [
    [0.00, -10],
    [0.25, -10],
    [0.33, 5],
    [0.57, 5],
    [0.62, 25],
    [1.00, 25],
  ],
  river_desert: [
    [0.00, -4],
    [0.20, -4],
    [0.26, -2],
    [0.34, -2],
    [0.40, 1],
    [0.58, 1],
    [0.64, 4],
    [0.82, 4],
    [0.88, 7],
    [1.00, 7],
  ],
  flat_meadow: [
    [0.00, -2],
    [0.14, -2],
    [0.20, 1],
    [0.80, 1],
    [0.86, 2],
    [1.00, 2],
  ],
  bold_cliffs: [
    [0.00, -4],
    [0.16, -4],
    [0.24, 1],
    [0.48, 1],
    [0.54, 5],
    [0.76, 5],
    [0.82, 9],
    [1.00, 9],
  ],
  shallow_islands: [
    [0.00, -3],
    [0.34, -3],
    [0.42, -1],
    [0.48, -1],
    [0.53, 1],
    [0.74, 1],
    [0.80, 4],
    [1.00, 4],
  ],
});

/**
 * Validate and sort editable [noiseValue01, heightY] profile curve points.
 */
export function sanitizeProfilePoints(raw) {
  if (!Array.isArray(raw) || raw.length < 2) {
    return DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
  }
  const cleaned = [];
  for (let i = 0; i < raw.length && i < 16; i++) {
    const pt = raw[i];
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = Number(pt[0]);
    const y = Number(pt[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    cleaned.push([clamp01(Math.round(x * 1000) / 1000), Math.max(-16, Math.min(32, Math.round(y * 2) / 2))]);
  }
  if (cleaned.length < 2) {
    return DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
  }
  cleaned.sort((a, b) => a[0] - b[0]);
  cleaned[0][0] = 0;
  cleaned[cleaned.length - 1][0] = 1;
  return cleaned;
}

/**
 * Classic Perlin quintic fade curve: 6t^5 - 15t^4 + 10t^3.
 * Guarantees zero first and second derivatives at grid boundaries for smooth slopes.
 */
export function quinticFade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function clamp01(v) {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/**
 * Deterministic Mulberry32 PRNG for building seeded Perlin permutation tables.
 */
function createSeededRng(seed) {
  let state = (seed | 0) ^ 0x9e3779b9;
  return function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build a deterministic 512-entry doubled permutation table from an integer seed.
 */
export function buildPermutationTable(seed) {
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  const rng = createSeededRng(seed);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = base[i];
    base[i] = base[j];
    base[j] = tmp;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = base[i & 255];
  return perm;
}

/**
 * Create a fast zero-allocation 2D gradient Perlin + Multi-Octave FBM sampler.
 */
export function createPerlin2D(seed = 191943758) {
  let currentSeed = seed | 0;
  let perm = buildPermutationTable(currentSeed);

  function setSeed(nextSeed) {
    const s = nextSeed | 0;
    if (s === currentSeed) return;
    currentSeed = s;
    perm = buildPermutationTable(s);
  }

  function gradDot(hashVal, dx, dz) {
    const g = hashVal & 15;
    return GRAD_X[g] * dx + GRAD_Z[g] * dz;
  }

  /**
   * Raw 2D gradient Perlin noise in [-0.707, +0.707].
   */
  function noiseRaw(x, z) {
    const xi = Math.floor(x);
    const zi = Math.floor(z);
    const xf = x - xi;
    const zf = z - zi;

    const X = xi & 255;
    const Z = zi & 255;

    const u = quinticFade(xf);
    const v = quinticFade(zf);

    const p0 = perm[X];
    const p1 = perm[X + 1];
    const aa = perm[p0 + Z];
    const ab = perm[p0 + Z + 1];
    const ba = perm[p1 + Z];
    const bb = perm[p1 + Z + 1];

    const n00 = gradDot(aa, xf, zf);
    const n10 = gradDot(ba, xf - 1, zf);
    const n01 = gradDot(ab, xf, zf - 1);
    const n11 = gradDot(bb, xf - 1, zf - 1);

    const x1 = n00 + u * (n10 - n00);
    const x2 = n01 + u * (n11 - n01);
    return x1 + v * (x2 - x1);
  }

  /**
   * Smooth 2D gradient Perlin noise normalized strictly to [0, 1].
   */
  function noise01(x, z) {
    return clamp01(0.5 + noiseRaw(x, z) * 0.88);
  }

  /**
   * Rotated Multi-Octave Fractal Brownian Motion (FBM) using 16-direction 2D Perlin noise
   * with per-octave 36.87 deg lattice rotation and RMS normalization strictly inside [0, 1].
   */
  function fbm01(x, z, octaves = 4, frequency = 1, lacunarity = 2.0, persistence = 0.5) {
    const count = Math.max(1, Math.min(8, octaves | 0));
    let amp = 1.0;
    let px = x * frequency;
    let pz = z * frequency;
    let sum = 0;
    let normSq = 0;
    for (let i = 0; i < count; i++) {
      sum += noiseRaw(px + i * 31.7, pz - i * 47.3) * amp;
      normSq += amp * amp;
      amp *= persistence;
      // Rotate successive octave coordinates by exact 3-4-5 Pythagorean rotation (cos=0.8, sin=0.6)
      const rx = (px * 0.8 - pz * 0.6) * lacunarity;
      const rz = (px * 0.6 + pz * 0.8) * lacunarity;
      px = rx;
      pz = rz;
    }
    const rmsNorm = Math.sqrt(normSq);
    if (rmsNorm <= 1e-8) return 0.5;
    return clamp01(0.5 + (sum / rmsNorm) * 0.88);
  }

  return {
    getSeed: () => currentSeed,
    setSeed,
    noiseRaw,
    noise01,
    fbm01,
  };
}

/**
 * Piecewise-linear height profile evaluator (DefaultHeight(noiseValue)) with
 * customizable slope angle in degrees (1..90, default 88 = crisp near-vertical cliffs).
 */
const PROFILE_NOISE_GRAD_PER_BLOCK = 0.016;

export function evaluateHeightProfile(noiseValue, profile = DEFAULT_HEIGHT_PROFILE, cliffAngleDeg = 88) {
  const n = clamp01(noiseValue);
  const len = profile.length;
  if (len === 0) return 0;
  if (len === 1 || n <= profile[0][0]) return profile[0][1];

  const angle = Number.isFinite(Number(cliffAngleDeg))
    ? Math.max(1, Math.min(90, Number(cliffAngleDeg)))
    : 88;

  // Collect all non-flat transition ramps so each angle produces true geometric voxel slope:
  //   90 deg -> pure vertical cliff wall (0 run)
  //   88 deg -> crisp near-vertical cliff (~0.5-0.7 block run, eliminating wide diagonal staircases)
  //   45 deg -> literal ~1:1 sloped ramp in world voxels
  //   1..30 deg -> gentle rolling hill transitions without overlapping adjacent steps
  const ramps = [];
  for (let i = 0; i < len - 1; i++) {
    const x0 = profile[i][0];
    const y0 = profile[i][1];
    const x1 = profile[i + 1][0];
    const y1 = profile[i + 1][1];
    if (Math.abs(y1 - y0) > 1e-6) {
      ramps.push({
        xm: (x0 + x1) * 0.5,
        y0,
        y1,
      });
    }
  }

  if (ramps.length === 0) return profile[0][1];

  const tanRad = angle >= 89.9 ? Infinity : Math.tan((angle * Math.PI) / 180);
  const rCount = ramps.length;

  for (let k = 0; k < rCount; k++) {
    const r = ramps[k];
    const prevMid = k === 0 ? 0 : ramps[k - 1].xm;
    const nextMid = k === rCount - 1 ? 1 : ramps[k + 1].xm;
    const maxLeft = k === 0 ? r.xm : (r.xm - prevMid) * 0.49;
    const maxRight = k === rCount - 1 ? (1 - r.xm) : (nextMid - r.xm) * 0.49;
    const maxHalf = Math.max(0, Math.min(maxLeft, maxRight));

    let targetHalf = 0;
    if (angle < 89.9) {
      const worldRunBlocks = Math.abs(r.y1 - r.y0) / tanRad;
      targetHalf = Math.min(maxHalf, worldRunBlocks * PROFILE_NOISE_GRAD_PER_BLOCK * 0.5);
    }

    const leftX = r.xm - targetHalf;
    const rightX = r.xm + targetHalf;

    if (n <= leftX + 1e-12) return rightX - leftX <= 1e-7 ? (n < r.xm ? r.y0 : r.y1) : r.y0;
    if (n <= rightX + 1e-12) {
      if (rightX - leftX <= 1e-7) return n < r.xm ? r.y0 : r.y1;
      if (n >= rightX - 1e-12) return r.y1;
      const t = (n - leftX) / (rightX - leftX);
      return r.y0 + (r.y1 - r.y0) * t;
    }
  }

  return ramps[rCount - 1].y1;
}
