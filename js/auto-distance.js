// Pure automatic frame+1 render distance & chunk prioritization engine.
// Zero Three.js / DOM dependencies so it can be unit-tested directly with node:test.

export const MIN_AUTO_RENDER_DISTANCE = 6;
export const MAX_AUTO_RENDER_DISTANCE = 30;
export const ABSOLUTE_MAX_RENDER_DISTANCE = 400;
export const DEFAULT_HALO_MARGIN = 1;

function clampMaxDist(maxDistance) {
  const n = Math.round(Number(maxDistance) || MAX_AUTO_RENDER_DISTANCE);
  return Math.max(MIN_AUTO_RENDER_DISTANCE, Math.min(ABSOLUTE_MAX_RENDER_DISTANCE, n));
}

/**
 * Computes the automatic chunk scan radius from the active camera frustum,
 * clamping strictly to [MIN_AUTO_RENDER_DISTANCE, maxDistance] (up to 400 in Developer Mode).
 * Includes the +1 chunk ring margin beyond visible screen bounds.
 */
export function computeAutoScanRadius({
  isPerspective = true,
  fovDeg = 55,
  uiFovDeg = NaN,
  aspect = 16 / 9,
  cameraDistance = 192,
  zoom = 1,
  orthoWidth = 64,
  orthoHeight = 36,
  cameraPitch = 0.82,
  chunkSize = 16,
  haloMargin = DEFAULT_HALO_MARGIN,
  maxDistance = MAX_AUTO_RENDER_DISTANCE
} = {}) {
  const cap = clampMaxDist(maxDistance);
  const safeZoom = Math.max(Number(zoom) || 1, 0.001);
  const safeAspect = Math.max(Number(aspect) || 1, 0.1);
  const safeDist = Math.max(Number(cameraDistance) || 1, 1);
  const safeCH = Math.max(Number(chunkSize) || 16, 1);
  const safePitch = Number.isFinite(cameraPitch) ? cameraPitch : 0.82;
  const sinPitch = Math.max(Math.abs(Math.sin(safePitch)), 0.22);
  const cosPitch = Math.abs(Math.cos(safePitch));

  let halfW;
  let halfH;
  if (isPerspective) {
    const clampedFov = Math.max(1, Math.min(120, Number(fovDeg) || 55));
    halfH = Math.tan((clampedFov * Math.PI) / 360) * safeDist / safeZoom;
    halfW = halfH * safeAspect;
  } else {
    halfW = Math.abs(Number(orthoWidth) || 64) / (2 * safeZoom);
    halfH = Math.abs(Number(orthoHeight) || 36) / (2 * safeZoom);
  }

  const groundHalfH = halfH / sinPitch;
  const orbitReach = safeDist * cosPitch;
  const diagReach = Math.hypot(halfW, groundHalfH) * 1.15 + orbitReach * 0.45;
  const margin = Math.max(0, Math.floor(haloMargin));
  const geomChunks = Math.ceil(diagReach / safeCH) + margin + 2;

  const activeUiFov = Number.isFinite(Number(uiFovDeg)) ? Number(uiFovDeg) : Number(fovDeg) || 55;
  const wideT = activeUiFov > 55 ? Math.min(1, (activeUiFov - 55) / 60) : 0;
  const fovBoostChunks = (isPerspective && safeDist >= 100 && wideT > 0)
    ? Math.round(12 + Math.pow(wideT, 0.85) * (Math.min(cap, MAX_AUTO_RENDER_DISTANCE) - 12))
    : 0;

  const rawChunks = Math.max(geomChunks, fovBoostChunks);
  return Math.max(MIN_AUTO_RENDER_DISTANCE, Math.min(cap, rawChunks));
}

/**
 * Expands a set of in-frame chunk coordinates by `haloMargin` (+1 chunk ring),
 * returning unique candidate coordinate pairs strictly within `maxRadius` of `(pcx, pcz)`.
 */
