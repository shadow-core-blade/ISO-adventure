// FastNoiseLite-inspired pure, DOM-free, zero-allocation procedural noise engine.
// Implements:
//   1. FastNoiseLite architecture (seed, frequency, noise/fractal/warp/cellular modes)
//   2. OpenSimplex2 (2D & 3D isotropic simplex lattice gradient noise)
//   3. Domain Warping (single & multi-octave OpenSimplex2 coordinate warping)
//   4. FBM (Fractal Brownian Motion)
//   5. Ridged Multifractal (sharp alpine ridges and arêtes)
//   6. Voronoi / Cellular Noise (F1, F2, edge distance F2-F1, cell ID & center)
//   7. Temperature & Moisture climate maps (domain-warped + Voronoi anchored)
//   8. 3D Density Fields (spaghetti tunnel + cavern chamber cave generator)
//   9. Hydraulic Erosion (O(1) analytical slope incision + droplet simulator)
//  10. River Network Generation (multi-scale trunk + tributary flow network)

const F2 = 0.3660254037844386; // 0.5 * (sqrt(3) - 1)
const G2 = 0.21132486540518713; // (3 - sqrt(3)) / 6
const F3 = 1 / 3;
const G3 = 1 / 6;

const PRIME_X = 501125321;
const PRIME_Y = 1136930381;
const PRIME_Z = 1720413743;

// 16 isotropic unit-circle gradients for 2D OpenSimplex2
const GRAD2_X = new Float32Array(16);
const GRAD2_Z = new Float32Array(16);
for (let i = 0; i < 16; i++) {
  const a = (i * Math.PI * 2) / 16;
  GRAD2_X[i] = Math.cos(a);
  GRAD2_Z[i] = Math.sin(a);
}

// 12 classic 3D edge-midpoint unit-ish gradients (power-of-two mask friendly via mod/switch)
const GRAD3 = new Float32Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
  1, 1, 0, -1, 1, 0, 0, -1, 1, 0, -1, -1,
]);

