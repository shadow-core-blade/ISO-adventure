// Central game settings. Keep defaults here so every system reads one source of truth.
import { DEFAULT_HEIGHT_PROFILE, sanitizeProfilePoints } from './perlin.js';

const SETTINGS_STORAGE_KEY = 'iso_adventure_settings_v1';

export const DEFAULT_KEYBINDS = {
  moveForward: 'KeyW',
  moveBackward: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  jumpFlyUp: 'Space',
  flyDown: 'ShiftLeft',
  sprint: 'ControlLeft',
  toggleFly: 'KeyG',
  toggleMining: 'KeyM',
  fovUp: 'KeyQ',
  fovDown: 'KeyE',
  resetCamera: 'KeyC',
  openInventory: 'KeyR',
  openSettings: 'KeyP',
  openChat: 'KeyT',
  openCommand: 'Slash',
  mineBlock: 'Mouse0',
  placeBlock: 'Mouse2'
};

export const DEFAULT_CONTROLLER_BINDS = {
  flyDown: 0,       // A button: Sneak / Fly Down
  jumpFlyUp: 1,     // B button: Jump / 2x Fly / Fly Up
  toggleMining: 3,  // Y button
  openInventory: 2, // X button: Open Inventory
  hotbarPrev: 4,    // L1 / LB: Previous Hotbar Slot
  hotbarNext: 5,    // R1 / RB: Next Hotbar Slot
  mineBlock: 6,     // L2 / LT: Mine Block
  placeBlock: 7,    // R2 / RT: Place Block
  openSettings: 8,  // Select / View
  openChat: 14,     // D-Pad Left (in Buttons mode)
  resetCamera: 10,  // L3
  centerCursor: 11, // R3
  toggleFly: -1     // 2x B (or rebindable)
};

export const DEFAULT_SETTINGS = {
  cameraFov: 55,
  arrowTurn: 1,
  speed: 6,
  chunkSpeed: 20,
  renderDistance: 30,
  maxRenderDistance: 30,
  terrainMode: 'normal',
  terrainSeed: 191943758,
  terrainHeightmapEnabled: false,
  terrainPerlinEnabled: true,
  terrainCavesEnabled: true,
  terrainErosionEnabled: true,
  terrainRiversEnabled: true,
  terrainOctaves: 4,
  terrainFrequency: 0.011,
  terrainLacunarity: 2.05,
  terrainPersistence: 0.48,
  terrainAmplitude: 1.5,
  terrainScale: 1.0,
  terrainCliffAngle: 88,
  terrainMapRotation: 0,
  terrainCliffSharpness: 0.0,
  terrainWarpStrength: 28,
  terrainMinHeight: -48,
  terrainMaxHeight: 96,
  terrainSandBiomes: true,
  terrainSandCoverage: 14,
  terrainCliffStyle: 'dirt',
  tileGridEnabled: true,
  tileGridOpacity: 14,
  terrainProfilePoints: DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]),
  simulationDistance: 16,
  vsync: false,
  maxFps: 60,
  resolution: 100,
  streamStep: 12,
  reusableChunkMeshes: 8,
  outlineWidth: 0.04,
  selectionWidth: 0.025,
  selectionMode: 'outline',
  highlightOpacity: 0.35,
  highlightColor: 'black',
  outlineColor: '#000000',
  adaptiveResolution: false,
  enhancedShaders: false,
  shaderQuality: 'standard',
  shaderSpecular: 55,
  shaderRimLight: 45,
  shaderMicroDetail: 50,
  shaderAerialScattering: 60,
  shaderVibrancy: 105,
  shaderSunBloom: 40,
  miningRadius: 20,
  miningHeight: 8,
  autoBlockTransparency: true,
  transparencyOpacity: 70,
  transparencyRadius: 20,
  cursorSize: 12,
  cursorOutline: 1,
  invertCursor: false,
  cursorSensitivity: 1,
  invertCameraY: false,
  blockBreakDelay: 260,
  shadowsEnabled: true,
  shadowQuality: 'high',
  shadowOpacity: 55,
  shadowDistance: 40,
  shadowSoftness: 50,
  shadowBias: 50,
  shadowSunAngle: 0,
  shadowColorTint: 'cool',
  fogEnabled: true,
  fogStartPercent: 52,
  fogDensity: 100,
  fogHeightFalloff: 0,
  fogColorMode: 'auto',
  controllerDeadzone: 0.14,
  cursorCurve: 'smooth',
  cursorCurvePoints: [
    { x: 0.25, y: 0.14 },
    { x: 0.50, y: 0.44 },
    { x: 0.75, y: 0.78 }
  ],
  controllerCamSpeed: 1,
  controllerVibration: true,
  hotbarHoldCycle: true,
  hotbarHoldDelay: 250,
  hotbarCycleInterval: 95,
  blockNativeKeyboard: true,
  deviceDefaultKeyboard: false,
  virtualKeyboard: true,
  vkHideWithKeyboard: true,
  vkScale: 90,
  vkOpacity: 92,
  vkPosition: 'bottom-center',
  vkLayout: 'qwerty',
  vkRepeatSpeed: 'normal',
  vkShowHints: true,
  vkSounds: true,
  vkVibration: true,
  realWorldTime: false,
  miningRange: 8,
  smoothLighting: true,
  graphicsQuality: 'medium',
  viewBobbing: true,
  brightness: 100,
  dayNightCycle: true,
  timeOfDay: 0.16,
  autoSave: true,
  showCoordinates: true,
  showFps: true,
  fontSize: 14,
  uiSize: 100,
  hudSize: 100,
  hudOpacity: 75,
  hudTheme: 'dark',
  hotbarRadius: 4,
  hotbarSlotAlpha: 74,
  invBgBlur: 6,
  invBgDim: 40,
  invScale: 90,
  invOpacity: 96,
  invSlotBorder: 1,
  invCornerRadius: 4,
  soundEnabled: true,
  masterVolume: 80,
  sfxVolume: 80,
  footstepVolume: 65,
  ambientVolume: 35,
  uiSounds: true,
  language: 'en',
  playerName: 'Explorer',
  playerSkin: 'classic',
  customSkinDataUrl: null,
  gameMode: 'creative',
  fallDamage: true,
  hungerEnabled: true,
  hotbarSlot: 0,
  inventorySlots: null,
  settingsVersion: 42,
  optPreset: 'balanced',
  renderBackend: 'auto',
  maxPixelRatio: 2,
  idleHalfRate: false,
  shadowUpdateRate: 2,
  shadowFilterMode: 'pcf4',
  blobShadowOnly: false,
  shadowCircleSegments: 20,
  outlinesEnabled: true,
  outlineDrawDistance: 0,
  simpleCliffs: false,
  ambientOcclusion: true,
  simpleLighting: false,
  toneMappingCurve: true,
  simpleTorch: false,
  torchUpdateStep: 1,
  dayNightUpdateRate: 0,
  discardUnlitVoid: false,
  simpleFog: false,
  fogCutoffScale: 100,
  tightFarClip: false,
  cameraOcclusionCheck: true,
  transparencyMaxDist: 24,
  chunkPrefetchMode: 'full',
  blockParticles: 'full',
  selectionHighlightShell: true,
  sharedOutlineIndices: true,
  shadowIdleCache: true,
  shadowFrustumCull: true,
  lightUniformCache: true,
  cachePointerRect: true,
  ddaOcclusionRays: true,
  audioAutoCleanup: true,
  pauseHiddenTab: true,
  workerThreads: 0,
  chunkUploadBudgetMs: 6.5,
  chunkUploadPerFrame: 20,
  ampeAdaptiveScheduler: true,
  ampePredictiveLoading: true,
  ampeOcclusionCulling: true,
  ampeInstancedParticles: true,
  touchControlsMode: 'auto',
  touchMoveStyle: 'joystick',
  touchScale: 100,
  touchOpacity: 80,
  touchCamSensitivity: 1.0,
  touchPlaceDelay: 420,
  touchAutoSprint: true,
  touchInvertY: false,
  touchHaptics: true,
  touchSwapLayout: false,
  touchHideOnController: true,
  touchHideOnKeyboard: true,
  touchLayout: {},
  keybinds: { ...DEFAULT_KEYBINDS },
  controllerBinds: { ...DEFAULT_CONTROLLER_BINDS }
};

