// In-game Chat & Command System
// Keyboard: T (chat), / (command), Enter (send), Tab (autocomplete), Up/Down (history), Esc (close).
// Controller: Start opens/closes chat & commands; B closes chat.

const MAX_MESSAGES = 60;
const MAX_HISTORY = 50;
const FADE_AFTER_MS = 7500;

function parseClockToTime(raw) {
  const s = String(raw || '').trim().toLowerCase();
  const presets = {
    sunrise: 0.0,
    morning: 0.08,
    day: 0.16,
    noon: 0.25,
    midday: 0.25,
    afternoon: 0.36,
    sunset: 0.50,
    dusk: 0.54,
    night: 0.72,
    midnight: 0.75,
    dawn: 0.94
  };
  if (Object.prototype.hasOwnProperty.call(presets, s)) return presets[s];
  // HH:MM or H:MM (e.g. 12:30, 6:00, 18:45, 0:00)
  const colon = s.match(/^(\d{1,2}):(\d{1,2})$/);
  if (colon) {
    const hh = Number(colon[1]);
    const mm = Number(colon[2]);
    if (hh >= 0 && hh <= 24 && mm >= 0 && mm <= 59) {
      const totalMin = ((hh % 24) * 60 + mm) % 1440;
      return ((totalMin - 360 + 1440) % 1440) / 1440;
    }
    return null;
  }
  // Compact 3-4 digit clock like 1230 or 0630
  if (/^\d{3,4}$/.test(s)) {
    const n = Number(s);
    const hh = Math.floor(n / 100);
    const mm = n % 100;
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      const totalMin = hh * 60 + mm;
      return ((totalMin - 360 + 1440) % 1440) / 1440;
    }
  }
  // Numeric Minecraft-style ticks (0..24000) or 24-hour number
  const num = Number(s);
  if (Number.isFinite(num) && s !== '') {
    if (num >= 0 && num <= 24) {
      const totalMin = Math.round(num * 60) % 1440;
      return ((totalMin - 360 + 1440) % 1440) / 1440;
    }
    if (num >= 0 && num <= 24000) {
      // 0 = 06:00 (0.0), 6000 = 12:00 (0.25), 18000 = 00:00 (0.75)
      return (num / 24000) % 1;
    }
  }
  return null;
}

function parseBoolArg(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'on' || s === 'true' || s === '1' || s === 'yes' || s === 'enable') return true;
  if (s === 'off' || s === 'false' || s === '0' || s === 'no' || s === 'disable') return false;
  return null;
}