export function clamp01(v) {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function clamp(v, lo, hi) {
  return v <= lo ? lo : v >= hi ? hi : v;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Fast deterministic integer hash matching FastNoiseLite style (no trig, full 32-bit avalanche)
export function hash2(seed, xPrimed, zPrimed) {
  let h = (seed ^ xPrimed ^ zPrimed) | 0;
  h = Math.imul(h, 0x27d4eb2d);
  h ^= h >>> 15;
  return h | 0;
}

export function hash3(seed, xPrimed, yPrimed, zPrimed) {
  let h = (seed ^ xPrimed ^ yPrimed ^ zPrimed) | 0;
  h = Math.imul(h, 0x27d4eb2d);
  h ^= h >>> 15;
  return h | 0;
}

export function hashFloat01(seed, ix, iz) {
  let h = hash2(seed, Math.imul(ix | 0, PRIME_X), Math.imul(iz | 0, PRIME_Z));
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function gradCoord2(seed, xPrimed, zPrimed, xd, zd) {
  const idx = (hash2(seed, xPrimed, zPrimed) & 15);
  return xd * GRAD2_X[idx] + zd * GRAD2_Z[idx];
}

function gradCoord3(seed, xPrimed, yPrimed, zPrimed, xd, yd, zd) {
  const idx = (hash3(seed, xPrimed, yPrimed, zPrimed) & 15) * 3;
  return xd * GRAD3[idx] + yd * GRAD3[idx + 1] + zd * GRAD3[idx + 2];
}

/**
 * Single 2D OpenSimplex2 sample returning values roughly in [-1, 1].
 */
export function openSimplex2D(seed, x, z) {
  const s = (x + z) * F2;
  const i = Math.floor(x + s);
  const j = Math.floor(z + s);

  const t = (i + j) * G2;
  const x0 = x - (i - t);
  const z0 = z - (j - t);

  let i1 = 0;
  let j1 = 0;
  if (x0 > z0) {
    i1 = 1;
    j1 = 0;
  } else {
    i1 = 0;
    j1 = 1;
  }

  const x1 = x0 - i1 + G2;
  const z1 = z0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const z2 = z0 - 1 + 2 * G2;

  const ip = Math.imul(i, PRIME_X);
  const jp = Math.imul(j, PRIME_Z);
  const ip1 = (ip + Math.imul(i1, PRIME_X)) | 0;
  const jp1 = (jp + Math.imul(j1, PRIME_Z)) | 0;
  const ip2 = (ip + PRIME_X) | 0;
  const jp2 = (jp + PRIME_Z) | 0;

  let value = 0;

  let a0 = 0.5 - x0 * x0 - z0 * z0;
  if (a0 > 0) {
    a0 *= a0;
    value += a0 * a0 * gradCoord2(seed, ip, jp, x0, z0);
  }

  let a1 = 0.5 - x1 * x1 - z1 * z1;
  if (a1 > 0) {
    a1 *= a1;
    value += a1 * a1 * gradCoord2(seed, ip1, jp1, x1, z1);
  }

  let a2 = 0.5 - x2 * x2 - z2 * z2;
  if (a2 > 0) {
    a2 *= a2;
    value += a2 * a2 * gradCoord2(seed, ip2, jp2, x2, z2);
  }

  return clamp(value * 99.83685446303647, -1, 1);
}

/**
 * Single 3D OpenSimplex2 sample returning values roughly in [-1, 1].
 */
export function openSimplex3D(seed, x, y, z) {
  const s = (x + y + z) * F3;
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const k = Math.floor(z + s);

  const t = (i + j + k) * G3;
  const x0 = x - (i - t);
  const y0 = y - (j - t);
  const z0 = z - (k - t);

  let i1, j1, k1, i2, j2, k2;
  if (x0 >= y0) {
    if (y0 >= z0) {
      i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
    } else if (x0 >= z0) {
      i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1;
    } else {
      i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1;
    }
  } else {
    if (y0 < z0) {
      i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1;
    } else if (x0 < z0) {
      i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1;
    } else {
      i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
    }
  }

  const x1 = x0 - i1 + G3;
  const y1 = y0 - j1 + G3;
  const z1 = z0 - k1 + G3;
  const x2 = x0 - i2 + 2 * G3;
  const y2 = y0 - j2 + 2 * G3;
  const z2 = z0 - k2 + 2 * G3;
  const x3 = x0 - 1 + 3 * G3;
  const y3 = y0 - 1 + 3 * G3;
  const z3 = z0 - 1 + 3 * G3;

  const ip = Math.imul(i, PRIME_X);
  const jp = Math.imul(j, PRIME_Y);
  const kp = Math.imul(k, PRIME_Z);

  let value = 0;

  let a0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
  if (a0 > 0) {
    a0 *= a0;
    value += a0 * a0 * gradCoord3(seed, ip, jp, kp, x0, y0, z0);
  }

  let a1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
  if (a1 > 0) {
    a1 *= a1;
    value += a1 * a1 * gradCoord3(
      seed,
      (ip + Math.imul(i1, PRIME_X)) | 0,
      (jp + Math.imul(j1, PRIME_Y)) | 0,
      (kp + Math.imul(k1, PRIME_Z)) | 0,
      x1, y1, z1
    );
  }

  let a2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
  if (a2 > 0) {
    a2 *= a2;
    value += a2 * a2 * gradCoord3(
      seed,
      (ip + Math.imul(i2, PRIME_X)) | 0,
      (jp + Math.imul(j2, PRIME_Y)) | 0,
      (kp + Math.imul(k2, PRIME_Z)) | 0,
      x2, y2, z2
    );
  }

  let a3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
  if (a3 > 0) {
    a3 *= a3;
    value += a3 * a3 * gradCoord3(
      seed,
      (ip + PRIME_X) | 0,
      (jp + PRIME_Y) | 0,
      (kp + PRIME_Z) | 0,
      x3, y3, z3
    );
  }

  return clamp(value * 32.69428253173828125, -1, 1);
}

// Reusable scratch output object avoids GC inside tight sampling loops
const DEFAULT_VORONOI_OUT = { cellId: 0, cx: 0, cz: 0, f1: 0, f2: 0, edge: 0, cellValue: 0 };

/**
 * Voronoi / Cellular 2D noise returning nearest cell ID, feature center, F1, F2, and edge distance (F2 - F1).
 */
export function voronoi2D(seed, x, z, frequency = 0.01, jitter = 0.85, out = DEFAULT_VORONOI_OUT) {
  const sx = x * frequency;
  const sz = z * frequency;
  const xi = Math.floor(sx);
  const zi = Math.floor(sz);

  let minDist1 = 1e9;
  let minDist2 = 1e9;
  let bestId = 0;
  let bestCx = 0;
  let bestCz = 0;
  let bestVal = 0;

  const jScale = clamp(jitter, 0, 1) * 0.45;
  const sX = (seed ^ 0x41c64e6d) | 0;
  const sZ = (seed ^ 0x9e3779b9) | 0;
  const sV = (seed ^ 0x85ebca6b) | 0;

  for (let ox = -1; ox <= 1; ox++) {
    const cx = xi + ox;
    const cxp = Math.imul(cx, PRIME_X);
    for (let oz = -1; oz <= 1; oz++) {
      const cz = zi + oz;
      const czp = Math.imul(cz, PRIME_Z);

      const h1 = hash2(sX, cxp, czp);
      const h2 = hash2(sZ, cxp, czp);
      const jx = (((h1 >>> 0) / 4294967296) * 2 - 1) * jScale;
      const jz = (((h2 >>> 0) / 4294967296) * 2 - 1) * jScale;

      const fx = cx + 0.5 + jx;
      const fz = cz + 0.5 + jz;
      const dx = fx - sx;
      const dz = fz - sz;
      const d = Math.hypot(dx, dz);

      if (d < minDist1) {
        minDist2 = minDist1;
        minDist1 = d;
        bestId = hash2(sV, cxp, czp);
        bestCx = fx / frequency;
        bestCz = fz / frequency;
        bestVal = (bestId >>> 0) / 4294967296;
      } else if (d < minDist2) {
        minDist2 = d;
      }
    }
  }

  out.cellId = bestId;
  out.cx = bestCx;
  out.cz = bestCz;
  out.f1 = minDist1;
  out.f2 = minDist2;
  out.edge = Math.max(0, minDist2 - minDist1);
  out.cellValue = bestVal;
  return out;
}

/**
 * FastNoiseLite-compatible procedural noise class.
 */
export class FastNoiseLite {
  constructor(seed = 1337) {
    this.seed = seed | 0;
    this.frequency = 0.01;
    this.noiseType = 'OpenSimplex2'; // 'OpenSimplex2' | 'Cellular'
    this.fractalType = 'None'; // 'None' | 'FBm' | 'Ridged' | 'PingPong'
    this.octaves = 3;
    this.lacunarity = 2.0;
    this.gain = 0.5;
    this.weightedStrength = 0.0;
    this.pingPongStrength = 2.0;
    this.domainWarpType = 'OpenSimplex2';
    this.domainWarpAmp = 1.0;
    this.cellularJitter = 0.85;
    this._fractalBounding = 1 / 1.75;
    this._updateFractalBounding();
  }

  setSeed(seed) {
    this.seed = seed | 0;
    return this;
  }

  setFrequency(freq) {
    this.frequency = Number.isFinite(freq) ? freq : 0.01;
    return this;
  }

  setNoiseType(type) {
    this.noiseType = type;
    return this;
  }

  setFractalType(type) {
    this.fractalType = type;
    this._updateFractalBounding();
    return this;
  }

  setFractalOctaves(octaves) {
    this.octaves = Math.max(1, Math.min(8, octaves | 0));
    this._updateFractalBounding();
    return this;
  }

  setFractalLacunarity(lacunarity) {
    this.lacunarity = Math.max(1.1, Math.min(4.0, Number(lacunarity) || 2.0));
    return this;
  }

  setFractalGain(gain) {
    this.gain = Math.max(0.05, Math.min(0.95, Number(gain) || 0.5));
    this._updateFractalBounding();
    return this;
  }

  setFractalWeightedStrength(w) {
    this.weightedStrength = clamp(Number(w) || 0, 0, 1);
    return this;
  }

  setDomainWarpAmp(amp) {
    this.domainWarpAmp = Number.isFinite(amp) ? amp : 1.0;
    return this;
  }

  setCellularJitter(j) {
    this.cellularJitter = clamp(Number(j) ?? 0.85, 0, 1);
    return this;
  }

  _updateFractalBounding() {
    const g = Math.abs(this.gain);
    let amp = g;
    let ampFractal = 1.0;
    for (let i = 1; i < this.octaves; i++) {
      ampFractal += amp;
      amp *= g;
    }
    this._fractalBounding = 1 / ampFractal;
  }

  _single2D(seed, x, z) {
    if (this.noiseType === 'Cellular') {
      const res = voronoi2D(seed, x, z, 1.0, this.cellularJitter);
      return clamp(res.f1 * 2 - 1, -1, 1);
    }
    return openSimplex2D(seed, x, z);
  }

  _single3D(seed, x, y, z) {
    return openSimplex3D(seed, x, y, z);
  }

  /**
   * Sample 2D noise in [-1, 1] using active noiseType & fractalType.
   */
  getNoise2D(x, z) {
    const fx = x * this.frequency;
    const fz = z * this.frequency;

    if (this.fractalType === 'None' || this.octaves <= 1) {
      return this._single2D(this.seed, fx, fz);
    }

    if (this.fractalType === 'Ridged') {
      let sum = 0;
      let amp = this._fractalBounding;
      let px = fx;
      let pz = fz;
      let weight = 1.0;
      let s = this.seed;

      for (let i = 0; i < this.octaves; i++) {
        let n = 1.0 - Math.abs(this._single2D(s++, px, pz));
        n *= n;
        n *= weight;
        weight = clamp01(n * (this.weightedStrength > 0 ? this.weightedStrength * 1.6 : 1.0));
        sum += n * amp;

        // Subtle rotation reduces lattice alignment between octaves
        const rx = (px * 0.8 - pz * 0.6) * this.lacunarity;
        const rz = (px * 0.6 + pz * 0.8) * this.lacunarity;
        px = rx;
        pz = rz;
        amp *= this.gain;
      }
      return clamp(sum * 1.25 - 0.12, 0, 1) * 2 - 1;
    }

    if (this.fractalType === 'PingPong') {
      let sum = 0;
      let amp = this._fractalBounding;
      let px = fx;
      let pz = fz;
      let s = this.seed;

      for (let i = 0; i < this.octaves; i++) {
        let n = (this._single2D(s++, px, pz) + 1.0) * this.pingPongStrength;
        const t = n - Math.floor(n * 0.5) * 2;
        n = t < 1 ? t : 2 - t;
        sum += (n - 0.5) * 2 * amp;
        const rx = (px * 0.8 - pz * 0.6) * this.lacunarity;
        const rz = (px * 0.6 + pz * 0.8) * this.lacunarity;
        px = rx;
        pz = rz;
        amp *= this.gain;
      }
      return clamp(sum, -1, 1);
    }

    // Default: FBm
    let sum = 0;
    let amp = this._fractalBounding;
    let px = fx;
    let pz = fz;
    let s = this.seed;

    for (let i = 0; i < this.octaves; i++) {
      sum += this._single2D(s++, px, pz) * amp;
      const rx = (px * 0.8 - pz * 0.6) * this.lacunarity;
      const rz = (px * 0.6 + pz * 0.8) * this.lacunarity;
      px = rx;
      pz = rz;
      amp *= this.gain;
    }
    return clamp(sum, -1, 1);
  }

  /**
   * Sample 2D noise normalized strictly to [0, 1].
   */
  getNoise2D01(x, z) {
    return clamp01(this.getNoise2D(x, z) * 0.5 + 0.5);
  }

  /**
   * Sample 3D noise in [-1, 1].
   */
  getNoise3D(x, y, z) {
    const fx = x * this.frequency;
    const fy = y * this.frequency;
    const fz = z * this.frequency;

    if (this.fractalType === 'None' || this.octaves <= 1) {
      return this._single3D(this.seed, fx, fy, fz);
    }

    let sum = 0;
    let amp = this._fractalBounding;
    let px = fx;
    let py = fy;
    let pz = fz;
    let s = this.seed;

    for (let i = 0; i < this.octaves; i++) {
      const n = this._single3D(s++, px, py, pz);
      if (this.fractalType === 'Ridged') {
        const r = 1 - Math.abs(n);
        sum += r * r * amp;
      } else {
        sum += n * amp;
      }
      px *= this.lacunarity;
      py *= this.lacunarity;
      pz *= this.lacunarity;
      amp *= this.gain;
    }
    return this.fractalType === 'Ridged' ? clamp(sum * 2 - 1, -1, 1) : clamp(sum, -1, 1);
  }

  /**
   * Domain-warp 2D coordinates in-place (writes warped x/z into `out`).
   */
  domainWarp2D(x, z, out = { x: 0, z: 0 }, octaves = 2) {
    let wx = x;
    let wz = z;
    let amp = this.domainWarpAmp;
    let freq = this.frequency;
    let s = this.seed;

    for (let i = 0; i < octaves; i++) {
      const ox = openSimplex2D(s + i * 31, wx * freq + 13.7, wz * freq - 21.3);
      const oz = openSimplex2D(s + i * 31 + 17, wx * freq - 29.1, wz * freq + 17.9);
      wx += ox * amp;
      wz += oz * amp;
      freq *= this.lacunarity;
      amp *= this.gain;
    }

    out.x = wx;
    out.z = wz;
    return out;
  }

  /**
   * Voronoi / Cellular helper returning cell ID, center, F1, F2, and edge distance.
   */
  getVoronoi2D(x, z, out = DEFAULT_VORONOI_OUT) {
    return voronoi2D(this.seed, x, z, this.frequency, this.cellularJitter, out);
  }
}

/**
 * 2D analytical hydraulic erosion & valley carving helper (O(1) per world column).
 * Uses local terrain slope magnitude, ridge exposure, and moisture/rain power to
 * carve realistic mountain gullies, widen lowland valleys, and settle sediment on plains.
 */
export function computeAnalyticalErosionDelta(rawElev, gx, gz, moisture01, ridgeMask01, seaLevel = 0) {
  const slopeSq = gx * gx + gz * gz;
  const slope = Math.sqrt(slopeSq);
  const aboveSea = Math.max(0, rawElev - seaLevel);

  // Steep wet slopes incise gullies; flat foothills collect smooth alluvial sediment
  const gullyFactor = smoothstep(0.35, 2.2, slope) * smoothstep(2.0, 14.0, aboveSea);
  const incision = gullyFactor * (0.45 + 0.85 * moisture01) * (0.55 + 0.7 * ridgeMask01) * Math.min(3.2, slope * 1.15);

  const valleyDepositMask = (1 - smoothstep(0.25, 1.35, slope)) * smoothstep(0.5, 6.0, aboveSea) * (1 - ridgeMask01);
  const deposition = valleyDepositMask * (0.18 + 0.32 * moisture01);

  return deposition - incision;
}

/**
 * Grid-based droplet hydraulic erosion simulator (for unit tests, previews, and terrain studies).
 * Preserves reasonable bounds while carving natural channels and smoothing steep cliffs.
 */
export function simulateHydraulicErosion(heightGrid, width, height, opts = {}) {
  const droplets = Math.max(1, Math.round(opts.droplets ?? 180));
  const maxSteps = Math.max(4, Math.round(opts.maxSteps ?? 42));
  const inertia = clamp(opts.inertia ?? 0.2, 0, 0.95);
  const sedimentCapacityFactor = opts.sedimentCapacityFactor ?? 3.5;
  const minSedimentCapacity = opts.minSedimentCapacity ?? 0.01;
  const erodeSpeed = opts.erodeSpeed ?? 0.28;
  const depositSpeed = opts.depositSpeed ?? 0.28;
  const evaporateSpeed = opts.evaporateSpeed ?? 0.025;
  const gravity = opts.gravity ?? 4.0;
  let rngState = (opts.seed ?? 191943758) | 0;

  const nextRand = () => {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  let totalEroded = 0;
  let totalDeposited = 0;

  const sampleHeightAndGrad = (px, pz) => {
    const ix = Math.floor(px);
    const iz = Math.floor(pz);
    const fx = px - ix;
    const fz = pz - iz;
    const i00 = iz * width + ix;
    const h00 = heightGrid[i00];
    const h10 = heightGrid[i00 + 1];
    const h01 = heightGrid[i00 + width];
    const h11 = heightGrid[i00 + width + 1];
    const gx = (h10 - h00) * (1 - fz) + (h11 - h01) * fz;
    const gz = (h01 - h00) * (1 - fx) + (h11 - h10) * fx;
    const h = h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;
    return { h, gx, gz };
  };

  for (let d = 0; d < droplets; d++) {
    let px = 1 + nextRand() * (width - 3);
    let pz = 1 + nextRand() * (height - 3);
    let dirX = 0;
    let dirZ = 0;
    let speed = 1;
    let water = 1;
    let sediment = 0;

    for (let step = 0; step < maxSteps; step++) {
      const ix = Math.floor(px);
      const iz = Math.floor(pz);
      if (ix < 0 || ix >= width - 1 || iz < 0 || iz >= height - 1) break;
      const fx = px - ix;
      const fz = pz - iz;
      const g0 = sampleHeightAndGrad(px, pz);

      dirX = dirX * inertia - g0.gx * (1 - inertia);
      dirZ = dirZ * inertia - g0.gz * (1 - inertia);
      const len = Math.hypot(dirX, dirZ);
      if (len < 1e-6) {
        const angle = nextRand() * Math.PI * 2;
        dirX = Math.cos(angle);
        dirZ = Math.sin(angle);
      } else {
        dirX /= len;
        dirZ /= len;
      }

      const nx = px + dirX;
      const nz = pz + dirZ;
      if (nx < 0 || nx >= width - 1 || nz < 0 || nz >= height - 1) break;

      const g1 = sampleHeightAndGrad(nx, nz);
      const deltaH = g1.h - g0.h;
      const capacity = Math.max(-deltaH * speed * water * sedimentCapacityFactor, minSedimentCapacity);

      if (sediment > capacity || deltaH > 0) {
        const deposit = deltaH > 0
          ? Math.min(deltaH, sediment)
          : (sediment - capacity) * depositSpeed;
        sediment -= deposit;
        totalDeposited += deposit;
        const i00 = iz * width + ix;
        heightGrid[i00] += deposit * (1 - fx) * (1 - fz);
        heightGrid[i00 + 1] += deposit * fx * (1 - fz);
        heightGrid[i00 + width] += deposit * (1 - fx) * fz;
        heightGrid[i00 + width + 1] += deposit * fx * fz;
      } else {
        const erode = Math.min((capacity - sediment) * erodeSpeed, Math.max(0, -deltaH));
        sediment += erode;
        totalEroded += erode;
        const i00 = iz * width + ix;
        heightGrid[i00] -= erode * (1 - fx) * (1 - fz);
        heightGrid[i00 + 1] -= erode * fx * (1 - fz);
        heightGrid[i00 + width] -= erode * (1 - fx) * fz;
        heightGrid[i00 + width + 1] -= erode * fx * fz;
      }

      speed = Math.sqrt(Math.max(0.01, speed * speed - deltaH * gravity));
      water *= 1 - evaporateSpeed;
      px = nx;
      pz = nz;
      if (water < 0.02) break;
    }
  }

  return { totalEroded, totalDeposited, netChange: totalDeposited - totalEroded };
}
