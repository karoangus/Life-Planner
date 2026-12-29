/** Motivational quotes (1000 unique, 200 per mood) & no-repeat deck tests. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import chromium, { inflate } from '@sparticuz/chromium';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
function ok(label){ passed++; console.log(`✅ ${label}`); }

/* ---------- 1. Quote bank integrity & removal of all legacy quotes ---------- */
const ctx = { globalThis: {}, Math, Array, Set, Uint8Array, Number, Object };
ctx.window = ctx;
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/motivation.js'), 'utf8'), ctx);

const api = ctx.lpMotivation;
/* v25: «پرایم» is the sixth mood. The five original moods keep their 200-card decks;
   prime has its own, smaller, heavy deck (still unique, still zero repeats). */
const expectedMoods = ['strict', 'energize', 'calm', 'focus', 'supportive', 'prime'];
const fiveMoods = expectedMoods.slice(0, 5);
assert.deepEqual(Array.from(api.MOODS), expectedMoods);
assert.ok(api.QUOTES.prime.length >= 60, 'prime needs at least 60 quotes for the boundary guard');

const globalUnique = new Set();
for (const mood of fiveMoods) {
  const list = api.QUOTES[mood];
  assert.ok(Array.isArray(list), `${mood} must be an array`);
  assert.equal(list.length, 200, `${mood} must have exactly 200 quotes`);
  const moodSet = new Set(list.map(q => q.trim()));
  assert.equal(moodSet.size, 200, `${mood} must have 200 unique quotes`);
  for (const q of list) {
    assert.ok(q.length >= 25, `quote too short in ${mood}: ${q}`);
    globalUnique.add(q);
  }
}
assert.equal(globalUnique.size, 1000, 'all 1000 quotes across the five moods must be globally unique');
ok('5 moods × 200 quotes = 1000 globally unique Persian quotes');
{
  const primeSet = new Set(api.QUOTES.prime.map(q => q.trim()));
  assert.equal(primeSet.size, api.QUOTES.prime.length, 'prime quotes must be unique');
  for (const q of primeSet) assert.ok(!globalUnique.has(q), 'prime must not repeat a quote from another mood');
  ok(`prime (پرایم): ${primeSet.size} unique heavy quotes, none shared with other moods`);
}

const legacySnippets = [
  'هیچ‌کس قرار نیست بیاد زندگیت رو برات بسازه. خودت بلند شو و بسازش. ⚡',
  'حوصله داشتن شرط شروع نیست؛ شروع کن، حوصله خودش میاد.',
  'امروز قرار نیست فوق‌العاده باشی؛ فقط قرار نیست تسلیم تنبلی بشی.',
  'گوشی رو بذار کنار. هدفت هنوز همونجاست که گذاشتیش. برو سراغش. 📱❌',
  'تو دنبال یک روز بی‌نقص نیستی؛ دنبال روزیه که شبش بگی «امروز واقعاً تلاش کردم.» 🌙',
  'استراحت واقعی بخشی از مسیر پیشرفته، نه دشمنشه.',
  'اگر امروز فقط یک کار مهم انجام بدی، بذار همون کاری باشه که بیشتر از همه ازش فرار کردی. 😈',
];
const coreJs = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const motivationJs = fs.readFileSync(path.join(ROOT, 'js/motivation.js'), 'utf8');
const langJs = fs.readFileSync(path.join(ROOT, 'js/lang.js'), 'utf8');
for (const oldQ of legacySnippets) {
  assert.ok(!coreJs.includes(oldQ), `legacy quote still in core.js: ${oldQ}`);
  assert.ok(!motivationJs.includes(oldQ), `legacy quote found in motivation.js: ${oldQ}`);
  assert.ok(!langJs.includes(oldQ), `legacy quote still in lang.js: ${oldQ}`);
}
assert.ok(!coreJs.includes('const MOTIVATION_QUOTES'), 'core.js no longer hardcodes MOTIVATION_QUOTES');
ok('all legacy dashboard motivational quotes are completely removed');

/* ---------- 2. Shuffled deck guarantees (0 repeats in 200 + 60-card boundary guard) ---------- */
const store = { mood: 'strict', custom: '' };
for (const mood of fiveMoods) {
  const seenCycle1 = new Set();
  const order1 = [];
  let r = api.getQuoteForDay(store, mood, '2026-12-10');
  assert.equal(r.position, 1);
  assert.equal(r.total, 200);
  seenCycle1.add(r.text);
  order1.push(r.index);

  // Same-day repeated calls must NOT advance the deck
  const repeatSameDay = api.getQuoteForDay(store, mood, '2026-12-10');
  assert.equal(repeatSameDay.text, r.text);
  assert.equal(repeatSameDay.position, 1);
  assert.equal(repeatSameDay.mutated, false);

  for (let step = 2; step <= 200; step++) {
    r = api.nextQuote(store, mood, '2026-12-10');
    assert.equal(r.position, step);
    assert.ok(!seenCycle1.has(r.text), `repeat inside first 200 for ${mood} at step ${step}`);
    seenCycle1.add(r.text);
    order1.push(r.index);
  }
  assert.equal(seenCycle1.size, 200);

  // Crossing into cycle 2: none of the last 60 shown cards may appear in the first 60 of cycle 2
  const tail60 = new Set(order1.slice(-60));
  const seenCycle2 = new Set();
  for (let step = 1; step <= 60; step++) {
    r = api.nextQuote(store, mood, '2026-12-10');
    assert.equal(r.cycle, 2);
    assert.equal(r.position, step);
    assert.ok(!tail60.has(r.index), `boundary repeat in ${mood} at cycle 2 pos ${step}`);
    assert.ok(!seenCycle2.has(r.index), `duplicate in cycle 2 for ${mood}`);
    seenCycle2.add(r.index);
  }
}
ok('every mood delivers all 200 unique quotes with zero repeats and a 60-card cycle-boundary guard');

