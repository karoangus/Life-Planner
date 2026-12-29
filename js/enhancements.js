/* ============================================================
   Life Planner — enhancements: settings UI (font/UI scale,
   themes), backup & restore, update dialog
   Load order: after core.js.
   ============================================================ */

/* ============ LIFE PLANNER v7.1 ENHANCEMENTS ============ */
const LP_FONT_KEY = 'lifePlannerFontSize_v2';
const LP_UI_SCALE_KEY = 'lifePlannerUIScale_v1';
const LP_PHONE_LAYOUT_KEY = 'lifePlannerPhoneLayout_v1';
function applyPhoneLayout(){
  const enabled = localStorage.getItem(LP_PHONE_LAYOUT_KEY) === '1';
  document.documentElement.classList.toggle('lp-phone', enabled);
  const box = document.getElementById('settingsPhoneLayout');
  if(box) box.checked = enabled;
}
function setSettingsPhoneLayout(enabled){
  localStorage.setItem(LP_PHONE_LAYOUT_KEY, enabled ? '1' : '0');
  closeSheet();
  applyPhoneLayout();
  if(document.getElementById('view-calendar')?.classList.contains('active')) renderCalendar();
}
window.setSettingsPhoneLayout = setSettingsPhoneLayout;
window.applyPhoneLayout = applyPhoneLayout;
const LP_UI_SCALES = { small:0.90, medium:1, large:1.10, xlarge:1.20 };
function applyLPUIScale(){ const key=localStorage.getItem(LP_UI_SCALE_KEY)||'medium'; document.documentElement.style.setProperty('--lp-ui-scale', String(LP_UI_SCALES[key]||1)); }
const LP_MANUAL_XP_TAG = 'lifePlannerManualXp_v1';
const LP_FONT_SCALES = { small:0.90, medium:1, large:1.10, xlarge:1.20 };

function applyLPFontScale(){
  const key = localStorage.getItem(LP_FONT_KEY) || 'medium';
  const scale = LP_FONT_SCALES[key] || 1;
  document.documentElement.style.setProperty('--lp-font-scale', String(scale));
  document.documentElement.style.setProperty('--lp-base-font-size', `calc(clamp(13px, 2.5vw, 16px) * ${scale})`);
}

function ensureV64Data(){
  if(!DB.motivation || typeof DB.motivation!=='object') DB.motivation={mood:'energize',custom:'',decks:{}};
  if(typeof DB.motivation.custom!=='string') DB.motivation.custom='';
  if(!DB.motivation.decks || typeof DB.motivation.decks!=='object' || Array.isArray(DB.motivation.decks)) DB.motivation.decks={};
  if(!Array.isArray(DB.pomodoro?.manualData)){
    if(!DB.pomodoro || typeof DB.pomodoro!=='object') DB.pomodoro={settings:{focusMin:25,breakMin:5,goalMinutes:0},session:null,history:{},pendingNext:null};
    DB.pomodoro.manualData=[];
  }
  if(!Array.isArray(DB.pomodoro.sessionHistory)) DB.pomodoro.sessionHistory=[];
  if(typeof migrateLegacyManualPomoData==='function') migrateLegacyManualPomoData();
}

function renderMotivationV64(){
  if(typeof renderMotivation==='function') renderMotivation();
}

