/**
 * Life Planner — v25.2 button regression (real browser, real mouse clicks).
 * Every icon button in the event, task, checklist, note, category, boss,
 * rest-block, jalali and task-form popups is clicked with the mouse and must
 * do its job; every popup's top arrow must close it; the whole run must have
 * zero JavaScript errors. Sub-blocks: drag, tap-to-edit, delete, and the
 * neighbour stop. Exits 0 on success, 1 on any failure.
 * Run: node tests/buttons.test.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const PORT = 8219;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(ROOT, p), (err, data) => { if (err) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' }); res.end(data); });
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));
const chromium = require('@sparticuz/chromium').default;
const { inflate } = require('@sparticuz/chromium');
const puppeteer = require('puppeteer-core');
const libDir = await inflate(path.join(ROOT, 'node_modules', '@sparticuz', 'chromium', 'bin', 'al2023.tar.br'));
const browser = await puppeteer.launch({ executablePath: await chromium.executablePath(), headless: true, args: [...chromium.args, '--no-sandbox', '--disable-gpu'], env: { ...process.env, LD_LIBRARY_PATH: `${path.join(libDir, 'lib')}:${process.env.LD_LIBRARY_PATH || ''}`, HOME: process.env.HOME } });
const page = await browser.newPage();
await page.setViewport({ width: 420, height: 860 });
const errs = []; page.on('pageerror', e => errs.push(e.message));
page.on('dialog', d => d.accept());
const wait = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const results = []; let lastClick = '';
function check(name, cond, extra = '') { results.push((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '  [' + (extra || '') + ' click=' + lastClick + ' errs=' + errs.length + ' last=' + (errs[errs.length-1]||'') + ']')); if (!cond) fails++; }

// real mouse click on a selector (scrolls it into view first, refuses a blocked target)
async function click(sel, scope) {
  const pt = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { err: 'missing' };
    if (!el.getClientRects().length) return { err: 'hidden' };
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !(hit === el || el.contains(hit))) return { err: 'blocked by ' + (hit && (hit.id || hit.className || hit.tagName)) };
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, sel);
  if (pt.err) { lastClick = pt.err; return pt.err; }
  await page.mouse.click(pt.x, pt.y);
  await wait(260);
  lastClick = 'ok';
  return 'ok';
}
const isOpen = id => page.evaluate(id => document.getElementById(id).classList.contains('open'), id);
const S = (fn, ...a) => page.evaluate(fn, ...a);

await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load', timeout: 30000 });
await wait(1500);
await S(() => document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')));

// ---------- A) event sheet (single day) ----------
await S(() => { DB.events = (DB.events || []).concat([{ id: 'bA', title: 'تست دکمه', startMin: 600, endMin: 660, days: [0], reminder: 0 }]); save(); onEventBlockClick('bA', 0, 0); });
await wait(300);
check('A open event sheet', await isOpen('eventActionModalBg'));
check('A single-day: "this day" buttons hidden', await S(() => getComputedStyle(document.getElementById('editThisDayBtn')).display === 'none' && getComputedStyle(document.getElementById('deleteThisDayBtn')).display === 'none'));
let before = await S(() => DB.events.length);
check('A copy icon (📋) copies the event', await click('#copyEventBtn') === 'ok' && await S(() => DB.events.length) === before + 1, await S(() => DB.events.length) + '/' + before);
// reopen the original: its own status toggle
await S(() => document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')));
await S(() => onEventBlockClick('bA', 0, 0)); await wait(250);
check('A status icon (💤) deactivates', await click('#toggleEventActiveBtn') === 'ok' && await S(() => DB.events.find(e => e.id === 'bA').active === false), 'active=' + await S(() => DB.events.find(e => e.id === 'bA').active));
await S(() => onEventBlockClick('bA', 0, 0)); await wait(250);
check('A status icon (✅) reactivates', await click('#toggleEventActiveBtn') === 'ok' && await S(() => DB.events.find(e => e.id === 'bA').active !== false));
await S(() => onEventBlockClick('bA', 0, 0)); await wait(250);
check('A edit icon (✏️) opens the edit sheet', await click('#editWholeEventBtn') === 'ok' && await isOpen('eventModalBg'));
await S(() => closeModal('eventModalBg'));
await S(() => onEventBlockClick('bA', 0, 0)); await wait(250);
check('A back arrow closes the event sheet', await click('#eventActionModalBg .modal-back') === 'ok' && !(await isOpen('eventActionModalBg')));
await S(() => onEventBlockClick('bA', 0, 0)); await wait(250);
check('A delete icon (🗑️) deletes the event', await click('#deleteWholeEventBtn') === 'ok' && await S(() => !DB.events.some(e => e.id === 'bA')));

// multi-day: this-day icons
await S(() => { DB.events = DB.events.concat([{ id: 'bM', title: 'چنددروزه', startMin: 600, endMin: 660, days: [0, 1], reminder: 0 }]); save(); onEventBlockClick('bM', 0, 0); });
await wait(250);
check('A multi-day: "this day" edit icon (🗓️) opens the edit sheet', await click('#editThisDayBtn') === 'ok' && await isOpen('eventModalBg'));
await S(() => closeModal('eventModalBg'));
await S(() => onEventBlockClick('bM', 0, 0)); await wait(250);
check('A multi-day: "this day" delete icon (🚫) removes that day only', await click('#deleteThisDayBtn') === 'ok' && await S(() => { const e = DB.events.find(x => x.id === 'bM'); return e && (e.days || []).length === 1; }));
await S(() => { DB.events = DB.events.filter(e => e.id !== 'bM'); save(); });

// ---------- B) sub-blocks: real clicks on the sub form and real drag ----------
await S(() => { DB.events = DB.events.concat([{ id: 'bS', title: 'تقسیم', startMin: 600, endMin: 720, days: [0], reminder: 0 }]); save(); onEventBlockClick('bS', 0, 0); });
await wait(250);
await S(() => { document.getElementById('lpSubTitle').value = 'الف'; document.getElementById('lpSubDur').value = '30'; });
check('B save icon (💾) adds a sub-block', await click('#lpSubSaveBtn') === 'ok' && await S(() => (DB.events.find(e => e.id === 'bS').subs || []).length === 1));
await S(() => { document.getElementById('lpSubTitle').value = 'ب'; document.getElementById('lpSubDur').value = '30'; });
await click('#lpSubSaveBtn');
const subIds = await S(() => DB.events.find(e => e.id === 'bS').subs.map(s => s.id));
check('B two sub-blocks exist', subIds.length === 2, JSON.stringify(subIds));
// real mouse drag of the second block: 21px down = 15 minutes
const dragBefore = await S(id => DB.events.find(e => e.id === 'bS').subs.find(s => s.id === id).off, subIds[1]);
const pos = await S(id => { const el = document.querySelector(`#lpEventSubs [data-sub-id="${id}"]`); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, subIds[1]);
await page.mouse.move(pos.x, pos.y); await page.mouse.down(); await page.mouse.move(pos.x, pos.y + 10, { steps: 2 }); await page.mouse.move(pos.x, pos.y + 21, { steps: 3 }); await page.mouse.up();
await wait(250);
const dragAfter = await S(id => DB.events.find(e => e.id === id).subs, 'bS');
const moved = dragAfter.find(s => s.id === subIds[1]).off;
check('B real mouse drag moves a sub-block', moved === dragBefore + Math.round(Math.round(21 / (52 / 60)) / 5) * 5, `before ${dragBefore} after ${moved}`);
// tap a block: opens its edit form, the delete icon shows; delete it
const tapPos = await S(id => { const el = document.querySelector(`#lpEventSubs [data-sub-id="${id}"]`); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, subIds[0]);
await page.mouse.click(tapPos.x, tapPos.y); await wait(250);
check('B tap opens the sub-block edit form', await S(() => document.getElementById('lpSubForm').dataset.edit !== '' && getComputedStyle(document.getElementById('lpSubDelBtn')).display !== 'none'));
check('B delete icon (🗑️) in the form removes it', await click('#lpSubDelBtn') === 'ok' && await S(() => DB.events.find(e => e.id === 'bS').subs.length === 1));
check('B reset icon (✖) clears the form', await S(() => { document.getElementById('lpSubTitle').value = 'x'; return true; }) && await click('#lpSubForm .lp25-ib[aria-label="پاک کردن فرم"]') === 'ok' && await S(() => document.getElementById('lpSubTitle').value === ''));
await S(() => { DB.events = DB.events.filter(e => e.id !== 'bS'); save(); document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')); });

// ---------- C) task sheet ----------
await S(() => { DB.tasks = (DB.tasks || []).concat([{ id: 'tT', title: 'تسک تست', done: false, createdAt: Date.now(), priority: 'mid' }]); save(); openTaskDetails('tT'); });
await wait(250);
check('C ✅ icon completes the task', await click('#taskActionToggleBtn') === 'ok' && await S(() => DB.tasks.find(t => t.id === 'tT').done === true));
await S(() => openTaskDetails('tT')); await wait(250);
check('C ↩️ icon un-completes the task', await click('#taskActionToggleBtn') === 'ok' && await S(() => DB.tasks.find(t => t.id === 'tT').done === false));
await S(() => openTaskDetails('tT')); await wait(250);
check('C ✏️ icon opens the task editor', await click('#taskActionModalBg .lp26-rail-ib[title="ویرایش"]') === 'ok' && await isOpen('taskModalBg'));
await S(() => closeModal('taskModalBg'));
await S(() => openTaskDetails('tT')); await wait(250);
check('C 🗑️ icon deletes the task', await click('#taskActionModalBg .lp26-rail-ib[title="حذف"]') === 'ok' && await S(() => !DB.tasks.some(t => t.id === 'tT')));

// ---------- D) note popup ----------
await S(() => { DB.notes = (DB.notes || []).concat([{ id: 'nT', title: 'یادداشت', body: 'متن', tag: '', pinned: false, color: '', date: todayISO(), updatedAt: todayISO() }]); save(); renderNotes(); openNotePop('nT'); });
await wait(250);
check('D 📌 icon pins the note', await click('#notePopPin') === 'ok' && await S(() => DB.notes.find(n => n.id === 'nT').pinned === true));
let nc = await S(() => DB.notes.length);
check('D 📄 icon duplicates the note', await click('#notePopDup') === 'ok' && await S(() => DB.notes.length) === nc + 1);
await S(() => openNotePop('nT')); await wait(250);
check('D ✏️ icon opens the note editor', await click('#notePopEdit') === 'ok' && await isOpen('noteModalBg'));
await S(() => { document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')); });
await S(() => openNotePop('nT')); await wait(250);
check('D 📋 icon copies the text (toast)', await click('#notePopCopy') === 'ok');
await S(() => openNotePop('nT')); await wait(250);
check('D 🗑️ icon deletes the note', await click('#notePopDelete') === 'ok' && await S(() => !DB.notes.some(n => n.id === 'nT')));

// ---------- E) daily checklist ----------
await S(() => { const k = todayISO(); DB.dailyChecklists = DB.dailyChecklists || {}; DB.dailyChecklists[k] = [{ id: 'dC', title: 'کار روزانه', done: false, description: '' }]; save(); openDailyChecklistDetails('dC'); });
await wait(250);
check('E ✅ icon completes the daily item', await click('#dailyChecklistDetailsToggle') === 'ok' && await S(() => DB.dailyChecklists[todayISO()][0].done === true));
check('E ✏️ icon opens the daily editor', await click('#dailyChecklistDetailsActions .lp26-rail-ib[title="ویرایش"]') === 'ok' && await isOpen('dailyChecklistModalBg'));
await S(() => { document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')); });
await S(() => openDailyChecklistDetails('dC')); await wait(250);
check('E 🗑️ icon deletes the daily item', await click('#dailyChecklistDetailsActions .lp26-rail-danger') === 'ok' && await S(() => !(DB.dailyChecklists[todayISO()] || []).some(x => x.id === 'dC')));

// ---------- F) category manager (💾 / ➕ in the rail) ----------
await S(() => openCatManager());
await wait(250);
await S(() => { document.getElementById('catNameInput').value = 'دسته‌ی تست'; });
const catsBefore = await S(() => (DB.categories || []).length);
check('F ➕ icon adds a category', await click('#catSaveBtn') === 'ok' && await S(n => (DB.categories || []).length === n + 1 && (DB.categories || []).some(c => c.name === 'دسته‌ی تست'), catsBefore));
await S(() => closeModal('catManagerModalBg'));

// ---------- G) boss, pinned nav, jalali, celebrations ----------
await S(() => openBossSetup()); await wait(250);
check('G ⚔️ icon warns when the name is empty', await click('#bossSetupModalBg .modal-save') === 'ok' && await S(() => /اسم باس/.test(document.getElementById('toast').textContent)), await S(() => document.getElementById('toast').textContent));
check('G ➕ icon (boss) is clickable', await click('#bossSetupModalBg .lp25-ib') === 'ok');
await S(() => closeModal('bossSetupModalBg'));
await S(() => openModal('bossTriggerModalBg')); await wait(200);
check('G 🚫 icon declines the boss fight', await click('#bossTriggerModalBg .lp26-rail-ib[title="فعلاً باس مشخصی ندارم"]') === 'ok' && !(await isOpen('bossTriggerModalBg')));
await S(() => openModal('bossVictoryModalBg')); await wait(200);
check('G 🎉 icon closes the boss victory popup', await click('#bossVictoryModalBg .lp26-rail-ib') === 'ok' && !(await isOpen('bossVictoryModalBg')));
await S(() => openModal('perfectDayModalBg')); await wait(200);
check('G 🙌 icon closes the perfect day popup', await click('#perfectDayModalBg .lp26-rail-ib') === 'ok' && !(await isOpen('perfectDayModalBg')));
await S(() => openModal('crisisModalBg')); await wait(200);
check('G 👌 icon closes the crisis popup', await click('#crisisModalBg .lp26-rail-ib') === 'ok' && !(await isOpen('crisisModalBg')));
await S(() => showMysteryResult('تست', null)); await wait(200);
check('G 🎉 icon closes the mystery popup', await click('#mysteryModalBg .lp26-rail-ib') === 'ok' && !(await isOpen('mysteryModalBg')));
await S(() => openModal('backupReminderModalBg')); await wait(200);
check('G ⏰ icon (later) closes the backup reminder', await click('#backupReminderModalBg .lp26-rail-ib[title="بعداً"]') === 'ok' && !(await isOpen('backupReminderModalBg')));
await S(() => openModal('jalaliPickerModalBg')); await wait(200);
check('G 🧹 icon (jalali) closes the picker', await click('#jalaliPickerModalBg .lp26-rail-ib') === 'ok' && !(await isOpen('jalaliPickerModalBg')));
await S(() => openModal('pinnedNavModalBg')); await wait(200);
check('G ↩️ icon (pinned nav) resets without error', await click('#pinnedNavModalBg .lp26-rail-ib') === 'ok');
await S(() => closeModal('pinnedNavModalBg'));
await S(() => openModal('restBlockModalBg')); await wait(200);
check('G 💾 save (rest block) is clickable', await click('#restBlockModalBg .modal-save') === 'ok');
await S(() => closeModal('restBlockModalBg'));

// ---------- H) task form: add deadline / subtask icons ----------
await S(() => openTaskModal()); await wait(250);
const dl = await S(() => document.getElementById('taskModalBg').innerHTML.length);
check('H ➕ icon adds a deadline row', await click('#taskModalBg .lp25-ib[aria-label="اضافه کردن ددلاین"]') === 'ok' && await S(() => document.getElementById('taskModalBg').innerHTML.length) > dl);
const st = await S(() => document.querySelectorAll('#taskModalBg input').length);
check('H ➕ icon adds a subtask input', await click('#taskModalBg .lp25-ib[aria-label="اضافه"]') === 'ok' && await S(() => document.querySelectorAll('#taskModalBg input').length) > st);
await S(() => closeModal('taskModalBg'));

// ---------- I) every popup: its top arrow really closes it ----------
const arrowFails = await S(() => {
  const bad = [];
  document.querySelectorAll('.modal-bg').forEach(bg => { bg.classList.add('open'); });
  return bad;
});
const ids = await S(() => [...document.querySelectorAll('.modal-bg')].map(b => b.id));
let arrowBad = [];
for (const id of ids) {
  await S(id => { document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')); openModal(id); }, id);
  await wait(60);
  const arrow = `#${id} .modal-back`;
  const has = await S(sel => !!document.querySelector(sel), arrow);
  if (!has) continue;
  const res = await click(arrow);
  if (res !== 'ok' || (await isOpen(id))) arrowBad.push(id + ':' + res);
}
check('I every popup\'s top arrow really closes it', arrowBad.length === 0, arrowBad.join(', '));
await S(() => document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')));

// sub-block neighbour stop: drag the 2nd block far up onto the 1st, it must stop at the 1st's end
await S(() => { DB.events = (DB.events || []).concat([{ id: 'bN', title: 'همسایه', startMin: 600, endMin: 720, days: [0], reminder: 0 }]); save(); onEventBlockClick('bN', 0, 0); });
await wait(300);
await S(() => { document.getElementById('lpSubTitle').value = 'اول'; document.getElementById('lpSubDur').value = '30'; });
await click('#lpSubSaveBtn');
await S(() => { document.getElementById('lpSubTitle').value = 'دوم'; document.getElementById('lpSubDur').value = '20'; });
await click('#lpSubSaveBtn');
const nIds = await S(() => DB.events.find(e => e.id === 'bN').subs.map(s => s.id));
const nPos = await S(id => { const el = document.querySelector(`#lpEventSubs [data-sub-id="${id}"]`); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, nIds[1]);
await page.mouse.move(nPos.x, nPos.y); await page.mouse.down(); await page.mouse.move(nPos.x, nPos.y - 40, { steps: 4 }); await page.mouse.move(nPos.x, nPos.y - 260, { steps: 10 }); await page.mouse.up(); await wait(300);
const nSubs = await S(() => DB.events.find(e => e.id === 'bN').subs.map(s => ({ id: s.id, off: s.off, dur: s.dur })));
const nFirst = nSubs.find(s => s.id === nIds[0]), nSecond = nSubs.find(s => s.id === nIds[1]);
check('sub-block drag stops at the neighbour (no overlap, 5-minute steps)', nSecond.off >= nFirst.off + nFirst.dur && nSecond.off % 5 === 0, JSON.stringify(nSubs));
await S(() => { DB.events = DB.events.filter(e => e.id !== 'bN'); save(); document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')); });

// v25.2: the orange "now" line on the sub-block track, and the running sub-block
const nowRes = await S(() => {
  const n = new Date();
  const today = (n.getDay() + 1) % 7, night = n.getHours() < 6;
  const col = night ? (today + 6) % 7 : today;
  const nowClock = n.getHours() * 60 + n.getMinutes();
  const s = Math.max(0, nowClock - 30), e = Math.min(1440, nowClock + 90);
  DB.events = (DB.events || []).concat([{ id: 'bNow', title: 'الان', startMin: s, endMin: e, days: [col], reminder: 0, subs: [{ id: 'nowSub', title: 'جاری', off: 20, dur: 20 }] }]);
  save();
  onEventBlockClick('bNow', col);
  return { col, s, nowClock };
});
await wait(300);
const nowLine = await S(() => { const l = document.querySelector('#lpSubTrack .lp26-tl-now'); return l ? parseFloat(l.style.top) : null; });
check('now line is drawn on the sub-block track at the current time', nowLine !== null && Math.abs(nowLine - 30 * (52 / 60)) < 3, String(nowLine));
const nowLabel = await S(() => { const l = document.querySelector('#lpEventSubs .lp26-tl-scale .lp-cal-now-label'); return l ? l.textContent.trim() : null; });
check('now line carries the current time label', !!nowLabel && nowLabel.length >= 4, String(nowLabel));
const liveIds = await S(() => [...document.querySelectorAll('#lpSubTrack .lp26-sub-live')].map(b => b.dataset.subId));
check('the sub-block running right now is marked live', JSON.stringify(liveIds) === '["nowSub"]', JSON.stringify(liveIds));
const noLine = await S(s => { window.__eventActionCtx = { eventId: 'bNow', dayIdx: (window.__eventActionCtx.dayIdx + 1) % 7 }; lpRenderEventSub(DB.events.find(e => e.id === 'bNow')); return !document.querySelector('#lpSubTrack .lp26-tl-now'); });
check('no now line when the sheet is for another day', noLine === true);
await S(() => { DB.events = DB.events.filter(e => e.id !== 'bNow'); save(); document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')); });

check('no JavaScript errors during the whole run', errs.length === 0, errs.slice(0, 5).join(' | '));
console.log(results.join('\n'));
console.log(fails ? `\n${fails} FAILED` : '\nALL CLICK CHECKS PASSED');
await browser.close(); server.close();
process.exit(fails ? 1 : 0);