/* ---------- 3. Independent mood positions, daily auto-advance & corrupt-deck healing ---------- */
const dailyStore = { mood: 'strict', custom: '' };
const d1Strict = api.getQuoteForDay(dailyStore, 'strict', '2026-12-10');
const d1Strict2 = api.nextQuote(dailyStore, 'strict', '2026-12-10');
const d1Strict3 = api.nextQuote(dailyStore, 'strict', '2026-12-10');
assert.equal(d1Strict3.position, 3);

// Switch to calm — starts independently at position 1
const d1Calm = api.getQuoteForDay(dailyStore, 'calm', '2026-12-10');
assert.equal(d1Calm.position, 1);

// Switch back to strict on same day — still at position 3
const d1StrictBack = api.getQuoteForDay(dailyStore, 'strict', '2026-12-10');
assert.equal(d1StrictBack.position, 3);
assert.equal(d1StrictBack.text, d1Strict3.text);

// Next calendar day auto-advances strict from 3 -> 4
const d2Strict = api.getQuoteForDay(dailyStore, 'strict', '2026-12-11');
assert.equal(d2Strict.position, 4);
assert.notEqual(d2Strict.text, d1Strict3.text);
assert.notEqual(d2Strict.text, d1Strict2.text);
assert.notEqual(d2Strict.text, d1Strict.text);

// Corrupt deck auto-heals cleanly
dailyStore.decks.focus = { order: [0, 0, 1], pos: 999, lastDay: '2026-12-10' };
const healed = api.getQuoteForDay(dailyStore, 'focus', '2026-12-10');
assert.equal(healed.position, 1);
assert.equal(healed.total, 200);
assert.ok(api.isValidDeck(dailyStore.decks.focus, 200));
ok('mood decks stay independent, auto-advance on new days, and self-heal corrupt data');

// A legacy deck must retain its visible quote and all remaining old cards.
const oldOrder = Array.from({length: 100}, (_, i) => i);
const oldStore = { mood:'strict', custom:'', decks:{strict:{order:oldOrder.slice(), pos:42, lastDay:'2026-12-10', cycle:1, recent:[40,41]}}};
const migrated = api.getQuoteForDay(oldStore, 'strict', '2026-12-10');
assert.equal(migrated.index, 42);
assert.equal(migrated.mutated, true);
assert.deepEqual(Array.from(oldStore.decks.strict.order.slice(0,100)), oldOrder);
assert.equal(new Set(oldStore.decks.strict.order).size, 200);
assert.equal(api.nextQuote(oldStore, 'strict', '2026-12-10').index, 43);
ok('legacy 100-card decks migrate without losing the current quote or unseen cards');

/* ---------- 4. Asset wiring & offline precache ---------- */
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const swJs = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const ver = JSON.parse(fs.readFileSync(path.join(ROOT, 'app-version.json'), 'utf8')).version;
assert.ok(indexHtml.includes(`js/motivation.js?v=${ver}`), 'index.html loads versioned js/motivation.js');
assert.ok(indexHtml.indexOf(`js/motivation.js?v=${ver}`) < indexHtml.indexOf(`js/core.js?v=${ver}`), 'motivation.js loads before core.js');
assert.ok(swJs.includes('`./js/motivation.js?v=${VERSION}`'), 'sw.js precaches js/motivation.js');
ok('js/motivation.js loads before core.js and is precached by the service worker');

