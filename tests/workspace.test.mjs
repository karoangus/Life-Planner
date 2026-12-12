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
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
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
  // Use real mouse events: the drawer must not cover its own toggle, reflow
  // the current view, or steal clicks when parked beyond the right edge.
  const dragMouse = async (x,y,dx,dy,button='left',steps=4) => {
    await page.mouse.move(x,y);
    await page.mouse.down({button});
    await page.mouse.move(x+dx,y+dy,{steps});
    await page.mouse.up({button});
  };
  const bounds = selector => page.$eval(selector, el => {
    const {x,y,width,height} = el.getBoundingClientRect();
    return {x,y,width,height};
  });
  const waitForDrawer = open => page.waitForFunction(open => {
    const drawer = document.querySelector('#sheetDrawer');
    const rect = drawer.getBoundingClientRect();
    const rail = document.querySelector('#bottomNav').getBoundingClientRect();
    return document.querySelector('#bnavMoreBtn').getAttribute('aria-expanded') === String(open)
      && document.querySelector('.main').inert === open && drawer.inert !== open
      && (open ? Math.abs(rect.right-rail.left)<0.5 : rect.left>=innerWidth-0.5);
  }, {timeout:3000}, open);
  await page.setViewport({width:1280,height:760});
  await waitForDrawer(false);
  const before = await bounds('#view-dashboard');
  await page.click('#bnavMoreBtn');
  await waitForDrawer(true);
  const after = await bounds('#view-dashboard');
  assert.ok(before.x===after.x && before.width===after.width, 'menu overlays instead of resizing the workspace');
  assert.ok(await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector('#sheetDrawer'));
    const links = [...document.querySelectorAll('#moreViewList button')].filter(b => b.offsetWidth);
    return style.transitionProperty === 'transform' && parseFloat(style.transitionDuration)>0
      && [...document.querySelectorAll('.main > .view')].every(v => links.some(b => 'view-'+b.dataset.view===v.id));
  }), 'every desktop section is available in the sliding menu');
  const menuLink = await bounds('.sheet-nav-item[data-view="calendar"]');
  await dragMouse(menuLink.x+40,menuLink.y+20,0,-110);
  assert.ok(await page.evaluate(() => document.querySelector('.sheet-body').scrollTop>100
    && document.querySelector('#view-dashboard').classList.contains('active') && scrollY===0), 'dragging scrolls the menu, not the page');
  await page.click('#bnavMoreBtn');
  await waitForDrawer(false);
  await page.click('#bnavMoreBtn');
  await waitForDrawer(true);
  await page.focus('.sheet-nav-item[data-view="calendar"]');
  await page.keyboard.press('Escape');
  await waitForDrawer(false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'bnavMoreBtn');
  await page.click('#bnavMoreBtn');
  await waitForDrawer(true);
  await page.click('.sheet-nav-item[data-view="calendar"]');
  await waitForDrawer(false);
  assert.equal(await page.$eval('.view.active', v => v.id), 'view-calendar');
  console.log('✅ desktop menu: right-side toggle, scroll, Escape and navigation without reflow');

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
  // Empty hours can either scroll or open the editor. A button owns its
  // gesture, whereas moving empty space works with either mouse button.
  await page.setViewport({width:1440, height:900});
  await page.evaluate(() => window.scrollTo(0,0));
  const slot = await bounds('.lp-cal-day[data-day="3"] .lp-cal-slot[data-grid-hour="12"]');
  const slotX=slot.x+slot.width/2, slotY=slot.y+slot.height/2;
  await dragMouse(slotX,slotY,0,-160);
  assert.equal(await page.evaluate(() => scrollY), 160);
  await dragMouse(slotX,slotY-160,0,160,'right');
  assert.equal(await page.evaluate(() => scrollY), 0);
  const control = await bounds('#view-calendar .guide-open-btn');
  await dragMouse(control.x+10,control.y+10,0,-55);
  assert.ok(await page.evaluate(() => scrollY===0 && !document.querySelector('.modal-bg.open, .lp-panning')));
  await page.mouse.click(slotX,slotY);
  assert.equal(await page.$eval('.modal-bg.open', el => el.id), 'eventModalBg');
  await page.evaluate(() => closeModal('eventModalBg'));
  console.log('✅ left and right grab-to-scroll keep ordinary clicks and controls intact');

  // Enable via the actual settings control, then exercise mobile navigation,
  // calendar, persistence, backup, language and the return to desktop layout.
  await page.setViewport({width:1440, height:900});
  await page.evaluate(() => { showView('settings'); document.querySelector('#settingsPhoneLayout').click(); });
  let phone = await page.evaluate(() => {
    const app = document.querySelector('.app').getBoundingClientRect();
    const nav = document.querySelector('.bottom-nav').getBoundingClientRect();
    return {enabled:document.documentElement.classList.contains('lp-phone'), checked:document.querySelector('#settingsPhoneLayout').checked,
      stored:localStorage.getItem('lifePlannerPhoneLayout_v1'), backup:buildBackupPayload().uiSettings.phoneLayout,
      appWidth:app.width, appLeft:app.left, navWidth:nav.width, navLeft:nav.left,
      more:getComputedStyle(document.querySelector('#bnavMoreBtn')).display};
  });
  assert.ok(phone.enabled && phone.checked && phone.stored === '1' && phone.backup === '1');
  assert.ok(Math.abs(phone.appWidth-480)<1 && Math.abs(phone.appLeft-480)<1);
  assert.ok(Math.abs(phone.navWidth-480)<1 && Math.abs(phone.navLeft-480)<1 && phone.more !== 'none');
  await page.evaluate(() => document.querySelector('#bnavMoreBtn').click());
  await page.waitForFunction(() => document.querySelector('#sheetDrawer').classList.contains('open'));
  await new Promise(resolve => setTimeout(resolve,400));
  const drawer = await page.evaluate(() => {
    const r = document.querySelector('#sheetDrawer').getBoundingClientRect();
    return {width:r.width, left:r.left, bottom:r.bottom,
      overlay:getComputedStyle(document.querySelector('#sheetOverlay')).display};
  });
  assert.ok(Math.abs(drawer.width-480)<1 && Math.abs(drawer.left-480)<1 && Math.abs(drawer.bottom-900)<1 && drawer.overlay !== 'none');
  await page.evaluate(() => document.querySelector('.sheet-nav-item[data-view="calendar"]').click());
  const compactCalendar = await page.evaluate(() => ({
    active:document.querySelector('#view-calendar').classList.contains('active'),
    closed:!document.querySelector('#sheetDrawer').classList.contains('open'),
    width:document.querySelector('.calendar-card').getBoundingClientRect().width,
    dayWidth:document.querySelector('.lp-cal-day').getBoundingClientRect().width,
    height:document.querySelector('.lp-cal-hour').getBoundingClientRect().height
  }));
  assert.ok(compactCalendar.active && compactCalendar.closed && compactCalendar.width < 480 && compactCalendar.dayWidth < 65);
  assert.ok(Math.abs(compactCalendar.height-52)<0.1);
  await page.reload({waitUntil:'load'});
  phone = await page.evaluate(() => {
    showView('settings');
    return {enabled:document.documentElement.classList.contains('lp-phone'), checked:document.querySelector('#settingsPhoneLayout').checked};
  });
  assert.ok(phone.enabled && phone.checked, 'phone layout survives reload');
  await Promise.all([page.waitForNavigation({waitUntil:'load'}), page.evaluate(() => lpSetLang('en'))]);
  assert.ok((await page.$eval('#settingsPhoneLayout', el => el.parentElement.textContent)).includes('Enable phone layout'));
  await Promise.all([page.waitForNavigation({waitUntil:'load'}), page.evaluate(() => lpSetLang('fa'))]);
  await page.evaluate(() => { showView('settings'); document.querySelector('#settingsPhoneLayout').click(); });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('lp-phone')), false);
  assert.equal(await page.evaluate(() => localStorage.getItem('lifePlannerPhoneLayout_v1')), '0');
  assert.ok(await page.evaluate(() => document.querySelector('.app').getBoundingClientRect().width > 1000));
  // Import a backup with the setting enabled, then one made before the setting existed.
  await page.evaluate(() => {
    const backup = buildBackupPayload(); backup.uiSettings.phoneLayout = '1';
    const files = new DataTransfer(); files.items.add(new File([JSON.stringify(backup)], 'backup.json', {type:'application/json'}));
    const input = document.querySelector('#importFile'); input.files = files.files; input.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(() => document.documentElement.classList.contains('lp-phone'));
  assert.equal(await page.evaluate(() => document.querySelector('#settingsPhoneLayout').checked), true);
  await page.evaluate(() => {
    const backup = buildBackupPayload(); delete backup.uiSettings.phoneLayout; backup._oldTestMarker = true;
    const files = new DataTransfer(); files.items.add(new File([JSON.stringify(backup)], 'old-backup.json', {type:'application/json'}));
    const input = document.querySelector('#importFile'); input.files = files.files; input.dispatchEvent(new Event('change'));
  });
  // Missing settings in older backups must leave the current choice alone.
  await page.waitForFunction(() => DB._oldTestMarker === true);
  assert.equal(await page.evaluate(() => localStorage.getItem('lifePlannerPhoneLayout_v1')), '1');
  await page.evaluate(() => document.querySelector('#settingsPhoneLayout').click());
  await page.setViewport({width:390, height:844});
  await page.evaluate(() => document.querySelector('#settingsPhoneLayout').click());
  assert.ok(await page.evaluate(() => Math.abs(document.querySelector('.app').getBoundingClientRect().width - 390) < 1));
  console.log('✅ phone layout: toggle, centered navigation and calendar, persistence, backup and translation');

  // Exercise the actual zoomed grid, not synthetic CSS pixel coordinates.
  // An off-grid minute must also survive a hold and a purely sideways drag.
  await page.setViewport({width:1440,height:900});
  await page.evaluate(() => setSettingsPhoneLayout(false));
  const event = '#weekGrid [data-event-id="zoom"]';
  const times = () => page.evaluate(() => DB.events.map(e => [e.days[0],e.startMin,e.endMin]));
  for (const [lang,ui,font] of [['fa','small','large'], ['fa','medium','xlarge'],
    ['fa','large','small'], ['fa','xlarge','xlarge'], ['en','xlarge','medium']]) {
    if (lang === 'en') {
      await Promise.all([page.waitForNavigation({waitUntil:'load'}), page.evaluate(() => lpSetLang('en'))]);
    }
    await page.evaluate(() => showView('settings'));
    await page.select('#settingsFontSize',font);
    await page.select('#settingsUIScale',ui);
    await page.evaluate(async () => {
      DB.events = [{id:'zoom',title:'درس',days:[3],startMin:905,endMin:965,active:true}];
      showView('calendar'); renderCalendar();
      await Promise.all(document.querySelector('#view-calendar').getAnimations().map(a => a.finished));
      document.querySelector('#weekGrid .ev-block').scrollIntoView({block:'center'});
    });
    const hour = (await bounds('.lp-cal-hour')).height;
    assert.ok(Math.abs(hour-52*({small:.9,medium:1,large:1.1,xlarge:1.2})[ui])<.1);
    const src = await bounds(event);
    const x = src.x+src.width*.25, y = src.y+src.height/2;
    await page.mouse.move(x,y); await page.mouse.down();
    await page.waitForSelector('.lp-drag-clone:not(.lp-drag-landing)', {timeout:2000});
    const clone = await bounds('.lp-drag-clone:not(.lp-drag-landing)');
    for (const key in src) assert.ok(Math.abs(src[key]-clone[key])<.5, `lifted ${key} at ${ui}`);
    assert.deepEqual(await page.$eval('.ev-ghost', g => [+g.dataset.day,+g.dataset.min]),[3,905]);
    await page.mouse.up();
    assert.deepEqual(await times(),[[3,905,965]],'holding still does not edit the event');
    assert.equal(await page.$('.modal-bg.open, .ev-ghost'), null);

    // Deliver several moves and a release in a single frame. The final
    // horizontal move, not the last painted frame, must take effect.
    await page.evaluate((x,y) => {
      const emit=(target,type,clientX)=>target.dispatchEvent(new PointerEvent(type,
        {bubbles:true,pointerType:'mouse',clientX,clientY:y,button:0}));
      emit(document.querySelector('#weekGrid .ev-block'),'pointerdown',x);
      for (const day of [2,1,0]) {
        const r=document.querySelector(`.lp-cal-day[data-day="${day}"]`).getBoundingClientRect();
        emit(document,'pointermove',r.left+r.width/2);
      }
      emit(document,'pointerup',document.querySelector('.lp-cal-day').getBoundingClientRect().left+10);
    },x,y);
    assert.deepEqual(await times(),[[0,905,965]]);
    await page.waitForSelector('.lp-cal-day[data-day="0"] [data-event-id="zoom"]', {timeout:2000});
    const moved = await bounds(event);
    // One large diagonal move tests anchoring to pointerdown, not the first
    // pointermove. 15:05 + 150 min snaps to 17:30 on the quarter-hour grid.
    await dragMouse(moved.x+moved.width*.25, y, src.x-moved.x, 2.5*hour,'left',1);
    assert.deepEqual(await times(),[[3,1050,1110]]);
    await page.waitForSelector('.lp-cal-day[data-day="3"] [data-event-id="zoom"]', {timeout:2000});
    const edge = await bounds(event+' .ev-resize-handle-bottom');
    await dragMouse(edge.x+edge.width/2,edge.y+edge.height/2,0,2*hour);
    assert.deepEqual(await times(),[[3,1050,1230]]);
    const resized = await bounds(event);
    assert.ok(Math.abs(resized.height-(src.height+2*hour))<.5, 'three-hour preview and saved size agree');
    assert.equal(await page.$('.lp-panning, .ev-ghost, .ev-resize-guide, .modal-bg.open'), null);
    console.log(`✅ ${lang} calendar hold, quick drop, move and resize: ${ui} UI / ${font} text`);
  }

  // Quests spend only the shop wallet. Both the deadline and the denominator
  // of the progress bar must survive a reload without restarting the timer.
  const initial = await page.evaluate(() => {
    showView('dashboard');
    const now = Date.now();
    DB.xpWallet=4; DB.xp=40; DB.level=2;
    DB.quest.current={...QUEST_POOL.easy[0],tier:'easy',xp:5,startedAt:now-360000,expiresAt:now+240000,durationMs:600000};
    renderQuestBox();
    return DB.quest.current;
  });
  const quest = () => page.evaluate(() => {
    const q=DB.quest.current;
    return [DB.xpWallet,DB.xp,DB.level,q.startedAt,q.expiresAt,q.durationMs];
  });
  await page.waitForFunction(() => document.querySelector('.quest-extend-btn')?.textContent.includes('Add 5 min for 2 XP'));
  await page.click('.quest-extend-btn');
  assert.deepEqual(await quest(),[2,40,2,initial.startedAt,initial.expiresAt+300000,900000]);
  await page.waitForFunction(() => document.querySelector('#questWallet').textContent==='Balance: 2 XP', {timeout:2000});
  const pct=await page.$eval('.quest-active-fill', el=>parseFloat(el.style.width));
  assert.ok(pct>58 && pct<=60, `time left after extension: ${pct}%`);
  await page.click('.quest-extend-btn');
  const spent=[0,40,2,initial.startedAt,initial.expiresAt+600000,1200000];
  await page.reload({waitUntil:'load'});
  assert.deepEqual(await quest(),spent);
  assert.ok(await page.$eval('.quest-extend-btn', btn=>btn.disabled));
  await page.evaluate(() => extendQuestTime());
  assert.deepEqual(await quest(),spent,'insufficient funds cannot extend a quest');
  const guards = await page.evaluate(() => {
    DB.xpWallet=8;
    const q=DB.quest.current, deadline=q.expiresAt;
    DB.quest.leave=true; extendQuestTime(); DB.quest.leave=false;
    q.startedAt=null; extendQuestTime();
    const untouched=DB.xpWallet===8 && q.expiresAt===deadline;
    q.startedAt=Date.now()-q.durationMs; q.expiresAt=Date.now()-1;
    extendQuestTime(); extendQuestTime();
    renderQuestBox();
    return {untouched,wallet:DB.xpWallet,expired:DB.quest.current===null,
      penalty:DB.xp===40-questSkipPenalty(q.xp),hidden:!document.querySelector('.quest-extend-btn')};
  });
  assert.deepEqual(guards,{untouched:true,wallet:8,expired:true,penalty:true,hidden:true});
  console.log('✅ repeatable quest extensions, wallet guard, progress, expiry and persistence');

  // A real touchscreen keeps the bottom sheet and the long-press gesture.
  await page.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
  const waitForSheetDown = () => page.waitForFunction(() =>
    document.querySelector('#sheetDrawer').getBoundingClientRect().top >= innerHeight-1, {timeout:3000});
  await waitForSheetDown();
  await page.tap('#bnavMoreBtn');
  await page.waitForFunction(() => document.querySelector('#sheetDrawer.open')?.getBoundingClientRect().bottom <= innerHeight+1, {timeout:3000});
  assert.equal(await page.$eval('.sheet-nav-item.pinned', btn=>btn.offsetWidth),0);
  await page.tap('.sheet-nav-item[data-view="calendar"]');
  await waitForSheetDown();
  await page.evaluate(() => {
    setSettingsUIScale('xlarge');
    DB.events=[{id:'zoom',title:'Study',days:[3],startMin:900,endMin:960}];
    renderCalendar();
    document.querySelector('#weekGrid .ev-block').scrollIntoView({block:'center'});
  });
  const touch = await bounds(event);
  const target = await bounds('.lp-cal-day[data-day="5"]');
  const row = await bounds('.lp-cal-hour');
  await page.touchscreen.touchStart(touch.x+touch.width/2,touch.y+touch.height/2);
  await page.waitForSelector('.lp-drag-clone',{timeout:2000});
  assert.deepEqual(await page.$eval('.ev-ghost', g => [+g.dataset.day,+g.dataset.min]),[3,900]);
  await page.touchscreen.touchMove(target.x+target.width/2,touch.y+touch.height/2+row.height);
  await page.touchscreen.touchEnd();
  assert.deepEqual(await times(),[[5,960,1020]]);
  console.log('✅ mobile bottom sheet and zoomed touch drag');
  assert.deepEqual(errors,[], 'no browser errors');

  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.ok(sw.includes('./fonts/Vazirmatn-Variable.woff2') && sw.includes('css/workspace.css'));
  console.log('✅ font and workspace styles are in the offline shell');
} finally {
  if (browser) await browser.close();
  server.close();
}
