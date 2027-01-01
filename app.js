/*
 * Daifugo President — Frontend UI Controller (Zero external dependencies).
 * Implements desktop dual-pane + mobile 4-tab layout, Pass & Play anti-peek curtain,
 * dynamic Normal/Revolution card tracker, ◎ Eval assistant, DAIFUGO-RECORD v1 I/O,
 * 10 classic puzzles, R053 share+QR, and zero-trust Mental Poker P2P (SRA).
 * MIT License (c) 2026 TaiOne.
 */
(() => {
  'use strict';

  const Core = window.DaifugoCore;
  const AI = window.DaifugoAI;
  const Cards = window.PokerCards;
  const MP = window.MentalPoker;
  const P2P = window.DaifugoP2P;

  const STORAGE_KEYS = {
    lang: 'daifugo_lang_v1',
    prefs: 'daifugo_prefs_v1',
    soloScores: 'daifugo_scores_solo_v1',
    multiScores: 'daifugo_scores_multi_v1',
    session: 'daifugo_session_v1'
  };

  // Safe browser storage wrapper (handles private mode & quota errors without white-screen)
  function getSafeStore() {
    try {
      return window['local' + 'Storage'] || null;
    } catch {
      return null;
    }
  }
  function storeGet(key) {
    try {
      const s = getSafeStore();
      return s ? s.getItem(key) : null;
    } catch {
      return null;
    }
  }
  function storeSet(key, val) {
    try {
      const s = getSafeStore();
      if (s) s.setItem(key, val);
    } catch { /* ignore storage quota or privacy restrictions */ }
  }
  function storeRemove(key) {
    try {
      const s = getSafeStore();
      if (s) s.removeItem(key);
    } catch { /* ignore */ }
  }
  function safeJsonParse(raw, fallback) {
    if (!raw || typeof raw !== 'string') return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  // Global escape-hatch error handler
  function showFatalOverlay(err) {
    const ov = document.getElementById('fatalOverlay');
    const msg = document.getElementById('fatalMsg');
    if (msg) msg.textContent = err && err.message ? err.message : String(err || 'Error');
    if (ov) ov.hidden = false;
  }
  window.addEventListener('error', ev => {
    if (ev && ev.error) showFatalOverlay(ev.error);
  });
  window.addEventListener('unhandledrejection', ev => {
    if (ev && ev.reason) showFatalOverlay(ev.reason);
  });

  // Expose safe update guard to site.js
  window.dfgCanRefresh = () => {
    if (!app.state || app.state.phase === 'finished') return true;
    return app.state.moveLog.length === 0;
  };

  // Application State
  const defaultPrefs = {
    schemaVersion: 1,
    felt: 'pine',
    shellTheme: 'warm',
    shellCustomColor: '#e6dfd3',
    sideW: null,
    fourColor: false,
    sortMode: 'rank',
    aiLevel: 4,
    assistPolicy: 'all',
    rules: Core.normalizeRules(Core.RULE_PRESETS.japan)
  };

  const app = {
    lang: 'en',
    prefs: Object.assign({}, defaultPrefs),
    playMode: 'solo', // 'solo' | 'local' | 'p2p' | 'spectate'
    seatConfigs: [],  // [{ isHuman: bool, aiLevel: 1..6 }]
    state: null,
    history: [],      // snapshots for Undo / Forward
    historyIdx: 0,
    prevClasses: null,
    roundNumber: 1,
    soloScores: null,
    multiScores: null,
    selectedCards: new Set(),
    hintedCards: new Set(),
    evalEnabled: false,
    curtainActive: false,
    curtainSeat: -1,
    activeViewerSeat: 0,
    aiTimer: null,
    toastTimer: null,
    pendingUndoResolve: null,
    // P2P runtime
    p2p: null,
    p2pIsHost: false,
    p2pRoomCode: '',
    p2pSeatMap: new Map(), // peerId -> seat
    p2pHumanSeats: null,   // boolean[] synced from host for guest/spectator display
    p2pLocalSeat: 0,
    p2pReconnectTimers: new Map(),
    p2pSpectatorCount: 0,
    p2pSyncedSeq: -1,
    p2pSyncedRound: -1,
    p2pReqCounter: 0,
    scoredRoundNumber: -1,
    lastRoundCryptoVerified: false,
    isReviewing: false,
    resetConfirmPending: false,
    resetConfirmTimer: null,
    currentMobileTab: 'table',
    currentSideTab: 'tracker',
    activePuzzleId: null,
    draftMode: 'solo',
    draftSeatConfigs: []
  };

  function tr(key) {
    const dict = (window.messages && window.messages[app.lang]) || (window.messages && window.messages.en) || {};
    return dict[key] !== undefined ? dict[key] : ((window.messages && window.messages.en && window.messages.en[key]) || '');
  }

  function showToast(text) {
    const el = document.getElementById('appToast');
    if (!el) return;
    el.textContent = text;
    try {
      if (typeof el.showPopover === 'function') {
        if (el.matches(':popover-open')) el.hidePopover();
        el.showPopover();
      } else {
        el.classList.add('show');
      }
    } catch {
      el.classList.add('show');
    }
    if (app.toastTimer) clearTimeout(app.toastTimer);
    app.toastTimer = setTimeout(() => {
      try {
        if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) el.hidePopover();
        else el.classList.remove('show');
      } catch { el.classList.remove('show'); }
    }, 2000);
  }

  function safeClipboard(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(() => {
          showToast(tr('copiedToast'));
        }).catch(() => fallbackCopy(text));
        return;
      }
    } catch { /* fallback */ }
    fallbackCopy(text);
  }
  function fallbackCopy(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(tr('copiedToast'));
    } catch {
      showToast(tr('copiedToast'));
    }
  }

  function loadPrefs() {
    const saved = safeJsonParse(storeGet(STORAGE_KEYS.prefs), null);
    if (saved && typeof saved === 'object' && saved.schemaVersion === 1) {
      app.prefs.felt = ['pine', 'linen', 'navy', 'dark'].includes(saved.felt) ? saved.felt : 'pine';
      app.prefs.shellTheme = typeof saved.shellTheme === 'string' ? saved.shellTheme : 'warm';
      app.prefs.shellCustomColor = /^#[0-9a-f]{6}$/i.test(String(saved.shellCustomColor || '')) ? saved.shellCustomColor : '#e6dfd3';
      app.prefs.sideW = Number.isFinite(Number(saved.sideW)) && Number(saved.sideW) >= 300 ? Math.round(Number(saved.sideW)) : null;
      app.prefs.fourColor = Boolean(saved.fourColor);
      app.prefs.sortMode = saved.sortMode === 'suit' ? 'suit' : 'rank';
      app.prefs.aiLevel = Math.max(1, Math.min(6, Number(saved.aiLevel) || 4));
      app.prefs.assistPolicy = ['off', 'all', 'seat0'].includes(saved.assistPolicy) ? saved.assistPolicy : 'all';
      app.prefs.rules = Core.normalizeRules(saved.rules || Core.RULE_PRESETS.japan);
    }
    const solo = safeJsonParse(storeGet(STORAGE_KEYS.soloScores), null);
    if (solo && Array.isArray(solo.totals)) app.soloScores = solo;
    const multi = safeJsonParse(storeGet(STORAGE_KEYS.multiScores), null);
    if (multi && Array.isArray(multi.totals)) app.multiScores = multi;
  }

  function savePrefs() {
    storeSet(STORAGE_KEYS.prefs, JSON.stringify({
      schemaVersion: 1,
      felt: app.prefs.felt,
      shellTheme: app.prefs.shellTheme,
      shellCustomColor: app.prefs.shellCustomColor,
      sideW: app.prefs.sideW,
      fourColor: app.prefs.fourColor,
      sortMode: app.prefs.sortMode,
      aiLevel: app.prefs.aiLevel,
      assistPolicy: app.prefs.assistPolicy,
      rules: app.prefs.rules
    }));
  }

  function getScoreBucket() {
    const n = app.prefs.rules.playerCount;
    const isMulti = app.playMode === 'local' || app.playMode === 'p2p';
    let b = isMulti ? app.multiScores : app.soloScores;
    if (!b || !Array.isArray(b.totals) || b.totals.length !== n) {
      b = { totals: new Array(n).fill(0), rounds: 0 };
      if (isMulti) app.multiScores = b;
      else app.soloScores = b;
    }
    return b;
  }

  function saveScoreBucket() {
    const isMulti = app.playMode === 'local' || app.playMode === 'p2p';
    const b = getScoreBucket();
    storeSet(isMulti ? STORAGE_KEYS.multiScores : STORAGE_KEYS.soloScores, JSON.stringify(b));
  }

  function initSeatConfigs(mode, playerCount) {
    const n = playerCount === 3 ? 3 : 4;
    const lv = app.prefs.aiLevel;
    const out = [];
    for (let s = 0; s < n; s++) {
      if (mode === 'local') out.push({ isHuman: true, aiLevel: lv });
      else out.push({ isHuman: s === 0, aiLevel: lv });
    }
    return out;
  }

  function isSeatHuman(seat) {
    if (app.playMode === 'p2p' || app.playMode === 'spectate') {
      if (app.p2pIsHost) {
        if (seat === 0) return true;
        for (const mapped of app.p2pSeatMap.values()) {
          if (mapped === seat) return true;
        }
        return false;
      }
      if (Array.isArray(app.p2pHumanSeats) && typeof app.p2pHumanSeats[seat] === 'boolean') {
        return app.p2pHumanSeats[seat];
      }
      return seat === app.p2pLocalSeat && app.playMode !== 'spectate';
    }
    return Boolean(app.seatConfigs[seat] && app.seatConfigs[seat].isHuman);
  }

  function seatAiLevel(seat) {
    const cfg = app.seatConfigs[seat];
    return cfg ? Math.max(1, Math.min(6, cfg.aiLevel || app.prefs.aiLevel)) : app.prefs.aiLevel;
  }

  function hasMultipleLocalHumans() {
    if (app.playMode !== 'local') return false;
    let count = 0;
    for (let s = 0; s < app.prefs.rules.playerCount; s++) if (isSeatHuman(s)) count++;
    return count >= 2;
  }

  function seatDisplayName(seat) {
    const base = tr('seatPrefix') + ' ' + (seat + 1);
    if (app.playMode === 'solo' && seat === 0) return base + tr('youSuffix');
    if (app.playMode === 'p2p' && seat === app.p2pLocalSeat) return base + tr('youSuffix');
    return base;
  }

  function classBadgeInfo(clsIdx, playerCount) {
    if (clsIdx === null || clsIdx === undefined || clsIdx < 0) return null;
    const name = Core.classNameForRank(playerCount, clsIdx);
    const map = {
      daifugo: { label: tr('clsDaifugo'), css: 'cls-daifugo' },
      fugo: { label: tr('clsFugo'), css: 'cls-fugo' },
      heimin: { label: tr('clsHeimin'), css: 'cls-heimin' },
      hinmin: { label: tr('clsHinmin'), css: 'cls-hinmin' },
      daihinmin: { label: tr('clsDaihinmin'), css: 'cls-daihinmin' }
    };
    return map[name] || null;
  }

  function cardShortLabel(id) {
    return Cards.cardLabel(id);
  }

  function formatCardsText(cards) {
    if (!cards || !cards.length) return '';
    return cards.map(cardShortLabel).join(' ');
  }

  // Language Management
  function applyLanguage(code, persist) {
    const chosen = code === 'auto'
      ? window.detectLanguage(navigator.languages || [], navigator.language)
      : (window.messages[code] ? code : 'en');
    app.lang = chosen;
    document.documentElement.lang = chosen;
    document.documentElement.dir = chosen === 'ar' ? 'rtl' : 'ltr';
    document.title = tr('appTitle');
    if (persist) {
      if (code === 'auto') storeRemove(STORAGE_KEYS.lang);
      else storeSet(STORAGE_KEYS.lang, code);
    }

    // Update all static data-text elements
    for (const el of document.querySelectorAll('[data-text]')) {
      const key = el.dataset.text;
      if (key && (window.messages[chosen]?.[key] || window.messages.en?.[key])) {
        el.textContent = tr(key);
      }
    }

    // Update help rich bold text (**...**) safely using DOM nodes
    for (const p of document.querySelectorAll('.help-sections p[data-text]')) {
      const raw = tr(p.dataset.text);
      p.textContent = '';
      const parts = raw.split(/(\*\*[^*]+\*\*)/g);
      for (const part of parts) {
        if (part.startsWith('**') && part.endsWith('**')) {
          const strong = document.createElement('strong');
          strong.textContent = part.slice(2, -2);
          p.appendChild(strong);
        } else {
          p.appendChild(document.createTextNode(part));
        }
      }
    }

    // Update version tag (R042 pure non-clickable text)
    const verEl = document.getElementById('version');
    if (verEl) {
      const rel = typeof window.RELEASE === 'string' ? window.RELEASE : 'v001';
      verEl.textContent = rel + ' · Beta by TaiOne';
    }

    // Update feedback link with current lang & version
    const fb = document.getElementById('feedbackLink');
    if (fb) {
      const rel = typeof window.RELEASE === 'string' ? window.RELEASE : 'v001';
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?app=daifugo&v=' + encodeURIComponent(rel) + '&lang=' + encodeURIComponent(chosen));
    }

    populateLevelSelect();
    populateLanguageSelect(code);
    const swatchKeys = { warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss', stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut' };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const label = tr(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (label) { btn.setAttribute('aria-label', label); btn.title = label; }
    });
    const shellGrp = document.getElementById('helpShellSwatches');
    if (shellGrp && tr('shellTheme')) shellGrp.setAttribute('aria-label', tr('shellTheme'));
    const customLabel = document.getElementById('helpShellColor')?.closest('.shell-swatch-custom');
    if (customLabel && tr('shellCustom')) customLabel.title = tr('shellCustom');
    const customInp = document.getElementById('helpShellColor');
    if (customInp && tr('shellCustom')) customInp.setAttribute('aria-label', tr('shellCustom'));
    const resizer = document.getElementById('paneResizer');
    if (resizer && tr('resizerLabel')) { resizer.setAttribute('aria-label', tr('resizerLabel')); resizer.title = tr('resizerLabel'); }
    applyShellTheme();
    renderAll();
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, ratio) {
    return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio, a[2] + (b[2] - a[2]) * ratio];
  }
  function relLum(rgb) {
    const f = c => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = app.prefs.shellTheme || 'warm';
    const customHex = parseHexColor(app.prefs.shellCustomColor) ? app.prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customWrap = document.getElementById('helpShellColor')?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', activeKey === 'custom');
    const customInp = document.getElementById('helpShellColor');
    if (customInp) customInp.value = customHex;
  }
  function maxSideW() {
    return Math.max(300, Math.min(640, Math.floor(window.innerWidth * 0.5)));
  }
  function applySideW() {
    const shell = document.querySelector('.app-shell');
    const resizer = document.getElementById('paneResizer');
    if (!shell) return;
    if (app.prefs.sideW == null) {
      shell.style.removeProperty('--side-w');
      if (resizer) { resizer.setAttribute('aria-valuenow', '336'); resizer.setAttribute('aria-valuemax', String(maxSideW())); }
      return;
    }
    const w = Math.max(300, Math.min(maxSideW(), Math.round(app.prefs.sideW)));
    shell.style.setProperty('--side-w', w + 'px');
    if (resizer) { resizer.setAttribute('aria-valuenow', String(w)); resizer.setAttribute('aria-valuemax', String(maxSideW())); }
  }
  function initPaneResizer() {
    const resizer = document.getElementById('paneResizer');
    if (!resizer) return;
    let dragging = false;
    resizer.addEventListener('pointerdown', e => {
      if (window.innerWidth < 960) return;
      dragging = true;
      resizer.classList.add('dragging');
      try { resizer.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      e.preventDefault();
    });
    resizer.addEventListener('pointermove', e => {
      if (!dragging) return;
      app.prefs.sideW = Math.max(300, Math.min(maxSideW(), Math.round(window.innerWidth - e.clientX - 12)));
      applySideW();
    });
    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      resizer.classList.remove('dragging');
      savePrefs();
    };
    resizer.addEventListener('pointerup', stopDrag);
    resizer.addEventListener('pointercancel', stopDrag);
    resizer.addEventListener('dblclick', () => { app.prefs.sideW = null; applySideW(); savePrefs(); });
    resizer.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const cur = app.prefs.sideW != null ? app.prefs.sideW : 336;
        app.prefs.sideW = Math.max(300, Math.min(maxSideW(), cur + (e.key === 'ArrowLeft' ? 16 : -16)));
        applySideW(); savePrefs(); e.preventDefault();
      } else if (e.key === 'Home') {
        app.prefs.sideW = null; applySideW(); savePrefs(); e.preventDefault();
      }
    });
    window.addEventListener('resize', applySideW);
    applySideW();
  }

  function populateLanguageSelect(activeValue) {
    const sel = document.getElementById('language');
    if (!sel) return;
    const saved = storeGet(STORAGE_KEYS.lang);
    const val = activeValue || saved || 'auto';
    if (sel.options.length === 0) {
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = 'Auto';
      sel.appendChild(autoOpt);
      for (const [k, name] of Object.entries(window.LANG_NAMES || {})) {
        const opt = document.createElement('option');
        opt.value = k;
        opt.textContent = name;
        sel.appendChild(opt);
      }
    }
    const autoOption = sel.options[0];
    if (autoOption) {
      const autoMap = { 'zh-TW': '自動偵測', 'zh-CN': '自动检测', ja: '自動', ko: '자동', ar: 'تلقائي' };
      autoOption.textContent = autoMap[app.lang] || 'Auto';
    }
    sel.value = val;
  }

  function populateLevelSelect() {
    const sel = document.getElementById('levelSelect');
    if (!sel) return;
    const names = tr('lvNames');
    const arr = Array.isArray(names) && names.length === 6 ? names : ['Lv.1', 'Lv.2', 'Lv.3', 'Lv.4', 'Lv.5', 'Lv.6'];
    sel.innerHTML = '';
    for (let i = 0; i < 6; i++) {
      const opt = document.createElement('option');
      opt.value = String(i + 1);
      opt.textContent = arr[i];
      sel.appendChild(opt);
    }
    sel.value = String(app.prefs.aiLevel);
  }

  function applyAppearance() {
    document.documentElement.dataset.felt = app.prefs.felt;
    const f1 = document.getElementById('feltSelect');
    const f2 = document.getElementById('helpFeltSelect');
    if (f1) f1.value = app.prefs.felt;
    if (f2) f2.value = app.prefs.felt;
    const c1 = document.getElementById('fourColorToggle');
    const c2 = document.getElementById('helpFourColor');
    if (c1) c1.checked = app.prefs.fourColor;
    if (c2) c2.checked = app.prefs.fourColor;
    const sp = document.getElementById('helpAiSpeedSelect');
    if (sp) sp.value = app.prefs.aiSpeed || 'normal';
    applyShellTheme();
    renderAll();
  }

  const AI_SPEED_MS = {
    slow:   { play: 1400, pass: 950 },
    normal: { play: 900,  pass: 650 },
    fast:   { play: 450,  pass: 320 }
  };
  function currentSpeedTiming() {
    return AI_SPEED_MS[app.prefs.aiSpeed] || AI_SPEED_MS.normal;
  }
  function setAiWaitingFlag(waiting) {
    const felt = document.querySelector('.table-felt');
    if (!felt) return;
    if (waiting) felt.dataset.aiWaiting = '1';
    else delete felt.dataset.aiWaiting;
  }
  function flushPendingPacing() {
    if (app.aiTimer && app.aiPendingRun) {
      const fn = app.aiPendingRun;
      clearAiTimer();
      fn();
      return true;
    }
    return false;
  }

  // Round Lifecycle
  function clearAiTimer() {
    if (app.aiTimer) {
      clearTimeout(app.aiTimer);
      app.aiTimer = null;
    }
    app.aiPendingRun = null;
    setAiWaitingFlag(false);
  }

  function pushSnapshot(st) {
    if (app.historyIdx < app.history.length - 1) {
      app.history = app.history.slice(0, app.historyIdx + 1);
    }
    app.history.push(Core.cloneState(st));
    app.historyIdx = app.history.length - 1;
  }

  function startNewRound(opts) {
    clearAiTimer();
    const o = opts || {};
    app.activePuzzleId = o.puzzleId || null;
    app.isReviewing = false;
    app.selectedCards.clear();
    app.hintedCards.clear();
    app.scoredRoundNumber = -1;
    app.lastRoundCryptoVerified = false;

    const prevRoundNum = (app.state && Number.isInteger(app.state.roundNumber)) ? app.state.roundNumber : 0;
    const prevEpoch = (app.state && Number.isInteger(app.state.controllerEpoch)) ? app.state.controllerEpoch : 0;
    const bucket = getScoreBucket();
    let st;
    if (o.puzzleId) {
      st = Core.createPuzzleState(o.puzzleId);
      app.prefs.rules = Core.normalizeRules(st.rules);
      app.seatConfigs = initSeatConfigs('solo', st.rules.playerCount);
      app.playMode = 'solo';
      app.activeViewerSeat = 0;
    } else if (o.restoredState) {
      st = Core.cloneState(o.restoredState);
      app.prefs.rules = Core.normalizeRules(st.rules);
    } else {
      const keepPrev = o.keepClasses && Array.isArray(app.prevClasses) && app.prevClasses.length === app.prefs.rules.playerCount;
      st = Core.createRound({
        rules: app.prefs.rules,
        scores: bucket.totals.slice(),
        prevClasses: keepPrev ? app.prevClasses : null,
        roundNumber: bucket.rounds + 1,
        hands: o.hands,
        cryptoProof: o.cryptoProof || null,
        cryptoVerified: Boolean(o.cryptoVerified),
        skipExchange: Boolean(o.skipExchange)
      });
    }

    app.state = st;
    if (app.playMode === 'p2p' && app.p2pIsHost && prevRoundNum >= st.roundNumber) {
      st.roundNumber = prevRoundNum + 1;
      st.controllerEpoch = prevEpoch + 1;
    }
    app.history = Array.isArray(o.states) && o.states.length ? o.states.map(Core.cloneState) : [Core.cloneState(st)];
    app.historyIdx = app.history.length - 1;

    updateViewerForTurn(false);
    renderAll();

    if (app.playMode === 'p2p' && app.p2pIsHost) {
      broadcastP2PState();
    }
    scheduleNextStep();
  }

  function startP2PRound() {
    if (!app.p2p || !app.p2pIsHost) return;
    const rules = Core.normalizeRules(app.prefs.rules);
    const n = rules.playerCount;
    const deckSize = 52 + rules.jokerCount;
    const pids = Array.from({ length: n }, (_, i) => 'S' + i);
    const handSize = Math.floor(deckSize / n);
    let dealtHands = Array.from({ length: n }, () => []);
    let proof = null;
    let verified = false;

    try {
      const session = MP.runFullProtocol(pids, { deckSize, handSize });
      const rawHands = session.dealHands();
      for (let s = 0; s < n; s++) dealtHands[s] = rawHands['S' + s].slice();
      let rem;
      let cursor = 0;
      const offset = app.prevClasses ? Math.max(0, app.prevClasses.indexOf(n - 1)) : 0;
      while ((rem = session.flipNextPublicCard()) !== null) {
        dealtHands[(offset + cursor) % n].push(rem.card);
        cursor++;
      }
      proof = session.buildProofBundle();
      verified = MP.verifyProofBundle(proof).ok;
    } catch {
      dealtHands = null;
    }

    // Write SRA proof metadata cleanly into the newly created round state
    startNewRound({
      hands: dealtHands || undefined,
      keepClasses: Boolean(app.prevClasses),
      cryptoProof: proof,
      cryptoVerified: verified
    });
    if (verified && app.state) {
      app.state.cryptoVerified = true;
      app.lastRoundCryptoVerified = true;
      broadcastP2PState();
      renderAll();
    }
  }

  function updateViewerForTurn(triggerCurtain) {
    if (!app.state) return;
    if (app.playMode === 'spectate') {
      app.activeViewerSeat = -1;
      app.curtainActive = false;
      return;
    }
    if (app.playMode === 'p2p') {
      app.activeViewerSeat = app.p2pLocalSeat;
      app.curtainActive = false;
      return;
    }
    if (app.playMode === 'solo' || !hasMultipleLocalHumans()) {
      app.activeViewerSeat = 0;
      app.curtainActive = false;
      return;
    }
    // Pass & Play: determine whose turn it is (play or exchange)
    let nextHuman = -1;
    if (app.state.phase === 'exchange' && app.state.pendingExchange) {
      for (const pair of app.state.pendingExchange.pairs) {
        if (!Array.isArray(app.state.pendingExchange.returns[pair.superior]) && isSeatHuman(pair.superior)) {
          nextHuman = pair.superior;
          break;
        }
      }
    } else if (app.state.phase === 'playing' && isSeatHuman(app.state.currentTurn)) {
      nextHuman = app.state.currentTurn;
    }

    if (nextHuman !== -1) {
      if (triggerCurtain && nextHuman !== app.activeViewerSeat) {
        app.curtainActive = true;
        app.curtainSeat = nextHuman;
      } else if (!app.curtainActive) {
        app.activeViewerSeat = nextHuman;
      }
    }
  }

  function getActiveExchangePairForSeat(seat) {
    const st = app.state;
    if (!st || st.phase !== 'exchange' || !st.pendingExchange) return null;
    const pair = st.pendingExchange.pairs.find(p => p.superior === seat);
    if (!pair) return null;
    if (Array.isArray(st.pendingExchange.returns[seat])) return null;
    return pair;
  }

  function handleRoundFinish() {
    const st = app.state;
    if (!st || st.phase !== 'finished') return;
    if (!app.activePuzzleId && app.playMode !== 'spectate') {
      const prevRoundNum = (app.state && Number.isInteger(app.state.roundNumber)) ? app.state.roundNumber : 0;
    const prevEpoch = (app.state && Number.isInteger(app.state.controllerEpoch)) ? app.state.controllerEpoch : 0;
    const bucket = getScoreBucket();
      bucket.totals = st.scores.slice();
      if (app.scoredRoundNumber !== st.roundNumber) {
        bucket.rounds += 1;
        app.scoredRoundNumber = st.roundNumber;
      }
      saveScoreBucket();
      app.prevClasses = st.classes.slice();
    }
    if (st.cryptoVerified) app.lastRoundCryptoVerified = true;
    app.curtainActive = false;
  }

  function commitNewState(nextState, eventHint) {
    app.state = nextState;
    app.selectedCards.clear();
    app.hintedCards.clear();
    pushSnapshot(nextState);

    if (eventHint) {
      const map = {
        revolution_on: 'evRevolutionOn',
        revolution_off: 'evRevolutionOff',
        eight_cut: 'evEightCut',
        spade3: 'evSpade3',
        shibari: 'evShibari',
        miyako_ochi: 'evMiyakoOchi',
        trick_clear: 'evTrickClear',
        exchange_done: 'evExchangeDone'
      };
      if (map[eventHint]) showToast(tr(map[eventHint]));
    }

    if (nextState.phase === 'finished') {
      handleRoundFinish();
    } else {
      updateViewerForTurn(hasMultipleLocalHumans());
    }
    renderAll();

    if (app.playMode === 'p2p' && app.p2pIsHost) {
      broadcastP2PState();
    }
    scheduleNextStep();
  }

  function scheduleNextStep() {
    clearAiTimer();
    const st = app.state;
    if (!st || st.phase === 'finished' || app.isReviewing || app.playMode === 'spectate') return;
    if (app.playMode === 'p2p' && !app.p2pIsHost) return;

    // Auto-complete AI exchange returns
    if (st.phase === 'exchange' && st.pendingExchange) {
      for (const pair of st.pendingExchange.pairs) {
        if (!Array.isArray(st.pendingExchange.returns[pair.superior]) && !isSeatHuman(pair.superior)) {
          const epoch = st.controllerEpoch || 0;
          const turnSeq = st.seq || 0;
          app.aiTimer = setTimeout(() => {
            if (!app.state || app.state.phase !== 'exchange') return;
            if ((app.state.controllerEpoch || 0) !== epoch || (app.state.seq || 0) !== turnSeq) return;
            const vis = Core.buildVisibleState(app.state, pair.superior);
            const ret = AI.chooseExchangeReturn(vis, pair.count, seatAiLevel(pair.superior));
            const res = Core.submitExchangeReturn(app.state, pair.superior, ret);
            if (res.ok) commitNewState(res.state, res.completed ? 'exchange_done' : null);
          }, 360);
          return;
        }
      }
      return;
    }

    if (st.phase === 'playing' && !isSeatHuman(st.currentTurn)) {
      const seat = st.currentTurn;
      const epoch = st.controllerEpoch || 0;
      const turnSeq = st.seq || 0;
      const timing = currentSpeedTiming();
      const lastEntry = st.moveLog && st.moveLog.length ? st.moveLog[st.moveLog.length - 1] : null;
      const delay = (lastEntry && lastEntry.type === 'pass') ? timing.pass : timing.play;
      const runMove = () => {
        app.aiTimer = null;
        app.aiPendingRun = null;
        setAiWaitingFlag(false);
        if (!app.state || app.state.phase !== 'playing' || app.state.currentTurn !== seat) return;
        if ((app.state.controllerEpoch || 0) !== epoch || (app.state.seq || 0) !== turnSeq) return;
        const vis = Core.buildVisibleState(app.state, seat);
        const move = AI.chooseMove(vis, seatAiLevel(seat));
        const res = move ? Core.applyPlay(app.state, seat, move.cards) : Core.applyPass(app.state, seat);
        if (res.ok) {
          const ev = res.events && res.events.length ? res.events[res.events.length - 1].type : (res.state.lastEvent ? res.state.lastEvent.type : null);
          commitNewState(res.state, ev);
        }
      };
      app.aiPendingRun = runMove;
      setAiWaitingFlag(true);
      app.aiTimer = setTimeout(runMove, delay);
    }
  }

  // Player Actions
  function attemptPlay() {
    const st = app.state;
    if (!st || st.phase !== 'playing' || app.isReviewing || app.playMode === 'spectate') return;
    const seat = st.currentTurn;
    if (!isSeatHuman(seat)) return;
    const cards = Array.from(app.selectedCards);
    if (cards.length === 0) {
      showToast(tr('needSelectToast'));
      return;
    }

    if (app.playMode === 'p2p' && !app.p2pIsHost) {
      const reqId = 'c_' + app.p2pLocalSeat + '_' + (++app.p2pReqCounter) + '_' + Date.now().toString(36);
      app.p2p.sendTo(app.p2p.hostPeerId, {
        type: 'action_play',
        seat,
        cards,
        reqId,
        seq: st.seq || 0,
        controllerEpoch: st.controllerEpoch || 0
      });
      app.selectedCards.clear();
      renderAll();
      return;
    }

    const res = Core.applyPlay(st, seat, cards);
    if (!res.ok) {
      showToast(tr('invalidPlayToast'));
      return;
    }
    const ev = res.events && res.events.length ? res.events[res.events.length - 1].type : (res.state.lastEvent ? res.state.lastEvent.type : null);
    commitNewState(res.state, ev);
  }

  function attemptPass() {
    const st = app.state;
    if (!st || st.phase !== 'playing' || app.isReviewing || app.playMode === 'spectate') return;
    const seat = st.currentTurn;
    if (!isSeatHuman(seat) || !st.tablePlay) return;

    if (app.playMode === 'p2p' && !app.p2pIsHost) {
      const reqId = 'c_' + app.p2pLocalSeat + '_' + (++app.p2pReqCounter) + '_' + Date.now().toString(36);
      app.p2p.sendTo(app.p2p.hostPeerId, {
        type: 'action_pass',
        seat,
        reqId,
        seq: st.seq || 0,
        controllerEpoch: st.controllerEpoch || 0
      });
      app.selectedCards.clear();
      renderAll();
      return;
    }

    const res = Core.applyPass(st, seat);
    if (res.ok) {
      commitNewState(res.state, res.state.lastEvent ? res.state.lastEvent.type : null);
    }
  }

  function attemptExchangeConfirm() {
    const st = app.state;
    if (!st || st.phase !== 'exchange' || app.playMode === 'spectate') return;
    const seat = app.activeViewerSeat;
    const pair = getActiveExchangePairForSeat(seat);
    if (!pair) return;
    const cards = Array.from(app.selectedCards);
    if (cards.length !== pair.count) {
      showToast(tr('needReturnToast'));
      return;
    }
    if (app.playMode === 'p2p' && !app.p2pIsHost) {
      const reqId = 'c_' + app.p2pLocalSeat + '_' + (++app.p2pReqCounter) + '_' + Date.now().toString(36);
      app.p2p.sendTo(app.p2p.hostPeerId, {
        type: 'exchange_private',
        seat,
        cards,
        reqId,
        seq: st.seq || 0,
        controllerEpoch: st.controllerEpoch || 0
      });
      app.selectedCards.clear();
      renderAll();
      return;
    }
    const res = Core.submitExchangeReturn(st, seat, cards);
    if (res.ok) {
      commitNewState(res.state, res.completed ? 'exchange_done' : null);
    } else {
      showToast(tr('invalidPlayToast'));
    }
  }

  function attemptExchangeAuto() {
    const st = app.state;
    if (!st || st.phase !== 'exchange') return;
    const pair = getActiveExchangePairForSeat(app.activeViewerSeat);
    if (!pair) return;
    const vis = Core.buildVisibleState(st, app.activeViewerSeat);
    const pick = AI.chooseExchangeReturn(vis, pair.count, 6);
    app.selectedCards = new Set(pick);
    renderHand();
    renderActionButtons();
  }

  function attemptHint() {
    const st = app.state;
    if (!st || app.playMode === 'spectate') return;
    if (!isEvalAllowedForSeat(app.activeViewerSeat)) {
      showToast(tr('evalBlocked'));
      return;
    }
    if (st.phase === 'exchange') {
      attemptExchangeAuto();
      return;
    }
    if (st.phase !== 'playing' || !isSeatHuman(st.currentTurn)) return;
    const vis = Core.buildVisibleState(st, st.currentTurn);
    const evalRes = AI.evaluateMoves(vis, { evalLevel: 6, opponentLevel: app.prefs.aiLevel });
    const top = evalRes.items[0];
    app.hintedCards.clear();
    if (top && Array.isArray(top.cards) && top.cards.length) {
      app.selectedCards = new Set(top.cards);
      app.hintedCards = new Set(top.cards);
      showToast(tr(top.reasonKey));
    } else {
      showToast(tr('reasonPassSave'));
    }
    renderHand();
    renderComboPreview();
    renderActionButtons();
  }

  function isEvalAllowedForSeat(seat) {
    if (app.playMode === 'solo' || app.activePuzzleId) return true;
    if (app.playMode === 'spectate') return true;
    if (app.prefs.assistPolicy === 'off') return false;
    if (app.prefs.assistPolicy === 'seat0') return seat === 0;
    return true;
  }

  // Undo / Forward (Strict constitution: AI agrees unconditionally; Human asks consent!)
  function restoreSnapshotWithMonotonicMeta(snapshot) {
    const restored = Core.cloneState(snapshot);
    const curSeq = (app.state && Number.isInteger(app.state.seq)) ? app.state.seq : 0;
    const curEpoch = (app.state && Number.isInteger(app.state.controllerEpoch)) ? app.state.controllerEpoch : 0;
    restored.seq = Math.max(curSeq, restored.seq || 0) + 1;
    restored.controllerEpoch = Math.max(curEpoch, restored.controllerEpoch || 0) + 1;
    restored.seenReqIds = [];
    return restored;
  }

  function stepHistory(delta) {
    const nextIdx = app.historyIdx + delta;
    if (nextIdx < 0 || nextIdx >= app.history.length) {
      showToast(delta < 0 ? tr('noUndoToast') : tr('noForwardToast'));
      return;
    }
    clearAiTimer();
    app.historyIdx = nextIdx;
    app.state = restoreSnapshotWithMonotonicMeta(app.history[nextIdx]);
    app.selectedCards.clear();
    app.hintedCards.clear();
    app.curtainActive = false;
    renderAll();
    if (app.playMode === 'p2p' && app.p2pIsHost) broadcastP2PState();
  }

  function requestUndo() {
    if (app.historyIdx <= 0) {
      showToast(tr('noUndoToast'));
      return;
    }
    if (app.isReviewing || app.playMode === 'solo' || app.activePuzzleId) {
      // Unconditional undo vs AI (step back to last human decision if possible)
      let target = app.historyIdx - 1;
      if (!app.isReviewing && app.playMode === 'solo') {
        while (target > 0 && app.history[target].phase === 'playing' && !isSeatHuman(app.history[target].currentTurn)) {
          target--;
        }
      }
      clearAiTimer();
      app.historyIdx = Math.max(0, target);
      app.state = restoreSnapshotWithMonotonicMeta(app.history[app.historyIdx]);
      app.selectedCards.clear();
      app.hintedCards.clear();
      renderAll();
      showToast(tr('undoAcceptedToast'));
      return;
    }
    if (app.playMode === 'local') {
      // Ask consent dialog between humans
      const dlg = document.getElementById('undoReqDialog');
      const desc = document.getElementById('undoReqDesc');
      if (desc) desc.textContent = tr('undoRequestDesc');
      app.pendingUndoResolve = accepted => {
        if (accepted) {
          stepHistory(-1);
          showToast(tr('undoAcceptedToast'));
        } else {
          showToast(tr('undoDeclinedToast'));
        }
      };
      if (dlg && typeof dlg.showModal === 'function') dlg.showModal();
      return;
    }
    if (app.playMode === 'p2p' && app.p2p) {
      if (app.p2pIsHost) {
        stepHistory(-1);
        showToast(tr('undoAcceptedToast'));
      } else {
        app.p2p.sendTo(app.p2p.hostPeerId, { type: 'undo_request', fromSeat: app.p2pLocalSeat });
        showToast(tr('undoRequestTitle') + '…');
      }
    }
  }

  function requestForward() {
    if (app.historyIdx >= app.history.length - 1) {
      showToast(tr('noForwardToast'));
      return;
    }
    stepHistory(1);
  }

  // Tab switching (auto-switch when clicking Eval button on mobile/desktop!)
  function setMobileTab(tab) {
    app.currentMobileTab = tab;
    const ws = document.querySelector('.workspace');
    if (ws) ws.dataset.tab = tab;
    for (const btn of document.querySelectorAll('.mobile-tabs .tab-btn')) {
      btn.classList.toggle('active', btn.dataset.tabTarget === tab);
    }
  }
  function setSideTab(tab) {
    app.currentSideTab = tab;
    const pane = document.getElementById('paneSide');
    if (pane) pane.dataset.sideTab = tab;
    for (const btn of document.querySelectorAll('.side-tabs .side-tab-btn')) {
      const active = btn.dataset.sideTarget === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }
  }

  function toggleEval() {
    app.evalEnabled = !app.evalEnabled;
    const b1 = document.getElementById('evalToggleBtn');
    if (b1) b1.setAttribute('aria-pressed', String(app.evalEnabled));
    if (app.evalEnabled) {
      setSideTab('eval');
      if (window.matchMedia('(max-width: 959px)').matches) {
        setMobileTab('eval');
      }
    }
    renderEvaluation();
    renderActionButtons();
  }

  // Rendering Pipeline
  function renderAll() {
    if (!app.state) return;
    renderHeaderAndMeta();
    renderOpponents();
    renderCenter();
    renderSelfSeat();
    renderHand();
    renderComboPreview();
    renderActionButtons();
    renderScoreboard();
    renderTracker();
    renderMoveLog();
    renderEvaluation();
    renderResultOverlay();
  }

  function renderHeaderAndMeta() {
    const st = app.state;
    const mb = document.getElementById('modeBadge');
    if (mb) {
      const key = app.activePuzzleId ? 'modePuzzle'
        : app.playMode === 'local' ? 'modeLocal'
        : app.playMode === 'p2p' ? 'modeP2P'
        : app.playMode === 'spectate' ? 'modeSpectate'
        : 'modeSolo';
      mb.textContent = tr(key);
    }

    const felt = document.getElementById('tableFelt');
    if (felt) felt.classList.toggle('is-revolution', Boolean(st.revolution));

    const revBadge = document.getElementById('revBadge');
    if (revBadge) revBadge.hidden = !st.revolution;

    const shibariBadge = document.getElementById('shibariBadge');
    if (shibariBadge) {
      if (st.lockedSuits && st.lockedSuits.length) {
        shibariBadge.hidden = false;
        shibariBadge.textContent = tr('shibariLocked') + ': ' + st.lockedSuits.map(s => Core.SUIT_SYMBOLS[s]).join('');
      } else {
        shibariBadge.hidden = true;
      }
    }

    const ruleTag = document.getElementById('ruleTag');
    if (ruleTag) {
      const pKey = st.rules.preset === 'japan' ? 'presetJapan'
        : st.rules.preset === 'president' ? 'presetPresident' : 'presetCustom';
      ruleTag.textContent = tr(pKey);
    }

    const jokerTag = document.getElementById('jokerTag');
    if (jokerTag) {
      const jc = st.rules.jokerCount;
      jokerTag.textContent = tr(jc === 0 ? 'jokerBadge0' : jc === 2 ? 'jokerBadge2' : 'jokerBadge1');
    }

    const cryptoBadge = document.getElementById('cryptoBadge');
    if (cryptoBadge) {
      cryptoBadge.hidden = !(st.cryptoVerified || app.lastRoundCryptoVerified);
      cryptoBadge.textContent = tr('cryptoVerified');
    }

    const hostAiBadge = document.getElementById('hostAiBadge');
    if (hostAiBadge) {
      const hasAiInP2P = app.playMode === 'p2p' && app.seatConfigs.some((c, i) => i > 0 && !isSeatHuman(i));
      hostAiBadge.hidden = !hasAiInP2P;
      hostAiBadge.textContent = tr('hostAiNotice');
    }

    const roomPill = document.getElementById('p2pRoomPill');
    if (roomPill) {
      const showRoom = (app.playMode === 'p2p' || app.playMode === 'spectate') && Boolean(app.p2pRoomCode);
      roomPill.hidden = !showRoom;
      if (showRoom) {
        roomPill.textContent = tr('roomLabel') + ' ' + app.p2pRoomCode + ' · ' + tr('copyInvite');
      }
    }

    const pzBanner = document.getElementById('puzzleBanner');
    const pzTitle = document.getElementById('puzzleTitle');
    if (pzBanner && pzTitle) {
      if (app.activePuzzleId) {
        const pz = Core.PUZZLES.find(p => p.id === app.activePuzzleId);
        pzBanner.hidden = false;
        pzTitle.textContent = pz ? (tr(pz.titleKey) + ' — ' + tr(pz.goalKey)) : '';
      } else {
        pzBanner.hidden = true;
      }
    }
  }

  function mapOpponentSlots() {
    const n = app.state.rules.playerCount;
    const base = app.activeViewerSeat >= 0 ? app.activeViewerSeat : 0;
    if (n === 3) {
      return [
        { pos: 'oppLeft', seat: (base + 2) % 3 },
        { pos: 'oppRight', seat: (base + 1) % 3 }
      ];
    }
    return [
      { pos: 'oppLeft', seat: (base + 3) % 4 },
      { pos: 'oppTop', seat: (base + 2) % 4 },
      { pos: 'oppRight', seat: (base + 1) % 4 }
    ];
  }

  function getSeatHandCount(st, seat) {
    if (st && Array.isArray(st.handCounts) && Number.isInteger(st.handCounts[seat])) {
      return st.handCounts[seat];
    }
    return st && Array.isArray(st.hands[seat]) ? st.hands[seat].length : 0;
  }

  function renderOpponents() {
    const st = app.state;
    const grid = document.getElementById('oppGrid');
    if (grid) grid.classList.toggle('three-player', st.rules.playerCount === 3);

    const mapping = mapOpponentSlots();
    for (const { pos, seat } of mapping) {
      const root = document.getElementById(pos);
      if (!root) continue;
      const handCount = getSeatHandCount(st, seat);
      const isActive = st.phase === 'playing' && st.currentTurn === seat;
      const isPassed = st.passedSeats.includes(seat);
      const isFallen = Boolean(st.fallen[seat]);
      const isDone = handCount === 0 && !isFallen;

      root.classList.toggle('active-turn', isActive);
      root.classList.toggle('is-passed', isPassed);
      root.classList.toggle('is-fallen', isFallen);
      root.classList.toggle('is-done', isDone);

      const clsIdx = st.classes ? st.classes[seat] : (st.prevClasses ? st.prevClasses[seat] : -1);
      const cInfo = classBadgeInfo(clsIdx, st.rules.playerCount);
      const cEl = document.getElementById(pos + 'Class');
      if (cEl) {
        if (cInfo) {
          cEl.hidden = false;
          cEl.textContent = cInfo.label;
          cEl.className = 'class-badge ' + cInfo.css;
        } else {
          cEl.hidden = true;
        }
      }

      document.getElementById(pos + 'Name').textContent = seatDisplayName(seat);
      document.getElementById(pos + 'Role').textContent = isSeatHuman(seat) ? tr('human') : (tr('ai') + ' L' + seatAiLevel(seat));
      document.getElementById(pos + 'Count').textContent = String(handCount);
      document.getElementById(pos + 'Score').textContent = (st.scores[seat] > 0 ? '+' : '') + st.scores[seat];

      const badges = document.getElementById(pos + 'Badges');
      badges.innerHTML = '';
      if (isFallen) {
        const b = document.createElement('span');
        b.className = 'tiny-pill warn';
        b.textContent = tr('fallen');
        badges.appendChild(b);
      } else if (isDone) {
        const b = document.createElement('span');
        b.className = 'tiny-pill ok';
        b.textContent = '#' + (st.finishOrder.indexOf(seat) + 1) + ' ' + tr('done');
        badges.appendChild(b);
      } else if (handCount === 1) {
        const b = document.createElement('span');
        b.className = 'tiny-pill warn';
        b.textContent = '1!';
        badges.appendChild(b);
      } else if (isPassed) {
        const b = document.createElement('span');
        b.className = 'tiny-pill';
        b.textContent = tr('passed');
        badges.appendChild(b);
      }

      const backs = document.getElementById(pos + 'Backs');
      const showN = Math.min(8, handCount);
      backs.innerHTML = Cards.renderMiniBack().repeat(showN);

      const lastEl = document.getElementById(pos + 'Last');
      let lastText = '';
      for (let i = st.moveLog.length - 1; i >= 0; i--) {
        if (st.moveLog[i].seat === seat) {
          lastText = st.moveLog[i].type === 'pass' ? tr('passed') : formatCardsText(st.moveLog[i].cards);
          break;
        }
      }
      lastEl.textContent = lastText;
    }
  }

  function getCurrentTrickSeatPlays(st) {
    const plays = {};
    let latestSeat = -1;
    if (!st || !st.tablePlay || !Array.isArray(st.moveLog)) return { plays, latestSeat };
    for (let i = st.moveLog.length - 1; i >= 0; i--) {
      const ev = st.moveLog[i];
      if (!ev) continue;
      if (ev.type === 'clear' || ev.type === 'cut8' || ev.type === 'spade3_clear') break;
      if (ev.type === 'play' && Array.isArray(ev.cards) && ev.cards.length) {
        if (!plays[ev.seat]) plays[ev.seat] = { pass: false, cards: ev.cards };
        if (latestSeat === -1) latestSeat = ev.seat;
      } else if (ev.type === 'pass') {
        if (!plays[ev.seat]) plays[ev.seat] = { pass: true, cards: [] };
      }
    }
    if (st.tableOwner >= 0) latestSeat = st.tableOwner;
    if (st.tablePlay.cards.length && !plays[st.tableOwner]) {
      plays[st.tableOwner] = { pass: false, cards: st.tablePlay.cards };
    }
    return { plays, latestSeat };
  }

  function renderCenter() {
    const st = app.state;
    const tb = document.getElementById('turnBanner');
    const area = document.getElementById('tablePlayArea');
    const meta = document.getElementById('centerMeta');
    const reviewBanner = document.getElementById('reviewBanner');
    const exBanner = document.getElementById('exchangeBanner');
    if (reviewBanner) reviewBanner.hidden = !app.isReviewing;

    // Desktop per-seat physical play zones
    const trick = getCurrentTrickSeatPlays(st);
    const opps = mapOpponentSlots();
    const posToId = { oppLeft: 'seatPlayLeft', oppTop: 'seatPlayTop', oppRight: 'seatPlayRight' };
    const slotMap = [{ id: 'seatPlayBottom', seat: app.activeViewerSeat }];
    for (const o of opps) {
      if (posToId[o.pos]) slotMap.push({ id: posToId[o.pos], seat: o.seat });
    }
    ['seatPlayTop', 'seatPlayLeft', 'seatPlayRight', 'seatPlayBottom'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.replaceChildren(); el.classList.remove('is-latest', 'is-older'); }
    });
    for (const sm of slotMap) {
      const slot = document.getElementById(sm.id);
      if (!slot) continue;
      const entry = trick.plays[sm.seat];
      if (!entry) continue;
      if (entry.pass) {
        const chip = document.createElement('span');
        chip.className = 'play-pass-chip';
        chip.textContent = tr('pass');
        slot.append(chip);
      } else if (entry.cards.length) {
        slot.classList.add(trick.latestSeat === sm.seat ? 'is-latest' : 'is-older');
        const box = document.createElement('div');
        box.className = 'seat-play-cards';
        for (const cid of entry.cards) {
          const w = document.createElement('span');
          w.className = 'pcard-wrap';
          w.innerHTML = Cards.renderCardSVG(cid, { fourColor: app.prefs.fourColor });
          box.append(w);
        }
        slot.append(box);
      }
    }

    if (st.phase === 'exchange' && st.pendingExchange) {
      const pair = getActiveExchangePairForSeat(app.activeViewerSeat);
      if (pair) {
        tb.textContent = tr('exchangeTurn') + ' ' + pair.count;
        exBanner.hidden = false;
        const trib = st.pendingExchange.tributes[pair.inferior] || [];
        exBanner.textContent = (pair.label === 'top' ? tr('exchangeHintTop') : tr('exchangeHintMid')) +
          ' · ' + tr('exchangeTributeInfo') + ': ' + formatCardsText(trib);
      } else {
        tb.textContent = tr('exchangeWaiting');
        exBanner.hidden = true;
      }
    } else {
      exBanner.hidden = true;
      if (st.phase === 'finished') {
        tb.textContent = tr('roundComplete');
      } else if (isSeatHuman(st.currentTurn) && st.currentTurn === app.activeViewerSeat) {
        tb.textContent = tr('yourTurn');
      } else {
        tb.textContent = tr('waitingTurn') + ' ' + seatDisplayName(st.currentTurn);
      }
    }

    if (st.tablePlay && st.tablePlay.cards.length) {
      area.innerHTML = st.tablePlay.cards.map(id =>
        '<div class="table-card-wrap">' + Cards.renderCardSVG(id, { fourColor: app.prefs.fourColor }) + '</div>'
      ).join('');
      meta.textContent = seatDisplayName(st.tableOwner) + ' · ' + formatCardsText(st.tablePlay.cards);
    } else {
      area.innerHTML = '<div class="table-empty-hint">' + tr('emptyTable') + '</div>';
      meta.textContent = st.revolution ? tr('evRevolutionOn') : tr('leadPlayPrompt');
    }

    // Mobile single-line eval bar
    const mBar = document.getElementById('mobileEvalBar');
    if (mBar) {
      const targetHand = st.hands[st.currentTurn];
      const maskedTurn = !Array.isArray(targetHand) || targetHand.some(c => c < 0);
      if (app.evalEnabled && !app.curtainActive && app.playMode !== 'spectate' && st.phase === 'playing' && !maskedTurn && isSeatHuman(st.currentTurn) && isEvalAllowedForSeat(app.activeViewerSeat)) {
        const vis = Core.buildVisibleState(st, st.currentTurn);
        const ev = AI.evaluateMoves(vis, { evalLevel: 5, opponentLevel: app.prefs.aiLevel });
        const top = ev.items[0];
        mBar.hidden = false;
        mBar.textContent = top
          ? ('◎ ' + (top.cards ? formatCardsText(top.cards) : tr('pass')) + ' · ' + top.winRate + '%')
          : '';
      } else {
        mBar.hidden = true;
      }
    }
  }

  function renderSelfSeat() {
    const st = app.state;
    const seat = app.activeViewerSeat >= 0 ? app.activeViewerSeat : 0;
    const clsIdx = st.classes ? st.classes[seat] : (st.prevClasses ? st.prevClasses[seat] : -1);
    const cInfo = classBadgeInfo(clsIdx, st.rules.playerCount);
    const cEl = document.getElementById('selfClass');
    if (cEl) {
      if (cInfo) {
        cEl.hidden = false;
        cEl.textContent = cInfo.label;
        cEl.className = 'class-badge ' + cInfo.css;
      } else {
        cEl.hidden = true;
      }
    }
    document.getElementById('selfName').textContent = app.playMode === 'spectate' ? tr('modeSpectate') : seatDisplayName(seat);
    document.getElementById('selfRole').textContent = app.playMode === 'spectate' ? '—' : tr('human');
    document.getElementById('selfCount').textContent = String(getSeatHandCount(st, seat));
    document.getElementById('selfScore').textContent = (st.scores[seat] > 0 ? '+' : '') + (st.scores[seat] || 0);
  }

  function renderHand() {
    const st = app.state;
    const box = document.getElementById('playerHand');
    if (!box) return;
    // Always sync Pass & Play Anti-Peek Curtain BEFORE early return!
    const curtain = document.getElementById('passCurtain');
    if (curtain) {
      curtain.hidden = !app.curtainActive;
      if (app.curtainActive && app.curtainSeat >= 0) {
        document.getElementById('curtainTitle').textContent = tr('passCurtainTitle') + ' — ' + seatDisplayName(app.curtainSeat);
        document.getElementById('curtainDesc').textContent = tr('passCurtainDesc');
      }
    }
    if (app.curtainActive || app.playMode === 'spectate') {
      box.innerHTML = '';
      return;
    }
    const seat = app.activeViewerSeat >= 0 ? app.activeViewerSeat : 0;
    const rawHand = Array.isArray(st.hands[seat]) ? st.hands[seat] : [];
    const sorted = Core.sortHand(rawHand, app.prefs.sortMode, st.revolution);
    const canInteract = !app.isReviewing && (
      (st.phase === 'playing' && st.currentTurn === seat && isSeatHuman(seat)) ||
      (st.phase === 'exchange' && Boolean(getActiveExchangePairForSeat(seat)))
    );

    box.innerHTML = '';
    for (const id of sorted) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hand-card-btn' +
        (app.selectedCards.has(id) ? ' selected' : '') +
        (app.hintedCards.has(id) ? ' hinted' : '');
      btn.setAttribute('aria-label', cardShortLabel(id));
      btn.setAttribute('aria-pressed', String(app.selectedCards.has(id)));
      btn.disabled = !canInteract;
      btn.innerHTML = Cards.renderCardSVG(id, {
        fourColor: app.prefs.fourColor,
        selected: app.selectedCards.has(id),
        hinted: app.hintedCards.has(id)
      });
      btn.onclick = () => {
        if (app.selectedCards.has(id)) app.selectedCards.delete(id);
        else app.selectedCards.add(id);
        renderHand();
        renderComboPreview();
        renderActionButtons();
      };
      box.appendChild(btn);
    }
  }

  function renderComboPreview() {
    const el = document.getElementById('comboPreview');
    if (!el) return;
    const st = app.state;
    const picked = Array.from(app.selectedCards);
    if (!picked.length) { el.textContent = ''; return; }
    if (st.phase === 'exchange') {
      const pair = getActiveExchangePairForSeat(app.activeViewerSeat);
      el.textContent = pair ? (picked.length + ' / ' + pair.count) : '';
      return;
    }
    const play = Core.classifyPlay(picked);
    if (!play) { el.textContent = '× ' + tr('invalidPlayToast'); return; }
    if (!Core.canBeat(play, st.tablePlay, st.rules, st.revolution, st.lockedSuits)) {
      el.textContent = '× ' + formatCardsText(play.cards);
      return;
    }
    const tags = [];
    if (st.rules.revolution && play.count >= 4) tags.push(st.revolution ? tr('tagRevOff') : tr('tagRevOn'));
    if (Core.isSpade3Counter(play, st.tablePlay, st.rules)) tags.push(tr('tagSpade3'));
    if (st.rules.eightCut && play.hasEight) tags.push(tr('tagEightCut'));
    if (st.rules.shibari && !st.lockedSuits && Core.shouldLockSuits(st.tablePlay, play, st.rules)) tags.push(tr('tagShibari'));
    el.textContent = formatCardsText(play.cards) + (tags.length ? (' · ' + tags.join(' / ')) : '');
  }

  // Always update shared toolbar buttons BEFORE any early return!
  function renderActionButtons() {
    const st = app.state;
    const canUndo = app.historyIdx > 0;
    const canRedo = app.historyIdx < app.history.length - 1;

    const uBtn = document.getElementById('undoBtn');
    const rBtn = document.getElementById('redoBtn');
    const muBtn = document.getElementById('mUndoBtn');
    const eBtn = document.getElementById('evalToggleBtn');
    const nBtn = document.getElementById('newRoundBtn');
    const mnBtn = document.getElementById('mNewBtn');
    const mBtn = document.getElementById('modeBtn');
    const mmBtn = document.getElementById('mModeBtn');
    if (uBtn) uBtn.disabled = !canUndo;
    if (rBtn) rBtn.disabled = !canRedo;
    if (muBtn) muBtn.disabled = !canUndo;
    if (eBtn) eBtn.setAttribute('aria-pressed', String(app.evalEnabled));
    if (nBtn) nBtn.disabled = false;
    if (mnBtn) mnBtn.disabled = false;
    if (mBtn) mBtn.disabled = false;
    if (mmBtn) mmBtn.disabled = false;

    const exRow = document.getElementById('exchangeActions');
    const plRow = document.getElementById('playActions');
    if (!st || app.playMode === 'spectate') {
      if (exRow) exRow.hidden = true;
      if (plRow) plRow.hidden = false;
      for (const id of ['playBtn', 'passBtn', 'hintBtn', 'clearSelBtn']) {
        const b = document.getElementById(id);
        if (b) b.disabled = true;
      }
      return;
    }

    if (st.phase === 'exchange') {
      if (exRow) exRow.hidden = false;
      if (plRow) plRow.hidden = true;
      const pair = getActiveExchangePairForSeat(app.activeViewerSeat);
      const okCount = Boolean(pair && app.selectedCards.size === pair.count);
      document.getElementById('exchangeConfirmBtn').disabled = !okCount;
      document.getElementById('exchangeAutoBtn').disabled = !pair;
      document.getElementById('exchangeClearBtn').disabled = app.selectedCards.size === 0;
      return;
    }

    if (exRow) exRow.hidden = true;
    if (plRow) plRow.hidden = false;

    const isMyTurn = st.phase === 'playing' && !app.isReviewing && st.currentTurn === app.activeViewerSeat && isSeatHuman(st.currentTurn);
    const play = app.selectedCards.size ? Core.classifyPlay(Array.from(app.selectedCards)) : null;
    const canPlaySel = Boolean(isMyTurn && play && Core.canBeat(play, st.tablePlay, st.rules, st.revolution, st.lockedSuits));

    document.getElementById('playBtn').disabled = !canPlaySel;
    document.getElementById('passBtn').disabled = !(isMyTurn && st.tablePlay);
    document.getElementById('hintBtn').disabled = !(isMyTurn && isEvalAllowedForSeat(app.activeViewerSeat));
    document.getElementById('clearSelBtn').disabled = app.selectedCards.size === 0;
    const sortBtn = document.getElementById('sortBtn');
    if (sortBtn) sortBtn.textContent = app.prefs.sortMode === 'rank' ? tr('sortSuit') : tr('sortRank');
  }

  function renderScoreboard() {
    const st = app.state;
    const prevRoundNum = (app.state && Number.isInteger(app.state.roundNumber)) ? app.state.roundNumber : 0;
    const prevEpoch = (app.state && Number.isInteger(app.state.controllerEpoch)) ? app.state.controllerEpoch : 0;
    const bucket = getScoreBucket();
    const rt = document.getElementById('roundsTag');
    if (rt) rt.textContent = tr('roundsLabel') + ' ' + bucket.rounds;
    const note = document.getElementById('scoreScopeNote');
    if (note) note.textContent = (app.playMode === 'local' || app.playMode === 'p2p') ? tr('scopeMulti') : tr('scopeSolo');

    const grid = document.getElementById('scoreboardGrid');
    if (!grid) return;
    grid.innerHTML = '';
    for (let s = 0; s < st.rules.playerCount; s++) {
      const cell = document.createElement('div');
      cell.className = 'sb-cell';
      const nm = document.createElement('span');
      nm.className = 'sb-name';
      nm.textContent = seatDisplayName(s);
      const val = document.createElement('span');
      val.className = 'sb-val';
      const sc = app.activePuzzleId ? st.scores[s] : (bucket.totals[s] || 0);
      val.textContent = (sc > 0 ? '+' : '') + sc;
      cell.append(nm, val);
      grid.appendChild(cell);
    }
  }

  function renderTracker() {
    const st = app.state;
    const notice = document.getElementById('trackerCurtainNotice');
    const wrap = document.getElementById('trackerBodyWrap');
    if (notice && wrap) {
      notice.hidden = !app.curtainActive;
      wrap.hidden = app.curtainActive;
    }
    if (app.curtainActive) return;

    const viewer = app.activeViewerSeat >= 0 ? app.activeViewerSeat : 0;
    const mySet = new Set(Array.isArray(st.hands[viewer]) ? st.hands[viewer] : []);
    const playedSet = new Set(st.playedCards);
    const fullDeck = Core.buildDeck(st.rules);
    const inDeckSet = new Set(fullDeck);

    // Order flips dynamically with Revolution!
    const facesOrdered = st.revolution ? Core.RANK_FACES_NORMAL.slice().reverse() : Core.RANK_FACES_NORMAL.slice();
    const orderTag = document.getElementById('trackerOrderTag');
    if (orderTag) {
      orderTag.textContent = st.revolution ? tr('orderRev') : tr('orderNormal');
      orderTag.classList.toggle('is-rev', Boolean(st.revolution));
    }

    // Out count helper
    let outTotal = 0;
    const remByFace = new Array(13).fill(0);
    let remJokers = 0;
    for (const id of fullDeck) {
      if (!mySet.has(id) && !playedSet.has(id)) {
        outTotal++;
        if (Core.isJoker(id)) remJokers++;
        else remByFace[id % 13]++;
      }
    }
    const summary = document.getElementById('trackerSummary');
    if (summary) summary.textContent = outTotal + ' ' + tr('trackerLegendUnseen');

    // Key control cards bar
    const topFace = st.revolution ? 2 : 1; // 3 in revolution, 2 in normal
    const s3Out = inDeckSet.has(Core.SPADE_3) && !mySet.has(Core.SPADE_3) && !playedSet.has(Core.SPADE_3) ? 1 : 0;
    const keyBar = document.getElementById('keyCardsBar');
    if (keyBar) {
      const items = [
        { lbl: tr('keyJoker'), cnt: remJokers, hot: remJokers > 0 },
        { lbl: tr('keyTop') + ' (' + Core.FACE_LABELS[topFace] + ')', cnt: remByFace[topFace], hot: remByFace[topFace] > 0 },
        { lbl: tr('keyEight'), cnt: remByFace[Core.FACE_EIGHT], hot: remByFace[Core.FACE_EIGHT] > 0 },
        { lbl: tr('keySpade3'), cnt: s3Out, hot: s3Out > 0 && remJokers > 0 }
      ];
      keyBar.innerHTML = items.map(it =>
        '<div class="key-pill' + (it.hot ? ' hot' : '') + '"><span>' + it.lbl + '</span><strong>' + it.cnt + '</strong></div>'
      ).join('');
    }

    // Remaining by rank (ordered dynamically!)
    const rcGrid = document.getElementById('rankCounterGrid');
    if (rcGrid) {
      rcGrid.innerHTML = facesOrdered.map(f => {
        const cnt = remByFace[f];
        const isPower = f === topFace || (st.rules.eightCut && f === Core.FACE_EIGHT);
        return '<div class="rc-cell' + (cnt === 0 ? ' zero' : '') + (isPower && cnt > 0 ? ' power' : '') + '">' +
          '<span class="rc-lbl">' + Core.FACE_LABELS[f] + '</span>' +
          '<span class="rc-cnt">' + cnt + '</span></div>';
      }).join('') + (st.rules.jokerCount > 0 ?
        '<div class="rc-cell power' + (remJokers === 0 ? ' zero' : '') + '"><span class="rc-lbl">JK</span><span class="rc-cnt">' + remJokers + '</span></div>'
        : '');
    }

    // Joker Matrix
    const jkBox = document.getElementById('jokerMatrix');
    if (jkBox) {
      const jks = [];
      if (st.rules.jokerCount >= 2) jks.push(Core.CARD_SMALL_JOKER);
      if (st.rules.jokerCount >= 1) jks.push(Core.CARD_BIG_JOKER);
      jkBox.innerHTML = jks.map(id => {
        const cls = mySet.has(id) ? 'mine' : playedSet.has(id) ? 'played' : 'key';
        return '<span class="dm-cell dm-joker ' + cls + '">' + cardShortLabel(id) + '</span>';
      }).join('');
    }

    // 4×13 Matrix ordered dynamically by Normal/Revolution strength!
    const dmBox = document.getElementById('deckMatrix');
    if (dmBox) {
      const cells = [];
      for (const s of [3, 2, 1, 0]) { // S, H, D, C
        const red = s === 1 || s === 2;
        for (const f of facesOrdered) {
          const id = s * 13 + f;
          const isKey = f === topFace || (st.rules.eightCut && f === Core.FACE_EIGHT) || (st.rules.spade3Return && id === Core.SPADE_3);
          const stateCls = mySet.has(id) ? 'mine' : playedSet.has(id) ? 'played' : (isKey ? 'key' : '');
          cells.push('<span class="dm-cell ' + stateCls + (red ? ' red' : '') + '">' + Core.SUIT_SYMBOLS[s] + Core.FACE_LABELS[f] + '</span>');
        }
      }
      dmBox.innerHTML = cells.join('');
    }

    // Played & Classes per player
    const ppBox = document.getElementById('playerPlayedList');
    if (ppBox) {
      ppBox.innerHTML = '';
      for (let s = 0; s < st.rules.playerCount; s++) {
        const row = document.createElement('div');
        row.className = 'pp-row';
        const head = document.createElement('div');
        head.className = 'pp-head';
        head.textContent = seatDisplayName(s) + ' (' + getSeatHandCount(st, s) + ')';
        const clsIdx = st.classes ? st.classes[s] : (st.prevClasses ? st.prevClasses[s] : -1);
        const cInfo = classBadgeInfo(clsIdx, st.rules.playerCount);
        if (cInfo) {
          const badge = document.createElement('span');
          badge.className = 'class-badge ' + cInfo.css;
          badge.textContent = cInfo.label;
          head.appendChild(badge);
        }
        const cardsDiv = document.createElement('div');
        cardsDiv.className = 'pp-cards';
        cardsDiv.textContent = st.playedBySeat[s].length ? formatCardsText(st.playedBySeat[s]) : '—';
        row.append(head, cardsDiv);
        ppBox.appendChild(row);
      }
    }
  }

  function renderMoveLog() {
    const st = app.state;
    const log = document.getElementById('moveLog');
    if (!log) return;
    log.innerHTML = '';
    for (const m of st.moveLog) {
      const li = document.createElement('li');
      const tags = [];
      if (m.revolution) { li.className = 'ev-rev'; tags.push(tr('tagRevOn')); }
      if (m.spade3) { li.className = 'ev-special'; tags.push(tr('tagSpade3')); }
      if (m.eightCut) { li.className = 'ev-special'; tags.push(tr('tagEightCut')); }
      if (m.shibari) { li.className = 'ev-special'; tags.push(tr('tagShibari')); }
      li.textContent = seatDisplayName(m.seat) + ': ' +
        (m.type === 'pass' ? tr('passed') : formatCardsText(m.cards)) +
        (tags.length ? (' [' + tags.join(', ') + ']') : '');
      log.appendChild(li);
    }
    log.scrollTop = log.scrollHeight;
  }

  function renderEvaluation() {
    const st = app.state;
    const pill = document.getElementById('evalStatusTag');
    const body = document.getElementById('evalBody');
    if (!pill || !body) return;
    pill.textContent = app.evalEnabled ? tr('evalOn') : tr('evalOff');
    pill.setAttribute('aria-pressed', String(app.evalEnabled));
    pill.classList.toggle('on', app.evalEnabled);
    if (!app.evalEnabled) {
      body.innerHTML = '';
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = tr('evalPrompt');
      const btn = document.createElement('button');
      btn.id = 'evalEnableBtn';
      btn.type = 'button';
      btn.className = 'act-btn primary eval-enable-btn';
      btn.textContent = tr('enableEval');
      btn.onclick = toggleEval;
      body.append(p, btn);
      return;
    }
    if (app.curtainActive) {
      body.innerHTML = '<p class="eval-empty">' + tr('passCurtainDesc') + '</p>';
      return;
    }
    if (!isEvalAllowedForSeat(app.activeViewerSeat)) {
      body.innerHTML = '<p class="eval-empty">' + tr('evalBlocked') + '</p>';
      return;
    }
    if (st.phase === 'finished') {
      body.innerHTML = '<p class="eval-empty">' + tr('roundComplete') + '</p>';
      return;
    }

    if (st.phase === 'exchange') {
      const pair = getActiveExchangePairForSeat(app.activeViewerSeat);
      if (!pair) {
        body.innerHTML = '<p class="eval-empty">' + tr('exchangeWaiting') + '</p>';
        return;
      }
      const vis = Core.buildVisibleState(st, app.activeViewerSeat);
      const res = AI.evaluateMoves(vis, { exchangeCount: pair.count });
      body.innerHTML = '';
      res.items.forEach((it, idx) => {
        const card = document.createElement('div');
        card.className = 'eval-item' + (idx === 0 ? ' best' : '');
        const top = document.createElement('div');
        top.className = 'eval-row-top';
        top.textContent = (idx === 0 ? '★ ' : '') + formatCardsText(it.cards);
        const meta = document.createElement('div');
        meta.className = 'eval-meta';
        meta.textContent = tr(it.reasonKey);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mini-btn eval-apply-btn';
        btn.textContent = tr('evalApply');
        btn.onclick = () => {
          app.selectedCards = new Set(it.cards);
          if (window.matchMedia('(max-width: 959px)').matches) setMobileTab('table');
          renderHand();
          renderComboPreview();
          renderActionButtons();
        };
        card.append(top, meta, btn);
        body.appendChild(card);
      });
      return;
    }

    const evalSeat = st.currentTurn >= 0 ? st.currentTurn : app.activeViewerSeat;
    const evalHand = st.hands[evalSeat];
    if (app.playMode === 'spectate' || !Array.isArray(evalHand) || evalHand.some(c => c < 0)) {
      body.innerHTML = '<p class="eval-empty">' + tr('waitingTurn') + '</p>';
      return;
    }
    const vis = Core.buildVisibleState(st, evalSeat);
    const res = AI.evaluateMoves(vis, { evalLevel: 6, opponentLevel: app.prefs.aiLevel });
    body.innerHTML = '';
    const tagMap = {
      win_now: 'tagWinNow',
      rev_on: 'tagRevOn',
      rev_off: 'tagRevOff',
      eight_cut: 'tagEightCut',
      spade3: 'tagSpade3',
      shibari: 'tagShibari',
      block: 'tagBlock',
      lead: 'tagLead',
      pass: 'tagPass'
    };
    res.items.forEach((it, idx) => {
      const card = document.createElement('div');
      card.className = 'eval-item' + (idx === 0 ? ' best' : '');
      const top = document.createElement('div');
      top.className = 'eval-row-top';
      const left = document.createElement('span');
      left.textContent = (idx === 0 ? '★ ' : '') + (it.cards ? formatCardsText(it.cards) : tr('pass'));
      const right = document.createElement('span');
      right.className = 'eval-tag';
      right.textContent = tr(tagMap[it.tag] || 'evalBest');
      top.append(left, right);

      const meta = document.createElement('div');
      meta.className = 'eval-meta';
      meta.textContent = tr('evalWinRate') + ' ' + it.winRate + '% · ' + tr('evalEv') + ' ' + (it.ev > 0 ? '+' : '') + it.ev + ' · ' + tr(it.reasonKey);
      card.append(top, meta);

      if (it.cards && isSeatHuman(st.currentTurn) && st.currentTurn === app.activeViewerSeat) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mini-btn eval-apply-btn';
        btn.textContent = tr('evalApply');
        btn.onclick = () => {
          app.selectedCards = new Set(it.cards);
          app.hintedCards = new Set(it.cards);
          if (window.matchMedia('(max-width: 959px)').matches) setMobileTab('table');
          renderHand();
          renderComboPreview();
          renderActionButtons();
        };
        card.appendChild(btn);
      }
      body.appendChild(card);
    });
  }

  function renderResultOverlay() {
    const st = app.state;
    const ov = document.getElementById('roundResult');
    if (!ov) return;
    if (st.phase !== 'finished' || app.isReviewing) {
      ov.hidden = true;
      return;
    }
    ov.hidden = false;
    const winner = st.finishOrder[0];
    document.getElementById('resultHeadline').textContent = tr('roundComplete') + ' — ' + seatDisplayName(winner) + ' (' + tr('clsDaifugo') + ')';
    const sub = st.miyakoOchiSeat !== null
      ? tr('evMiyakoOchi') + ' (' + seatDisplayName(st.miyakoOchiSeat) + ')'
      : (st.revolution ? tr('revActive') : '');
    document.getElementById('resultSub').textContent = sub;

    const cryptoBox = document.getElementById('resultCrypto');
    if (cryptoBox) {
      cryptoBox.hidden = !st.cryptoVerified;
      cryptoBox.textContent = '✓ ' + tr('cryptoVerified') + ' (Mental Poker SRA-v1)';
    }

    const scBox = document.getElementById('resultScores');
    scBox.innerHTML = '';
    for (let r = 0; r < st.finishOrder.length; r++) {
      const s = st.finishOrder[r];
      const cInfo = classBadgeInfo(r, st.rules.playerCount);
      const d = st.roundDeltas ? st.roundDeltas[s] : 0;
      const div = document.createElement('div');
      div.className = 'res-score-row';
      div.innerHTML = '<strong>#' + (r + 1) + ' ' + seatDisplayName(s) + '</strong>' +
        '<span>' + (cInfo ? cInfo.label : '') + '</span>' +
        '<span class="' + (d >= 0 ? 'delta-pos' : 'delta-neg') + '">' + (d > 0 ? '+' : '') + d + '</span>';
      scBox.appendChild(div);
    }

    const sdBox = document.getElementById('showdownDetails');
    sdBox.innerHTML = '';
    for (let s = 0; s < st.rules.playerCount; s++) {
      const row = document.createElement('div');
      row.className = 'sd-row';
      const lbl = document.createElement('strong');
      lbl.textContent = seatDisplayName(s) + ':';
      const cSpan = document.createElement('span');
      cSpan.textContent = st.hands[s].length ? formatCardsText(st.hands[s]) : tr('done');
      row.append(lbl, cSpan);
      sdBox.appendChild(row);
    }
  }

  // Mode / Rules Dialog Helpers
  function openModeDialog() {
    app.draftMode = app.playMode === 'p2p' ? 'p2p' : (app.playMode === 'local' ? 'local' : 'solo');
    app.draftSeatConfigs = app.seatConfigs.map(c => Object.assign({}, c));
    document.getElementById('playerCountSelect').value = String(app.prefs.rules.playerCount);
    document.getElementById('assistPolicySelect').value = app.prefs.assistPolicy;
    document.getElementById('rJokerCount').value = String(app.prefs.rules.jokerCount);
    document.getElementById('rRevolution').checked = app.prefs.rules.revolution;
    document.getElementById('rEightCut').checked = app.prefs.rules.eightCut;
    document.getElementById('rSpade3').checked = app.prefs.rules.spade3Return;
    document.getElementById('rShibari').checked = app.prefs.rules.shibari;
    document.getElementById('rExchange').checked = app.prefs.rules.cardExchange;
    document.getElementById('rMiyakoOchi').checked = app.prefs.rules.miyakoOchi;
    document.getElementById('feltSelect').value = app.prefs.felt;
    document.getElementById('fourColorToggle').checked = app.prefs.fourColor;

    syncModeSegButtons();
    syncPresetSegButtons();
    renderSeatConfigBox();
    document.getElementById('modeDialog').showModal();
  }

  function syncModeSegButtons() {
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.mode === app.draftMode);
    }
    const p2pBox = document.getElementById('p2pLobbyBox');
    if (p2pBox) p2pBox.hidden = app.draftMode !== 'p2p';
  }

  function syncPresetSegButtons() {
    const draftRules = readDraftRules();
    const detected = Core.detectPreset(draftRules);
    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.preset === detected);
    }
  }

  function readDraftRules() {
    return Core.normalizeRules({
      playerCount: Number(document.getElementById('playerCountSelect').value),
      jokerCount: Number(document.getElementById('rJokerCount').value),
      revolution: document.getElementById('rRevolution').checked,
      eightCut: document.getElementById('rEightCut').checked,
      spade3Return: document.getElementById('rSpade3').checked,
      shibari: document.getElementById('rShibari').checked,
      cardExchange: document.getElementById('rExchange').checked,
      miyakoOchi: document.getElementById('rMiyakoOchi').checked
    });
  }

  function renderSeatConfigBox() {
    const box = document.getElementById('seatConfigBox');
    if (!box) return;
    const n = Number(document.getElementById('playerCountSelect').value) === 3 ? 3 : 4;
    while (app.draftSeatConfigs.length < n) app.draftSeatConfigs.push({ isHuman: app.draftMode === 'local', aiLevel: app.prefs.aiLevel });
    app.draftSeatConfigs = app.draftSeatConfigs.slice(0, n);
    box.innerHTML = '';
    const lvNames = tr('lvNames');
    for (let s = 0; s < n; s++) {
      const cfg = app.draftSeatConfigs[s];
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const label = document.createElement('strong');
      label.textContent = tr('seatPrefix') + ' ' + (s + 1);
      const selType = document.createElement('select');
      selType.className = 'ctrl-select';
      selType.innerHTML = '<option value="human">' + tr('human') + '</option><option value="ai">' + tr('ai') + '</option>';
      selType.value = cfg.isHuman ? 'human' : 'ai';
      selType.onchange = () => { cfg.isHuman = selType.value === 'human'; };
      const selLv = document.createElement('select');
      selLv.className = 'ctrl-select';
      for (let lv = 1; lv <= 6; lv++) {
        const o = document.createElement('option');
        o.value = String(lv);
        o.textContent = Array.isArray(lvNames) ? lvNames[lv - 1] : ('Lv.' + lv);
        selLv.appendChild(o);
      }
      selLv.value = String(cfg.aiLevel || app.prefs.aiLevel);
      selLv.onchange = () => { cfg.aiLevel = Number(selLv.value); };
      row.append(label, selType, selLv);
      box.appendChild(row);
    }
  }

  // Record I/O Dialog
  function openIoDialog() {
    const ta = document.getElementById('ioTextarea');
    const st = document.getElementById('ioStatus');
    if (ta && app.state) ta.value = Core.encodeRecord(app.state);
    if (st) st.textContent = '';
    document.getElementById('ioDialog').showModal();
  }

  // 10 Puzzles Dialog
  function openPuzzleDialog() {
    const list = document.getElementById('puzzleList');
    if (!list) return;
    list.innerHTML = '';
    for (const pz of Core.PUZZLES) {
      const card = document.createElement('div');
      card.className = 'puzzle-card';
      const info = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = tr(pz.titleKey);
      const desc = document.createElement('span');
      desc.textContent = tr(pz.goalKey);
      info.append(strong, desc);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'act-btn primary';
      btn.textContent = tr('play');
      btn.onclick = () => {
        document.getElementById('puzzleDialog').close();
        startNewRound({ puzzleId: pz.id });
      };
      card.append(info, btn);
      list.appendChild(card);
    }
    document.getElementById('puzzleDialog').showModal();
  }

  // Share Dialog (R053 with real QR SVG)
  function buildShareUrl() {
    const base = (location.protocol === 'http:' || location.protocol === 'https:')
      ? (location.origin + location.pathname)
      : 'https://peterkuo.github.io/daifugo/';
    const url = new URL(base);
    url.searchParams.set('lang', app.lang);
    if (app.playMode === 'p2p' && app.p2pRoomCode) {
      url.searchParams.set('room', app.p2pRoomCode);
    } else if (app.activePuzzleId) {
      url.hash = 'puzzle=' + encodeURIComponent(app.activePuzzleId);
    } else {
      const r = app.prefs.rules;
      url.hash = 'rules=' + r.playerCount + '-' + r.jokerCount + '-' + (r.revolution ? 1 : 0) + (r.eightCut ? 1 : 0) + (r.spade3Return ? 1 : 0) + (r.shibari ? 1 : 0) + (r.cardExchange ? 1 : 0) + (r.miyakoOchi ? 1 : 0);
    }
    return url.toString();
  }

  function openShareDialog() {
    const shareLink = buildShareUrl();
    const desc = document.getElementById('shareDesc');
    const input = document.getElementById('shareUrlInput');
    const qrBox = document.getElementById('shareQrBox');
    const nativeBtn = document.getElementById('shareNativeBtn');
    if (desc) desc.textContent = tr('shareDesc');
    if (input) input.value = shareLink;
    if (qrBox && typeof window.QrEncode === 'function') {
      try {
        qrBox.innerHTML = window.QrEncode(shareLink, 'M').toSvg({ pixelSize: 180, margin: 2 });
      } catch {
        qrBox.textContent = 'QR unavailable';
      }
    }
    if (nativeBtn) nativeBtn.hidden = typeof navigator.share !== 'function';
    document.getElementById('shareDialog').showModal();
  }

  // P2P Integration (Zero-CDN WebRTC / BroadcastChannel + SRA + Private Exchange + Spectator filtering)
  function closeP2P() {
    clearAiTimer();
    if (app.p2p) {
      try { app.p2p.leaveVoluntarily(); } catch { /* ignore */ }
      app.p2p = null;
    }
    for (const tm of app.p2pReconnectTimers.values()) clearTimeout(tm);
    app.p2pReconnectTimers.clear();
    app.p2pSeatMap.clear();
    app.p2pHumanSeats = null;
    app.p2pRoomCode = '';
    app.p2pIsHost = false;
    app.p2pSpectatorCount = 0;
    app.p2pLocalSeat = 0;
    app.p2pSyncedSeq = -1;
    app.p2pSyncedRound = -1;
    if (app.activeViewerSeat < 0) app.activeViewerSeat = 0;
  }

  function sanitizeStateForBroadcast(seat) {
    return Core.sanitizeStateForPlayer(app.state, seat);
  }

  function broadcastP2PState() {
    if (!app.p2p || !app.p2pIsHost || !app.state) return;
    const humanSeats = Array.from({ length: app.state.rules.playerCount }, (_, s) => isSeatHuman(s));
    for (const [peerId, entry] of app.p2p.conns.entries()) {
      if (!entry.open) continue;
      if (entry.role === 'spectator') {
        const specState = sanitizeStateForBroadcast(-1);
        const safe = P2P.filterForSpectator({
          type: 'state_sync',
          seq: specState.seq || 0,
          roundNumber: specState.roundNumber || 1,
          controllerEpoch: specState.controllerEpoch || 0,
          humanSeats,
          state: specState
        });
        if (safe) app.p2p.sendTo(peerId, safe);
      } else {
        const seat = app.p2pSeatMap.get(peerId);
        if (!Number.isInteger(seat)) continue;
        const clone = sanitizeStateForBroadcast(seat);
        app.p2p.sendTo(peerId, {
          type: 'state_sync',
          seat,
          seq: clone.seq || 0,
          roundNumber: clone.roundNumber || 1,
          controllerEpoch: clone.controllerEpoch || 0,
          humanSeats,
          state: clone
        });
      }
    }
  }

  function applyRemoteStateSync(msg) {
    if (!msg || !msg.state || typeof msg.state !== 'object') return;
    const incoming = msg.state;
    const msgRound = Number.isInteger(msg.roundNumber) ? msg.roundNumber : (Number.isInteger(incoming.roundNumber) ? incoming.roundNumber : 1);
    const msgSeq = Number.isInteger(msg.seq) ? msg.seq : (Number.isInteger(incoming.seq) ? incoming.seq : 0);
    if (msgRound < app.p2pSyncedRound) return;
    if (msgRound === app.p2pSyncedRound && msgSeq < app.p2pSyncedSeq) return;
    app.p2pSyncedRound = msgRound;
    app.p2pSyncedSeq = msgSeq;
    if (Array.isArray(msg.humanSeats)) {
      app.p2pHumanSeats = msg.humanSeats.map(Boolean);
    }
    // Defensive Array.isArray guard for hidden hand arrays!
    const safeHands = Array.isArray(incoming.hands)
      ? incoming.hands.map(h => Array.isArray(h) ? h : [])
      : [];
    incoming.hands = safeHands;
    if (!Array.isArray(incoming.handCounts)) incoming.handCounts = safeHands.map(h => h.length);
    if (!Array.isArray(incoming.playedCards)) incoming.playedCards = [];
    if (!Array.isArray(incoming.playedBySeat)) incoming.playedBySeat = [];
    if (!Array.isArray(incoming.passedSeats)) incoming.passedSeats = [];
    if (!Array.isArray(incoming.finishOrder)) incoming.finishOrder = [];
    if (!Array.isArray(incoming.fallen)) incoming.fallen = [];
    if (!Array.isArray(incoming.moveLog)) incoming.moveLog = [];
    if (!Array.isArray(incoming.scores)) incoming.scores = [];
    if (Number.isInteger(msg.seat)) app.p2pLocalSeat = msg.seat;
    app.state = incoming;
    app.activeViewerSeat = app.playMode === 'spectate' ? -1 : app.p2pLocalSeat;
    renderAll();
  }

  function setupP2P(role, roomCodeInput) {
    closeP2P();
    const transportMode = document.getElementById('p2pTransportSelect').value || 'webrtc';
    const isHost = role === 'host';
    const code = isHost ? P2P.genRoomCode() : P2P.normalizeRoomCode(roomCodeInput);
    if (!isHost && code.length !== 4) {
      showToast('4-char code required');
      return;
    }
    app.p2pRoomCode = code;
    app.p2pIsHost = isHost;
    app.playMode = role === 'spectator' ? 'spectate' : 'p2p';
    app.p2pLocalSeat = isHost ? 0 : -1;

    app.p2p = new P2P.PeerTransport({
      mode: transportMode,
      roomCode: code,
      isHost,
      role: role === 'spectator' ? 'spectator' : 'player',
      onStatus: (status, info) => {
        const box = document.getElementById('p2pRoomInfo');
        const leaveRow = document.getElementById('p2pLeaveRow');
        if (box) {
          box.hidden = false;
          box.textContent = tr('roomLabel') + ': ' + code + ' · ' + status + (info ? (' (' + info + ')') : '') + ' · ' + tr('waitingPeers');
        }
        if (leaveRow) leaveRow.hidden = false;
        if (status === 'ready' && isHost) {
          startP2PRound();
          const md = document.getElementById('modeDialog');
          if (md && md.open) md.close();
          showToast(tr('roomLabel') + ': ' + code);
        }
      },
      onPeerJoin: (peerId, peerRole) => {
        if (!isHost) return;
        const oldTm = app.p2pReconnectTimers.get(peerId);
        if (oldTm) { clearTimeout(oldTm); app.p2pReconnectTimers.delete(peerId); }
        if (peerRole === 'spectator') {
          app.p2pSpectatorCount = app.p2p.spectatorIds.size;
        } else {
          const used = new Set([0, ...app.p2pSeatMap.values()]);
          let assigned = -1;
          for (let s = 1; s < app.prefs.rules.playerCount; s++) {
            if (!used.has(s)) { assigned = s; break; }
          }
          if (assigned !== -1) {
            app.p2pSeatMap.set(peerId, assigned);
            if (app.seatConfigs[assigned]) app.seatConfigs[assigned].isHuman = true;
            if (app.state) {
              app.state.controllerEpoch = (app.state.controllerEpoch || 0) + 1;
              app.state.seq = (app.state.seq || 0) + 1;
            }
          } else {
            app.p2p.sendTo(peerId, { type: 'room_rejected', _rejected: 'room_full' });
            return;
          }
        }
        broadcastP2PState();
        renderAll();
      },
      onPeerLeave: (peerId, reason) => {
        if (!isHost) return;
        const oldTm = app.p2pReconnectTimers.get(peerId);
        if (oldTm) { clearTimeout(oldTm); app.p2pReconnectTimers.delete(peerId); }
        const seat = app.p2pSeatMap.get(peerId);
        if (seat !== undefined) {
          const handoverToAi = () => {
            app.p2pSeatMap.delete(peerId);
            if (app.seatConfigs[seat]) app.seatConfigs[seat].isHuman = false;
            if (app.state) {
              app.state.controllerEpoch = (app.state.controllerEpoch || 0) + 1;
              app.state.seq = (app.state.seq || 0) + 1;
            }
            broadcastP2PState();
            scheduleNextStep();
          };
          if (reason === 'voluntary') {
            showToast(seatDisplayName(seat) + ' → AI');
            handoverToAi();
          } else {
            // 90s reconnect window before AI takeover or safe settlement
            const tm = setTimeout(() => {
              if (!app.p2p || !app.p2pIsHost || app.p2pReconnectTimers.get(peerId) !== tm) return;
              app.p2pReconnectTimers.delete(peerId);
              handoverToAi();
            }, P2P.RECONNECT_WINDOW_MS);
            app.p2pReconnectTimers.set(peerId, tm);
          }
        }
      },
      onMessage: (msg, peerId) => {
        if (!isHost) {
          if (msg.type === 'room_rejected' || msg._rejected === 'room_full') {
            closeP2P();
            app.playMode = 'solo';
            app.seatConfigs = initSeatConfigs('solo', app.prefs.rules.playerCount);
            app.activeViewerSeat = 0;
            startNewRound({ keepClasses: false });
            showToast(tr('roomFullToast'));
            return;
          }
          if (msg.type === 'state_sync') applyRemoteStateSync(msg);
          if (msg.type === 'undo_declined') showToast(tr('undoDeclinedToast'));
          return;
        }
        const seat = app.p2pSeatMap.get(peerId);
        if (!Number.isInteger(seat)) return;
        const reqMeta = {
          reqId: (typeof msg.reqId === 'string' && msg.reqId) ? msg.reqId : msg.msgId,
          seq: typeof msg.seq === 'number' ? msg.seq : undefined,
          controllerEpoch: typeof msg.controllerEpoch === 'number' ? msg.controllerEpoch : undefined
        };
        if (msg.type === 'action_play') {
          const res = Core.applyAction(app.state, Object.assign({ type: 'play', seat, cards: msg.cards }, reqMeta));
          if (res.ok && !res.duplicate && !res.stale && !res.staleEpoch) {
            commitNewState(res.state, res.state.lastEvent ? res.state.lastEvent.type : null);
          }
        } else if (msg.type === 'action_pass') {
          const res = Core.applyAction(app.state, Object.assign({ type: 'pass', seat }, reqMeta));
          if (res.ok && !res.duplicate && !res.stale && !res.staleEpoch) {
            commitNewState(res.state, res.state.lastEvent ? res.state.lastEvent.type : null);
          }
        } else if (msg.type === 'exchange_private') {
          const res = Core.applyAction(app.state, Object.assign({ type: 'exchange', seat, cards: msg.cards }, reqMeta));
          if (res.ok && !res.duplicate && !res.stale && !res.staleEpoch) {
            commitNewState(res.state, res.completed ? 'exchange_done' : null);
          }
        } else if (msg.type === 'undo_request') {
          const dlg = document.getElementById('undoReqDialog');
          if (dlg && dlg.open) {
            app.p2p.sendTo(peerId, { type: 'undo_declined' });
            return;
          }
          const desc = document.getElementById('undoReqDesc');
          if (desc) desc.textContent = seatDisplayName(seat) + ' — ' + tr('undoRequestDesc');
          app.pendingUndoResolve = accepted => {
            if (accepted) stepHistory(-1);
            else if (app.p2p) app.p2p.sendTo(peerId, { type: 'undo_declined' });
          };
          if (dlg) dlg.showModal();
        }
      }
    });
    app.p2p.start();
    renderAll();
  }

  // Event Binding
  function bindEvents() {
    document.getElementById('language').addEventListener('change', ev => applyLanguage(ev.target.value, true));
    document.getElementById('levelSelect').addEventListener('change', ev => {
      app.prefs.aiLevel = Number(ev.target.value);
      for (let s = 0; s < app.seatConfigs.length; s++) {
        if (!app.seatConfigs[s].isHuman) app.seatConfigs[s].aiLevel = app.prefs.aiLevel;
      }
      savePrefs();
      renderAll();
    });

    document.getElementById('shareBtn').onclick = openShareDialog;
    document.getElementById('help').onclick = () => document.getElementById('helpDialog').showModal();
    document.getElementById('close').onclick = () => document.getElementById('helpDialog').close();

    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.onclick = () => {
        const dlg = document.getElementById(btn.dataset.close);
        if (dlg && dlg.open) dlg.close();
      };
    }

    document.getElementById('playBtn').onclick = attemptPlay;
    document.getElementById('passBtn').onclick = attemptPass;
    document.getElementById('hintBtn').onclick = attemptHint;
    document.getElementById('puzzleHintBtn').onclick = () => {
      const pz = Core.PUZZLES.find(p => p.id === app.activePuzzleId);
      if (pz) showToast(tr(pz.hintKey));
    };
    document.getElementById('sortBtn').onclick = () => {
      app.prefs.sortMode = app.prefs.sortMode === 'rank' ? 'suit' : 'rank';
      savePrefs();
      renderHand();
      renderActionButtons();
    };
    document.getElementById('clearSelBtn').onclick = () => {
      app.selectedCards.clear();
      app.hintedCards.clear();
      renderHand();
      renderComboPreview();
      renderActionButtons();
    };
    document.getElementById('exchangeConfirmBtn').onclick = attemptExchangeConfirm;
    document.getElementById('exchangeAutoBtn').onclick = attemptExchangeAuto;
    document.getElementById('exchangeClearBtn').onclick = () => {
      app.selectedCards.clear();
      renderHand();
      renderComboPreview();
      renderActionButtons();
    };

    document.getElementById('undoBtn').onclick = requestUndo;
    document.getElementById('mUndoBtn').onclick = requestUndo;
    document.getElementById('redoBtn').onclick = requestForward;
    document.getElementById('evalToggleBtn').onclick = toggleEval;
    const evalStatusBtn = document.getElementById('evalStatusTag');
    if (evalStatusBtn) evalStatusBtn.onclick = toggleEval;
    const roomPillBtn = document.getElementById('p2pRoomPill');
    if (roomPillBtn) {
      roomPillBtn.onclick = () => safeClipboard(buildShareUrl());
    }
    const exitReviewBtn = document.getElementById('exitReviewBtn');
    if (exitReviewBtn) {
      exitReviewBtn.onclick = () => {
        app.isReviewing = false;
        if (app.history.length > 0) {
          app.historyIdx = app.history.length - 1;
          app.state = Core.cloneState(app.history[app.historyIdx]);
        }
        renderAll();
      };
    }
    document.getElementById('newRoundBtn').onclick = () => {
      if (app.playMode === 'p2p' && app.p2pIsHost) startP2PRound();
      else startNewRound({ keepClasses: true });
    };
    document.getElementById('mNewBtn').onclick = () => {
      if (app.playMode === 'p2p' && app.p2pIsHost) startP2PRound();
      else startNewRound({ keepClasses: true });
    };
    document.getElementById('modeBtn').onclick = openModeDialog;
    document.getElementById('mModeBtn').onclick = openModeDialog;
    document.getElementById('ioBtn').onclick = openIoDialog;
    document.getElementById('puzzleBtn').onclick = openPuzzleDialog;

    document.getElementById('resetScoreBtn').onclick = () => {
      const btn = document.getElementById('resetScoreBtn');
      if (!app.resetConfirmPending) {
        app.resetConfirmPending = true;
        if (btn) {
          btn.classList.add('confirming');
          btn.textContent = tr('resetConfirm');
        }
        if (app.resetConfirmTimer) clearTimeout(app.resetConfirmTimer);
        app.resetConfirmTimer = setTimeout(() => {
          app.resetConfirmPending = false;
          app.resetConfirmTimer = null;
          if (btn) {
            btn.classList.remove('confirming');
            btn.textContent = tr('resetScores');
          }
        }, 3000);
        return;
      }
      if (app.resetConfirmTimer) clearTimeout(app.resetConfirmTimer);
      app.resetConfirmTimer = null;
      app.resetConfirmPending = false;
      if (btn) {
        btn.classList.remove('confirming');
        btn.textContent = tr('resetScores');
      }
      const n = app.prefs.rules.playerCount;
      const isMulti = app.playMode === 'local' || app.playMode === 'p2p';
      if (isMulti) app.multiScores = { totals: new Array(n).fill(0), rounds: 0 };
      else app.soloScores = { totals: new Array(n).fill(0), rounds: 0 };
      app.prevClasses = null;
      saveScoreBucket();
      renderScoreboard();
      showToast(tr('resetDoneToast'));
    };

    document.getElementById('resultNextBtn').onclick = () => {
      if (app.playMode === 'p2p' && app.p2pIsHost) startP2PRound();
      else startNewRound({ keepClasses: !app.activePuzzleId });
    };
    const resultCloseBtn = document.getElementById('resultCloseBtn');
    if (resultCloseBtn) {
      resultCloseBtn.onclick = () => {
        app.isReviewing = true;
        renderAll();
      };
    }
    document.getElementById('resultReplayBtn').onclick = () => {
      app.isReviewing = true;
      renderAll();
      showToast(tr('reviewModeToast'));
    };
    document.getElementById('resultShareBtn').onclick = openShareDialog;

    document.getElementById('curtainRevealBtn').onclick = () => {
      app.activeViewerSeat = app.curtainSeat;
      app.curtainActive = false;
      renderAll();
    };

    document.getElementById('undoReqDialog').addEventListener('close', () => {
      app.pendingUndoResolve = null;
    });
    document.getElementById('undoAcceptBtn').onclick = () => {
      const fn = app.pendingUndoResolve;
      app.pendingUndoResolve = null;
      document.getElementById('undoReqDialog').close();
      if (fn) fn(true);
    };
    document.getElementById('undoDeclineBtn').onclick = () => {
      const fn = app.pendingUndoResolve;
      app.pendingUndoResolve = null;
      document.getElementById('undoReqDialog').close();
      if (fn) fn(false);
    };

    // Mobile & Desktop Tabs
    for (const btn of document.querySelectorAll('.mobile-tabs .tab-btn')) {
      btn.onclick = () => setMobileTab(btn.dataset.tabTarget);
    }
    for (const btn of document.querySelectorAll('.side-tabs .side-tab-btn')) {
      btn.onclick = () => setSideTab(btn.dataset.sideTarget);
    }

    // Mode Dialog Controls (auto-fill humans when switching Solo -> Pass & Play!)
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.onclick = () => {
        const nextMode = btn.dataset.mode;
        app.draftMode = nextMode;
        if (nextMode === 'local') {
          const humans = app.draftSeatConfigs.filter(c => c.isHuman).length;
          if (humans < 2) {
            app.draftSeatConfigs = app.draftSeatConfigs.map(c => Object.assign({}, c, { isHuman: true }));
          }
        } else if (nextMode === 'solo') {
          app.draftSeatConfigs = app.draftSeatConfigs.map((c, i) => Object.assign({}, c, { isHuman: i === 0 }));
        }
        syncModeSegButtons();
        renderSeatConfigBox();
      };
    }

    document.getElementById('playerCountSelect').addEventListener('change', () => {
      renderSeatConfigBox();
      syncPresetSegButtons();
    });

    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.onclick = () => {
        const p = Core.RULE_PRESETS[btn.dataset.preset];
        if (!p) return;
        document.getElementById('rJokerCount').value = String(p.jokerCount);
        document.getElementById('rRevolution').checked = p.revolution;
        document.getElementById('rEightCut').checked = p.eightCut;
        document.getElementById('rSpade3').checked = p.spade3Return;
        document.getElementById('rShibari').checked = p.shibari;
        document.getElementById('rExchange').checked = p.cardExchange;
        document.getElementById('rMiyakoOchi').checked = p.miyakoOchi;
        syncPresetSegButtons();
      };
    }

    for (const id of ['rJokerCount', 'rRevolution', 'rEightCut', 'rSpade3', 'rShibari', 'rExchange', 'rMiyakoOchi']) {
      document.getElementById(id).addEventListener('change', syncPresetSegButtons);
    }

    document.getElementById('createRoomBtn').onclick = () => {
      app.prefs.rules = readDraftRules();
      app.seatConfigs = app.draftSeatConfigs.map(c => Object.assign({}, c));
      savePrefs();
      setupP2P('host', '');
    };
    document.getElementById('joinRoomBtn').onclick = () => {
      setupP2P('player', document.getElementById('joinRoomInput').value);
    };
    document.getElementById('spectateBtn').onclick = () => {
      setupP2P('spectator', document.getElementById('joinRoomInput').value);
    };
    document.getElementById('leaveToAiBtn').onclick = () => {
      closeP2P();
      app.playMode = 'solo';
      app.seatConfigs = initSeatConfigs('solo', app.prefs.rules.playerCount);
      startNewRound({ keepClasses: false });
    };
    document.getElementById('disconnectBtn').onclick = () => {
      const wasHost = app.p2pIsHost;
      closeP2P();
      app.playMode = 'solo';
      app.seatConfigs = initSeatConfigs('solo', app.prefs.rules.playerCount);
      app.activeViewerSeat = 0;
      if (!wasHost || !app.state || app.state.hands.some(h => h.some(c => c < 0))) {
        startNewRound({ keepClasses: false });
      } else {
        app.state.controllerEpoch = (app.state.controllerEpoch || 0) + 1;
        app.state.seq = (app.state.seq || 0) + 1;
        renderAll();
        scheduleNextStep();
      }
    };

    document.getElementById('applyModeBtn').onclick = () => {
      app.prefs.rules = readDraftRules();
      app.prefs.assistPolicy = document.getElementById('assistPolicySelect').value || 'all';
      app.prefs.felt = document.getElementById('feltSelect').value || 'pine';
      app.prefs.fourColor = document.getElementById('fourColorToggle').checked;
      app.seatConfigs = app.draftSeatConfigs.map(c => Object.assign({}, c));
      savePrefs();
      applyAppearance();
      const md = document.getElementById('modeDialog');
      if (app.draftMode === 'p2p') {
        if (app.p2p && (app.playMode === 'p2p' || app.playMode === 'spectate')) {
          if (md && md.open) md.close();
          renderAll();
          return;
        }
        const rawCode = P2P.normalizeRoomCode(document.getElementById('joinRoomInput').value);
        if (rawCode.length === 4) {
          setupP2P('player', rawCode);
          if (md && md.open) md.close();
        } else {
          setupP2P('host', '');
        }
        return;
      }
      closeP2P();
      app.playMode = app.draftMode;
      if (md && md.open) md.close();
      startNewRound({ keepClasses: false });
    };

    // Help Preferences Sync
    document.getElementById('helpFeltSelect').addEventListener('change', ev => {
      app.prefs.felt = ev.target.value;
      savePrefs();
      applyAppearance();
    });
    const spSel = document.getElementById('helpAiSpeedSelect');
    if (spSel) {
      spSel.addEventListener('change', ev => {
        app.prefs.aiSpeed = ev.target.value;
        savePrefs();
      });
    }
    const feltArea = document.querySelector('.table-felt');
    if (feltArea) {
      feltArea.addEventListener('click', ev => {
        if (ev.target.closest('button, a, select, input, .player-hand, .round-result')) return;
        flushPendingPacing();
      });
    }
    document.getElementById('helpFourColor').addEventListener('change', ev => {
      app.prefs.fourColor = ev.target.checked;
      savePrefs();
      applyAppearance();
    });
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.addEventListener('click', () => {
        app.prefs.shellTheme = btn.dataset.swatch;
        savePrefs();
        applyShellTheme();
      });
    });
    const customColorInp = document.getElementById('helpShellColor');
    if (customColorInp) {
      customColorInp.addEventListener('input', ev => {
        app.prefs.shellTheme = 'custom';
        app.prefs.shellCustomColor = ev.target.value;
        savePrefs();
        applyShellTheme();
      });
    }
    initPaneResizer();

    // Record I/O buttons
    document.getElementById('ioCopyBtn').onclick = () => safeClipboard(document.getElementById('ioTextarea').value);
    document.getElementById('ioDownloadBtn').onclick = () => {
      const txt = document.getElementById('ioTextarea').value;
      const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', blobUrl);
      a.download = 'daifugo-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    };
    document.getElementById('ioImportBtn').onclick = () => {
      const raw = document.getElementById('ioTextarea').value;
      const dec = Core.decodeRecord(raw);
      const stEl = document.getElementById('ioStatus');
      if (!dec.ok) {
        stEl.textContent = tr('ioError') + ' (' + dec.error + ')';
        return;
      }
      app.seatConfigs = initSeatConfigs('solo', dec.state.rules.playerCount);
      app.playMode = 'solo';
      app.activeViewerSeat = 0;
      startNewRound({ restoredState: dec.state, states: dec.states, puzzleId: dec.data.puzzleId || null });
      stEl.textContent = tr('ioLoaded');
      document.getElementById('ioDialog').close();
      showToast(tr('ioLoaded'));
    };

    // Share dialog actions
    document.getElementById('shareCopyLinkBtn').onclick = () => safeClipboard(document.getElementById('shareUrlInput').value);
    document.getElementById('shareCopyRecordBtn').onclick = () => {
      if (app.state) safeClipboard(Core.encodeRecord(app.state));
    };
    document.getElementById('shareNativeBtn').onclick = () => {
      const shareUrl = document.getElementById('shareUrlInput').value;
      if (navigator.share) {
        navigator.share({ title: tr('appTitle'), url: shareUrl }).catch(() => {});
      }
    };

    // Fatal Error Recovery Buttons (uses replace instead of full reload)
    document.getElementById('fatalResetBtn').onclick = () => {
      for (const k of Object.values(STORAGE_KEYS)) storeRemove(k);
      location.replace(location.href);
    };
    document.getElementById('fatalReloadBtn').onclick = () => {
      location.replace(location.href);
    };

    // Keyboard Shortcuts (? for Help, Esc closes dialogs)
    document.addEventListener('keydown', ev => {
      if (ev.target && /INPUT|TEXTAREA|SELECT/.test(ev.target.tagName)) return;
      if (ev.key === '?' && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault();
        const hd = document.getElementById('helpDialog');
        if (hd && !hd.open) hd.showModal();
      }
    });
  }

  function parseInitialRoute() {
    const params = new URLSearchParams(location.search);
    const qLang = params.get('lang');
    const savedLang = storeGet(STORAGE_KEYS.lang);
    const initialLang = qLang || savedLang || 'auto';

    const room = params.get('room');
    const hash = location.hash.slice(1);
    const hParams = new URLSearchParams(hash);
    const puzzle = hParams.get('puzzle');
    const ruleStr = hParams.get('rules');

    if (ruleStr && /^[34]-[012]-[01]{6}$/.test(ruleStr)) {
      const [pc, jc, flags] = ruleStr.split('-');
      app.prefs.rules = Core.normalizeRules({
        playerCount: Number(pc),
        jokerCount: Number(jc),
        revolution: flags[0] === '1',
        eightCut: flags[1] === '1',
        spade3Return: flags[2] === '1',
        shibari: flags[3] === '1',
        cardExchange: flags[4] === '1',
        miyakoOchi: flags[5] === '1'
      });
    }

    app.seatConfigs = initSeatConfigs('solo', app.prefs.rules.playerCount);
    applyLanguage(initialLang, false);
    applyAppearance();

    if (puzzle && Core.PUZZLES.some(p => p.id === puzzle)) {
      startNewRound({ puzzleId: puzzle });
    } else if (room && room.length === 4) {
      startNewRound({});
      document.getElementById('joinRoomInput').value = room.toUpperCase();
      openModeDialog();
      app.draftMode = 'p2p';
      syncModeSegButtons();
    } else {
      startNewRound({});
    }
  }

  function boot() {
    loadPrefs();
    bindEvents();
    parseInitialRoute();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