export const OPT_PRESETS = {
  max: {
    adaptiveResolution: false,
    maxPixelRatio: 2,
    idleHalfRate: false,
    shadowUpdateRate: 1,
    shadowFilterMode: 'pcf9',
    blobShadowOnly: false,
    shadowCircleSegments: 20,
    outlinesEnabled: true,
    outlineDrawDistance: 0,
    simpleCliffs: false,
    ambientOcclusion: true,
    simpleLighting: false,
    toneMappingCurve: true,
    enhancedShaders: true,
    shaderQuality: 'high',
    shaderSpecular: 70,
    shaderRimLight: 60,
    shaderMicroDetail: 65,
    shaderAerialScattering: 75,
    shaderVibrancy: 112,
    shaderSunBloom: 55,
    simpleTorch: false,
    torchUpdateStep: 1,
    dayNightUpdateRate: 0,
    discardUnlitVoid: false,
    simpleFog: false,
    fogCutoffScale: 100,
    tightFarClip: false,
    cameraOcclusionCheck: true,
    transparencyMaxDist: 24,
    chunkPrefetchMode: 'full',
    blockParticles: 'full',
    selectionHighlightShell: true,
    ampeAdaptiveScheduler: true,
    ampePredictiveLoading: true,
    ampeOcclusionCulling: true,
    ampeInstancedParticles: true
  },
  balanced: {
    adaptiveResolution: false,
    maxPixelRatio: 1.5,
    idleHalfRate: true,
    shadowUpdateRate: 2,
    shadowFilterMode: 'pcf4',
    blobShadowOnly: false,
    shadowCircleSegments: 12,
    outlinesEnabled: true,
    outlineDrawDistance: 10,
    simpleCliffs: false,
    ambientOcclusion: true,
    simpleLighting: false,
    toneMappingCurve: true,
    enhancedShaders: false,
    shaderQuality: 'standard',
    simpleTorch: true,
    torchUpdateStep: 2,
    dayNightUpdateRate: 1000,
    discardUnlitVoid: false,
    simpleFog: true,
    fogCutoffScale: 90,
    tightFarClip: true,
    cameraOcclusionCheck: true,
    transparencyMaxDist: 16,
    chunkPrefetchMode: 'reduced',
    blockParticles: 'reduced',
    selectionHighlightShell: true,
    ampeAdaptiveScheduler: true,
    ampePredictiveLoading: true,
    ampeOcclusionCulling: true,
    ampeInstancedParticles: true
  },
  low: {
    adaptiveResolution: true,
    maxPixelRatio: 1,
    idleHalfRate: true,
    shadowUpdateRate: 4,
    shadowFilterMode: 'hard',
    blobShadowOnly: false,
    shadowCircleSegments: 8,
    outlinesEnabled: true,
    outlineDrawDistance: 6,
    simpleCliffs: true,
    ambientOcclusion: false,
    simpleLighting: true,
    toneMappingCurve: false,
    simpleTorch: true,
    torchUpdateStep: 2,
    dayNightUpdateRate: 3000,
    discardUnlitVoid: true,
    simpleFog: true,
    fogCutoffScale: 75,
    tightFarClip: true,
    cameraOcclusionCheck: false,
    transparencyMaxDist: 12,
    chunkPrefetchMode: 'reduced',
    blockParticles: 'reduced',
    selectionHighlightShell: false,
    ampeAdaptiveScheduler: true,
    ampePredictiveLoading: true,
    ampeOcclusionCulling: true,
    ampeInstancedParticles: true
  },
  ultra: {
    adaptiveResolution: true,
    maxPixelRatio: 1,
    idleHalfRate: true,
    shadowUpdateRate: 4,
    shadowFilterMode: 'hard',
    blobShadowOnly: true,
    shadowCircleSegments: 8,
    outlinesEnabled: false,
    outlineDrawDistance: 0,
    simpleCliffs: true,
    ambientOcclusion: false,
    simpleLighting: true,
    toneMappingCurve: false,
    simpleTorch: true,
    torchUpdateStep: 3,
    dayNightUpdateRate: 5000,
    discardUnlitVoid: true,
    simpleFog: true,
    fogCutoffScale: 60,
    tightFarClip: true,
    cameraOcclusionCheck: false,
    transparencyMaxDist: 8,
    chunkPrefetchMode: 'off',
    blockParticles: 'off',
    selectionHighlightShell: false,
    ampeAdaptiveScheduler: true,
    ampePredictiveLoading: true,
    ampeOcclusionCulling: true,
    ampeInstancedParticles: true
  }
};

