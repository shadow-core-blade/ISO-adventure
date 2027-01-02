// AMPE — Advanced Multi-Phase Performance Engine
// Zero-allocation profiler, adaptive frame-time chunk scheduler, byte-budgeted LRU cache,
// least-busy worker load balancer, and GPU resource / context diagnostics.

const RING_SIZE = 120;

export function createAMPE() {
  // Zero-allocation ring buffers for frame telemetry
  const frameMsBuf = new Float32Array(RING_SIZE);
  const renderMsBuf = new Float32Array(RING_SIZE);
  const shadowMsBuf = new Float32Array(RING_SIZE);
  const uploadMsBuf = new Float32Array(RING_SIZE);
  let head = 0;
  let filled = 0;
  let totalFrames = 0;

  // Frame-time EMA for the adaptive chunk scheduler
  let emaFrameMs = 16.67;
  let emaRenderMs = 4.0;
  let lastReportObj = null;

  // Counters updated each frame without allocation
  const stats = {
    drawCalls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    loadedChunks: 0,
    cachedChunks: 0,
    cachedBytes: 0,
    frustumCulled: 0,
    occlusionCulled: 0,
    cacheHits: 0,
    cacheMisses: 0,
    workerDispatched: 0,
    workerActive: 0,
    activeParticles: 0,
    shaderWarmMs: 0,
    contextLostCount: 0,
    sectorCount: 0,
    batchRebuilds: 0,
    batchMs: 0,
    earlyZActive: true,
    uploadsLastFrame: 0,
    peakUploads: 0,
    autoRenderDist: 12,
    frameChunkCount: 0,
    haloChunkCount: 0,
    missingInFrame: 0,
    greedyQuads: 0,
    naiveFaces: 0,
    avgChunkBytes: 0
  };

  // GPU resource byte estimation (exact typed array byteLength tracking)
  const chunkByteMap = new Map();
  let cachedBytesTotal = 0;

  function estimateMeshBytes(mesh) {
    if (!mesh) return 0;
    let bytes = 0;
    const g = mesh.geometry;
    if (g) {
      const attrs = g.attributes;
      if (attrs.position && attrs.position.array) bytes += attrs.position.array.byteLength;
      if (attrs.normal && attrs.normal.array) bytes += attrs.normal.array.byteLength;
      if (attrs.color && attrs.color.array) bytes += attrs.color.array.byteLength;
      if (attrs.aAO && attrs.aAO.array) bytes += attrs.aAO.array.byteLength;
      if (attrs.aSkyLight && attrs.aSkyLight.array) bytes += attrs.aSkyLight.array.byteLength;
      if (g.index && g.index.array) bytes += g.index.array.byteLength;
    }
    const ch = mesh.children;
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        const child = ch[i];
        const cg = child && child.geometry;
        if (!cg) continue;
        if (cg.attributes.position && cg.attributes.position.array) bytes += cg.attributes.position.array.byteLength;
        if (cg.attributes.aSkyLight && cg.attributes.aSkyLight.array) bytes += cg.attributes.aSkyLight.array.byteLength;
        if (cg.index && cg.index.array && !(child.userData && child.userData.sharedQuadIndex)) {
          bytes += cg.index.array.byteLength;
        }
      }
    }
    return bytes;
  }

  function trackCacheAdd(id, mesh) {
    const old = chunkByteMap.get(id);
    if (old) cachedBytesTotal -= old;
    const b = estimateMeshBytes(mesh);
    chunkByteMap.set(id, b);
    cachedBytesTotal += b;
    stats.cachedBytes = cachedBytesTotal;
  }

  function trackCacheRemove(id) {
    const old = chunkByteMap.get(id);
    if (old) {
      cachedBytesTotal -= old;
      if (cachedBytesTotal < 0) cachedBytesTotal = 0;
      chunkByteMap.delete(id);
      stats.cachedBytes = cachedBytesTotal;
    }
  }

  function clearCacheTracking() {
    chunkByteMap.clear();
    cachedBytesTotal = 0;
    stats.cachedBytes = 0;
  }

  // Adaptive frame-time controller (AMPE 3.0: instant in-frame streaming + spike protection)
  const scheduler = {
    uploadBudgetMs: 8.5,
    maxUploadsPerFrame: 24,
    dispatchScale: 1.0,
    update(frameMs, targetFps) {
      const clamped = frameMs > 0 && frameMs < 120 ? frameMs : 16.67;
      emaFrameMs += (clamped - emaFrameMs) * 0.12;
      const targetBudget = targetFps > 0 ? 1000 / targetFps : 16.67;
      const headroom = targetBudget - emaFrameMs;
      if (headroom > 2.0) {
        this.uploadBudgetMs = 10.0;
        this.maxUploadsPerFrame = 24;
        this.dispatchScale = 1.0;
      } else if (headroom > -1.5) {
        this.uploadBudgetMs = 7.0;
        this.maxUploadsPerFrame = 18;
        this.dispatchScale = 1.0;
      } else if (headroom > -4.5) {
        this.uploadBudgetMs = 4.5;
        this.maxUploadsPerFrame = 12;
        this.dispatchScale = 0.92;
      } else {
        this.uploadBudgetMs = 2.5;
        this.maxUploadsPerFrame = 8;
        this.dispatchScale = 0.8;
      }
    }
  };

  // Record a single frame sample (zero allocations)
  function recordFrame(frameMs, renderMs, shadowMs, uploadMs) {
    frameMsBuf[head] = frameMs;
    renderMsBuf[head] = renderMs;
    shadowMsBuf[head] = shadowMs;
    uploadMsBuf[head] = uploadMs;
    emaRenderMs += (renderMs - emaRenderMs) * 0.12;
    head = (head + 1) % RING_SIZE;
    if (filled < RING_SIZE) filled++;
    totalFrames++;
  }

  // Least-busy worker load balancer
  function pickLeastBusyWorker(workers, inFlightCounts) {
    const len = workers.length;
    if (!len) return -1;
    let bestIdx = 0;
    let bestLoad = inFlightCounts[0] || 0;
    for (let i = 1; i < len; i++) {
      const load = inFlightCounts[i] || 0;
      if (load < bestLoad) {
        bestLoad = load;
        bestIdx = i;
        if (load === 0) break;
      }
    }
    return bestIdx;
  }

  // Compute summary metrics on demand (only when UI opens or user calls window.__AMPE.report())
  const scratchSort = new Float32Array(RING_SIZE);
  function computeSummary() {
    const n = filled;
    if (n === 0) {
      return {
        avgFrameMs: 0, p95FrameMs: 0, avgRenderMs: 0, avgShadowMs: 0, avgUploadMs: 0,
        estFps: 0, stabilityPct: 100, drawCalls: stats.drawCalls, triangles: stats.triangles,
        geometries: stats.geometries, textures: stats.textures,
        loadedChunks: stats.loadedChunks, cachedChunks: stats.cachedChunks,
        cachedMB: 0, frustumCulled: stats.frustumCulled, occlusionCulled: stats.occlusionCulled,
        cacheHitRate: 0, activeParticles: stats.activeParticles,
        workerActive: stats.workerActive, shaderWarmMs: Number(stats.shaderWarmMs.toFixed(1)),
        contextLostCount: stats.contextLostCount,
        sectorCount: stats.sectorCount, batchRebuilds: stats.batchRebuilds,
        batchMs: Number(stats.batchMs.toFixed(2)), earlyZActive: stats.earlyZActive,
        uploadsLastFrame: stats.uploadsLastFrame, peakUploads: stats.peakUploads,
        heapMB: null, totalFrames
      };
    }
    let sumF = 0, sumR = 0, sumS = 0, sumU = 0;
    for (let i = 0; i < n; i++) {
      const f = frameMsBuf[i];
      sumF += f;
      sumR += renderMsBuf[i];
      sumS += shadowMsBuf[i];
      sumU += uploadMsBuf[i];
      scratchSort[i] = f;
    }
    const avgF = sumF / n;
    const avgR = sumR / n;
    const avgS = sumS / n;
    const avgU = sumU / n;
    // Partial insertion sort on scratchSort[0..n) for exact p95 without allocating
    for (let i = 1; i < n; i++) {
      const v = scratchSort[i];
      let j = i - 1;
      while (j >= 0 && scratchSort[j] > v) {
        scratchSort[j + 1] = scratchSort[j];
        j--;
      }
      scratchSort[j + 1] = v;
    }
    const p95 = scratchSort[Math.min(n - 1, Math.floor(n * 0.95))];
    const minF = scratchSort[0];
    const spread = Math.max(0, p95 - minF);
    const stability = Math.max(0, Math.min(100, Math.round(100 - spread * 2.2)));
    const totalLookups = stats.cacheHits + stats.cacheMisses;
    const mem = typeof performance !== 'undefined' && performance.memory ? performance.memory : null;
    lastReportObj = {
      avgFrameMs: Number(avgF.toFixed(2)),
      p95FrameMs: Number(p95.toFixed(2)),
      avgRenderMs: Number(avgR.toFixed(2)),
      avgShadowMs: Number(avgS.toFixed(2)),
      avgUploadMs: Number(avgU.toFixed(2)),
      estFps: avgF > 0 ? Math.round(1000 / avgF) : 0,
      stabilityPct: stability,
      drawCalls: stats.drawCalls,
      triangles: stats.triangles,
      geometries: stats.geometries,
      textures: stats.textures,
      loadedChunks: stats.loadedChunks,
      cachedChunks: stats.cachedChunks,
      cachedMB: Number((stats.cachedBytes / (1024 * 1024)).toFixed(2)),
      frustumCulled: stats.frustumCulled,
      occlusionCulled: stats.occlusionCulled,
      cacheHitRate: totalLookups ? Math.round((stats.cacheHits / totalLookups) * 100) : 0,
      activeParticles: stats.activeParticles,
      workerActive: stats.workerActive,
      shaderWarmMs: Number(stats.shaderWarmMs.toFixed(1)),
      contextLostCount: stats.contextLostCount,
      sectorCount: stats.sectorCount,
      batchRebuilds: stats.batchRebuilds,
      batchMs: Number(stats.batchMs.toFixed(2)),
      earlyZActive: stats.earlyZActive,
      uploadsLastFrame: stats.uploadsLastFrame,
      peakUploads: stats.peakUploads,
      autoRenderDist: stats.autoRenderDist,
      frameChunkCount: stats.frameChunkCount,
      haloChunkCount: stats.haloChunkCount,
      missingInFrame: stats.missingInFrame,
      greedyQuads: stats.greedyQuads,
      naiveFaces: stats.naiveFaces,
      greedySavingsPct: stats.naiveFaces > 0 ? Math.max(0, Math.round(((stats.naiveFaces - stats.greedyQuads) / stats.naiveFaces) * 100)) : 0,
      avgChunkBytes: stats.avgChunkBytes,
      heapMB: mem ? Number((mem.usedJSHeapSize / (1024 * 1024)).toFixed(1)) : null,
      totalFrames
    };
    return lastReportObj;
  }

  function formatReportText() {
    const r = computeSummary();
    const lines = [
      'AMPE 4.0 Performance Report (Binary Greedy 4.0 + Horizon Culler + Auto F+1)',
      `FPS (avg): ${r.estFps} | Frame: ${r.avgFrameMs} ms (p95 ${r.p95FrameMs} ms) | Stability: ${r.stabilityPct}%`,
      `Render: ${r.avgRenderMs} ms | Shadow: ${r.avgShadowMs} ms | Upload: ${r.avgUploadMs} ms | Batch: ${r.batchMs} ms`,
      `Draw Calls: ${r.drawCalls} | Triangles: ${r.triangles.toLocaleString()} | Geometries: ${r.geometries} | Textures: ${r.textures}`,
      `Auto Dist: ${r.autoRenderDist}/30 ch | Frame: ${r.frameChunkCount} (+${r.haloChunkCount} halo) | Missing: ${r.missingInFrame}`,
      `Chunks Loaded: ${r.loadedChunks} (${r.sectorCount} Mega-Sectors) | Cached: ${r.cachedChunks} (${r.cachedMB} MB) | Hit Rate: ${r.cacheHitRate}%`,
      `Binary Greedy 4.0: ${r.greedyQuads.toLocaleString()} quads vs ${r.naiveFaces.toLocaleString()} faces (${r.greedySavingsPct}% culled)`,
      `Culled (Sectors) — Frustum: ${r.frustumCulled} | Horizon/Slice: ${r.occlusionCulled} | Early-Z: ${r.earlyZActive ? 'ON' : 'Cave/Cutout'}`,
      `Uploads/fr Peak: ${r.peakUploads} | Shader Warmup: ${r.shaderWarmMs} ms | Workers Active: ${r.workerActive}` + (r.heapMB !== null ? ` | Heap: ${r.heapMB} MB` : '')
    ];
    return lines.join('\n');
  }

  function reset() {
    frameMsBuf.fill(0);
    renderMsBuf.fill(0);
    shadowMsBuf.fill(0);
    uploadMsBuf.fill(0);
    head = 0;
    filled = 0;
    stats.cacheHits = 0;
    stats.cacheMisses = 0;
  }

  const api = {
    stats,
    scheduler,
    recordFrame,
    trackCacheAdd,
    trackCacheRemove,
    clearCacheTracking,
    pickLeastBusyWorker,
    snapshot: computeSummary,
    report: formatReportText,
    reset
  };

  if (typeof window !== 'undefined') {
    window.__AMPE = api;
  }

  return api;
}