export function expandFrameWithHalo(frameCoords, pcx, pcz, {
  haloMargin = DEFAULT_HALO_MARGIN,
  maxRadius = MAX_AUTO_RENDER_DISTANCE
} = {}) {
  const maxR = Math.max(1, Math.min(ABSOLUTE_MAX_RENDER_DISTANCE, Math.round(maxRadius)));
  const maxRSq = (maxR + 0.5) * (maxR + 0.5);
  const seen = new Set();
  const frameSet = new Set();
  const out = [];

  const pack = (x, z) => (x + 1048576) * 2097152 + (z + 1048576);

  for (let i = 0; i < frameCoords.length; i++) {
    const [cx, cz] = frameCoords[i];
    const k = pack(cx, cz);
    frameSet.add(k);
    if (!seen.has(k)) {
      const dx = cx - pcx;
      const dz = cz - pcz;
      if (dx * dx + dz * dz <= maxRSq) {
        seen.add(k);
        out.push({ cx, cz, inFrame: true, isHalo: false, distSq: dx * dx + dz * dz });
      }
    }
  }

  const m = Math.max(0, Math.floor(haloMargin));
  if (m > 0) {
    for (let i = 0; i < frameCoords.length; i++) {
      const [cx, cz] = frameCoords[i];
      for (let ox = -m; ox <= m; ox++) {
        for (let oz = -m; oz <= m; oz++) {
          if (ox === 0 && oz === 0) continue;
          const nx = cx + ox;
          const nz = cz + oz;
          const nk = pack(nx, nz);
          if (seen.has(nk) || frameSet.has(nk)) continue;
          const dx = nx - pcx;
          const dz = nz - pcz;
          if (dx * dx + dz * dz > maxRSq) continue;
          seen.add(nk);
          out.push({ cx: nx, cz: nz, inFrame: false, isHalo: true, distSq: dx * dx + dz * dz });
        }
      }
    }
  }

  return out;
}

/**
 * Computes effective fog start/end for an automatic render distance (in chunks).
 * Supports custom cutoff scale and fogStartPercent (10..95%).
 */
export function computeAutoFogRange(autoRenderDist, chunkSize = 16, cutoffScale = 1, startPct = 52) {
  const rd = Math.max(MIN_AUTO_RENDER_DISTANCE, Math.min(ABSOLUTE_MAX_RENDER_DISTANCE, Number(autoRenderDist) || 12));
  const scale = Math.max(0.25, Math.min(1, Number(cutoffScale) || 1));
  const startRatio = Math.max(0.10, Math.min(0.95, (Number(startPct) || 52) / 100));
  const maxBlocks = rd * chunkSize;
  const fogEnd = Math.max(chunkSize * 2.5, (maxBlocks - chunkSize * 1.5) * scale);
  const fogStart = Math.max(chunkSize * 0.6, Math.min(fogEnd - 1, fogEnd * startRatio));
  return { fogStart, fogEnd };
}

/**
 * Comparator for instant in-frame chunk loading order:
 * 1. Boot core (before world ready)
 * 2. Player core (immediate vicinity)
 * 3. In-frame missing chunks (instant fill)
 * 4. +1 halo / predictive prefetch
 * 5. Nearest squared distance to player
 */
export function compareChunkPriority(a, b) {
  const bootDiff = (b.bootCore ? 1 : 0) - (a.bootCore ? 1 : 0);
  if (bootDiff !== 0) return bootDiff;
  const coreDiff = (b.core ? 1 : 0) - (a.core ? 1 : 0);
  if (coreDiff !== 0) return coreDiff;
  const frameDiff = (b.frame ? 1 : 0) - (a.frame ? 1 : 0);
  if (frameDiff !== 0) return frameDiff;
  return a.priority - b.priority;
}

/**
 * Calculates the safe residency limit for an automatic radius (capped to avoid memory spikes).
 */
export function computeResidencyLimit(autoRenderDist, frameCount, coreCount) {
  const rd = Math.max(MIN_AUTO_RENDER_DISTANCE, Math.min(ABSOLUTE_MAX_RENDER_DISTANCE, Number(autoRenderDist) || 12));
  const maxCircleChunks = Math.ceil(Math.PI * (rd + 1.5) * (rd + 1.5)) + 32;
  const needed = Math.max(coreCount, frameCount + Math.max(32, Math.ceil(rd * 8)));
  return Math.min(2400, maxCircleChunks, needed);
}