const LEGACY_STARTER_IDS = ['grass', 'dirt', 'stone', 'torch', 'cobble', 'wood', 'brick', 'sand', 'diamond_pickaxe'];
const STARTER_HOTBAR_IDS = ['grass', 'dirt', 'stone', 'torch', 'water_bucket', 'empty_bucket'];

export function createStarterInventorySlots() {
  const arr = new Array(36).fill(null);
  for (let i = 0; i < STARTER_HOTBAR_IDS.length; i++) {
    const id = STARTER_HOTBAR_IDS[i];
    arr[i] = { id, count: id === 'water_bucket' ? 1 : 64 };
  }
  return arr;
}

function sanitizeInventorySlots(raw) {
  if (!Array.isArray(raw) || raw.length !== 36) return createStarterInventorySlots();
  return raw.map(entry => {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !entry.id) return null;
    const count = Math.max(1, Math.min(64, Math.round(Number(entry.count) || 1)));
    return { id: entry.id, count };
  });
}

export const settings = {
  ...DEFAULT_SETTINGS,
  inventorySlots: createStarterInventorySlots(),
  cursorCurvePoints: DEFAULT_SETTINGS.cursorCurvePoints.map(p => ({ ...p })),
  terrainProfilePoints: DEFAULT_SETTINGS.terrainProfilePoints.map(([x, y]) => [x, y]),
  keybinds: { ...DEFAULT_KEYBINDS },
  controllerBinds: { ...DEFAULT_CONTROLLER_BINDS }
};

function sanitizeCurvePoints(raw) {
  if (!Array.isArray(raw) || raw.length !== 3) {
    return DEFAULT_SETTINGS.cursorCurvePoints.map(p => ({ ...p }));
  }
  const pts = raw.map((p, i) => {
    const def = DEFAULT_SETTINGS.cursorCurvePoints[i];
    const x = p && typeof p.x === 'number' && Number.isFinite(p.x) ? Math.max(0.06, Math.min(0.94, p.x)) : def.x;
    const y = p && typeof p.y === 'number' && Number.isFinite(p.y) ? Math.max(0, Math.min(1, p.y)) : def.y;
    return { x, y };
  }).sort((a, b) => a.x - b.x);
  for (let i = 0; i < pts.length; i++) {
    const minX = i === 0 ? 0.06 : pts[i - 1].x + 0.06;
    const maxX = 0.94 - (pts.length - 1 - i) * 0.06;
    pts[i].x = Math.max(minX, Math.min(maxX, pts[i].x));
  }
  return pts;
}

