/**
 * Life Planner — v25 functional checks (real browser).
 *   toasts top-right + undo pill at the bottom, click-through strip,
 *   tray sleep pauses ordinary timers but not keep-alive ones,
 *   bounty switch freezes and resumes the countdown,
 *   event sub-blocks (add / drag / resize / edit / delete) + the mind map,
 *   the 15-minute log, the prime mood, and the top save button.
 * Exits 0 on success, 1 on any failure. Run: node tests/v25.test.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const PORT = 8217;
let failures = 0;
function check(name, cond, extra = '') {
  const ok = !!cond;
  console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : '  ' + extra}`);
  if (!ok) failures++;
}

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, p);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));

const chromium = require('@sparticuz/chromium').default;
const { inflate } = require('@sparticuz/chromium');
const puppeteer = require('puppeteer-core');
const packageDir = path.dirname(path.dirname(fileURLToPath(import.meta.resolve('@sparticuz/chromium'))));
const libDir = await inflate(path.join(packageDir, 'bin', 'al2023.tar.br'));
const browser = await puppeteer.launch({
  executablePath: await chromium.executablePath(),
  headless: true,
  args: [...chromium.args, '--no-sandbox', '--disable-gpu'],
  env: { ...process.env, LD_LIBRARY_PATH: `${path.join(libDir, 'lib')}:${process.env.LD_LIBRARY_PATH || ''}`, HOME: process.env.HOME },
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(e.message));
page.on('dialog', d => d.accept());
const wait = ms => new Promise(r => setTimeout(r, ms));

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load', timeout: 30000 });
  await wait(1800);
  check('app loads without JS errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

  /* 1) toasts: a plain message is top right and click-through; undo is bottom centre */
  const toastPos = await page.evaluate(async () => {
    toast('پیام آزمایشی');
    await new Promise(r => setTimeout(r, 450));
    const b = document.getElementById('toast').getBoundingClientRect();
    return { top: b.top, right: b.right, vw: innerWidth, pe: getComputedStyle(document.getElementById('toast')).pointerEvents, bottomClass: document.getElementById('toast').classList.contains('lp-toast-bottom') };
  });
  check('plain toast is visible at the top right', toastPos.top < 120 && toastPos.right > toastPos.vw - 40 && !toastPos.bottomClass, JSON.stringify(toastPos));
  check('plain toast never takes a tap (click-through)', toastPos.pe === 'none', toastPos.pe);

  const undoPos = await page.evaluate(async () => {
    lpEventUndoRecord = { at: Date.now(), run: () => {} };
    toast('<span class="dp-undo-msg">تست</span><button class="dp-undo-btn" type="button" data-lp-undo="event">↩️ برگرداندن</button>');
    await new Promise(r => setTimeout(r, 450));
    const t = document.getElementById('toast');
    const b = t.getBoundingClientRect();
    const btn = t.querySelector('.dp-undo-btn');
    const hit = document.elementFromPoint(btn.getBoundingClientRect().left + 8, btn.getBoundingClientRect().top + 8);
    return { bottomGap: innerHeight - b.bottom, centred: Math.abs((b.left + b.right) / 2 - innerWidth / 2) < 6, pe: getComputedStyle(t).pointerEvents, btnTakesTap: !!hit && (hit === btn || btn.contains(hit)) };
  });
  check('undo pill sits at the bottom of the screen', undoPos.bottomGap >= 0 && undoPos.bottomGap < 60 && undoPos.centred, JSON.stringify(undoPos));
  check('undo pill strip stays click-through, only its button takes a tap', undoPos.pe === 'none' && undoPos.btnTakesTap, JSON.stringify(undoPos));

  /* 2) tray / minimised: ordinary timers stop, keep-alive timers run, animations pause */
  const sleep = await page.evaluate(async () => {
    Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    let plain = 0, keep = 0;
    const a = setInterval(() => plain++, 40);
    const b = setInterval(lpKeepAlive(() => keep++), 40);
    await new Promise(r => setTimeout(r, 260));
    clearInterval(a); clearInterval(b);
    const cls = document.documentElement.classList.contains('lp-tray-sleep');
    Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    return { cls, plain, keep, cleared: !document.documentElement.classList.contains('lp-tray-sleep') };
  });
  check('hidden window pauses ordinary timers', sleep.cls && sleep.plain === 0, JSON.stringify(sleep));
  check('keep-alive timers (reminders, pomodoro, rewards, updates) still run', sleep.keep > 0, JSON.stringify(sleep));
  check('shown window resumes everything', sleep.cleared, JSON.stringify(sleep));

  /* 2b) tray: frame callbacks are held while hidden, run again when shown; animations stop */
  const frames = await page.evaluate(async () => {
    Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    let ran = 0;
    requestAnimationFrame(() => { ran++; });
    await new Promise(r => setTimeout(r, 160));
    const runningWhileHidden = document.getAnimations().filter(a => a.playState === 'running').length;
    const heldWhileHidden = ran === 0;
    Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise(r => requestAnimationFrame(() => r()));
    return { heldWhileHidden, ranAfterShow: ran === 1, runningWhileHidden };
  });
  check('hidden window holds frame callbacks and runs them once shown', frames.heldWhileHidden && frames.ranAfterShow, JSON.stringify(frames));
  check('hidden window stops every running animation', frames.runningWhileHidden === 0, JSON.stringify(frames));

  /* 3) bounty switch: off freezes the countdown, on resumes it from the same point */
  const rewards = await page.evaluate(async () => {
    const now = Date.now();
    DB.rewards = [{ id: 'r25', title: 'تست', note: '', frequency: 'weekly', customValue: 1, customUnit: 'hours', createdAt: now, cycleStartedAt: now, nextAt: now + 3600e3, lastClaimedAt: null, claims: 0, notifiedFor: 0 }];
    save(); renderRewards(); renderDashboardRewards();
    setRewardsEnabled(false);
    const offText = document.getElementById('rewardList').textContent.includes('خاموش');
    const frozenAt = DB.rewards[0].nextAt;
    await new Promise(r => setTimeout(r, 1100));
    const stillFrozen = DB.rewards[0].nextAt === frozenAt;
    const pausedSet = !!DB.rewards[0].pausedAt;
    setRewardsEnabled(true);
    const shift = DB.rewards[0].nextAt - frozenAt;
    return { offText, stillFrozen, pausedSet, shiftOk: shift >= 1000, resumed: DB.rewards[0].pausedAt === null && DB.rewardsEnabled === true };
  });
  check('bounty off: countdown frozen, notice shown', rewards.offText && rewards.stillFrozen && rewards.pausedSet, JSON.stringify(rewards));
  check('bounty on: countdown resumes from the same remaining time', rewards.shiftOk && rewards.resumed, JSON.stringify(rewards));

  /* 4) event sub-blocks: add, drag, resize, edit, delete, no overlap, mind map and undo */
  const subs = await page.evaluate(async () => {
    DB.events = (DB.events || []).concat([{ id: 'ev25', title: 'بلوک آزمایشی', startMin: 600, endMin: 720, days: [0], reminder: 0 }]);
    save();
    onEventBlockClick('ev25', 0, 0);
    const open = document.getElementById('eventActionModalBg').classList.contains('open');
    const mm = !!document.querySelector('#lpMindMap svg.lp25-mm circle.lp25-mm-dot');
    const add = (t, d) => { document.getElementById('lpSubTitle').value = t; document.getElementById('lpSubDur').value = String(d); lpSubSave(); };
    add('جلسه‌ی یک', 30);
    add('جلسه‌ی دو', 45);
    const ev = DB.events.find(e => e.id === 'ev25');
    const byName = n => ev.subs.find(s => s.title === n);
    const blockOf = id => document.querySelector('#lpEventSubs [data-sub-id="' + id + '"]');
    const rows = document.querySelectorAll('#lpEventSubs .lp26-sub').length;
    const laidOut = (() => { const a = byName('جلسه‌ی یک'), b = byName('جلسه‌ی دو'); return a.off === 0 && b.off === 30; })();
    const pointer = (el, type, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientY: y, button: 0, pointerId: 7 }));
    const drag = (el, dy) => { pointer(el, 'pointerdown', 300); pointer(el, 'pointermove', 300 + dy); pointer(el, 'pointerup', 300 + dy); };
    /* drag the second block down 21 px: at the calendar scale (52 px per hour) that is 24 min, snapped to 25 */
    const second = byName('جلسه‌ی دو');
    drag(blockOf(second.id), 21);
    const moved = byName('جلسه‌ی دو').off;
    /* drag the first block's bottom edge 21 px longer: 30 -> 55 (the room ends where the moved block starts) */
    const first = byName('جلسه‌ی یک');
    const grip = blockOf(first.id).querySelector('.lp26-sub-grip');
    drag(grip, 21);
    const resized = byName('جلسه‌ی یک').dur;
    /* a drag that would overlap the block below is clamped, never overlapped */
    drag(blockOf(first.id), 200);
    const noOverlap = byName('جلسه‌ی یک').off + byName('جلسه‌ی یک').dur <= byName('جلسه‌ی دو').off;
    /* a real drag is followed by the click that ends it: that one is swallowed (by design) */
    blockOf(second.id).click();
    /* the next tap is a real tap: the form fills with the block; save renames it */
    await new Promise(r => setTimeout(r, 450));
    blockOf(second.id).click();
    const editing = document.getElementById('lpSubForm').dataset.edit === second.id && document.getElementById('lpSubTitle').value === 'جلسه‌ی دو';
    document.getElementById('lpSubTitle').value = 'جلسه‌ی دوم';
    lpSubSave();
    const renamed = (byName('جلسه‌ی دوم') || {}).title === 'جلسه‌ی دوم';
    /* the keyboard moves a block too */
    const kbId = byName('جلسه‌ی دوم').id;
    blockOf(kbId).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const kbMoved = byName('جلسه‌ی دوم').off;
    /* delete from the edit form */
    await new Promise(r => setTimeout(r, 450));
    blockOf(kbId).click();
    const delBtnShown = getComputedStyle(document.getElementById('lpSubDelBtn')).display !== 'none';
    lpSubDelete();
    const afterDelete = ev.subs.length;
    return { open, mm, rows, laidOut, moved, resized, noOverlap, editing, renamed, kbMoved, delBtnShown, afterDelete, n: 2 };
  });
  check('an event opens with its mind map and the sub-block track', subs.open && subs.mm && subs.rows === 2, JSON.stringify(subs));
  check('sub-blocks are laid out in the calendar\'s own block shape (2 blocks)', subs.laidOut, JSON.stringify(subs));
  check('dragging a sub-block changes its hours (snapped to 5 minutes)', subs.moved === 55, JSON.stringify(subs));
  check('dragging the bottom edge changes the length, and blocks never overlap', subs.resized === 55 && subs.noOverlap, JSON.stringify(subs));
  check('clicking a sub-block opens its edit form; saving renames it', subs.editing && subs.renamed, JSON.stringify(subs));
  check('the keyboard moves a sub-block 5 minutes', subs.kbMoved > subs.moved, JSON.stringify(subs));
  check('delete is available in the edit form and removes the block', subs.delBtnShown && subs.afterDelete === 1, JSON.stringify(subs));

  /* 5) the log keeps the last 15 minutes, with an undo where possible */
  const logState = await page.evaluate(async () => {
    const rows = document.querySelectorAll('#lpActionLog .lp25-log-row').length;
    const undoable = document.querySelectorAll('#lpActionLog [data-lp25-undo]').length;
    const before = DB.events.find(e => e.id === 'ev25').subs.length;
    const btn = document.querySelector('#lpActionLog [data-lp25-undo]');
    if (btn) btn.click();
    await new Promise(r => setTimeout(r, 60));
    const after = (DB.events.find(e => e.id === 'ev25') || { subs: [] }).subs.length;
    return { rows, undoable, before, after };
  });
  check('the log lists recent actions with an undo', logState.rows > 0 && logState.undoable > 0, JSON.stringify(logState));
  check('the log undo restores the earlier state', logState.after !== logState.before, JSON.stringify(logState));

  /* 6) prime mood exists and the save button sits at the top of the popup */
  const misc = await page.evaluate(() => ({
    prime: MOTIVATION_QUOTES.prime.length >= 60 && !!document.querySelector('[data-mood="prime"]'),
    save: (() => { const b = document.querySelector('#taskModalBg .modal-save'); return !!b && !!b.closest('.modal-back-rail') && b.getAttribute('onclick') === 'saveTask()'; })(),
    editBtnIcon: (() => { const b = document.getElementById('deleteWholeEventBtn'); return !!b && b.classList.contains('lp26-rail-ib') && !!b.closest('.modal-back-rail'); })(),
    noBottomActions: ['eventActionModalBg', 'taskActionModalBg', 'dailyChecklistDetailsModalBg', 'catManagerModalBg', 'notePopModalBg'].every(id => !document.querySelector('#' + id + ' .modal-actions')),
  }));
  check('prime mood (🌌 پرایم) is offered in the mood picker', misc.prime, JSON.stringify(misc));
  check('no action sits at the bottom of the event, task, checklist, category or note popups', misc.noBottomActions, JSON.stringify(misc));
  check('popup save is a round icon at the top of the popup', misc.save, JSON.stringify(misc));
  check('popup edit/delete actions are round icons in the top rail', misc.editBtnIcon, JSON.stringify(misc));

  check('zero JavaScript errors across the v25 flow', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
} catch (err) {
  failures++;
  console.log('❌ v25 flow crashed:', err && err.message);
} finally {
  await browser.close();
  server.close();
}

if (failures) { console.log(`\n${failures} V25 CHECK(S) FAILED`); process.exit(1); }
console.log('\nALL V25 TESTS PASSED');
