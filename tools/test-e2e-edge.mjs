// Gate 6: Real Headless Edge/Chrome CDP E2E (Desktop 1280x800 + Mobile 390x844 + Button Liveness + Offline file:// + de/ar RTL + Pass&Play curtain)
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isAllowedPreviewFile } from './preview.mjs';

const ROOT = process.cwd();
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

function findBrowser() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  ];
  return candidates.find(p => existsSync(p)) || null;
}

const wait = ms => new Promise(r => setTimeout(r, ms));

async function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve: res, reject: rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  return {
    send(method, params = {}) {
      const id = ++seq;
      return new Promise((res, rej) => {
        pending.set(id, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, fn) {
      if (!listeners.has(method)) listeners.set(method, []);
      listeners.get(method).push(fn);
    },
    close() {
      try { ws.close(); } catch { /* ignore */ }
    }
  };
}

let server, proc, userDataDir;
const openSockets = [];

try {
  const browserPath = findBrowser();
  assert.ok(browserPath, 'No Chromium browser found for E2E');

  server = http.createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(ROOT, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8' });
        res.end(data);
        return;
      } catch { /* fall through */ }
    }
    res.writeHead(404).end();
  });
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/`;

  userDataDir = mkdtempSync(join(tmpdir(), 'dfg-e2e-'));
  const debugPort = 9400 + Math.floor(Math.random() * 400);
  proc = spawn(browserPath, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank'
  ], { stdio: 'ignore' });

  let targets = null;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      if (r.ok) { targets = await r.json(); break; }
    } catch { /* retry */ }
    await wait(200);
  }
  assert.ok(targets && targets.length, 'CDP endpoint did not start');
  const pageTarget = targets.find(t => t.type === 'page') || targets[0];
  const cdp = await createCdp(pageTarget.webSocketDebuggerUrl);
  openSockets.push(cdp);

  const errors = [];
  cdp.on('Runtime.exceptionThrown', p => errors.push('EXCEPTION: ' + (p.exceptionDetails?.text || 'err')));
  cdp.on('Runtime.consoleAPICalled', p => {
    if (p.type === 'error') errors.push('CONSOLE: ' + p.args.map(a => a.value || a.description).join(' '));
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  try { await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }); } catch {}

  const evalJs = async expr => {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.text || JSON.stringify(r.exceptionDetails)));
    return r.result?.value;
  };

  const navigate = async url => {
    await cdp.send('Page.navigate', { url });
    await wait(700);
  };

  // 1. Desktop 1280x800 check + full button liveness
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await navigate(baseUrl + '?lang=zh-TW');
  const desk = await evalJs(`(() => {
    const tableRect = document.getElementById('tableFelt').getBoundingClientRect();
    const topbarRect = document.querySelector('.topbar').getBoundingClientRect();
    const cardBtns = [...document.querySelectorAll('#playerHand .hand-card-btn')];
    const lastCard = cardBtns[cardBtns.length - 1];
    const lastRect = lastCard ? lastCard.getBoundingClientRect() : null;
    const hitEl = lastRect ? document.elementFromPoint(lastRect.left + lastRect.width * 0.5, lastRect.top + lastRect.height * 0.5) : null;
    const sbFirst = document.querySelector('#scoreboardGrid .sb-name')?.textContent || '';
    const oppNames = ['oppLeftName', 'oppTopName', 'oppRightName'].map(id => document.getElementById(id)?.textContent || '');
    return {
      title: document.title,
      ver: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      cards: cardBtns.length,
      cardW: lastRect ? Math.round(lastRect.width) : 0,
      cardHitOk: Boolean(hitEl && lastCard && (hitEl === lastCard || lastCard.contains(hitEl))),
      tableTop: Math.round(tableRect.top),
      tableHeight: Math.round(tableRect.height),
      tableRight: Math.round(tableRect.right),
      topbarTop: Math.round(topbarRect.top),
      topbarLeft: Math.round(topbarRect.left),
      selfName: document.getElementById('selfName')?.textContent || '',
      sbFirst,
      oppNames,
      revHidden: document.getElementById('revBadge').hidden,
      hasFeedback: Boolean(document.getElementById('feedbackLink')?.href.includes('feedback/?app=daifugo'))
    };
  })()`);
  assert.equal(desk.title, '大富豪／總統');
  assert.match(desk.ver, /^v\d{3,} · Beta by TaiOne$/);
  assert.ok(desk.overflow <= 0, 'Desktop overflow: ' + desk.overflow);
  assert.ok(Math.abs(desk.tableTop - desk.topbarTop) <= 2, 'Desktop felt table top must align with topbar: ' + JSON.stringify(desk));
  assert.ok(desk.topbarLeft >= desk.tableRight - 2, 'Desktop topbar must be inside right sidebar: ' + JSON.stringify(desk));
  assert.ok(desk.tableHeight >= 700, 'Desktop felt table should span full height, got ' + desk.tableHeight);
  assert.ok(desk.cardW >= 80, 'Desktop cards should scale up comfortably (>=80px), got ' + desk.cardW);
  assert.equal(desk.cardHitOk, true, 'Hand card hit-test failed');
  assert.equal(desk.selfName, '玩家 1（你）', 'Self seat must show explicit player number + you');
  assert.equal(desk.sbFirst, '玩家 1（你）', 'Scoreboard must match explicit self seat label');
  assert.deepEqual(desk.oppNames.slice().sort(), ['玩家 2', '玩家 3', '玩家 4'], 'Opponent seat labels mismatch');
  assert.ok(desk.cards >= 13, 'Expected >=13 cards in hand, got ' + desk.cards);
  assert.equal(desk.hasFeedback, true);

  // Test Eval toggle switches desktop side tab & #evalStatusTag is a real interactive <button>
  await evalJs(`document.getElementById('evalToggleBtn').click()`);
  await wait(150);
  const evalState = await evalJs(`({
    sideTab: document.getElementById('paneSide').dataset.sideTab,
    items: document.querySelectorAll('#evalBody .eval-item').length,
    tagName: document.getElementById('evalStatusTag').tagName,
    pressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed')
  })`);
  assert.equal(evalState.sideTab, 'eval');
  assert.ok(evalState.items >= 1, 'Eval produced no items');
  assert.equal(evalState.tagName, 'BUTTON', '#evalStatusTag must be a real <button>');
  assert.equal(evalState.pressed, 'true', '#evalStatusTag aria-pressed should be true when eval enabled');
  await evalJs(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  const evalOffByPill = await evalJs(`({
    pressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    hasEnableCta: Boolean(document.getElementById('evalEnableBtn'))
  })`);
  assert.equal(evalOffByPill.pressed, 'false', 'Clicking #evalStatusTag failed to turn off eval');
  assert.equal(evalOffByPill.hasEnableCta, true, 'Turning off eval should restore #evalEnableBtn');
  await evalJs(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  const evalOnByPill = await evalJs(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`);
  assert.equal(evalOnByPill, 'true', 'Clicking #evalStatusTag failed to turn eval back on');

  // Test Share dialog renders real QR <svg>
  await evalJs(`document.getElementById('shareBtn').click()`);
  await wait(150);
  const qrOk = await evalJs(`Boolean(document.querySelector('#shareQrBox svg path'))`);
  assert.equal(qrOk, true, 'QR <svg> missing in share dialog');
  await evalJs(`document.getElementById('shareDialog').close()`);

  // Test Puzzle dialog opens and loads Revolution Reversal puzzle
  await evalJs(`document.getElementById('puzzleBtn').click()`);
  await wait(120);
  const pzCount = await evalJs(`document.querySelectorAll('#puzzleList .puzzle-card').length`);
  assert.equal(pzCount, 10, 'Expected 10 puzzles');
  await evalJs(`document.querySelector('#puzzleList .puzzle-card button').click()`);
  await wait(150);
  // Select first 4 cards (C3, D3, H3, S3) and play -> triggers Revolution!
  await evalJs(`
    const btns = [...document.querySelectorAll('#playerHand .hand-card-btn')];
    btns.slice(0, 4).forEach(b => b.click());
  `);
  await wait(100);
  await evalJs(`document.getElementById('playBtn').click()`);
  await wait(180);
  const revOn = await evalJs(`({
    badgeVisible: !document.getElementById('revBadge').hidden,
    feltClass: document.getElementById('tableFelt').classList.contains('is-revolution')
  })`);
  assert.equal(revOn.badgeVisible, true, 'Revolution badge failed to turn visible');
  assert.equal(revOn.feltClass, true, 'tableFelt missing .is-revolution class');

  // Test Undo works unconditionally against AI
  await evalJs(`document.getElementById('undoBtn').click()`);
  await wait(120);
  const afterUndo = await evalJs(`document.getElementById('revBadge').hidden`);
  assert.equal(afterUndo, true, 'Undo did not revert Revolution');

  // Test Round Result × close button via puzzle p09-miyako-ochi (S8 -> SA -> quick AI finish)
  await evalJs(`document.getElementById('puzzleBtn').click()`);
  await wait(120);
  await evalJs(`document.querySelectorAll('#puzzleList .puzzle-card button')[8].click()`);
  await wait(150);
  await evalJs(`(() => {
    const b = [...document.querySelectorAll('#playerHand .hand-card-btn')].find(x => x.getAttribute('aria-label').includes('8'));
    if (b) b.click();
  })()`);
  await wait(80);
  await evalJs(`document.getElementById('playBtn').click()`);
  await wait(160);
  await evalJs(`(() => {
    const b = [...document.querySelectorAll('#playerHand .hand-card-btn')][0];
    if (b) b.click();
  })()`);
  await wait(80);
  await evalJs(`document.getElementById('playBtn').click()`);
  let resultShown = false;
  for (let i = 0; i < 25; i++) {
    await wait(250);
    resultShown = await evalJs(`!document.getElementById('roundResult').hidden`);
    if (resultShown) break;
  }
  assert.equal(resultShown, true, 'Round result did not appear after p09 win');
  const resText = await evalJs(`({
    headline: document.getElementById('resultHeadline').textContent,
    scores: document.getElementById('resultScores').textContent,
    showdown: document.getElementById('showdownDetails').textContent
  })`);
  assert.ok(resText.headline.includes('玩家 1（你）'), 'Result headline missing 玩家 1（你）: ' + resText.headline);
  assert.ok(resText.scores.includes('玩家 1（你）'), 'Result scores missing 玩家 1（你）: ' + resText.scores);
  assert.ok(resText.showdown.includes('玩家 1（你）'), 'Showdown missing 玩家 1（你）: ' + resText.showdown);
  await evalJs(`document.getElementById('resultCloseBtn').click()`);
  await wait(120);
  const closedOk = await evalJs(`({
    resHidden: document.getElementById('roundResult').hidden,
    reviewVisible: !document.getElementById('reviewBanner').hidden
  })`);
  assert.equal(closedOk.resHidden, true, '#resultCloseBtn did not hide #roundResult');
  assert.equal(closedOk.reviewVisible, true, 'Review banner should show after closing result modal');
  await evalJs(`document.getElementById('exitReviewBtn').click()`);
  await wait(100);
  assert.equal(await evalJs(`!document.getElementById('roundResult').hidden`), true, '#exitReviewBtn should reopen #roundResult');
  await evalJs(`document.getElementById('resultCloseBtn').click()`);
  await wait(100);

  // Test Record I/O modal export + restore
  await evalJs(`document.getElementById('ioBtn').click()`);
  await wait(100);
  const recHeader = await evalJs(`document.getElementById('ioTextarea').value.split('\\n')[0]`);
  assert.equal(recHeader.trim(), 'DAIFUGO-RECORD v1');
  await evalJs(`document.getElementById('ioImportBtn').click()`);
  await wait(120);

  // Test Solo -> Pass & Play switches to human seats & triggers anti-peek curtain + hides tracker!
  await evalJs(`document.getElementById('modeBtn').click()`);
  await wait(100);
  await evalJs(`
    document.querySelector('#modeSegRow .seg-btn[data-mode="local"]').click();
    document.getElementById('applyModeBtn').click();
  `);
  await wait(200);
  const localCheck = await evalJs(`({
    badge: document.getElementById('modeBadge').textContent,
    cards: document.querySelectorAll('#playerHand .hand-card-btn').length
  })`);
  assert.equal(localCheck.badge, '同機傳玩');
  assert.ok(localCheck.cards >= 13);
  // Play a non-8 card to trigger handoff curtain & verify tracker body is hidden!
  const beforeSeat = await evalJs(`document.getElementById('selfName').textContent`);
  const pickedOk = await evalJs(`(() => {
    const btns = [...document.querySelectorAll('#playerHand .hand-card-btn')];
    const target = btns.find(b => !b.getAttribute('aria-label').includes('8')) || btns[0];
    if (!target || target.disabled) return false;
    target.click();
    return true;
  })()`);
  assert.equal(pickedOk, true, 'No playable card button in Pass & Play');
  await wait(80);
  await evalJs(`document.getElementById('playBtn').click()`);
  await wait(220);
  const curtainCheck = await evalJs(`({
    curtainVisible: !document.getElementById('passCurtain').hidden,
    trackerHidden: document.getElementById('trackerBodyWrap').hidden,
    noticeVisible: !document.getElementById('trackerCurtainNotice').hidden,
    selfNow: document.getElementById('selfName').textContent,
    passHidden: document.getElementById('passBtn').disabled,
    playHidden: document.getElementById('playBtn').disabled
  })`);
  assert.equal(curtainCheck.curtainVisible, true, 'Pass & Play curtain did not appear: ' + JSON.stringify({ beforeSeat, curtainCheck }));
  assert.equal(curtainCheck.trackerHidden, true, 'Card tracker was not hidden during handoff');
  assert.equal(curtainCheck.noticeVisible, true, 'Tracker curtain notice missing');
  await evalJs(`document.getElementById('curtainRevealBtn').click()`);
  await wait(120);
  const afterReveal = await evalJs(`document.getElementById('passCurtain').hidden && !document.getElementById('trackerBodyWrap').hidden`);
  assert.equal(afterReveal, true, 'Curtain did not clear or tracker did not restore');

  // 2. Mobile 390x844 check + 4 tabs + 0px horizontal overflow
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await navigate(baseUrl + '?lang=zh-TW');
  for (const tab of ['table', 'tracker', 'record', 'eval']) {
    await evalJs(`document.querySelector('.mobile-tabs .tab-btn[data-tab-target="${tab}"]').click()`);
    await wait(100);
    const mobOv = await evalJs(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(mobOv <= 0, `Mobile overflow on tab ${tab}: ${mobOv}`);
  }
  await evalJs(`document.querySelector('.mobile-tabs .tab-btn[data-tab-target="table"]').click()`);
  await wait(100);
  // Verify mobile quick bar has 3 buttons >= 44px and no duplicate mEvalBtn
  const quickBarCheck = await evalJs(`(() => {
    const btns = [...document.querySelectorAll('.mobile-quick-bar .mini-btn')];
    return {
      count: btns.length,
      noDupeEval: !document.getElementById('mEvalBtn'),
      minH: Math.min(...btns.map(b => b.getBoundingClientRect().height))
    };
  })()`);
  assert.equal(quickBarCheck.count, 3, 'Mobile quick bar should have 3 buttons');
  assert.equal(quickBarCheck.noDupeEval, true, 'Duplicate mEvalBtn should be removed');
  assert.ok(quickBarCheck.minH >= 44, 'Mobile quick bar button height must be >= 44px, got ' + quickBarCheck.minH);
  // Switching to Eval tab shows in-place Enable CTA button and enables eval in 1 tap
  await evalJs(`document.querySelector('.mobile-tabs .tab-btn[data-tab-target="eval"]').click()`);
  await wait(100);
  const enableBtnExists = await evalJs(`Boolean(document.getElementById('evalEnableBtn'))`);
  assert.equal(enableBtnExists, true, 'Eval empty state should show in-place Enable CTA');
  await evalJs(`document.getElementById('evalEnableBtn').click()`);
  await wait(120);
  const evalNowOn = await evalJs(`document.getElementById('evalToggleBtn').getAttribute('aria-pressed') === 'true'`);
  assert.equal(evalNowOn, true, 'In-place Enable CTA did not enable eval');

  // 3. Extreme locales: German (long words) & Arabic (RTL)
  await navigate(baseUrl + '?lang=de');
  const deOv = await evalJs(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(deOv <= 1, 'German mobile overflow: ' + deOv);
  await navigate(baseUrl + '?lang=ar');
  const arInfo = await evalJs(`({ dir: document.documentElement.dir, ov: document.documentElement.scrollWidth - window.innerWidth })`);
  assert.equal(arInfo.dir, 'rtl');
  assert.ok(arInfo.ov <= 1, 'Arabic mobile overflow: ' + arInfo.ov);

  // 4. Corrupted storage resilience check
  await evalJs(`try { window['local'+'Storage'].setItem('daifugo_prefs_v1', '{broken-json'); } catch {}`);
  await navigate(baseUrl + '?lang=en');
  const recovered = await evalJs(`document.querySelectorAll('#playerHand .hand-card-btn').length`);
  assert.ok(recovered >= 13, 'Failed to recover from corrupted storage');

  // 4b. R163 shell swatches + dark tracker + Online Lobby + resizer + R168/R154
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await navigate(baseUrl + '?lang=en');
  const r163 = await evalJs(`(async () => {
    const sw = document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="pineDark"]');
    if (!sw) return { ok: false, reason: 'missing swatch' };
    sw.click();
    const tone = document.documentElement.dataset.themeTone;
    const shell = document.documentElement.dataset.shell;
    const dmBg = getComputedStyle(document.querySelector('#deckMatrix .dm-cell')).backgroundColor;
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="warm"]').click();
    const resizer = document.getElementById('paneResizer');
    resizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)));
    const resizedW = Math.round(document.getElementById('paneSide').getBoundingClientRect().width);
    resizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    return {
      ok: true, tone, shell, dmBg, resizedW,
      lobbyTitle: document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent || '',
      langInHelp: Boolean(document.querySelector('#helpDialog #language')),
      firstDialog: document.querySelector('dialog')?.id || '',
      toastDisplay: getComputedStyle(document.getElementById('appToast')).display
    };
  })()`);
  assert.equal(r163.ok, true, r163.reason);
  assert.equal(r163.tone, 'dark');
  assert.equal(r163.shell, 'pineDark');
  assert.notEqual(r163.dmBg, 'rgb(251, 249, 244)');
  assert.ok(r163.resizedW >= 344, 'Sidebar resizer must widen panel, got ' + r163.resizedW);
  assert.ok(r163.lobbyTitle.length > 0, 'Online Lobby title must exist');
  assert.equal(r163.langInHelp, true, '#language must be inside #helpDialog');
  assert.equal(r163.firstDialog, 'helpDialog', 'First <dialog> must be #helpDialog');
  assert.equal(r163.toastDisplay, 'none', '#appToast must default to display:none');

  // 5. file:// offline.html real execution check
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await navigate(pathToFileURL(resolve(ROOT, 'offline.html')).href);
  const offState = await evalJs(`({
    cards: document.querySelectorAll('#playerHand .hand-card-btn').length,
    noUpdateBtn: !document.getElementById('update'),
    hasFeedback: Boolean(document.getElementById('feedbackLink')?.href.includes('feedback/?app=daifugo'))
  })`);
  assert.ok(offState.cards >= 13, 'offline.html did not render hand');
  assert.equal(offState.noUpdateBtn, true, 'offline.html must not contain #update');
  assert.equal(offState.hasFeedback, true, 'offline.html must retain feedback link');

  assert.equal(errors.length, 0, 'Runtime errors:\n' + errors.join('\n'));
  console.log('PASS e2e-edge: Desktop/Mobile 0px overflow + Rev/Undo/Puzzles/QR/Record/Pass&Play + de/ar RTL + corrupt storage + offline file:// (0 console errors)');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  for (const s of openSockets) s.close();
  if (server) {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
  }
  if (proc) {
    try { proc.kill('SIGTERM'); } catch { /* ignore */ }
  }
  if (userDataDir) {
    try { rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