export function loadSettings() {
  if (typeof localStorage === 'undefined') return settings;
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return settings;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return settings;
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
      if (k === 'keybinds' && parsed.keybinds && typeof parsed.keybinds === 'object') {
        for (const bk of Object.keys(DEFAULT_KEYBINDS)) {
          if (typeof parsed.keybinds[bk] === 'string' && parsed.keybinds[bk]) {
            settings.keybinds[bk] = parsed.keybinds[bk];
          }
        }
        continue;
      }
      if (k === 'controllerBinds' && parsed.controllerBinds && typeof parsed.controllerBinds === 'object') {
        for (const ck of Object.keys(DEFAULT_CONTROLLER_BINDS)) {
          if (typeof parsed.controllerBinds[ck] === 'number' && Number.isInteger(parsed.controllerBinds[ck]) && parsed.controllerBinds[ck] >= -1) {
            settings.controllerBinds[ck] = parsed.controllerBinds[ck];
          }
        }
        continue;
      }
      if (k === 'cursorCurvePoints') {
        settings.cursorCurvePoints = sanitizeCurvePoints(parsed.cursorCurvePoints);
        continue;
      }
      if (k === 'terrainProfilePoints') {
        settings.terrainProfilePoints = sanitizeProfilePoints(parsed.terrainProfilePoints);
        continue;
      }
      if (k === 'inventorySlots') {
        settings.inventorySlots = sanitizeInventorySlots(parsed.inventorySlots);
        continue;
      }
      if (k === 'customSkinDataUrl') {
        settings.customSkinDataUrl = (typeof parsed.customSkinDataUrl === 'string' && parsed.customSkinDataUrl.startsWith('data:image/'))
          ? parsed.customSkinDataUrl
          : null;
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(parsed, k)) {
        const defVal = DEFAULT_SETTINGS[k];
        const nextVal = parsed[k];
        if (typeof defVal === typeof nextVal && (typeof nextVal !== 'number' || Number.isFinite(nextVal))) {
          settings[k] = nextVal;
        }
      }
    }
    if (typeof settings.controllerBinds.openChat !== 'number') settings.controllerBinds.openChat = DEFAULT_CONTROLLER_BINDS.openChat;
    if (typeof settings.controllerBinds.openSettings !== 'number') settings.controllerBinds.openSettings = DEFAULT_CONTROLLER_BINDS.openSettings;
    if (settings.controllerBinds.openChat === settings.controllerBinds.openSettings) {
      settings.controllerBinds.openSettings = DEFAULT_CONTROLLER_BINDS.openSettings;
      settings.controllerBinds.openChat = DEFAULT_CONTROLLER_BINDS.openChat;
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 2) {
      if (parsed.maxFps === 0) settings.maxFps = 60;
      settings.settingsVersion = 2;
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 3) {
      // Migrate controller defaults to A=Sneak/FlyDown, B=Jump/FlyUp, Start=Chat, Select=Settings.
      settings.controllerBinds = {
        ...settings.controllerBinds,
        flyDown: 0,
        jumpFlyUp: 1,
        openSettings: 8,
        openChat: 9
      };
      if (typeof settings.keybinds.sprint !== 'string') settings.keybinds.sprint = DEFAULT_KEYBINDS.sprint;
      if (typeof settings.keybinds.openChat !== 'string') settings.keybinds.openChat = DEFAULT_KEYBINDS.openChat;
      if (typeof settings.keybinds.openCommand !== 'string') settings.keybinds.openCommand = DEFAULT_KEYBINDS.openCommand;
      if (parsed.controllerDeadzone === 0.18) settings.controllerDeadzone = DEFAULT_SETTINGS.controllerDeadzone;
      settings.settingsVersion = 3;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 4) {
      // v4: L1 = Prev Hotbar, L2 = Next Hotbar, R1 = Mine Block, R2 = Place Block, R3 = Center Cursor, 2x B = Fly
      settings.controllerBinds = {
        ...settings.controllerBinds,
        hotbarPrev: 4,
        hotbarNext: 6,
        mineBlock: 5,
        placeBlock: 7,
        centerCursor: 11,
        toggleFly: -1
      };
      settings.hotbarSlot = Math.max(0, Math.min(8, Math.round(Number(settings.hotbarSlot) || 0)));
      settings.settingsVersion = 4;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 5) {
      // v5: L1 = Prev Hotbar, R1 = Next Hotbar, L2 = Mine Block, R2 = Place Block
      settings.controllerBinds = {
        ...settings.controllerBinds,
        hotbarPrev: 4,
        hotbarNext: 5,
        mineBlock: 6,
        placeBlock: 7
      };
      settings.settingsVersion = 5;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 6) {
      // v6: Start shifts D-Pad between Buttons mode (default) and Camera mode; D-Left opens Chat.
      if (settings.controllerBinds.openChat === 9) {
        settings.controllerBinds.openChat = 14;
      }
      settings.settingsVersion = 6;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 7) {
      if (settings.hudTheme === 'light') settings.hudTheme = 'dark-grey';
      if (!['dark', 'dark-grey', 'grey'].includes(settings.hudTheme)) settings.hudTheme = 'dark';
      settings.settingsVersion = 7;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 8) {
      settings.hotbarRadius = Math.max(0, Math.min(12, Math.round(Number(settings.hotbarRadius) || 0)));
      const a = Number(settings.hotbarSlotAlpha);
      settings.hotbarSlotAlpha = Number.isFinite(a) ? Math.max(15, Math.min(95, Math.round(a))) : 68;
      settings.settingsVersion = 8;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 9) {
      settings.hotbarRadius = 5;
      settings.hotbarSlotAlpha = 68;
      settings.settingsVersion = 9;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 10) {
      settings.hudTheme = 'dark';
      settings.hotbarRadius = 0;
      settings.hotbarSlotAlpha = 74;
      settings.settingsVersion = 10;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 11) {
      settings.hotbarRadius = 4;
      settings.hudSize = 70;
      settings.hudOpacity = 75;
      settings.settingsVersion = 11;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 12) {
      // v12: Inventory on keyboard R and controller X (btn 2); move Reset Camera to C and unbind X from Torch (D-Pad Down).
      if (settings.keybinds.resetCamera === 'KeyR') {
        settings.keybinds.resetCamera = 'KeyC';
      }
      if (!parsed.keybinds || typeof parsed.keybinds.openInventory !== 'string' || !parsed.keybinds.openInventory) {
        settings.keybinds.openInventory = 'KeyR';
      }
      if (settings.controllerBinds.toggleLight === 2) {
        settings.controllerBinds.toggleLight = -1;
      }
      if (!parsed.controllerBinds || typeof parsed.controllerBinds.openInventory !== 'number') {
        settings.controllerBinds.openInventory = 2;
      }
      settings.settingsVersion = 12;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 13) {
      settings.invBgBlur = 6;
      settings.invBgDim = 40;
      settings.invScale = 90;
      settings.invOpacity = 96;
      settings.invSlotBorder = 1;
      settings.invCornerRadius = 4;
      settings.settingsVersion = 13;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 16) {
      // v16: Enforce optimal defaults under the hood for removed micro-toggles.
      Object.assign(settings, OPT_PRESETS.max);
      settings.optPreset = 'max';
      settings.settingsVersion = 16;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 17) {
      settings.hotbarHoldCycle = true;
      settings.hotbarHoldDelay = 250;
      settings.hotbarCycleInterval = 95;
      settings.settingsVersion = 17;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 18) {
      settings.renderBackend = 'auto';
      settings.settingsVersion = 18;
      saveSettings();
    }
    if (!['auto', 'webgl2-high', 'webgl2-msaa', 'webgl2-low', 'webgl1', 'software'].includes(settings.renderBackend)) {
      settings.renderBackend = 'auto';
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 19) {
      settings.gameMode = 'creative';
      settings.inventorySlots = sanitizeInventorySlots(parsed.inventorySlots);
      settings.settingsVersion = 19;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 20) {
      // v20: Automatic frame+1 render distance (max 30), Resolution default 100%, optional High Shaders.
      settings.renderDistance = 30;
      settings.resolution = Number.isFinite(Number(parsed.resolution))
        ? Math.max(25, Math.min(100, Math.round(Number(parsed.resolution))))
        : 100;
      settings.adaptiveResolution = false;
      settings.enhancedShaders = Boolean(parsed.enhancedShaders);
      settings.shaderQuality = (parsed.shaderQuality === 'high' || parsed.shaderQuality === 'ultra')
        ? parsed.shaderQuality
        : 'standard';
      settings.settingsVersion = 20;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 21) {
      if (!parsed.graphicsQuality || parsed.graphicsQuality === 'high') {
        settings.graphicsQuality = parsed.enhancedShaders ? 'high' : 'medium';
      }
      settings.shaderSpecular = Number.isFinite(Number(parsed.shaderSpecular)) ? Math.max(0, Math.min(100, Math.round(Number(parsed.shaderSpecular)))) : 55;
      settings.shaderRimLight = Number.isFinite(Number(parsed.shaderRimLight)) ? Math.max(0, Math.min(100, Math.round(Number(parsed.shaderRimLight)))) : 45;
      settings.shaderMicroDetail = Number.isFinite(Number(parsed.shaderMicroDetail)) ? Math.max(0, Math.min(100, Math.round(Number(parsed.shaderMicroDetail)))) : 50;
      settings.shaderAerialScattering = Number.isFinite(Number(parsed.shaderAerialScattering)) ? Math.max(0, Math.min(100, Math.round(Number(parsed.shaderAerialScattering)))) : 60;
      settings.shaderVibrancy = Number.isFinite(Number(parsed.shaderVibrancy)) ? Math.max(75, Math.min(135, Math.round(Number(parsed.shaderVibrancy)))) : 105;
      settings.shaderSunBloom = Number.isFinite(Number(parsed.shaderSunBloom)) ? Math.max(0, Math.min(100, Math.round(Number(parsed.shaderSunBloom)))) : 40;
      settings.settingsVersion = 21;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 22) {
      if (!['auto', 'on', 'off'].includes(settings.touchControlsMode)) settings.touchControlsMode = 'auto';
      if (!['joystick', 'dpad'].includes(settings.touchMoveStyle)) settings.touchMoveStyle = 'joystick';
      settings.touchScale = Number.isFinite(Number(settings.touchScale)) ? Math.max(60, Math.min(140, Math.round(Number(settings.touchScale)))) : 100;
      settings.touchOpacity = Number.isFinite(Number(settings.touchOpacity)) ? Math.max(25, Math.min(100, Math.round(Number(settings.touchOpacity)))) : 80;
      settings.touchCamSensitivity = Number.isFinite(Number(settings.touchCamSensitivity)) ? Math.max(0.3, Math.min(2.5, Math.round(Number(settings.touchCamSensitivity) * 10) / 10)) : 1.0;
      settings.touchPlaceDelay = Number.isFinite(Number(settings.touchPlaceDelay)) ? Math.max(250, Math.min(700, Math.round(Number(settings.touchPlaceDelay) / 10) * 10)) : 420;
      settings.touchAutoSprint = settings.touchAutoSprint !== false;
      settings.touchInvertY = Boolean(settings.touchInvertY);
      settings.touchHaptics = settings.touchHaptics !== false;
      settings.touchSwapLayout = Boolean(settings.touchSwapLayout);
      settings.settingsVersion = 22;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 23) {
      settings.touchHideOnController = settings.touchHideOnController !== false;
      settings.touchHideOnKeyboard = settings.touchHideOnKeyboard !== false;
      settings.touchLayout = sanitizeTouchLayout(parsed.touchLayout);
      settings.settingsVersion = 23;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 24) {
      settings.deviceDefaultKeyboard = Boolean(parsed.deviceDefaultKeyboard === true);
      settings.blockNativeKeyboard = !settings.deviceDefaultKeyboard;
      settings.playerSkin = typeof parsed.playerSkin === 'string' && parsed.playerSkin ? parsed.playerSkin : 'classic';
      settings.vkPosition = 'bottom-center';
      settings.settingsVersion = 24;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 25) {
      settings.playerSkin = (parsed.playerSkin === 'custom' && settings.customSkinDataUrl) ? 'custom' : 'classic';
      settings.fallDamage = parsed.fallDamage !== false;
      settings.hungerEnabled = parsed.hungerEnabled !== false;
      settings.settingsVersion = 25;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 26) {
      if (Number(parsed.hudSize) === 70) {
        settings.hudSize = 100;
      }
      settings.settingsVersion = 26;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 27) {
      const slots = settings.inventorySlots;
      const isLegacyStarter = Array.isArray(slots) && slots.length === 36 &&
        LEGACY_STARTER_IDS.every((id, i) => slots[i] && slots[i].id === id) &&
        slots.slice(9).every(s => !s);
      if (isLegacyStarter) {
        settings.inventorySlots = createStarterInventorySlots();
      }
      settings.settingsVersion = 27;
      saveSettings();
    }
    settings.deviceDefaultKeyboard = settings.deviceDefaultKeyboard === true;
    settings.blockNativeKeyboard = !settings.deviceDefaultKeyboard;
    settings.customSkinDataUrl = (typeof settings.customSkinDataUrl === 'string' && settings.customSkinDataUrl.startsWith('data:image/'))
      ? settings.customSkinDataUrl
      : null;
    settings.playerSkin = (settings.playerSkin === 'custom' && settings.customSkinDataUrl) ? 'custom' : 'classic';
    settings.fallDamage = settings.fallDamage !== false;
    settings.hungerEnabled = settings.hungerEnabled !== false;
    if (!['auto', 'on', 'off'].includes(settings.touchControlsMode)) {
      settings.touchControlsMode = 'auto';
    }
    if (!['joystick', 'dpad'].includes(settings.touchMoveStyle)) {
      settings.touchMoveStyle = 'joystick';
    }
    settings.touchHideOnController = settings.touchHideOnController !== false;
    settings.touchHideOnKeyboard = settings.touchHideOnKeyboard !== false;
    settings.touchLayout = sanitizeTouchLayout(settings.touchLayout);
    if (!parsed.settingsVersion || parsed.settingsVersion < 28) {
      settings.maxRenderDistance = Number.isFinite(Number(parsed.maxRenderDistance))
        ? Math.max(6, Math.min(400, Math.round(Number(parsed.maxRenderDistance))))
        : 30;
      settings.fogStartPercent = Number.isFinite(Number(parsed.fogStartPercent))
        ? Math.max(10, Math.min(95, Math.round(Number(parsed.fogStartPercent))))
        : 52;
      settings.fogDensity = Number.isFinite(Number(parsed.fogDensity))
        ? Math.max(10, Math.min(200, Math.round(Number(parsed.fogDensity))))
        : 100;
      settings.fogHeightFalloff = Number.isFinite(Number(parsed.fogHeightFalloff))
        ? Math.max(0, Math.min(100, Math.round(Number(parsed.fogHeightFalloff))))
        : 0;
      settings.fogColorMode = ['auto', 'warm', 'cool', 'crisp'].includes(parsed.fogColorMode) ? parsed.fogColorMode : 'auto';
      settings.shadowSoftness = Number.isFinite(Number(parsed.shadowSoftness))
        ? Math.max(0, Math.min(100, Math.round(Number(parsed.shadowSoftness))))
        : 50;
      settings.shadowBias = Number.isFinite(Number(parsed.shadowBias))
        ? Math.max(0, Math.min(100, Math.round(Number(parsed.shadowBias))))
        : 50;
      settings.shadowSunAngle = Number.isFinite(Number(parsed.shadowSunAngle))
        ? Math.max(-90, Math.min(90, Math.round(Number(parsed.shadowSunAngle))))
        : 0;
      settings.shadowColorTint = ['cool', 'neutral', 'warm'].includes(parsed.shadowColorTint) ? parsed.shadowColorTint : 'cool';
      settings.settingsVersion = 28;
      saveSettings();
    }
    settings.maxRenderDistance = Math.max(6, Math.min(400, Math.round(Number(settings.maxRenderDistance) || 30)));
    settings.fogStartPercent = Math.max(10, Math.min(95, Math.round(Number(settings.fogStartPercent) || 52)));
    settings.fogDensity = Math.max(10, Math.min(200, Math.round(Number(settings.fogDensity) || 100)));
    settings.fogHeightFalloff = Math.max(0, Math.min(100, Math.round(Number(settings.fogHeightFalloff) || 0)));
    if (!['auto', 'warm', 'cool', 'crisp'].includes(settings.fogColorMode)) settings.fogColorMode = 'auto';
    settings.shadowSoftness = Math.max(0, Math.min(100, Math.round(Number(settings.shadowSoftness) ?? 50)));
    settings.shadowBias = Math.max(0, Math.min(100, Math.round(Number(settings.shadowBias) ?? 50)));
    settings.shadowSunAngle = Math.max(-90, Math.min(90, Math.round(Number(settings.shadowSunAngle) || 0)));
    if (!['cool', 'neutral', 'warm'].includes(settings.shadowColorTint)) settings.shadowColorTint = 'cool';
    if (!parsed.settingsVersion || parsed.settingsVersion < 29) {
      settings.terrainMode = parsed.terrainMode === 'classic' ? 'classic' : 'perlin';
      settings.terrainSeed = Number.isFinite(Number(parsed.terrainSeed)) ? (Math.round(Number(parsed.terrainSeed)) | 0) : 191943758;
      settings.terrainOctaves = Number.isFinite(Number(parsed.terrainOctaves)) ? Math.max(1, Math.min(6, Math.round(Number(parsed.terrainOctaves)))) : 4;
      settings.terrainFrequency = Number.isFinite(Number(parsed.terrainFrequency)) ? Math.max(0.005, Math.min(0.06, Number(parsed.terrainFrequency))) : 0.018;
      settings.terrainAmplitude = Number.isFinite(Number(parsed.terrainAmplitude)) ? Math.max(0, Math.min(24, Math.round(Number(parsed.terrainAmplitude)))) : 6;
      settings.terrainScale = Number.isFinite(Number(parsed.terrainScale)) ? Math.max(0.25, Math.min(4.0, Math.round(Number(parsed.terrainScale) * 100) / 100)) : 1.0;
      settings.terrainMinHeight = Number.isFinite(Number(parsed.terrainMinHeight)) ? Math.max(-64, Math.min(0, Math.round(Number(parsed.terrainMinHeight)))) : -32;
      settings.terrainMaxHeight = Number.isFinite(Number(parsed.terrainMaxHeight)) ? Math.max(20, Math.min(128, Math.round(Number(parsed.terrainMaxHeight)))) : 96;
      settings.settingsVersion = 29;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 30) {
      settings.terrainFrequency = 0.022;
      settings.terrainAmplitude = 2;
      settings.terrainMinHeight = -4;
      settings.terrainMaxHeight = 10;
      settings.settingsVersion = 30;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 31) {
      settings.terrainAmplitude = 1;
      settings.terrainLacunarity = 2.0;
      settings.terrainPersistence = 0.5;
      settings.terrainCliffSharpness = 0.16;
      settings.terrainWarpStrength = 18;
      settings.terrainProfilePoints = DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
      settings.settingsVersion = 31;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 32) {
      delete settings.terrainSandCoverage;
      settings.settingsVersion = 32;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 33) {
      settings.terrainFrequency = 0.042;
      settings.terrainAmplitude = 8;
      settings.terrainCliffSharpness = 0.0;
      settings.terrainWarpStrength = 6;
      settings.terrainMinHeight = -8;
      settings.terrainMaxHeight = 16;
      settings.terrainProfilePoints = DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
      settings.settingsVersion = 33;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 34) {
      settings.terrainAmplitude = 6.5;
      settings.terrainCliffAngle = 80;
      settings.terrainMapRotation = 0;
      settings.terrainProfilePoints = DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
      settings.settingsVersion = 34;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 35) {
      settings.terrainCliffAngle = 80;
      settings.settingsVersion = 35;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 36) {
      settings.terrainFrequency = 0.034;
      settings.terrainPersistence = 0.48;
      settings.terrainAmplitude = 3.0;
      settings.terrainCliffAngle = 88;
      settings.terrainMinHeight = -10;
      settings.terrainMaxHeight = 16;
      settings.terrainProfilePoints = DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
      settings.settingsVersion = 36;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 37) {
      settings.terrainAmplitude = 4.0;
      settings.terrainMinHeight = -16;
      settings.terrainMaxHeight = 32;
      settings.terrainProfilePoints = DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
      settings.settingsVersion = 37;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 38) {
      settings.terrainHeightmapEnabled = parsed.terrainHeightmapEnabled !== false;
      settings.terrainPerlinEnabled = parsed.terrainPerlinEnabled !== false;
      settings.terrainOctaves = 3;
      settings.terrainFrequency = 0.026;
      settings.terrainPersistence = 0.42;
      settings.terrainAmplitude = 3.5;
      settings.terrainWarpStrength = 10;
      settings.terrainProfilePoints = DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
      settings.settingsVersion = 38;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 39) {
      settings.terrainWarpStrength = 10;
      settings.terrainProfilePoints = DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
      settings.settingsVersion = 39;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 40) {
      settings.terrainOctaves = 2;
      settings.terrainFrequency = 0.022;
      settings.terrainPersistence = 0.36;
      settings.terrainAmplitude = 1.5;
      settings.terrainCliffAngle = 76;
      settings.terrainWarpStrength = 10;
      settings.terrainSandBiomes = true;
      settings.terrainSandCoverage = 28;
      settings.terrainCliffStyle = 'dirt';
      settings.tileGridEnabled = true;
      settings.tileGridOpacity = 14;
      settings.outlineWidth = 0.04;
      settings.terrainProfilePoints = DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
      settings.settingsVersion = 40;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 41) {
      settings.terrainOctaves = 2;
      settings.terrainFrequency = 0.020;
      settings.terrainPersistence = 0.34;
      settings.terrainAmplitude = 1.5;
      settings.terrainCliffAngle = 88;
      settings.terrainWarpStrength = 10;
      settings.terrainSandBiomes = true;
      settings.terrainSandCoverage = 14;
      settings.terrainCliffStyle = 'dirt';
      settings.terrainProfilePoints = DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
      settings.settingsVersion = 41;
      saveSettings();
    }
    if (!parsed.settingsVersion || parsed.settingsVersion < 42) {
      settings.terrainMode = 'normal';
      settings.terrainHeightmapEnabled = false;
      settings.terrainCavesEnabled = true;
      settings.terrainErosionEnabled = true;
      settings.terrainRiversEnabled = true;
      settings.terrainOctaves = 4;
      settings.terrainFrequency = 0.011;
      settings.terrainLacunarity = 2.05;
      settings.terrainPersistence = 0.48;
      settings.terrainWarpStrength = 28;
      settings.terrainMinHeight = -48;
      settings.terrainMaxHeight = 96;
      settings.settingsVersion = 42;
      saveSettings();
    }
    settings.terrainMode = settings.terrainMode === 'classic' ? 'classic' : settings.terrainMode === 'perlin' ? 'perlin' : 'normal';
    settings.terrainSeed = Number.isFinite(Number(settings.terrainSeed)) ? (Math.round(Number(settings.terrainSeed)) | 0) : 191943758;
    settings.terrainHeightmapEnabled = settings.terrainMode === 'normal'
      ? settings.terrainHeightmapEnabled === true
      : settings.terrainHeightmapEnabled !== false;
    settings.terrainPerlinEnabled = settings.terrainPerlinEnabled !== false;
    settings.terrainCavesEnabled = settings.terrainCavesEnabled !== false;
    settings.terrainErosionEnabled = settings.terrainErosionEnabled !== false;
    settings.terrainRiversEnabled = settings.terrainRiversEnabled !== false;
    settings.terrainOctaves = Math.max(1, Math.min(6, Math.round(Number(settings.terrainOctaves) || 4)));
    settings.terrainFrequency = Math.max(0.005, Math.min(0.06, Math.round((Number(settings.terrainFrequency) || 0.011) * 1000) / 1000));
    settings.terrainLacunarity = Math.max(1.2, Math.min(3.5, Math.round((Number(settings.terrainLacunarity) || 2.05) * 100) / 100));
    settings.terrainPersistence = Math.max(0.2, Math.min(0.85, Math.round((Number(settings.terrainPersistence) || 0.48) * 100) / 100));
    settings.terrainAmplitude = Math.max(0, Math.min(16, Math.round((Number.isFinite(Number(settings.terrainAmplitude)) ? Number(settings.terrainAmplitude) : 1.5) * 2) / 2));
    settings.terrainScale = Math.max(0.25, Math.min(4.0, Math.round((Number(settings.terrainScale) || 1.0) * 100) / 100));
    settings.terrainCliffAngle = Math.max(1, Math.min(90, Math.round(Number.isFinite(Number(settings.terrainCliffAngle)) ? Number(settings.terrainCliffAngle) : 88)));
    settings.terrainMapRotation = ((Math.round(Number.isFinite(Number(settings.terrainMapRotation)) ? Number(settings.terrainMapRotation) : 0) % 360) + 360) % 360;
    settings.terrainCliffSharpness = Math.max(0, Math.min(0.45, Math.round((Number.isFinite(Number(settings.terrainCliffSharpness)) ? Number(settings.terrainCliffSharpness) : 0) * 100) / 100));
    settings.terrainWarpStrength = Math.max(0, Math.min(64, Math.round(Number.isFinite(Number(settings.terrainWarpStrength)) ? Number(settings.terrainWarpStrength) : 28)));
    settings.terrainMinHeight = Math.max(-64, Math.min(-8, Math.round(Number(settings.terrainMinHeight) ?? -48)));
    settings.terrainMaxHeight = Math.max(Math.max(settings.terrainMinHeight + 16, 24), Math.min(128, Math.round(Number(settings.terrainMaxHeight) ?? 96)));
    settings.terrainSandBiomes = settings.terrainSandBiomes !== false;
    settings.terrainSandCoverage = Math.max(0, Math.min(65, Math.round(Number.isFinite(Number(settings.terrainSandCoverage)) ? Number(settings.terrainSandCoverage) : 14)));
    settings.terrainCliffStyle = settings.terrainCliffStyle === 'stone' ? 'stone' : 'dirt';
    settings.tileGridEnabled = settings.tileGridEnabled !== false;
    settings.tileGridOpacity = Math.max(0, Math.min(40, Math.round(Number.isFinite(Number(settings.tileGridOpacity)) ? Number(settings.tileGridOpacity) : 14)));
    settings.terrainProfilePoints = sanitizeProfilePoints(settings.terrainProfilePoints);
    if (settings.shaderQuality !== 'standard' && settings.shaderQuality !== 'high' && settings.shaderQuality !== 'ultra') {
      settings.shaderQuality = 'standard';
    }
    if (settings.gameMode !== 'creative' && settings.gameMode !== 'survival') {
      settings.gameMode = 'creative';
    }
    settings.inventorySlots = sanitizeInventorySlots(settings.inventorySlots);
  } catch {}
  return settings;
}

