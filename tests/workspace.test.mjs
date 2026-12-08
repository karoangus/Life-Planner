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
    if (width >= 1080) {
      assert.ok(layout.viewWidth <= 1121, `content width at ${width}`);
      assert.ok(layout.viewRight <= layout.drawerLeft + 1, `navigation overlap at ${width}`);
    }
    if (width === 1280) assert.equal(layout.columns, 1, 'laptop dashboard fits in one column');
    console.log(`✅ responsive workspace at ${width}px`);
  }
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.ok(sw.includes('./fonts/Vazirmatn-Variable.woff2') && sw.includes('css/workspace.css'));
  console.log('✅ font and workspace styles are in the offline shell');
} finally {
  if (browser) await browser.close();
  server.close();
}
