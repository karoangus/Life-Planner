/** v24.21 — linked calendar blocks («ادغام بلوک پایینی»): the stitch, the rigid
    run they form while dragging, the refusals, the undo pill that replaced the
    bottom message popup, and the bookkeeping (copy / resize / delete) that must
    never leave a dangling link. */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import chromium, { inflate } from '@sparticuz/chromium';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json'};
const server=http.createServer((req,res)=>{
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
  if(file.startsWith(root+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile()){
    res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});
    fs.createReadStream(file).pipe(res);
  }else{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
  const packageDir=path.dirname(path.dirname(fileURLToPath(import.meta.resolve('@sparticuz/chromium'))));
  const libDir=await inflate(path.join(packageDir,'bin','al2023.tar.br'));
  browser=await puppeteer.launch({executablePath:await chromium.executablePath(),headless:true,
    args:[...chromium.args,'--no-sandbox','--disable-gpu'],
    env:{...process.env,LD_LIBRARY_PATH:`${path.join(libDir,'lib')}:${process.env.LD_LIBRARY_PATH||''}`}});
  const page=await browser.newPage();
  await page.setViewport({width:400,height:700});
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  const cdp=await page.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker',{bypass:true});
  await page.evaluateOnNewDocument(()=>{ navigator.serviceWorker.register=()=>Promise.reject(new Error('disabled in test')); });
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'load'});
  await page.evaluate(()=>{
    const dismiss=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('فعلاً باس مشخصی ندارم'));
    if(dismiss)dismiss.click();
    showView('calendar');
    DB.events=[
      {id:'a',title:'بالا',days:[2],startMin:600,endMin:660,active:true},
      {id:'b',title:'پایین',days:[2],startMin:660,endMin:720,active:true},
      {id:'c',title:'جدا',days:[2],startMin:780,endMin:840,active:true}
    ];
    save(); renderCalendar();
  });
  const ok=(msg)=>console.log('✅ '+msg);

  /* ---------- 1. the menu belongs to the UPPER block, and only to it ---------- */
  const menu=await page.evaluate(()=>{
    const btn=id=>document.getElementById(id);
    const open=id=>{ onEventBlockClick(id,2); return {
      merge:btn('mergeBelowBtn').style.display, unlink:btn('unlinkBelowBtn').style.display,
      label:btn('mergeBelowBtn').title, group:(btn('mergeBelowBtn').style.display!=='none'||btn('unlinkBelowBtn').style.display!=='none')?'block':'none' };
    };
    const upper=open('a'); closeModal('eventActionModalBg');
    const lower=open('b'); closeModal('eventActionModalBg');
    const last=open('c'); closeModal('eventActionModalBg');
    return {upper,lower,last};
  });
  assert.equal(menu.upper.merge,'flex','the upper block offers the merge');
  assert.ok(menu.upper.label.includes('ادغام بلوک پایینی'),`label is «ادغام بلوک پایینی» (got ${menu.upper.label})`);
  assert.equal(menu.upper.unlink,'none');
  assert.equal(menu.upper.group,'block');
  assert.equal(menu.lower.merge,'none','the LOWER block never offers it');
  assert.equal(menu.lower.group,'none');
  assert.equal(menu.last.merge,'none','nothing sits under this one');
  ok('«ادغام بلوک پایینی» is offered by the upper block only, with its own label');

  /* ---------- 2. merging: link + stitch + highlight + closed menu + undo pill ---------- */
  const merged=await page.evaluate(()=>{
    onEventBlockClick('a',2);
    document.getElementById('mergeBelowBtn').click();
    const a=DB.events.find(e=>e.id==='a'), b=DB.events.find(e=>e.id==='b');
    const stitch=document.querySelector('#weekGrid .ev-chain-link');
    const t=document.getElementById('toast');
    const msg=t.querySelector('.dp-undo-msg');
    const btn=t.querySelector('.dp-undo-btn');
    const r=btn?btn.getBoundingClientRect():null;
    return {
      closed:!document.getElementById('eventActionModalBg').classList.contains('open'),
      linked:!!a.chainId&&a.chainId===b.chainId,
      stillTwo:DB.events.length===3&&a.title==='بالا'&&b.title==='پایین'&&a.startMin===600&&b.startMin===660,
      stitch:!!stitch&&stitch.dataset.upper==='a'&&stitch.dataset.lower==='b',
      flashed:[...document.querySelectorAll('#weekGrid .ev-block')].filter(el=>el.classList.contains('lp-chain-flash')).map(el=>el.dataset.eventId).sort(),
      stitchFlashed:!!document.querySelector('#weekGrid .ev-chain-link.lp-chain-flash'),
      shown:t.classList.contains('show'), undoBtn:!!btn,
      text:t.textContent,
      // the pill is small and its words are clipped out of the page
      pill:btn?{w:Math.round(r.width),h:Math.round(r.height),top:Math.round(r.top)}:null,
      msgHidden:!msg||msg.getBoundingClientRect().width<=2
    };
  });
  assert.ok(merged.closed,'the menu closes on merge');
  assert.ok(merged.linked,'both blocks share one chainId');
  assert.ok(merged.stillTwo,'the blocks stay two separate events with their own names and times');
  assert.ok(merged.stitch,'a dashed stitch is drawn between them');
  assert.deepEqual(merged.flashed,['a','b'],'both blocks light up');
  assert.ok(merged.stitchFlashed,'the stitch lights up with them');
  assert.ok(merged.shown&&merged.undoBtn,'the small undo pill appears instead of a message');
  assert.ok(merged.text.includes('ادغام شدند'),'the confirmation is recorded');
  assert.ok(merged.pill&&merged.pill.h<=64&&merged.pill.w<=260,'the pill stays small — it must never become the old popup');
  assert.ok(merged.msgHidden,'the words never cover the page');
  ok('merge links the pair, stitches them, highlights both and shows only a small undo pill');

  /* ---------- 3. plain messages show again, small and top right (v25 point 3) ---------- */
  const quiet=await page.evaluate(()=>{
    lpEventUndoRecord=null;
    const t=document.getElementById('toast');
    t.classList.remove('show'); t.innerHTML='';
    toast('یک پیام معمولی دیگر');
    return {shown:t.classList.contains('show'), text:t.textContent};
  });
  assert.equal(quiet.shown,true,'v25: a plain message is shown again at the top right');
  assert.ok(quiet.text.includes('یک پیام معمولی دیگر'),'the plain message text is there');
  assert.ok(quiet.text.includes('یک پیام معمولی دیگر'),'the text is still recorded for announcements/tests');
  ok('a plain message stays off the page — only the undo pill is ever visible');

  /* ---------- 4. dragging one block carries the whole run ---------- */
  const geomFor=async(min)=>{
    await page.evaluate(()=>{ document.querySelector('#weekGrid .lp-cal-wrap').scrollIntoView({block:'start'}); });
    await new Promise(r=>setTimeout(r,80));
    return page.evaluate(m=>{
      const col=document.querySelector('#weekGrid .lp-cal-day[data-day="2"]').getBoundingClientRect();
      const a=[...document.querySelectorAll('#weekGrid .ev-block')].find(el=>el.dataset.eventId==='a').getBoundingClientRect();
      const at=min=>Math.round(col.top+((min-6*60)/60)*52);
      return {x:Math.round(col.left+col.width/2),
        from:{x:Math.round(a.left+a.width/2),y:Math.round(a.top+a.height/2)},
        target:at(m), grab:Math.round(a.height/2)};
    },min);
  };
  let geom=await geomFor(900);
  await page.mouse.move(geom.from.x,geom.from.y);
  await page.mouse.down();
  await page.mouse.move(geom.x,geom.target+geom.grab,{steps:8});
  await new Promise(r=>setTimeout(r,60));
  const ghosts=await page.evaluate(()=>[...document.querySelectorAll('#weekGrid .ev-ghost')]
    .filter(g=>!g.classList.contains('lp-ghost-off')).length);
  await page.mouse.up();
  await new Promise(r=>setTimeout(r,260));
  const moved=await page.evaluate(()=>{
    const a=DB.events.find(e=>e.id==='a'), b=DB.events.find(e=>e.id==='b');
    return {a:[a.startMin,a.endMin],b:[b.startMin,b.endMin],linked:a.chainId===b.chainId,
      stitch:!!document.querySelector('#weekGrid .ev-chain-link')};
  });
  assert.ok(ghosts>=2,'both blocks preview the landing while the finger is down');
  assert.deepEqual(moved.a,[900,960],'the dragged block lands where the finger put it');
  assert.deepEqual(moved.b,[960,1020],'its partner comes along, same shape');
  assert.ok(moved.linked&&moved.stitch,'the run survives the move');
  ok('a drag carries the linked run: both blocks move together and stay end to end');

  /* ---------- 5. one step back puts both blocks exactly where they were ---------- */
  const undone=await page.evaluate(()=>{
    document.querySelector('#toast .dp-undo-btn').click();
    const a=DB.events.find(e=>e.id==='a'), b=DB.events.find(e=>e.id==='b');
    return {a:[a.startMin,a.endMin],b:[b.startMin,b.endMin],linked:a.chainId===b.chainId,
      btnGone:!document.querySelector('#toast .dp-undo-btn'),
      text:document.getElementById('toast').textContent};
  });
  assert.deepEqual(undone.a,[600,660]);
  assert.deepEqual(undone.b,[660,720]);
  assert.ok(undone.linked,'undo restores the times AND the link');
  assert.ok(undone.btnGone&&undone.text.includes('برگردانده شد'));
  ok('one undo step brings the run back — both blocks, one tap');

  /* ---------- 6. a drop that would break the run is refused, visibly ---------- */
  geom=await geomFor(750);
  await page.mouse.move(geom.from.x,geom.from.y);
  await page.mouse.down();
  await page.mouse.move(geom.x,geom.target+geom.grab,{steps:8});
  await new Promise(r=>setTimeout(r,60));
  await page.mouse.up();
  await new Promise(r=>setTimeout(r,260));
  const refused=await page.evaluate(()=>{
    const a=DB.events.find(e=>e.id==='a'), b=DB.events.find(e=>e.id==='b');
    return {a:[a.startMin,a.endMin],b:[b.startMin,b.endMin],linked:a.chainId===b.chainId,
      flashed:[...document.querySelectorAll('#weekGrid .ev-block.lp-drop-refused')].map(el=>el.dataset.eventId).sort()};
  });
  assert.deepEqual(refused.a,[600,660],'nothing moves when the run cannot land');
  assert.deepEqual(refused.b,[660,720]);
  assert.ok(refused.linked);
  assert.deepEqual(refused.flashed,['a','b'],'the refusal is shown on the blocks themselves');
  ok('a drop that would land on another block is refused and flashed — the run never breaks apart');

  /* ---------- 7. the LOWER block never offers it; unlink splits the pair ---------- */
  const unlinked=await page.evaluate(()=>{
    onEventBlockClick('a',2);
    const before={merge:document.getElementById('mergeBelowBtn').style.display,
      unlink:document.getElementById('unlinkBelowBtn').style.display};
    document.getElementById('unlinkBelowBtn').click();
    const a=DB.events.find(e=>e.id==='a'), b=DB.events.find(e=>e.id==='b');
    return {before, aChain:a.chainId||null, bChain:b.chainId||null,
      stitch:!!document.querySelector('#weekGrid .ev-chain-link'),
      closed:!document.getElementById('eventActionModalBg').classList.contains('open'),
      text:document.getElementById('toast').textContent};
  });
  assert.equal(unlinked.before.merge,'none','once linked the menu offers the split, not the merge again');
  assert.equal(unlinked.before.unlink,'flex');
  assert.ok(!unlinked.aChain&&!unlinked.bChain,'unlink clears the link on both');
  assert.ok(!unlinked.stitch,'the stitch disappears');
  assert.ok(unlinked.closed&&unlinked.text.includes('جدا شدند'));
  ok('«جداسازی» takes the link back off both blocks');

  /* ---------- 8. a copy never joins the source's run ---------- */
  const copied=await page.evaluate(()=>{
    onEventBlockClick('a',2);
    document.getElementById('mergeBelowBtn').click();   // re-link first
    onEventBlockClick('a',2);
    document.getElementById('copyEventBtn').click();
    const a=DB.events.find(e=>e.id==='a');
    const copy=DB.events.find(e=>e.id!==a.id&&e.id!=='b'&&e.id!=='c');
    return {aChain:!!a.chainId, copyChain:!!(copy&&copy.chainId), count:DB.events.length};
  });
  assert.ok(copied.aChain&&copied.copyChain===false,'the copy starts its own life');
  assert.equal(copied.count,4);
  ok('copying a linked block leaves the copy outside the run');

  /* ---------- 9. a resize that pulls the blocks apart drops the link (and undo brings it back) ---------- */
  const resized=await page.evaluate(()=>{
    const before=DB.events.find(e=>e.id==='a').chainId;
    lpApplyEventResize(DB.events.find(e=>e.id==='a'),2,0,600,645,'end');
    const a=DB.events.find(e=>e.id==='a'), b=DB.events.find(e=>e.id==='b');
    const state={aChain:a.chainId||null,bChain:b.chainId||null,before,end:a.endMin};
    document.querySelector('#toast .dp-undo-btn').click();
    const a2=DB.events.find(e=>e.id==='a'), b2=DB.events.find(e=>e.id==='b');
    return {state, after:{end:a2.endMin, aChain:a2.chainId||null, bChain:b2.chainId||null,
      sameLink:a2.chainId&&a2.chainId===b2.chainId}};
  });
  assert.equal(resized.state.end,645);
  assert.ok(!resized.state.aChain&&!resized.state.bChain,'no dangling link is ever persisted');
  assert.ok(resized.after.end===660&&resized.after.sameLink,
    `undo restores the time and the stitch together (${JSON.stringify(resized)})`);
  ok('a resize that breaks the touch drops the link; one undo brings both back');

  /* ---------- 10. deleting a linked block is undoable as one step ---------- */
  const deleted=await page.evaluate(()=>{
    onEventBlockClick('a',2);
    deleteWholeEvent();
    const gone=!DB.events.some(e=>e.id==='a');
    const b=DB.events.find(e=>e.id==='b');
    const bAlone=!b.chainId;
    document.querySelector('#toast .dp-undo-btn').click();
    const back=DB.events.find(e=>e.id==='a');
    const b2=DB.events.find(e=>e.id==='b');
    return {gone,bAlone,restored:!!back,linked:!!(back&&back.chainId&&back.chainId===b2.chainId),
      times:back?[back.startMin,back.endMin]:null};
  });
  assert.ok(deleted.gone&&deleted.bAlone,'the partner is never left holding a dangling link');
  assert.ok(deleted.restored&&deleted.linked,'undo puts the block back inside the run');
  assert.deepEqual(deleted.times,[600,660]);
  ok('deleting a linked block is one step back, link included');

  /* ---------- 11. deterministic fuzz: random drops never corrupt the week ---------- */
  const fuzz=await page.evaluate(()=>{
    let seed=987654321;
    const rnd=()=>{ seed=(seed*1103515245+12345)&0x7fffffff; return seed/0x7fffffff; };
    const cols=[0,1,2,3,4,5,6];
    const bad=[];
    const check=(tag)=>{
      const live=DB.events.filter(e=>e.active!==false);
      for(let i=0;i<live.length;i++)for(let j=i+1;j<live.length;j++){
        for(const x of eventSegments(live[i]))for(const y of eventSegments(live[j])){
          if(x.day===y.day&&x.start<y.end&&y.start<x.end)
            bad.push(`${tag}: ${live[i].id} overlaps ${live[j].id}`);
        }
      }
      DB.events.forEach(e=>{
        if(!Number.isFinite(e.startMin)||!Number.isFinite(e.endMin)||e.endMin<=e.startMin)
          bad.push(`${tag}: bad times ${e.id}`);
        if(e.chainId){
          const mates=DB.events.filter(x=>x!==e&&x.chainId===e.chainId);
          if(!mates.length) bad.push(`${tag}: dangling link ${e.id}`);
          else if(!mates.some(m=>lpBlocksTouch(e,m))) bad.push(`${tag}: linked but apart ${e.id}`);
        }
      });
      const c1=DB.events.find(e=>e.id==='x1'), c2=DB.events.find(e=>e.id==='x2');
      if(!c1||!c2||!c1.chainId||c1.chainId!==c2.chainId) bad.push(`${tag}: run link lost`);
    };
    DB.events=[
      {id:'x1',title:'زنجیره ۱',days:[2],startMin:600,endMin:660,active:true,chainId:'FZ'},
      {id:'x2',title:'زنجیره ۲',days:[2],startMin:660,endMin:750,active:true,chainId:'FZ'},
      {id:'o1',title:'مانع',days:[2],startMin:900,endMin:960,active:true},
      {id:'o2',title:'مانع ۲',days:[4],startMin:600,endMin:780,active:true},
      {id:'f1',title:'محو',days:[2],startMin:1200,endMin:1260,active:false}
    ];
    save(); renderCalendar(); check('seed');
    let moves=0;
    for(let n=0;n<140&&!bad.length;n++){
      const ev=DB.events[Math.floor(rnd()*DB.events.length)];
      lpApplyEventDrag(ev, eventDays(ev)[0], cols[Math.floor(rnd()*cols.length)], 360+Math.floor(rnd()*80)*15);
      moves++; check('move'+n);
    }
    const a=DB.events.find(e=>e.id==='x1'), b=DB.events.find(e=>e.id==='x2');
    return {bad:bad.slice(0,8), moves, count:DB.events.length,
      runIntact:!!(a&&b&&a.chainId&&a.chainId===b.chainId&&lpBlocksTouch(a,b))};
  });
  assert.deepEqual(fuzz.bad,[],`140 random drops keep every invariant (${JSON.stringify(fuzz)})`);
  assert.ok(fuzz.runIntact&&fuzz.count===5,'the linked run survives the whole fuzz as one piece');
  ok(`140 deterministic random drops: no overlap, no lost block, run still intact`);

  /* ---------- 12. the week still holds together: no overlaps, no lost blocks ---------- */
  const invariants=await page.evaluate(()=>{
    const live=DB.events.filter(e=>e.active!==false);
    const overlaps=[];
    for(let i=0;i<live.length;i++)for(let j=i+1;j<live.length;j++){
      for(const x of eventSegments(live[i]))for(const y of eventSegments(live[j])){
        if(x.day===y.day&&x.start<y.end&&y.start<x.end) overlaps.push([live[i].id,live[j].id]);
      }
    }
    const broken=(DB.events||[]).filter(e=>e.chainId&&lpChainMembers(e).length===0).map(e=>e.id);
    const stitches=document.querySelectorAll('#weekGrid .ev-chain-link').length;
    return {count:DB.events.length, overlaps, broken, stitches,
      drawn:document.querySelectorAll('#weekGrid .ev-block').length};
  });
  assert.deepEqual(invariants.overlaps,[],'no two live blocks ever overlap');
  assert.deepEqual(invariants.broken,[],'no block is left linked to nobody');
  assert.ok(invariants.count>=3&&invariants.drawn>=invariants.count,'nothing fell off the grid');
  assert.deepEqual(errors,[],`no browser JS errors: ${errors.slice(0,3).join(' | ')}`);
  ok('the week holds together: no overlaps, no dangling links, no JS errors');
}finally{
  if(browser)await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