/* ---------- 5. Real browser E2E on the dashboard ---------- */
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.png':'image/png'};
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.resolve(ROOT, '.' + (name === '/' ? '/index.html' : name));
  if (file.startsWith(ROOT + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } else { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

let browser;
try {
  const packageDir = path.dirname(path.dirname(fileURLToPath(import.meta.resolve('@sparticuz/chromium'))));
  const libDir = await inflate(path.join(packageDir, 'bin', 'al2023.tar.br'));
  browser = await puppeteer.launch({
    executablePath: await chromium.executablePath(),
    headless: true,
    args: [...chromium.args, '--no-sandbox', '--disable-gpu'],
    env: { ...process.env, LD_LIBRARY_PATH: `${path.join(libDir, 'lib')}:${process.env.LD_LIBRARY_PATH || ''}` }
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  const cdp = await page.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await page.evaluateOnNewDocument(() => {
    navigator.serviceWorker.register = () => Promise.reject(new Error('disabled in test'));
  });
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });

  const initial = await page.evaluate(() => ({
    text: document.getElementById('motivationText').textContent,
    mood: document.getElementById('motivationCard').dataset.mood,
    icon: document.getElementById('motivationIcon').textContent,
    counterAbsent: !document.getElementById('motivationCounter'),
    inPool: MOTIVATION_QUOTES.energize.includes(document.getElementById('motivationText').textContent),
  }));
  assert.equal(initial.mood, 'energize');
  assert.equal(initial.icon, '⚡');
  assert.ok(initial.counterAbsent);
  assert.ok(initial.inPool);
  ok('dashboard renders initial energize quote with icon and no counter');

  // Switch to strict mood via UI picker and click ↻ 10 times — all distinct strict quotes
  await page.click('.motivation-mood-toggle');
  await page.click('#moodPicker .chip-opt[data-mood="strict"]');
  const strictSeen = new Set();
  const firstStrict = await page.evaluate(() => ({
    text: document.getElementById('motivationText').textContent,
    mood: document.getElementById('motivationCard').dataset.mood,
    icon: document.getElementById('motivationIcon').textContent,
    counterAbsent: !document.getElementById('motivationCounter'),
    inPool: MOTIVATION_QUOTES.strict.includes(document.getElementById('motivationText').textContent),
  }));
  assert.equal(firstStrict.mood, 'strict');
  assert.equal(firstStrict.icon, '🔥');
  assert.ok(firstStrict.counterAbsent);
  assert.ok(firstStrict.inPool);
  strictSeen.add(firstStrict.text);

  for (let i = 2; i <= 10; i++) {
    await page.click('#motivationNextBtn');
    const txt = await page.evaluate(() => document.getElementById('motivationText').textContent);
    assert.ok(api.QUOTES.strict.includes(txt), 'strict quote belongs to strict pool');
    assert.ok(!strictSeen.has(txt), `strict repeat at click ${i}`);
    strictSeen.add(txt);
  }
  assert.equal(await page.$('#motivationCounter'), null);

  // Reloading keeps the exact same strict quote & position (10 / 100)
  const quoteBeforeReload = await page.evaluate(() => document.getElementById('motivationText').textContent);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => {
    const s = document.getElementById('sheetDrawer');
    return !s || s.getBoundingClientRect().top >= window.innerHeight - 2;
  });
  const afterReload = await page.evaluate(() => ({
    text: document.getElementById('motivationText').textContent,
    mood: document.getElementById('motivationCard').dataset.mood,
    counterAbsent: !document.getElementById('motivationCounter'),
  }));
  assert.equal(afterReload.mood, 'strict');
  assert.equal(afterReload.text, quoteBeforeReload);
  assert.ok(afterReload.counterAbsent);
  ok('strict mood switching, next-quote clicks, and reload persistence all work in Chromium');

  // Custom message hides counter/next button and restores deck cleanly on reset
  await page.click('.motivation-mood-toggle');
  await page.click('#moodPicker button');
  await page.type('#dashboardMotivationInput', 'امروز فقط اجرا.');
  await page.click('#motivationCustomBox .btn:not(.ghost)');
  await page.waitForFunction(() => document.getElementById('motivationText').textContent === 'امروز فقط اجرا.');
  const customState = await page.evaluate(() => ({
    text: document.getElementById('motivationText').textContent,
    mood: document.getElementById('motivationCard').dataset.mood,
    icon: document.getElementById('motivationIcon').textContent,
    counterAbsent: !document.getElementById('motivationCounter'),
    nextHidden: document.getElementById('motivationNextBtn').style.display === 'none',
  }));
  assert.equal(customState.text, 'امروز فقط اجرا.');
  assert.equal(customState.mood, 'custom');
  assert.equal(customState.icon, '💬');
  assert.ok(customState.counterAbsent && customState.nextHidden);

  await page.click('.motivation-mood-toggle');
  await page.click('#moodPicker button');
  await page.click('#motivationCustomBox .btn.ghost');
  await page.waitForFunction(() => document.getElementById('motivationCard').dataset.mood === 'strict');
  const restored = await page.evaluate(() => ({
    text: document.getElementById('motivationText').textContent,
    mood: document.getElementById('motivationCard').dataset.mood,
    counterAbsent: !document.getElementById('motivationCounter'),
  }));
  assert.equal(restored.mood, 'strict');
  assert.equal(restored.text, quoteBeforeReload);
  assert.ok(restored.counterAbsent);
  ok('custom message overrides the card cleanly and resets right back to the saved deck slot');

  assert.deepEqual(errors, [], `unexpected browser errors: ${errors.join('; ')}`);
  ok('zero browser JavaScript errors');
  console.log(`\n${passed} MOTIVATION TESTS PASSED`);
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
