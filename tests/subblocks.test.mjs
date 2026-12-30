/**
 * Life Planner — v25.2 sub-blocks (real browser, real mouse).
 * 1) A sub-block has the same shape as a calendar block of the same length:
 *    height, corner radius, border, padding and inset.
 * 2) A sub-block dragged over another one lands on the nearest free place of
 *    the same length, so the blocks can be arranged (passing each other).
 * 3) When there is no room anywhere, the block stays where it was.
 * Exits 0 on success, 1 on any failure. Run: node tests/subblocks.test.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const PORT = 8221;
let failures = 0;
function check(name, cond, extra = '') {
  const ok = !!cond;
  console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : '  ' + extra}`);
  if (!ok) failures++;
}
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const file = path.join(ROOT, p);
  fs.readFile(file, (err, data) => { if (err) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }); res.end(data); });
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));
const chromium = require('@sparticuz/chromium').default;
const { inflate } = require('@sparticuz/chromium');
const puppeteer = require('puppeteer-core');
const packageDir = path.dirname(path.dirname(fileURLToPath(import.meta.resolve('@sparticuz/chromium'))));
const libDir = await inflate(path.join(packageDir, 'bin', 'al2023.tar.br'));
const browser = await puppeteer.launch({
  executablePath: await chromium.executablePath(), headless: true,
  args: [...chromium.args, '--no-sandbox', '--disable-gpu'],
  env: { ...process.env, LD_LIBRARY_PATH: `${path.join(libDir, 'lib')}:${process.env.LD_LIBRARY_PATH || ''}`, HOME: process.env.HOME },
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(e.message));
const wait = ms => new Promise(r => setTimeout(r, ms));
const subAt = id => page.evaluate(id => {
  const el = document.querySelector(`#lpEventSubs [data-sub-id="${id}"]`);
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}, id);
const subsOfDg = () => page.evaluate(() => DB.events.find(e => e.id === 'dg').subs.map(s => ({ id: s.id, off: s.off, dur: s.dur })));

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load', timeout: 30000 });
  await wait(1200);

  /* 1) shape: the calendar block and the sub-block of the same length match */
  const today = (new Date().getDay() + 1) % 7;
  await page.evaluate((today) => {
    DB.events = (DB.events || []).filter(e => !String(e.id).startsWith('shape'));
    [10, 20, 30, 60].forEach((d, i) => DB.events.push({ id: 'shape' + d, title: 'شکل' + d, startMin: 8 * 60 + i * 120, endMin: 8 * 60 + i * 120 + d, days: [today], reminder: 0 }));
    DB.events.push({ id: 'shapeHost', title: 'میزبان', startMin: 14 * 60, endMin: 18 * 60, days: [today], reminder: 0,
      subs: [10, 20, 30, 60].map((d, i) => ({ id: 'sh' + d, title: 'ز' + d, off: i * 60, dur: d })) });
    save(); showView('calendar');
  }, today);
  await wait(800);
  const shape = (sel) => ({ h: Math.round(sel.getBoundingClientRect().height), rad: getComputedStyle(sel).borderRadius, bw: getComputedStyle(sel).borderWidth, pad: getComputedStyle(sel).padding, inset: getComputedStyle(sel).left });
  const mainShapes = await page.evaluate(() => Object.fromEntries([10, 20, 30, 60].map(d => [d, (() => {
    const el = [...document.querySelectorAll('#weekGrid .ev-block')].find(b => b.querySelector('.ev-title')?.textContent.trim() === 'شکل' + d);
    return el ? { h: Math.round(el.getBoundingClientRect().height), rad: getComputedStyle(el).borderRadius, bw: getComputedStyle(el).borderWidth, pad: getComputedStyle(el).padding, inset: getComputedStyle(el).left } : null;
  })()])));
  await page.evaluate(() => onEventBlockClick('shapeHost', 0, 0));
  await wait(500);
  const subShapes = await page.evaluate(() => Object.fromEntries([10, 20, 30, 60].map(d => [d, (() => {
    const el = [...document.querySelectorAll('#lpSubTrack .lp26-sub')].find(b => b.querySelector('.ev-title')?.textContent.trim() === 'ز' + d);
    return el ? { h: Math.round(el.getBoundingClientRect().height), rad: getComputedStyle(el).borderRadius, bw: getComputedStyle(el).borderWidth, pad: getComputedStyle(el).padding, inset: getComputedStyle(el).left } : null;
  })()])));
  for (const d of [10, 20, 30, 60]) {
    const m = mainShapes[d], s = subShapes[d];
    check(`a ${d}-minute sub-block has the same shape as a calendar block`, !!m && !!s && JSON.stringify(m) === JSON.stringify(s), JSON.stringify({ m, s }));
  }
  await page.evaluate(() => { document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')); });

  /* 2) + 3) on an event of 120 minutes with two blocks: 0–30 and 30–60 */
  await page.evaluate(() => {
    DB.events = (DB.events || []).concat([{ id: 'dg', title: 'تقسیم', startMin: 600, endMin: 720, days: [0], reminder: 0, subs: [
      { id: 'a1', title: 'یک', off: 0, dur: 30 }, { id: 'a2', title: 'دو', off: 30, dur: 30 }] }]);
    save(); onEventBlockClick('dg', 0, 0);
  });
  await wait(500);
  let p = await subAt('a1');
  await page.mouse.move(p.x, p.y); await page.mouse.down();
  await page.mouse.move(p.x, p.y + 20, { steps: 3 });
  await page.mouse.move(p.x, p.y + 40, { steps: 4 });
  await page.mouse.up(); await wait(300);
  let subs = await subsOfDg();
  const a1 = subs.find(s => s.id === 'a1'), a2 = subs.find(s => s.id === 'a2');
  check('a block dragged over another one passes it and lands on the nearest free place', a1.off === 60 && a2.off === 30, JSON.stringify(subs));
  check('the landed block keeps its length', a1.dur === 30, JSON.stringify(subs));

  /* 3) no room anywhere: a 60-minute event with two full blocks cannot move one anywhere */
  await page.evaluate(() => {
    const ev = DB.events.find(e => e.id === 'dg');
    ev.endMin = ev.startMin + 60; ev.subs = [{ id: 'b1', title: 'الف', off: 0, dur: 30 }, { id: 'b2', title: 'ب', off: 30, dur: 30 }];
    save(); onEventBlockClick('dg', 0, 0);
  });
  await wait(500);
  p = await subAt('b1');
  await page.mouse.move(p.x, p.y); await page.mouse.down();
  await page.mouse.move(p.x, p.y + 10, { steps: 2 });
  await page.mouse.move(p.x, p.y + 25, { steps: 3 });
  await page.mouse.up(); await wait(300);
  subs = await subsOfDg();
  check('with no room, the block stays where it was', subs.find(s => s.id === 'b1').off === 0 && subs.find(s => s.id === 'b2').off === 30, JSON.stringify(subs));

  await page.evaluate(() => { DB.events = DB.events.filter(e => !['dg', 'shapeHost'].includes(e.id) && !String(e.id).startsWith('shape')); save(); document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')); });
  check('zero JavaScript errors in the sub-block run', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
} catch (err) {
  failures++;
  console.log('❌ sub-block run crashed:', err && err.message);
} finally {
  await browser.close();
  server.close();
}
if (failures) { console.log(`\n${failures} SUB-BLOCK CHECK(S) FAILED`); process.exit(1); }
console.log('\nALL SUB-BLOCK TESTS PASSED');
process.exit(0);