function parseCoordToken(tok, current) {
  const s = String(tok || '').trim();
  if (!s) return NaN;
  if (s.startsWith('~')) {
    const rest = s.slice(1);
    if (!rest) return current;
    const off = Number(rest);
    return Number.isFinite(off) ? current + off : NaN;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export function createChatSystem(getCtx, opts = {}) {
  let isOpen = false;
  let openedAt = 0;
  let lastMessageAt = 0;
  let fadeTimer = 0;
  const history = [];
  let historyIdx = -1;
  let draftBeforeHistory = '';
  let suggestions = [];
  let sugIdx = -1;

  // Build clean mobile-first chat overlay (header + log + suggestions + input bar)
  const root = document.createElement('div');
  root.id = 'gameChat';
  root.className = 'chat-root';
  root.setAttribute('aria-live', 'polite');

  const headerEl = document.createElement('div');
  headerEl.className = 'chat-header';
  headerEl.hidden = true;

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'chat-hdr-btn';
  backBtn.setAttribute('aria-label', 'Back to game');
  backBtn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg><span>Back</span>';

  const titleEl = document.createElement('div');
  titleEl.className = 'chat-hdr-title';
  titleEl.textContent = 'Chat & Commands';

  const moreWrap = document.createElement('div');
  moreWrap.className = 'chat-more-wrap';

  const moreBtn = document.createElement('button');
  moreBtn.type = 'button';
  moreBtn.className = 'chat-hdr-btn chat-hdr-btn--icon';
  moreBtn.setAttribute('aria-label', 'More options');
  moreBtn.setAttribute('aria-expanded', 'false');
  moreBtn.innerHTML = '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';

  const moreMenu = document.createElement('div');
  moreMenu.className = 'chat-more-menu';
  moreMenu.hidden = true;
  moreMenu.setAttribute('role', 'menu');

  moreWrap.appendChild(moreBtn);
  moreWrap.appendChild(moreMenu);
  headerEl.appendChild(backBtn);
  headerEl.appendChild(titleEl);
  headerEl.appendChild(moreWrap);

  const logEl = document.createElement('div');
  logEl.className = 'chat-log';

  const sugBox = document.createElement('div');
  sugBox.className = 'chat-suggestions';
  sugBox.hidden = true;

  const barEl = document.createElement('div');
  barEl.className = 'chat-input-bar';
  barEl.hidden = true;

  const slashBtn = document.createElement('button');
  slashBtn.type = 'button';
  slashBtn.className = 'chat-slash-btn';
  slashBtn.textContent = '/';
  slashBtn.setAttribute('aria-label', 'Insert command slash');

  const prefixEl = document.createElement('span');
  prefixEl.className = 'chat-prefix';
  prefixEl.textContent = '>';

  const inputEl = document.createElement('input');
  inputEl.id = 'chatInput';
  inputEl.className = 'chat-input';
  inputEl.type = 'text';
  inputEl.maxLength = 180;
  inputEl.autocomplete = 'off';
  inputEl.spellcheck = false;
  inputEl.placeholder = 'Message or /command…';

  const kbBtn = document.createElement('button');
  kbBtn.type = 'button';
  kbBtn.className = 'chat-kb-btn';
  kbBtn.title = 'Show keyboard';
  kbBtn.setAttribute('aria-label', 'Show keyboard');
  kbBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h1M10 10h1M14 10h1M18 10h0M8 14h8"/></svg>';

  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'chat-send-btn';
  sendBtn.setAttribute('aria-label', 'Send message');
  sendBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4l17.45-7.48a1 1 0 0 0 0-1.84L3.4 3.6a.993.993 0 0 0-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z"/></svg>';

  barEl.appendChild(slashBtn);
  barEl.appendChild(prefixEl);
  barEl.appendChild(inputEl);
  barEl.appendChild(kbBtn);
  barEl.appendChild(sendBtn);

  root.appendChild(headerEl);
  root.appendChild(logEl);
  root.appendChild(sugBox);
  root.appendChild(barEl);
  document.body.appendChild(root);

  function setMoreMenuOpen(next) {
    const willOpen = Boolean(next);
    moreMenu.hidden = !willOpen;
    moreBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (!willOpen) return;
    const isDeviceKb = opts.isDeviceKeyboardEnabled ? Boolean(opts.isDeviceKeyboardEnabled()) : false;
    moreMenu.innerHTML = '';
    const items = [
      { label: 'Help (/help)', action: () => { inputEl.value = '/help'; submit(); } },
      { label: 'Set Day', action: () => { executeLine('/time day'); setMoreMenuOpen(false); } },
      { label: 'Set Night', action: () => { executeLine('/time night'); setMoreMenuOpen(false); } },
      { label: 'Toggle Fly', action: () => { executeLine('/fly'); setMoreMenuOpen(false); } },
      { label: 'Switch Mode', action: () => { const m = getCtx().getGameMode?.() === 'survival' ? 'creative' : 'survival'; executeLine(`/gamemode ${m}`); setMoreMenuOpen(false); } },
      { sep: true },
      { label: `Device Keyboard: ${isDeviceKb ? 'On' : 'Off'}`, action: () => { if (opts.onToggleDeviceKeyboard) opts.onToggleDeviceKeyboard(); setMoreMenuOpen(false); } },
      { label: 'Keyboard Settings', action: () => { close(); if (opts.onOpenKeyboardSettings) opts.onOpenKeyboardSettings(); } },
      { label: 'Clear Chat', danger: true, action: () => { clearMessages(); addMessage('Chat cleared.', 'muted'); setMoreMenuOpen(false); } }
    ];
    for (const it of items) {
      if (it.sep) {
        const sep = document.createElement('div');
        sep.className = 'chat-more-sep';
        moreMenu.appendChild(sep);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-more-item' + (it.danger ? ' is-danger' : '');
      btn.textContent = it.label;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (getCtx().playSound) getCtx().playSound();
        it.action();
      });
      moreMenu.appendChild(btn);
    }
  }

  function formatShortTime() {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function addMessage(text, kind = 'system') {
    const row = document.createElement('div');
    row.className = 'chat-msg chat-msg--' + kind;
    const timeSpan = document.createElement('span');
    timeSpan.className = 'chat-time';
    timeSpan.textContent = formatShortTime();
    const textSpan = document.createElement('span');
    textSpan.className = 'chat-text';
    textSpan.textContent = text;
    row.appendChild(timeSpan);
    row.appendChild(textSpan);
    logEl.appendChild(row);
    while (logEl.children.length > MAX_MESSAGES) {
      logEl.removeChild(logEl.firstChild);
    }
    logEl.scrollTop = logEl.scrollHeight;
    lastMessageAt = performance.now();
    root.classList.add('has-recent');
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => {
      if (!isOpen && performance.now() - lastMessageAt >= FADE_AFTER_MS - 50) {
        root.classList.remove('has-recent');
      }
    }, FADE_AFTER_MS);
  }

  function clearMessages() {
    logEl.innerHTML = '';
  }

  const COMMANDS = [
    {
      name: 'help',
      aliases: ['?'],
      usage: '/help [command]',
      desc: 'Show all available commands',
      run(args, ctx) {
        if (args[0]) {
          const target = args[0].replace(/^\//, '').toLowerCase();
          const found = COMMANDS.find(c => c.name === target || c.aliases.includes(target));
          if (!found) return addMessage(`Unknown command "/${target}". Type /help for the list.`, 'error');
          addMessage(`${found.usage} — ${found.desc}`, 'info');
          if (found.aliases.length) addMessage(`Aliases: ${found.aliases.map(a => '/' + a).join(', ')}`, 'muted');
          return;
        }
        addMessage('Commands: ' + COMMANDS.map(c => '/' + c.name).join(' '), 'info');
        addMessage('Type /help <cmd> for details · Tab to autocomplete', 'muted');
      }
    },
    {
      name: 'tp',
      aliases: ['teleport'],
      usage: '/tp <x,y,z> | /tp <x> <y> <z>',
      desc: 'Teleport to coordinates (supports ~ relative)',
      run(args, ctx) {
        const joined = args.join(' ').trim();
        if (!joined) return addMessage('Usage: /tp x,y,z  (example: /tp 10,70,25 or /tp ~ ~10 ~)', 'error');
        const parts = joined.replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean);
        if (parts.length < 3) return addMessage('Usage: /tp x,y,z (need X, Y, and Z coordinates)', 'error');
        const pos = ctx.getPos();
        const x = parseCoordToken(parts[0], pos.x);
        const y = parseCoordToken(parts[1], pos.y);
        const z = parseCoordToken(parts[2], pos.z);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
          return addMessage('Invalid coordinates. Use numbers or ~ (e.g. /tp 0,72,0).', 'error');
        }
        const safeY = Math.max(-60, Math.min(240, y));
        ctx.teleport(x, safeY, z);
        addMessage(`Teleported to ${x.toFixed(1)}, ${safeY.toFixed(1)}, ${z.toFixed(1)}`, 'ok');
      }
    },
    {
      name: 'seed',
      aliases: [],
      usage: '/seed',
      desc: 'Display the world generation seed',
      run(_args, ctx) {
        addMessage(`World Seed: ${ctx.getSeed()}`, 'ok');
      }
    },
    {
      name: 'time',
      aliases: [],
      usage: '/time <HH:MM | real | day | noon | sunset | night | midnight | 0-24000>',
      desc: 'Get or set the world clock (or /time real for real-world time)',
      run(args, ctx) {
        if (!args.length || args[0].toLowerCase() === 'query') {
          return addMessage(`Current Time: ${ctx.getTimeLabel()}`, 'info');
        }
        const arg = args[0].toLowerCase() === 'set' ? args[1] : args[0];
        if (arg && (arg.toLowerCase() === 'real' || arg.toLowerCase() === 'realtime')) {
          if (ctx.setRealTime) {
            ctx.setRealTime(true);
            return addMessage(`Synced to real-world time (${ctx.getTimeLabel()})`, 'ok');
          }
        }
        const t = parseClockToTime(arg);
        if (t === null) {
          return addMessage('Usage: /time HH:MM (e.g. /time 14:30), real, or day/noon/sunset/night', 'error');
        }
        ctx.setTime(t);
        addMessage(`Time set to ${ctx.getTimeLabel()}`, 'ok');
      }
    },
    {
      name: 'day',
      aliases: [],
      usage: '/day',
      desc: 'Set time to morning daylight (09:50)',
      run(_args, ctx) { ctx.setTime(0.16); addMessage(`Time set to ${ctx.getTimeLabel()}`, 'ok'); }
    },
    {
      name: 'noon',
      aliases: [],
      usage: '/noon',
      desc: 'Set time to bright noon (12:00)',
      run(_args, ctx) { ctx.setTime(0.25); addMessage(`Time set to ${ctx.getTimeLabel()}`, 'ok'); }
    },
    {
      name: 'sunset',
      aliases: [],
      usage: '/sunset',
      desc: 'Set time to sunset (18:00)',
      run(_args, ctx) { ctx.setTime(0.50); addMessage(`Time set to ${ctx.getTimeLabel()}`, 'ok'); }
    },
    {
      name: 'night',
      aliases: [],
      usage: '/night',
      desc: 'Set time to night (23:16)',
      run(_args, ctx) { ctx.setTime(0.72); addMessage(`Time set to ${ctx.getTimeLabel()}`, 'ok'); }
    },
    {
      name: 'spawn',
      aliases: ['home', 'respawn', 'kill'],
      usage: '/spawn',
      desc: 'Teleport back to the world spawn point',
      run(_args, ctx) {
        const sp = ctx.respawn();
        addMessage(`Returned to spawn (${sp.x.toFixed(1)}, ${sp.y.toFixed(1)}, ${sp.z.toFixed(1)})`, 'ok');
      }
    },
    {
      name: 'pos',
      aliases: ['coords', 'where'],
      usage: '/pos',
      desc: 'Show coordinates, chunk, and facing angle',
      run(_args, ctx) {
        const p = ctx.getPos();
        const cx = Math.floor(p.x / 16);
        const cz = Math.floor(p.z / 16);
        addMessage(`XYZ: ${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)} · Chunk: (${cx}, ${cz}) · Yaw: ${Math.round(p.yawDeg)}°`, 'info');
      }
    },
    {
      name: 'fly',
      aliases: [],
      usage: '/fly [on|off]',
      desc: 'Toggle or set flight mode',
      run(args, ctx) {
        const b = args[0] ? parseBoolArg(args[0]) : null;
        const state = ctx.setFly(b);
        addMessage(`Flight mode: ${state ? 'ON' : 'OFF'}`, 'ok');
      }
    },
    {
      name: 'speed',
      aliases: [],
      usage: '/speed <0.5-100 | reset>',
      desc: 'Set movement speed',
      run(args, ctx) {
        if (!args.length) return addMessage(`Current move speed: ${ctx.getSpeed()}`, 'info');
        if (args[0].toLowerCase() === 'reset') {
          ctx.setSpeed(6);
          return addMessage('Move speed reset to 6', 'ok');
        }
        const n = Number(args[0]);
        if (!Number.isFinite(n) || n < 0.5 || n > 100) {
          return addMessage('Speed must be between 0.5 and 20.', 'error');
        }
        ctx.setSpeed(n);
        addMessage(`Move speed set to ${n}`, 'ok');
      }
    },
    {
      name: 'fov',
      aliases: [],
      usage: '/fov <5-115>',
      desc: 'Set camera field of view',
      run(args, ctx) {
        if (!args.length) return addMessage(`Current FOV: ${Math.round(ctx.getFov())}°`, 'info');
        const n = Number(args[0]);
        if (!Number.isFinite(n) || n < 5 || n > 115) {
          return addMessage('FOV must be between 30 and 110.', 'error');
        }
        ctx.setFov(n);
        addMessage(`FOV set to ${Math.round(n)}°`, 'ok');
      }
    },
    {
      name: 'render',
      aliases: ['rd', 'view'],
      usage: '/render',
      desc: 'Show automatic frame+1 render distance (max 30 chunks)',
      run(_args, ctx) {
        addMessage(`Render distance is automatic (frame + 1 halo, max 30 chunks). Active: ${ctx.getRenderDistance()} chunks.`, 'info');
      }
    },
    {
      name: 'fps',
      aliases: [],
      usage: '/fps [0|30|60|90|120|144|240]',
      desc: 'Show live FPS or set max FPS limit (0 = unlimited)',
      run(args, ctx) {
        if (!args.length) {
          const s = ctx.getFpsInfo();
          return addMessage(`FPS: ${s.fps} (limit: ${s.maxFps > 0 ? s.maxFps : 'Unlimited'})`, 'info');
        }
        const n = Math.round(Number(args[0]));
        if (!Number.isFinite(n) || n < 0 || n > 300) {
          return addMessage('FPS limit must be 0 (unlimited) to 300.', 'error');
        }
        ctx.setMaxFps(n);
        addMessage(`Max FPS limit set to ${n > 0 ? n : 'Unlimited'}`, 'ok');
      }
    },
    {
      name: 'fog',
      aliases: [],
      usage: '/fog [on|off]',
      desc: 'Toggle distance fog',
      run(args, ctx) {
        const state = ctx.setFog(args[0] ? parseBoolArg(args[0]) : null);
        addMessage(`Distance fog: ${state ? 'ON' : 'OFF'}`, 'ok');
      }
    },
    {
      name: 'shadows',
      aliases: ['shadow'],
      usage: '/shadows [on|off]',
      desc: 'Toggle real-time sun shadows',
      run(args, ctx) {
        const state = ctx.setShadows(args[0] ? parseBoolArg(args[0]) : null);
        addMessage(`Shadows: ${state ? 'ON' : 'OFF'}`, 'ok');
      }
    },
    {
      name: 'daynight',
      aliases: ['dn'],
      usage: '/daynight [on|off]',
      desc: 'Toggle automatic day/night cycle',
      run(args, ctx) {
        const state = ctx.setDayNight(args[0] ? parseBoolArg(args[0]) : null);
        addMessage(`Day/Night cycle: ${state ? 'ON' : 'OFF'}`, 'ok');
      }
    },
    {
      name: 'mining',
      aliases: [],
      usage: '/mining [on|off]',
      desc: 'Toggle underground mining view',
      run(args, ctx) {
        const state = ctx.setMining(args[0] ? parseBoolArg(args[0]) : null);
        addMessage(`Mining view: ${state ? 'ON' : 'OFF'}`, 'ok');
      }
    },
    {
      name: 'ampe',
      aliases: ['stats', 'perf'],
      usage: '/ampe',
      desc: 'Print live AMPE 2.0 performance stats',
      run(_args, ctx) {
        const r = ctx.getAmpeSnapshot();
        addMessage(`AMPE — ${r.estFps} FPS (${r.avgFrameMs}ms) · Render ${r.avgRenderMs}ms · Draws ${r.drawCalls} · Tris ${r.triangles.toLocaleString()}`, 'info');
        addMessage(`Chunks ${r.loadedChunks} (${r.sectorCount} sec) · Cache ${r.cacheHitRate}% · Early-Z ${r.earlyZActive ? 'ON' : 'Cutout'} · Peak ${r.peakUploads}/fr`, 'muted');
      }
    },
    {
      name: 'tick',
      aliases: ['ticks', 'tps'],
      usage: '/tick <0–1000 | rate <tps> | <mult>x | query | reset | freeze>',
      desc: 'Set simulation tick rate up to 1000 ticks/sec (default 20 TPS = 1×)',
      run(args, ctx) {
        if (!ctx.getTickInfo || !ctx.setTickSpeed) {
          return addMessage('Tick controller is unavailable.', 'error');
        }
        const sub = args[0] ? args[0].toLowerCase() : 'query';
        if (sub === 'query' || sub === 'status') {
          const t = ctx.getTickInfo();
          addMessage(`Tick Rate: ${t.blockTps} TPS (${t.speed.toFixed(2)}×) · Actual: ${t.measuredBlockTps} TPS · MSPT: ${t.mspt.toFixed(2)}ms`, 'info');
          addMessage(`Physics: ${t.physicsTps} TPS · Day/Night: ${t.dayNightTps} TPS · Max: 1000 TPS`, 'muted');
          return;
        }
        if (sub === 'reset' || sub === 'default' || sub === 'normal' || sub === 'unfreeze') {
          const t = ctx.setTickSpeed(1);
          addMessage(`Tick rate reset to ${t.blockTps} TPS (${t.speed.toFixed(2)}× · Physics ${t.physicsTps} TPS · Day/Night ${t.dayNightTps} TPS)`, 'ok');
          return;
        }
        if (sub === 'freeze' || sub === 'pause') {
          ctx.setTickSpeed(0);
          addMessage('Simulation paused (0 TPS). Camera, Chat, Inventory & Chunks stay active. Use /tick reset to resume.', 'ok');
          return;
        }
        let targetSpeed = NaN;
        if (sub === 'rate' || sub === 'set') {
          const raw = args[1] ? Number(String(args[1]).replace(/tps$/i, '')) : NaN;
          if (!Number.isFinite(raw) || raw < 0 || raw > 1000) {
            return addMessage('Usage: /tick rate <0–1000> (max 1000 ticks per second)', 'error');
          }
          targetSpeed = raw / 20;
        } else if (sub.endsWith('x')) {
          const mult = Number(sub.slice(0, -1));
          if (!Number.isFinite(mult) || mult < 0 || mult > 50) {
            return addMessage('Usage: /tick <0–50>x (max 50× = 1000 TPS)', 'error');
          }
          targetSpeed = mult;
        } else {
          const tps = Number(sub.replace(/tps$/i, ''));
          if (!Number.isFinite(tps) || tps < 0 || tps > 1000) {
            return addMessage('Usage: /tick <0–1000 | rate <tps> | <mult>x | reset | freeze | query> (max 1000 TPS)', 'error');
          }
          targetSpeed = tps / 20;
        }
        const t = ctx.setTickSpeed(targetSpeed);
        if (t.blockTps === 0) {
          addMessage('Simulation paused (0 TPS). Camera, Chat, Inventory & Chunks stay active. Use /tick reset to resume.', 'ok');
        } else {
          addMessage(`Tick rate set to ${t.blockTps} TPS (${t.speed.toFixed(2)}×) — Physics: ${t.physicsTps} TPS · Day/Night: ${t.dayNightTps} TPS`, 'ok');
        }
      }
    },
    {
      name: 'info',
      aliases: ['debug', 'f3'],
      usage: '/info [on|off]',
      desc: 'Toggle full on-screen game info overlay (D-Pad Right / F3)',
      run(args, ctx) {
        if (!ctx.toggleDebugInfo) {
          return addMessage('Game info overlay is unavailable.', 'error');
        }
        const state = ctx.toggleDebugInfo(args[0] ? parseBoolArg(args[0]) : null);
        addMessage(`Game info overlay: ${state ? 'ON' : 'OFF'}`, 'ok');
      }
    },
    {
      name: 'gamemode',
      aliases: ['gm'],
      usage: '/gamemode <creative|survival|c|s>',
      desc: 'Switch between Creative (all blocks) and Survival mode',
      run(args, ctx) {
        if (!ctx.getGameMode || !ctx.setGameMode) {
          return addMessage('Game mode switching is unavailable.', 'error');
        }
        if (!args.length) {
          return addMessage(`Current game mode: ${ctx.getGameMode().toUpperCase()}`, 'info');
        }
        const a = args[0].toLowerCase();
        let next = null;
        if (a === 'creative' || a === 'c' || a === '1') next = 'creative';
        else if (a === 'survival' || a === 's' || a === '0') next = 'survival';
        if (!next) {
          return addMessage('Usage: /gamemode creative | survival', 'error');
        }
        const applied = ctx.setGameMode(next);
        addMessage(`Game mode set to ${applied.toUpperCase()}`, 'ok');
      }
    },
    {
      name: 'give',
      aliases: ['item'],
      usage: '/give <block_or_item> [count]',
      desc: 'Add any block or item into your inventory',
      run(args, ctx) {
        if (!ctx.giveItem) {
          return addMessage('Give command is unavailable.', 'error');
        }
        if (!args.length) {
          return addMessage('Usage: /give <name> [count] (e.g. /give torch 64, /give diamond_pickaxe)', 'error');
        }
        let count = 64;
        let queryParts = args;
        const last = Number(args[args.length - 1]);
        if (args.length > 1 && Number.isFinite(last) && last > 0) {
          count = Math.max(1, Math.min(64, Math.round(last)));
          queryParts = args.slice(0, -1);
        }
        const res = ctx.giveItem(queryParts.join('_'), count);
        if (!res || !res.ok) {
          return addMessage((res && res.error) || 'Unknown item. Open Creative Inventory (R) to browse all items.', 'error');
        }
        addMessage(`Gave ${res.count}× ${res.name}`, 'ok');
      }
    },
    {
      name: 'clear',
      aliases: ['cls'],
      usage: '/clear',
      desc: 'Clear chat message log',
      run() {
        clearMessages();
        addMessage('Chat cleared.', 'muted');
      }
    }
  ];

  function updateSuggestions() {
    const val = inputEl.value;
    if (!isOpen || !val.startsWith('/')) {
      sugBox.hidden = true;
      suggestions = [];
      sugIdx = -1;
      return;
    }
    const after = val.slice(1);
    const spaceAt = after.indexOf(' ');
    if (spaceAt !== -1) {
      const name = after.slice(0, spaceAt).toLowerCase();
      const cmd = COMMANDS.find(c => c.name === name || c.aliases.includes(name));
      if (!cmd) {
        sugBox.hidden = true;
        suggestions = [];
        sugIdx = -1;
        return;
      }
      sugBox.innerHTML = '';
      const hint = document.createElement('div');
      hint.className = 'chat-sug-item is-hint';
      hint.innerHTML = `<span class="chat-sug-name">${cmd.usage}</span><span class="chat-sug-desc">${cmd.desc}</span>`;
      sugBox.appendChild(hint);
      sugBox.hidden = false;
      suggestions = [];
      sugIdx = -1;
      return;
    }
    const q = after.toLowerCase();
    const matches = COMMANDS.filter(c => c.name.startsWith(q) || c.aliases.some(a => a.startsWith(q))).slice(0, 7);
    if (!matches.length) {
      sugBox.hidden = true;
      suggestions = [];
      sugIdx = -1;
      return;
    }
    suggestions = matches;
    sugIdx = sugIdx >= matches.length ? 0 : sugIdx;
    sugBox.innerHTML = '';
    for (let i = 0; i < matches.length; i++) {
      const c = matches[i];
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'chat-sug-item' + (i === sugIdx ? ' is-active' : '');
      item.innerHTML = `<span class="chat-sug-name">/${c.name}</span><span class="chat-sug-desc">${c.desc}</span>`;
      item.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        inputEl.value = '/' + c.name + ' ';
        inputEl.focus();
        updateSuggestions();
      });
      sugBox.appendChild(item);
    }
    sugBox.hidden = false;
  }

  function applySuggestion(idx) {
    const c = suggestions[idx];
    if (!c) return false;
    inputEl.value = '/' + c.name + ' ';
    sugIdx = -1;
    updateSuggestions();
    return true;
  }

  function executeLine(rawLine) {
    const line = String(rawLine || '').trim();
    if (!line) return;
    history.unshift(line);
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
    historyIdx = -1;

    const ctx = getCtx();
    if (!line.startsWith('/')) {
      const name = (ctx.getPlayerName && ctx.getPlayerName()) || 'Explorer';
      addMessage(`<${name}> ${line}`, 'chat');
      return;
    }
    const body = line.slice(1).trim();
    if (!body) return;
    const parts = body.split(/\s+/);
    const cmdName = parts[0].toLowerCase();
    const args = parts.slice(1);
    const cmd = COMMANDS.find(c => c.name === cmdName || c.aliases.includes(cmdName));
    if (!cmd) {
      addMessage(`Unknown command "/${cmdName}". Type /help for commands.`, 'error');
      return;
    }
    try {
      cmd.run(args, ctx);
    } catch {
      addMessage(`Failed to execute /${cmdName}.`, 'error');
    }
  }

  function open(initialText = '') {
    if (isOpen) {
      if (initialText && !inputEl.value) {
        inputEl.value = initialText;
        updateSuggestions();
      }
      if (opts.onOpenChange) opts.onOpenChange(true, inputEl);
      inputEl.focus();
      return;
    }
    isOpen = true;
    openedAt = performance.now();
    root.classList.add('is-open');
    root.classList.add('has-recent');
    headerEl.hidden = false;
    barEl.hidden = false;
    setMoreMenuOpen(false);
    inputEl.value = initialText;
    prefixEl.textContent = initialText.startsWith('/') ? '/' : '>';
    historyIdx = -1;
    draftBeforeHistory = initialText;
    sugIdx = -1;
    updateSuggestions();
    if (opts.onOpenChange) opts.onOpenChange(true, inputEl);
    requestAnimationFrame(() => {
      try {
        inputEl.focus({ preventScroll: true });
        const len = inputEl.value.length;
        inputEl.setSelectionRange(len, len);
      } catch {}
    });
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    setMoreMenuOpen(false);
    root.classList.remove('is-open');
    headerEl.hidden = true;
    barEl.hidden = true;
    sugBox.hidden = true;
    suggestions = [];
    sugIdx = -1;
    historyIdx = -1;
    if (opts.onOpenChange) opts.onOpenChange(false, inputEl);
    inputEl.blur();
    lastMessageAt = performance.now();
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => {
      if (!isOpen && performance.now() - lastMessageAt >= FADE_AFTER_MS - 50) {
        root.classList.remove('has-recent');
      }
    }, FADE_AFTER_MS);
  }

  function submit() {
    const val = inputEl.value;
    const ctx = getCtx();
    if (ctx.playSound) ctx.playSound();
    close();
    executeLine(val);
    inputEl.value = '';
  }

  inputEl.addEventListener('pointerdown', () => {
    if (opts.onOpenChange && isOpen) opts.onOpenChange(true, inputEl);
  });

  inputEl.addEventListener('input', () => {
    prefixEl.textContent = inputEl.value.startsWith('/') ? '/' : '>';
    sugIdx = -1;
    updateSuggestions();
  });

  inputEl.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (opts.onHardwareKey) opts.onHardwareKey(e);
    if (e.key === 'Escape') {
      e.preventDefault();
      if (performance.now() - openedAt > 90) close();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (performance.now() - openedAt > 90) submit();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (suggestions.length) {
        const idx = sugIdx >= 0 ? sugIdx : 0;
        applySuggestion(idx);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (suggestions.length && sugBox.hidden === false) {
        sugIdx = sugIdx <= 0 ? suggestions.length - 1 : sugIdx - 1;
        updateSuggestions();
        return;
      }
      if (history.length) {
        if (historyIdx === -1) draftBeforeHistory = inputEl.value;
        historyIdx = Math.min(history.length - 1, historyIdx + 1);
        inputEl.value = history[historyIdx];
        prefixEl.textContent = inputEl.value.startsWith('/') ? '/' : '>';
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (suggestions.length && sugBox.hidden === false) {
        sugIdx = (sugIdx + 1) % suggestions.length;
        updateSuggestions();
        return;
      }
      if (historyIdx > -1) {
        historyIdx--;
        inputEl.value = historyIdx === -1 ? draftBeforeHistory : history[historyIdx];
        prefixEl.textContent = inputEl.value.startsWith('/') ? '/' : '>';
      }
    }
  });

  backBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (getCtx().playSound) getCtx().playSound();
    close();
  });

  moreBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (getCtx().playSound) getCtx().playSound();
    setMoreMenuOpen(moreMenu.hidden);
  });

  document.addEventListener('pointerdown', (e) => {
    if (!isOpen || moreMenu.hidden) return;
    if (!moreWrap.contains(e.target)) setMoreMenuOpen(false);
  });

  slashBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (getCtx().playSound) getCtx().playSound();
    if (!inputEl.value.startsWith('/')) {
      inputEl.value = '/' + inputEl.value;
    } else {
      inputEl.value = inputEl.value.slice(1);
    }
    prefixEl.textContent = inputEl.value.startsWith('/') ? '/' : '>';
    updateSuggestions();
    if (opts.onOpenChange) opts.onOpenChange(true, inputEl);
  });

  kbBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (getCtx().playSound) getCtx().playSound();
    if (opts.onRequestKeyboard) opts.onRequestKeyboard(inputEl);
  });

  inputEl.addEventListener('pointerdown', () => {
    const isDeviceKb = opts.isDeviceKeyboardEnabled ? Boolean(opts.isDeviceKeyboardEnabled()) : false;
    if (!isDeviceKb && opts.onRequestKeyboard) {
      opts.onRequestKeyboard(inputEl, true);
    }
  });

  sendBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    submit();
  });

  return {
    open,
    close,
    toggle: (initial = '') => (isOpen ? close() : open(initial)),
    isOpen: () => isOpen,
    getInput: () => inputEl,
    submit,
    hasSuggestions: () => suggestions.length > 0 && !sugBox.hidden,
    autocompleteTop: () => (suggestions.length ? applySuggestion(sugIdx >= 0 ? sugIdx : 0) : false),
    syncInput: () => {
      prefixEl.textContent = inputEl.value.startsWith('/') ? '/' : '>';
      sugIdx = -1;
      updateSuggestions();
    },
    addMessage,
    execute: executeLine,
    commands: COMMANDS
  };
}
