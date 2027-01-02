// Unified Block & Item Registry for Creative Mode Inventory, Hotbar, World Meshing, and 3D Gameplay.
// Keep this module strictly DOM-free on initial import so terrain-worker.js can share constants directly.

export const BLOCK_TYPE_CODE = {
  grass: 1,
  dirt: 2,
  stone: 3,
  sand: 4,
  water: 5,
  cobble: 6,
  wood: 7,
  brick: 8,
  leaves: 9,
  log: 10,
  birch_log: 11,
  dark_wood: 12,
  gravel: 13,
  mossy_cobble: 14,
  obsidian: 15,
  coal_ore: 16,
  iron_ore: 17,
  gold_ore: 18,
  diamond_ore: 19,
  iron_block: 20,
  gold_block: 21,
  diamond_block: 22,
  emerald_block: 23,
  redstone_block: 24,
  crafting_table: 25,
  chest_block: 26,
  glowstone: 27,
  sea_lantern: 28,
  torch: 29,
  snow: 30,
  forest_grass: 31,
  meadow_grass: 32,
  island_grass: 33,
  alpine_stone: 34,
  spruce_leaves: 35,
  cactus: 36,
  sandstone: 37,
  ice: 38,
  flower_red: 39,
  flower_yellow: 40,
  flower_blue: 41,
  flower_white: 42
};

export const CODE_TO_BLOCK = Object.fromEntries(
  Object.entries(BLOCK_TYPE_CODE).map(([k, v]) => [v, k])
);

// sRGB hex colors used for meshing, particles, and item swatches.
export const BLOCK_HEX_COLORS = {
  grass: 0x62c84e,
  dirt: 0x865438,
  stone: 0x86909a,
  sand: 0xeedd92,
  water: 0x45aec4,
  cobble: 0x666c70,
  wood: 0xb5854b,
  brick: 0xa64d3f,
  leaves: 0x3b8f36,
  log: 0x6a4928,
  birch_log: 0xd9d4c7,
  dark_wood: 0x4f351e,
  gravel: 0x7b7775,
  mossy_cobble: 0x5d7657,
  obsidian: 0x251b33,
  coal_ore: 0x5c6064,
  iron_ore: 0x9b8e84,
  gold_ore: 0xb59c57,
  diamond_ore: 0x4ec9d4,
  iron_block: 0xcfd5db,
  gold_block: 0xf2c53d,
  diamond_block: 0x52e0d8,
  emerald_block: 0x3fd66a,
  redstone_block: 0xc92c22,
  crafting_table: 0xa16c3e,
  chest_block: 0x9e6b32,
  glowstone: 0xf2b94b,
  sea_lantern: 0xb8f2ee,
  torch: 0xffd269,
  snow: 0xeef5fa,
  forest_grass: 0x3d9941,
  meadow_grass: 0x7bd150,
  island_grass: 0x4dc25d,
  alpine_stone: 0x727d89,
  spruce_leaves: 0x265e40,
  cactus: 0x489c3a,
  sandstone: 0xd6ba74,
  ice: 0x9ad8ee,
  flower_red: 0xe04843,
  flower_yellow: 0xf2d141,
  flower_blue: 0x538ce0,
  flower_white: 0xf2f4f7
};

export const EMISSIVE_BLOCKS = new Set(['torch', 'glowstone', 'sea_lantern']);
export const NON_SOLID_BLOCKS = new Set(['torch', 'water', 'flower_red', 'flower_yellow', 'flower_blue', 'flower_white']);