function renderSettings(){
  ensureV64Data();
  applyPhoneLayout();
  const font=document.getElementById('settingsFontSize');
  if(font) font.value=localStorage.getItem(LP_FONT_KEY)||'medium';
  const ui=document.getElementById('settingsUIScale');
  if(ui) ui.value=localStorage.getItem(LP_UI_SCALE_KEY)||'medium';
  const themeMenu=document.getElementById('settingsThemeList');
  if(themeMenu){
    const active=localStorage.getItem(THEME_KEY)||'dark';
    const owned=(DB.themes&&Array.isArray(DB.themes.owned))?DB.themes.owned:['dark','light'];
    const entries=Object.entries(THEME_META);
    themeMenu.innerHTML=entries.map(([id,meta])=>{
      const isActive=id===active, isOwned=owned.includes(id);
      return `<button type="button" class="settings-theme-option ${isActive?'active':''} ${isOwned?'':'locked'} ${id==='auroraPrism'?'settings-theme-aurora':''}" data-theme-id="${esc(id)}">
        <span class="theme-option-swatch" style="background:${meta.swatch}"></span>
        <span class="theme-option-name">${esc(meta.icon+' '+meta.label)}</span>
        <span class="theme-option-state">${isActive?'✅ فعال':isOwned?'انتخاب':'🔒 قفل'}</span>
      </button>`;
    }).join('');
    themeMenu.querySelectorAll('[data-theme-id]').forEach(btn=>btn.onclick=()=>{
      const id=btn.dataset.themeId;
      if(!(DB.themes?.owned||[]).includes(id)){
        toast('🔒 این تم هنوز باز نشده؛ از XP Shop آن را باز کن');
        return;
      }
      useTheme(id);
      renderSettings();
      toast(`🎨 تم ${THEME_META[id]?.label||id} فعال شد`);
    });
  }
  if(typeof renderNotifSettings==='function') renderNotifSettings(); // v24.30
  const ver=document.getElementById('settingsVersion'); if(ver) ver.textContent=LP_APP_VERSION;
}
function openSettings(){
  showView('settings');
  renderSettings();
}
window.openSettings=openSettings;

function openSettingsBackup(){
  const btn=document.getElementById('exportBtn');
  if(btn){btn.click();return;}
  if(typeof exportBackup==='function') exportBackup();
}
function openSettingsImport(){
  const input=document.getElementById('importFile');
  if(input) input.click();
}
function openSettingsNav(){
  if(typeof openPinnedNavSettings==='function') openPinnedNavSettings();
  else toast('⚠️ شخصی‌سازی نوار پایین در دسترس نیست');
}
function settingsToggleTheme(){
  if(typeof toggleTheme==='function') toggleTheme();
  renderSettings();
}
function setSettingsFontSize(v){
  if(!LP_FONT_SCALES[v]) return;
  localStorage.setItem(LP_FONT_KEY,v);
  applyLPFontScale();
  toast('🔤 اندازه فونت ذخیره شد');
}
function setSettingsUIScale(v){
  if(!LP_UI_SCALES[v]) return;
  localStorage.setItem(LP_UI_SCALE_KEY,v);
  applyLPUIScale();
  toast('🧩 اندازه رابط کاربری ذخیره شد');
}

function openCustomMotivationComposer(){
  ensureV64Data();
  const box=document.getElementById('motivationCustomBox');
  const input=document.getElementById('dashboardMotivationInput');
  if(!box)return;
  box.classList.add('open');
  /* v21.3 — the composer moved inside the mood picker, and the two are
     alternatives: writing your own line replaces the mood. Closing the picker
     leaves one thing on screen at a time. */
  const picker=document.getElementById('moodPicker');
  if(picker) picker.style.display='none';
  /* v21 — no focus(): the composer slides open with the keyboard closed and
     the user taps the box when they want to write (see js/v21.js). */
  if(input){ input.value=DB.motivation.custom||''; }
}
function saveDashboardCustomMotivation(){
  ensureV64Data();
  const input=document.getElementById('dashboardMotivationInput');
  DB.motivation.custom=(input?.value||'').trim().slice(0,220);
  save();
  document.getElementById('motivationCustomBox')?.classList.remove('open');
  toast(DB.motivation.custom?'✅ پیام سفارشی اعمال شد':'🎲 پیام‌های رندوم فعال شدند');
}
function resetCustomMotivationFromDashboard(){
  ensureV64Data();
  DB.motivation.custom='';
  save();
  document.getElementById('motivationCustomBox')?.classList.remove('open');
  toast('🎲 پیام‌های انگیزشی رندوم دوباره فعال شدند');
}

/* Manual study -> existing XP system, deliberately capped to reduce abuse. */
function awardManualStudyXP(minutes, date){
  if(!minutes || minutes<1 || date!==todayISO()) return 0;
  const usedKey = LP_MANUAL_XP_TAG + '_' + date;
  const used = Number(localStorage.getItem(usedKey)||0);
  const maxDaily = 60;
  const base = Math.min(30, Math.floor(minutes/5));
  const award = Math.max(0, Math.min(base, maxDaily-used));
  if(award<=0) return 0;
  localStorage.setItem(usedKey,String(used+award));
  addXP(award);
  return award;
}

