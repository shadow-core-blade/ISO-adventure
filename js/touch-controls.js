// Multi-touch mobile controls subsystem for Voxel Wilds.
// Supports Virtual Joystick & 4-Way D-Pad, Jump / 2x-Tap Fly / Sneak / Sprint,
// quick utilities, controller/keyboard auto-hide, disambiguated world canvas gestures
// (tap=mine/eat, long-press=mine hold, drag=orbit), and interactive drag-to-move Layout Editor.

import { computeTouchCameraDelta, computePinchFovDelta, clampTouchInertia } from './survival.js';

const JOY_MAX_RADIUS = 42;
const JOY_DEADZONE = 0.12;
const JOY_SPRINT_THRESHOLD = 0.88;
const DRAG_DEADZONE_PX = 7;
const DOUBLE_TAP_MS = 340;
const PART_KEYS = ['move', 'jump', 'sneak', 'sprint', 'utils'];

export function detectTouchDevice() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
    if (window.matchMedia && window.matchMedia('(any-pointer: coarse)').matches) return true;
  } catch {}
  return Boolean((navigator && navigator.maxTouchPoints > 0) || ('ontouchstart' in window));
}

function cloneLayout(layout) {
  const out = {};
  if (!layout || typeof layout !== 'object') return out;
  for (const key of PART_KEYS) {
    const entry = layout[key];
    if (entry && typeof entry === 'object') {
      out[key] = { ...entry };
    }
  }
  return out;
}

