// Interactive Developer Mode visualizers for procedural terrain tuning.
// Renders:
//   1. Fully customizable DefaultHeight(x) stepped profile curve with draggable,
//      addable, removable control points, numeric X/Y editing, and customizable cliff angle (1..90 deg).
//   2. Split Cartesian FBM Perlin Noise graph (min/max dashed bounds + coral wave)
//      paired with a live 1D terrain voxel cross-section slice (grass/dirt/sand/water).

import { evaluateHeightProfile, sanitizeProfilePoints, clamp01 } from './perlin.js';
import { sampleTerrainSlice, hydrologyAt, BIOME_NAME, BIOME_MAP_COLORS, BIOME_LABEL } from './terrain.js';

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
  profileCanvas,
  noiseCanvas,
  biomeMapCanvas,
  biomeStatsEl,
  statsEl,
  pointLabelEl,
  pointXInput,
  pointYInput,
  addPointBtn,
  removePointBtn,
  getConfig,
  onProfileChange,
  getSliceCenter,
}) {
  let dragIndex = -1;
  let hoverIndex = -1;
  let selectedIndex = 2;
  let activePointerId = null;

  const PAD = { left: 36, right: 16, top: 18, bottom: 26 };
  const DRAG_MIN_Y = -16;
  const DRAG_MAX_Y = 32;

  function getProfileBounds(pts) {
    let minY = -6;
    let maxY = 12;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i][1] < minY) minY = Math.floor(pts[i][1]) - 2;
      if (pts[i][1] > maxY) maxY = Math.ceil(pts[i][1]) + 2;
    }
    return { minY: Math.max(-18, minY), maxY: Math.min(34, maxY) };
  }

  function syncPointInspector(pts) {
    if (!pts.length) return;
    if (selectedIndex < 0 || selectedIndex >= pts.length) {
      selectedIndex = Math.min(pts.length - 1, 1);
    }
    const pt = pts[selectedIndex];
    const isEndpoint = selectedIndex === 0 || selectedIndex === pts.length - 1;
    if (pointLabelEl) {
      pointLabelEl.textContent = `Point #${selectedIndex + 1}/${pts.length}`;
    }
    if (pointXInput && document.activeElement !== pointXInput) {
      pointXInput.value = pt[0].toFixed(2);
      pointXInput.disabled = isEndpoint;
    }
    if (pointYInput && document.activeElement !== pointYInput) {
      pointYInput.value = String(pt[1]);
    }
    if (removePointBtn) {
      removePointBtn.disabled = isEndpoint || pts.length <= 2;
    }
    if (addPointBtn) {
      addPointBtn.disabled = pts.length >= 16;
    }
  }

  function renderProfileGraph() {
    if (!profileCanvas) return;
    const cfg = getConfig();
    const hmOn = cfg.mode === 'classic' || (cfg.mode !== 'normal' && cfg.heightmapEnabled !== false) || (cfg.mode === 'normal' && cfg.heightmapEnabled === true);
    const pts = sanitizeProfilePoints(cfg.profilePoints);
    const cliffAngle = cfg.cliffAngle ?? 88;
    syncPointInspector(pts);

    const { ctx, w, h } = resizeCanvasForDpr(profileCanvas, 340, 168);
    if (!ctx) return;

    const plotW = Math.max(40, w - PAD.left - PAD.right);
    const plotH = Math.max(40, h - PAD.top - PAD.bottom);
    const { minY, maxY } = getProfileBounds(pts);
    const ySpan = Math.max(1, maxY - minY);
    const toX = nx => PAD.left + clamp01(nx) * plotW;
    const toY = vy => PAD.top + (1 - (vy - minY) / ySpan) * plotH;

    // Background
    ctx.fillStyle = '#0d1318';
    ctx.fillRect(0, 0, w, h);

    // Grid lines
    ctx.lineWidth = 1;
    const yStep = ySpan > 22 ? 6 : ySpan > 12 ? 4 : 2;
    ctx.font = '10px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    for (let y = Math.ceil(minY / yStep) * yStep; y <= maxY; y += yStep) {
      const py = Math.round(toY(y)) + 0.5;
      ctx.strokeStyle = y === 0 ? 'rgba(56, 211, 200, 0.58)' : 'rgba(255, 255, 255, 0.08)';
      ctx.beginPath();
      ctx.moveTo(PAD.left, py);
      ctx.lineTo(w - PAD.right, py);
      ctx.stroke();

      ctx.fillStyle = y === 0 ? '#5ce1d6' : 'rgba(255, 255, 255, 0.55)';
      ctx.fillText(y > 0 ? `+${y}` : String(y), PAD.left - 6, py);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= 4; i++) {
      const nx = i * 0.25;
      const px = Math.round(toX(nx)) + 0.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.beginPath();
      ctx.moveTo(px, PAD.top);
      ctx.lineTo(px, h - PAD.bottom);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
      ctx.fillText(nx.toFixed(2), px, h - PAD.bottom + 6);
    }

    // Translucent water zone below sea level (y = 0)
    const zeroY = Math.max(PAD.top, Math.min(h - PAD.bottom, toY(0)));
    ctx.fillStyle = 'rgba(48, 172, 180, 0.14)';
    ctx.fillRect(PAD.left, zeroY, plotW, h - PAD.bottom - zeroY);

    // Subtle raw anchor polyline when cliffAngle < 90 or >= 90 to show control structure
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const px = toX(pts[i][0]);
      const py = toY(pts[i][1]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();

    // Filled terrain body under evaluated angle curve
    const samples = 400;
    ctx.beginPath();
    ctx.moveTo(toX(0), h - PAD.bottom);
    for (let i = 0; i <= samples; i++) {
      const nx = i / samples;
      const elev = evaluateHeightProfile(nx, pts, cliffAngle);
      ctx.lineTo(toX(nx), toY(elev));
    }
    ctx.lineTo(toX(1), h - PAD.bottom);
    ctx.closePath();
    const bodyGrad = ctx.createLinearGradient(0, PAD.top, 0, h - PAD.bottom);
    bodyGrad.addColorStop(0, 'rgba(130, 82, 48, 0.56)');
    bodyGrad.addColorStop(1, 'rgba(68, 46, 30, 0.25)');
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // Axes with arrows like the reference graph
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(PAD.left, h - PAD.bottom);
    ctx.lineTo(PAD.left, PAD.top - 4);
    ctx.moveTo(PAD.left, zeroY);
    ctx.lineTo(w - PAD.right + 4, zeroY);
    ctx.stroke();
    drawAxisArrow(ctx, PAD.left, PAD.top - 4, 0, -1, 'rgba(255,255,255,0.85)');
    drawAxisArrow(ctx, w - PAD.right + 4, zeroY, 1, 0, 'rgba(255,255,255,0.85)');

    // Sea-level dashed reference
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(84, 224, 214, 0.72)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(PAD.left, zeroY);
    ctx.lineTo(w - PAD.right, zeroY);
    ctx.stroke();
    ctx.restore();

    // Curve stroke colored by elevation using exact cliffAngle evaluation
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (let i = 1; i <= samples; i++) {
      const nx0 = (i - 1) / samples;
      const nx1 = i / samples;
      const y0 = evaluateHeightProfile(nx0, pts, cliffAngle);
      const y1 = evaluateHeightProfile(nx1, pts, cliffAngle);
      const midY = (y0 + y1) * 0.5;
      ctx.strokeStyle = midY < -0.05 ? '#3ec4d0' : midY < 0.25 ? '#b7db6d' : '#57d153';
      ctx.beginPath();
      ctx.moveTo(toX(nx0), toY(y0));
      ctx.lineTo(toX(nx1), toY(y1));
      ctx.stroke();
    }

    // Draggable / selectable control point handles
    for (let i = 0; i < pts.length; i++) {
      const px = toX(pts[i][0]);
      const py = toY(pts[i][1]);
      const isSelected = i === selectedIndex;
      const active = i === dragIndex || i === hoverIndex || isSelected;
      if (isSelected) {
        ctx.beginPath();
        ctx.arc(px, py, 8.2, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 226, 122, 0.65)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(px, py, active ? 6.2 : 4.6, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#ffe27a' : pts[i][1] < 0 ? '#5ce1d6' : pts[i][1] === 0 ? '#ebd286' : '#6be45e';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#0d1318';
      ctx.stroke();

      if (i === dragIndex || i === hoverIndex) {
        const label = `(${pts[i][0].toFixed(2)}, ${pts[i][1] > 0 ? '+' : ''}${pts[i][1]})`;
        ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
        const tw = ctx.measureText(label).width + 10;
        const bx = Math.max(PAD.left, Math.min(w - PAD.right - tw, px - tw * 0.5));
        const by = py > PAD.top + 24 ? py - 22 : py + 10;
        ctx.fillStyle = 'rgba(13, 19, 24, 0.92)';
        ctx.fillRect(bx, by, tw, 16);
        ctx.strokeStyle = 'rgba(255, 226, 122, 0.6)';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, tw, 16);
        ctx.fillStyle = '#fff5cf';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + tw * 0.5, by + 8);
      }
    }

    // Minimal corner badges: active angle + Sea 0
    ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillStyle = hmOn ? 'rgba(110, 214, 255, 0.86)' : 'rgba(255, 138, 138, 0.72)';
    ctx.fillText(hmOn ? `${Math.round(cliffAngle)}°` : 'HEIGHT MAP OFF', w - PAD.right - 2, 3);
    ctx.font = '10px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.48)';
    ctx.fillText('Sea 0', w - PAD.right - 2, Math.max(PAD.top + 2, zeroY - 12));

    if (!hmOn) {
      ctx.fillStyle = 'rgba(13, 19, 24, 0.62)';
      ctx.fillRect(0, 0, w, h);
    }
  }

  function renderNoiseCrossSection() {
    if (!noiseCanvas) return;
    const cfg = getConfig();
    const center = getSliceCenter ? getSliceCenter() : { x: 0, z: 0 };
    const count = 96;
    const step = 2;
    const startX = Math.round(center.x) - Math.floor((count * step) / 2);
    const slice = sampleTerrainSlice(startX, Math.round(center.z), count, step);

    const { ctx, w, h } = resizeCanvasForDpr(noiseCanvas, 340, 210);
    if (!ctx) return;

    // Background
    ctx.fillStyle = '#0d1318';
    ctx.fillRect(0, 0, w, h);

    const seaLevel = cfg.seaLevel ?? 0;
    const topPlotH = Math.round(h * 0.46);
    const sliceTop = topPlotH + 14;
    const plotW = Math.max(40, w - PAD.left - PAD.right - 22);
    const plotRight = PAD.left + plotW;

    // --- PART 1: Cartesian FBM Perlin Noise Graph matching the user's reference image ---
    const noiseTop = 14;
    const noiseBottom = topPlotH - 4;
    const noiseH = Math.max(36, noiseBottom - noiseTop);
    const minLineY = noiseTop + noiseH * 0.72; // blue -- min
    const maxLineY = noiseTop + noiseH * 0.24; // green -- max

    // Crisp square Cartesian grid
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    const cols = 16;
    const cellW = plotW / cols;
    for (let i = 0; i <= cols; i++) {
      const gx = Math.round(PAD.left + i * cellW) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, noiseTop);
      ctx.lineTo(gx, noiseBottom);
      ctx.stroke();
    }
    const rows = 6;
    for (let j = 0; j <= rows; j++) {
      const gy = Math.round(noiseTop + (j / rows) * noiseH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(PAD.left, gy);
      ctx.lineTo(plotRight, gy);
      ctx.stroke();
    }

    // Center white Cartesian Y axis + min-baseline white X axis with arrows
    const axisX = Math.round(PAD.left + plotW * 0.5) + 0.5;
    const axisY = Math.round(minLineY) + 0.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(axisX, noiseBottom);
    ctx.lineTo(axisX, noiseTop - 2);
    ctx.moveTo(PAD.left, axisY);
    ctx.lineTo(plotRight + 2, axisY);
    ctx.stroke();
    drawAxisArrow(ctx, axisX, noiseTop - 2, 0, -1, '#ffffff');
    drawAxisArrow(ctx, plotRight + 2, axisY, 1, 0, '#ffffff');

    // Dashed green max line & dashed blue min line
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#62d96b';
    ctx.beginPath();
    ctx.moveTo(PAD.left, Math.round(maxLineY) + 0.5);
    ctx.lineTo(plotRight + 10, Math.round(maxLineY) + 0.5);
    ctx.stroke();

    ctx.strokeStyle = '#6ea8f5';
    ctx.beginPath();
    ctx.moveTo(PAD.left, axisY);
    ctx.lineTo(plotRight + 10, axisY);
    ctx.stroke();
    ctx.restore();

    ctx.font = '10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#8ee694';
    ctx.fillText('max', plotRight + 13, maxLineY);
    ctx.fillStyle = '#99c4ff';
    ctx.fillText('min', plotRight + 13, minLineY);

    // Coral-red rotated multi-octave FBM noise curve oscillating cleanly inside [min, max]
    const perlinOn = cfg.mode === 'classic' || cfg.perlinEnabled !== false;
    ctx.save();
    ctx.strokeStyle = perlinOn ? '#e56b58' : 'rgba(229, 107, 88, 0.25)';
    ctx.lineWidth = perlinOn ? 2.0 : 1.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < slice.length; i++) {
      const cx = PAD.left + ((i + 0.5) / slice.length) * plotW;
      const t = clamp01(slice[i].detail);
      const ny = minLineY - t * (minLineY - maxLineY);
      if (i === 0) ctx.moveTo(cx, ny);
      else ctx.lineTo(cx, ny);
    }
    ctx.stroke();
    if (!perlinOn) {
      ctx.fillStyle = 'rgba(13, 19, 24, 0.56)';
      ctx.fillRect(PAD.left, noiseTop - 2, plotW + 32, noiseH + 6);
      ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = 'rgba(255, 138, 138, 0.85)';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText('PERLIN OFF', plotRight, noiseTop);
    }
    ctx.restore();

    // --- PART 2: Live 1D Voxel Terrain Cross-Section Slice ---
    let minH = Infinity;
    let maxH = -Infinity;
    let maxCliff = 0;
    let waterCount = 0;
    let waterSandCount = 0;
    let drySandCount = 0;

    for (let i = 0; i < slice.length; i++) {
      const s = slice[i];
      if (s.h < minH) minH = s.h;
      if (s.h > maxH) maxH = s.h;
      if (i > 0) {
        const diff = Math.abs(s.h - slice[i - 1].h);
        if (diff > maxCliff) maxCliff = diff;
      }
      if (s.waterTop > s.h) waterCount++;
      if (s.isSand) {
        if (s.waterTop > s.h) waterSandCount++;
        else drySandCount++;
      }
    }

    const bottomY = h - 22;
    const sliceH = Math.max(36, bottomY - sliceTop);
    const viewMinY = Math.min(seaLevel - 4, minH - 1);
    const viewMaxY = Math.max(seaLevel + 11, maxH + 2);
    const ySpan = Math.max(1, viewMaxY - viewMinY);
    const colW = plotW / slice.length;
    const toY = vy => sliceTop + (1 - (vy - viewMinY) / ySpan) * sliceH;

    // Subtle elevation grid for voxel slice
    const yStep = ySpan > 16 ? 6 : ySpan > 10 ? 4 : 2;
    ctx.font = '10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    for (let y = Math.ceil(viewMinY / yStep) * yStep; y <= viewMaxY; y += yStep) {
      const py = Math.round(toY(y)) + 0.5;
      ctx.strokeStyle = y === seaLevel ? 'rgba(56, 211, 200, 0.45)' : 'rgba(255, 255, 255, 0.06)';
      ctx.beginPath();
      ctx.moveTo(PAD.left, py);
      ctx.lineTo(plotRight, py);
      ctx.stroke();
      ctx.fillStyle = y === seaLevel ? '#5ce1d6' : 'rgba(255, 255, 255, 0.48)';
      ctx.fillText(y > 0 && seaLevel === 0 ? `+${y}` : String(y), PAD.left - 6, py);
    }

    for (let i = 0; i < slice.length; i++) {
      const s = slice[i];
      const cx = PAD.left + i * colW;
      const topY = toY(s.h);

      if (s.waterTop > s.h) {
        const wTopY = toY(s.waterTop);
        ctx.fillStyle = 'rgba(58, 189, 198, 0.44)';
        ctx.fillRect(cx, wTopY, Math.ceil(colW) + 0.5, Math.max(0, topY - wTopY));
        ctx.fillStyle = '#6cf0f5';
        ctx.fillRect(cx, wTopY, Math.ceil(colW) + 0.5, 1.4);
      }

      ctx.fillStyle = s.biomeName === 'mountain' && s.h > seaLevel + 14
        ? '#727d89'
        : s.biomeName === 'sand'
          ? '#d6ba74'
          : '#754829';
      ctx.fillRect(cx, topY, Math.ceil(colW) + 0.5, Math.max(0, bottomY - topY));

      const surfHex = s.isSand
        ? '#ebd286'
        : s.biomeName === 'snow' || (s.biomeName === 'mountain' && s.h >= seaLevel + 24)
          ? '#eef5fa'
          : (BIOME_MAP_COLORS[s.biomeName] || '#57d153');
      ctx.fillStyle = surfHex;
      ctx.fillRect(cx, topY, Math.ceil(colW) + 0.5, s.isSand ? 3 : 2.8);
    }

    // Center X marker
    const midX = PAD.left + plotW * 0.5;
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(midX, sliceTop);
    ctx.lineTo(midX, bottomY);
    ctx.stroke();
    ctx.restore();

    // Minimal x-axis labels
    ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`X ${startX}`, PAD.left, bottomY + 5);
    ctx.textAlign = 'center';
    ctx.fillText(`Z ${Math.round(center.z)}`, midX, bottomY + 5);
    ctx.textAlign = 'right';
    ctx.fillText(`X ${startX + count * step}`, plotRight, bottomY + 5);

    // Compact corner legend at top-left
    const legendItems = [
      ['#e56b58', 'FBM'],
      ['#57d153', 'Grass'],
      ['#ebd286', 'Sand'],
      ['#5ce1d6', 'Water'],
    ];
    let lx = PAD.left + 4;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let i = 0; i < legendItems.length; i++) {
      ctx.fillStyle = legendItems[i][0];
      ctx.fillRect(lx, 3, 8, 5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.76)';
      ctx.fillText(legendItems[i][1], lx + 11, 1);
      lx += 48;
    }

    if (statsEl) {
      const total = Math.max(1, slice.length);
      const waterPct = Math.round((waterCount / total) * 100);
      const waterSandPct = Math.round((waterSandCount / total) * 100);
      const fmt = v => (v > 0 && seaLevel === 0 ? `+${v}` : String(v));
      const hmOn = cfg.mode === 'classic' || (cfg.mode === 'normal' ? cfg.heightmapEnabled === true : cfg.heightmapEnabled !== false);
      const formulaLabel = cfg.mode === 'normal'
        ? `Normal World (No Height Map)${cfg.cavesEnabled ? ' · Caves' : ''}${cfg.erosionEnabled ? ' · Erosion' : ''}${cfg.riversEnabled ? ' · Rivers' : ''}`
        : cfg.mode === 'classic'
          ? 'Classic'
          : hmOn && perlinOn
            ? 'y = DefaultHeight + Perlin'
            : hmOn
              ? 'y = DefaultHeight(x,z)'
              : perlinOn
                ? 'y = perlin(x,z)'
                : 'y = +1 (Flat)';
      statsEl.textContent =
        `${formulaLabel} · Range ${fmt(minH)}..${fmt(maxH)} · Cliff ${maxCliff} blk · Water ${waterPct}%`;
    }
  }

  function renderBiomeMap() {
    if (!biomeMapCanvas) return;
    const cfg = getConfig();
    const center = getSliceCenter ? getSliceCenter() : { x: 0, z: 0 };
    const { ctx, w, h } = resizeCanvasForDpr(biomeMapCanvas, 340, 260);
    if (!ctx) return;

    const rows = 56;
    const aspect = Math.max(1, Math.min(4.2, w / Math.max(1, h)));
    const cols = Math.round(rows * aspect);
    const step = 12;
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

    // Spawn (0,0) marker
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

    if (biomeStatsEl) {
      const total = Math.max(1, cols * rows);
      const pct = name => Math.round(((counts[name] || 0) / total) * 100);
      const parts = ['forest', 'meadow', 'island', 'mountain', 'sand', 'snow', 'ocean', 'plain']
        .map(k => `${BIOME_LABEL[k]} ${pct(k)}%`);
      biomeStatsEl.textContent = `${parts.join(' · ')} · Rivers ${rivers}`;
    }
  }

  function render() {
    renderBiomeMap();
    renderProfileGraph();
    renderNoiseCrossSection();
  }

  function getPointerLocal(e) {
    const rect = profileCanvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      w: rect.width || 340,
      h: rect.height || 168,
    };
  }

  function findNearestHandle(local, pts) {
    const plotW = Math.max(40, local.w - PAD.left - PAD.right);
    const plotH = Math.max(40, local.h - PAD.top - PAD.bottom);
    const { minY, maxY } = getProfileBounds(pts);
    const ySpan = Math.max(1, maxY - minY);
    let bestIdx = -1;
    let bestDist = 18;
    for (let i = 0; i < pts.length; i++) {
      const px = PAD.left + clamp01(pts[i][0]) * plotW;
      const py = PAD.top + (1 - (pts[i][1] - minY) / ySpan) * plotH;
      const d = Math.hypot(local.x - px, local.y - py);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function addPointAt(rawX, rawY) {
    const cfg = getConfig();
    if (cfg.mode === 'classic') return;
    const pts = sanitizeProfilePoints(cfg.profilePoints);
    if (pts.length >= 16) return;
    const nx = Math.max(0.02, Math.min(0.98, Math.round(rawX * 100) / 100));
    const ny = Math.max(DRAG_MIN_Y, Math.min(DRAG_MAX_Y, Math.round(rawY * 2) / 2));
    const updated = sanitizeProfilePoints([...pts, [nx, ny]]);
    selectedIndex = updated.findIndex(([px, py]) => Math.abs(px - nx) < 0.005 && Math.abs(py - ny) < 0.01);
    if (selectedIndex < 0) selectedIndex = Math.min(updated.length - 1, 1);
    if (onProfileChange) onProfileChange(updated, true);
    render();
  }

  function removePointAt(idx) {
    const cfg = getConfig();
    if (cfg.mode === 'classic') return;
    const pts = sanitizeProfilePoints(cfg.profilePoints);
    if (pts.length <= 2 || idx <= 0 || idx >= pts.length - 1) return;
    const updated = pts.filter((_, i) => i !== idx);
    selectedIndex = Math.max(0, Math.min(updated.length - 1, idx - 1));
    if (onProfileChange) onProfileChange(updated, true);
    render();
  }

  function handlePointerDown(e) {
    if (!profileCanvas || e.button === 2) return;
    const cfg = getConfig();
    if (cfg.mode === 'classic') return;
    const pts = sanitizeProfilePoints(cfg.profilePoints);
    const local = getPointerLocal(e);
    const idx = findNearestHandle(local, pts);
    if (idx < 0) return;
    e.preventDefault();
    dragIndex = idx;
    hoverIndex = idx;
    selectedIndex = idx;
    activePointerId = e.pointerId;
    try {
      profileCanvas.setPointerCapture(e.pointerId);
    } catch {}
    renderProfileGraph();
  }

  function handlePointerMove(e) {
    if (!profileCanvas) return;
    const cfg = getConfig();
    if (cfg.mode === 'classic') return;
    const pts = sanitizeProfilePoints(cfg.profilePoints);
    const local = getPointerLocal(e);

    if (dragIndex < 0) {
      const nextHover = findNearestHandle(local, pts);
      if (nextHover !== hoverIndex) {
        hoverIndex = nextHover;
        profileCanvas.style.cursor = hoverIndex >= 0 ? 'grab' : 'crosshair';
        renderProfileGraph();
      }
      return;
    }

    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    e.preventDefault();
    profileCanvas.style.cursor = 'grabbing';

    const plotW = Math.max(40, local.w - PAD.left - PAD.right);
    const plotH = Math.max(40, local.h - PAD.top - PAD.bottom);
    const { minY, maxY } = getProfileBounds(pts);
    const ySpan = Math.max(1, maxY - minY);

    const rawY = minY + (1 - (local.y - PAD.top) / plotH) * ySpan;
    const snappedY = Math.max(DRAG_MIN_Y, Math.min(DRAG_MAX_Y, Math.round(rawY * 2) / 2));
    let nextX = pts[dragIndex][0];
    if (dragIndex > 0 && dragIndex < pts.length - 1) {
      const rawX = (local.x - PAD.left) / plotW;
      const minX = pts[dragIndex - 1][0] + 0.01;
      const maxX = pts[dragIndex + 1][0] - 0.01;
      nextX = Math.max(minX, Math.min(maxX, Math.round(rawX * 100) / 100));
    }

    const updated = pts.map(([x, y], i) => (i === dragIndex ? [nextX, snappedY] : [x, y]));
    if (onProfileChange) onProfileChange(updated, false);
    render();
  }

  function handlePointerUp(e) {
    if (dragIndex < 0) return;
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    dragIndex = -1;
    activePointerId = null;
    if (profileCanvas) {
      profileCanvas.style.cursor = hoverIndex >= 0 ? 'grab' : 'crosshair';
      try {
        profileCanvas.releasePointerCapture(e.pointerId);
      } catch {}
    }
    const cfg = getConfig();
    if (onProfileChange) onProfileChange(sanitizeProfilePoints(cfg.profilePoints), true);
    render();
  }

  function handleDoubleClick(e) {
    if (!profileCanvas) return;
    const cfg = getConfig();
    if (cfg.mode === 'classic') return;
    const pts = sanitizeProfilePoints(cfg.profilePoints);
    const local = getPointerLocal(e);
    if (findNearestHandle(local, pts) >= 0) return;
    const plotW = Math.max(40, local.w - PAD.left - PAD.right);
    const plotH = Math.max(40, local.h - PAD.top - PAD.bottom);
    const { minY, maxY } = getProfileBounds(pts);
    const ySpan = Math.max(1, maxY - minY);
    const rawX = (local.x - PAD.left) / plotW;
    const rawY = minY + (1 - (local.y - PAD.top) / plotH) * ySpan;
    addPointAt(rawX, rawY);
  }

  function handleContextMenu(e) {
    if (!profileCanvas) return;
    const cfg = getConfig();
    if (cfg.mode === 'classic') return;
    const pts = sanitizeProfilePoints(cfg.profilePoints);
    const local = getPointerLocal(e);
    const idx = findNearestHandle(local, pts);
    if (idx > 0 && idx < pts.length - 1) {
      e.preventDefault();
      removePointAt(idx);
    }
  }

  const onPointXChange = () => {
    const cfg = getConfig();
    const pts = sanitizeProfilePoints(cfg.profilePoints);
    if (selectedIndex <= 0 || selectedIndex >= pts.length - 1) return;
    const val = Number(pointXInput.value);
    if (!Number.isFinite(val)) return;
    const minX = pts[selectedIndex - 1][0] + 0.01;
    const maxX = pts[selectedIndex + 1][0] - 0.01;
    const nextX = Math.max(minX, Math.min(maxX, Math.round(val * 100) / 100));
    const updated = pts.map(([x, y], i) => (i === selectedIndex ? [nextX, y] : [x, y]));
    if (onProfileChange) onProfileChange(updated, true);
    render();
  };

  const onPointYChange = () => {
    const cfg = getConfig();
    const pts = sanitizeProfilePoints(cfg.profilePoints);
    if (selectedIndex < 0 || selectedIndex >= pts.length) return;
    const val = Number(pointYInput.value);
    if (!Number.isFinite(val)) return;
    const nextY = Math.max(DRAG_MIN_Y, Math.min(DRAG_MAX_Y, Math.round(val * 2) / 2));
    const updated = pts.map(([x, y], i) => (i === selectedIndex ? [x, nextY] : [x, y]));
    if (onProfileChange) onProfileChange(updated, true);
    render();
  };

  const onAddClick = () => {
    const cfg = getConfig();
    const pts = sanitizeProfilePoints(cfg.profilePoints);
    if (pts.length >= 16) return;
    // Find widest horizontal gap or split right of selected point
    let bestI = 0;
    let bestSpan = -1;
    for (let i = 0; i < pts.length - 1; i++) {
      const span = pts[i + 1][0] - pts[i][0];
      if (span > bestSpan) {
        bestSpan = span;
        bestI = i;
      }
    }
    const midX = (pts[bestI][0] + pts[bestI + 1][0]) * 0.5;
    const midY = (pts[bestI][1] + pts[bestI + 1][1]) * 0.5;
    addPointAt(midX, midY);
  };

  const onRemoveClick = () => {
    removePointAt(selectedIndex);
  };

  if (profileCanvas) {
    profileCanvas.style.touchAction = 'none';
    profileCanvas.style.cursor = 'crosshair';
    profileCanvas.addEventListener('pointerdown', handlePointerDown);
    profileCanvas.addEventListener('pointermove', handlePointerMove);
    profileCanvas.addEventListener('pointerup', handlePointerUp);
    profileCanvas.addEventListener('pointercancel', handlePointerUp);
    profileCanvas.addEventListener('dblclick', handleDoubleClick);
    profileCanvas.addEventListener('contextmenu', handleContextMenu);
    profileCanvas.addEventListener('pointerleave', () => {
      if (dragIndex < 0 && hoverIndex !== -1) {
        hoverIndex = -1;
        renderProfileGraph();
      }
    });
  }
  if (pointXInput) pointXInput.addEventListener('change', onPointXChange);
  if (pointYInput) pointYInput.addEventListener('change', onPointYChange);
  if (addPointBtn) addPointBtn.addEventListener('click', onAddClick);
  if (removePointBtn) removePointBtn.addEventListener('click', onRemoveClick);

  function destroy() {
    if (profileCanvas) {
      profileCanvas.removeEventListener('pointerdown', handlePointerDown);
      profileCanvas.removeEventListener('pointermove', handlePointerMove);
      profileCanvas.removeEventListener('pointerup', handlePointerUp);
      profileCanvas.removeEventListener('pointercancel', handlePointerUp);
      profileCanvas.removeEventListener('dblclick', handleDoubleClick);
      profileCanvas.removeEventListener('contextmenu', handleContextMenu);
    }
    if (pointXInput) pointXInput.removeEventListener('change', onPointXChange);
    if (pointYInput) pointYInput.removeEventListener('change', onPointYChange);
    if (addPointBtn) addPointBtn.removeEventListener('click', onAddClick);
    if (removePointBtn) removePointBtn.removeEventListener('click', onRemoveClick);
  }

  return { render, destroy };
}
