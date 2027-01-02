// Google Gboard Dark-inspired in-game virtual keyboard.
// Works seamlessly on mobile touch (with Device Default Keyboard off), mouse, and gamepad.

const SVG_SHIFT = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4l7.5 8H15v6.5H9V12H4.5L12 4z"/></svg>';
const SVG_SHIFT_FILLED = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 4l7.5 8H15v6.5H9V12H4.5L12 4z"/></svg>';
const SVG_CAPS = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 3.5l7.5 7.5H15v5.5H9V11H4.5L12 3.5zM8 19.5h8v2H8z"/></svg>';
const SVG_BKSP = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 6H8.5L3 12l5.5 6H21a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1z"/><path d="M11 9.5l5 5M16 9.5l-5 5"/></svg>';
const SVG_SEND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4l17.45-7.48a1 1 0 0 0 0-1.84L3.4 3.6a.993.993 0 0 0-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z"/></svg>';
const SVG_DONE = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const SVG_CHEVRON_DOWN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
const SVG_CLEAR = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
const SVG_LEFT = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
const SVG_RIGHT = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
const SVG_GLOBE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3.5 9h17M3.5 15h17M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18"/></svg>';
const SVG_KB_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h1M10 10h1M14 10h1M18 10h0M8 14h8"/></svg>';

const QUICK_CHIPS = ['/help', '/time day', '/tp 0 ~ 0', '/fly', '/gamemode'];

