/**
 * Life Planner — v25.2 tray / minimised sleep (real browser).
 * While the window is hidden: plain timers and requestAnimationFrame loops
 * stop, keep-alive timers (reminders, Pomodoro, rewards, update checks)
 * keep running, CSS and SVG animations pause. On show everything resumes.
 * Exits 0 on success, 1 on any failure. Run: node tests/tray-sleep.test.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const PORT = 8220;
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
await page.setViewport({ width: 420, height: 860 });
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(e.message));
const wait = ms => new Promise(r => setTimeout(r, ms));
const setHidden = h => page.evaluate(h => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => h ? 'hidden' : 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
}, h);
const counts = () => page.evaluate(() => ({ plain: window.__plain, keep: window.__keep, raf: window.__raf }));

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load', timeout: 30000 });
  await wait(1200);
  await page.evaluate(() => {
    window.__plain = 0; window.__keep = 0; window.__raf = 0;
    setInterval(() => { window.__plain++; }, 100);
    setInterval(window.lpKeepAlive(() => { window.__keep++; }), 100);
    const loop = () => { window.__raf++; requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    const d = document.createElement('div'); d.id = '__probe';
    d.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px;animation:spin 1s linear infinite';
    document.body.appendChild(d);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.id = '__svg';
    svg.setAttribute('width', '10'); svg.setAttribute('height', '10');
    svg.innerHTML = '<circle r="2" cx="0" cy="0"><animateMotion dur="6s" repeatCount="indefinite" path="M0,0 L20,0"/></circle>';
    document.body.appendChild(svg);
  });
  await wait(600);
  check('the probes run while the window is visible', (await counts()).plain > 0 && (await counts()).raf > 0);

  await setHidden(true);
  await wait(200);
  const s0 = await counts();
  const state = await page.evaluate(() => ({
    cls: document.documentElement.classList.contains('lp-tray-sleep'),
    flag: window.lpTraySleeping === true,
    runningAnims: document.getAnimations().filter(a => a.playState === 'running').length,
    svgPaused: document.getElementById('__svg').animationsPaused(),
  }));
  await wait(1200);
  const s1 = await counts();
  check('hidden: the tray class and flag are set', state.cls && state.flag, JSON.stringify(state));
  check('hidden: plain timers stop', s1.plain === s0.plain, `${s0.plain} -> ${s1.plain}`);
  check('hidden: requestAnimationFrame loops are held', s1.raf === s0.raf, `${s0.raf} -> ${s1.raf}`);
  check('hidden: keep-alive timers keep running', s1.keep > s0.keep, `${s0.keep} -> ${s1.keep}`);
  check('hidden: CSS animations are paused', state.runningAnims === 0, String(state.runningAnims));
  check('hidden: SVG (SMIL) animations are paused', state.svgPaused === true);

  await setHidden(false);
  await wait(900);
  const after = await counts();
  const svgShown = await page.evaluate(() => ({ cls: document.documentElement.classList.contains('lp-tray-sleep'), svgPaused: document.getElementById('__svg').animationsPaused() }));
  check('shown: everything resumes (timers, rAF)', after.plain > s1.plain && after.raf > s1.raf, JSON.stringify({ s1, after }));
  check('shown: class removed and SVG animation resumed', !svgShown.cls && !svgShown.svgPaused, JSON.stringify(svgShown));
  check('zero JavaScript errors in the tray run', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
} catch (err) {
  failures++;
  console.log('❌ tray run crashed:', err && err.message);
} finally {
  await browser.close();
  server.close();
}
if (failures) { console.log(`\n${failures} TRAY CHECK(S) FAILED`); process.exit(1); }
console.log('\nALL TRAY TESTS PASSED');
process.exit(0);