export function createTouchControls({
  settings,
  canvas,
  toViewCoords,
  toViewRect,
  getViewWidth,
  getViewHeight,
  onToggleFly,
  onToggleMining,
  onResetCamera,
  onOpenChat,
  onOpenSettings,
  onRotateCamera,
  onCameraInertia,
  onZoomFov,
  onZoomEnd,
  onMoveCursor,
  onTapWorld,
  onHoldMineStart,
  onHoldMineEnd,
  onTouchCursorActive,
  onSaveSettings,
  onEditorClose,
  isBlocked,
  isFlying,
  isMiningOn,
  isControllerConnected,
  isKeyboardConnected
}) {
  const root = document.getElementById('touchControls');
  const joyEl = document.getElementById('touchJoystick');
  const joyKnob = document.getElementById('touchJoystickKnob');
  const dpadEl = document.getElementById('touchDpad');
  const dpadBtns = {
    up: dpadEl ? dpadEl.querySelector('.touch-dpad-up') : null,
    down: dpadEl ? dpadEl.querySelector('.touch-dpad-down') : null,
    left: dpadEl ? dpadEl.querySelector('.touch-dpad-left') : null,
    right: dpadEl ? dpadEl.querySelector('.touch-dpad-right') : null
  };
  const jumpBtn = root ? root.querySelector('[data-touch-action="jump"]') : null;
  const sneakBtn = root ? root.querySelector('[data-touch-action="sneak"]') : null;
  const sprintBtn = root ? root.querySelector('[data-touch-action="sprint"]') : null;
  const miningBtn = root ? root.querySelector('[data-touch-util="mining"]') : null;
  const resetCamBtn = root ? root.querySelector('[data-touch-util="reset-cam"]') : null;
  const chatBtn = root ? root.querySelector('[data-touch-util="chat"]') : null;
  const settingsBtn = root ? root.querySelector('[data-touch-util="settings"]') : null;
  const holdBarEl = document.getElementById('touchHoldBar');
  const holdBarFillEl = document.getElementById('touchHoldBarFill');

  const partEls = {};
  if (root) {
    for (const key of PART_KEYS) {
      const el = root.querySelector(`[data-touch-part="${key}"]`);
      if (el) partEls[key] = el;
    }
  }

  // Layout editor elements
  const editorEl = document.getElementById('touchLayoutEditor');
  const editorBackdropEl = document.getElementById('touchLayoutBackdrop');
  const tleSelectedLabel = document.getElementById('tleSelectedLabel');
  const tleSizeSlider = document.getElementById('tleSizeSlider');
  const tleSizeVal = document.getElementById('tleSizeVal');
  const tleOpacitySlider = document.getElementById('tleOpacitySlider');
  const tleOpacityVal = document.getElementById('tleOpacityVal');
  const tleResetOneBtn = document.getElementById('tleResetOneBtn');
  const tleResetAllBtn = document.getElementById('tleResetAllBtn');
  const tleCancelBtn = document.getElementById('tleCancelBtn');
  const tleDoneBtn = document.getElementById('tleDoneBtn');

  const isTouchCapable = detectTouchDevice();
  let enabled = false;
  let editingLayout = false;
  let selectedPart = 'move';
  let layoutSnapshot = null;
  let dragPart = null;
  let dragPointerId = null;
  let dragOffsetX = 0;
  let dragOffsetY = 0;

  const state = {
    moveX: 0,
    moveY: 0,
    jumpHeld: false,
    downHeld: false,
    sprintHeld: false,
    sprintLocked: false,
    autoSprintActive: false,
    active: false
  };

  let joyPointerId = null;
  let joyOriginX = 0;
  let joyOriginY = 0;
  let dpadPointerId = null;
  let jumpPointerId = null;
  let sneakPointerId = null;
  let lastJumpTapAt = 0;

  // World canvas gesture FSM: 'idle' | 'pending' | 'mining' | 'dragging' | 'pinching'
  const canvasPointers = new Map();
  let worldPointerId = null;
  let worldPhase = 'idle';
  let worldStartX = 0;
  let worldStartY = 0;
  let worldLastX = 0;
  let worldLastY = 0;
  let worldLastMoveAt = 0;
  let worldDownAt = 0;
  let dragVelYaw = 0;
  let dragVelPitch = 0;
  let lastPinchDist = 0;
  let holdBarRaf = 0;
  let holdCompleteTimer = 0;

  function viewWidth() {
    if (getViewWidth) return Math.max(1, getViewWidth());
    return Math.max(1, window.innerWidth || 1);
  }

  function viewHeight() {
    if (getViewHeight) return Math.max(1, getViewHeight());
    return Math.max(1, window.innerHeight || 1);
  }

  function vibrate(ms = 12) {
    if (settings.touchHaptics === false) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    try {
      navigator.vibrate(ms);
    } catch {}
  }

  function ensureLayoutObject() {
    if (!settings.touchLayout || typeof settings.touchLayout !== 'object') {
      settings.touchLayout = {};
    }
    return settings.touchLayout;
  }

  function getGlobalScalePct() {
    return Math.max(60, Math.min(140, Math.round(Number(settings.touchScale) || 100)));
  }

  function getGlobalOpacityPct() {
    return Math.max(25, Math.min(100, Math.round(Number(settings.touchOpacity) || 80)));
  }

  function getPartEffectiveScale(key) {
    const entry = ensureLayoutObject()[key];
    if (entry && Number.isFinite(Number(entry.scale))) {
      return Math.max(0.6, Math.min(1.6, Number(entry.scale) / 100));
    }
    const globalScale = getGlobalScalePct() / 100;
    if (key === 'utils') return 0.92 + (globalScale - 1) * 0.45;
    return globalScale;
  }

  function getPartEffectiveScalePct(key) {
    const entry = ensureLayoutObject()[key];
    if (entry && Number.isFinite(Number(entry.scale))) {
      return Math.max(60, Math.min(160, Math.round(Number(entry.scale))));
    }
    if (key === 'utils') {
      const globalScale = getGlobalScalePct() / 100;
      return Math.max(60, Math.min(160, Math.round((0.92 + (globalScale - 1) * 0.45) * 100)));
    }
    return getGlobalScalePct();
  }

  function getPartEffectiveOpacityPct(key) {
    const entry = ensureLayoutObject()[key];
    if (entry && Number.isFinite(Number(entry.opacity))) {
      return Math.max(25, Math.min(100, Math.round(Number(entry.opacity))));
    }
    return getGlobalOpacityPct();
  }

  function applyPartLayout(key) {
    const el = partEls[key];
    if (!el) return;
    const entry = ensureLayoutObject()[key];
    const hasPos = entry && Number.isFinite(Number(entry.x)) && Number.isFinite(Number(entry.y));
    const hasScale = entry && Number.isFinite(Number(entry.scale));
    const hasOpacity = entry && Number.isFinite(Number(entry.opacity));

    if (hasPos) {
      const x = Math.max(4, Math.min(96, Number(entry.x)));
      const y = Math.max(4, Math.min(96, Number(entry.y)));
      el.classList.add('is-custom-pos');
      el.style.left = `${x}%`;
      el.style.top = `${y}%`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      el.style.transformOrigin = 'center center';
      const s = getPartEffectiveScale(key);
      el.style.transform = `translate(-50%, -50%) scale(${s.toFixed(3)})`;
    } else {
      el.classList.remove('is-custom-pos');
      el.style.left = '';
      el.style.top = '';
      el.style.right = '';
      el.style.bottom = '';
      el.style.transformOrigin = '';
      if (hasScale) {
        const s = Math.max(0.6, Math.min(1.6, Number(entry.scale) / 100));
        el.style.transform = `scale(${s.toFixed(3)})`;
      } else {
        el.style.transform = '';
      }
    }

    if (hasOpacity) {
      const o = Math.max(0.25, Math.min(1, Number(entry.opacity) / 100));
      el.style.opacity = o.toFixed(2);
    } else {
      el.style.opacity = '';
    }
  }

  function applyAllPartLayouts() {
    for (const key of PART_KEYS) {
      applyPartLayout(key);
    }
  }

  function computeEnabled() {
    const mode = (settings.touchControlsMode === 'on' || settings.touchControlsMode === 'off')
      ? settings.touchControlsMode
      : 'auto';
    if (mode === 'off') return false;
    // Hide all buttons (including top-center bar) whenever a controller or physical keyboard is connected
    const hideForCtrl = settings.touchHideOnController !== false && isControllerConnected && Boolean(isControllerConnected());
    const hideForKb = settings.touchHideOnKeyboard !== false && isKeyboardConnected && Boolean(isKeyboardConnected());
    if (hideForCtrl || hideForKb) return false;
    if (mode === 'on') return true;
    return isTouchCapable;
  }

  function canUseTouchCanvas() {
    return settings.touchControlsMode !== 'off';
  }

  function applySettings() {
    const mode = (settings.touchControlsMode === 'on' || settings.touchControlsMode === 'off')
      ? settings.touchControlsMode
      : 'auto';
    const style = settings.touchMoveStyle === 'dpad' ? 'dpad' : 'joystick';
    const scale = getGlobalScalePct();
    const opacity = getGlobalOpacityPct();
    const swap = Boolean(settings.touchSwapLayout);

    settings.touchControlsMode = mode;
    settings.touchMoveStyle = style;
    settings.touchScale = scale;
    settings.touchOpacity = opacity;
    settings.touchSwapLayout = swap;
    settings.touchHideOnController = settings.touchHideOnController !== false;
    settings.touchHideOnKeyboard = settings.touchHideOnKeyboard !== false;

    enabled = computeEnabled();

    document.documentElement.style.setProperty('--touch-scale', (scale / 100).toFixed(2));
    document.documentElement.style.setProperty('--touch-opacity', (opacity / 100).toFixed(2));
    document.body.classList.toggle('touch-controls-visible', enabled);
    document.body.classList.toggle('touch-mode', enabled);
    if (!enabled) document.body.classList.remove('touch-cursor-active');
    document.body.classList.toggle('touch-move-dpad', style === 'dpad');
    document.body.classList.toggle('touch-swap-layout', swap);

    applyAllPartLayouts();
    if (!enabled && !editingLayout) cancelAll();
    syncActionVisuals();
    if (editingLayout) syncEditorUi();
  }

  function syncActionVisuals() {
    const flying = isFlying ? Boolean(isFlying()) : false;
    const mining = isMiningOn ? Boolean(isMiningOn()) : false;
    document.body.classList.toggle('touch-is-flying', flying);
    if (miningBtn) miningBtn.classList.toggle('is-active', mining);
    if (sprintBtn) sprintBtn.classList.toggle('is-active', state.sprintLocked && !flying);
    if (jumpBtn) {
      const label = jumpBtn.querySelector('.touch-btn-label');
      if (label) label.textContent = flying ? 'Up' : 'Jump';
    }
    if (sneakBtn) {
      const label = sneakBtn.querySelector('.touch-btn-label');
      if (label) label.textContent = flying ? 'Down' : 'Sneak';
    }
  }

  // ===== Layout Editor =====
  function syncEditorUi() {
    for (const key of PART_KEYS) {
      const el = partEls[key];
      if (!el) continue;
      el.classList.toggle('is-editor-selected', editingLayout && key === selectedPart);
    }
    const selEl = partEls[selectedPart];
    if (tleSelectedLabel && selEl) {
      tleSelectedLabel.textContent = selEl.dataset.touchLabel || selectedPart;
    }
    const sz = getPartEffectiveScalePct(selectedPart);
    const op = getPartEffectiveOpacityPct(selectedPart);
    if (tleSizeSlider) tleSizeSlider.value = String(sz);
    if (tleSizeVal) tleSizeVal.value = `${sz}%`;
    if (tleOpacitySlider) tleOpacitySlider.value = String(op);
    if (tleOpacityVal) tleOpacityVal.value = `${op}%`;
  }

  function selectPart(key) {
    if (!partEls[key]) return;
    selectedPart = key;
    syncEditorUi();
  }

  function openLayoutEditor() {
    if (editingLayout) return;
    cancelAll();
    layoutSnapshot = cloneLayout(ensureLayoutObject());
    editingLayout = true;
    selectedPart = partEls[selectedPart] ? selectedPart : 'move';
    document.body.classList.add('touch-editing-layout');
    if (editorEl) editorEl.hidden = false;
    applyAllPartLayouts();
    syncEditorUi();
  }

  function closeLayoutEditor(save = true) {
    if (!editingLayout) return;
    dragPart = null;
    dragPointerId = null;
    for (const key of PART_KEYS) {
      const el = partEls[key];
      if (el) {
        el.classList.remove('is-editor-selected', 'is-editor-dragging');
      }
    }
    if (!save && layoutSnapshot) {
      settings.touchLayout = cloneLayout(layoutSnapshot);
    } else if (save && onSaveSettings) {
      onSaveSettings();
    }
    layoutSnapshot = null;
    editingLayout = false;
    document.body.classList.remove('touch-editing-layout');
    if (editorEl) editorEl.hidden = true;
    applySettings();
    if (onEditorClose) onEditorClose(save);
  }

  function bindLayoutEditor() {
    for (const key of PART_KEYS) {
      const el = partEls[key];
      if (!el) continue;
      el.addEventListener('pointerdown', e => {
        if (!editingLayout) return;
        e.preventDefault();
        e.stopPropagation();
        selectPart(key);
        dragPart = key;
        dragPointerId = e.pointerId;
        el.classList.add('is-editor-dragging');
        try { el.setPointerCapture(e.pointerId); } catch {}
        const r = toViewRect(el.getBoundingClientRect());
        const cx = r.left + r.width * 0.5;
        const cy = r.top + r.height * 0.5;
        const [vx, vy] = toViewCoords(e.clientX, e.clientY);
        dragOffsetX = vx - cx;
        dragOffsetY = vy - cy;
      });
      el.addEventListener('pointermove', e => {
        if (!editingLayout || dragPart !== key || e.pointerId !== dragPointerId) return;
        e.preventDefault();
        e.stopPropagation();
        const [vx, vy] = toViewCoords(e.clientX, e.clientY);
        const vw = viewWidth();
        const vh = viewHeight();
        const cx = vx - dragOffsetX;
        const cy = vy - dragOffsetY;
        const xPct = Math.max(4, Math.min(96, Math.round((cx / vw) * 1000) / 10));
        const yPct = Math.max(4, Math.min(96, Math.round((cy / vh) * 1000) / 10));
        const layout = ensureLayoutObject();
        layout[key] = {
          ...(layout[key] || {}),
          x: xPct,
          y: yPct
        };
        applyPartLayout(key);
      });
      const endDrag = e => {
        if (dragPart !== key || e.pointerId !== dragPointerId) return;
        e.preventDefault();
        e.stopPropagation();
        dragPart = null;
        dragPointerId = null;
        el.classList.remove('is-editor-dragging');
      };
      el.addEventListener('pointerup', endDrag);
      el.addEventListener('pointercancel', endDrag);
      el.addEventListener('lostpointercapture', endDrag);
    }

    if (tleSizeSlider) {
      tleSizeSlider.addEventListener('input', () => {
        if (!editingLayout) return;
        const val = Math.max(60, Math.min(160, Math.round(Number(tleSizeSlider.value) || 100)));
        const layout = ensureLayoutObject();
        layout[selectedPart] = { ...(layout[selectedPart] || {}), scale: val };
        if (tleSizeVal) tleSizeVal.value = `${val}%`;
        applyPartLayout(selectedPart);
      });
    }

    if (tleOpacitySlider) {
      tleOpacitySlider.addEventListener('input', () => {
        if (!editingLayout) return;
        const val = Math.max(25, Math.min(100, Math.round(Number(tleOpacitySlider.value) || 80)));
        const layout = ensureLayoutObject();
        layout[selectedPart] = { ...(layout[selectedPart] || {}), opacity: val };
        if (tleOpacityVal) tleOpacityVal.value = `${val}%`;
        applyPartLayout(selectedPart);
      });
    }

    if (tleResetOneBtn) {
      tleResetOneBtn.addEventListener('click', () => {
        if (!editingLayout) return;
        const layout = ensureLayoutObject();
        delete layout[selectedPart];
        applyPartLayout(selectedPart);
        syncEditorUi();
        vibrate(10);
      });
    }

    if (tleResetAllBtn) {
      tleResetAllBtn.addEventListener('click', () => {
        if (!editingLayout) return;
        settings.touchLayout = {};
        applyAllPartLayouts();
        syncEditorUi();
        vibrate(14);
      });
    }

    if (tleCancelBtn) {
      tleCancelBtn.addEventListener('click', () => closeLayoutEditor(false));
    }

    if (tleDoneBtn) {
      tleDoneBtn.addEventListener('click', () => {
        vibrate(12);
        closeLayoutEditor(true);
      });
    }

    if (editorBackdropEl) {
      editorBackdropEl.addEventListener('pointerdown', e => {
        if (!editingLayout) return;
        e.preventDefault();
        e.stopPropagation();
      });
    }

    window.addEventListener('keydown', e => {
      if (!editingLayout) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeLayoutEditor(false);
      }
    }, true);
  }

  // ===== Gameplay Touch Controls =====
  function setJoyKnob(dx, dy, active, isSprint) {
    if (joyKnob) {
      joyKnob.style.transform = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0)`;
    }
    if (joyEl) {
      joyEl.classList.toggle('is-active', active);
      joyEl.classList.toggle('is-sprint', active && isSprint);
    }
  }

  function setDpadVisual(ux, uy) {
    if (dpadBtns.up) dpadBtns.up.classList.toggle('is-pressed', uy < -0.3);
    if (dpadBtns.down) dpadBtns.down.classList.toggle('is-pressed', uy > 0.3);
    if (dpadBtns.left) dpadBtns.left.classList.toggle('is-pressed', ux < -0.3);
    if (dpadBtns.right) dpadBtns.right.classList.toggle('is-pressed', ux > 0.3);
  }

  function updateJoystickFromPoint(vx, vy) {
    const dx = vx - joyOriginX;
    const dy = vy - joyOriginY;
    const dist = Math.hypot(dx, dy);
    const scale = getPartEffectiveScale('move');
    const maxR = JOY_MAX_RADIUS * scale;
    const normDist = dist / Math.max(1, maxR);
    if (normDist <= JOY_DEADZONE) {
      state.moveX = 0;
      state.moveY = 0;
      state.autoSprintActive = false;
      setJoyKnob(0, 0, true, false);
      return;
    }
    const clampedNorm = Math.min(1, normDist);
    const scaled = (clampedNorm - JOY_DEADZONE) / (1 - JOY_DEADZONE);
    const inv = dist > 1e-6 ? 1 / dist : 0;
    const nx = dx * inv;
    const ny = dy * inv;
    state.moveX = nx * scaled;
    state.moveY = ny * scaled;
    const visualR = Math.min(JOY_MAX_RADIUS, dist / Math.max(0.6, scale));
    state.autoSprintActive = Boolean(settings.touchAutoSprint !== false) && clampedNorm >= JOY_SPRINT_THRESHOLD && ny < 0.25;
    setJoyKnob(nx * visualR, ny * visualR, true, state.autoSprintActive);
  }

  function resetJoystick() {
    joyPointerId = null;
    if (settings.touchMoveStyle !== 'dpad') {
      state.moveX = 0;
      state.moveY = 0;
      state.autoSprintActive = false;
    }
    setJoyKnob(0, 0, false, false);
  }

  function updateDpadFromPoint(vx, vy) {
    if (!dpadEl) return;
    const r = toViewRect(dpadEl.getBoundingClientRect());
    const cx = r.left + r.width * 0.5;
    const cy = r.top + r.height * 0.5;
    const dx = vx - cx;
    const dy = vy - cy;
    const dist = Math.hypot(dx, dy);
    if (dist < 10) {
      state.moveX = 0;
      state.moveY = 0;
      setDpadVisual(0, 0);
      return;
    }
    const angle = Math.atan2(dy, dx);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    let ux = 0;
    let uy = 0;
    if (cos > 0.36) ux = 1;
    else if (cos < -0.36) ux = -1;
    if (sin > 0.36) uy = 1;
    else if (sin < -0.36) uy = -1;
    const len = Math.hypot(ux, uy);
    state.moveX = len > 0 ? ux / len : 0;
    state.moveY = len > 0 ? uy / len : 0;
    setDpadVisual(ux, uy);
  }

  function resetDpad() {
    dpadPointerId = null;
    if (settings.touchMoveStyle === 'dpad') {
      state.moveX = 0;
      state.moveY = 0;
    }
    setDpadVisual(0, 0);
  }

  function hideHoldBar() {
    if (holdBarRaf) {
      cancelAnimationFrame(holdBarRaf);
      holdBarRaf = 0;
    }
    if (holdCompleteTimer) {
      clearTimeout(holdCompleteTimer);
      holdCompleteTimer = 0;
    }
    if (holdBarEl) {
      holdBarEl.classList.remove('is-active', 'is-complete');
    }
    if (holdBarFillEl) {
      holdBarFillEl.style.width = '0%';
    }
  }

  function startHoldBar(delayMs) {
    hideHoldBar();
    if (!holdBarEl || !holdBarFillEl) return;
    holdBarEl.classList.add('is-active');
    const t0 = performance.now();
    const tick = now => {
      if (worldPhase !== 'pending') {
        holdBarRaf = 0;
        return;
      }
      const p = Math.max(0, Math.min(1, (now - t0) / delayMs));
      holdBarFillEl.style.width = (p * 100).toFixed(1) + '%';
      if (p >= 1) {
        holdBarRaf = 0;
        worldPhase = 'mining';
        holdBarEl.classList.add('is-complete');
        vibrate(18);
        if (onHoldMineStart) onHoldMineStart();
        holdCompleteTimer = setTimeout(() => {
          holdCompleteTimer = 0;
          hideHoldBar();
        }, 180);
        return;
      }
      holdBarRaf = requestAnimationFrame(tick);
    };
    holdBarRaf = requestAnimationFrame(tick);
  }

  function resetWorldGesture() {
    const wasMining = worldPhase === 'mining';
    canvasPointers.clear();
    worldPointerId = null;
    worldPhase = 'idle';
    dragVelYaw = 0;
    dragVelPitch = 0;
    lastPinchDist = 0;
    hideHoldBar();
    if (onTouchCursorActive) onTouchCursorActive(false);
    if (wasMining && onHoldMineEnd) onHoldMineEnd();
  }

  function cancelAll() {
    resetJoystick();
    resetDpad();
    resetWorldGesture();
    jumpPointerId = null;
    sneakPointerId = null;
    state.jumpHeld = false;
    state.downHeld = false;
    state.sprintHeld = false;
    state.autoSprintActive = false;
    state.active = false;
    if (jumpBtn) jumpBtn.classList.remove('is-pressed');
    if (sneakBtn) sneakBtn.classList.remove('is-pressed');
  }

  function bindJoystick() {
    if (!joyEl) return;
    joyEl.addEventListener('pointerdown', e => {
      if (!enabled || editingLayout || (isBlocked && isBlocked())) return;
      if (joyPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      joyPointerId = e.pointerId;
      try { joyEl.setPointerCapture(e.pointerId); } catch {}
      const r = toViewRect(joyEl.getBoundingClientRect());
      joyOriginX = r.left + r.width * 0.5;
      joyOriginY = r.top + r.height * 0.5;
      const [vx, vy] = toViewCoords(e.clientX, e.clientY);
      updateJoystickFromPoint(vx, vy);
    });
    joyEl.addEventListener('pointermove', e => {
      if (e.pointerId !== joyPointerId) return;
      e.preventDefault();
      e.stopPropagation();
      const [vx, vy] = toViewCoords(e.clientX, e.clientY);
      updateJoystickFromPoint(vx, vy);
    });
    const endJoy = e => {
      if (e.pointerId !== joyPointerId) return;
      e.preventDefault();
      e.stopPropagation();
      resetJoystick();
    };
    joyEl.addEventListener('pointerup', endJoy);
    joyEl.addEventListener('pointercancel', endJoy);
    joyEl.addEventListener('lostpointercapture', endJoy);
  }

  function bindDpad() {
    if (!dpadEl) return;
    dpadEl.addEventListener('pointerdown', e => {
      if (!enabled || editingLayout || (isBlocked && isBlocked())) return;
      if (dpadPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      dpadPointerId = e.pointerId;
      try { dpadEl.setPointerCapture(e.pointerId); } catch {}
      const [vx, vy] = toViewCoords(e.clientX, e.clientY);
      updateDpadFromPoint(vx, vy);
    });
    dpadEl.addEventListener('pointermove', e => {
      if (e.pointerId !== dpadPointerId) return;
      e.preventDefault();
      e.stopPropagation();
      const [vx, vy] = toViewCoords(e.clientX, e.clientY);
      updateDpadFromPoint(vx, vy);
    });
    const endDpad = e => {
      if (e.pointerId !== dpadPointerId) return;
      e.preventDefault();
      e.stopPropagation();
      resetDpad();
    };
    dpadEl.addEventListener('pointerup', endDpad);
    dpadEl.addEventListener('pointercancel', endDpad);
    dpadEl.addEventListener('lostpointercapture', endDpad);
  }

  function bindActionButtons() {
    if (jumpBtn) {
      jumpBtn.addEventListener('pointerdown', e => {
        if (!enabled || editingLayout || (isBlocked && isBlocked())) return;
        e.preventDefault();
        e.stopPropagation();
        jumpPointerId = e.pointerId;
        try { jumpBtn.setPointerCapture(e.pointerId); } catch {}
        jumpBtn.classList.add('is-pressed');
        state.jumpHeld = true;
        const now = performance.now();
        if (lastJumpTapAt && (now - lastJumpTapAt) <= DOUBLE_TAP_MS) {
          lastJumpTapAt = 0;
          if (onToggleFly) onToggleFly();
          vibrate(18);
          syncActionVisuals();
        } else {
          lastJumpTapAt = now;
          vibrate(8);
        }
      });
      const endJump = e => {
        if (e.pointerId !== jumpPointerId) return;
        e.preventDefault();
        e.stopPropagation();
        jumpPointerId = null;
        state.jumpHeld = false;
        jumpBtn.classList.remove('is-pressed');
      };
      jumpBtn.addEventListener('pointerup', endJump);
      jumpBtn.addEventListener('pointercancel', endJump);
      jumpBtn.addEventListener('lostpointercapture', endJump);
    }

    if (sneakBtn) {
      sneakBtn.addEventListener('pointerdown', e => {
        if (!enabled || editingLayout || (isBlocked && isBlocked())) return;
        e.preventDefault();
        e.stopPropagation();
        sneakPointerId = e.pointerId;
        try { sneakBtn.setPointerCapture(e.pointerId); } catch {}
        sneakBtn.classList.add('is-pressed');
        state.downHeld = true;
        vibrate(8);
      });
      const endSneak = e => {
        if (e.pointerId !== sneakPointerId) return;
        e.preventDefault();
        e.stopPropagation();
        sneakPointerId = null;
        state.downHeld = false;
        sneakBtn.classList.remove('is-pressed');
      };
      sneakBtn.addEventListener('pointerup', endSneak);
      sneakBtn.addEventListener('pointercancel', endSneak);
      sneakBtn.addEventListener('lostpointercapture', endSneak);
    }

    if (sprintBtn) {
      sprintBtn.addEventListener('pointerdown', e => {
        if (!enabled || editingLayout || (isBlocked && isBlocked())) return;
        e.preventDefault();
        e.stopPropagation();
        state.sprintLocked = !state.sprintLocked;
        sprintBtn.classList.add('is-pressed');
        vibrate(10);
        syncActionVisuals();
      });
      const endS = () => sprintBtn.classList.remove('is-pressed');
      sprintBtn.addEventListener('pointerup', endS);
      sprintBtn.addEventListener('pointercancel', endS);
    }

    const bindUtil = (btn, handler) => {
      if (!btn || !handler) return;
      btn.addEventListener('pointerdown', e => {
        if (editingLayout) return;
        e.preventDefault();
        e.stopPropagation();
        btn.classList.add('is-pressed');
        vibrate(10);
        handler();
        syncActionVisuals();
      });
      const clear = () => btn.classList.remove('is-pressed');
      btn.addEventListener('pointerup', clear);
      btn.addEventListener('pointercancel', clear);
      btn.addEventListener('pointerleave', clear);
    };

    bindUtil(miningBtn, onToggleMining);
    bindUtil(resetCamBtn, onResetCamera);
    bindUtil(chatBtn, onOpenChat);
    bindUtil(settingsBtn, onOpenSettings);
  }

  // World canvas touch gesture engine:
  // tap (< holdDelay, < 10px drift) -> place block
  // long-press (>= holdDelay, < 10px drift) -> mine block continuously (bar beneath cursor)
  // drag (>= 10px drift before hold triggers) -> smooth camera orbit with inertia
  // two-finger pinch -> smooth FOV zoom
  function currentPinchDistance() {
    const pts = Array.from(canvasPointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  }

  function handleCanvasPointerDown(e) {
    if (e.pointerType === 'mouse') return false;
    if (editingLayout) return true;
    if (!canUseTouchCanvas()) return false;
    if (isBlocked && isBlocked()) return true;

    const [vx, vy] = toViewCoords(e.clientX, e.clientY);
    canvasPointers.set(e.pointerId, { x: vx, y: vy });
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    if (onTouchCursorActive) onTouchCursorActive(true);

    // Cancel any existing camera coast immediately on new touch
    if (onCameraInertia) onCameraInertia(0, 0);

    // Two-finger pinch-to-zoom takes priority
    if (canvasPointers.size === 2) {
      if (worldPhase === 'mining' && onHoldMineEnd) onHoldMineEnd();
      worldPhase = 'pinching';
      hideHoldBar();
      dragVelYaw = 0;
      dragVelPitch = 0;
      lastPinchDist = currentPinchDistance();
      return true;
    }

    if (worldPointerId !== null) return true;
    worldPointerId = e.pointerId;
    worldPhase = 'pending';
    worldStartX = vx;
    worldStartY = vy;
    worldLastX = vx;
    worldLastY = vy;
    worldLastMoveAt = performance.now();
    worldDownAt = worldLastMoveAt;
    dragVelYaw = 0;
    dragVelPitch = 0;
    if (onMoveCursor) onMoveCursor(e, true);
    const delayMs = Math.max(250, Math.min(700, Number(settings.touchPlaceDelay) || 420));
    startHoldBar(delayMs);
    return true;
  }

  function handleCanvasPointerMove(e) {
    if (e.pointerType === 'mouse') return false;
    if (editingLayout) return true;
    if (!canvasPointers.has(e.pointerId)) return canUseTouchCanvas();

    const [vx, vy] = toViewCoords(e.clientX, e.clientY);
    canvasPointers.set(e.pointerId, { x: vx, y: vy });

    if (worldPhase === 'pinching' && canvasPointers.size >= 2) {
      const dist = currentPinchDistance();
      if (lastPinchDist > 8 && dist > 8 && onZoomFov) {
        const deltaFov = computePinchFovDelta(lastPinchDist, dist, 1.0);
        if (Math.abs(deltaFov) > 0.001) onZoomFov(deltaFov);
      }
      lastPinchDist = dist;
      return true;
    }

    if (e.pointerId !== worldPointerId) return true;
    const now = performance.now();
    const dtSec = Math.max(0.008, Math.min(0.08, (now - worldLastMoveAt) / 1000));
    let dx = vx - worldLastX;
    let dy = vy - worldLastY;
    worldLastX = vx;
    worldLastY = vy;
    worldLastMoveAt = now;

    if (worldPhase === 'pending') {
      const totalDist = Math.hypot(vx - worldStartX, vy - worldStartY);
      if (totalDist >= DRAG_DEADZONE_PX) {
        worldPhase = 'dragging';
        hideHoldBar();
        dx = (vx - worldStartX) * 0.55;
        dy = (vy - worldStartY) * 0.55;
      } else {
        if (onMoveCursor) onMoveCursor(e, false);
        return true;
      }
    }

    if (worldPhase === 'mining') {
      const driftDist = Math.hypot(vx - worldStartX, vy - worldStartY);
      if (driftDist >= 14) {
        if (onHoldMineEnd) onHoldMineEnd();
        hideHoldBar();
        worldPhase = 'dragging';
      } else {
        if (onMoveCursor) onMoveCursor(e, false);
        return true;
      }
    }

    if (worldPhase === 'dragging' && onRotateCamera) {
      const sens = Math.max(0.3, Math.min(2.5, Number(settings.touchCamSensitivity) || 1.0));
      const invertY = Boolean(settings.invertCameraY) !== Boolean(settings.touchInvertY);
      const { dYaw, dPitch } = computeTouchCameraDelta(dx, dy, sens, invertY);
      onRotateCamera(dYaw, dPitch);
      // Smooth exponential velocity estimate for natural coast inertia on lift
      const clampedVel = clampTouchInertia(dYaw / dtSec, dPitch / dtSec);
      dragVelYaw = dragVelYaw * 0.45 + clampedVel.vYaw * 0.55;
      dragVelPitch = dragVelPitch * 0.45 + clampedVel.vPitch * 0.55;
    }
    return true;
  }

  function handleCanvasPointerUp(e) {
    if (e.pointerType === 'mouse') return false;
    if (editingLayout) return true;
    const hadPtr = canvasPointers.has(e.pointerId);
    canvasPointers.delete(e.pointerId);
    if (onTouchCursorActive && canvasPointers.size === 0) onTouchCursorActive(false);
    if (!hadPtr && e.pointerId !== worldPointerId) return canUseTouchCanvas();

    // If lifting from a pinch down to 1 finger, transition cleanly without placing/mining
    if (worldPhase === 'pinching') {
      if (canvasPointers.size < 2) {
        lastPinchDist = 0;
        if (onZoomEnd) onZoomEnd();
        if (canvasPointers.size === 1) {
          const [remId, remPt] = canvasPointers.entries().next().value;
          worldPointerId = remId;
          worldPhase = 'dragging';
          worldStartX = remPt.x;
          worldStartY = remPt.y;
          worldLastX = remPt.x;
          worldLastY = remPt.y;
          worldLastMoveAt = performance.now();
          dragVelYaw = 0;
          dragVelPitch = 0;
        } else {
          resetWorldGesture();
        }
      }
      return true;
    }

    if (e.pointerId !== worldPointerId) return true;
    const phase = worldPhase;
    const elapsed = performance.now() - worldDownAt;
    const delayMs = Math.max(250, Math.min(700, Number(settings.touchPlaceDelay) || 420));
    const releaseVy = (performance.now() - worldLastMoveAt < 90) ? dragVelYaw : 0;
    const releaseVp = (performance.now() - worldLastMoveAt < 90) ? dragVelPitch : 0;
    resetWorldGesture();

    if (phase === 'dragging' && onCameraInertia) {
      if (Math.hypot(releaseVy, releaseVp) > 0.35) {
        onCameraInertia(releaseVy, releaseVp);
      }
    } else if (phase === 'pending' && elapsed < delayMs && !(isBlocked && isBlocked())) {
      if (onMoveCursor) onMoveCursor(e, false);
      vibrate(10);
      if (onTapWorld) onTapWorld();
    }
    return true;
  }

  function handleCanvasPointerCancel(e) {
    if (e && e.pointerId !== undefined) {
      canvasPointers.delete(e.pointerId);
      if (onTouchCursorActive && canvasPointers.size === 0) onTouchCursorActive(false);
      if (e.pointerId !== worldPointerId && canvasPointers.size > 0) return;
    }
    resetWorldGesture();
  }

  bindJoystick();
  bindDpad();
  bindActionButtons();
  bindLayoutEditor();
  applySettings();

  window.addEventListener('blur', cancelAll);
  window.addEventListener('orientationchange', () => {
    cancelAll();
    applyAllPartLayouts();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAll();
  });

  return {
    state,
    isTouchCapable,
    isEnabled: () => enabled,
    isEditingLayout: () => editingLayout,
    isActiveGesture: () => worldPhase === 'dragging' || worldPhase === 'pinching' || worldPhase === 'pending' || worldPhase === 'mining' || state.jumpHeld || state.downHeld || state.moveX !== 0 || state.moveY !== 0,
    applySettings,
    syncActionVisuals,
    cancelAll,
    openLayoutEditor,
    closeLayoutEditor,
    handleCanvasPointerDown,
    handleCanvasPointerMove,
    handleCanvasPointerUp,
    handleCanvasPointerCancel
  };
}