let settingsDraftMode = false;
export function setSettingsDraftMode(enabled) {
  settingsDraftMode = Boolean(enabled);
}

export function saveSettings(force = false) {
  if (settingsDraftMode && force !== true) return;
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {}
}

export function sanitizeTouchLayout(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  const allowed = ['move', 'jump', 'sneak', 'sprint', 'utils'];
  for (const key of allowed) {
    const entry = raw[key];
    if (!entry || typeof entry !== 'object') continue;
    const item = {};
    if (Number.isFinite(Number(entry.x))) item.x = Math.max(4, Math.min(96, Math.round(Number(entry.x) * 10) / 10));
    if (Number.isFinite(Number(entry.y))) item.y = Math.max(4, Math.min(96, Math.round(Number(entry.y) * 10) / 10));
    if (Number.isFinite(Number(entry.scale))) item.scale = Math.max(60, Math.min(160, Math.round(Number(entry.scale))));
    if (Number.isFinite(Number(entry.opacity))) item.opacity = Math.max(25, Math.min(100, Math.round(Number(entry.opacity))));
    if (Object.keys(item).length > 0) out[key] = item;
  }
  return out;
}

export function resetSettings() {
  Object.assign(settings, DEFAULT_SETTINGS);
  settings.inventorySlots = createStarterInventorySlots();
  settings.cursorCurvePoints = DEFAULT_SETTINGS.cursorCurvePoints.map(p => ({ ...p }));
  settings.terrainProfilePoints = DEFAULT_HEIGHT_PROFILE.map(([x, y]) => [x, y]);
  settings.touchLayout = {};
  settings.keybinds = { ...DEFAULT_KEYBINDS };
  settings.controllerBinds = { ...DEFAULT_CONTROLLER_BINDS };
  saveSettings();
  return settings;
}

loadSettings();