function srgbToLinearChannel(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

// Pre-computed linear RGB Float32Arrays indexed by BLOCK_TYPE_CODE (0..43) for terrain-worker.js & game.js.
export const MAX_BLOCK_CODE = 44;
export const BLOCK_LIN_R = new Float32Array(MAX_BLOCK_CODE);
export const BLOCK_LIN_G = new Float32Array(MAX_BLOCK_CODE);
export const BLOCK_LIN_B = new Float32Array(MAX_BLOCK_CODE);
for (const [id, code] of Object.entries(BLOCK_TYPE_CODE)) {
  const hex = BLOCK_HEX_COLORS[id] ?? 0x858b8d;
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  BLOCK_LIN_R[code] = srgbToLinearChannel(r);
  BLOCK_LIN_G[code] = srgbToLinearChannel(g);
  BLOCK_LIN_B[code] = srgbToLinearChannel(b);
}

export const CREATIVE_MENU_IDS = ['grass', 'dirt', 'stone', 'torch', 'water_bucket', 'empty_bucket'];

export const CREATIVE_TABS = [
  { id: 'all', label: 'All Items', icon: 'grass' },
  { id: 'blocks', label: 'Blocks', icon: 'stone' },
  { id: 'utility', label: 'Light & Liquid', icon: 'torch' }
];

export const ITEMS = [
  { id: 'grass', name: 'Grass Block', cat: 'nature', isBlock: true, maxStack: 64, tags: 'grass dirt turf surface green' },
  { id: 'dirt', name: 'Dirt', cat: 'nature', isBlock: true, maxStack: 64, tags: 'soil earth mud' },
  { id: 'stone', name: 'Stone', cat: 'construction', isBlock: true, maxStack: 64, tags: 'rock smooth grey' },
  { id: 'torch', name: 'Torch', cat: 'lighting', isBlock: true, maxStack: 64, light: true, tags: 'light lamp flame glow fire' },
  { id: 'water_bucket', name: 'Water Bucket', cat: 'utility', isBlock: false, maxStack: 1, action: 'placeWater', hint: 'Use to place water', tags: 'bucket water liquid' },
  { id: 'empty_bucket', name: 'Empty Bucket', cat: 'utility', isBlock: false, maxStack: 1, action: 'emptyBucket', hint: 'Empty bucket', tags: 'bucket empty container' }
];

export const ITEM_MAP = new Map(ITEMS.map(it => [it.id, it]));
export const CREATIVE_ITEMS = CREATIVE_MENU_IDS.map(id => ITEM_MAP.get(id)).filter(Boolean);

export function filterCreativeItems(tabId = 'all', query = '') {
  const q = String(query || '').trim().toLowerCase();
  return CREATIVE_ITEMS.filter(it => {
    if (tabId === 'blocks' && !['grass', 'dirt', 'stone'].includes(it.id)) return false;
    if (tabId === 'utility' && !['torch', 'water_bucket', 'empty_bucket'].includes(it.id)) return false;
    if (!q) return true;
    return it.name.toLowerCase().includes(q) || it.id.toLowerCase().includes(q) || Boolean(it.tags && it.tags.includes(q));
  });
}

export function getItemDef(id) {
  return ITEM_MAP.get(id) || null;
}

export function isBlockItem(id) {
  const def = ITEM_MAP.get(id);
  return Boolean(def && def.isBlock && BLOCK_TYPE_CODE[id]);
}

export function getMiningSpeedMultiplier(heldId, targetBlockId) {
  const def = ITEM_MAP.get(heldId);
  if (!def || !def.toolType) return 1;
  const pickTargets = new Set(['stone', 'cobble', 'mossy_cobble', 'brick', 'obsidian', 'coal_ore', 'iron_ore', 'gold_ore', 'diamond_ore', 'iron_block', 'gold_block', 'diamond_block', 'emerald_block', 'redstone_block', 'sea_lantern', 'glowstone']);
  const shovelTargets = new Set(['grass', 'dirt', 'sand', 'gravel']);
  const axeTargets = new Set(['wood', 'dark_wood', 'log', 'birch_log', 'leaves', 'crafting_table', 'chest_block']);
  if (def.toolType === 'pickaxe' && pickTargets.has(targetBlockId)) return def.speedMult || 2;
  if (def.toolType === 'shovel' && shovelTargets.has(targetBlockId)) return def.speedMult || 2;
  if (def.toolType === 'axe' && axeTargets.has(targetBlockId)) return def.speedMult || 2;
  return 1.25;
}

export function getCategoryLabel(catId) {
  const found = CREATIVE_TABS.find(t => t.id === catId);
  return found ? found.label : 'Items';
}

// ===== Procedural Crisp 32x32 Pixel-Art & Isometric Block Icon Renderer =====
const iconUrlCache = new Map();

function shadeHex(hex, factor) {
  const r = Math.max(0, Math.min(255, Math.round(((hex >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((hex >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((hex & 255) * factor)));
  return `rgb(${r},${g},${b})`;
}

function drawIsoFace(ctx, pts, fill) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawIsoBlockSprite(ctx, id) {
  const topC = [16, 4], rightC = [27, 10], midC = [16, 16], leftC = [5, 10];
  const botLeft = [5, 22], botC = [16, 28], botRight = [27, 22];

  const hex = BLOCK_HEX_COLORS[id] ?? 0x858b8d;
  let topCol = shadeHex(hex, 1.12);
  let leftCol = shadeHex(hex, 0.90);
  let rightCol = shadeHex(hex, 0.70);

  if (id === 'grass') {
    topCol = '#62cf4a';
    leftCol = '#8b5034';
    rightCol = '#6f3e27';
  } else if (id === 'log') {
    topCol = '#b88b54';
    leftCol = '#6b4a29';
    rightCol = '#54391f';
  } else if (id === 'birch_log') {
    topCol = '#c9a66b';
    leftCol = '#e6e3da';
    rightCol = '#c9c4b8';
  } else if (id === 'crafting_table') {
    topCol = '#c4864b';
    leftCol = '#966133';
    rightCol = '#754b26';
  } else if (id === 'chest_block') {
    topCol = '#b87d3b';
    leftCol = '#9c672e';
    rightCol = '#7a4f21';
  }

  drawIsoFace(ctx, [topC, rightC, midC, leftC], topCol);
  drawIsoFace(ctx, [leftC, midC, botC, botLeft], leftCol);
  drawIsoFace(ctx, [midC, rightC, botRight, botC], rightCol);

  // Per-block pixel texture details
  if (id === 'grass') {
    // Solid grass green rim on upper quarter of left & right faces
    drawIsoFace(ctx, [leftC, midC, [16, 19.3], [5, 13.3]], '#56b33c');
    drawIsoFace(ctx, [midC, rightC, [27, 13.3], [16, 19.3]], '#44912f');
  } else if (id === 'dirt') {
    ctx.fillStyle = '#7d4c2c';
    ctx.fillRect(12, 8, 2, 2); ctx.fillRect(18, 10, 2, 2);
    ctx.fillRect(8, 17, 2, 2); ctx.fillRect(20, 17, 2, 2);
    ctx.fillStyle = '#c68a5d';
    ctx.fillRect(15, 7, 2, 1); ctx.fillRect(11, 20, 2, 2);
  } else if (id === 'stone' || id === 'cobble' || id === 'mossy_cobble') {
    ctx.fillStyle = id === 'mossy_cobble' ? '#3d6935' : '#52575a';
    ctx.fillRect(12, 8, 3, 2); ctx.fillRect(18, 11, 3, 2);
    ctx.fillRect(7, 15, 3, 2); ctx.fillRect(12, 19, 3, 2);
    ctx.fillRect(19, 16, 3, 2); ctx.fillRect(22, 20, 3, 2);
    if (id === 'cobble' || id === 'mossy_cobble') {
      ctx.fillStyle = id === 'mossy_cobble' ? '#679955' : '#969da1';
      ctx.fillRect(8, 18, 3, 2); ctx.fillRect(14, 10, 3, 1); ctx.fillRect(18, 19, 3, 2);
    }
  } else if (id === 'brick') {
    ctx.fillStyle = '#d4cbc3';
    for (let y = 14; y <= 23; y += 3) {
      ctx.fillRect(6, y, 9, 1);
      ctx.fillRect(17, y - 1, 9, 1);
    }
    ctx.fillRect(11, 7, 10, 1);
    ctx.fillRect(9, 10, 14, 1);
  } else if (id === 'wood' || id === 'dark_wood') {
    ctx.fillStyle = shadeHex(hex, 0.56);
    ctx.fillRect(9, 8, 14, 1); ctx.fillRect(7, 11, 18, 1);
    ctx.fillRect(6, 16, 9, 1); ctx.fillRect(6, 20, 9, 1);
    ctx.fillRect(17, 16, 9, 1); ctx.fillRect(17, 20, 9, 1);
  } else if (id === 'log' || id === 'birch_log') {
    ctx.fillStyle = id === 'log' ? '#4a321b' : '#2a2b2e';
    ctx.fillRect(8, 14, 2, 7); ctx.fillRect(12, 17, 2, 6);
    ctx.fillRect(19, 15, 3, 3); ctx.fillRect(23, 18, 2, 4);
    ctx.fillStyle = shadeHex(hex, 0.72);
    ctx.fillRect(13, 8, 6, 3);
  } else if (id === 'sand') {
    ctx.fillStyle = '#bfa663';
    ctx.fillRect(13, 9, 2, 1); ctx.fillRect(9, 17, 2, 1); ctx.fillRect(20, 18, 2, 1);
  } else if (id === 'gravel') {
    ctx.fillStyle = '#5c5856';
    ctx.fillRect(12, 9, 2, 2); ctx.fillRect(8, 16, 2, 2); ctx.fillRect(20, 17, 2, 2);
    ctx.fillStyle = '#999491';
    ctx.fillRect(17, 9, 2, 2); ctx.fillRect(11, 20, 2, 2);
  } else if (id === 'leaves') {
    ctx.fillStyle = '#256120';
    ctx.fillRect(12, 8, 3, 2); ctx.fillRect(7, 15, 3, 3); ctx.fillRect(19, 16, 3, 3);
    ctx.fillStyle = '#5dc253';
    ctx.fillRect(16, 10, 3, 2); ctx.fillRect(11, 19, 3, 2); ctx.fillRect(22, 19, 2, 2);
  } else if (id === 'coal_ore' || id === 'iron_ore' || id === 'gold_ore' || id === 'diamond_ore') {
    const speck = id === 'coal_ore' ? '#1e2024' : id === 'iron_ore' ? '#e3c7b4' : id === 'gold_ore' ? '#ffe052' : '#5ef7ff';
    ctx.fillStyle = speck;
    ctx.fillRect(13, 8, 3, 2); ctx.fillRect(19, 10, 2, 2);
    ctx.fillRect(8, 16, 3, 2); ctx.fillRect(12, 20, 2, 2);
    ctx.fillRect(19, 17, 3, 2); ctx.fillRect(23, 19, 2, 2);
  } else if (id === 'iron_block' || id === 'gold_block' || id === 'diamond_block' || id === 'emerald_block' || id === 'redstone_block') {
    ctx.strokeStyle = 'rgba(255,255,255,0.42)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(12, 8, 8, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(7, 13, 2, 7);
    ctx.fillRect(18, 14, 2, 7);
  } else if (id === 'glowstone' || id === 'sea_lantern') {
    ctx.fillStyle = id === 'glowstone' ? '#fff3a8' : '#ffffff';
    ctx.fillRect(12, 8, 8, 4);
    ctx.fillRect(7, 15, 6, 6);
    ctx.fillRect(19, 15, 6, 6);
    ctx.fillStyle = id === 'glowstone' ? '#b37122' : '#7ac7c2';
    ctx.fillRect(10, 17, 2, 2); ctx.fillRect(21, 17, 2, 2);
  } else if (id === 'crafting_table') {
    ctx.fillStyle = '#472c18';
    ctx.fillRect(12, 8, 8, 4);
    ctx.fillStyle = '#d1b07d';
    ctx.fillRect(14, 9, 4, 2);
    ctx.fillStyle = '#575c63';
    ctx.fillRect(8, 16, 2, 5); ctx.fillRect(11, 16, 2, 5);
  } else if (id === 'chest_block') {
    ctx.fillStyle = '#332210';
    ctx.fillRect(5, 13, 11, 1.5);
    ctx.fillRect(16, 13, 11, 1.5);
    ctx.fillStyle = '#d9dfe6';
    ctx.fillRect(9, 14, 3, 4);
  } else if (id === 'obsidian') {
    ctx.fillStyle = '#4d2c7a';
    ctx.fillRect(13, 8, 3, 2); ctx.fillRect(8, 17, 3, 3); ctx.fillRect(20, 15, 3, 3);
  } else if (id === 'water') {
    ctx.fillStyle = '#6ec6f5';
    ctx.fillRect(11, 9, 9, 1.5);
    ctx.fillRect(7, 16, 6, 1.5);
    ctx.fillRect(19, 18, 6, 1.5);
  }

  // Crisp pixel outline around cube silhouette
  ctx.strokeStyle = 'rgba(10, 13, 18, 0.72)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(topC[0], topC[1]);
  ctx.lineTo(rightC[0], rightC[1]);
  ctx.lineTo(botRight[0], botRight[1]);
  ctx.lineTo(botC[0], botC[1]);
  ctx.lineTo(botLeft[0], botLeft[1]);
  ctx.lineTo(leftC[0], leftC[1]);
  ctx.closePath();
  ctx.stroke();
}

function drawPixelGrid(ctx, grid, palette) {
  const s = 2; // 16x16 grid scaled to 32x32
  for (let y = 0; y < grid.length; y++) {
    const row = grid[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.' || !palette[ch]) continue;
      ctx.fillStyle = palette[ch];
      ctx.fillRect(x * s, y * s, s, s);
    }
  }
}

function drawSpecialItemSprite(ctx, id) {
  if (id === 'torch') {
    drawPixelGrid(ctx, [
      '.......YY.......',
      '......YOOY......',
      '......YFFY......',
      '......WWWW......',
      '.......WW.......',
      '.......BB.......',
      '.......BB.......',
      '.......bb.......',
      '.......BB.......',
      '.......bb.......',
      '.......BB.......',
      '.......bb.......',
      '.......BB.......',
      '.......dd.......',
      '................',
      '................'
    ], {
      Y: '#fff799', O: '#ffb833', F: '#ff7b1c', W: '#ffd24d',
      B: '#8c5a2b', b: '#6e431c', d: '#4a2b10'
    });
    return;
  }
  if (id === 'diamond_sword') {
    drawPixelGrid(ctx, [
      '............DD..',
      '...........DDD..',
      '..........DDD...',
      '.........DDD....',
      '........DDD.....',
      '.......DDD......',
      '..CC..DDD.......',
      '...CCDDD........',
      '....CCC.........',
      '...BBCC.........',
      '..BB..CC........',
      '.dd.............',
      'dd..............',
      '................',
      '................',
      '................'
    ], { D: '#69f7ed', C: '#2aa8a0', B: '#8c5a2b', d: '#4d3015' });
    return;
  }
  if (id === 'diamond_pickaxe' || id === 'iron_pickaxe') {
    const hi = id === 'diamond_pickaxe' ? '#69f7ed' : '#e6ebf0';
    const lo = id === 'diamond_pickaxe' ? '#2aa8a0' : '#9aa3ad';
    drawPixelGrid(ctx, [
      '................',
      '....HHHHHHHH....',
      '...HHLLLLLLHH...',
      '..HH......BBHH..',
      '.........BBB.HH.',
      '........BB....L.',
      '.......BB.......',
      '......BB........',
      '.....BB.........',
      '....BB..........',
      '...BB...........',
      '..BB............',
      '.dd.............',
      '................',
      '................',
      '................'
    ], { H: hi, L: lo, B: '#8c5a2b', d: '#523215' });
    return;
  }
  if (id === 'diamond_axe') {
    drawPixelGrid(ctx, [
      '................',
      '.......HHHHH....',
      '......HHHHHHH...',
      '......HHHLLHH...',
      '......HH.BB.....',
      '........BB......',
      '.......BB.......',
      '......BB........',
      '.....BB.........',
      '....BB..........',
      '...BB...........',
      '..BB............',
      '.dd.............',
      '................',
      '................',
      '................'
    ], { H: '#69f7ed', L: '#2aa8a0', B: '#8c5a2b', d: '#523215' });
    return;
  }
  if (id === 'diamond_shovel') {
    drawPixelGrid(ctx, [
      '...........HHHH.',
      '..........HHHHH.',
      '..........HHHLL.',
      '.........BBHH...',
      '........BB......',
      '.......BB.......',
      '......BB........',
      '.....BB.........',
      '....BB..........',
      '...BB...........',
      '..BB............',
      '.dd.............',
      '................',
      '................',
      '................',
      '................'
    ], { H: '#69f7ed', L: '#2aa8a0', B: '#8c5a2b', d: '#523215' });
    return;
  }
  if (id === 'water_bucket') {
    drawPixelGrid(ctx, [
      '................',
      '................',
      '...MMMMMMMMMM...',
      '..MMBBBBBBBBMM..',
      '..MMBBLLLLBBMM..',
      '...MMBBBBBBMM...',
      '...MMMMMMMMMM...',
      '....MMMMMMMM....',
      '....MMDDDDMM....',
      '.....MMMMMM.....',
      '.....MMDDDD.....',
      '......MMMM......',
      '................',
      '................',
      '................',
      '................'
    ], { M: '#b9c4cf', D: '#7b8591', B: '#4898aa', L: '#9adce0' });
    return;
  }
  if (id === 'empty_bucket') {
    drawPixelGrid(ctx, [
      '................',
      '................',
      '...MMMMMMMMMM...',
      '..MMSSSSSSSSMM..',
      '..MMSSIIIIISMM..',
      '...MMSSSSSSMM...',
      '...MMMMMMMMMM...',
      '....MMMMMMMM....',
      '....MMDDDDMM....',
      '.....MMMMMM.....',
      '.....MMDDDD.....',
      '......MMMM......',
      '................',
      '................',
      '................',
      '................'
    ], { M: '#b9c4cf', D: '#7b8591', S: '#4e5661', I: '#2f353d' });
    return;
  }
  if (id === 'feather') {
    drawPixelGrid(ctx, [
      '................',
      '..........WWWW..',
      '........WWWWWW..',
      '.......WWWWSS...',
      '......WWWWSS....',
      '.....WWWWSS.....',
      '....WWWWSS......',
      '...WWWSS........',
      '..WWSSS.........',
      '..WSS...........',
      '.SS.............',
      'SS..............',
      '................',
      '................',
      '................',
      '................'
    ], { W: '#f4f7fc', S: '#b4c0d4' });
    return;
  }
  if (id === 'clock') {
    drawPixelGrid(ctx, [
      '................',
      '.....GGGGGG.....',
      '...GGGGGGGGGG...',
      '..GGGSSSSSSGGG..',
      '..GGSSDDDDSSGG..',
      '.GGSSDDDDDDSSGG.',
      '.GGSSDDYYDDSSGG.',
      '.GGSSDDDDDDSSGG.',
      '.GGSSDDDDDDSSGG.',
      '..GGSSDDDDSSGG..',
      '..GGGSSSSSSGGG..',
      '...GGGGGGGGGG...',
      '.....GGGGGG.....',
      '................',
      '................',
      '................'
    ], { G: '#f2c53d', S: '#5d9be8', D: '#1b2642', Y: '#fff080' });
    return;
  }
  if (id === 'compass') {
    drawPixelGrid(ctx, [
      '................',
      '.....MMMMMM.....',
      '...MMGGGGGGMM...',
      '..MMGGSSSSGGMM..',
      '..MGGSSRRSSGGM..',
      '.MMGSSRRRRSSGMM.',
      '.MMGSSSSWWSSGMM.',
      '.MMGSSSSSSWWGMM.',
      '.MMGSSSSSSSSGMM.',
      '..MGGSSSSSSGGM..',
      '..MMGGSSSSGGMM..',
      '...MMGGGGGGMM...',
      '.....MMMMMM.....',
      '................',
      '................',
      '................'
    ], { M: '#a5aeb8', G: '#5c646e', S: '#252b34', R: '#e84848', W: '#e8eef5' });
    return;
  }
  if (id === 'spyglass') {
    drawPixelGrid(ctx, [
      '................',
      '...........GG...',
      '..........GDDG..',
      '.........GDDG...',
      '........ACCC....',
      '.......ACCC.....',
      '......GCCC......',
      '.....GCCC.......',
      '....ACCC........',
      '...ACCC.........',
      '..GLLG..........',
      '..GGG...........',
      '................',
      '................',
      '................',
      '................'
    ], { G: '#f2c53d', D: '#5ec9f5', A: '#b87635', C: '#8c5522', L: '#d99848' });
    return;
  }
  if (id === 'apple') {
    drawPixelGrid(ctx, [
      '................',
      '........BB......',
      '.......BGG......',
      '......BBGG......',
      '....RRRRRRRR....',
      '...RRWWWRRRRR...',
      '..RRRWWWRRRRRD..',
      '..RRRRRRRRRRRD..',
      '..RRRRRRRRRRRD..',
      '..RRRRRRRRRRDD..',
      '...RRRRRRRRDD...',
      '...RRRRRRRRDD...',
      '....RRRRRRDD....',
      '.....DDDDDD.....',
      '................',
      '................'
    ], { B: '#6e431c', G: '#58b847', R: '#e33b3b', W: '#ff9696', D: '#a81c24' });
    return;
  }
  if (id === 'bread') {
    drawPixelGrid(ctx, [
      '................',
      '................',
      '................',
      '....CCCCCCCC....',
      '...CCLLLLLLCC...',
      '..CCLLYYYYLLCC..',
      '..CCLYYYYYYLCC..',
      '..CCCCCCCCCCCC..',
      '..CDDDDDDDDDDC..',
      '...CDDDDDDDDC...',
      '...CCCCCCCCCC...',
      '....DDDDDDDD....',
      '................',
      '................',
      '................',
      '................'
    ], { C: '#8c531e', L: '#d99543', Y: '#f2be6b', D: '#b56e28' });
    return;
  }
  if (id === 'cooked_beef') {
    drawPixelGrid(ctx, [
      '................',
      '................',
      '.....DDDDDD.....',
      '...DDMMMMMMDD...',
      '..DMMHHHHHHMMD..',
      '..DMHLLLLLLHMD..',
      '..DMMHHHHHHMMD..',
      '..DDMMMMBBMMDD..',
      '...DDMMBBBBMD...',
      '....DDDDDDDD....',
      '.....DDDDDD.....',
      '................',
      '................',
      '................',
      '................',
      '................'
    ], { D: '#4a2114', M: '#7a3522', H: '#9e472f', L: '#c2654a', B: '#e8d8c5' });
    return;
  }
  drawIsoBlockSprite(ctx, id);
}

export function getItemIconUrl(id) {
  if (!id) return '';
  if (iconUrlCache.has(id)) return iconUrlCache.get(id);
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingEnabled = false;
  const def = ITEM_MAP.get(id);
  if (id === 'torch' || (def && !def.isBlock)) {
    drawSpecialItemSprite(ctx, id);
  } else {
    drawIsoBlockSprite(ctx, id);
  }
  const url = canvas.toDataURL('image/png');
  iconUrlCache.set(id, url);
  return url;
}
