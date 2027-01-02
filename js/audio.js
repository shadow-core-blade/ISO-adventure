// Lightweight procedural Web Audio synthesizer for footsteps, block interactions, UI clicks, and ambient wind.
export function createAudioEngine(settings) {
  let ctx = null;
  let masterGain = null;
  let ambientGain = null;
  let ambientStarted = false;
  let noiseBuffer = null;

  function ensureContext() {
    if (typeof window === 'undefined') return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
      masterGain = ctx.createGain();
      masterGain.gain.value = 0;
      masterGain.connect(ctx.destination);

      // Shared 1.5s white noise buffer for crisp stone/grass/wind textures.
      const len = Math.floor(ctx.sampleRate * 1.5);
      noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function startAmbientIfNeeded() {
    if (ambientStarted || !ctx || !noiseBuffer || !masterGain) return;
    if (settings.soundEnabled === false || (Number(settings.ambientVolume) ?? 35) <= 0) return;
    ambientStarted = true;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.8;

    ambientGain = ctx.createGain();
    ambientGain.gain.value = 0;

    src.connect(filter);
    filter.connect(ambientGain);
    ambientGain.connect(masterGain);
    src.start();
  }

  let lastMasterVol = -1;
  let lastAmbVol = -1;
  let lastSyncMs = 0;

  function syncVolumes(skyExposure = 1, force = false) {
    if (!ctx || !masterGain) return;
    const nowMs = performance.now();
    if (!force && nowMs - lastSyncMs < 120) return;
    const enabled = settings.soundEnabled !== false;
    const master = enabled ? Math.max(0, Math.min(1, (Number(settings.masterVolume) ?? 80) / 100)) : 0;
    const amb = Math.max(0, Math.min(1, (Number(settings.ambientVolume) ?? 35) / 100));
    if (enabled && amb > 0 && !ambientStarted) startAmbientIfNeeded();
    const targetAmb = master > 0 ? amb * 0.09 * (0.25 + 0.75 * Math.max(0, Math.min(1, skyExposure))) : 0;
    if (!force && Math.abs(master - lastMasterVol) < 0.002 && Math.abs(targetAmb - lastAmbVol) < 0.001) return;
    lastSyncMs = nowMs;
    lastMasterVol = master;
    lastAmbVol = targetAmb;
    const now = ctx.currentTime;
    masterGain.gain.setTargetAtTime(master, now, 0.04);
    if (ambientGain) {
      ambientGain.gain.setTargetAtTime(targetAmb, now, 0.15);
    }
  }

  function playNoiseBurst(freq, q, duration, vol, filterType = 'bandpass') {
    if (settings.soundEnabled === false || vol <= 0.001) return;
    const c = ensureContext();
    if (!c || !masterGain || !noiseBuffer) return;
    startAmbientIfNeeded();

    const now = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = c.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, now);
    filter.Q.value = q;

    const gain = c.createGain();
    gain.gain.setValueAtTime(Math.min(0.6, vol), now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(masterGain);
    if (settings.audioAutoCleanup !== false) {
      src.onended = () => {
        try {
          src.disconnect();
          filter.disconnect();
          gain.disconnect();
        } catch {}
      };
    }
    src.start(now, Math.random() * 0.6, duration + 0.02);
  }

  function playTone(startFreq, endFreq, duration, vol, type = 'triangle') {
    if (settings.soundEnabled === false || vol <= 0.001) return;
    const c = ensureContext();
    if (!c || !masterGain) return;
    startAmbientIfNeeded();

    const now = c.currentTime;
    const osc = c.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);

    const gain = c.createGain();
    gain.gain.setValueAtTime(Math.min(0.45, vol), now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);

    osc.connect(gain);
    gain.connect(masterGain);
    if (settings.audioAutoCleanup !== false) {
      osc.onended = () => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {}
      };
    }
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  return {
    unlock() {
      const c = ensureContext();
      if (c) startAmbientIfNeeded();
      syncVolumes(1, true);
    },
    updateAmbient(skyExposure) {
      if (ctx) syncVolumes(skyExposure);
    },
    playBreak(blockType = 'stone') {
      const sfx = Math.max(0, Math.min(1, (Number(settings.sfxVolume) ?? 80) / 100));
      if (!sfx || settings.soundEnabled === false) return;
      const isWood = blockType === 'wood' || blockType === 'dark_wood' || blockType === 'log' || blockType === 'birch_log' || blockType === 'crafting_table' || blockType === 'chest_block' || blockType === 'torch';
      const isHard = blockType === 'stone' || blockType === 'cobble' || blockType === 'mossy_cobble' || blockType === 'brick' || blockType === 'obsidian' || blockType.endsWith('_ore') || blockType.endsWith('_block');
      const isGlow = blockType === 'glowstone' || blockType === 'sea_lantern';
      const freq = blockType === 'grass' ? 520 : blockType === 'dirt' ? 420 : (blockType === 'sand' || blockType === 'gravel') ? 760 : isWood ? 390 : blockType === 'leaves' ? 880 : blockType === 'water' ? 680 : isGlow ? 940 : isHard ? 270 : 300;
      playNoiseBurst(freq * (0.9 + Math.random() * 0.2), blockType === 'leaves' ? 1.1 : 1.4, 0.11, sfx * 0.38);
      const toneFreq = isGlow ? 540 : isHard ? 190 : isWood ? 235 : 155;
      playTone(toneFreq, isGlow ? 260 : 72, 0.08, sfx * 0.22, 'triangle');
    },
    playPlace(blockType = 'stone') {
      const sfx = Math.max(0, Math.min(1, (Number(settings.sfxVolume) ?? 80) / 100));
      if (!sfx || settings.soundEnabled === false) return;
      const isWood = blockType === 'wood' || blockType === 'dark_wood' || blockType === 'log' || blockType === 'birch_log' || blockType === 'crafting_table' || blockType === 'chest_block' || blockType === 'torch';
      const isHard = blockType === 'stone' || blockType === 'cobble' || blockType === 'mossy_cobble' || blockType === 'brick' || blockType === 'obsidian' || blockType.endsWith('_ore') || blockType.endsWith('_block');
      const base = isWood ? 280 : blockType === 'leaves' ? 360 : blockType === 'water' ? 410 : (blockType === 'glowstone' || blockType === 'sea_lantern') ? 460 : isHard ? 210 : 240;
      playTone(base, base + 100, 0.055, sfx * 0.18, 'triangle');
      playNoiseBurst(blockType === 'leaves' ? 920 : 640, 1.8, 0.05, sfx * 0.16);
    },
    playStep(surface = 'grass') {
      const vol = Math.max(0, Math.min(1, (Number(settings.footstepVolume) ?? 65) / 100));
      if (!vol || settings.soundEnabled === false) return;
      const isWood = surface === 'wood' || surface === 'dark_wood' || surface === 'log' || surface === 'birch_log' || surface === 'crafting_table' || surface === 'chest_block';
      const isHard = surface === 'stone' || surface === 'cobble' || surface === 'mossy_cobble' || surface === 'brick' || surface === 'obsidian' || surface.endsWith('_ore') || surface.endsWith('_block');
      const freq = isHard ? 380 : (surface === 'sand' || surface === 'gravel') ? 920 : isWood ? 470 : surface === 'leaves' ? 840 : surface === 'water' ? 700 : 540;
      playNoiseBurst(freq * (0.88 + Math.random() * 0.24), 2.2, 0.055, vol * 0.16);
    },
    playJump() {
      const sfx = Math.max(0, Math.min(1, (Number(settings.sfxVolume) ?? 80) / 100));
      if (!sfx || settings.soundEnabled === false) return;
      playTone(170, 310, 0.08, sfx * 0.12, 'sine');
    },
    playUiClick() {
      if (settings.soundEnabled === false || settings.uiSounds === false) return;
      playTone(620, 480, 0.032, 0.12, 'square');
    }
  };
}