/* Mouse grab-to-scroll. Touch keeps its native scrolling; controls and calendar
   blocks keep their own gestures. An empty hour is still clickable until the
   mouse has actually moved far enough to scroll.

   v24.31 — RIGHT-button drag scrolls from ANYWHERE in the app (buttons, chips,
   cards, headers…), not only on empty space: holding the right button and
   dragging moves the nearest scrollable area under the pointer, and any
   leftover movement passes on to the next scrollable area outside it. Left
   clicks keep their old behaviour exactly, so ordinary clicks never change.
   Text fields keep the right button for their own menu. After a right-drag the
   context menu is suppressed, so a scroll never ends with a popup. */
(function enableMousePan(){
  const root=document.documentElement;
  const controls='a,button,input,textarea,select,label,summary,[contenteditable],[draggable="true"],[role="button"],[onclick],.chip-opt,.ev-block,#pomoCircle,#notePopBody,.daily-checklist-details-note';
  const textFields='input,textarea,select,[contenteditable]';
  let pan=null, suppressButton=null, rightPanEndedAt=0;

  function canScroll(el){
    const cs=getComputedStyle(el);
    const oy=/(auto|scroll|overlay)/.test(cs.overflowY), ox=/(auto|scroll|overlay)/.test(cs.overflowX);
    return (oy && el.scrollHeight>el.clientHeight+1) || (ox && el.scrollWidth>el.clientWidth+1);
  }
  // every scrollable ancestor of the press, innermost first, then the page
  function scrollChain(from){
    const out=[];
    for(let el=from; el && el!==document.body && el!==root; el=el.parentElement){
      if(el.nodeType===1 && canScroll(el)) out.push(el);
    }
    out.push(document.scrollingElement||root);
    return out;
  }
  // scroll the innermost area that still has room; what it cannot take goes on outward
  function scrollChainBy(chain, dx, dy){
    let rx=dx, ry=dy;
    for(const el of chain){
      if(!rx && !ry) break;
      const x0=el.scrollLeft, y0=el.scrollTop;
      if(ry) el.scrollTop=y0+ry;
      if(rx) el.scrollLeft=x0+rx;
      rx-=el.scrollLeft-x0; ry-=el.scrollTop-y0;
    }
  }

  function finish(e){
    if(!pan || (e.pointerId!=null && e.pointerId!==pan.id)) return;
    const {box,id,active,button}=pan;
    pan=null;
    if(!active) return;
    root.classList.remove('lp-panning');
    if(box.hasPointerCapture(id)) box.releasePointerCapture(id);
    if(button===2){ rightPanEndedAt=Date.now(); return; }
    if(e.type==='pointerup'){
      // Only swallow this release, not the next click on a calendar slot.
      suppressButton=button;
      setTimeout(()=>{ suppressButton=null; },0);
    }
  }
  document.addEventListener('pointerdown', e=>{
    suppressButton=null;
    if(pan || e.pointerType!=='mouse' || (e.button!==0 && e.button!==2) ||
       e.defaultPrevented || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || lpGestureBusy()) return;
    const target=e.target;
    if(!(target instanceof Element)) return;
    if(e.button===2){
      // right button: from anywhere, except inside a text field
      if(target.closest(textFields)) return;
      if(window.getSelection()?.isCollapsed===false) return;
      const chain=scrollChain(target);
      if(!chain.some(el=>el.scrollHeight>el.clientHeight+1 || el.scrollWidth>el.clientWidth+1)) return;
      pan={id:e.pointerId,button:2,box:chain[0],chain,x:e.clientX,y:e.clientY,active:false,horiz:true};
      return;
    }
    // left button: unchanged rules
    if(target.closest(controls) && !target.closest('.sheet-nav-item')) return;
    const panel=target.closest('.sheet-body,.modal');
    if(!panel && !target.closest('.main') && !target.matches('html,body,.app')) return;
    const box=panel || document.scrollingElement;
    if(!box || box.scrollHeight<=box.clientHeight) return;
    pan={id:e.pointerId,button:0,box,chain:[box],x:e.clientX,y:e.clientY,active:false,horiz:false};
  });
  document.addEventListener('pointermove', e=>{
    if(!pan || e.pointerId!==pan.id) return;
    if(!(e.buttons & (pan.button===0 ? 1 : 2))) return finish(e);
    const dx=e.clientX-pan.x, dy=e.clientY-pan.y;
    if(!pan.active){
      if(Math.max(Math.abs(dx),Math.abs(dy))<6) return;
      if(!pan.horiz && Math.abs(dx)>Math.abs(dy)) return finish(e); // horizontal text selection
      lpCancelCalScroll();
      pan.active=true;
      root.classList.add('lp-panning');
      window.getSelection()?.removeAllRanges();
      if(e.isTrusted) pan.box.setPointerCapture(pan.id);
    }
    // content follows the pointer: dragging down scrolls up, and so on
    scrollChainBy(pan.chain, pan.horiz ? -dx : 0, -dy);
    pan.x=e.clientX;
    pan.y=e.clientY;
  },{passive:true});
  for(const type of ['pointerup','pointercancel','lostpointercapture']) document.addEventListener(type,finish);
  window.addEventListener('blur',finish);
  document.addEventListener('click', e=>{
    if(suppressButton===0){ e.preventDefault(); e.stopPropagation(); }
  },true);
  document.addEventListener('contextmenu', e=>{
    // Only a right-drag that really scrolled (or one that just ended) loses its
    // menu; a plain right click keeps it. Shift always keeps the menu.
    if(e.shiftKey) return;
    if((pan && pan.button===2 && pan.active) || Date.now()-rightPanEndedAt<800) e.preventDefault();
  });
  document.addEventListener('auxclick', e=>{
    if(e.button===2 && !e.shiftKey && Date.now()-rightPanEndedAt<800) e.preventDefault();
  });
})();