const LAYOUTS = {
  qwerty: {
    abc: [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
      ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
      [{ id: 'shift', cls: 'vk-key--fn vk-key--shift', w: 1.45 }, 'z', 'x', 'c', 'v', 'b', 'n', 'm', { id: 'bksp', cls: 'vk-key--fn vk-key--bksp', w: 1.45 }],
      [
        { id: 'page', label: '?123', cls: 'vk-key--fn vk-key--pill', w: 1.45 },
        { id: 'char', ch: ',', label: ',', cls: 'vk-key--punct', w: 0.9 },
        { id: 'slash', ch: '/', label: '/', cls: 'vk-key--fn vk-key--punct', w: 0.9 },
        { id: 'space', label: 'English', cls: 'vk-key--space', w: 4.15 },
        { id: 'char', ch: '.', label: '.', cls: 'vk-key--punct', w: 0.9 },
        { id: 'send', cls: 'vk-key--send', w: 1.7 }
      ]
    ],
    num: [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['@', '#', '$', '_', '&', '-', '+', '(', ')', '/'],
      [{ id: 'sym', label: '=\\<', cls: 'vk-key--fn', w: 1.45 }, '*', '"', "'", ':', ';', '!', '?', { id: 'bksp', cls: 'vk-key--fn vk-key--bksp', w: 1.45 }],
      [
        { id: 'abc', label: 'ABC', cls: 'vk-key--fn vk-key--pill', w: 1.45 },
        { id: 'char', ch: ',', label: ',', cls: 'vk-key--punct', w: 0.9 },
        { id: 'char', ch: '~', label: '~', cls: 'vk-key--fn vk-key--punct', w: 0.9 },
        { id: 'space', label: 'English', cls: 'vk-key--space', w: 4.15 },
        { id: 'char', ch: '.', label: '.', cls: 'vk-key--punct', w: 0.9 },
        { id: 'send', cls: 'vk-key--send', w: 1.7 }
      ]
    ],
    sym: [
      ['~', '`', '|', '^', '=', '{', '}', '\\', '%', '°'],
      ['[', ']', '<', '>', '(', ')', '-', '_', '+', '/'],
      [{ id: 'page', label: '?123', cls: 'vk-key--fn', w: 1.45 }, '!', '@', '#', '$', '*', '&', '?', { id: 'bksp', cls: 'vk-key--fn vk-key--bksp', w: 1.45 }],
      [
        { id: 'abc', label: 'ABC', cls: 'vk-key--fn vk-key--pill', w: 1.45 },
        { id: 'char', ch: '<', label: '<', cls: 'vk-key--punct', w: 0.9 },
        { id: 'char', ch: '>', label: '>', cls: 'vk-key--punct', w: 0.9 },
        { id: 'space', label: 'English', cls: 'vk-key--space', w: 4.15 },
        { id: 'char', ch: '.', label: '.', cls: 'vk-key--punct', w: 0.9 },
        { id: 'send', cls: 'vk-key--send', w: 1.7 }
      ]
    ]
  },
  abc: {
    abc: [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
      ['k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's'],
      [{ id: 'shift', cls: 'vk-key--fn vk-key--shift', w: 1.45 }, 't', 'u', 'v', 'w', 'x', 'y', 'z', { id: 'bksp', cls: 'vk-key--fn vk-key--bksp', w: 1.45 }],
      [
        { id: 'page', label: '?123', cls: 'vk-key--fn vk-key--pill', w: 1.45 },
        { id: 'char', ch: ',', label: ',', cls: 'vk-key--punct', w: 0.9 },
        { id: 'slash', ch: '/', label: '/', cls: 'vk-key--fn vk-key--punct', w: 0.9 },
        { id: 'space', label: 'English', cls: 'vk-key--space', w: 4.15 },
        { id: 'char', ch: '.', label: '.', cls: 'vk-key--punct', w: 0.9 },
        { id: 'send', cls: 'vk-key--send', w: 1.7 }
      ]
    ],
    num: [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['@', '#', '$', '_', '&', '-', '+', '(', ')', '/'],
      [{ id: 'sym', label: '=\\<', cls: 'vk-key--fn', w: 1.45 }, '*', '"', "'", ':', ';', '!', '?', { id: 'bksp', cls: 'vk-key--fn vk-key--bksp', w: 1.45 }],
      [
        { id: 'abc', label: 'ABC', cls: 'vk-key--fn vk-key--pill', w: 1.45 },
        { id: 'char', ch: ',', label: ',', cls: 'vk-key--punct', w: 0.9 },
        { id: 'char', ch: '~', label: '~', cls: 'vk-key--fn vk-key--punct', w: 0.9 },
        { id: 'space', label: 'English', cls: 'vk-key--space', w: 4.15 },
        { id: 'char', ch: '.', label: '.', cls: 'vk-key--punct', w: 0.9 },
        { id: 'send', cls: 'vk-key--send', w: 1.7 }
      ]
    ],
    sym: [
      ['~', '`', '|', '^', '=', '{', '}', '\\', '%', '°'],
      ['[', ']', '<', '>', '(', ')', '-', '_', '+', '/'],
      [{ id: 'page', label: '?123', cls: 'vk-key--fn', w: 1.45 }, '!', '@', '#', '$', '*', '&', '?', { id: 'bksp', cls: 'vk-key--fn vk-key--bksp', w: 1.45 }],
      [
        { id: 'abc', label: 'ABC', cls: 'vk-key--fn vk-key--pill', w: 1.45 },
        { id: 'char', ch: '<', label: '<', cls: 'vk-key--punct', w: 0.9 },
        { id: 'char', ch: '>', label: '>', cls: 'vk-key--punct', w: 0.9 },
        { id: 'space', label: 'English', cls: 'vk-key--space', w: 4.15 },
        { id: 'char', ch: '.', label: '.', cls: 'vk-key--punct', w: 0.9 },
        { id: 'send', cls: 'vk-key--send', w: 1.7 }
      ]
    ]
  }
};

const REPEAT_PRESETS = {
  slow: { navInit: 340, navRep: 140, bkspInit: 430, bkspRep: 95 },
  normal: { navInit: 250, navRep: 95, bkspInit: 340, bkspRep: 62 },
  fast: { navInit: 175, navRep: 60, bkspInit: 240, bkspRep: 42 }
};

function isLetter(ch) {
  return typeof ch === 'string' && ch.length === 1 && ch >= 'a' && ch <= 'z';
}

function rowMetrics(rowDef) {
  const centers = [];
  let total = 0;
  for (let i = 0; i < rowDef.length; i++) {
    const item = rowDef[i];
    const w = typeof item === 'object' && item.w ? item.w : 1;
    centers.push(total + w * 0.5);
    total += w;
  }
  return { centers, total };
}

export function createVirtualKeyboard(opts = {}) {
  const getSettings = typeof opts.getSettings === 'function' ? opts.getSettings : () => ({});
  const onSoundRaw = typeof opts.onSound === 'function' ? opts.onSound : () => {};
  const onRumbleRaw = typeof opts.onRumble === 'function' ? opts.onRumble : () => {};
  const onOpenKbSettings = typeof opts.onOpenSettings === 'function' ? opts.onOpenSettings : null;

  const playSound = () => {
    const s = getSettings();
    if (s.vkSounds !== false) onSoundRaw();
  };
  const playRumble = (d, w, st) => {
    const s = getSettings();
    if (s.vkVibration !== false) onRumbleRaw(d, w, st);
  };
  const haptic = (ms = 9) => {
    const s = getSettings();
    if (s.vkVibration === false) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(ms); } catch {}
    }
  };

  const root = document.createElement('div');
  root.id = 'virtualKeyboard';
  root.className = 'vk-root vk-pos-bottom-center';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'In-game Keyboard');

  root.innerHTML = `
    <div class="vk-popup" id="vkPopup" hidden aria-hidden="true"></div>
    <div class="vk-panel">
      <div class="vk-toolbar" id="vkDragBar">
        <div class="vk-toolbar-left">
          <button type="button" class="vk-tool-btn" id="vkLayoutBtn" title="Switch layout">${SVG_GLOBE}</button>
          <button type="button" class="vk-tool-btn" id="vkCaretLeft" title="Cursor left" aria-label="Move cursor left">${SVG_LEFT}</button>
          <button type="button" class="vk-tool-btn" id="vkCaretRight" title="Cursor right" aria-label="Move cursor right">${SVG_RIGHT}</button>
        </div>
        <div class="vk-toolbar-center" id="vkStrip">
          <span class="vk-preview" id="vkPreview" hidden></span>
          <div class="vk-chips" id="vkChips"></div>
        </div>
        <div class="vk-toolbar-right">
          <button type="button" class="vk-tool-btn" id="vkClearBtn" title="Clear input" aria-label="Clear input">${SVG_CLEAR}</button>
          <button type="button" class="vk-tool-btn" id="vkSettingsBtn" title="Keyboard settings" aria-label="Keyboard settings">${SVG_KB_ICON}</button>
          <button type="button" class="vk-tool-btn" id="vkCloseBtn" title="Hide keyboard" aria-label="Hide keyboard">${SVG_CHEVRON_DOWN}</button>
        </div>
      </div>
      <div class="vk-grid" id="vkGrid"></div>
      <div class="vk-hints" id="vkHints">
        <span><b>D-Pad</b> Move</span>
        <span><b>A</b> Key</span>
        <span><b>B</b> Del</span>
        <span><b>X</b> Space</span>
        <span><b>Y</b> <em id="vkHintSend">Send</em></span>
        <span><b>L1/R1</b> <em id="vkHintCursor">Cur</em></span>
        <span><b>L2</b> Shift</span>
        <span><b>R2</b> ?123</span>
      </div>
    </div>
  `;
  document.body.appendChild(root);

  const popupEl = root.querySelector('#vkPopup');
  const dragBar = root.querySelector('#vkDragBar');
  const previewEl = root.querySelector('#vkPreview');
  const chipsEl = root.querySelector('#vkChips');
  const layoutBtn = root.querySelector('#vkLayoutBtn');
  const caretLeftBtn = root.querySelector('#vkCaretLeft');
  const caretRightBtn = root.querySelector('#vkCaretRight');
  const clearBtn = root.querySelector('#vkClearBtn');
  const kbSettingsBtn = root.querySelector('#vkSettingsBtn');
  const closeBtn = root.querySelector('#vkCloseBtn');
  const gridEl = root.querySelector('#vkGrid');
  const hintsEl = root.querySelector('#vkHints');
  const hintSendEl = root.querySelector('#vkHintSend');
  const hintCursorEl = root.querySelector('#vkHintCursor');

  let openState = false;
  let activeInput = null;
  let mode = 'chat';
  let submitCb = null;
  let cancelCb = null;
  let inputCb = null;
  let autocompleteCb = null;
  let hasSuggestionsCb = null;
  let onLayoutToggleCb = null;

  let page = 'abc'; // 'abc' | 'num' | 'sym'
  let shiftState = 0; // 0 = lower, 1 = shift one-shot, 2 = caps lock
  let lastShiftTapAt = 0;
  let row = 1;
  let col = 0;
  let keyButtons = [];

  let navRepeatAt = 0;
  let navHeldDir = '';
  let bkspRepeatAt = 0;
  let bkspTimer = 0;
  let bkspInterval = 0;
  let popupTimer = 0;

  let customPos = null;
  let dragging = null;

  function activeLayoutKey() {
    return getSettings().vkLayout === 'abc' ? 'abc' : 'qwerty';
  }

  function currentRows() {
    const lay = LAYOUTS[activeLayoutKey()];
    return lay[page] || lay.abc;
  }

  function repeatPreset() {
    const k = getSettings().vkRepeatSpeed;
    return REPEAT_PRESETS[k] || REPEAT_PRESETS.normal;
  }

  function toViewPos(e) {
    return window.innerHeight > window.innerWidth
      ? [e.clientY, window.innerWidth - e.clientX]
      : [e.clientX, e.clientY];
  }

  function getViewRect(el) {
    const r = el.getBoundingClientRect();
    if (!(window.innerHeight > window.innerWidth)) return r;
    const w = window.innerWidth;
    return {
      left: r.top,
      right: r.bottom,
      top: w - r.right,
      bottom: w - r.left,
      width: r.height,
      height: r.width
    };
  }

  function viewDims() {
    const fl = window.innerHeight > window.innerWidth;
    return [fl ? window.innerHeight : window.innerWidth, fl ? window.innerWidth : window.innerHeight];
  }

  function applySettings() {
    const s = getSettings();
    const scale = Math.max(0.7, Math.min(1.25, (Number(s.vkScale) || 100) / 100));
    const opacity = Math.max(0.5, Math.min(1, (Number(s.vkOpacity) || 96) / 100));
    const pos = s.vkPosition || 'bottom-center';

    root.style.setProperty('--vk-scale', String(scale));
    root.style.setProperty('--vk-opacity', String(opacity));
    if (hintsEl) {
      const showHints = s.vkShowHints !== false && document.body.classList.contains('gp-connected');
      hintsEl.hidden = !showHints;
    }

    if (customPos) {
      root.className = 'vk-root vk-pos-custom';
      const [vw, vh] = viewDims();
      const maxX = Math.max(0, vw - 220);
      const maxY = Math.max(0, vh - 120);
      root.style.left = `${Math.max(0, Math.min(maxX, customPos.x))}px`;
      root.style.top = `${Math.max(0, Math.min(maxY, customPos.y))}px`;
      root.style.right = 'auto';
      root.style.bottom = 'auto';
    } else {
      root.style.left = '';
      root.style.top = '';
      root.style.right = '';
      root.style.bottom = '';
      root.className = `vk-root vk-pos-${pos}`;
    }

    document.body.classList.toggle('vk-open', openState);
    if (openState) {
      syncToolbarChips();
      renderKeys();
      syncKeyboardOffsetVar();
    } else {
      document.documentElement.style.setProperty('--vk-height', '0px');
    }
  }

  function syncKeyboardOffsetVar() {
    if (!openState) {
      document.documentElement.style.setProperty('--vk-height', '0px');
      return;
    }
    requestAnimationFrame(() => {
      if (!openState) return;
      const r = getViewRect(root);
      const [, vh] = viewDims();
      const isBottom = !customPos && (root.className.includes('bottom') || !root.className.includes('top'));
      const h = isBottom ? Math.max(0, Math.round(vh - r.top + 6)) : 0;
      document.documentElement.style.setProperty('--vk-height', `${h}px`);
    });
  }

  function resetPosition() {
    customPos = null;
    applySettings();
  }

  function syncToolbarChips() {
    if (!chipsEl || !previewEl) return;
    if (mode !== 'chat') {
      chipsEl.hidden = true;
      previewEl.hidden = false;
      const val = activeInput ? (activeInput.value || '') : '';
      previewEl.textContent = val || (activeInput && activeInput.placeholder ? activeInput.placeholder : 'Type…');
      previewEl.classList.toggle('is-empty', !val);
      return;
    }
    previewEl.hidden = true;
    chipsEl.hidden = false;
    if (chipsEl.childElementCount === 0) {
      for (const chip of QUICK_CHIPS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'vk-chip';
        b.textContent = chip;
        b.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!activeInput) return;
          activeInput.value = chip + (chip === '/gamemode' ? ' ' : '');
          try {
            const len = activeInput.value.length;
            activeInput.setSelectionRange(len, len);
          } catch {}
          dispatchInput();
          playSound();
          haptic(10);
        });
        chipsEl.appendChild(b);
      }
    }
  }

  function updatePreview() {
    if (mode !== 'chat' && previewEl) {
      const val = activeInput ? (activeInput.value || '') : '';
      previewEl.textContent = val || (activeInput && activeInput.placeholder ? activeInput.placeholder : 'Type…');
      previewEl.classList.toggle('is-empty', !val);
    }
    if (hintCursorEl) {
      const hasSug = Boolean(mode === 'chat' && hasSuggestionsCb && hasSuggestionsCb());
      hintCursorEl.textContent = hasSug ? 'Cur/Auto' : 'Cur';
    }
  }

  function showKeyPopup(btn, label) {
    if (!popupEl || !btn || !label) return;
    const rootRect = getViewRect(root);
    const btnRect = getViewRect(btn);
    const cx = btnRect.left - rootRect.left + btnRect.width * 0.5;
    const topY = btnRect.top - rootRect.top;
    popupEl.textContent = label;
    popupEl.style.left = `${cx.toFixed(1)}px`;
    popupEl.style.top = `${Math.max(4, topY - 46).toFixed(1)}px`;
    popupEl.hidden = false;
    if (popupTimer) clearTimeout(popupTimer);
    popupTimer = setTimeout(() => {
      popupEl.hidden = true;
      popupTimer = 0;
    }, 150);
  }

  function stopBkspRepeat() {
    if (bkspTimer) { clearTimeout(bkspTimer); bkspTimer = 0; }
    if (bkspInterval) { clearInterval(bkspInterval); bkspInterval = 0; }
  }

  function startBkspRepeat() {
    stopBkspRepeat();
    backspace();
    const rp = repeatPreset();
    bkspTimer = setTimeout(() => {
      bkspTimer = 0;
      bkspInterval = setInterval(() => {
        if (!openState) { stopBkspRepeat(); return; }
        backspace();
      }, rp.bkspRep);
    }, rp.bkspInit);
  }

  function dispatchInput() {
    if (!activeInput) return;
    activeInput.dispatchEvent(new Event('input', { bubbles: true }));
    if (inputCb) inputCb(activeInput.value);
    updatePreview();
  }

  function getSelection(input) {
    const len = input.value.length;
    const start = typeof input.selectionStart === 'number' ? input.selectionStart : len;
    const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : start;
    return [Math.max(0, Math.min(len, start)), Math.max(0, Math.min(len, end))];
  }

  function insertText(text) {
    if (!activeInput) return;
    const maxLen = activeInput.maxLength > 0 ? activeInput.maxLength : 256;
    const [start, end] = getSelection(activeInput);
    const nextLen = activeInput.value.length - (end - start) + text.length;
    if (nextLen > maxLen) {
      const allowed = maxLen - (activeInput.value.length - (end - start));
      if (allowed <= 0) return;
      text = text.slice(0, allowed);
    }
    if (typeof activeInput.setRangeText === 'function') {
      activeInput.setRangeText(text, start, end, 'end');
    } else {
      activeInput.value = activeInput.value.slice(0, start) + text + activeInput.value.slice(end);
      try { activeInput.setSelectionRange(start + text.length, start + text.length); } catch {}
    }
    // One-shot shift auto-releases after typing a letter
    if (shiftState === 1 && text.length === 1 && /[a-zA-Z]/.test(text)) {
      shiftState = 0;
      renderKeys();
    }
    dispatchInput();
    playSound();
    playRumble(14, 0.12, 0.04);
    haptic(8);
  }

  function backspace() {
    if (!activeInput) return;
    const [start, end] = getSelection(activeInput);
    if (start === 0 && end === 0) return;
    const delStart = start === end ? start - 1 : start;
    if (typeof activeInput.setRangeText === 'function') {
      activeInput.setRangeText('', delStart, end, 'end');
    } else {
      activeInput.value = activeInput.value.slice(0, delStart) + activeInput.value.slice(end);
      try { activeInput.setSelectionRange(delStart, delStart); } catch {}
    }
    dispatchInput();
    playSound();
    playRumble(12, 0.1, 0.03);
    haptic(6);
  }

  function clearText() {
    if (!activeInput) return;
    activeInput.value = '';
    try { activeInput.setSelectionRange(0, 0); } catch {}
    dispatchInput();
    playSound();
    playRumble(20, 0.16, 0.05);
    haptic(12);
  }

  function moveCaret(delta) {
    if (!activeInput) return;
    const len = activeInput.value.length;
    const [start, end] = getSelection(activeInput);
    const base = delta < 0 ? start : end;
    const next = Math.max(0, Math.min(len, base + delta));
    try { activeInput.setSelectionRange(next, next); } catch {}
    playSound();
    haptic(6);
  }

  function tapShift() {
    const now = performance.now();
    if (shiftState === 1 && now - lastShiftTapAt < 380) {
      shiftState = 2; // double-tap caps lock
      lastShiftTapAt = 0;
    } else if (shiftState === 2) {
      shiftState = 0;
      lastShiftTapAt = 0;
    } else if (shiftState === 1) {
      shiftState = 0;
      lastShiftTapAt = now;
    } else {
      shiftState = 1;
      lastShiftTapAt = now;
    }
    renderKeys();
    playSound();
    haptic(9);
  }

  function setPage(nextPage) {
    page = nextPage;
    const rows = currentRows();
    row = Math.max(0, Math.min(rows.length - 1, row));
    col = Math.max(0, Math.min(rows[row].length - 1, col));
    renderKeys();
    playSound();
    haptic(8);
  }

  function submit() {
    if (!openState) return;
    const cb = submitCb;
    const inp = activeInput;
    playSound();
    playRumble(24, 0.2, 0.07);
    haptic(12);
    close();
    if (cb) {
      cb(inp ? inp.value : '');
    } else if (inp) {
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  function cancel() {
    if (!openState) return;
    const cb = cancelCb;
    playSound();
    close();
    if (cb) cb();
  }

  function pressKeyDef(item, btnEl) {
    if (!item) return;
    if (typeof item === 'string') {
      const out = isLetter(item) && shiftState > 0 ? item.toUpperCase() : item;
      showKeyPopup(btnEl, out);
      insertText(out);
      return;
    }
    switch (item.id) {
      case 'char':
      case 'slash':
        showKeyPopup(btnEl, item.ch);
        insertText(item.ch);
        break;
      case 'bksp':
        backspace();
        break;
      case 'space':
        insertText(' ');
        break;
      case 'shift':
        tapShift();
        break;
      case 'page':
        setPage('num');
        break;
      case 'sym':
        setPage('sym');
        break;
      case 'abc':
        setPage('abc');
        break;
      case 'send':
        submit();
        break;
    }
  }

  function highlightActive() {
    const showGpFocus = document.body.classList.contains('gp-connected');
    for (let r = 0; r < keyButtons.length; r++) {
      const rowBtns = keyButtons[r];
      for (let c = 0; c < rowBtns.length; c++) {
        rowBtns[c].classList.toggle('is-active', showGpFocus && r === row && c === col);
      }
    }
  }

  function renderKeys() {
    const rows = currentRows();
    row = Math.max(0, Math.min(rows.length - 1, row));
    col = Math.max(0, Math.min(rows[row].length - 1, col));

    gridEl.innerHTML = '';
    keyButtons = [];

    for (let r = 0; r < rows.length; r++) {
      const rowDef = rows[r];
      const rowEl = document.createElement('div');
      rowEl.className = 'vk-row' + (r === 2 && page === 'abc' ? ' vk-row--inset' : '') + (r === 0 && page === 'abc' ? ' vk-row--num' : '');
      const btns = [];

      for (let c = 0; c < rowDef.length; c++) {
        const item = rowDef[c];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'vk-key';
        btn.tabIndex = -1;

        if (typeof item === 'string') {
          btn.textContent = isLetter(item) && shiftState > 0 ? item.toUpperCase() : item;
          btn.style.flexGrow = '1';
        } else {
          if (item.cls) {
            item.cls.split(/\s+/).forEach(k => { if (k) btn.classList.add(k); });
          }
          if (item.id === 'shift') {
            btn.innerHTML = shiftState === 2 ? SVG_CAPS : (shiftState === 1 ? SVG_SHIFT_FILLED : SVG_SHIFT);
            if (shiftState > 0) btn.classList.add('is-toggled');
            if (shiftState === 2) btn.classList.add('is-caps');
            btn.setAttribute('aria-label', shiftState === 2 ? 'Caps lock on' : (shiftState === 1 ? 'Shift on' : 'Shift'));
          } else if (item.id === 'bksp') {
            btn.innerHTML = SVG_BKSP;
            btn.setAttribute('aria-label', 'Backspace');
          } else if (item.id === 'send') {
            btn.innerHTML = mode === 'text' ? SVG_DONE : SVG_SEND;
            btn.setAttribute('aria-label', mode === 'text' ? 'Done' : 'Send');
          } else {
            btn.textContent = item.label || '';
          }
          btn.style.flexGrow = String(item.w || 1);
        }

        const isBksp = typeof item === 'object' && item.id === 'bksp';
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          row = r;
          col = c;
          btn.classList.add('is-pressed');
          if (isBksp) {
            startBkspRepeat();
          } else {
            pressKeyDef(item, btn);
          }
        });
        const release = () => {
          btn.classList.remove('is-pressed');
          if (isBksp) stopBkspRepeat();
        };
        btn.addEventListener('pointerup', release);
        btn.addEventListener('pointercancel', release);
        btn.addEventListener('pointerleave', release);

        rowEl.appendChild(btn);
        btns.push(btn);
      }
      gridEl.appendChild(rowEl);
      keyButtons.push(btns);
    }

    highlightActive();
  }

  function moveSelection(dx, dy) {
    const rows = currentRows();
    if (dx !== 0) {
      const len = rows[row].length;
      col = (col + dx + len) % len;
    }
    if (dy !== 0) {
      const curMetrics = rowMetrics(rows[row]);
      const frac = curMetrics.total > 0 ? curMetrics.centers[col] / curMetrics.total : 0.5;
      row = (row + dy + rows.length) % rows.length;
      const nextMetrics = rowMetrics(rows[row]);
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < nextMetrics.centers.length; i++) {
        const nf = nextMetrics.centers[i] / nextMetrics.total;
        const d = Math.abs(nf - frac);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      col = bestIdx;
    }
    highlightActive();
    playSound();
  }

  // Optional drag to reposition when dragging the toolbar background
  dragBar.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    if (getSettings().vkPosition === 'bottom-dock') return;
    e.preventDefault();
    const rect = getViewRect(root);
    const [px, py] = toViewPos(e);
    dragging = {
      pointerId: e.pointerId,
      offsetX: px - rect.left,
      offsetY: py - rect.top
    };
    try { dragBar.setPointerCapture(e.pointerId); } catch {}
  });
  dragBar.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== dragging.pointerId) return;
    const rect = getViewRect(root);
    const [px, py] = toViewPos(e);
    const [vw, vh] = viewDims();
    const maxX = Math.max(0, vw - rect.width);
    const maxY = Math.max(0, vh - rect.height);
    customPos = {
      x: Math.max(0, Math.min(maxX, px - dragging.offsetX)),
      y: Math.max(0, Math.min(maxY, py - dragging.offsetY))
    };
    root.className = 'vk-root vk-pos-custom';
    root.style.left = `${customPos.x}px`;
    root.style.top = `${customPos.y}px`;
    root.style.right = 'auto';
    root.style.bottom = 'auto';
  });
  const endDrag = (e) => {
    if (!dragging || (e && e.pointerId !== dragging.pointerId)) return;
    dragging = null;
    syncKeyboardOffsetVar();
  };
  dragBar.addEventListener('pointerup', endDrag);
  dragBar.addEventListener('pointercancel', endDrag);

  layoutBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const next = activeLayoutKey() === 'qwerty' ? 'abc' : 'qwerty';
    if (onLayoutToggleCb) onLayoutToggleCb(next);
    else if (typeof opts.onLayoutChange === 'function') opts.onLayoutChange(next);
    renderKeys();
    playSound();
    haptic(8);
  });
  caretLeftBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); moveCaret(-1); });
  caretRightBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); moveCaret(1); });
  clearBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); clearText(); });
  if (kbSettingsBtn) {
    kbSettingsBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      playSound();
      if (onOpenKbSettings) {
        close();
        onOpenKbSettings();
      }
    });
  }
  closeBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    playSound();
    cancel();
  });

  function open(inputEl, config = {}) {
    if (!inputEl) return;
    activeInput = inputEl;
    mode = config.mode === 'text' ? 'text' : 'chat';
    submitCb = typeof config.onSubmit === 'function' ? config.onSubmit : null;
    cancelCb = typeof config.onCancel === 'function' ? config.onCancel : null;
    inputCb = typeof config.onInput === 'function' ? config.onInput : null;
    autocompleteCb = typeof config.onAutocomplete === 'function' ? config.onAutocomplete : null;
    hasSuggestionsCb = typeof config.hasSuggestions === 'function' ? config.hasSuggestions : null;
    onLayoutToggleCb = typeof config.onLayoutChange === 'function' ? config.onLayoutChange : null;

    if (hintSendEl) {
      hintSendEl.textContent = mode === 'text' ? 'Done' : 'Send';
    }

    if (!openState) {
      page = 'abc';
      shiftState = 0;
      row = 1;
      col = 0;
    }
    openState = true;
    navRepeatAt = 0;
    navHeldDir = '';
    bkspRepeatAt = 0;
    root.hidden = false;
    document.body.classList.add('vk-open');
    applySettings();
    updatePreview();
    syncKeyboardOffsetVar();
    requestAnimationFrame(() => {
      try { activeInput && activeInput.focus({ preventScroll: true }); } catch {}
    });
  }

  function close() {
    if (!openState) return;
    openState = false;
    dragging = null;
    stopBkspRepeat();
    if (popupTimer) { clearTimeout(popupTimer); popupTimer = 0; }
    if (popupEl) popupEl.hidden = true;
    root.hidden = true;
    document.body.classList.remove('vk-open');
    document.documentElement.style.setProperty('--vk-height', '0px');
    activeInput = null;
    submitCb = null;
    cancelCb = null;
    inputCb = null;
    autocompleteCb = null;
    hasSuggestionsCb = null;
    onLayoutToggleCb = null;
    navRepeatAt = 0;
    navHeldDir = '';
    bkspRepeatAt = 0;
  }

  function handleGamepad(state, now) {
    if (!openState || !state) return false;
    const {
      lx = 0, ly = 0,
      dUp = false, dDown = false, dLeft = false, dRight = false,
      btnAJust = false, btnBJust = false, btnBHeld = false,
      btnXJust = false, btnYJust = false,
      btnL1Just = false, btnR1Just = false,
      btnL2Just = false, btnR2Just = false,
      btnStartJust = false, btnToggleChatJust = false, btnSelectJust = false
    } = state;

    const rp = repeatPreset();
    const up = dUp || ly < -0.55;
    const down = dDown || ly > 0.55;
    const left = dLeft || lx < -0.55;
    const right = dRight || lx > 0.55;

    let dx = 0;
    let dy = 0;
    if (left && !right) dx = -1;
    else if (right && !left) dx = 1;
    if (up && !down) dy = -1;
    else if (down && !up) dy = 1;

    const dirKey = `${dx},${dy}`;
    if (dx !== 0 || dy !== 0) {
      if (dirKey !== navHeldDir || now >= navRepeatAt) {
        const isFirst = dirKey !== navHeldDir;
        navHeldDir = dirKey;
        moveSelection(dx, dy);
        navRepeatAt = now + (isFirst ? rp.navInit : rp.navRep);
      }
    } else {
      navHeldDir = '';
      navRepeatAt = 0;
    }

    if (btnSelectJust) { cancel(); return true; }
    if (btnToggleChatJust || btnStartJust) {
      if (mode === 'chat') cancel();
      else submit();
      return true;
    }
    if (btnYJust) { submit(); return true; }
    if (btnAJust) {
      const item = currentRows()[row]?.[col];
      pressKeyDef(item, keyButtons[row]?.[col]);
      return true;
    }
    if (btnBJust) {
      backspace();
      bkspRepeatAt = now + rp.bkspInit;
      return true;
    }
    if (btnBHeld && bkspRepeatAt > 0 && now >= bkspRepeatAt) {
      backspace();
      bkspRepeatAt = now + rp.bkspRep;
    } else if (!btnBHeld) {
      bkspRepeatAt = 0;
    }
    if (btnXJust) { insertText(' '); return true; }
    if (btnL1Just) { moveCaret(-1); return true; }
    if (btnR1Just) {
      if (mode === 'chat' && hasSuggestionsCb && hasSuggestionsCb() && autocompleteCb) {
        if (autocompleteCb()) {
          dispatchInput();
          playSound();
          playRumble(18, 0.15, 0.05);
          return true;
        }
      }
      moveCaret(1);
      return true;
    }
    if (btnL2Just) { tapShift(); return true; }
    if (btnR2Just) { setPage(page === 'abc' ? 'num' : 'abc'); return true; }
    updatePreview();
    return true;
  }

  window.addEventListener('resize', () => {
    if (openState) syncKeyboardOffsetVar();
  });
  window.addEventListener('orientationchange', () => {
    if (openState) setTimeout(syncKeyboardOffsetVar, 80);
  });

  applySettings();

  return {
    open,
    close,
    isOpen: () => openState,
    getActiveInput: () => activeInput,
    applySettings,
    resetPosition,
    handleGamepad,
    syncPreview: updatePreview
  };
}
