// Interactive Developer Mode visualizers for the pure procedural terrain engine (No Height Map).
// Renders:
//   1. Wide-span 2D Voronoi Biome, Temperature/Moisture Climate, Rare Ocean/Island, & River Network Map
//   2. True 2D Vertical Cross-Section (X x Y) visualizing 3D density caves, caverns, mountain overhangs,
//      subsurface strata (sandstone/alpine stone/dirt/stone), water channels, and temperature ribbon.

import {
  sampleTerrainCrossSection2D,
  hydrologyAt,
  BIOME_NAME,
  BIOME_MAP_COLORS,
  BIOME_LABEL,
} from './terrain.js';

function resizeCanvasForDpr(canvas, fallbackW, fallbackH) {
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(120, Math.round(rect.width || fallbackW));
  const cssH = Math.max(90, Math.round(rect.height || fallbackH));
  const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  const pxW = Math.round(cssW * dpr);
  const pxH = Math.round(cssH * dpr);
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  return { ctx, w: cssW, h: cssH };
}

function drawAxisArrow(ctx, x, y, dx, dy, color = 'rgba(255,255,255,0.85)') {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  if (Math.abs(dy) > Math.abs(dx)) {
    const dir = dy < 0 ? -1 : 1;
    ctx.moveTo(x, y + dir * 5);
    ctx.lineTo(x - 3.5, y - dir * 3);
    ctx.lineTo(x + 3.5, y - dir * 3);
  } else {
    const dir = dx > 0 ? 1 : -1;
    ctx.moveTo(x + dir * 5, y);
    ctx.lineTo(x - dir * 3, y - 3.5);
    ctx.lineTo(x - dir * 3, y + 3.5);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function createTerrainGraphs({
  noiseCanvas,
  biomeMapCanvas,
  biomeStatsEl,
  statsEl,
  getConfig,
  getSliceCenter,
}) {
  const PAD = { left: 36, right: 16, top: 20, bottom: 22 };

  function renderCrossSection() {
    if (!noiseCanvas) return;
    const cfg = getConfig();
    const center = getSliceCenter ? getSliceCenter() : { x: 0, z: 0 };
    const cols = 112;
    const stepX = 3;
    const yMin = -28;
    const yMax = 44;
    const startX = Math.round(center.x) - Math.floor((cols * stepX) / 2);
    const slice = sampleTerrainCrossSection2D(startX, Math.round(center.z), cols, stepX, yMin, yMax);

    const { ctx, w, h } = resizeCanvasForDpr(noiseCanvas, 340, 220);
    if (!ctx) return;

    ctx.fillStyle = '#0d1318';
    ctx.fillRect(0, 0, w, h);

    const seaLevel = cfg.seaLevel ?? 0;
    const plotW = Math.max(60, w - PAD.left - PAD.right);
    const plotRight = PAD.left + plotW;

    // Top Temperature & Moisture climate ribbon
    const ribbonY = 14;
    const ribbonH = 8;
    const colW = plotW / cols;
    for (let i = 0; i < cols; i++) {
      const col = slice.columns[i];
      const cx = PAD.left + i * colW;
      // Cold (#5ec8ff) -> Temperate (#73cf6a) -> Hot (#f59c42)
      const t = col.temp;
      const r = t < 0.5 ? Math.round(94 + (t * 2) * 21) : Math.round(115 + ((t - 0.5) * 2) * 130);
      const g = t < 0.5 ? Math.round(200 + (t * 2) * 7) : Math.round(207 - ((t - 0.5) * 2) * 51);
      const b = t < 0.5 ? Math.round(255 - (t * 2) * 149) : Math.round(106 - ((t - 0.5) * 2) * 40);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(cx, ribbonY, Math.ceil(colW) + 0.5, ribbonH);
    }
    ctx.font = '10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillText('Temp', PAD.left - 5, ribbonY + ribbonH * 0.5);

    // X x Y Geological Section
    const plotTop = ribbonY + ribbonH + 10;
    const bottomY = h - PAD.bottom;
    const sliceH = Math.max(60, bottomY - plotTop);

    let minH = Infinity;
    let maxH = -Infinity;
    let maxCliff = 0;
    let waterCols = 0;
    for (let i = 0; i < cols; i++) {
      const c = slice.columns[i];
      if (c.h < minH) minH = c.h;
      if (c.h > maxH) maxH = c.h;
      if (i > 0) {
        const diff = Math.abs(c.h - slice.columns[i - 1].h);
        if (diff > maxCliff) maxCliff = diff;
      }
      if (c.waterTop > c.h) waterCols++;
    }

    const viewMinY = Math.max(yMin, Math.min(seaLevel - 20, minH - 6));
    const viewMaxY = Math.min(yMax, Math.max(seaLevel + 24, maxH + 4));
    const ySpan = Math.max(8, viewMaxY - viewMinY);
    const cellH = sliceH / ySpan;
    const toY = vy => plotTop + (1 - (vy - viewMinY) / ySpan) * sliceH;

    // Subtle elevation grid lines
    const yStep = ySpan > 36 ? 12 : 8;
    ctx.lineWidth = 1;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let y = Math.ceil(viewMinY / yStep) * yStep; y <= viewMaxY; y += yStep) {
      const py = Math.round(toY(y)) + 0.5;
      ctx.strokeStyle = y === seaLevel ? 'rgba(56, 211, 200, 0.52)' : 'rgba(255, 255, 255, 0.06)';
      ctx.beginPath();
      ctx.moveTo(PAD.left, py);
      ctx.lineTo(plotRight, py);
      ctx.stroke();
      ctx.fillStyle = y === seaLevel ? '#5ce1d6' : 'rgba(255, 255, 255, 0.5)';
      ctx.fillText(y > 0 && seaLevel === 0 ? `+${y}` : String(y), PAD.left - 5, py);
    }

    // Draw each X column and its vertical 3D voxel strata & caves
    const rawSpan = slice.ySpan;
    for (let i = 0; i < cols; i++) {
      const c = slice.columns[i];
      const cx = PAD.left + i * colW;
      const cw = Math.ceil(colW) + 0.5;

      // Water above terrain if submerged
      if (c.waterTop > c.h) {
        const wTopY = Math.max(plotTop, toY(c.waterTop + 0.8));
        const bedY = Math.min(bottomY, toY(c.h));
        if (bedY > wTopY) {
          ctx.fillStyle = 'rgba(46, 174, 210, 0.45)';
          ctx.fillRect(cx, wTopY, cw, bedY - wTopY);
          ctx.fillStyle = '#6cf0f5';
          ctx.fillRect(cx, wTopY, cw, 1.5);
        }
      }

      // Draw voxel layers inside view window [viewMinY .. min(viewMaxY, c.h)]
      const topBlock = Math.min(Math.floor(viewMaxY), c.h);
      const lowBlock = Math.ceil(viewMinY);
      for (let y = lowBlock; y <= topBlock; y++) {
        const mIdx = i * rawSpan + (y - slice.yMin);
        const state = slice.solidMask[mIdx];
        const pyTop = toY(y + 1);
        const pyBot = toY(y);
        const rectH = Math.max(1, pyBot - pyTop + 0.4);

        if (state === 2) {
          // Carved 3D cave / overhang air space
          ctx.fillStyle = '#1b1629';
          ctx.fillRect(cx, pyTop, cw, rectH);
          continue;
        }
        if (state !== 1) continue;

        let color = '#5e646e'; // deep stone
        if (y === c.h) {
          color = c.isSand
            ? '#ebd286'
            : c.biomeName === 'snow' || (c.biomeName === 'mountain' && c.h >= seaLevel + 24)
              ? '#eef5fa'
              : (BIOME_MAP_COLORS[c.biomeName] || '#62c84e');
        } else if (c.biomeName === 'sand') {
          color = y > c.h - 4 ? '#dfc46f' : y > c.h - 10 ? '#c49b56' : '#5e646e';
        } else if (c.biomeName === 'mountain' && c.h >= seaLevel + 14) {
          color = '#747f8c';
        } else if (y > c.h - 4) {
          color = '#7a4b2b'; // dirt subsurface
        }
        ctx.fillStyle = color;
        ctx.fillRect(cx, pyTop, cw, rectH);
      }
    }

    // White axes + arrows
    ctx.strokeStyle = 'rgba(255,255,255,0.68)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(PAD.left, bottomY);
    ctx.lineTo(PAD.left, plotTop - 2);
    ctx.moveTo(PAD.left, bottomY);
    ctx.lineTo(plotRight + 2, bottomY);
    ctx.stroke();
    drawAxisArrow(ctx, PAD.left, plotTop - 2, 0, -1, 'rgba(255,255,255,0.85)');
    drawAxisArrow(ctx, plotRight + 2, bottomY, 1, 0, 'rgba(255,255,255,0.85)');

    // Center player X marker
    const midX = PAD.left + plotW * 0.5;
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(midX, plotTop);
    ctx.lineTo(midX, bottomY);
    ctx.stroke();
    ctx.restore();

    // Footer coords
    ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`X ${startX}`, PAD.left, bottomY + 5);
    ctx.textAlign = 'center';
    ctx.fillText(`Z ${Math.round(center.z)}`, midX, bottomY + 5);
    ctx.textAlign = 'right';
    ctx.fillText(`X ${startX + cols * stepX}`, plotRight, bottomY + 5);

    // Compact legend at top-left
    const legendItems = [
      ['#62c84e', 'Surface'],
      ['#7a4b2b', 'Subsoil'],
      ['#5e646e', 'Stone'],
      ['#1b1629', '3D Cave'],
      ['#5ce1d6', 'Water'],
    ];
    let lx = PAD.left;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let i = 0; i < legendItems.length; i++) {
      ctx.fillStyle = legendItems[i][0];
      ctx.fillRect(lx, 2, 8, 6);
      if (legendItems[i][0] === '#1b1629') {
        ctx.strokeStyle = 'rgba(180,150,255,0.6)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(lx, 2, 8, 6);
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.fillText(legendItems[i][1], lx + 11, 0);
      lx += i === 1 ? 56 : i === 3 ? 62 : 54;
    }

    if (statsEl) {
      const waterPct = Math.round((waterCols / Math.max(1, cols)) * 100);
      const fmt = v => (v > 0 && seaLevel === 0 ? `+${v}` : String(v));
      const features = [
        cfg.cavesEnabled ? `3D Caves (${slice.caveCount})` : 'Caves Off',
        cfg.erosionEnabled ? 'Erosion On' : 'Erosion Off',
        cfg.riversEnabled ? 'Rivers On' : 'Rivers Off',
      ].join(' · ');
      statsEl.textContent = `${features} · Y ${fmt(minH)}..${fmt(maxH)} · Max Cliff ${maxCliff} · Water ${waterPct}%`;
    }
  }

  function renderBiomeMap() {
    if (!biomeMapCanvas) return;
    const cfg = getConfig();
    const center = getSliceCenter ? getSliceCenter() : { x: 0, z: 0 };
    const { ctx, w, h } = resizeCanvasForDpr(biomeMapCanvas, 340, 340);
    if (!ctx) return;

    const spanXTarget = [1600, 3400, 5600].includes(Number(cfg.biomeMapSpan)) ? Number(cfg.biomeMapSpan) : 3400;
    const cols = 192;
    const step = spanXTarget / cols;
    const rows = Math.max(64, Math.round(cols * (h / Math.max(1, w))));
    const halfCols = cols * 0.5;
    const halfRows = rows * 0.5;
    const cx = Math.round(center.x);
    const cz = Math.round(center.z);
    const cellW = w / cols;
    const cellH = h / rows;
    const seaLevel = cfg.seaLevel ?? 0;

    const counts = {};
    for (const name of BIOME_NAME) counts[name] = 0;
    let rivers = 0;
    let waterCells = 0;

    ctx.fillStyle = '#0d1318';
    ctx.fillRect(0, 0, w, h);

    for (let gz = 0; gz < rows; gz++) {
      const wz = Math.round(cz + (gz - halfRows + 0.5) * step);
      for (let gx = 0; gx < cols; gx++) {
        const wx = Math.round(cx + (gx - halfCols + 0.5) * step);
        const info = hydrologyAt(wx, wz);
        const biomeName = BIOME_NAME[info.biomeId] || 'plain';
        counts[biomeName]++;
        if (info.isRiver) rivers++;
        if (info.waterTop !== -32768 && info.h < info.waterTop) waterCells++;

        let hex = BIOME_MAP_COLORS[biomeName] || '#62c84e';
        if (info.isRiver) {
          hex = '#26b6e0';
        } else if (biomeName === 'mountain' && info.h >= seaLevel + 24) {
          hex = '#e8f1f8';
        } else if (biomeName === 'ocean' && info.h < seaLevel - 8) {
          hex = '#185978';
        }
        ctx.fillStyle = hex;
        ctx.fillRect(gx * cellW, gz * cellH, Math.ceil(cellW + 0.5), Math.ceil(cellH + 0.5));

        const elevShade = Math.max(-0.18, Math.min(0.2, (info.h - seaLevel) * 0.008));
        if (Math.abs(elevShade) > 0.015) {
          ctx.fillStyle = elevShade > 0
            ? `rgba(255,255,255,${elevShade.toFixed(3)})`
            : `rgba(0,0,0,${(-elevShade).toFixed(3)})`;
          ctx.fillRect(gx * cellW, gz * cellH, Math.ceil(cellW + 0.5), Math.ceil(cellH + 0.5));
        }
      }
    }

    // Spawn (0,0) yellow marker
    const spanX = cols * step;
    const spanZ = rows * step;
    const sx = ((0 - (cx - spanX * 0.5)) / spanX) * w;
    const sz = ((0 - (cz - spanZ * 0.5)) / spanZ) * h;
    if (sx >= 5 && sx <= w - 5 && sz >= 5 && sz <= h - 5) {
      ctx.strokeStyle = '#111820';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sx, sz, 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#ffe27a';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sz, 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Player center crosshair
    const px = w * 0.5;
    const py = h * 0.5;
    ctx.strokeStyle = 'rgba(0,0,0,0.72)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(px - 6, py); ctx.lineTo(px + 6, py);
    ctx.moveTo(px, py - 6); ctx.lineTo(px, py + 6);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(px - 6, py); ctx.lineTo(px + 6, py);
    ctx.moveTo(px, py - 6); ctx.lineTo(px, py + 6);
    ctx.stroke();

    // Crisp scale badge top-left
    const spanLabel = `${Math.round(spanX)}×${Math.round(spanZ)} blks`;
    ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
    const tw = ctx.measureText(spanLabel).width + 10;
    ctx.fillStyle = 'rgba(13, 19, 24, 0.78)';
    ctx.fillRect(8, 8, tw, 17);
    ctx.fillStyle = '#eaf3fa';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(spanLabel, 13, 16.5);

    if (biomeStatsEl) {
      const total = Math.max(1, cols * rows);
      const pct = name => Math.round(((counts[name] || 0) / total) * 100);
      const waterTotalPct = ((waterCells / total) * 100).toFixed(1);
      const parts = ['forest', 'meadow', 'plain', 'mountain', 'sand', 'snow', 'ocean', 'island']
        .map(k => `${BIOME_LABEL[k]} ${pct(k)}%`);
      biomeStatsEl.textContent = `${parts.join(' · ')} · Water ${waterTotalPct}% · Rivers ${rivers}`;
    }
  }

  function render() {
    renderBiomeMap();
    renderCrossSection();
  }

  function destroy() {}

  return { render, destroy };
}