/* ============ APP UPDATE CHECK ============ */
let lpV64UpdateShown=false;
function showLifePlannerUpdate(v){
  if(lpV64UpdateShown || String(v)===LP_APP_VERSION) return;
  lpV64UpdateShown=true;
  const x=document.createElement('div');
  x.id='lpUpdateNotice'; x.dir='rtl';
  x.style.cssText='position:fixed;left:12px;right:12px;bottom:74px;z-index:99999;background:var(--bg2);border:1px solid var(--neon);border-radius:14px;padding:12px;box-shadow:0 10px 35px rgba(0,0,0,.3);display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;';
  x.innerHTML=`<div><b>🆕 نسخه جدید Life Planner</b><div style="color:var(--txt-dim)">نسخه ${esc(v)} آماده است.</div></div><button class="btn" id="lpUpdateNow">به‌روزرسانی</button>`;
  document.body.appendChild(x);
  document.getElementById('lpUpdateNow').onclick=async()=>{
    try{
      const reg=await navigator.serviceWorker?.getRegistration();
      if(reg){ await reg.update(); if(reg.waiting) reg.waiting.postMessage({type:'SKIP_WAITING'}); }
      if('caches' in window){ const keys=await caches.keys(); await Promise.all(keys.filter(k=>k!=='life-planner-cache-v40').map(k=>caches.delete(k))); }
    }catch(_){ }
    location.reload();
  };
}
async function checkLifePlannerUpdate(){
  try{
    const r=await fetch('app-version.json?t='+Date.now(),{cache:'no-store'});
    if(!r.ok)return;
    const v=String((await r.json()).version||'');
    if(v&&v!==LP_APP_VERSION)showLifePlannerUpdate(v);
  }catch(_){ }
}

/* v6.4 replaces the v6.2 appended body injection with a real view inside the app. */
document.addEventListener('DOMContentLoaded',()=>{
  applyLPFontScale();
  applyLPUIScale();
  ensureV64Data();
  if(typeof renderPinnedNav==='function') renderPinnedNav();
  if(typeof renderAll==='function') renderAll();
  renderSettings();
  checkLifePlannerUpdate();
  setInterval(lpKeepAlive(checkLifePlannerUpdate),180000);
  setTimeout(renderSettings,80);
});

/* Keep direct theme changes reflected in Settings. */
const _origUseThemeV64 = window.useTheme;
if(typeof _origUseThemeV64==='function'){
  window.useTheme=function(theme){ _origUseThemeV64(theme); renderSettings(); };
}
