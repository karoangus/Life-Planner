/** Regression tests for category chip highlighting in the event form. */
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
  await page.setViewport({width:400,height:650});
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  const cdp=await page.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker',{bypass:true});
  // Prevent the update worker from reloading the page while assertions run.
  await page.evaluateOnNewDocument(() => { navigator.serviceWorker.register = () => Promise.reject(new Error('disabled in test')); });
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'load'});
  await page.evaluate(()=>{
    const dismiss=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('فعلاً باس مشخصی ندارم'));
    if(dismiss)dismiss.click();
    DB.categories=[{id:'a',name:'درس',color:'#00ff00'},{id:'b',name:'ورزش',color:'#ff0000'}];
    DB.notes=[{id:'n',title:'n',body:'',tag:'x',createdAt:Date.now()}];
    save();showView('calendar');openEventModal();
  });
  const lit=()=>page.evaluate(()=>[...document.querySelectorAll('#eCats .chip-opt.sel')].map(c=>c.dataset.cid));
  const click=id=>page.evaluate(id=>document.querySelector(`#eCats [data-cid="${id}"]`).click(),id);
  await click('a'); assert.deepEqual(await lit(),['a'],'first click lights the chip');
  await click('b'); assert.deepEqual(await lit(),['b'],'switching moves the highlight');
  await click('b'); assert.deepEqual(await lit(),[],'second click clears it');
  await click('a'); await click('__add__');
  assert.deepEqual(await lit(),['a'],'"new category" keeps the current selection');
  console.log('✅ event category chips light up immediately');
  const noteTags=await page.evaluate(()=>{
    closeCatManager();closeModal('eventModalBg');showView('notes');renderNotes();
    document.querySelectorAll('#noteTagFilter .chip-opt')[1].click();
    return [...document.querySelectorAll('#noteTagFilter .chip-opt')].map(c=>c.classList.contains('sel'));
  });
  assert.deepEqual(noteTags,[false,true]);
  console.log('✅ note tag filter keeps its highlight');
  assert.deepEqual(errors,[]);
}finally{
  if(browser)await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
