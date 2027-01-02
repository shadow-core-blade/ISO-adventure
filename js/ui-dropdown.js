// Professional, glitch-free custom floating dropdown enhancer for <select class="mc-select">.
// Uses position:fixed popovers with smart flip-up/flip-down viewport clamping, live reposition,
// typeahead search, keyboard navigation, touch polish, and gamepad support.

export function initCustomDropdowns(root = document, onSelectSound = null) {
  if (!root || typeof document === 'undefined') {
    return { syncAll() {}, close() {}, isOpen: () => false, getMenu: () => null, cycleSelect() {} };
  }

  const instances = new Map();
  const byId = new Map();
  let openInstance = null;

  // Single shared portal menu appended to document.body avoids all overflow/z-index clipping glitches.
  const menu = document.createElement('div');
  menu.className = 'mc-dd-menu';
  menu.setAttribute('role', 'listbox');
  menu.hidden = true;
  document.body.appendChild(menu);

  let activeIndex = -1;
  let menuOptions = [];
  let typeaheadBuf = '';
  let typeaheadTimer = 0;
  let rafReposition = 0;

  function isForceLandscape() {
    return window.innerHeight > window.innerWidth;
  }
  function getViewRect(el) {
    const r = el.getBoundingClientRect();
    if (!isForceLandscape()) return r;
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
  function positionMenu(trigger) {
    const r = getViewRect(trigger);
    const vw = isForceLandscape() ? window.innerHeight : window.innerWidth;
    const vh = isForceLandscape() ? window.innerWidth : window.innerHeight;
    // Close cleanly if the trigger scrolled out of the visible viewport.
    if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) {
      closeMenu(false);
      return;
    }
    const margin = 8;
    const gap = 5;

    menu.style.minWidth = Math.max(Math.round(r.width), 168) + 'px';
    menu.style.maxWidth = Math.min(vw - margin * 2, Math.max(Math.round(r.width) + 72, 280)) + 'px';
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.hidden = false;

    const naturalH = Math.min(menu.scrollHeight + 4, 290);
    const spaceBelow = vh - r.bottom - gap - margin;
    const spaceAbove = r.top - gap - margin;

    let openUp = false;
    let maxH = naturalH;
    if (spaceBelow < Math.min(naturalH, 190) && spaceAbove > spaceBelow) {
      openUp = true;
      maxH = Math.max(96, Math.min(naturalH, spaceAbove));
    } else {
      maxH = Math.max(96, Math.min(naturalH, spaceBelow));
    }

    menu.style.maxHeight = maxH + 'px';
    const menuW = Math.min(menu.offsetWidth, vw - margin * 2);
    let left = r.right - menuW;
    if (left < margin) left = r.left;
    if (left + menuW > vw - margin) left = vw - margin - menuW;
    if (left < margin) left = margin;

    const actualH = Math.min(menu.offsetHeight || maxH, maxH);
    const top = openUp ? Math.max(margin, r.top - gap - actualH) : Math.min(vh - margin - actualH, r.bottom + gap);

    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(top) + 'px';
    menu.dataset.side = openUp ? 'top' : 'bottom';
  }

  function scheduleReposition() {
    if (!openInstance || rafReposition) return;
    rafReposition = requestAnimationFrame(() => {
      rafReposition = 0;
      if (openInstance) positionMenu(openInstance.trigger);
    });
  }

  function highlightOption(idx) {
    activeIndex = idx;
    for (let i = 0; i < menuOptions.length; i++) {
      menuOptions[i].classList.toggle('is-active', i === idx);
    }
    const opt = menuOptions[idx];
    if (opt && opt.scrollIntoView) {
      opt.scrollIntoView({ block: 'nearest' });
    }
  }

  function closeMenu(returnFocus = false) {
    if (!openInstance) return;
    const prev = openInstance;
    openInstance = null;
    if (rafReposition) {
      cancelAnimationFrame(rafReposition);
      rafReposition = 0;
    }
    prev.trigger.setAttribute('aria-expanded', 'false');
    prev.trigger.classList.remove('is-open');
    menu.classList.remove('is-open');
    menu.hidden = true;
    menu.innerHTML = '';
    menuOptions = [];
    activeIndex = -1;
    typeaheadBuf = '';
    if (typeaheadTimer) {
      clearTimeout(typeaheadTimer);
      typeaheadTimer = 0;
    }
    if (returnFocus && prev.trigger) {
      try { prev.trigger.focus({ preventScroll: true }); } catch {}
    }
  }

  function syncInstance(inst) {
    const sel = inst.select;
    const opt = sel.options[sel.selectedIndex] || sel.options[0];
    inst.labelEl.textContent = opt ? opt.textContent : '';
    inst.trigger.title = opt ? opt.textContent : '';
    inst.trigger.disabled = sel.disabled;
  }

  function commitValue(inst, value) {
    const sel = inst.select;
    if (sel.value !== value) {
      sel.value = value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (onSelectSound) {
      onSelectSound();
    }
    syncInstance(inst);
    closeMenu(true);
  }

  function openMenu(inst) {
    if (openInstance === inst) {
      closeMenu(false);
      return;
    }
    closeMenu(false);
    if (inst.select.disabled) return;
    openInstance = inst;
    inst.trigger.setAttribute('aria-expanded', 'true');
    inst.trigger.classList.add('is-open');

    const sel = inst.select;
    menu.innerHTML = '';
    menuOptions = [];
    const frag = document.createDocumentFragment();
    let selIdx = 0;

    for (let i = 0; i < sel.options.length; i++) {
      const o = sel.options[i];
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'mc-dd-option';
      item.setAttribute('role', 'option');
      const isSelected = o.value === sel.value;
      if (isSelected) {
        item.classList.add('is-selected');
        item.setAttribute('aria-selected', 'true');
        selIdx = i;
      } else {
        item.setAttribute('aria-selected', 'false');
      }
      if (o.disabled) item.disabled = true;

      const textSpan = document.createElement('span');
      textSpan.className = 'mc-dd-option-text';
      textSpan.textContent = o.textContent;

      const checkSpan = document.createElement('span');
      checkSpan.className = 'mc-dd-option-check';
      checkSpan.setAttribute('aria-hidden', 'true');
      checkSpan.innerHTML = isSelected
        ? '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square"><path d="M3 8.5l3.2 3.2L13 5"/></svg>'
        : '';

      item.appendChild(textSpan);
      item.appendChild(checkSpan);

      const val = o.value;
      const idx = i;
      item.addEventListener('pointerenter', () => {
        if (!o.disabled) highlightOption(idx);
      });
      item.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!o.disabled) commitValue(inst, val);
      });
      frag.appendChild(item);
      menuOptions.push(item);
    }

    menu.appendChild(frag);
    positionMenu(inst.trigger);
    if (!openInstance) return;
    highlightOption(selIdx);
    requestAnimationFrame(() => {
      if (openInstance === inst) menu.classList.add('is-open');
    });
  }

  function enhanceSelect(select) {
    if (!select || instances.has(select)) return;
    const parent = select.parentElement;
    if (!parent) return;

    select.classList.add('mc-select-native-hidden');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'mc-dd-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    if (select.id) trigger.dataset.forSelect = select.id;

    const labelEl = document.createElement('span');
    labelEl.className = 'mc-dd-label';

    const chevron = document.createElement('span');
    chevron.className = 'mc-dd-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="square"><path d="M4 6l4 4 4-4"/></svg>';

    trigger.appendChild(labelEl);
    trigger.appendChild(chevron);
    select.insertAdjacentElement('afterend', trigger);

    const inst = { select, trigger, labelEl };
    instances.set(select, inst);
    if (select.id) byId.set(select.id, inst);
    syncInstance(inst);

    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (onSelectSound && openInstance !== inst) onSelectSound();
      openMenu(inst);
    });

    trigger.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        if (!openInstance) {
          e.preventDefault();
          e.stopPropagation();
          openMenu(inst);
        }
      }
    });

    select.addEventListener('change', () => syncInstance(inst));
  }

  root.querySelectorAll('select.mc-select').forEach(enhanceSelect);

  document.addEventListener('pointerdown', (e) => {
    if (!openInstance) return;
    if (menu.contains(e.target) || openInstance.trigger.contains(e.target)) return;
    closeMenu(false);
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!openInstance) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      let next = activeIndex + 1;
      while (next < menuOptions.length && menuOptions[next].disabled) next++;
      if (next < menuOptions.length) highlightOption(next);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      let prev = activeIndex - 1;
      while (prev >= 0 && menuOptions[prev].disabled) prev--;
      if (prev >= 0) highlightOption(prev);
      return;
    }
    if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      highlightOption(0);
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      highlightOption(menuOptions.length - 1);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      const sel = openInstance.select;
      const opt = sel.options[activeIndex];
      if (opt && !opt.disabled) commitValue(openInstance, opt.value);
      return;
    }
    if (e.key === 'Tab') {
      closeMenu(false);
      return;
    }
    // Typeahead quick jump
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      typeaheadBuf += e.key.toLowerCase();
      if (typeaheadTimer) clearTimeout(typeaheadTimer);
      typeaheadTimer = setTimeout(() => { typeaheadBuf = ''; typeaheadTimer = 0; }, 550);
      const sel = openInstance.select;
      for (let i = 0; i < sel.options.length; i++) {
        if (!sel.options[i].disabled && (sel.options[i].textContent || '').trim().toLowerCase().startsWith(typeaheadBuf)) {
          highlightOption(i);
          break;
        }
      }
    }
  }, true);

  const settingsContent = document.getElementById('settingsContent');
  if (settingsContent) {
    settingsContent.addEventListener('scroll', scheduleReposition, { passive: true });
  }
  window.addEventListener('resize', scheduleReposition, { passive: true });

  function syncAll() {
    for (const inst of instances.values()) syncInstance(inst);
  }

  function cycleSelect(selectId, dir) {
    const inst = byId.get(selectId);
    if (!inst || inst.select.disabled) return;
    const sel = inst.select;
    const len = sel.options.length;
    if (!len) return;
    let next = (sel.selectedIndex + dir + len) % len;
    let guard = 0;
    while (sel.options[next].disabled && guard < len) {
      next = (next + dir + len) % len;
      guard++;
    }
    sel.selectedIndex = next;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    syncInstance(inst);
  }

  return {
    syncAll,
    close: () => closeMenu(false),
    isOpen: () => Boolean(openInstance),
    getMenu: () => (openInstance ? menu : null),
    cycleSelect
  };
}
