/**
 * Calendar regression tests: v24.22 — rest blocks («بلوک استراحت»).
 *
 *   • the ☕ button above the calendar stores the ONE shared rest color,
 *   • the add sheet switches between «رویداد» and «استراحت»; a rest block
 *     has no title, category, difficulty, color or reminder rows,
 *   • a saved rest block renders with the shared color on its body and the
 *     fixed label «استراحت» written on it — never editable, no difficulty
 *     frame,
 *   • tapping it skips the action menu and opens its own stripped-down edit
 *     sheet (time + description + delete only),
 *   • it moves and resizes exactly like a normal block and keeps its `rest`
 *     flag through every split path,
 *   • it occupies its time (a clashing event is refused),
 *   • changing the shared color repaints every rest block at once,
 *   • deleting it removes the record and leaves an undo pill behind,
 *   • the normal event sheet still opens with all of its own rows.
 *
 * Run independently with `node tests/calendar-rest.test.mjs`
 * (also part of `npm test`). Uses the repository's bundled Chromium; no
 * browser download is required.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import chromium, { inflate } from '@sparticuz/chromium';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.png':'image/png', '.ogg':'audio/ogg', '.mp3':'audio/mpeg' };
const server = http.createServer((req,res)=>{
  const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  const file = path.resolve(ROOT, '.' + (pathname === '/' ? '/index.html' : pathname));
  if(file.startsWith(ROOT + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()){
    res.writeHead(200,{'Content-Type':MIME[path.extname(file)] || 'application/octet-stream'});
    fs.createReadStream(file).pipe(res);
  }else{ res.writeHead(404); res.end('Not found'); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const APP_URL = `http://127.0.0.1:${server.address().port}/index.html`;
let browser;
let passed = 0;
function ok(name, condition=true){
  assert.ok(condition,name);
  passed++;
  console.log(`✅ ${name}`);
}

try{
  const packageDir = path.dirname(path.dirname(fileURLToPath(import.meta.resolve('@sparticuz/chromium'))));
  const libDir = await inflate(path.join(packageDir,'bin','al2023.tar.br'));
  browser = await puppeteer.launch({
    executablePath:await chromium.executablePath(),
    headless:true,
    args:[...chromium.args,'--no-sandbox','--disable-gpu'],
    env:{...process.env,LD_LIBRARY_PATH:`${path.join(libDir,'lib')}:${process.env.LD_LIBRARY_PATH || ''}`}
  });
  const page = await browser.newPage();
  await page.setViewport({width:1280,height:900});
  const cdp = await page.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker',{bypass:true});
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(APP_URL,{waitUntil:'load',timeout:30000});
  await new Promise(resolve=>setTimeout(resolve,1500));
  await page.waitForSelector('#eDifficulty');
  await page.evaluate(()=>{
    const dismiss = [...document.querySelectorAll('button')].find(b=>b.textContent.includes('فعلاً باس مشخصی ندارم'));
    if(dismiss) dismiss.click();
    DB.events=[];
    DB.categories=[{id:'rest-test-cat',name:'آزمون استراحت',color:'#00e5ff'}];
    DB.restColor='#2ee6a6';
    save(); showView('calendar');
  });

  /* ---------- 1. the ☕ button above the calendar owns the rest color ---------- */
  const settings = await page.evaluate(()=>{
    const btn=[...document.querySelectorAll('#view-calendar .top-actions button')]
      .find(b=>b.getAttribute('onclick')==='openRestBlockSettings()');
    openRestBlockSettings();
    const open=document.getElementById('restBlockModalBg').classList.contains('open');
    const swatches=document.querySelectorAll('#restColorRow .lp-swatch[data-c]').length;
    const picked=document.querySelector('#restColorRow .lp-swatch.sel')?.dataset.c||null;
    document.querySelector('#restColorRow [data-c="#ff5470"]').click();
    saveRestBlockColor();
    return {
      button:!!btn, buttonText:btn?btn.textContent.trim():'', open, swatches, picked,
      color:DB.restColor,
      closed:!document.getElementById('restBlockModalBg').classList.contains('open')
    };
  });
  assert.ok(settings.button,'the calendar topbar carries the ☕ button');
  assert.equal(settings.buttonText,'☕');
  assert.ok(settings.open,'the rest-block settings sheet opens');
  assert.ok(settings.swatches>=12,'the palette row is rendered');
  assert.equal(settings.picked,'#2ee6a6','the stored color is pre-selected');
  assert.equal(settings.color,'#ff5470','saving writes DB.restColor');
  assert.ok(settings.closed,'the sheet closes on save');
  ok('the ☕ button opens the rest-color sheet and saves the shared color');

  /* ---------- 2. the add sheet switches between event and rest ---------- */
  const typeRow = await page.evaluate(()=>{
    openEventModal();
    const vis=id=>getComputedStyle(document.getElementById(id)).display!=='none';
    const before={
      type:vis('eTypeField'), title:vis('eTitleField'), cats:vis('eCatsField'),
      diff:vis('eDifficultyField'), color:vis('eColorField'), reminder:vis('eReminderRow'),
      head:document.getElementById('eventModalTitle').textContent,
      selected:document.querySelector('#eType .chip-opt.sel')?.dataset.v
    };
    document.querySelector('#eType [data-v="rest"]').click();
    const after={
      type:vis('eTypeField'), title:vis('eTitleField'), cats:vis('eCatsField'),
      diff:vis('eDifficultyField'), color:vis('eColorField'), reminder:vis('eReminderRow'),
      desc:vis('eDesc'), days:vis('eDays'), del:vis('eRestDeleteBtn'),
      head:document.getElementById('eventModalTitle').textContent,
      selected:document.querySelector('#eType .chip-opt.sel')?.dataset.v
    };
    closeModal('eventModalBg');
    return {before,after};
  });
  assert.deepEqual(typeRow.before,
    {type:true,title:true,cats:true,diff:true,color:true,reminder:true,
     head:'📅 رویداد جدید',selected:'event'});
  assert.deepEqual(typeRow.after,
    {type:true,title:false,cats:false,diff:false,color:false,reminder:false,
     desc:true,days:true,del:false,head:'☕ بلوک استراحت جدید',selected:'rest'});
  ok('choosing «استراحت» hides the name/category/difficulty/color/reminder rows');

  /* ---------- 3. a rest block saves with only what it may have ---------- */
  const created = await page.evaluate(async ()=>{
    openEventModal();
    document.querySelector('#eType [data-v="rest"]').click();
    document.getElementById('eDesc').value='چای بخور و کشش بیا';
    document.querySelectorAll('#eDays .chip-opt').forEach(b=>b.classList.toggle('sel',b.dataset.v==='2'));
    document.getElementById('eHourStart').value='13:00';
    document.getElementById('eHourEnd').value='13:45';
    await saveEvent();
    const ev=DB.events.find(e=>e.rest);
    return ev?JSON.parse(JSON.stringify(ev)):null;
  });
  assert.ok(created,'the rest block is stored');
  assert.equal(created.rest,true);
  assert.equal(created.title,'استراحت','only an internal label');
  assert.equal(created.cat,null,'no category');
  assert.equal(created.color,null,'no color of its own');
  assert.equal(created.difficulty,null,'no difficulty');
  assert.equal(created.reminder,false,'no reminder');
  assert.equal(created.desc,'چای بخور و کشش بیا','the description survives');
  assert.equal(created.startMin,780);
  assert.equal(created.endMin,825);
  assert.deepEqual(created.days,[2]);
  ok('a rest block stores time + description only — nothing editable but those');

  /* ---------- 4. shared color + the fixed «استراحت» label ---------- */
  const painted = await page.evaluate(()=>{
    const ev=DB.events.find(e=>e.rest);
    const block=[...document.querySelectorAll('#weekGrid .ev-block')].find(b=>b.dataset.eventId===ev.id);
    if(!block) return null;
    const col=block.parentElement;
    const title=block.querySelector('.ev-title');
    return {
      restClass:block.classList.contains('ev-rest'),
      titles:block.querySelectorAll('.ev-title').length,
      label:title?title.textContent:'',
      difficultyClass:[...block.classList].some(c=>c.startsWith('ev-difficulty-')),
      hover:(block.title||'').startsWith('☕ استراحت — '),
      aria:(block.getAttribute('aria-label')||'').startsWith('بلوک استراحت — '),
      colorPainted:block.style.background.replace(/\s/g,'').includes(lpHexToRgba(DB.restColor,.5).replace(/\s/g,'')),
      inDay:col.dataset.day
    };
  });
  assert.ok(painted,'the rest block is on the grid');
  assert.equal(painted.restClass,true);
  assert.equal(painted.titles,1,'exactly one label sits on the block');
  assert.equal(painted.label,'استراحت','the fixed label is written on every rest block');
  assert.equal(painted.difficultyClass,false,'no difficulty frame');
  assert.equal(painted.hover,true,'the hover text names it استراحت');
  assert.equal(painted.aria,true,'the aria label names it بلوک استراحت');
  assert.equal(painted.colorPainted,true,'the body wears the shared rest color');
  assert.equal(painted.inDay,'2');
  ok('the rest block wears the shared color and the fixed «استراحت» label');

  /* ---------- 5. tapping it opens its own edit sheet, not the action menu ---------- */
  const editSheet = await page.evaluate(()=>{
    const ev=DB.events.find(e=>e.rest);
    const block=[...document.querySelectorAll('#weekGrid .ev-block')].find(b=>b.dataset.eventId===ev.id);
    block.click();
    const vis=id=>getComputedStyle(document.getElementById(id)).display!=='none';
    return {
      actionOpen:document.getElementById('eventActionModalBg').classList.contains('open'),
      editOpen:document.getElementById('eventModalBg').classList.contains('open'),
      head:document.getElementById('eventModalTitle').textContent,
      type:vis('eTypeField'), title:vis('eTitleField'), cats:vis('eCatsField'),
      diff:vis('eDifficultyField'), color:vis('eColorField'), reminder:vis('eReminderRow'),
      del:vis('eRestDeleteBtn'),
      desc:document.getElementById('eDesc').value,
      start:document.getElementById('eHourStart').value,
      end:document.getElementById('eHourEnd').value
    };
  });
  assert.deepEqual(editSheet,{
    actionOpen:false, editOpen:true, head:'✏️ ویرایش بلوک استراحت',
    type:false, title:false, cats:false, diff:false, color:false, reminder:false,
    del:true, desc:'چای بخور و کشش بیا', start:'13:00', end:'13:45'
  });
  ok('tapping the block skips the menu and opens the time+description sheet');

  /* ---------- 6. the sheet edits time and description, nothing else ---------- */
  const edited = await page.evaluate(async ()=>{
    document.getElementById('eHourEnd').value='14:15';
    document.getElementById('eDesc').value='چای، کشش و ده دقیقه پیاده‌روی';
    await saveEvent();
    const ev=DB.events.find(e=>e.rest);
    return {start:ev.startMin,end:ev.endMin,desc:ev.desc,rest:ev.rest,title:ev.title,
      head:document.getElementById('eventModalTitle').textContent};
  });
  assert.deepEqual(edited,{start:780,end:855,desc:'چای، کشش و ده دقیقه پیاده‌روی',
    rest:true,title:'استراحت',head:'✏️ ویرایش بلوک استراحت'});
  ok('the edit sheet changes time and description and keeps the block a rest block');

  /* ---------- 7. keyboard resize (same handler as the edge drag) ---------- */
  const resized = await page.evaluate(()=>{
    const ev=DB.events.find(e=>e.rest);
    const block=[...document.querySelectorAll('#weekGrid .ev-block')].find(b=>b.dataset.eventId===ev.id);
    block.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
    const after=DB.events.find(e=>e.rest);
    return {before:855,after:after.endMin,dur:after.endMin-after.startMin};
  });
  assert.equal(resized.after,870,'ArrowDown grows the block by one 15-minute step');
  ok('the rest block resizes exactly like a normal block');

  /* ---------- 8. drag & drop moves it — and it stays a rest block ---------- */
  const moved = await page.evaluate(()=>{
    const ev=DB.events.find(e=>e.rest);
    lpApplyEventDrag(ev,2,3,600);
    const after=DB.events.find(e=>e.rest);
    return {days:after.days,start:after.startMin,end:after.endMin,rest:after.rest,
      count:DB.events.length};
  });
  assert.deepEqual(moved,{days:[3],start:600,end:690,rest:true,count:1});
  ok('drag & drop moves the rest block to another day and keeps its flag');

  /* ---------- 9. it occupies its time: a clashing event is refused ---------- */
  const clash = await page.evaluate(async ()=>{
    const before=DB.events.length;
    openEventModal();
    document.getElementById('eTitle').value='مهمانی';
    document.querySelectorAll('#eDays .chip-opt').forEach(b=>b.classList.toggle('sel',b.dataset.v==='3'));
    document.getElementById('eHourStart').value='11:00';
    document.getElementById('eHourEnd').value='12:00';
    await saveEvent();
    const after=DB.events.length;
    closeModal('eventModalBg');
    return {before,after};
  });
  assert.equal(clash.before,clash.after,'the overlapping event is not stored');
  ok('a rest block reserves its time — a clashing event is refused');

  /* ---------- 10. changing the shared color repaints every rest block ---------- */
  const repainted = await page.evaluate(()=>{
    const ev=DB.events.find(e=>e.rest);
    const find=()=>[...document.querySelectorAll('#weekGrid .ev-block')].find(b=>b.dataset.eventId===ev.id);
    const paint=b=>b.style.background.replace(/\s/g,'');
    const before=paint(find()).includes(lpHexToRgba('#ff5470',.5).replace(/\s/g,''));
    DB.restColor='#60a5fa';
    renderCalendar();
    const after=paint(find()).includes(lpHexToRgba('#60a5fa',.5).replace(/\s/g,''));
    return {before,after};
  });
  assert.equal(repainted.before,true);
  assert.equal(repainted.after,true,'the block follows the shared color immediately');
  ok('one color change repaints the rest block without touching the event');

  /* ---------- 11. delete lives in the same sheet, with an undo pill ---------- */
  /* v25.2 bug: the button lived in the colour sheet, so the rest block's own
     edit sheet had no delete. Check that the button is in that sheet, on
     screen, not covered, and then press it with a real mouse click. */
  const delSpot = await page.evaluate(()=>new Promise(res=>{
    const ev=DB.events.find(e=>e.rest);
    onEventBlockClick(ev.id,3);
    setTimeout(()=>{
      const b=document.getElementById('eRestDeleteBtn');
      const rc=b.getBoundingClientRect();
      const hit=document.elementFromPoint(rc.left+rc.width/2, rc.top+rc.height/2);
      res({
        inEditSheet: !!b.closest('#eventModalBg') && document.getElementById('eventModalBg').classList.contains('open'),
        shown: rc.width>0 && rc.height>0 && getComputedStyle(b).display!=='none',
        covered: !(hit && (hit===b || b.contains(hit))),
        x: rc.left+rc.width/2, y: rc.top+rc.height/2
      });
    },300);
  }));
  assert.equal(delSpot.inEditSheet,true,'the delete button is in the rest block\'s own edit sheet');
  assert.equal(delSpot.shown,true,'the delete button is visible in that sheet');
  assert.equal(delSpot.covered,false,'nothing covers the delete button');
  await page.mouse.click(delSpot.x, delSpot.y);
  await new Promise(r=>setTimeout(r,300));
  const deleted = await page.evaluate(()=>({
    count:DB.events.length,
    modal:document.getElementById('eventModalBg').classList.contains('open'),
    undo:!!document.querySelector('#toast [data-lp-undo="event"]')
  }));
  assert.deepEqual(deleted,{count:0,modal:false,undo:true});
  ok('the rest block deletes from its sheet and leaves an undo pill behind');

  /* ---------- 12. the normal event sheet is untouched by all of this ---------- */
  const normal = await page.evaluate(()=>{
    openEventModal();
    const vis=id=>getComputedStyle(document.getElementById(id)).display!=='none';
    const fresh={
      type:vis('eTypeField'), title:vis('eTitleField'), cats:vis('eCatsField'),
      diff:vis('eDifficultyField'), color:vis('eColorField'), reminder:vis('eReminderRow'),
      head:document.getElementById('eventModalTitle').textContent,
      selected:document.querySelector('#eType .chip-opt.sel')?.dataset.v,
      placeholder:document.getElementById('eDesc').placeholder
    };
    document.getElementById('eTitle').value='عادی';
    document.querySelectorAll('#eDays .chip-opt').forEach(b=>b.classList.toggle('sel',b.dataset.v==='1'));
    document.getElementById('eHourStart').value='09:00';
    document.getElementById('eHourEnd').value='10:00';
    return saveEvent().then(()=>{
      const ev=DB.events.find(e=>e.title==='عادی');
      onEventBlockClick(ev.id,1);
      const menu={
        action:document.getElementById('eventActionModalBg').classList.contains('open'),
        edit:document.getElementById('eventModalBg').classList.contains('open')
      };
      closeModal('eventActionModalBg');
      return {fresh,menu,stored:{rest:!!ev.rest,title:ev.title}};
    });
  });
  assert.deepEqual(normal.fresh,{
    type:true, title:true, cats:true, diff:true, color:true, reminder:true,
    head:'📅 رویداد جدید', selected:'event',
    placeholder:'مثلاً: فصل ۳ کتاب، مرور لغت‌ها و ۲۰ دقیقه لیسنینگ'
  });
  assert.deepEqual(normal.menu,{action:true,edit:false},'a normal block still opens its action menu');
  assert.deepEqual(normal.stored,{rest:false,title:'عادی'});
  ok('the normal event sheet keeps every row and its action menu');

  assert.deepEqual(errors,[],'no page errors during the rest-block flow');
  ok('no fatal JS errors during the rest-block flow');
} catch(error){
  console.error('❌', error);
  process.exitCode = 1;
} finally {
  if(browser) await browser.close();
  server.close();
}
if(!process.exitCode) console.log(`\nALL ${passed} REST-BLOCK TESTS PASSED`);
process.exit(process.exitCode || 0);
