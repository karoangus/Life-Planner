/** Responsive workspace and self-hosted font regression checks. */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import chromium, { inflate } from '@sparticuz/chromium';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2'};
const server = http.createServer((req,res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
  if (file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, {'Content-Type': mime[path.extname(file)] || 'application/octet-stream'});
    fs.createReadStream(file).pipe(res);
  } else { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  const packageDir = path.dirname(path.dirname(fileURLToPath(import.meta.resolve('@sparticuz/chromium'))));
  const libDir = await inflate(path.join(packageDir, 'bin', 'al2023.tar.br'));
  browser = await puppeteer.launch({executablePath: await chromium.executablePath(), headless:true,
    args:[...chromium.args, '--no-sandbox', '--disable-gpu'],
    env:{...process.env, LD_LIBRARY_PATH:`${path.join(libDir, 'lib')}:${process.env.LD_LIBRARY_PATH || ''}`}});
  const page = await browser.newPage();
  const cdp = await page.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker', {bypass:true});
  await page.setViewport({width:390, height:800});
  // Do not let the app's update worker trigger a navigation during layout checks.
  await page.evaluateOnNewDocument(() => { navigator.serviceWorker.register = () => Promise.reject(new Error('disabled in test')); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil:'load'});
  for (const width of [390, 1024, 1280, 1920]) {
    await page.setViewport({width, height:800});
    const layout = await page.evaluate(async () => {
      await document.fonts.ready;
      const view = document.querySelector('#view-dashboard').getBoundingClientRect();
      const drawer = document.querySelector('.sheet-drawer').getBoundingClientRect();
      return {font: document.fonts.check('400 16px Vazirmatn'), family: getComputedStyle(document.body).fontFamily,
        viewWidth:view.width, viewRight:view.right, drawerLeft:drawer.left,
        scrollWidth:document.documentElement.scrollWidth, viewport:innerWidth,
        columns:getComputedStyle(document.querySelector('.dash-grid')).gridTemplateColumns.split(' ').length};
    });
    assert.ok(layout.font && layout.family.includes('Vazirmatn'), `font at ${width}`);
    assert.ok(layout.scrollWidth <= layout.viewport, `horizontal overflow at ${width}`);
    if (width >= 768) assert.ok(layout.viewWidth <= 921, `content width at ${width}`);
    if (width >= 1080) {
      assert.ok(layout.viewRight <= layout.drawerLeft + 1, `navigation overlap at ${width}`);
    }
    if (width === 1280) assert.equal(layout.columns, 1, 'laptop dashboard fits in one column');
    console.log(`✅ responsive workspace at ${width}px`);
  }
  // Real event geometry at landscape widths: the grid must not grow with the
  // monitor, while the 52px/hour interaction coordinate system stays intact.
  await page.evaluate(() => {
    DB.events = [{id:'workspace-event', title:'جلسه کاری', days:[1], startMin:600, endMin:660,
      startHour:10, endHour:11, active:true}];
    showView('calendar');
    renderCalendar();
  });
  for (const [width, height] of [[390,844], [844,390], [1024,768], [1280,800], [1920,1080], [2560,1440]]) {
    await page.setViewport({width, height});
    const calendar = await page.evaluate(() => {
      const view = document.querySelector('#view-calendar').getBoundingClientRect();
      const card = document.querySelector('.calendar-card').getBoundingClientRect();
      const block = document.querySelector('[data-event-id="workspace-event"]').getBoundingClientRect();
      const day = document.querySelector('.lp-cal-day').getBoundingClientRect();
      const row = document.querySelector('.lp-cal-hour').getBoundingClientRect();
      return {viewWidth:view.width, cardWidth:card.width, blockWidth:block.width, blockHeight:block.height,
        dayWidth:day.width, hourHeight:row.height, overflow:document.documentElement.scrollWidth > innerWidth};
    });
    assert.ok(!calendar.overflow, `calendar overflow at ${width}`);
    assert.ok(Math.abs(calendar.hourHeight - 52) < 0.1, `hour geometry at ${width}`);
    assert.ok(Math.abs(calendar.blockHeight - 50) < 0.1, `event duration geometry at ${width}`);
    assert.ok(calendar.blockWidth <= calendar.dayWidth, `event fits in day at ${width}`);
    if (width >= 768) {
      assert.ok(calendar.viewWidth <= 761 && calendar.cardWidth <= 761, `compact calendar at ${width}`);
      assert.ok(calendar.blockWidth <= 103, `compact event at ${width}`);
    } else assert.ok(calendar.viewWidth > width * .85, 'mobile uses available width');
    console.log(`✅ calendar event geometry at ${width}×${height}`);
  }
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.ok(sw.includes('./fonts/Vazirmatn-Variable.woff2') && sw.includes('css/workspace.css'));
  console.log('✅ font and workspace styles are in the offline shell');
} finally {
  if (browser) await browser.close();
  server.close();
}
