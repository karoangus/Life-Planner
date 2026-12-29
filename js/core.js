/* ============================================================
   Life Planner — core: theme, store (DB), rendering,
   gamification (XP, quests, city, boss, crisis), update check
   Load order: MUST be first.
   ============================================================ */

/* The one «↩️ برگرداندن» step that is currently on screen. It is declared
   here (var → hoisted, initialised before any code runs) because toast()
   reads it, and toast() can fire while the rest of this file is still being
   evaluated. v24.21: the bottom message popup is gone — this record is what
   makes the small undo pill appear instead. */
var lpEventUndoRecord = null;

/* ============ THEME ============ */
const THEME_KEY = 'lifePlannerAI_theme';
const THEME_META = {
  dark:          { label:'تم تاریک',       icon:'🌙', cost:0,   color:'#070a14', swatch:'linear-gradient(135deg,#00e5ff,#8b6bff)' },
  light:         { label:'تم روشن',        icon:'☀️', cost:0,   color:'#f3f5fb', swatch:'linear-gradient(135deg,#0891b2,#7c3aed)' },
  neonPurple:    { label:'بنفش نئون',      icon:'💜', cost:200, color:'#140a24', swatch:'linear-gradient(135deg,#e64dff,#6d28d9)' },
  fireSunset:    { label:'غروب آتشین',     icon:'🌇', cost:300, color:'#1a0e12', swatch:'linear-gradient(135deg,#ff7a3d,#c0257a)' },
  legendaryGold: { label:'طلایی افسانه‌ای', icon:'👑', cost:500, color:'#0f0a04', swatch:'linear-gradient(135deg,#ffd76b,#e69500)' },
  /* v22 — the endgame theme: 4x the price of Legendary Gold on purpose.
     Its palette lives in css/app.css + css/design-system.css and every
     animation in css/v22.css, all scoped to [data-theme="auroraPrism"],
     so the other six themes never pay for it. */
  auroraPrism:   { label:'شفق منشوری',     icon:'🌌', cost:2000, color:'#050816', swatch:'linear-gradient(135deg,#2df2c4 0%,#38cfff 32%,#8b7cff 62%,#ff7ad9 85%,#ffd76b 100%)' },
};
function applyTheme(theme){
  const meta = THEME_META[theme] || THEME_META.dark;
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('themeIcon').textContent = meta.icon;
  document.getElementById('themeLabel').textContent = meta.label;
  const metaTag = document.querySelector('meta[name="theme-color"]');
  if(metaTag) metaTag.setAttribute('content', meta.color);
}
function toggleTheme(){
  const owned = (typeof DB!=='undefined' && DB.themes && DB.themes.owned) || ['dark','light'];
  const current = localStorage.getItem(THEME_KEY) || 'dark';
  const idx = owned.indexOf(current);
  const next = owned[(idx+1) % owned.length] || 'dark';
  localStorage.setItem(THEME_KEY, next);
  applyTheme(next);
  
}
function useTheme(theme){
  localStorage.setItem(THEME_KEY, theme);
  applyTheme(theme);
  renderXPShop();
  
}
applyTheme(localStorage.getItem(THEME_KEY) || 'dark');
const _themeToggleBtn = document.getElementById('themeToggleBtn'); if(_themeToggleBtn) _themeToggleBtn.onclick = toggleTheme;

/* ============ STORE ============ */
const STORE_KEY = 'lifePlannerAI_v1';
/* Quest cooldowns — declared HERE, before loadStore() and the DB migrations
   below run, on purpose. questCooldownMs() reads these constants, and
   rebasePendingQuestWait() may legitimately be reached while the store is
   still being normalized. When these lived further down the file (v24.27),
   an upgrading user whose pending wait was under 40 minutes hit
   "Cannot access 'QUEST_COOLDOWN_MIN' before initialization" (TDZ) during
   boot: the rest of this script never ran, the first render never happened
   and the app sat on its boot skeletons forever — stuck on «loading».
   v13: quest cooldown is 60 minutes; each level of the "Faster Quests"
   skill reduces it by 4 minutes (min 40 minutes). Honest decline / time
   off uses the 40-minute break (see questDeclineCooldownMs() below). */
const QUEST_COOLDOWN_MIN = 60;
const QUEST_COOLDOWN_STEP_MIN = 4;
const QUEST_DECLINE_COOLDOWN_MIN = 40;
const DAILY_CHECKLIST_PRIORITIES = ['critical','high','medium','low'];
function normalizeDailyChecklists(value){
  if(!value || typeof value!=='object' || Array.isArray(value)) return {};
  const clean={};
  Object.entries(value).forEach(([date,items])=>{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(items)) return;
    clean[date]=items.filter(item=>item && typeof item==='object' && typeof item.title==='string' && item.title.trim())
      .map(item=>({
        id:/^[a-z0-9_-]{1,64}$/i.test(String(item.id||'')) ? String(item.id) : uid(),
        title:String(item.title).trim().slice(0,120),
        description:typeof item.description==='string'?item.description.slice(0,1600):'',
        priority:DAILY_CHECKLIST_PRIORITIES.includes(item.priority)?item.priority:'medium',
        done:!!item.done,
        created:Number(item.created)||Date.now(),
        doneAt:Number(item.doneAt)||null
      }));
  });
  return clean;
}
function loadStore(){
  let db = { tasks:[], habits:[], goals:[], notes:[], events:[], rewards:[], dayPlans:{}, dailyChecklists:{}, xp:0, level:1, history:{}, quest:null, stats:null };
  try{
    const raw = localStorage.getItem(STORE_KEY);
    if(raw){ const parsed = JSON.parse(raw); db = Object.assign(db, parsed); }
  }catch(e){}
  // guarantee every array/object field is never undefined
  if(!Array.isArray(db.tasks))   db.tasks   = [];
  if(!Array.isArray(db.habits))  db.habits  = [];
  if(!Array.isArray(db.goals))   db.goals   = [];
  if(!Array.isArray(db.notes))   db.notes   = [];
  if(!Array.isArray(db.events))  db.events  = [];
  /* v24.8 — personal recurring rewards. Older stores/backups start empty. */
  if(!Array.isArray(db.rewards)) db.rewards = [];
  /* v24.11 — You VS You manual yesterday stats. Older stores/backups start empty. */
  if(!db.yvyDaily || typeof db.yvyDaily !== 'object' || Array.isArray(db.yvyDaily)) db.yvyDaily = {};
  if(typeof db.history !== 'object' || Array.isArray(db.history)) db.history = {};
  if(typeof db.xp    !== 'number') db.xp    = 0;
  if(typeof db.level !== 'number' || db.level < 1) db.level = 1;
  if(typeof db.streakShieldActive !== 'boolean') db.streakShieldActive = true;
  /* v18.1 — per-day plans («برنامه روز»), kept completely apart from db.tasks.
     Old backups simply have no dayPlans key, so an empty map is created. */
  if(!db.dayPlans || typeof db.dayPlans !== 'object' || Array.isArray(db.dayPlans)) db.dayPlans = {};
  Object.keys(db.dayPlans).forEach(k=>{
    const e = db.dayPlans[k];
    if(!e || typeof e !== 'object' || Array.isArray(e)){ delete db.dayPlans[k]; return; }
    if(!Array.isArray(e.items)) e.items = [];
    e.items = e.items
      .filter(i => i && typeof i === 'object' && typeof i.title === 'string' && i.title.trim())
      .map(i => ({
        id: i.id || uid(),
        title: String(i.title).slice(0,120),
        done: !!i.done,
        time: /^\d{2}:\d{2}$/.test(String(i.time||'')) ? String(i.time) : '',
        star: !!i.star,
        created: Number(i.created) || Date.now(),
        doneAt: Number(i.doneAt) || null
      }));
    if(typeof e.note !== 'string') e.note = '';
    if(!e.items.length && !e.note.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(k)) delete db.dayPlans[k];
  });
  db.dailyChecklists = normalizeDailyChecklists(db.dailyChecklists);
  if(!db.dayPlanPrefs || typeof db.dayPlanPrefs !== 'object' || Array.isArray(db.dayPlanPrefs)) db.dayPlanPrefs = {};
  if(typeof db.dayPlanPrefs.showDone !== 'boolean') db.dayPlanPrefs.showDone = true;
  if(typeof db.dayPlanPrefs.showLinked !== 'boolean') db.dayPlanPrefs.showLinked = false;
  // ensure each task has extraDeadlines, subtasks, workflow status and inbox flag
  db.tasks.forEach(t=>{
    if(!Array.isArray(t.extraDeadlines)) t.extraDeadlines=[];
    if(!Array.isArray(t.subtasks)) t.subtasks=[];
    if(!t.status) t.status='notstarted';
    if(typeof t.inbox !== 'boolean') t.inbox = false;
  });
  return db;
}
let DB = loadStore();
DB.notes.forEach(n=>{ if(typeof n.pinned!=='boolean') n.pinned=false; if(!n.updatedAt) n.updatedAt=n.date||todayISO(); });
DB.events.forEach(e=>{ if(typeof e.reminder!=='boolean') e.reminder=false; /* v24.12 */ if(typeof e.active!=='boolean') e.active=true; });
// v12.1 — user-defined categories with a default color (used by events & tasks)
if(!Array.isArray(DB.categories)) DB.categories=[];
DB.categories.forEach(c=>{ if(!c.id) c.id=uid(); if(!c.color) c.color='#00e5ff'; if(typeof c.name!=='string') c.name=''; });
/* v24.22 — rest blocks («بلوک استراحت»): one shared color for every plain
   rest block in the week. Older stores simply have no such key. */
if(typeof DB.restColor!=='string' || !/^#[0-9a-fA-F]{6}$/.test(DB.restColor)) DB.restColor='#8b6bff';
// Defensive migration for data created by older/broken builds.
if(!DB.motivation || typeof DB.motivation!=='object') DB.motivation = { mood:'energize', custom:'', decks:{} }; if(typeof DB.motivation.custom!=='string') DB.motivation.custom = ''; if(!DB.motivation.decks || typeof DB.motivation.decks!=='object' || Array.isArray(DB.motivation.decks)) DB.motivation.decks = {};
if(!DB.stats || typeof DB.stats!=='object') DB.stats = { tasksCompleted:0, questsCompleted:0, bestStreak:0 };
if(!DB.quest || typeof DB.quest!=='object') DB.quest = { current:null, nextAt:Date.now()+60*60*1000, waitStart:Date.now(), bags:{} };
if(!DB.pomodoro || typeof DB.pomodoro!=='object') DB.pomodoro = { settings:{focusMin:25,breakMin:5,goalMinutes:0}, session:null, history:{}, pendingNext:null };
if(!Array.isArray(DB.pomodoro.manualData)) DB.pomodoro.manualData = [];
if(!DB.xpBoost || typeof DB.xpBoost!=='object') DB.xpBoost = { activeUntil:0 };
if(!DB.themes || typeof DB.themes!=='object') DB.themes = { owned:['dark','light'] };
if(!Array.isArray(DB.cityBonusItems)) DB.cityBonusItems = [];
if(!DB.skillTiers || typeof DB.skillTiers!=='object') DB.skillTiers = {pomoXp:0,questXp:0,shopDiscount:0,luckyBox:0,criticalBonus:0,streakGuard:0,questCooldown:0};
if(!DB.boss || typeof DB.boss!=='object') DB.boss = {active:null,nextAvailableAt:Date.now()};
if(!DB.crisis || typeof DB.crisis!=='object') DB.crisis = {active:false,deadlineAt:0,cooldownUntil:0};
if(!DB.perfectDayHistory || typeof DB.perfectDayHistory!=='object') DB.perfectDayHistory = {};
if(!DB.dailyGoalProgress || typeof DB.dailyGoalProgress!=='object') DB.dailyGoalProgress = {};
if(!DB.streakShields || typeof DB.streakShields!=='number') DB.streakShields = 0;
if(typeof DB.streakShieldActive!=='boolean') DB.streakShieldActive = true;
if(!DB.streakShieldWeekly || typeof DB.streakShieldWeekly!=='object') DB.streakShieldWeekly = { weekStart: weekStartMs(), count: 0 };
if(typeof DB.streakShieldWeekly.weekStart!=='number') DB.streakShieldWeekly.weekStart = weekStartMs();
if(typeof DB.streakShieldWeekly.count!=='number') DB.streakShieldWeekly.count = 0;
if(typeof DB.skillPoints!=='number') DB.skillPoints = 0;
if(typeof DB.xpWallet!=='number') DB.xpWallet = DB.stats.totalXPEarned || 0;
if(!DB.quest){ DB.quest = { current:null, nextAt: Date.now()+60*60*1000, waitStart: Date.now(), bags:{} }; }
if(DB.quest.waitStart===undefined) DB.quest.waitStart = Date.now();
/* v17: «مرخصی» — when true, no new quest is generated until the user unticks it. */
if(typeof DB.quest.leave!=='boolean') DB.quest.leave = false;
/* v24.28: the pending-wait rebase runs right before the first render at the
   bottom of this file — after every const is initialized and the store is
   fully migrated — never here in the early migration path. */
if(!DB.stats){ DB.stats = { tasksCompleted:0, questsCompleted:0, bestStreak:0 }; }
if(DB.stats.perfectDays===undefined) DB.stats.perfectDays = 0;
if(DB.stats.questsCompletedByDate===undefined) DB.stats.questsCompletedByDate = {};
if(DB.stats.totalXPEarned===undefined) DB.stats.totalXPEarned = 0;
if(DB.stats.weeklyPerfectUnlocked===undefined) DB.stats.weeklyPerfectUnlocked = false;
if(!DB.dailyGoalProgress) DB.dailyGoalProgress = {};
if(!DB.perfectDayHistory) DB.perfectDayHistory = {};
if(!DB.pomodoro){
  DB.pomodoro = { settings:{focusMin:25, breakMin:5, goalMinutes:0}, session:null, history:{}, pendingNext:null };
}
if(!Array.isArray(DB.pomodoro.manualData)) DB.pomodoro.manualData = [];
if(DB.pomodoro.pendingNext===undefined) DB.pomodoro.pendingNext = null;
if(!DB.motivation) DB.motivation = { mood:'energize', custom:'', decks:{} }; if(typeof DB.motivation.custom!=='string') DB.motivation.custom = ''; if(!DB.motivation.decks || typeof DB.motivation.decks!=='object' || Array.isArray(DB.motivation.decks)) DB.motivation.decks = {};
if(DB.xpWallet===undefined) DB.xpWallet = DB.stats.totalXPEarned||0;
if(!DB.xpBoost) DB.xpBoost = { activeUntil:0 };
if(DB.streakShields===undefined) DB.streakShields = 0;
if(DB.streakShieldActive===undefined) DB.streakShieldActive = true;
if(!DB.cityBonusItems) DB.cityBonusItems = [];
if(!DB.themes) DB.themes = { owned:['dark','light'] };
if(DB.lastBackupReminder===undefined) DB.lastBackupReminder = Date.now();
if(DB.lastAutoBackupAt===undefined) DB.lastAutoBackupAt = Date.now();
if(DB.skillPoints===undefined) DB.skillPoints = 0;
if(!DB.skillTiers) DB.skillTiers = { pomoXp:0, questXp:0, shopDiscount:0, luckyBox:0, criticalBonus:0, streakGuard:0, questCooldown:0 };
if(DB.skillTiers.questCooldown===undefined) DB.skillTiers.questCooldown = 0;
if(!DB.boss) DB.boss = { active:null, nextAvailableAt: Date.now() };
if(!DB.crisis) DB.crisis = { active:false, deadlineAt:0, cooldownUntil:0 };
function persist(){ localStorage.setItem(STORE_KEY, JSON.stringify(DB)); }
/* PERF (v16): the repaint is coalesced into one animation frame instead of
   running synchronously inside every save(). Saving itself is unchanged —
   persist() still writes to localStorage immediately. Two effects:
     • a burst of saves inside one frame repaints once, not N times (e.g.
       ticking the last subtask completes the parent task: 2 saves -> 1 paint);
     • a click handler is no longer blocked by a full list rebuild.
   A timer backs the rAF up, so a WebView that throttles rAF still repaints.
   No renderer in this app reads DOM produced by renderAll() right after
   save() — they all re-render their own widget explicitly. */
let __renderPending = false, __renderFallback = 0;
function scheduleRender(){
  if(__renderPending) return;
  __renderPending = true;
  const run = ()=>{
    if(!__renderPending) return;
    __renderPending = false;
    clearTimeout(__renderFallback);
    // A renderer must never be able to break saving or every other part of the app.
    try{ renderAll(); }
    catch(err){ console.error('[Life Planner render error]', err); }
  };
  if(typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  /* Insurance: some WebViews throttle or never run rAF (background tab, exotic
     browser). The repaint must still happen, so a timer backs it up. */
  __renderFallback = setTimeout(run, 250);
}
function save(){
  lpRepairChains(); // v24.21 — never persist a link whose blocks no longer touch
  persist();
  scheduleRender();
}
function uid(){ return Math.random().toString(36).slice(2,10); }
function todayISO(){
  const d = new Date();
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}
let notificationRegPromise=null;
function ensureNotificationRegistration(){
  if(!('serviceWorker' in navigator)) return Promise.resolve(null);
  if(notificationRegPromise) return notificationRegPromise;
  notificationRegPromise = navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(reg=>{
    try{ reg.update(); }catch(_){ }
    return navigator.serviceWorker.ready;
  }).catch(()=>null);
  return notificationRegPromise;
}
function notificationSupported(){
  return ('Notification' in window) && (location.protocol==='https:' || location.hostname==='localhost' || location.hostname==='127.0.0.1');
}
/* v24.29 — can a reminder actually be delivered right now? In the
   Electron shell the main process shows a real Windows toast, so the
   web Notification permission state is NOT a gate there (in packaged
   apps it can stay 'default'/'granted' in ways that mislead — the OS
   toast works regardless). Everywhere else the classic check applies. */
function notificationsUsable(){
  try{
    if(window.electronShell && typeof window.electronShell.nativeNotify==='function') return true;
  }catch(_){}
  return notificationSupported() && Notification.permission==='granted';
}
async function sendNotification(title, body, options={}){
  try{
    if(!notificationSupported()) return false;
    /* v24.30 — the user's own switches (Settings → 🔔 اعلان‌ها). The test
       button passes force:true so it always shows something. */
    if(!options.force && !notifKindOn(options.kind)) return false;
    /* v24.29 — the Electron shell shows a REAL Windows toast from the
       main process. In packaged apps the renderer/SW notification paths
       are unreliable (SW showNotification can resolve without showing
       anything), and this path also fires while the window is hidden in
       the tray. */
    try{
      if(window.electronShell && typeof window.electronShell.nativeNotify==='function'){
        if(await window.electronShell.nativeNotify(title, body)) return true;
      }
    }catch(_){}
    if(Notification.permission!=='granted') return false;
    // v24.27 — the icon is an ABSOLUTE url: a relative path does not resolve
    // in the Electron shell's native notifications (the icon went missing).
    const icon=location.origin+'/icon-192.png';
    const payload={body,icon,badge:icon,dir:'rtl',lang:'fa',tag:options.tag||('lp-'+Date.now()),renotify:!!options.renotify};
    const reg=await ensureNotificationRegistration();
    if(reg){
      try{ await reg.showNotification(title,payload); return true; }
      catch(_){ /* v24.27 — showNotification can reject (environment without
                    SW notifications); fall through to the plain constructor */ }
    }
    const n=new Notification(title,payload); n.onclick=()=>window.focus(); return true;
  }catch(_){ return false; }
}
function notifyPermissionStatus(){
  if(!notificationSupported()) return 'unsupported';
  return Notification.permission;
}
async function requestNotifyPermission(){
  if(!notificationSupported()){ toast('⚠️ نوتیفیکیشن فقط روی نسخه نصب‌شده/HTTPS کار می‌کنه'); renderPomoNotifyStatus(); return; }
  try{
    const permission=await Notification.requestPermission();
    DB.pomodoro.notifications = permission==='granted';
    DB.notifications = {enabled:permission==='granted'};
    persist();
    renderPomoNotifyStatus();
    if(permission==='granted'){
      await ensureNotificationRegistration();
      await sendNotification('🔔 نوتیفیکیشن فعاله!','از این به بعد اعلان‌های مهم Life Planner رو می‌گیری.',{tag:'lp-notify-ready',renotify:false});
    } else if(permission==='denied') toast('⛔ اعلان‌ها مسدود شده‌اند؛ از تنظیمات سایت/گوشی اجازه بده.');
    else toast('🔕 اجازه اعلان داده نشد.');
  }catch(_){ toast('⚠️ فعال‌سازی اعلان ناموفق بود'); }
}
/* v21.7: this line used to be a fixed claim («🔔 نوتیفیکیشن هوشمند فعاله») that
   ignored DB.pomodoro.notifications, and there was no way to turn session
   notifications off. Now the status says what is really true and the switch
   under it is the control. */
function renderPomoNotifyStatus(){
  const el=document.getElementById('pomoNotifyStatus');
  const p=notifyPermissionStatus();
  const allowed = p==='granted';
  const on = allowed && DB.pomodoro.notifications!==false;
  if(el){
    el.textContent = !allowed
      ? (p==='denied' ? '⛔ اجازه‌ی اعلان داده نشده — از تنظیمات سایت/گوشی اجازه بده' : '⛔ اعلان فعال نیست')
      : (on ? '✅ اعلان‌های شروع و پایان جلسه روشن است' : '🔕 اعلان‌های جلسه خاموش است');
  }
  const t=document.getElementById('pomoNotifyToggle');
  if(t){ t.checked = on; t.disabled = !allowed; }
}
function togglePomoNotifications(on){
  DB.pomodoro.notifications = !!on;
  DB.notifications = { enabled: !!on && notifyPermissionStatus()==='granted' };
  persist();
  renderPomoNotifyStatus();
  toast(on ? '🔔 اعلان‌های شروع و پایان جلسه روشن شد' : '🔕 اعلان‌های جلسه خاموش شد');
}

/* ============ v24.30 — NOTIFICATION SWITCHES (Settings → 🔔) ============
   One master switch plus one switch per kind of notification. A missing
   key means ON, so older stores and backups keep working unchanged. The
   pomodoro switch is the existing DB.pomodoro.notifications flag, so the
   two places that control it can never disagree. */
const LP_NOTIF_PREF_KEYS=['master','calendar','quest','rewards'];
function notifPrefOn(key){ return !(DB.notifPrefs && typeof DB.notifPrefs==='object' && DB.notifPrefs[key]===false); }
function notifKindOn(kind){
  if(!notifPrefOn('master')) return false;
  if(!kind || kind==='general' || kind==='pomodoro') return true; // pomodoro has its own flag at the call sites
  return notifPrefOn(kind);
}
function notifStatusText(){
  if(!notifPrefOn('master')) return '🔕 همه‌ی اعلان‌ها خاموش است';
  if(!notificationSupported()) return '⚠️ اعلان روی این محیط در دسترس نیست (نیاز به نسخه نصب‌شده یا HTTPS)';
  try{ if(window.electronShell && typeof window.electronShell.nativeNotify==='function') return '✅ اعلان‌ها از طریق سیستم (اعلان ویندوز) فعال‌اند'; }catch(_){}
  const p=Notification.permission;
  if(p==='granted') return '✅ اعلان‌های مرورگر فعال‌اند';
  if(p==='denied') return '⛔ اجازه‌ی اعلان داده نشده — از تنظیمات سایت/گوشی اجازه بده';
  return '🔔 هنوز اجازه نگرفته‌ام — با روشن کردن هر گزینه از تو می‌پرسم';
}
function renderNotifSettings(){
  const card=document.getElementById('notifSettingsCard');
  if(!card) return;
  const master=notifPrefOn('master');
  const st=document.getElementById('notifStatusText');
  if(st) st.textContent=notifStatusText();
  const map={master:notifPrefOn('master'), calendar:notifPrefOn('calendar'), pomodoro:DB.pomodoro?.notifications!==false, quest:notifPrefOn('quest'), rewards:notifPrefOn('rewards')};
  Object.keys(map).forEach(k=>{
    const box=document.getElementById('notifPref-'+k);
    if(!box) return;
    box.checked=!!map[k];
    if(k!=='master') box.disabled=!master;
  });
  card.classList.toggle('notif-muted', !master);
}
async function setNotifPref(kind,on){
  on=!!on;
  if(kind==='pomodoro'){
    togglePomoNotifications(on);
  }else{
    if(!LP_NOTIF_PREF_KEYS.includes(kind)) return;
    if(!DB.notifPrefs||typeof DB.notifPrefs!=='object') DB.notifPrefs={};
    DB.notifPrefs[kind]=on;
    persist();
  }
  // switching something ON needs the browser permission first (not in the shell)
  if(on && notificationSupported() && !notificationsUsable()){
    if(Notification.permission==='default') await requestNotifyPermission();
    else toast('⛔ اجازه‌ی اعلان داده نشده — از تنظیمات سایت/گوشی اجازه بده');
  }
  renderNotifSettings();
  if(kind==='calendar'||kind==='master'){ lpCalRenderSig=''; if(typeof renderCalendar==='function') renderCalendar(); }
  if(kind!=='pomodoro') toast(on?'🔔 روشن شد':'🔕 خاموش شد');
}
async function lpSendTestNotification(){
  if(!notificationSupported()){ toast('⚠️ اعلان روی این محیط در دسترس نیست'); return; }
  if(!notificationsUsable()){
    if(Notification.permission==='default') await requestNotifyPermission();
    if(!notificationsUsable()){ toast('⛔ اول اجازه‌ی اعلان را بده، بعد آزمایش کن'); renderNotifSettings(); return; }
  }
  const ok=await sendNotification('🔔 اعلان آزمایشی Life Planner','اگر این را می‌بینی، اعلان‌ها درست کار می‌کنند ✅',{force:true,tag:'lp-test-'+Date.now(),renotify:false});
  toast(ok?'✅ اعلان آزمایشی فرستاده شد':'⚠️ ارسال نشد؛ تنظیمات اعلان ویندوز را بررسی کن');
}

/* ============ v24.21 — NO MORE MESSAGE POPUP ============
   Every action used to push a strip up from the bottom of the screen; on a
   phone that covered the very block you had just moved. Now:

     • the text is still written into #toast (the translation layer, the
       announcements and the tests all read it from there, and a screen
       reader still hears it) — but the strip only becomes VISIBLE when it
       carries the small «↩️ برگرداندن» button, and even then the words are
       clipped out of sight, so what shows up is the button alone: small,
       in one fixed place, gone with its undo window;
     • a message that arrives while an undo is on screen never pushes that
       button away — it is recorded next to it instead;
     • a refused action still has to say «no»: an open sheet gets a short
       shake (lpNudgeFeedback) and a calendar block flashes red
       (lpFlashRefused), never a banner across the page.

   ms is optional: an undo-able action keeps its pill on screen a little
   longer so the «برگرداندن» button can actually be tapped. */
function toast(msg, ms){
  const t=document.getElementById('toast'); if(!t) return;
  const text=String(msg==null?'':msg);
  const wantsUndo=text.indexOf('dp-undo-btn')>=0;
  const live=wantsUndo?null:t.querySelector('.dp-undo-btn');
  /* Only a pill that is actually on screen keeps its place; a button whose
     timer already ran out must never pop back up. */
  const keep=!!(live && lpEventUndoRecord && t.classList.contains('show'));
  let html=wantsUndo?text:`<span class="lp-toast-msg">${text}</span>`;
  if(keep){
    const m=t.querySelector('.dp-undo-msg');
    if(m) html+=m.outerHTML;
    html+=live.outerHTML;
  }
  t.innerHTML=html;
  /* v25 — messages are back. A plain message is a small, click-through note at
     the top right; a message that offers «برگرداندن» is the bottom pill. */
  const undo=!!t.querySelector('.dp-undo-btn');
  t.classList.toggle('lp-toast-bottom',undo);
  t.classList.add('show');
  clearTimeout(window._tt);
  window._tt=setTimeout(()=>t.classList.remove('show'), ms||(undo?5600:2800));
  if(!wantsUndo && /⚠️|⛔|❌/.test(text)) lpNudgeFeedback();
}
/* The quiet «no»: a short shake on the sheet that is open right now. Nothing
   is drawn over the page, and with no modal open the refusal is silent —
   the calendar answers with lpFlashRefused on the block itself. */
function lpNudgeFeedback(){
  const el=document.querySelector('.modal-bg.open .modal');
  if(!el) return;
  el.classList.remove('lp-nudge');
  void el.offsetWidth; // restart the animation on a repeated refusal
  el.classList.add('lp-nudge');
  setTimeout(()=>el.classList.remove('lp-nudge'),440);
}

/* ============ NAV ============ */
const DEFAULT_PINNED_VIEWS = ['dashboard','tasks','habits','goals'];
const PINNED_NAV_KEY = 'lifePlannerAI_pinnedNav_v1';
const PINNED_NAV_COUNT_KEY = 'lifePlannerAI_pinnedNavCount_v1';
const PINNED_NAV_MIN = 2;
const PINNED_NAV_MAX = 4;
const PINNED_NAV_EXTRA_KEY = 'lifePlannerAI_pinnedNavExtra_v1';
const PINNED_NAV_EXTRA_MAX = 5;

const PINNED_NAV_OPTIONS = [
  {id:'dashboard', label:'داشبورد', icon:'🏠'},
  {id:'tasks', label:'تسک‌ها', icon:'✅'},
  {id:'daily-checklist', label:'چک‌لیست روزانه', icon:'☑️'},
  {id:'habits', label:'عادت‌ها', icon:'🔥'},
  {id:'goals', label:'اهداف', icon:'🎯'},
  {id:'rewards', label:'جایزه', icon:'🎁'},
  {id:'calendar', label:'تقویم هفتگی', icon:'📅'},
  {id:'notes', label:'یادداشت‌ها', icon:'📝'},
  {id:'pomodoro', label:'پومودورو', icon:'🍅'},
  {id:'shop', label:'XP Shop', icon:'🛍️'},
  {id:'skills', label:'درخت مهارت', icon:'🌳'},
  {id:'boss', label:'باس هفتگی', icon:'⚔️'},
  {id:'yvy', label:'You VS You', icon:'🪞'},
  {id:'city', label:'Life City', icon:'🏙️'},
  {id:'profile', label:'پروفایل', icon:'👤'},
  {id:'settings', label:'تنظیمات', icon:'⚙️'}
];

function getPinnedNav(){
  try{
    const saved=JSON.parse(localStorage.getItem(PINNED_NAV_KEY)||'null');
    if(Array.isArray(saved) && saved.length>=PINNED_NAV_MIN && saved.length<=PINNED_NAV_MAX){
      const valid=saved.every(id=>PINNED_NAV_OPTIONS.some(x=>x.id===id));
      const unique=new Set(saved).size===saved.length;
      if(valid&&unique)return saved;
    }
  }catch(_){}
  return [...DEFAULT_PINNED_VIEWS];
}
function getPinnedNavCount(){
  try{
    const n=parseInt(localStorage.getItem(PINNED_NAV_COUNT_KEY)||'0',10);
    if(n>=PINNED_NAV_MIN && n<=PINNED_NAV_MAX){
      // ensure PINNED_VIEWS actually has this many entries; fall back to its length
      const cur=getPinnedNav();
      if(n<=cur.length) return n;
    }
  }catch(_){}
  return getPinnedNav().length || PINNED_NAV_MAX;
}

let PINNED_VIEWS=getPinnedNav();
let PINNED_VIEW_COUNT=getPinnedNavCount();
// reconcile length with count (trim extra slots or fill from defaults)
if(PINNED_VIEWS.length>PINNED_VIEW_COUNT){
  PINNED_VIEWS.length=PINNED_VIEW_COUNT;
} else if(PINNED_VIEWS.length<PINNED_VIEW_COUNT){
  for(const o of PINNED_NAV_OPTIONS){
    if(PINNED_VIEWS.length>=PINNED_VIEW_COUNT) break;
    if(!PINNED_VIEWS.includes(o.id)) PINNED_VIEWS.push(o.id);
  }
}

function getPinnedNavExtra(){
  try{
    const saved=JSON.parse(localStorage.getItem(PINNED_NAV_EXTRA_KEY)||'null');
    if(Array.isArray(saved)&&saved.length<=PINNED_NAV_EXTRA_MAX){
      const valid=saved.every(id=>PINNED_NAV_OPTIONS.some(x=>x.id===id));
      const unique=new Set(saved).size===saved.length;
      const noClash=saved.every(id=>!PINNED_VIEWS.includes(id));
      if(valid&&unique&&noClash)return saved;
    }
  }catch(_){}
  return [];
}
let PINNED_VIEWS_EXTRA=getPinnedNavExtra();

function getPinnedOption(id){
  return PINNED_NAV_OPTIONS.find(x=>x.id===id)||PINNED_NAV_OPTIONS[0];
}

function renderMoreViews(){
  const box=document.getElementById('moreViewList');
  if(!box)return;
  // The desktop drawer lists every section. The mobile sheet omits the
  // shortcuts that are already in its bottom bar (including the extra row).
  box.innerHTML=PINNED_NAV_OPTIONS.map(item=>{
    const pinned=PINNED_VIEWS.includes(item.id) || PINNED_VIEWS_EXTRA.includes(item.id);
    const classes='sheet-nav-item'+(pinned?' pinned':'')+(viewActive(item.id)?' active':'');
    return `<button type="button" class="${classes}" data-view="${item.id}" onclick="showView(this.dataset.view)"><span class="ic">${item.icon}</span> ${item.label}</button>`;
  }).join('');
}

function inboxTaskCount(){
  return Array.isArray(DB?.tasks) ? DB.tasks.filter(t=>!!t?.inbox).length : 0;
}
function renderInboxBadges(){
  const n=inboxTaskCount();
  const txt=n>99?'۹۹+':toFaDigits(String(n));
  const accessibleCount=toFaDigits(String(n));
  // Keep the Tasks-tab Inbox chip accurate even when another view is open.
  const ic=document.getElementById('inboxCount');
  if(ic){
    ic.textContent = txt;
    ic.title = `${accessibleCount} تسک در Inbox`;
    ic.setAttribute('aria-label', `${accessibleCount} تسک در Inbox`);
  }
  // Bottom-nav items (pinned main row + extras) that point to tasks view
  document.querySelectorAll('.bottom-nav .bnav-item[data-view="tasks"]').forEach(el=>{
    let b=el.querySelector('.bnav-badge');
    if(n>0){
      if(!b){
        b=document.createElement('span');
        b.className='bnav-badge';
        el.appendChild(b);
      }
      b.textContent=txt;
    } else if(b){
      b.remove();
    }
  });
  // Dashboard inbox quick button & top icon-btn
  document.querySelectorAll('.dash-q').forEach(btn=>{
    if(/Inbox/i.test(btn.textContent||'')){
      let b=btn.querySelector('.bnav-badge');
      if(n>0){
        if(!b){ b=document.createElement('span'); b.className='bnav-badge'; btn.appendChild(b); }
        b.textContent=txt;
      } else if(b){ b.remove(); }
    }
  });
  const topIc=document.querySelector('.top-actions .icon-btn');
  if(topIc){
    let b=topIc.querySelector('.bnav-badge');
    if(n>0){
      if(!b){ b=document.createElement('span'); b.className='bnav-badge'; topIc.appendChild(b); }
      b.textContent=txt;
    } else if(b){ b.remove(); }
  }
}
function renderPinnedNav(){
  // mark slot count on nav so CSS can hide unused slots
  const nav=document.getElementById('bottomNav');
  if(nav) nav.setAttribute('data-slot-count', String(PINNED_VIEWS.length));

  PINNED_VIEWS.forEach((viewId,i)=>{
    const el=document.getElementById('bnav-slot'+i);
    if(!el)return;
    el.style.display='';
    const item=getPinnedOption(viewId);
    el.dataset.view=viewId;
    el.innerHTML=`<span class="bic">${item.icon}</span><span>${item.label}</span>`;
    el.onclick=()=>showView(viewId);
    el.setAttribute('aria-label',item.label);
    el.classList.toggle('active', viewActive(viewId));
  });
  // hide slots beyond PINNED_VIEWS length
  for(let i=PINNED_VIEWS.length;i<PINNED_NAV_MAX;i++){
    const el=document.getElementById('bnav-slot'+i);
    if(el){ el.style.display='none'; el.dataset.view=''; el.innerHTML=''; el.onclick=null; }
  }
  // v13: extra buttons (added in Settings) render as a centered second row
  const extrasBox=document.getElementById('bnavExtrasRow');
  if(extrasBox){
    extrasBox.innerHTML=PINNED_VIEWS_EXTRA.map(viewId=>{
      const item=getPinnedOption(viewId);
      return `<div class="bnav-item" data-view="${viewId}" role="button" aria-label="${item.label}"><span class="bic">${item.icon}</span><span>${item.label}</span></div>`;
    }).join('');
    extrasBox.querySelectorAll('.bnav-item').forEach(el=>{
      el.onclick=()=>showView(el.dataset.view);
      el.setAttribute('aria-label',getPinnedOption(el.dataset.view).label);
      el.classList.toggle('active', viewActive(el.dataset.view));
    });
  }
  if(nav) nav.classList.toggle('extended', PINNED_VIEWS_EXTRA.length>0);
  renderMoreViews();
  renderInboxBadges();
}

window.__citySunMoonInited = false;

window.__CITY_TRACKS = {day:['audio/city_day.ogg'], night:['audio/city_night.ogg'], rain:['audio/city_rain.ogg']};

function showView(v){
  const target=document.getElementById('view-'+v);
  if(!target)return;
  if(document.getElementById('sheetDrawer').classList.contains('open')) closeSheet();
  document.querySelectorAll('.view').forEach(el=>el.classList.remove('active'));
  target.classList.add('active');

  document.querySelectorAll('.bnav-item[data-view]').forEach(el=>{
    el.classList.toggle('active',el.dataset.view===v);
  });
  document.querySelectorAll('.sheet-nav-item[data-view]').forEach(el=>{
    el.classList.toggle('active',el.dataset.view===v);
  });

  if(v==='city'){ window.__citySunMoonInited=false; setTimeout(()=>{renderCityScene();syncCityAudioToScene();},30); startCityAmbienceFromGesture().catch(()=>{}); }
  else setTimeout(()=>renderView(v), 30);
  if(v!=='city'&&window.__citySoundOn){
    window.__citySoundOn=false;
    stopCityAmbience();
    const b=document.getElementById('citySoundBtn');
    if(b)b.textContent='🔇';
  }
}

let __pinnedNavExtraDraft = null;

function renderPinnedNavExtraList(){
  const list=document.getElementById('pinnedNavExtraList');
  if(!list) return;
  const mainUsed=new Set(__pinnedNavMainDraft||PINNED_VIEWS);
  const options=PINNED_NAV_OPTIONS.filter(o=>!mainUsed.has(o.id));
  list.innerHTML = (__pinnedNavExtraDraft && __pinnedNavExtraDraft.length)
    ? __pinnedNavExtraDraft.map((id,i)=>{
        const current=getPinnedOption(id);
        return `<div class="pinned-nav-row">
          <div class="pinned-nav-slot">${current.icon}</div>
          <div style="display:flex;gap:6px;align-items:center;">
            <select class="pinned-nav-select" data-pinned-extra="${i}">
              ${options.map(o=>`<option value="${o.id}" ${o.id===id?'selected':''}>${o.icon}  ${o.label}</option>`).join('')}
            </select>
            <button type="button" class="pinned-nav-remove" data-remove-extra="${i}" title="حذف دکمه">🗑️</button>
          </div>
        </div>`;
      }).join('')
    : '<div class="pinned-nav-hint" style="padding:6px 2px;">هنوز دکمه‌ای اضافه نکرده‌ای — نوار پایین یک ردیفه می‌ماند.</div>';
  const box=list.closest('.pinned-nav-editor');
  list.querySelectorAll('.pinned-nav-select').forEach(sel=>{
    sel.addEventListener('change',()=>{
      const i=+sel.dataset.pinnedExtra;
      if(Number.isFinite(i) && __pinnedNavExtraDraft) __pinnedNavExtraDraft[i]=sel.value;
      const row=sel.closest('.pinned-nav-row');
      const slot=row?.querySelector('.pinned-nav-slot');
      if(slot) slot.textContent=getPinnedOption(sel.value).icon;
      if(box){ renderPinnedNavMainRows(box); }
    });
  });
  list.querySelectorAll('[data-remove-extra]').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const i=+btn.dataset.removeExtra;
      if(Number.isFinite(i) && __pinnedNavExtraDraft) __pinnedNavExtraDraft.splice(i,1);
      renderPinnedNavExtraList();
      if(box){ renderPinnedNavMainRows(box); }
    });
  });
}

let __pinnedNavCountDraft = PINNED_VIEW_COUNT;
let __pinnedNavMainDraft = null; // always stores up-to-PINNED_NAV_MAX selections
function renderPinnedNavMainRows(box){
  const options=PINNED_NAV_OPTIONS;
  if(!__pinnedNavMainDraft){
    __pinnedNavMainDraft=[...PINNED_VIEWS];
    while(__pinnedNavMainDraft.length<PINNED_NAV_MAX){
      const used=new Set([...__pinnedNavMainDraft, ...(__pinnedNavExtraDraft||[])]);
      const free=PINNED_NAV_OPTIONS.find(o=>!used.has(o.id));
      if(!free) break;
      __pinnedNavMainDraft.push(free.id);
    }
  }
  // ensure no duplicates in main draft
  const seen=new Set();
  __pinnedNavMainDraft = __pinnedNavMainDraft.map(id=>{
    if(seen.has(id) || !options.some(o=>o.id===id)){
      const used=new Set([...__pinnedNavMainDraft.filter(x=>x && !seen.has(x)), ...(__pinnedNavExtraDraft||[])]);
      const free=options.find(o=>!used.has(o.id));
      id=free?free.id:options[0].id;
    }
    seen.add(id); return id;
  });
  const chosen=__pinnedNavMainDraft.slice(0,__pinnedNavCountDraft);
  const container=box.querySelector('#pinnedNavMainList');
  if(!container) return;
  container.innerHTML=chosen.map((sel,i)=>{
    const current=getPinnedOption(sel);
    return `<div class="pinned-nav-row">
      <div class="pinned-nav-slot">${current.icon}</div>
      <div>
        <select class="pinned-nav-select" data-pinned-slot="${i}">
          ${options.map(o=>`<option value="${o.id}" ${o.id===sel?'selected':''}>${o.icon}  ${o.label}</option>`).join('')}
        </select>
      </div>
    </div>`;
  }).join('');
  container.querySelectorAll('.pinned-nav-select').forEach((sel)=>{
    sel.addEventListener('change',()=>{
      const i=Number(sel.dataset.pinnedSlot);
      const val=sel.value;
      // if another slot in main draft already uses this value, swap
      __pinnedNavMainDraft.forEach((other,oidx)=>{
        if(oidx!==i && other===val) __pinnedNavMainDraft[oidx]=__pinnedNavMainDraft[i];
      });
      __pinnedNavMainDraft[i]=val;
      renderPinnedNavMainRows(box);
    });
  });
  document.querySelectorAll('#pinnedNavCountOptions .pnav-count-opt').forEach(c=>{
    const selected=Number(c.dataset.count)===__pinnedNavCountDraft;
    c.classList.toggle('sel', selected);
    c.setAttribute('aria-pressed', String(selected));
  });
}
function openPinnedNavSettings(){
  const box=document.getElementById('pinnedNavEditor');
  if(!box)return;
  __pinnedNavExtraDraft=[...PINNED_VIEWS_EXTRA];
  __pinnedNavCountDraft = PINNED_VIEWS.length || PINNED_VIEW_COUNT;
  if(__pinnedNavCountDraft<PINNED_NAV_MIN) __pinnedNavCountDraft=PINNED_NAV_MIN;
  // seed main draft with saved + fill remaining slots for when count is later increased
  __pinnedNavMainDraft=[...PINNED_VIEWS];
  while(__pinnedNavMainDraft.length<PINNED_NAV_MAX){
    const used=new Set([...__pinnedNavMainDraft, ...__pinnedNavExtraDraft]);
    const free=PINNED_NAV_OPTIONS.find(o=>!used.has(o.id));
    if(!free) break;
    __pinnedNavMainDraft.push(free.id);
  }
  box.innerHTML=
    `<div class="pinned-nav-main-head">📱 ردیف اصلی (${PINNED_NAV_MIN} تا ${PINNED_NAV_MAX} دکمه)</div>
     <div id="pinnedNavMainList"></div>
     <div class="pinned-nav-extra-head">➕ دکمه‌های اضافی (تا ${PINNED_NAV_EXTRA_MAX} عدد)</div>
     <div id="pinnedNavExtraList" class="pinned-nav-extra-list"></div>
     <button type="button" class="btn ghost sm" id="pinnedNavAddExtraBtn" style="width:100%;justify-content:center;margin-top:4px;">➕ افزودن دکمه اضافی</button>
     <div class="pinned-nav-hint">با دکمه‌های اضافه، نوار پایین به دو ردیف تبدیل می‌شود و دکمه‌های اضافه وسط‌چین می‌مانند.</div>`;
  renderPinnedNavMainRows(box);
  renderPinnedNavExtraList();
  document.querySelectorAll('#pinnedNavCountOptions .pnav-count-opt').forEach(c=>{
    c.onclick=()=>{
      const n=Number(c.dataset.count);
      if(!Number.isInteger(n)||n<PINNED_NAV_MIN||n>PINNED_NAV_MAX) return;
      __pinnedNavCountDraft=n;
      renderPinnedNavMainRows(box);
    };
    c.onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){ e.preventDefault(); c.click(); }
    };
  });
  document.getElementById('pinnedNavAddExtraBtn')?.addEventListener('click',()=>{
    if(!__pinnedNavExtraDraft) return;
    if(__pinnedNavExtraDraft.length>=PINNED_NAV_EXTRA_MAX){
      toast(`⚠️ حداکثر ${PINNED_NAV_EXTRA_MAX} دکمه اضافی مجاز است`);
      return;
    }
    const used=new Set([...(__pinnedNavMainDraft||[]), ...__pinnedNavExtraDraft]);
    const free=PINNED_NAV_OPTIONS.find(o=>!used.has(o.id));
    if(!free){ toast('⚠️ همه بخش‌ها همین پایین هستند'); return; }
    __pinnedNavExtraDraft.push(free.id);
    renderPinnedNavExtraList();
    renderPinnedNavMainRows(box); // refresh to reflect unavailability in dropdowns
  });
  openModal('pinnedNavModalBg');
}

function savePinnedNav(){
  const count=__pinnedNavCountDraft;
  const chosen=(__pinnedNavMainDraft||[]).slice(0,count);
  if(chosen.length!==count){
    toast(`⚠️ باید دقیقاً ${count} دکمه برای ردیف اصلی انتخاب کنی`);
    return;
  }
  if(chosen.length<PINNED_NAV_MIN||chosen.length>PINNED_NAV_MAX||new Set(chosen).size!==chosen.length){
    toast(`⚠️ دکمه‌های ردیف اصلی باید متفاوت باشند (حداقل ${PINNED_NAV_MIN}، حداکثر ${PINNED_NAV_MAX})`);
    return;
  }
  const extras=(__pinnedNavExtraDraft||[]).filter(id=>PINNED_NAV_OPTIONS.some(x=>x.id===id));
  if(extras.length>PINNED_NAV_EXTRA_MAX || new Set(extras).size!==extras.length || extras.some(id=>chosen.includes(id))){
    toast(`⚠️ دکمه‌های اضافی باید متفاوت باشن و با دکمه‌های اصلی تکرار نشون (حداکثر ${PINNED_NAV_EXTRA_MAX} عدد)`);
    return;
  }
  PINNED_VIEWS=chosen;
  PINNED_VIEW_COUNT=count;
  PINNED_VIEWS_EXTRA=extras;
  localStorage.setItem(PINNED_NAV_KEY,JSON.stringify(PINNED_VIEWS));
  localStorage.setItem(PINNED_NAV_COUNT_KEY,String(PINNED_VIEW_COUNT));
  localStorage.setItem(PINNED_NAV_EXTRA_KEY,JSON.stringify(PINNED_VIEWS_EXTRA));
  __pinnedNavMainDraft=null;
  renderPinnedNav();
  closeModal('pinnedNavModalBg');
  toast(PINNED_VIEWS_EXTRA.length ? `✅ نوار پایین با ${PINNED_VIEWS.length} دکمه اصلی و ${PINNED_VIEWS_EXTRA.length} دکمه اضافه ذخیره شد` : `✅ نوار دسترسی سریع با ${PINNED_VIEWS.length} دکمه ذخیره شد`);
}

function resetPinnedNav(){
  PINNED_VIEWS=[...DEFAULT_PINNED_VIEWS];
  PINNED_VIEW_COUNT=PINNED_NAV_MAX;
  PINNED_VIEWS_EXTRA=[];
  localStorage.setItem(PINNED_NAV_KEY,JSON.stringify(PINNED_VIEWS));
  localStorage.setItem(PINNED_NAV_COUNT_KEY,String(PINNED_VIEW_COUNT));
  localStorage.setItem(PINNED_NAV_EXTRA_KEY,JSON.stringify(PINNED_VIEWS_EXTRA));
  renderPinnedNav();
  openPinnedNavSettings();
  toast('↩️ نوار پایین به حالت پیش‌فرض برگشت');
}

/* The same control opens the mobile sheet and the desktop side drawer. */
function setSheetOpen(open){
  const drawer=document.getElementById('sheetDrawer');
  const button=document.getElementById('bnavMoreBtn');
  if(!open && drawer.contains(document.activeElement)) button.focus({preventScroll:true});
  button.setAttribute('aria-expanded', String(open));
  button.querySelector('span').textContent=open?'بستن':'بیشتر';
  drawer.inert=!open;
  document.querySelector('.main').inert=open;
  document.getElementById('sheetOverlay').classList.toggle('open',open);
  drawer.classList.toggle('open',open);
}
function openSheet(){ setSheetOpen(true); }
function closeSheet(){ setSheetOpen(false); }
function toggleSheet(){ setSheetOpen(!document.getElementById('sheetDrawer').classList.contains('open')); }
document.addEventListener('keydown', e=>{
  if(e.key==='Escape' && document.getElementById('sheetDrawer').classList.contains('open')) closeSheet();
});
function showThemePanel(){
  closeSheet();
  // cycle themes from the existing themeToggle logic
  toggleTheme();
}
// Swipe-to-close sheet
(function(){
  let startY=0, dragging=false;
  const handle = document.getElementById('sheetHandleRow');
  const drawer = document.getElementById('sheetDrawer');
  if(!handle) return;
  handle.addEventListener('touchstart', e=>{ startY=e.touches[0].clientY; dragging=true; drawer.style.transition='none'; },{passive:true});
  document.addEventListener('touchmove', e=>{
    if(!dragging) return;
    const dy = e.touches[0].clientY - startY;
    if(dy>0) drawer.style.transform=`translateY(${dy}px)`;
  },{passive:true});
  document.addEventListener('touchend', e=>{
    if(!dragging) return; dragging=false;
    const dy = e.changedTouches[0].clientY - startY;
    drawer.style.transition='';
    drawer.style.transform='';
    if(dy>120) closeSheet();
  });
})();
setInterval(()=>{ if(document.getElementById('view-city')?.classList.contains('active')) renderCityScene(); }, 60000);
setInterval(()=>{ if(document.getElementById('view-shop')?.classList.contains('active')) tickXPShop(); }, 1000);

/* chip select helper */
document.querySelectorAll('.chip-group').forEach(g=>{
  g.addEventListener('click', e=>{
    const opt = e.target.closest('.chip-opt'); if(!opt) return;
    // Some chip groups own their selection state (they re-render themselves
    // after a click); let their handlers manage it instead of the generic toggle.
    /* v24.24 — a chip handler may rebuild the group before the click bubbles here;
       `opt` is then detached and the generic toggle would unlight the fresh chip. */
    if(g.id==='eCats' || !g.contains(opt)) return;
    if(g.id==='taskFilters'){ g.querySelectorAll('.chip-opt').forEach(o=>o.classList.remove('sel')); opt.classList.add('sel'); renderTasks(opt.dataset.f); return; }
    if(g.id==='eDays'){ opt.classList.toggle('sel'); return; }
    if(g.id==='pomoTabs'){ g.querySelectorAll('.chip-opt').forEach(o=>o.classList.remove('sel')); opt.classList.add('sel'); showPomoTab(opt.dataset.pt); return; }
    if(g.id==='pomoPeriodChips'){ g.querySelectorAll('.chip-opt').forEach(o=>o.classList.remove('sel')); opt.classList.add('sel'); pomoPeriod = opt.dataset.p; renderPomoChart(); return; }
    if(g.id==='moodPicker'){ setMoodPref(opt.dataset.mood); return; }
    g.querySelectorAll('.chip-opt').forEach(o=>o.classList.remove('sel'));
    opt.classList.add('sel');
  });
});

function closeModal(id){ document.getElementById(id).classList.remove('open'); }
function openModal(id){ document.getElementById(id).classList.add('open'); }

/* ============ XP / GAMIFICATION ============ */
const LEVEL_TITLES = [
  {lv:1,   icon:'🌱', title:'تازه‌کار'},
  {lv:5,   icon:'🚀', title:'منظم'},
  {lv:10,  icon:'⚡', title:'جنگجو'},
  {lv:20,  icon:'💎', title:'استاد نظم'},
  {lv:35,  icon:'👑', title:'فرمانده'},
  {lv:50,  icon:'🔥', title:'افسانه'},
  {lv:100, icon:'🌌', title:'استاد زندگی'},
];
function getLevelTitle(level){
  let cur = LEVEL_TITLES[0];
  for(const t of LEVEL_TITLES){ if(level>=t.lv) cur=t; else break; }
  return cur;
}
function addXP(n){
  // Pure mutation — does NOT persist or render. Caller must call save().
  if(n >= 0){
    const boosted = (DB.xpBoost && Date.now() < DB.xpBoost.activeUntil);
    const amount = boosted ? n*2 : n;
    DB.xp += amount;
    DB.stats.totalXPEarned = (DB.stats.totalXPEarned||0) + amount;
    DB.xpWallet = (DB.xpWallet||0) + amount;
    const d = todayISO();
    DB.history[d] = DB.history[d] || {};
    DB.history[d].xp = (DB.history[d].xp||0) + amount;
    // BUG 6 FIX: process ALL levels if XP is enough for multiple
    let safety = 0;
    while(DB.xp >= DB.level*100 && safety++ < 50){
      DB.xp -= DB.level*100; DB.level++;
      DB.skillPoints = (DB.skillPoints||0) + 1;
      const t = getLevelTitle(DB.level);
      toast(`🎉 تبریک! رسیدی به سطح ${DB.level} — ${t.icon} ${t.title} · +۱ امتیاز مهارت 🌳`);
    }
  } else {
    DB.xp = Math.max(0, DB.xp + n);
  }
  // intentionally no save() here
}
function renderXP(){
  const need = DB.level*100;
  const t = getLevelTitle(DB.level);
  const pct = Math.min(100,(DB.xp/need)*100);
  const txt = DB.xp+'/'+need;
  // safe setters — these IDs only exist in the sheet, never throw
  const setEl = (id, prop, val) => { const el=document.getElementById(id); if(el){ if(prop==='text') el.textContent=val; else el.style[prop]=val; } };
  setEl('xpLevelSheet','text', DB.level);
  setEl('xpTextSheet','text', txt);
  setEl('xpBarSheet','width', pct+'%');
  setEl('xpTitleIconSheet','text', t.icon);
  setEl('xpTitleNameSheet','text', t.title);
  // v20: dashboard XP strip removed
}
function renderProfile(){
  const need = DB.level*100;
  const t = getLevelTitle(DB.level);
  document.getElementById('pfLevelBadge').textContent = DB.level;
  document.getElementById('pfTitle').textContent = `${t.icon} ${t.title}`;
  document.getElementById('pfSub').textContent = `Level ${DB.level}`;
  document.getElementById('pfXpBar').style.width = Math.min(100,(DB.xp/need)*100)+'%';
  document.getElementById('pfXpTxt').textContent = `${DB.xp.toLocaleString('en-US')} / ${need.toLocaleString('en-US')} XP`;
  document.getElementById('pfTasksDone').textContent = (DB.stats.tasksCompleted||0).toLocaleString('en-US');
  document.getElementById('pfBestStreak').textContent = (DB.stats.bestStreak||0).toLocaleString('en-US');
  document.getElementById('pfHabits').textContent = DB.habits.length;
  document.getElementById('pfQuests').textContent = (DB.stats.questsCompleted||0).toLocaleString('en-US');

  const ms = document.getElementById('pfMilestones');
  ms.innerHTML = LEVEL_TITLES.map(m=>{
    const done = DB.level >= m.lv;
    return `<div class="milestone-row ${done?'done':'locked'}">
      <div class="milestone-ic">${m.icon}</div>
      <div class="milestone-info">
        <div class="milestone-name">${m.title}</div>
        <div class="milestone-lv">Lv ${m.lv}</div>
      </div>
      ${done?'<div class="milestone-check">✓</div>':''}
    </div>`;
  }).join('');

  document.getElementById('pfPerfectDaysVal').textContent = (DB.stats.perfectDays||0).toLocaleString('en-US');
  const guideEl = document.getElementById('perfectDayGuide');
  if(guideEl && guideEl.style.display==='block') renderPerfectDayGuide();

}

/* ============ PERFECT DAY ============ */
function getTodayCriteria(){
  const d = todayISO();
  const criticalDone = DB.tasks.some(t=>!t.inbox && t.priority==='critical' && t.done && t.doneDate===d);
  const questsToday = (DB.stats.questsCompletedByDate && DB.stats.questsCompletedByDate[d]) || 0;
  const questsDone = questsToday >= 3;
  const habitDone = DB.habits.some(h=> h.log[d]);
  const goalsOk = DB.goals.length===0 ? false : DB.goals.some(g=> (((DB.dailyGoalProgress[d]||{})[g.id])||0) >= 10);
  const pomoMin = typeof getPomoTotal==='function' ? getPomoTotal(d,'focus') : ((DB.pomodoro.history[d]?.focus)||0);
  const pomoFocus = pomoMin >= 30;
  return { criticalDone, questsDone, habitDone, goalsOk, pomoFocus, questsToday, pomoMin };
}
function checkPerfectDay(){
  // Pure mutation — caller must call save() afterwards
  const d = todayISO();
  if(DB.perfectDayHistory[d]) return;
  const cr = getTodayCriteria();
  if(cr.criticalDone && cr.questsDone && cr.habitDone && cr.goalsOk && cr.pomoFocus){
    DB.perfectDayHistory[d] = true;
    DB.stats.perfectDays = (DB.stats.perfectDays||0) + 1;
    addXP(50);
    openModal('perfectDayModalBg');
    // no save() here — caller owns it
  }
}
function togglePerfectDayGuide(){
  const el = document.getElementById('perfectDayGuide');
  const isHidden = !el.style.display || el.style.display==='none';
  if(isHidden){ renderPerfectDayGuide(); el.style.display='block'; }
  else { el.style.display='none'; }
}
function renderPerfectDayGuide(){
  const c = getTodayCriteria();
  const items = [
    {done:c.criticalDone, label:'یک تسک با اولویت بحرانی رو امروز تموم کن'},
    {done:c.questsDone, label:`۳ تا مأموریت رندوم امروز انجام بده (${c.questsToday}/3)`},
    {done:c.habitDone, label:'حداقل یکی از عادت‌هات رو امروز تیک بزن'},
    {done:c.goalsOk, label: DB.goals.length? 'حداقل یکی از اهدافت رو امروز ۱۰٪ پیش ببر' : 'حداقل یه هدف بساز و امروز ۱۰٪ پیشرفتش بده'},
    {done:c.pomoFocus, label:`امروز حداقل ۳۰ دقیقه فوکوس پومودورو ثبت کن (${c.pomoMin}/30)`},
  ];
  document.getElementById('perfectDayGuide').innerHTML = `
    <div style="font-size:12px; color:var(--txt-dim); margin-bottom:10px;">این کارها رو امروز انجام بدی، یه Perfect Day می‌گیری:</div>
    ${items.map(it=>`<div class="milestone-row" style="opacity:${it.done?1:0.62};">
      <div class="milestone-ic" style="${it.done?'background:rgba(46,230,166,.15);':''}">${it.done?'✅':'⬜'}</div>
      <div class="milestone-info"><div class="milestone-name">${it.label}</div></div>
    </div>`).join('')}
  `;
}

/* ============ LIFE CITY ============ */
const CITY_STAGES = [
  {lv:1,   icon:'🏕️', name:'چادر توی جنگل',      structureKey:'tent'},
  {lv:5,   icon:'🏡', name:'کلبه‌ی چوبی',          structureKey:'cabin'},
  {lv:15,  icon:'🏠', name:'خونه‌ی واقعی',          structureKey:'house'},
  {lv:30,  icon:'🚗', name:'خونه + ماشین',          structureKey:'house'},
  {lv:50,  icon:'🌳', name:'خونه + باغچه و سگ',     structureKey:'house'},
  {lv:80,  icon:'🏙️', name:'شهر کوچیک',            structureKey:'city'},
  {lv:100, icon:'🌆', name:'شهر آینده',             structureKey:'future'},
];
function getCityStage(level){
  let cur = CITY_STAGES[0];
  for(const s of CITY_STAGES){ if(level>=s.lv) cur=s; else break; }
  return cur;
}
function isWeeklyPerfect(){
  const now = new Date();
  const todayIdx = (now.getDay()+1)%7;
  const sat = new Date(now); sat.setDate(now.getDate()-todayIdx);
  const fri = new Date(sat); fri.setDate(sat.getDate()+6);
  const satISO = dateToLocalISO(sat), friISO = dateToLocalISO(fri);
  const weekTasks = DB.tasks.filter(t=>!t.inbox && t.date && t.date>=satISO && t.date<=friISO);
  return weekTasks.length>0 && weekTasks.every(t=>t.done);
}
function getCityAchievements(){
  return {
    waterfall: (DB.stats.bestStreak||0) >= 100,
    bridge: DB.level >= 20,
    statue: (DB.stats.totalXPEarned||0) >= 1000,
    flowers: !!DB.stats.weeklyPerfectUnlocked || isWeeklyPerfect(),
  };
}
let cityStarsBuilt = false, cityRainBuilt = false, cityWindowsBuilt = false, cityFlowersBuilt = false, cityNeonBuilt = false;
function buildCityStars(){
  if(cityStarsBuilt) return; cityStarsBuilt = true;
  const g = document.getElementById('cityStars');
  let html = '';
  for(let i=0;i<40;i++){
    const x = Math.round(Math.random()*800), y = Math.round(Math.random()*260);
    const r = (Math.random()*1.3+0.5).toFixed(1);
    html += `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" style="animation-delay:${(Math.random()*2.6).toFixed(2)}s"/>`;
  }
  g.innerHTML = html;
}
function buildCityRain(){
  if(cityRainBuilt) return; cityRainBuilt = true;
  const g = document.getElementById('cityRain');
  let html = '';
  for(let i=0;i<26;i++){
    const x = Math.round(Math.random()*820)-10;
    const len = Math.round(Math.random()*10+10);
    const dur = (Math.random()*.4+.4).toFixed(2);
    html += `<line x1="${x}" y1="0" x2="${x-6}" y2="${len}" style="animation-duration:${dur}s; animation-delay:${(Math.random()*.6).toFixed(2)}s"/>`;
  }
  g.innerHTML = html;
}
function buildCityWindows(){
  if(cityWindowsBuilt) return; cityWindowsBuilt = true;
  const g = document.getElementById('cityWindowsSmall');
  const buildings = [ {x:130,y:230,w:60,h:170}, {x:210,y:180,w:70,h:220}, {x:300,y:250,w:55,h:150}, {x:470,y:200,w:65,h:200}, {x:555,y:240,w:55,h:160}, {x:630,y:170,w:70,h:230} ];
  let html='';
  buildings.forEach(b=>{
    for(let wy=b.y+14; wy<b.y+b.h-14; wy+=22){
      for(let wx=b.x+8; wx<b.x+b.w-8; wx+=16){
        const lit = Math.random()>0.45;
        html += `<rect x="${wx}" y="${wy}" width="8" height="10" class="${lit?'lit':''}"/>`;
      }
    }
  });
  g.innerHTML = html;
}
function buildCityFlowers(){
  if(cityFlowersBuilt) return; cityFlowersBuilt = true;
  const g = document.getElementById('cityFlowers');
  const colors = ['#ff7ab6','#ffd76b','#8b6bff','#ff8098','#7bd68a'];
  let html='';
  for(let i=0;i<14;i++){
    const x = Math.round(Math.random()*760+20);
    const y = Math.round(Math.random()*30+405);
    const c = colors[Math.floor(Math.random()*colors.length)];
    html += `<circle cx="${x}" cy="${y}" r="4" fill="${c}"/>`;
  }
  g.innerHTML = html;
}
function buildCityNeonLines(){
  if(cityNeonBuilt) return; cityNeonBuilt = true;
  const g = document.getElementById('cityNeonLines');
  if(!g) return;
  const buildings = [
    {x:120,y:170,w:60,h:230}, {x:200,y:120,w:75,h:280}, {x:300,y:200,w:55,h:200},
    {x:460,y:140,w:70,h:260}, {x:550,y:190,w:58,h:210}, {x:625,y:100,w:75,h:300},
  ];
  let html='';
  buildings.forEach(b=>{
    html += `<line x1="${b.x}" y1="${b.y}" x2="${b.x}" y2="${b.y+b.h}" class="neon-line"/>`;
    html += `<line x1="${b.x+b.w}" y1="${b.y}" x2="${b.x+b.w}" y2="${b.y+b.h}" class="neon-line"/>`;
    html += `<line x1="${b.x}" y1="${b.y}" x2="${b.x+b.w}" y2="${b.y}" class="neon-line"/>`;
  });
  g.innerHTML = html;
}
function getCityPhase(){
  const now = new Date();
  const h = now.getHours(), m = now.getMinutes();
  const mins = h*60+m;
  const [sunRise, sunSet] = getSeasonalSunTimes();
  const sr=Math.floor(sunRise/60), ss=Math.floor(sunSet/60);
  if(h>=3 && mins<sunRise-60) return 'predawn1';
  if(mins>=sunRise-60 && mins<sunRise) return 'predawn2';
  if(mins>=sunRise && mins<sunRise+180) return 'sunrise';
  if(mins>=sunRise+180 && mins<sunSet-60) return 'midday';
  if(mins>=sunSet-60 && mins<sunSet+60) return 'sunset';
  if(mins>=sunSet+60 && mins<sunSet+180) return 'moonrise';
  return 'night';
}
const CITY_DARK_PHASES = ['night','predawn1','predawn2','sunset','moonrise'];
function isNightNow(){ return getCityPhase()==='night'; }
function isCityDark(){ return CITY_DARK_PHASES.includes(getCityPhase()); }

/* continuous real-time sun/moon arc — synced to the device clock, no fixed jumps */
const CITY_ARC_LOW = 220;
// Seasonal sunrise/sunset based on month (approximate for Iran latitude ~35°N)
function getSeasonalSunTimes(){
  const m = new Date().getMonth()+1; // 1-12
  // [sunriseMinutes, sunsetMinutes]
  const table = {
    1:[7*60+30,17*60],  2:[7*60,17*60+30], 3:[6*60+30,18*60],
    4:[6*60,18*60+30],  5:[5*60+30,19*60], 6:[5*60,19*60+30],
    7:[5*60+15,19*60+15],8:[5*60+45,18*60+30],9:[6*60+15,17*60+45],
    10:[6*60+45,17*60], 11:[7*60+15,16*60+45],12:[7*60+30,16*60+30]
  };
  return table[m] || [7*60, 18*60];
}
function getCelestialState(){
  const now = new Date();
  const mins = now.getHours()*60 + now.getMinutes() + now.getSeconds()/60;
  const [sunRise, sunSet] = getSeasonalSunTimes();
  const moonRise = sunSet + 60; // moon rises ~1h after sunset
  const moonSet = sunRise - 60 + 1440; // moon sets ~1h before sunrise (next day)

  let sunVisible=false, sunProgress=0;
  if(mins>=sunRise && mins<=sunSet){
    sunVisible=true;
    sunProgress=(mins-sunRise)/(sunSet-sunRise);
  }
  const moonMins = mins < moonRise ? mins+1440 : mins;
  const moonSpan = moonSet - moonRise;
  let moonVisible=false, moonProgress=0;
  if(moonMins>=moonRise && moonMins<=(moonRise+moonSpan)){
    moonVisible=true;
    moonProgress=(moonMins-moonRise)/moonSpan;
  }
  return { sunVisible, sunProgress, moonVisible, moonProgress };
}

function updateCelestialPosition(instant){
  const rig = document.getElementById('citySunMoonRig');
  if(!rig) return;
  const { sunVisible, sunProgress, moonVisible, moonProgress } = getCelestialState();
  let translateY = CITY_ARC_LOW, sunOpacity = 0, moonOpacity = 0;
  if(sunVisible){
    translateY = CITY_ARC_LOW * (1 - Math.sin(Math.PI*sunProgress));
    sunOpacity = 1;
  } else if(moonVisible){
    translateY = CITY_ARC_LOW * (1 - Math.sin(Math.PI*moonProgress));
    moonOpacity = 1;
  }
  if(instant || !window.__citySunMoonInited){
    rig.style.transition = 'none';
    window.__citySunMoonInited = true;
    requestAnimationFrame(()=>{ rig.style.transition = 'transform 30s linear, opacity 2s ease'; });
  } else {
    rig.style.transition = 'transform 30s linear, opacity 2s ease';
  }
  rig.style.transform = `translateY(${translateY.toFixed(1)}px)`;
  const sunEl = document.getElementById('citySun'), glowEl = document.getElementById('citySunGlow'), moonEl = document.getElementById('cityMoon');
  if(sunEl) sunEl.style.opacity = sunOpacity;
  if(glowEl) glowEl.style.opacity = sunOpacity;
  if(moonEl) moonEl.style.opacity = moonOpacity;
}
// Update celestial every 30 seconds for smooth movement (only while the city is on screen)
setInterval(()=>{ if(document.getElementById('view-city')?.classList.contains('active')) updateCelestialPosition(); }, 30000);

const CITY_BONUS_SLOTS = [
  {x:100,y:414}, {x:195,y:410}, {x:290,y:414}, {x:385,y:410},
  {x:480,y:414}, {x:575,y:410}, {x:670,y:414}, {x:735,y:410},
];
/* Vector art for Life City bonus items — drawn as real objects (grounded with
   shadows) instead of emoji glyphs, which rendered inconsistently and could
   show as empty boxes on some devices. Each shape is centered at (0,0) with
   the ground at y=0, and is placed via a translate transform. */
function cityBonusArt(type){
  switch(type){
    case 'tree':
      return `<ellipse cx="0" cy="1" rx="17" ry="4.5" fill="#000" opacity=".22"/>
        <rect x="-2.5" y="-16" width="5" height="16" rx="2" fill="#7a4a2b"/>
        <circle cx="0" cy="-26" r="15" fill="#3fae6a"/>
        <circle cx="-9" cy="-18" r="10" fill="#379d5d"/>
        <circle cx="9" cy="-18" r="9" fill="#45b96f"/>
        <circle cx="0" cy="-34" r="11" fill="#4fc07a"/>`;
    case 'bench':
      return `<ellipse cx="0" cy="1" rx="21" ry="4.5" fill="#000" opacity=".22"/>
        <rect x="-20" y="-12" width="40" height="5" rx="2.5" fill="#c08a52"/>
        <rect x="-20" y="-24" width="40" height="7" rx="3" fill="#8a5a34"/>
        <rect x="-17" y="-7" width="4" height="7" fill="#6b4a2b"/>
        <rect x="13" y="-7" width="4" height="7" fill="#6b4a2b"/>
        <rect x="-17" y="-24" width="4" height="12" fill="#6b4a2b"/>
        <rect x="13" y="-24" width="4" height="12" fill="#6b4a2b"/>`;
    case 'lamp':
      return `<ellipse cx="0" cy="1" rx="13" ry="3.5" fill="#000" opacity=".22"/>
        <rect x="-2" y="-46" width="4" height="46" rx="2" fill="#4a5578"/>
        <path d="M-5,-44 L5,-44 L4,-51 L-4,-51 Z" fill="#3a4260"/>
        <circle cx="0" cy="-46" r="5" fill="#ffd76b"/>
        <circle cx="0" cy="-46" r="12" fill="#ffd76b" opacity=".25" class="lamp-glow"/>
        <ellipse cx="0" cy="1" rx="20" ry="5" fill="#ffd76b" opacity=".10"/>`;
    case 'fountain':
      return `<ellipse cx="0" cy="1" rx="21" ry="5" fill="#000" opacity=".22"/>
        <ellipse cx="0" cy="-1" rx="20" ry="6" fill="#a8b0c4"/>
        <ellipse cx="0" cy="-3" rx="16" ry="4" fill="#5a9ec8"/>
        <rect x="-2" y="-22" width="4" height="18" fill="#c2c9da"/>
        <ellipse cx="0" cy="-23" rx="8" ry="3.5" fill="#c2c9da"/>
        <path d="M-7,-26 q0,-16 7,-16 q7,0 7,16" fill="none" stroke="#dff4ff" stroke-width="2" opacity=".85" class="fountain-arc"/>
        <circle cx="0" cy="-24" r="2.2" fill="#dff4ff"/>`;
    case 'building':
      return `<ellipse cx="0" cy="1" rx="17" ry="4.5" fill="#000" opacity=".22"/>
        <rect x="-14" y="-42" width="28" height="42" rx="2" fill="#7f8aa8"/>
        <rect x="-11" y="-48" width="22" height="6" rx="1.5" fill="#5f6a88"/>
        <rect x="-10" y="-36" width="6" height="6" fill="#ffd76b" class="bonus-win lit"/>
        <rect x="4" y="-36" width="6" height="6" fill="#4a5470"/>
        <rect x="-10" y="-25" width="6" height="6" fill="#4a5470"/>
        <rect x="4" y="-25" width="6" height="6" fill="#ffd76b" class="bonus-win lit"/>
        <rect x="-3" y="-16" width="6" height="16" fill="#4a3a28"/>`;
    default:
      return `<ellipse cx="0" cy="1" rx="14" ry="4" fill="#000" opacity=".22"/>
        <circle cx="0" cy="-10" r="10" fill="#8b6bff"/>`;
  }
}
function renderCityBonusItems(){
  const g = document.getElementById('cityBonusItems');
  if(!g) return;
  const items = (DB.cityBonusItems||[]).slice(0, CITY_BONUS_SLOTS.length);
  g.innerHTML = items.map((type,i)=>{
    const pos = CITY_BONUS_SLOTS[i];
    return `<g class="city-bonus" transform="translate(${pos.x},${pos.y})">${cityBonusArt(type)}</g>`;
  }).join('');
}
function renderCityScene(){
  const frame = document.getElementById('cityFrame');
  if(!frame) return;
  buildCityStars(); buildCityRain(); buildCityWindows(); buildCityFlowers(); buildCityNeonLines();
  renderCityBonusItems();
  updateCelestialPosition();

  const stage = getCityStage(DB.level);
  frame.setAttribute('data-structure', stage.structureKey);
  frame.setAttribute('data-acc-car', (DB.level>=30 && stage.structureKey==='house') ? '1':'0');
  frame.setAttribute('data-acc-garden', (DB.level>=50 && stage.structureKey==='house') ? '1':'0');

  const ach = getCityAchievements();
  frame.setAttribute('data-ach-waterfall', ach.waterfall?'1':'0');
  frame.setAttribute('data-ach-bridge', ach.bridge?'1':'0');
  frame.setAttribute('data-ach-statue', ach.statue?'1':'0');
  frame.setAttribute('data-ach-flowers', ach.flowers?'1':'0');

  const phase = getCityPhase();
  syncCityAudioToScene();
  frame.setAttribute('data-phase', phase);
  frame.classList.toggle('city-night', phase==='night');
  frame.classList.toggle('city-dark', CITY_DARK_PHASES.includes(phase));
  frame.classList.toggle('city-rain-active', window.__cityRainOn);

  const phaseLabel = {
    predawn1:'🌌 قبل از سحر', predawn2:'🌄 نزدیک سحر', sunrise:'🌅 طلوع آفتاب',
    midday:'☀️ ظهر', sunset:'🌇 غروب آفتاب', moonrise:'🌆 طلوع ماه', night:'🌙 شب',
  }[phase];
  document.getElementById('cityStageSub').textContent = `Level ${DB.level} — ${stage.icon} ${stage.name} · ${phaseLabel}`;

  const listEl = document.getElementById('cityStageList');
  listEl.innerHTML = CITY_STAGES.map(s=>{
    const done = DB.level >= s.lv;
    return `<div class="milestone-row ${done?'done':'locked'}">
      <div class="milestone-ic">${s.icon}</div>
      <div class="milestone-info"><div class="milestone-name">${s.name}</div><div class="milestone-lv">Lv ${s.lv}</div></div>
      ${done?'<div class="milestone-check">✓</div>':''}
    </div>`;
  }).join('');

  const achList = [
    {done:ach.waterfall, icon:'💦', name:'آبشار', desc:'بیشترین استریک ۱۰۰ روز'},
    {done:ach.bridge, icon:'🌉', name:'پل', desc:'رسیدن به سطح ۲۰'},
    {done:ach.statue, icon:'🗿', name:'مجسمه', desc:'۱۰۰۰ XP در طول مسیر'},
    {done:ach.flowers, icon:'🌸', name:'شکوفه‌های باغچه', desc:'یک هفته همه‌ی تسک‌ها انجام بشه'},
  ];
  document.getElementById('cityAchList').innerHTML = achList.map(a=>`<div class="milestone-row ${a.done?'done':'locked'}">
    <div class="milestone-ic">${a.icon}</div>
    <div class="milestone-info"><div class="milestone-name">${a.name}</div><div class="milestone-lv">${a.desc}</div></div>
    ${a.done?'<div class="milestone-check">✓</div>':''}
  </div>`).join('');
}

window.__cityRainOn = false;
function toggleCityRain(){
  window.__cityRainOn = !window.__cityRainOn;
  document.getElementById('cityRainBtn').textContent = window.__cityRainOn ? '☔' : '🌦️';
  renderCityScene();
  syncCityAudioToScene();
}

/* ============ LIFE CITY AUDIO v7 ============ */
window.__citySoundOn=false; window.__cityAudioEl=null; window.__cityAudioCtx=null; window.__cityAudioGraph=null; window.__cityCurrentTrack=null;
window.__CITY_TRACKS = {day:['audio/city_day.ogg'], night:['audio/city_night.ogg'], rain:['audio/city_rain.ogg']};
function citySceneSoundKind(){
  if(window.__cityRainOn)return 'rain';
  return isNightNow()?'night':'day';
}
function cityAudioPrime(){
  if(window.__cityAudioEl)return;
  window.__cityAudioEl=new Audio(); window.__cityAudioEl.preload='auto'; window.__cityAudioEl.crossOrigin='anonymous'; window.__cityAudioEl.volume=.55;
  window.__cityAudioEl.addEventListener('ended',()=>{ if(window.__citySoundOn) playNextCityTrack(true); });
  try{
    window.__cityAudioCtx=new (window.AudioContext||window.webkitAudioContext)();
    const src=window.__cityAudioCtx.createMediaElementSource(window.__cityAudioEl);
    const filter=window.__cityAudioCtx.createBiquadFilter(); filter.type='lowpass'; filter.frequency.value=9000; filter.Q.value=.3;
    const panner=window.__cityAudioCtx.createStereoPanner();
    const master=window.__cityAudioCtx.createGain(); master.gain.value=.92;
    const delay=window.__cityAudioCtx.createDelay(1.0); delay.delayTime.value=.07;
    const feedback=window.__cityAudioCtx.createGain(); feedback.gain.value=.12;
    src.connect(filter); filter.connect(panner); panner.connect(master); panner.connect(delay); delay.connect(feedback); feedback.connect(delay); delay.connect(master); master.connect(window.__cityAudioCtx.destination);
    window.__cityAudioGraph={src,filter,panner,master};
    let phase=0;
    setInterval(()=>{
      if(!window.__cityAudioGraph||!window.__citySoundOn)return;
      phase+=.31; const pan=Math.sin(phase)*.16; window.__cityAudioGraph.panner.pan.setTargetAtTime(pan,window.__cityAudioCtx.currentTime,.55);
      const cutoff=citySceneSoundKind()==='rain'?10500:(isNightNow()?6500:9000); window.__cityAudioGraph.filter.frequency.setTargetAtTime(cutoff,window.__cityAudioCtx.currentTime,.8);
    },1200);
  }catch(_){ window.__cityAudioGraph=null; }
}
function chooseCityTrack(kind,avoid=''){
  const tracks=window.__CITY_TRACKS||{}; const pool=tracks[kind]||tracks.day; const choices=pool.filter(x=>x!==avoid); return choices[Math.floor(Math.random()*choices.length)]||pool[0];
}
async function playNextCityTrack(forceDifferent=false){
  if(!window.__citySoundOn)return;
  cityAudioPrime(); if(!window.__cityAudioEl)return;
  const kind=citySceneSoundKind();
  const path=chooseCityTrack(kind,forceDifferent?window.__cityCurrentTrack:''); window.__cityCurrentTrack=path;
  window.__cityAudioEl.src=path;
  window.__cityAudioEl.currentTime=0;
  try{ await window.__cityAudioCtx?.resume(); await window.__cityAudioEl.play(); }catch(_){
    window.__citySoundOn=false; updateCityAudioUi();
    toast('🎧 برای پخش صدا، یک‌بار روی دکمه صدا بزن');
  }
}
function stopCityAmbience(){
  if(window.__cityAudioEl){ try{window.__cityAudioEl.pause();window.__cityAudioEl.currentTime=0;window.__cityAudioEl.removeAttribute('src');window.__cityAudioEl.load();}catch(_){} }
  try{window.__cityAudioCtx?.suspend();}catch(_){ }
  window.__cityCurrentTrack=null;
}
function updateCityAudioUi(){
  const b=document.getElementById('citySoundBtn'); if(b)b.textContent=window.__citySoundOn?'🔊':'🔇';
  const frame=document.getElementById('cityFrame'); if(frame)frame.classList.toggle('city-audio-on',window.__citySoundOn);
}
async function startCityAmbienceFromGesture(){
  window.__citySoundOn=true;
  updateCityAudioUi();
  await playNextCityTrack(false);
}
async function toggleCitySound(){
  window.__citySoundOn=!window.__citySoundOn; updateCityAudioUi();
  if(window.__citySoundOn) await playNextCityTrack(false); else stopCityAmbience();
}
function syncCityAudioToScene(){
  if(!window.__citySoundOn||!window.__cityAudioEl)return;
  const desired=citySceneSoundKind();
  const tracks=window.__CITY_TRACKS||{}; const currentKind=Object.keys(tracks).find(k=>tracks[k].includes(window.__cityCurrentTrack));
  if(desired!==currentKind) playNextCityTrack(true);
}

/* Life City depth/parallax controller */
(function initCityDepth(){
  const frame=document.getElementById('cityFrame'); if(!frame||frame.__v7Depth)return; frame.__v7Depth=true;
  let raf=0;
  const apply=(x,y)=>{cancelAnimationFrame(raf); raf=requestAnimationFrame(()=>{const rx=(y-.5)*-2.3, ry=(x-.5)*2.8; frame.style.setProperty('--city-tilt-x',rx.toFixed(2)+'deg'); frame.style.setProperty('--city-tilt-y',ry.toFixed(2)+'deg');});};
  frame.addEventListener('pointermove',e=>{const r=frame.getBoundingClientRect();apply((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height);},{passive:true});
  frame.addEventListener('pointerleave',()=>apply(.5,.5),{passive:true});
})();

/* ============ MOTIVATIONAL QUOTES (v24.18 no-repeat deck) ============ */
const MOOD_META = {
  strict:{icon:'🔥', label:'سخت‌گیر'},
  energize:{icon:'⚡', label:'شارژکننده'},
  calm:{icon:'🧘', label:'آرام'},
  focus:{icon:'🎯', label:'تمرکزی'},
  supportive:{icon:'💪', label:'حمایتی'},
  prime:{icon:'🌌', label:'پرایم'},
};
function ensureMotivationStore(){
  if(window.lpMotivation && typeof window.lpMotivation.ensureStore === 'function'){
    DB.motivation = window.lpMotivation.ensureStore(DB.motivation);
    return DB.motivation;
  }
  if(!DB.motivation || typeof DB.motivation!=='object') DB.motivation = { mood:'energize', custom:'', decks:{} };
  if(typeof DB.motivation.custom!=='string') DB.motivation.custom = '';
  if(!DB.motivation.decks || typeof DB.motivation.decks!=='object' || Array.isArray(DB.motivation.decks)) DB.motivation.decks = {};
  return DB.motivation;
}
function pickDailyQuoteState(mood){
  ensureMotivationStore();
  if(window.lpMotivation && typeof window.lpMotivation.getQuoteForDay === 'function'){
    const res = window.lpMotivation.getQuoteForDay(DB.motivation, mood, todayISO());
    if(res.mutated) persist();
    return res;
  }
  const pool = (typeof MOTIVATION_QUOTES !== 'undefined' && (MOTIVATION_QUOTES[mood] || MOTIVATION_QUOTES.energize)) || [''];
  return { mood: mood||'energize', text: pool[0]||'', index: 0, position: 1, total: pool.length||1, cycle: 1, mutated: false };
}
function pickDailyQuote(mood){
  return pickDailyQuoteState(mood).text;
}
function animateMotivationSwap(){
  if(document.documentElement.classList.contains('lp-perf')) return;
  const q = document.getElementById('motivationText');
  if(!q) return;
  q.classList.remove('quote-swap');
  void q.offsetWidth;
  q.classList.add('quote-swap');
}
function renderMotivation(opts){
  ensureMotivationStore();
  const mood = MOOD_META[DB.motivation.mood] ? DB.motivation.mood : 'energize';
  const meta = MOOD_META[mood] || MOOD_META.energize;
  const q = document.getElementById('motivationText');
  if(!q) return;
  const custom = DB.motivation.custom.trim();
  const card = document.getElementById('motivationCard');
  const iconEl = document.getElementById('motivationIcon');
  const labelEl = document.getElementById('motivationMoodLabel');
  const nextBtn = document.getElementById('motivationNextBtn');
  if(custom){
    q.textContent = custom;
    if(labelEl) labelEl.textContent = '💬 سفارشی';
    if(iconEl) iconEl.textContent = '💬';
    if(card) card.dataset.mood = 'custom';
    if(nextBtn) nextBtn.style.display = 'none';
  } else {
    const state = pickDailyQuoteState(mood);
    q.textContent = state.text;
    if(labelEl) labelEl.textContent = `${meta.icon} ${meta.label}`;
    if(iconEl) iconEl.textContent = meta.icon;
    if(card) card.dataset.mood = mood;
    if(nextBtn) nextBtn.style.display = '';
  }
  if(opts && opts.animate) animateMotivationSwap();
}
function nextMotivationQuote(){
  ensureMotivationStore();
  if(DB.motivation.custom.trim()) return;
  const mood = MOOD_META[DB.motivation.mood] ? DB.motivation.mood : 'energize';
  if(window.lpMotivation && typeof window.lpMotivation.nextQuote === 'function'){
    window.lpMotivation.nextQuote(DB.motivation, mood, todayISO());
    persist();
  }
  renderMotivation({ animate: true });
  const btn = document.getElementById('motivationNextBtn');
  if(btn && !document.documentElement.classList.contains('lp-perf')){
    btn.classList.remove('spinning');
    void btn.offsetWidth;
    btn.classList.add('spinning');
  }
}
function toggleMoodPicker(){
  const el = document.getElementById('moodPicker');
  const isHidden = !el.style.display || el.style.display==='none';
  if(isHidden){
    el.querySelectorAll('.chip-opt').forEach(o=>o.classList.toggle('sel', o.dataset.mood===DB.motivation.mood));
    el.style.display = 'flex';
  } else {
    el.style.display = 'none';
  }
}
function setMoodPref(mood){
  ensureMotivationStore();
  if(!MOOD_META[mood]) return;
  DB.motivation.mood = mood;
  if(DB.motivation.custom.trim()) DB.motivation.custom = '';
  save();
  renderMotivation({ animate: true });
  const el = document.getElementById('moodPicker');
  if(el) el.style.display = 'none';
  toast('✅ حال‌وهوای پیام انگیزشی عوض شد');
}

const QUEST_TIERS = {
  easy:   { label:'Easy Quest',   xp:5,  color:'#2ee6a6', icon:'🟢', weight:45 },
  normal: { label:'Normal Quest', xp:10, color:'#4d7fff', icon:'🔵', weight:35 },
  rare:   { label:'Rare Quest',   xp:20, color:'#8b6bff', icon:'🟣', weight:15 },
  epic:   { label:'Epic Quest',   xp:50, color:'#ffcc33', icon:'🟡', weight:5 },
  bonus:  { label:'Special Quest', xp:75, color:'#ff8098', icon:'🎁', weight:0 },
};
const QUEST_POOL = {
  easy:[
    {id:"new-easy-1", icon:"🔎", text:"یک وسیله دوروبرت را انتخاب کن و کاربرد کمتر شناخته‌شده‌اش را پیدا کن.", durationMin:12},
    {id:"new-easy-2", icon:"📝", text:"یک سؤال کنجکاوانه که مدت‌ها در ذهنت مانده یادداشت کن.", durationMin:12},
    {id:"new-easy-3", icon:"🧭", text:"مهم‌ترین تصمیم کوچک امروزت را روی کاغذ بنویس.", durationMin:12},
    {id:"new-easy-4", icon:"📚", text:"عنوان کتابی را که دوست داری بعداً بخوانی به فهرستت اضافه کن.", durationMin:12},
    {id:"new-easy-5", icon:"✉️", text:"برای کسی که به یادت بوده یک پیام کوتاه و صمیمی بفرست.", durationMin:12},
    {id:"new-easy-6", icon:"🌿", text:"از پنجره سه جزئیات طبیعت یا آسمان را با دقت تماشا کن.", durationMin:12},
    {id:"new-easy-7", icon:"🎨", text:"با سه خط و یک شکل، حال امروزت را روی کاغذ بکش.", durationMin:12},
    {id:"new-easy-8", icon:"🎧", text:"به یک قطعه موسیقی گوش بده و سازهایی را که می‌شنوی تشخیص بده.", durationMin:12},
    {id:"new-easy-9", icon:"🗂️", text:"یک فایل مهم را به پوشه‌ای منتقل کن که بعداً راحت پیدایش کنی.", durationMin:12},
    {id:"new-easy-10", icon:"🪑", text:"جای نشستن و ارتفاع صفحه‌نمایشت را برای راحتی تنظیم کن.", durationMin:12},
    {id:"new-easy-11", icon:"🔕", text:"یک اعلان غیرضروری را برای همیشه غیرفعال کن.", durationMin:12},
    {id:"new-easy-12", icon:"🧩", text:"یک معمای کوتاه پیدا کن و پیش از دیدن جواب درباره‌اش فکر کن.", durationMin:12},
    {id:"new-easy-13", icon:"📸", text:"از یک جزئیات جالب در اطرافت عکس بگیر.", durationMin:12},
    {id:"new-easy-14", icon:"💡", text:"یک کاربرد تازه برای وسیله‌ای معمولی پیشنهاد بده.", durationMin:12},
    {id:"new-easy-15", icon:"🧹", text:"سطح کوچکی را که هر روز از آن استفاده می‌کنی تمیز کن.", durationMin:12},
    {id:"new-easy-16", icon:"📅", text:"زمان قرار بعدی‌ات را چک کن تا چیزی غافلگیرت نکند.", durationMin:12},
    {id:"new-easy-17", icon:"🖊️", text:"یک جمله بنویس که دوست داری امروز به خودت یادآوری کنی.", durationMin:12},
    {id:"new-easy-18", icon:"🧴", text:"وسایل بهداشتی موردنیازت را بررسی کن و کمبودها را یادداشت کن.", durationMin:12},
    {id:"new-easy-19", icon:"🌬️", text:"چند نفس راحت بکش و شانه‌هایت را آگاهانه رها کن.", durationMin:12},
    {id:"new-easy-20", icon:"👀", text:"برای لحظه‌ای از صفحه فاصله بگیر و به دوردست نگاه کن.", durationMin:12},
    {id:"new-easy-21", icon:"🍵", text:"یک نوشیدنی دلخواه آماده کن و چند دقیقه با توجه بنوش.", durationMin:12},
    {id:"new-easy-22", icon:"🎒", text:"یک وسیله ضروری را در جایی بگذار که موقع خروج دنبالش نگردی.", durationMin:12},
    {id:"new-easy-23", icon:"🗑️", text:"یک برگه بی‌استفاده را بازیافت کن یا زباله‌ای را سر جایش بگذار.", durationMin:12},
    {id:"new-easy-24", icon:"📖", text:"یک واژه تازه یاد بگیر و با آن جمله بساز.", durationMin:12},
    {id:"new-easy-25", icon:"🕯️", text:"یک گوشه از محیطت را برای چند دقیقه دلپذیرتر کن.", durationMin:12},
    {id:"new-easy-26", icon:"🧠", text:"یک موفقیت کوچک اخیر را به یاد بیاور و دلیلش را بنویس.", durationMin:12},
    {id:"new-easy-27", icon:"📌", text:"یک فکر مزاحم را روی کاغذ پارک کن تا بعداً سراغش بروی.", durationMin:12},
    {id:"new-easy-28", icon:"🔑", text:"جای کلید یا وسیله‌ای که زیاد گم می‌کنی را مشخص کن.", durationMin:12},
    {id:"new-easy-29", icon:"🖼️", text:"به یک تصویر یا اثر هنری نگاه کن و یک جزئیات تازه پیدا کن.", durationMin:12},
    {id:"new-easy-30", icon:"🤝", text:"از کسی بابت کمک مشخصی که کرده تشکر کن؛ اگر نشد برایش یادداشت بنویس.", durationMin:12},
    {id:"new-easy-31", icon:"🧭", text:"برای یک کار عقب‌افتاده فقط قدم اول را مشخص کن.", durationMin:12},
    {id:"new-easy-32", icon:"📱", text:"برنامه‌ای را که دیگر استفاده نمی‌کنی از صفحه اصلی بردار.", durationMin:12},
    {id:"new-easy-33", icon:"🌤️", text:"اگر می‌توانی پرده را کنار بزن و چند لحظه نور روز را ببین.", durationMin:12},
    {id:"new-easy-34", icon:"🎼", text:"نام آهنگی را که به تو انرژی می‌دهد جایی ذخیره کن.", durationMin:12},
    {id:"new-easy-35", icon:"🧾", text:"یک رسید یا مدرک پراکنده را در جای مناسب بگذار.", durationMin:12},
    {id:"new-easy-36", icon:"💬", text:"برای درخواست کمک احتمالی یک جمله روشن آماده کن.", durationMin:12},
    {id:"new-easy-37", icon:"🪴", text:"به گیاهت نگاه کن؛ اگر گیاه نداری از منظره سبزی لذت ببر.", durationMin:12},
    {id:"new-easy-38", icon:"🧘", text:"چند لحظه به تماس پاهایت با زمین و وضعیت بدنت توجه کن.", durationMin:12},
    {id:"new-easy-39", icon:"🗺️", text:"نام شهری که دوست داری بشناسی را بنویس و روی نقشه پیدایش کن.", durationMin:12},
    {id:"new-easy-40", icon:"🛠️", text:"وسیله کوچکی را که سر جای خودش نیست به جای درست برگردان.", durationMin:12},
    {id:"new-easy-41", icon:"🔤", text:"برای یک مفهوم آشنا یک مترادف یا عبارت دقیق‌تر پیدا کن.", durationMin:12},
    {id:"new-easy-42", icon:"📍", text:"یک محل کاربردی نزدیک خانه یا محل کارت را روی نقشه ذخیره کن.", durationMin:12},
    {id:"new-easy-43", icon:"🎯", text:"از فهرست کارت یک مورد غیرضروری را خط بزن.", durationMin:12},
    {id:"new-easy-44", icon:"🧺", text:"یک لباس را که بیرون مانده مرتب تا کن یا سر جایش بگذار.", durationMin:12},
    {id:"new-easy-45", icon:"🧪", text:"یک فرض ساده درباره مشکلی که داری بنویس؛ فعلاً لازم نیست حلش کنی.", durationMin:12},
    {id:"new-easy-46", icon:"🌱", text:"یک کاری را که قبلاً بلد نبودی و حالا بلدی به خودت یادآوری کن.", durationMin:12},
    {id:"new-easy-47", icon:"🗓️", text:"یک بازه کوتاه برای استراحت امروزت کنار بگذار.", durationMin:12},
    {id:"new-easy-48", icon:"🔖", text:"صفحه مفیدی را که باز گذاشته‌ای نشانک کن و تبش را ببند.", durationMin:12},
    {id:"new-easy-49", icon:"🎁", text:"یک ایده کم‌هزینه برای خوشحال کردن کسی یادداشت کن.", durationMin:12},
    {id:"new-easy-50", icon:"🪟", text:"یک دقیقه به صداهای اطرافت گوش بده و سه صدای متفاوت را تشخیص بده.", durationMin:12},
  ],
  normal:[
    {id:"new-normal-1", icon:"🧭", text:"سه کار امروز را مرور کن و یکی را آگاهانه به فردا یا زمان مناسب‌تری منتقل کن.", durationMin:25},
    {id:"new-normal-2", icon:"📝", text:"برای یک تصمیم پیش رو دو مزیت و دو محدودیت بنویس.", durationMin:25},
    {id:"new-normal-3", icon:"📚", text:"یک مقاله کوتاه بخوان و نکته اصلی‌اش را با زبان خودت خلاصه کن.", durationMin:25},
    {id:"new-normal-4", icon:"🎨", text:"یک شیء نزدیکت را بدون پاک‌کن در چند دقیقه طراحی کن.", durationMin:25},
    {id:"new-normal-5", icon:"🤝", text:"به کسی پیام بده و یک سؤال واقعی درباره حالش بپرس.", durationMin:25},
    {id:"new-normal-6", icon:"🧺", text:"یک طبقه یا بخش مشخص از کمدت را مرتب کن.", durationMin:25},
    {id:"new-normal-7", icon:"📷", text:"سه عکس قدیمی را انتخاب کن و در یک پوشه موضوعی بگذار.", durationMin:25},
    {id:"new-normal-8", icon:"🗺️", text:"مسیر متفاوتی برای یک مقصد آشنا پیدا کن و روی نقشه بررسی‌اش کن.", durationMin:25},
    {id:"new-normal-9", icon:"🎧", text:"به یک قطعه موسیقی ناآشنا گوش بده و حس خودت را توصیف کن.", durationMin:25},
    {id:"new-normal-10", icon:"🔐", text:"تنظیمات امنیتی یکی از حساب‌هایت را بررسی کن؛ اطلاعات محرمانه را جایی نفرست.", durationMin:25},
    {id:"new-normal-11", icon:"🍽️", text:"برای وعده بعدی با چیزهایی که در دسترس داری یک ایده ساده بچین.", durationMin:25},
    {id:"new-normal-12", icon:"📖", text:"چند صفحه بخوان و یک سؤال از متن برای خودت بساز.", durationMin:25},
    {id:"new-normal-13", icon:"🛠️", text:"یک مشکل کوچک محیط کارت را که مدت‌ها نادیده گرفته‌ای برطرف کن.", durationMin:25},
    {id:"new-normal-14", icon:"🌿", text:"اگر شرایطش را داری چند دقیقه بیرون قدم بزن و به نشانه‌های فصل دقت کن.", durationMin:25},
    {id:"new-normal-15", icon:"💡", text:"برای یک مشکل روزمره سه راه‌حل متفاوت فهرست کن، حتی اگر کامل نیستند.", durationMin:25},
    {id:"new-normal-16", icon:"✍️", text:"یک خاطره خوب را در پنج جمله ثبت کن.", durationMin:25},
    {id:"new-normal-17", icon:"🗃️", text:"پوشه دانلودها را مرور کن و چند فایل غیرضروری را با احتیاط پاک کن.", durationMin:25},
    {id:"new-normal-18", icon:"🎯", text:"معیار پایان یک کار مبهم را به شکل واضح بنویس.", durationMin:25},
    {id:"new-normal-19", icon:"🧩", text:"یک جدول، سودوکو یا معمای منطقی کوتاه حل کن.", durationMin:25},
    {id:"new-normal-20", icon:"📅", text:"برنامه فردا را نگاه کن و وسایل لازم برای یک قرار را آماده کن.", durationMin:25},
    {id:"new-normal-21", icon:"🧘", text:"بدنت را بررسی کن و اگر مناسب است چند حرکت کششی ملایم انجام بده.", durationMin:25},
    {id:"new-normal-22", icon:"💬", text:"یک پیام سخت را پیش‌نویس کن؛ قبل از ارسال یک بار برای وضوح بخوان.", durationMin:25},
    {id:"new-normal-23", icon:"🌍", text:"درباره یک رسم فرهنگی ناآشنا از منبعی معتبر چیزی یاد بگیر.", durationMin:25},
    {id:"new-normal-24", icon:"📵", text:"برای ده دقیقه اعلان‌ها را کنار بگذار و کاری را با توجه کامل انجام بده.", durationMin:25},
    {id:"new-normal-25", icon:"🎲", text:"یک بازی کلمه‌ای کوتاه با خودت یا یکی از دوستانت انجام بده.", durationMin:25},
    {id:"new-normal-26", icon:"🧾", text:"هزینه‌های اخیرت را نگاه کن و یک خرج قابل برنامه‌ریزی را پیدا کن.", durationMin:25},
    {id:"new-normal-27", icon:"🪴", text:"از فضای زندگی‌ات یک گوشه کوچک را برای استفاده راحت‌تر بازچینی کن.", durationMin:25},
    {id:"new-normal-28", icon:"📌", text:"سه ایده پراکنده‌ات را در یک یادداشت واحد جمع کن.", durationMin:25},
    {id:"new-normal-29", icon:"🖼️", text:"یک اثر هنری را انتخاب کن و درباره رنگ یا ترکیب‌بندی‌اش چند خط بنویس.", durationMin:25},
    {id:"new-normal-30", icon:"🎤", text:"چیزی را که تازه یاد گرفته‌ای با صدای بلند برای خودت توضیح بده.", durationMin:25},
    {id:"new-normal-31", icon:"🧑‍🍳", text:"اگر موادش را داری یک میان‌وعده ساده آماده کن و بعد فضای کارت را جمع کن.", durationMin:25},
    {id:"new-normal-32", icon:"🔎", text:"یک ادعای جالب را پیدا کن و منبع اصلی آن را بررسی کن.", durationMin:25},
    {id:"new-normal-33", icon:"💻", text:"نام چند فایل مبهم را طوری تغییر بده که بعداً قابل جست‌وجو باشند.", durationMin:25},
    {id:"new-normal-34", icon:"📨", text:"یک ایمیل یا پیام عقب‌افتاده را با پاسخی کوتاه و روشن تعیین تکلیف کن.", durationMin:25},
    {id:"new-normal-35", icon:"🚶", text:"اگر برایت مناسب است مسیر کوتاهی راه برو و هنگام برگشت به محیط توجه کن.", durationMin:25},
    {id:"new-normal-36", icon:"🎼", text:"فهرستی از سه آهنگ مناسب یک حال‌وهوای خاص بساز.", durationMin:25},
    {id:"new-normal-37", icon:"🧠", text:"سه چیزی را که این هفته یاد گرفته‌ای بدون مراجعه به یادداشت‌ها به یاد بیاور.", durationMin:25},
    {id:"new-normal-38", icon:"📦", text:"یک وسیله سالم را که لازم نداری برای اهدا کنار بگذار.", durationMin:25},
    {id:"new-normal-39", icon:"🛟", text:"فهرستی از دو نفر یا منبعی بنویس که وقت نیاز می‌توانی از آن‌ها کمک بگیری.", durationMin:25},
    {id:"new-normal-40", icon:"🖋️", text:"یک پاراگراف آزاد درباره چیزی بنویس که این روزها ذهنت را مشغول کرده.", durationMin:25},
    {id:"new-normal-41", icon:"🗣️", text:"یک ایده را در دو جمله ساده طوری توضیح بده که فردی تازه‌کار بفهمد.", durationMin:25},
    {id:"new-normal-42", icon:"🌙", text:"برای پایان روز یک برنامه آرام و واقع‌بینانه انتخاب کن.", durationMin:25},
    {id:"new-normal-43", icon:"🪙", text:"یک هدف مالی کوچک انتخاب کن و اولین اقدام عملی‌اش را بنویس.", durationMin:25},
    {id:"new-normal-44", icon:"🎁", text:"یک کار مهربانانه بی‌هزینه انجام بده، بدون اینکه انتظار پاسخی داشته باشی.", durationMin:25},
    {id:"new-normal-45", icon:"🔖", text:"یادداشت‌های یک موضوع را مرور کن و سه مورد مهم را علامت بزن.", durationMin:25},
    {id:"new-normal-46", icon:"🧭", text:"ببین کدام تعهد را می‌توانی محترمانه کوچک‌تر کنی یا نه بگویی.", durationMin:25},
    {id:"new-normal-47", icon:"🧮", text:"برای یک پروژه کوچک زمان تقریبی و قدم بعدی را تخمین بزن.", durationMin:25},
    {id:"new-normal-48", icon:"🎬", text:"یک صحنه کوتاه از داستانی خیالی با شروع و پایان بنویس.", durationMin:25},
    {id:"new-normal-49", icon:"🧹", text:"یک سطح مشترک را طوری مرتب کن که استفاده بعدی آسان‌تر شود.", durationMin:25},
    {id:"new-normal-50", icon:"🔄", text:"یک عادت روزمره را بررسی کن و یک تغییر کوچک قابل آزمایش پیشنهاد بده.", durationMin:25},
  ],
  rare:[
    {id:"new-rare-1", icon:"📚", text:"یک مطلب آموزشی انتخاب کن، بخوان و پنج نکته کاربردی از آن استخراج کن.", durationMin:45},
    {id:"new-rare-2", icon:"🗺️", text:"برای یک گردش نزدیک و کم‌هزینه مسیر، زمان و گزینه جایگزین مشخص کن.", durationMin:45},
    {id:"new-rare-3", icon:"🧑‍🍳", text:"با مواد موجود یک غذای ساده درست کن و دستورش را برای بعد یادداشت کن.", durationMin:45},
    {id:"new-rare-4", icon:"🛠️", text:"یک مشکل کوچک خانه را اگر ایمن است برطرف کن یا مراحل کمک گرفتن برایش را بنویس.", durationMin:45},
    {id:"new-rare-5", icon:"🗂️", text:"فایل‌های مربوط به یک پروژه را در ساختاری روشن مرتب و نام‌گذاری کن.", durationMin:45},
    {id:"new-rare-6", icon:"✍️", text:"یک نامه بنویس که لازم نیست ارسال شود؛ در آن چیزی را صادقانه بیان کن.", durationMin:45},
    {id:"new-rare-7", icon:"💰", text:"بودجه یک هفته را تخمین بزن و هزینه‌های ضروری را از انتخابی جدا کن.", durationMin:45},
    {id:"new-rare-8", icon:"🎨", text:"یک طرح، پوستر یا کلاژ کوچک با موضوعی که دوست داری بساز.", durationMin:45},
    {id:"new-rare-9", icon:"🌿", text:"اگر شرایطش را داری یک پیاده‌روی آرام انجام بده و پنج چیز تازه ببین.", durationMin:45},
    {id:"new-rare-10", icon:"🧩", text:"روی یک مسئله چالش‌برانگیز کار کن و راه‌حل نیمه‌کاره‌ات را ثبت کن.", durationMin:45},
    {id:"new-rare-11", icon:"📆", text:"تعهدهای هفته را بررسی کن و برای مهم‌ترینشان زمان واقع‌بینانه بگذار.", durationMin:45},
    {id:"new-rare-12", icon:"🎤", text:"یک موضوع مفید را در قالب توضیح صوتی کوتاه برای خودت ضبط کن.", durationMin:45},
    {id:"new-rare-13", icon:"🤝", text:"با دوستی تماس بگیر یا پیامی مفصل بفرست و با دقت به پاسخش گوش بده.", durationMin:45},
    {id:"new-rare-14", icon:"🔐", text:"روش بازیابی یکی از حساب‌های مهمت را بررسی و در جای امن ثبت کن.", durationMin:45},
    {id:"new-rare-15", icon:"🧠", text:"یک باور درباره کار یا یادگیری را انتخاب کن و شواهد موافق و مخالفش را بنویس.", durationMin:45},
    {id:"new-rare-16", icon:"📖", text:"از یک کتاب یا مقاله نکته‌ای انتخاب کن و مثال واقعی برایش بساز.", durationMin:45},
    {id:"new-rare-17", icon:"🧹", text:"یک کشو را کامل خالی، تمیز و فقط با وسایل لازم دوباره مرتب کن.", durationMin:45},
    {id:"new-rare-18", icon:"🎼", text:"یک فهرست موسیقی با موضوع مشخص بساز و دلیل انتخاب چند قطعه را بنویس.", durationMin:45},
    {id:"new-rare-19", icon:"📷", text:"از یک موضوع ساده سه عکس با زاویه و نور متفاوت بگیر و بهترین را انتخاب کن.", durationMin:45},
    {id:"new-rare-20", icon:"📝", text:"یک کار بزرگ را به گام‌های مستقل تقسیم کن و اولین گام را شروع کن.", durationMin:45},
    {id:"new-rare-21", icon:"🧭", text:"سه اولویت ماه آینده را بنویس و برای هرکدام نشانه پیشرفت تعیین کن.", durationMin:45},
    {id:"new-rare-22", icon:"🗣️", text:"یک گفت‌وگوی دشوار را تمرین کن: خواسته، دلیل و مرزت را محترمانه بیان کن.", durationMin:45},
    {id:"new-rare-23", icon:"📦", text:"یک دسته از وسایل اضافه را مرور کن و برای نگهداری، اهدا یا بازیافت تصمیم بگیر.", durationMin:45},
    {id:"new-rare-24", icon:"💻", text:"پوشه‌ای از عکس‌ها یا اسناد مهم را مرتب کن و روش پشتیبان‌گیری‌اش را بررسی کن.", durationMin:45},
    {id:"new-rare-25", icon:"🌍", text:"درباره یک موضوع زیست‌محیطی محلی بخوان و یک اقدام ممکن پیدا کن.", durationMin:45},
    {id:"new-rare-26", icon:"🎲", text:"یک بازی فکری تازه یاد بگیر و یک دور آزمایشی انجام بده.", durationMin:45},
    {id:"new-rare-27", icon:"📨", text:"صندوق پیام‌ها را مرور کن و چند موردی را که واقعاً نیاز به پاسخ دارند مشخص کن.", durationMin:45},
    {id:"new-rare-28", icon:"🪴", text:"یک بخش از فضای زندگی‌ات را برای راحتی یا دسترسی بهتر بازطراحی کن.", durationMin:45},
    {id:"new-rare-29", icon:"🧪", text:"یک روش جدید برای انجام کار تکراری امتحان کن و نتیجه را با روش قبلی مقایسه کن.", durationMin:45},
    {id:"new-rare-30", icon:"📌", text:"یک یادداشت قدیمی را بازبینی کن و اطلاعات منسوخ یا بی‌فایده‌اش را کنار بگذار.", durationMin:45},
    {id:"new-rare-31", icon:"🧑‍🏫", text:"یک مهارت ساده را با مثال و تمرین کوتاه به کسی توضیح بده یا طرح آموزش بنویس.", durationMin:45},
    {id:"new-rare-32", icon:"🎭", text:"داستان کوتاهی از دید یک شخصیت متفاوت بنویس.", durationMin:45},
    {id:"new-rare-33", icon:"🚶", text:"در صورت امکان مسیر کوتاهی را بدون هدفون طی کن و جزئیاتش را بعداً ثبت کن.", durationMin:45},
    {id:"new-rare-34", icon:"📊", text:"یک عادت یا هزینه را با داده‌های موجود مرور کن و یک نتیجه محتاطانه بگیر.", durationMin:45},
    {id:"new-rare-35", icon:"💬", text:"برای کسی که تحسینش می‌کنی پیامی شخصی درباره دلیل تحسینت بنویس.", durationMin:45},
    {id:"new-rare-36", icon:"🔎", text:"دو منبع مستقل درباره موضوعی بخوان و تفاوت دیدگاهشان را یادداشت کن.", durationMin:45},
    {id:"new-rare-37", icon:"🧘", text:"یک استراحت آگاهانه طراحی کن و پس از آن ببین چه چیزی واقعاً کمکت کرد.", durationMin:45},
    {id:"new-rare-38", icon:"🧾", text:"اسناد یک موضوع مشخص را جمع کن و موارد ناقص را فهرست کن.", durationMin:45},
    {id:"new-rare-39", icon:"🎯", text:"برای کاری که پشت گوش انداخته‌ای پانزده دقیقه زمان بگذار و پیشرفت را ثبت کن.", durationMin:45},
    {id:"new-rare-40", icon:"🍽️", text:"برای چند وعده آینده با مواد در دسترس برنامه‌ای انعطاف‌پذیر بنویس.", durationMin:45},
    {id:"new-rare-41", icon:"🖼️", text:"از چیزی که الهامت می‌دهد یک تابلو ایده دیجیتال یا کاغذی بساز.", durationMin:45},
    {id:"new-rare-42", icon:"🗓️", text:"تقویمت را برای هفته آینده بررسی کن و بین دو تعهد زمانی برای نفس کشیدن بگذار.", durationMin:45},
    {id:"new-rare-43", icon:"🛟", text:"برنامه‌ای کوتاه برای روزهای کم‌انرژی بنویس: ضروری‌ها، استراحت و کمک ممکن.", durationMin:45},
    {id:"new-rare-44", icon:"🧮", text:"برای خریدی که در نظر داری نیاز، بودجه و گزینه جایگزین را مقایسه کن.", durationMin:45},
    {id:"new-rare-45", icon:"📚", text:"یک مفهوم تازه را یاد بگیر و بدون نگاه کردن خلاصه‌اش را بنویس.", durationMin:45},
    {id:"new-rare-46", icon:"🎧", text:"به یک گفت‌وگوی آموزشی گوش بده و یک نکته قابل آزمودن از آن بردار.", durationMin:45},
    {id:"new-rare-47", icon:"🖊️", text:"یک متن قدیمی خودت را ویرایش کن تا کوتاه‌تر و واضح‌تر شود.", durationMin:45},
    {id:"new-rare-48", icon:"🧺", text:"لباس‌ها یا وسایل یک دسته را بررسی کن و چیزهای نیازمند تعمیر را جدا کن.", durationMin:45},
    {id:"new-rare-49", icon:"🌱", text:"یک مهارت دلخواه را تمرین کن و فقط یک جنبه‌اش را بهتر کن.", durationMin:45},
    {id:"new-rare-50", icon:"🔄", text:"هفته گذشته را مرور کن: چه چیزی جواب داد، چه چیزی نه و قدم بعدی چیست؟", durationMin:45},
  ],
  epic:[
    {id:"new-epic-1", icon:"🎯", text:"یک کار مهم را به بخش‌های کوچک تقسیم کن و دست‌کم یک بخش معنادار آن را کامل کن.", durationMin:90},
    {id:"new-epic-2", icon:"📚", text:"درباره موضوعی که کنجکاوت کرده از دو منبع معتبر بخوان و خلاصه‌ای برای خودت بنویس.", durationMin:90},
    {id:"new-epic-3", icon:"🗺️", text:"برای یک گردش یا تجربه تازه برنامه عملی با بودجه، زمان و گزینه جایگزین بساز.", durationMin:90},
    {id:"new-epic-4", icon:"🎨", text:"یک اثر کوچک از ایده تا نسخه تمام‌شده بساز؛ نقاشی، متن، موسیقی یا کاردستی.", durationMin:90},
    {id:"new-epic-5", icon:"🧹", text:"یک بخش محدود از خانه را از ابتدا تا انتها مرتب کن و برای نگهداری‌اش راهی ساده بچین.", durationMin:90},
    {id:"new-epic-6", icon:"💻", text:"یک پروژه دیجیتال کوچک را سامان بده: فایل‌ها، کارهای باقی‌مانده و نسخه پشتیبان.", durationMin:90},
    {id:"new-epic-7", icon:"🤝", text:"برای ارتباط با یک دوست قدیمی وقت بگذار و اگر مایل بود گفت‌وگویی واقعی داشته باش.", durationMin:90},
    {id:"new-epic-8", icon:"🧑‍🍳", text:"یک غذای تازه و متناسب با امکاناتت آماده کن و نکته‌ای را که یاد گرفتی ثبت کن.", durationMin:90},
    {id:"new-epic-9", icon:"💰", text:"وضعیت مالی این ماه را مرور کن و برنامه‌ای واقع‌بینانه برای هزینه‌های آینده بنویس.", durationMin:90},
    {id:"new-epic-10", icon:"🧭", text:"هدف مهمی را بازبینی کن و سه اقدام قابل انجام برای هفته آینده تعریف کن.", durationMin:90},
    {id:"new-epic-11", icon:"📝", text:"یک متن مفصل درباره مسئله‌ای که برایت مهم است بنویس و بعد ویرایشش کن.", durationMin:90},
    {id:"new-epic-12", icon:"🌿", text:"اگر شرایط و سلامتت اجازه می‌دهد زمانی را در فضای باز بگذران و مسیر تازه‌ای کشف کن.", durationMin:90},
    {id:"new-epic-13", icon:"🧠", text:"یک مسئله واقعی را تحلیل کن: مسئله، محدودیت‌ها، گزینه‌ها و نخستین آزمایش را بنویس.", durationMin:90},
    {id:"new-epic-14", icon:"📖", text:"فصلی از یک کتاب بخوان و آموخته‌هایش را به یک موقعیت واقعی ربط بده.", durationMin:90},
    {id:"new-epic-15", icon:"🧩", text:"یک معما یا پروژه فکری را پیگیری کن و حتی اگر حل نشد روند فکرت را ثبت کن.", durationMin:90},
    {id:"new-epic-16", icon:"🗓️", text:"هفته آینده را با در نظر گرفتن کار، استراحت و تعهدهای واقعی برنامه‌ریزی کن.", durationMin:90},
    {id:"new-epic-17", icon:"📷", text:"یک مجموعه عکس کوچک با موضوع مشخص بساز و برای هر عکس عنوانی انتخاب کن.", durationMin:90},
    {id:"new-epic-18", icon:"🛠️", text:"یک وسیله ساده را در صورت ایمنی تعمیر کن یا برای تعمیرش برنامه مشخصی بریز.", durationMin:90},
    {id:"new-epic-19", icon:"🎤", text:"برای ارائه یک ایده، طرحی کوتاه آماده کن و آن را با صدای بلند تمرین کن.", durationMin:90},
    {id:"new-epic-20", icon:"🧺", text:"وسایل یک دسته را مرتب کن و موارد قابل اهدا را برای انتقال آماده کن.", durationMin:90},
    {id:"new-epic-21", icon:"🔐", text:"حساب‌های مهمت را فهرست کن و تنظیمات امنیتی یکی از آن‌ها را با دقت بهبود بده.", durationMin:90},
    {id:"new-epic-22", icon:"📦", text:"یک فضای ذخیره‌سازی را بررسی کن و بر اساس کاربرد واقعی دوباره سازمان بده.", durationMin:90},
    {id:"new-epic-23", icon:"🧪", text:"یک آزمایش کوچک برای بهتر انجام دادن کاری طراحی کن و نتیجه را بنویس.", durationMin:90},
    {id:"new-epic-24", icon:"📊", text:"اطلاعات موجود درباره یک هدف را مرور کن و بر اساس آن قدم بعدی را تغییر بده.", durationMin:90},
    {id:"new-epic-25", icon:"🎼", text:"یک مجموعه موسیقی موضوعی بساز و داستان کوتاهی برای ترتیب قطعه‌ها بنویس.", durationMin:90},
    {id:"new-epic-26", icon:"🗣️", text:"برای گفت‌وگویی مهم آماده شو و بعد اگر موقعیت مناسب بود آن را انجام بده.", durationMin:90},
    {id:"new-epic-27", icon:"🌍", text:"درباره یک مسئله اجتماعی یا محیطی محلی مطالعه کن و راه کمک عملی پیدا کن.", durationMin:90},
    {id:"new-epic-28", icon:"📨", text:"یک موضوع اداری عقب‌افتاده را تا جایی که در کنترل توست پیگیری کن.", durationMin:90},
    {id:"new-epic-29", icon:"🖼️", text:"یک گوشه از محیطت را با وسایل موجود برای کاربرد مشخصی بازچینی کن.", durationMin:90},
    {id:"new-epic-30", icon:"🧑‍🏫", text:"طرح یک آموزش کوتاه تهیه کن، یک مثال بزن و آموخته‌ات را به اشتراک بگذار.", durationMin:90},
    {id:"new-epic-31", icon:"🎭", text:"داستانی با یک شخصیت، یک مسئله و یک پایان بنویس و بازخوانی کن.", durationMin:90},
    {id:"new-epic-32", icon:"🧘", text:"برای مراقبت از خودت برنامه‌ای عملی بنویس که استراحت و کمک گرفتن را هم شامل شود.", durationMin:90},
    {id:"new-epic-33", icon:"📅", text:"تعهدهای ماه را مرور کن و موارد قابل حذف یا جابه‌جایی را مشخص کن.", durationMin:90},
    {id:"new-epic-34", icon:"🔎", text:"یک ادعای پرطرفدار را بررسی کن و منابع و میزان اطمینانت را ثبت کن.", durationMin:90},
    {id:"new-epic-35", icon:"🧾", text:"اسناد مربوط به یک موضوع را جمع‌آوری و فهرست کن تا در آینده آسان پیدا شوند.", durationMin:90},
    {id:"new-epic-36", icon:"🖋️", text:"یک نوشته قدیمی را بازنویسی کن و تفاوت نسخه جدید را توضیح بده.", durationMin:90},
    {id:"new-epic-37", icon:"🚶", text:"اگر برایت ممکن است یک مسیر پیاده‌روی امن را انتخاب و با سرعت راحت طی کن.", durationMin:90},
    {id:"new-epic-38", icon:"🪴", text:"یک برنامه ساده برای رسیدگی به فضای زندگی‌ات بچین که قابل ادامه دادن باشد.", durationMin:90},
    {id:"new-epic-39", icon:"💡", text:"برای یک مشکل سه راه‌حل طراحی کن و عملی‌ترین را در مقیاس کوچک امتحان کن.", durationMin:90},
    {id:"new-epic-40", icon:"🎁", text:"یک هدیه یا یادداشت شخصی با امکانات موجود برای کسی آماده کن.", durationMin:90},
    {id:"new-epic-41", icon:"📌", text:"یادداشت‌های پراکنده درباره یک موضوع را به راهنمایی کوتاه و قابل استفاده تبدیل کن.", durationMin:90},
    {id:"new-epic-42", icon:"🧮", text:"برای یک خرید مهم معیارها را بنویس و چند گزینه را بدون عجله مقایسه کن.", durationMin:90},
    {id:"new-epic-43", icon:"🌱", text:"روی یک مهارت تمرین هدفمند انجام بده و نمونه قبل و بعدت را نگه دار.", durationMin:90},
    {id:"new-epic-44", icon:"🛟", text:"فهرست منابع حمایتی و کارهای ضروری روزهای سخت را آماده و در دسترس نگه دار.", durationMin:90},
    {id:"new-epic-45", icon:"🔄", text:"پروژه نیمه‌تمامی را انتخاب کن و تصمیم بگیر ادامه بدهی، کوچک‌ترش کنی یا کنارش بگذاری.", durationMin:90},
    {id:"new-epic-46", icon:"🎬", text:"یک ویدیوی کوتاه یا نمایش تصویری از موضوع دلخواهت برنامه‌ریزی و تهیه کن.", durationMin:90},
    {id:"new-epic-47", icon:"📚", text:"سه منبع آموزشی را مقایسه کن و برای یادگیری یک موضوع برنامه کوتاهی بچین.", durationMin:90},
    {id:"new-epic-48", icon:"🗂️", text:"سیستم نام‌گذاری ساده‌ای برای فایل‌هایت طراحی کن و روی یک پوشه اجرا کن.", durationMin:90},
    {id:"new-epic-49", icon:"✉️", text:"یک پیام قدردانی دقیق برای فردی بنویس که روی زندگی‌ات اثر گذاشته است.", durationMin:90},
    {id:"new-epic-50", icon:"🏁", text:"یکی از کارهای بازت را با تعریف پایان روشن به نتیجه برسان و بعد استراحت کن.", durationMin:90},
  ],
};
function shuffle(arr){
  const a = [...arr];
  for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; }
  return a;
}
function pickWeightedTier(){
  const entries = Object.entries(QUEST_TIERS);
  const total = entries.reduce((s,[,t])=>s+t.weight,0);
  let r = Math.random()*total;
  for(const [key,t] of entries){ if(r < t.weight) return key; r -= t.weight; }
  return entries[0][0];
}
function getQuestDurationMs(def, tier){
  const fallback = tier==='epic'?60:tier==='rare'?30:tier==='normal'?15:10;
  const min = Math.max(10, Number(def?.durationMin) || fallback);
  return min * 60 * 1000;
}
// Old quest IDs and bags are incompatible with this catalogue. Never penalize an
// obsolete active quest; keep cooldown, leave mode, XP and history untouched.
function migrateQuestCatalog(){
  const quest = DB.quest;
  if(quest.catalogVersion === 2) return false;
  quest.bags = {};
  quest.recent = {};
  if(quest.current && !Object.values(QUEST_POOL).some(pool => pool.some(q => q.id === quest.current.id))){
    quest.current = null;
    quest.nextAt = Date.now();
    quest.waitStart = Date.now();
  }
  quest.catalogVersion = 2;
  return true;
}
function generateQuest(){
  migrateQuestCatalog();
  if(!DB.quest.bags || typeof DB.quest.bags !== 'object' || Array.isArray(DB.quest.bags)) DB.quest.bags = {};
  if(!DB.quest.recent || typeof DB.quest.recent !== 'object' || Array.isArray(DB.quest.recent)) DB.quest.recent = {};
  const tier = pickWeightedTier();
  const pool = QUEST_POOL[tier];
  const valid = new Set(pool.map(q=>q.id));
  let bag = DB.quest.bags[tier];
  // A damaged or old backup must not cause an undefined quest or duplicates.
  if(!Array.isArray(bag) || bag.some(id=>!valid.has(id)) || new Set(bag).size !== bag.length) bag = [];
  let recent = DB.quest.recent[tier];
  if(!Array.isArray(recent)) recent = [];
  recent = recent.filter(id=>valid.has(id)).slice(-25);
  if(!bag.length){
    const avoid = new Set(recent);
    // pop() serves the safe half first, so a cycle boundary cannot bring
    // any of the last 25 quests of this tier straight back.
    bag = shuffle(pool.filter(q=>avoid.has(q.id)).map(q=>q.id))
      .concat(shuffle(pool.filter(q=>!avoid.has(q.id)).map(q=>q.id)));
  }
  const id = bag.pop();
  DB.quest.bags[tier] = bag;
  DB.quest.recent[tier] = recent.filter(old=>old!==id).concat(id).slice(-25);
  const def = pool.find(q=>q.id===id);
  const durationMs = getQuestDurationMs(def, tier);
  DB.quest.current = {
    tier,
    id,
    text: def.text,
    icon: def.icon,
    xp: QUEST_TIERS[tier].xp,
    durationMs,
    startedAt: null,
    expiresAt: null
  };
}
/* v13: quest cooldown is 60 minutes; each level of the "Faster Quests"
   skill reduces it by 4 minutes (min 40 minutes). The constants live at
   the top of the file (STORE section) so no boot-time code can ever
   reach them before initialization. */
function questCooldownMs(){
  const tier = DB.skillTiers?.questCooldown || 0;
  return Math.max(40, QUEST_COOLDOWN_MIN - tier*QUEST_COOLDOWN_STEP_MIN) * 60*1000;
}
/* v16.4: honestly declining a quest ("من شرایط انجام این کوئست رو ندارم")
   costs no XP — the quest is simply discarded and the next one shows up
   after this short break. v16.5: the short break is ONLY for this honest
   decline; running out of time is punished exactly like a deliberate skip
   (same XP penalty, same normal cooldown). */
function questDeclineCooldownMs(){ return QUEST_DECLINE_COOLDOWN_MIN * 60*1000; }
/* Normalize a pending quest wait scheduled by an OLD build. Old builds
   used a 2-minute fresh-install wait and/or a 5-minute honest-decline break,
   both strictly shorter than the new 40-minute floor. If a wait is still in
   the future and its planned duration is strictly under 40 minutes, rebase it
   to the full current cooldown (60 min, or the 40-minute floor at tier 5).
   A fresh install (60 min) and a new honest-decline/leave break (exactly
   40 min) stay untouched, and a tier-5 rebase is idempotent. No version flag.
   v24.28: this whole normalization is wrapped so it can NEVER break boot —
   a cosmetic rebase must not be able to leave the app stuck on its loading
   skeletons (that is exactly what an unguarded TDZ throw did in v24.27). */
function rebasePendingQuestWait(){
  try{
    if(DB.quest?.current) return;
    const nextAt = DB.quest?.nextAt;
    const waitStart = DB.quest?.waitStart;
    if(typeof nextAt!=='number' || typeof waitStart!=='number') return;
    if(nextAt <= Date.now()) return;
    if(nextAt - waitStart >= 40*60*1000) return;
    DB.quest.nextAt = Date.now() + questCooldownMs();
    persist();
  }catch(_){ /* keep the pending wait as-is; the app must still boot */ }
}
/* Honest-decline exit: drop the current quest and schedule the next one soon.
   Only abandonQuest() uses this; every other exit keeps the normal cooldown. */
function discardQuest(){
  DB.quest.current = null;
  DB.quest.waitStart = Date.now();
  DB.quest.nextAt = Date.now() + questDeclineCooldownMs();
}
/* v16.5: single source of truth for the quest punishment. Both the deliberate
   "⏭️ ردش کن (با جریمه)" button (skipQuest) and the timer running out
   (failQuest) deduct exactly this amount, so the two can never drift apart. */
function questSkipPenalty(questXp){
  const xp = Math.max(0, Number(questXp) || 0);
  const timerPenalty = Math.floor(xp / 2);
  return Math.max(timerPenalty + 1, Math.ceil(xp * 0.65));
}
/* Extra time is a purchase from the XP Shop wallet, not a level penalty.
   Extend the existing deadline and the progress bar's total by equal amounts. */
const QUEST_EXTENSION_MIN = 5;
const QUEST_EXTENSION_COST = 2;
function extendQuestTime(){
  const q=DB.quest.current;
  if(questLeaveOn() || !q?.startedAt || !Number.isFinite(q.expiresAt) || !Number.isFinite(q.durationMs)) return;
  // The deadline may have passed since the last one-second tick.
  if(Date.now()>=q.expiresAt){ failQuest(); return; }
  if(!spendXP(QUEST_EXTENSION_COST)){ toast('⚠️ XP کافی نداری'); return; }
  const extra=QUEST_EXTENSION_MIN*60*1000;
  q.expiresAt+=extra;
  q.durationMs+=extra;
  persist();
  renderQuestBox();
  toast(`⏱️ ${toFaDigits(QUEST_EXTENSION_MIN)} دقیقه به مهلت کوئست اضافه شد · ${toFaDigits(QUEST_EXTENSION_COST)} XP خرج شد`);
}
function updateQuestWallet(el){
  const button=el.querySelector('.quest-extend-btn');
  const balance=DB.xpWallet||0;
  if(!button || button.dataset.balance===String(balance)) return;
  button.dataset.balance=String(balance);
  button.disabled=balance<QUEST_EXTENSION_COST;
  button.title=button.disabled?'⚠️ XP کافی نداری':'';
  el.querySelector('#questWallet').textContent=`موجودی: ${faNum(balance)} XP`;
}
function completeQuest(){
  if(!DB.quest.current) return;
  const q = DB.quest.current;
  DB.quest.current = null;
  DB.quest.waitStart = Date.now();
  DB.quest.nextAt = Date.now() + questCooldownMs();
  DB.stats.questsCompleted = (DB.stats.questsCompleted||0) + 1;
  const d = todayISO();
  DB.stats.questsCompletedByDate[d] = (DB.stats.questsCompletedByDate[d]||0) + 1;
  const bonus = 1 + 0.1*(DB.skillTiers.questXp||0);
  const xpGain = Math.round(q.xp * bonus);
  addXP(xpGain);
  toast(`✅ آفرین! +${xpGain} XP گرفتی`);
  checkPerfectDay();
  save();
  renderXP();
}
/* Deliberate skip: costs XP (see questSkipPenalty) and keeps the normal
   cooldown. Labelled as such on the card so the two ways out stay
   distinguishable. */
function skipQuest(){
  if(!DB.quest.current) return;
  const q = DB.quest.current;
  const penalty = questSkipPenalty(q.xp);
  DB.quest.current = null;
  DB.quest.waitStart = Date.now();
  DB.quest.nextAt = Date.now() + questCooldownMs();
  addXP(-penalty);
  toast(`⏭️ رد شد — ${penalty} XP کم شد`);
  save();
  renderXP();
}
/* v16.4: "🚫 شرایط انجامش رو ندارم" — an honest decline.
   No XP is lost; the next quest arrives after QUEST_DECLINE_COOLDOWN_MIN. */
function abandonQuest(){
  if(!DB.quest.current) return;
  discardQuest();
  toast('🚫 اشکالی نداره — این مأموریت بدون کسر XP رد شد');
  save();
  renderXP();
}
/* v16.5: the timer running out is punished EXACTLY like a deliberate skip —
   same XP deduction (questSkipPenalty) and same normal cooldown. The short
   40-minute break is reserved for the honest "شرایطش رو ندارم" decline only. */
function failQuest(){
  if(!DB.quest.current) return;
  const q = DB.quest.current;
  const penalty = questSkipPenalty(q.xp);
  DB.quest.current = null;
  DB.quest.waitStart = Date.now();
  DB.quest.nextAt = Date.now() + questCooldownMs();
  addXP(-penalty);
  toast(`⏰ مهلت انجام مأموریت تمام شد — ${penalty} XP کسر شد`);
  save();
  renderXP();
}
function fmtCountdown(ms){
  if(ms<0) ms=0;
  const totalSec = Math.floor(ms/1000);
  const h = Math.floor(totalSec/3600);
  const m = Math.floor((totalSec%3600)/60), s = totalSec%60;
  if(h > 0){
    return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0');
  }
  return String(m).padStart(2,'0')+':'+String(s).padStart(2,'0');
}
/* PERF: this runs every second. The card's HTML is only rebuilt when the quest
   actually changes; while waiting, just the countdown text and bar width are
   updated in place, and all DOM work is skipped while the dashboard is hidden
   (quest generation + notifications still happen regardless). */
let __questSig = null, __questCountdownEl = null, __questFillEl = null;
function dashboardActive(){ return !!document.getElementById('view-dashboard')?.classList.contains('active'); }
/* v17: «مرخصی» (time off) — one tick on the quest card puts the quests on hold.
   It is a pause, never a punishment: ticking it puts the quest in hand away
   exactly like the honest decline (no XP lost), and while it stays ticked no
   new quest is generated, nothing expires and no notification is sent.
   Unticking it starts the usual short break before the next quest arrives.
   The answer lives in DB.quest.leave, so it survives a reload and travels
   inside the backup file like every other setting. */
function questLeaveOn(){ return !!(DB.quest && DB.quest.leave); }
function setQuestLeave(on, silent){
  if(!DB.quest) return;
  on = !!on;
  const was = !!DB.quest.leave;
  DB.quest.leave = on;
  if(was !== on){
    DB.quest.current = null;                            // nothing runs during the break — and nothing is deducted
    DB.quest.waitStart = Date.now();
    DB.quest.nextAt = Date.now() + questDeclineCooldownMs();
  }
  __questSig = null;                                    // force the card to repaint in its new state
  save();
  renderQuestBox();
  if(!silent && was !== on){
    toast(on ? '🌴 مرخصی فعال شد — تا تیکش رو برنداری کوئستی نمیاد' : '🎯 مرخصی تموم شد — کوئست بعدی تا ۴۰ دقیقه دیگه میاد');
  }
}
function toggleQuestLeave(on){ setQuestLeave(on); }
/* The same tick row is shown in every state of the card, so the way back is
   always one tap away. */
function questLeaveRowHtml(){
  return `<label class="quest-leave-row"><input type="checkbox" id="questLeaveToggle" ${questLeaveOn()?'checked':''} onchange="toggleQuestLeave(this.checked)"><span class="quest-leave-name">🌴 مرخصی</span><span class="quest-leave-hint">تیک بزنی، دیگه کوئست نمیاد</span></label>`;
}
function renderQuestBox(){
  if(migrateQuestCatalog()) persist();
  const now = Date.now();
  /* v17: on «مرخصی» the whole quest engine rests — no generation, no timer,
     no penalty. Only the card that explains it and the tick to come back. */
  if(questLeaveOn()){
    const leaveEl = document.getElementById('questCard');
    if(!leaveEl) return;
    if(__questSig !== 'leave'){
      if(!dashboardActive()) return;
      __questSig = 'leave'; __questCountdownEl = null; __questFillEl = null;
      leaveEl.innerHTML = `<div class="quest-box quest-box-leave">
        <div class="quest-waiting">
          <div class="quest-emoji">🌴</div>
          <div class="quest-info">
            <div class="quest-tier-lbl" style="color:var(--txt-dim);">🌴 مرخصی</div>
            <div class="quest-title">کوئست‌ها متوقف شدن — هر وقت خواستی تیک «مرخصی» رو بردار تا دوباره شروع بشن.</div>
            <div class="quest-no-penalty">🍃 توی مرخصی هیچ XP ای کم نمی‌شه</div>
          </div>
        </div>
        ${questLeaveRowHtml()}
      </div>`;
    }
    return;
  }
  if(!DB.quest.current && now >= DB.quest.nextAt){
    generateQuest();
    localStorage.setItem(STORE_KEY, JSON.stringify(DB));
    toast('🎯 یه مأموریت جدید رسید!');
    sendNotification('🎯 مأموریت جدید رسید!', DB.quest.current ? DB.quest.current.text : '',{kind:'quest'});
  }
  const el = document.getElementById('questCard');
  if(!el) return;
  const q = DB.quest.current;
  if(q){
    if(!q.durationMs) q.durationMs = getQuestDurationMs(null, q.tier);
    const isVisible = dashboardActive() && !document.hidden && el.offsetParent !== null;
    if(!q.startedAt && isVisible){
      q.startedAt = now;
      q.expiresAt = now + q.durationMs;
      save();
    }
    if(q.startedAt && now >= q.expiresAt){
      failQuest();
      return;
    }
    const remain = q.startedAt ? Math.max(0, q.expiresAt - now) : q.durationMs;
    const pct = Math.min(100, Math.max(0, (remain / q.durationMs) * 100));
    const sig = 'q|'+q.tier+'|'+q.xp+'|'+q.text+'|'+(q.startedAt ? 'running' : 'idle');
    if(sig !== __questSig){
      __questSig = sig; __questCountdownEl = null; __questFillEl = null;
      const meta = QUEST_TIERS[q.tier] || QUEST_TIERS.easy;
      el.innerHTML = `<div class="quest-box tier-${q.tier}">
        <div class="quest-top">
          <div class="quest-emoji">${q.icon}</div>
          <div class="quest-info">
            <div class="quest-tier-lbl" style="color:${meta.color};">${meta.icon} ${meta.label}</div>
            <div class="quest-title">${esc(q.text)}</div>
            <div class="quest-no-penalty">🍃 بدون جریمه — اگه شرایطش رو نداری راحت رد کن</div>
          </div>
          <div class="quest-xp" dir="ltr" style="color:${meta.color};">+${q.xp} XP</div>
        </div>
        <div class="quest-time-row">
          <div class="quest-active-timer">
            <span>⏳ مهلت انجام:</span>
            <span class="quest-active-countdown" dir="ltr" style="color:${meta.color};">${fmtCountdown(remain)}</span>
          </div>
          ${q.startedAt?`<div class="quest-extension">
            <button class="quest-extend-btn" type="button" onclick="extendQuestTime()" aria-describedby="questWallet">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 12a9 9 0 1 0-9 9M12 7v5l3 2m4 2v6m-3-3h6"/>
              </svg>
              <span>${toFaDigits(QUEST_EXTENSION_MIN)} دقیقه بیشتر با ${toFaDigits(QUEST_EXTENSION_COST)} XP</span>
            </button>
            <span id="questWallet" aria-live="polite"></span>
          </div>`:''}
        </div>
        <div class="quest-wait-track" style="margin-top:10px;"><div class="quest-active-fill quest-wait-fill" style="width:${pct.toFixed(2)}%; background:${meta.color};"></div></div>
        <div class="quest-actions">
          <button class="btn" onclick="completeQuest()">✅ انجامش دادم</button>
        </div>
        <div class="quest-actions quest-actions-sub">
          <button class="btn ghost" onclick="abandonQuest()">🚫 شرایط انجامش رو ندارم</button>
          <button class="btn ghost" onclick="skipQuest()">⏭️ ردش کن (با جریمه)</button>
        </div>
        ${questLeaveRowHtml()}
      </div>`;
    }
    if(dashboardActive()){
      updateQuestWallet(el);
      const activeCountEl = el.querySelector('.quest-active-countdown');
      const activeFillEl = el.querySelector('.quest-active-fill');
      const txt = fmtCountdown(remain);
      if(activeCountEl && activeCountEl.textContent !== txt) activeCountEl.textContent = txt;
      if(activeFillEl) activeFillEl.style.width = pct.toFixed(2)+'%';
    }
  } else {
    const remain = Math.max(0, DB.quest.nextAt - now);
    const totalWait = Math.max(1, DB.quest.nextAt - (DB.quest.waitStart||now));
    const pct = Math.min(100, Math.max(0, 100 - (remain/totalWait)*100));
    if(__questSig !== 'wait'){
      if(!dashboardActive()) return;
      __questSig = 'wait'; __questCountdownEl = null; __questFillEl = null;
      el.innerHTML = `<div class="quest-box">
        <div class="quest-waiting">
          <div class="quest-emoji">⏱️</div>
          <div class="quest-info">
            <div class="quest-tier-lbl" style="color:var(--txt-dim);">🎯 مأموریت بعدی</div>
            <div class="quest-title">تا مأموریت بعدی: <span class="quest-countdown">${fmtCountdown(remain)}</span></div>
          </div>
        </div>
        <div class="quest-wait-track"><div class="quest-wait-fill" style="width:${pct}%"></div></div>
        ${questLeaveRowHtml()}
      </div>`;
      return;
    }
    if(!dashboardActive()) return;
    __questCountdownEl = __questCountdownEl || el.querySelector('.quest-countdown');
    __questFillEl = __questFillEl || el.querySelector('.quest-wait-fill');
    const txt = fmtCountdown(remain);
    if(__questCountdownEl && __questCountdownEl.textContent !== txt) __questCountdownEl.textContent = txt;
    if(__questFillEl) __questFillEl.style.width = pct.toFixed(2)+'%';
  }
}
setInterval(renderQuestBox, 1000);

/* ============ POMODORO ============ */
let pomoTab = 'focus';
let pomoPeriod = 'week';

function showPomoTab(tab){
  pomoTab = tab;
  document.querySelectorAll('.pomo-pane').forEach(p=>p.classList.remove('active'));
  document.getElementById('pomoPane-'+tab).classList.add('active');
  if(tab==='focus') renderPomoUI();
  if(tab==='stats'){ renderPomoStats(); renderPomoChart(); }
  if(tab==='manual'){ renderManualPomoData(); }
  if(tab==='settings') fillPomoSettingsForm();
}

function fmtMMSS(ms){
  if(ms<0) ms=0;
  const totalSec = Math.floor(ms/1000);
  const hh = Math.floor(totalSec/3600);
  const mm = Math.floor((totalSec%3600)/60);
  const ss = totalSec%60;
  if(hh>0) return String(hh).padStart(2,'0')+':'+String(mm).padStart(2,'0')+':'+String(ss).padStart(2,'0');
  return String(mm).padStart(2,'0')+':'+String(ss).padStart(2,'0');
}

/* v13.1: session end now plays a LOUD, repeating two-tone alarm (classic
   digital-clock style) instead of a soft short ding, so the user clearly
   notices the session finished. The function name and every call site stay
   the same. Also fires a distinct vibration pattern on phones. */
function playPomoChime(){
  try{
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if(!Ctx) return;
    const ctx = new Ctx();
    if(ctx.state === 'suspended'){ ctx.resume().catch(()=>{}); }
    const now = ctx.currentTime;
    // Alarm timbre: two alternating bright notes (B5 ~988Hz / F6 ~1397Hz),
    // each tone is a square-ish wave doubled with a detuned sine partial.
    const f1 = 987.77, f2 = 1396.91;
    const groups = 6;          // 3 on-off cycles of the two-note pattern
    const noteLen = 0.22;      // each beep length
    const gap = 0.04;
    const peak = 0.42;         // loud alarm level
    for(let i=0; i<groups; i++){
      const t = now + i * (noteLen + gap);
      const freq = (i % 2 === 0) ? f1 : f2;
      const dur = noteLen + 0.02;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.012);
      g.gain.setValueAtTime(peak, t + noteLen - 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + noteLen);
      g.connect(ctx.destination);

      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, t);
      osc.connect(g);
      osc.start(t); osc.stop(t + dur);

      // bright harmonic partial so the alarm cuts through ambient noise
      const part = ctx.createOscillator();
      const pg = ctx.createGain();
      part.type = 'sine';
      part.frequency.setValueAtTime(freq * 2, t);
      pg.gain.setValueAtTime(0.0001, t);
      pg.gain.exponentialRampToValueAtTime(peak * 0.35, t + 0.012);
      pg.gain.exponentialRampToValueAtTime(0.0001, t + noteLen);
      part.connect(pg); pg.connect(ctx.destination);
      part.start(t); part.stop(t + dur);
    }
    // Phone vibration in the same rhythm (ignored where unsupported).
    try{
      if(navigator.vibrate) navigator.vibrate([180,80,180,80,180,80,180,80,180,80,180]);
    }catch(_){}
    const endAt = now + groups * (noteLen + gap) + 0.25;
    setTimeout(()=>{ try{ ctx.close(); }catch(e){} }, Math.max(2500, (endAt - now) * 1000));
  }catch(e){ /* audio unavailable, ignore silently */ }
}

const POMO_XP_PER_MIN = 2;
function addPomoMinutes(kind, minutes, date=todayISO(), opts={}){
  if(minutes<=0) return 0;
  DB.pomodoro.history = DB.pomodoro.history || {};
  const d = date || todayISO();
  DB.pomodoro.history[d] = DB.pomodoro.history[d] || {focus:0, break:0};
  DB.pomodoro.history[d][kind] = (DB.pomodoro.history[d][kind]||0) + minutes;
  if(kind==='focus'){ DB.pomodoro.history[d].sessions = (DB.pomodoro.history[d].sessions||0) + 1; }
  const bonus = 1 + 0.1*(DB.skillTiers.pomoXp||0);
  const xp = Math.round(minutes * POMO_XP_PER_MIN * bonus);
  addXP(xp);
  return xp;
}
const POMO_GOAL_BONUS_XP = 30;
function checkPomoGoalBonus(){
  const d = todayISO();
  const rec = DB.pomodoro.history[d];
  const goal = DB.pomodoro.settings.goalMinutes;
  if(goal>0 && rec && (rec.focus||0)>=goal && !rec.goalAwarded){
    rec.goalAwarded = true;
    addXP(POMO_GOAL_BONUS_XP);
    setTimeout(()=> toast(`🎯🎉 هدف روزانه‌ی پومودورو کامل شد! +${toFaDigits(POMO_GOAL_BONUS_XP)} XP`), 1600);
  }
}

function startFocus(){
  const dur = DB.pomodoro.settings.focusMin*60000;
  DB.pomodoro.session = { mode:'focus', status:'running', startAt:Date.now(), endAt: Date.now()+dur, totalMs:dur };
  save();
}
function startBreak(){
  const dur = DB.pomodoro.settings.breakMin*60000;
  DB.pomodoro.session = { mode:'break', status:'running', startAt:Date.now(), endAt: Date.now()+dur, totalMs:dur };
  save();
}
function startInfinite(){
  DB.pomodoro.session = { mode:'infinite', status:'running', startAt: Date.now(), baseElapsedMs:0 };
  save();
  toast('♾️ فوکوس بی‌نهایت فعال شد — هروقت خواستی «پایان و ثبت» رو بزن');
}
function pomoQuickStart(){
  if(DB.pomodoro.session) return;
  const next = DB.pomodoro.pendingNext;
  DB.pomodoro.pendingNext = null;
  if(next==='break') startBreak(); else startFocus();
}
function pauseSession(){
  const s = DB.pomodoro.session; if(!s || s.status!=='running') return;
  if(s.mode==='infinite'){ s.baseElapsedMs = (s.baseElapsedMs||0) + (Date.now()-s.startAt); }
  else { s.remainingMs = s.endAt - Date.now(); }
  s.status = 'paused';
  save();
}
function resumeSession(){
  const s = DB.pomodoro.session; if(!s || s.status!=='paused') return;
  if(s.mode==='infinite'){ s.startAt = Date.now(); }
  else { s.endAt = Date.now() + s.remainingMs; }
  s.status = 'running';
  save();
}
function endSession(){
  const s = DB.pomodoro.session; if(!s) return;
  if(s.mode==='infinite'){
    const elapsedMs = (s.baseElapsedMs||0) + (s.status==='running' ? Date.now()-s.startAt : 0);
    const mins = Math.round(elapsedMs/60000);
    DB.pomodoro.session = null;
    if(mins>0){ addPomoMinutes('focus', mins); toast(`✅ ${toFaDigits(mins)} دقیقه فوکوس ثبت شد · +${toFaDigits(mins*POMO_XP_PER_MIN)} XP`); checkPomoGoalBonus(); checkPerfectDay(); }
    save();
  } else {
    const remaining = s.status==='running' ? Math.max(0, s.endAt-Date.now()) : (s.remainingMs||0);
    const elapsedMs = Math.max(0, (s.totalMs||0) - remaining);
    const mins = Math.round(elapsedMs/60000);
    const mode = s.mode;
    DB.pomodoro.session = null;
    if(mins>0){
      addPomoMinutes(mode, mins);
      toast(`✅ ${toFaDigits(mins)} دقیقه ${mode==='focus'?'فوکوس':'استراحت'} ثبت شد · +${toFaDigits(mins*POMO_XP_PER_MIN)} XP`);
      if(mode==='focus'){ checkPomoGoalBonus(); checkPerfectDay(); }
    }
    save();
  }
}
function completePomoSession(){
  const s = DB.pomodoro.session; if(!s) return;
  const mode = s.mode;
  const mins = mode==='focus' ? DB.pomodoro.settings.focusMin : DB.pomodoro.settings.breakMin;
  addPomoMinutes(mode, mins);
  if(mode==='focus'){ checkPomoGoalBonus(); checkPerfectDay(); }
  playPomoChime();
  setTimeout(()=>{
    sendNotification(mode==='focus' ? '🔔 فوکوس تموم شد!' : '🔔 استراحت تموم شد!', mode==='focus' ? 'برگرد به برنامه و استراحت رو شروع کن ☕' : 'برگرد به برنامه و فوکوس بعدی رو شروع کن 💪');
  }, 900);
  toast(mode==='focus' ? '🔔 فوکوس تموم شد! هروقت آماده بودی استراحت رو شروع کن ☕' : '🔔 استراحت تموم شد! هروقت آماده بودی فوکوس بعدی رو شروع کن 💪');
  DB.pomodoro.session = null;
  DB.pomodoro.pendingNext = mode==='focus' ? 'break' : 'focus';
  save();
}
function tickPomo(){
  const s = DB.pomodoro.session;
  if(s && s.status==='running' && s.mode!=='infinite' && Date.now()>=s.endAt){
    completePomoSession();
    return;
  }
  if(document.getElementById('view-pomodoro')?.classList.contains('active') && pomoTab==='focus') renderPomoUI();
}
setInterval(lpKeepAlive(tickPomo), 500);

/* PERF: renderPomoUI runs every 500ms while the pomodoro view is open. The
   buttons, classes, labels and hints are now rebuilt only when the session
   state actually changes; in between, only the countdown text node moves. */
let __pomoSig = null;
function renderPomoUI(){
  const circle = document.getElementById('pomoCircle');
  if(!circle) return;
  const timeTxt = document.getElementById('pomoTimeTxt');
  const s = DB.pomodoro.session;
  const sig = s
    ? s.mode+'|'+s.status
    : 'idle|'+(DB.pomodoro.pendingNext||'')+'|'+DB.pomodoro.settings.focusMin+'|'+DB.pomodoro.settings.breakMin;
  if(sig === __pomoSig){
    if(s && s.status==='running' && timeTxt){
      const val = s.mode==='infinite'
        ? fmtMMSS((s.baseElapsedMs||0) + (Date.now()-s.startAt))
        : fmtMMSS(Math.max(0, s.endAt-Date.now()));
      if(timeTxt.textContent !== val) timeTxt.textContent = val;
    }
    return;
  }
  __pomoSig = sig;
  const modeLbl = document.getElementById('pomoModeLbl');
  const hint = document.getElementById('pomoHint');
  const actions = document.getElementById('pomoActions');
  circle.classList.remove('running','break-mode','infinite-mode');
  if(!s){
    const next = DB.pomodoro.pendingNext;
    const isBreakNext = next==='break';
    const nextMin = isBreakNext ? DB.pomodoro.settings.breakMin : DB.pomodoro.settings.focusMin;
    modeLbl.textContent = isBreakNext ? '☕ استراحت' : '🎯 فوکوس';
    timeTxt.textContent = fmtMMSS(nextMin*60000);
    hint.textContent = next
      ? (isBreakNext ? 'فوکوس تموم شد! هروقت آماده بودی استراحت رو شروع کن' : 'استراحت تموم شد! هروقت آماده بودی فوکوس بعدی رو شروع کن')
      : 'برای شروع بزن، یا چند ثانیه روی تایمر نگه‌دار برای فوکوس بی‌نهایت ♾️';
    actions.innerHTML = `<button class="btn" onclick="pomoQuickStart()">▶️ ${isBreakNext?'شروع استراحت':(next?'شروع فوکوس بعدی':'شروع')}</button>`;
    return;
  }
  if(s.mode==='focus' || s.mode==='break'){
    circle.classList.add('running');
    if(s.mode==='break') circle.classList.add('break-mode');
    modeLbl.textContent = s.mode==='focus' ? '🎯 فوکوس' : '☕ استراحت';
    const remain = s.status==='running' ? Math.max(0, s.endAt-Date.now()) : s.remainingMs;
    timeTxt.textContent = fmtMMSS(remain);
    hint.textContent = s.status==='paused' ? '⏸️ روی مکثه' : (s.mode==='focus' ? 'تمرکز کن، تا آخرش کنارتم 🎯' : 'یکم نفس بکش ☕');
    actions.innerHTML = s.status==='running'
      ? `<button class="btn ghost" onclick="pauseSession()">⏸️ مکث</button><button class="btn danger" onclick="endSession()">⏹️ پایان جلسه</button>`
      : `<button class="btn" onclick="resumeSession()">▶️ ادامه</button><button class="btn danger" onclick="endSession()">⏹️ پایان جلسه</button>`;
  } else if(s.mode==='infinite'){
    circle.classList.add('infinite-mode');
    modeLbl.textContent = '♾️ فوکوس بی‌نهایت';
    const elapsedMs = (s.baseElapsedMs||0) + (s.status==='running' ? Date.now()-s.startAt : 0);
    timeTxt.textContent = fmtMMSS(elapsedMs);
    hint.textContent = 'هروقت خواستی تمومش کن، همون مدت برات ثبت می‌شه';
    actions.innerHTML = s.status==='running'
      ? `<button class="btn ghost" onclick="pauseSession()">⏸️ مکث</button><button class="btn" onclick="endSession()">⏹️ پایان و ثبت</button>`
      : `<button class="btn" onclick="resumeSession()">▶️ ادامه</button><button class="btn" onclick="endSession()">⏹️ پایان و ثبت</button>`;
  }
}

function fillPomoSettingsForm(){
  document.getElementById('pomoSetFocus').value = DB.pomodoro.settings.focusMin || 25;
  document.getElementById('pomoSetBreak').value = DB.pomodoro.settings.breakMin || 5;
  if(document.getElementById('pomoSetLongBreak')) document.getElementById('pomoSetLongBreak').value = DB.pomodoro.settings.longBreakMin || 15;
  if(document.getElementById('pomoSetCycleCount')) document.getElementById('pomoSetCycleCount').value = DB.pomodoro.settings.cycleCount || 4;
  document.getElementById('pomoSetGoalH').value = Math.floor((DB.pomodoro.settings.goalMinutes||0)/60);
  document.getElementById('pomoSetGoalM').value = (DB.pomodoro.settings.goalMinutes||0)%60;
  renderPomoNotifyStatus();
}
function savePomoSettings(){
  const f = parseInt(document.getElementById('pomoSetFocus').value) || 25;
  const b = parseInt(document.getElementById('pomoSetBreak').value) || 5;
  const lb = parseInt(document.getElementById('pomoSetLongBreak')?.value) || (DB.pomodoro.settings.longBreakMin || 15);
  const cy = parseInt(document.getElementById('pomoSetCycleCount')?.value) || (DB.pomodoro.settings.cycleCount || 4);
  const gh = parseInt(document.getElementById('pomoSetGoalH').value) || 0;
  const gm = parseInt(document.getElementById('pomoSetGoalM').value) || 0;
  DB.pomodoro.settings = { focusMin:Math.max(1,f), breakMin:Math.max(1,b), longBreakMin:Math.max(1,lb), cycleCount:Math.max(1,cy), goalMinutes:Math.max(0, gh*60+gm) };
  save();
  /* v21.7: one setting, one truth — the preset grid of the focus tab now shows
     the mode these numbers belong to instead of staying on the old one. */
  if(typeof window.syncPomoPresetFromSettings==='function') window.syncPomoPresetFromSettings();
  renderPomoUI();
  if(typeof window.renderPomoV66==='function') window.renderPomoV66();
  toast('✅ تنظیمات پومودورو ذخیره شد');
}

function renderManualTaskOptions(){
  const sel=document.getElementById('pomoManualTask'); if(!sel) return;
  const cur=sel.value;
  const tasks=(DB.tasks||[]).filter(t=>!t.inbox && !t.done);
  sel.innerHTML='<option value="">بدون تسک</option>'+tasks.map(t=>`<option value="${esc(t.id)}">${esc(t.title||t.text||'تسک')}</option>`).join('');
  if(tasks.some(t=>String(t.id)===String(cur))) sel.value=cur;
}
/* v21.7: this ran on every boot *and* on every manual entry, scanning the whole
   manual list for records that have not been migrated — a state that has not
   existed since the day the flag was introduced. One pass, remembered. */
function migrateLegacyManualPomoData(){
  if(DB.pomodoro?.manualMigrated) return;
  if(!Array.isArray(DB.pomodoro?.manualData)){ if(DB.pomodoro) DB.pomodoro.manualMigrated = true; return; }
  DB.pomodoro.history=DB.pomodoro.history||{};
  DB.pomodoro.sessionHistory=Array.isArray(DB.pomodoro.sessionHistory)?DB.pomodoro.sessionHistory:[];
  let changed=false;
  for(const m of DB.pomodoro.manualData){
    if(!m || !m.id || m.migratedToHistory) continue;
    const d=m.date||todayISO();
    DB.pomodoro.history[d]=DB.pomodoro.history[d]||{focus:0,break:0};
    DB.pomodoro.history[d][m.kind]=(DB.pomodoro.history[d][m.kind]||0)+(Number(m.minutes)||0);
    if(m.kind==='focus'){
      DB.pomodoro.history[d].sessions=(DB.pomodoro.history[d].sessions||0)+1;
      DB.pomodoro.sessionHistory.unshift({id:m.id,date:d,mode:'focus',minutes:Number(m.minutes)||0,plannedMinutes:Number(m.minutes)||0,taskId:m.taskId||'',startedAt:m.createdAt||Date.now(),endedAt:m.createdAt||Date.now(),pauseCount:0,score:100,note:m.note||'',source:'manual'});
    }
    m.migratedToHistory=true;
    changed=true;
  }
  DB.pomodoro.manualMigrated = true;
  if(changed){ DB.pomodoro.sessionHistory=DB.pomodoro.sessionHistory.slice(0,500); save(); }
}
function addManualPomoData(){
  const kind=document.getElementById('pomoManualKind')?.value||'focus';
  const minutes=Math.floor(Number(document.getElementById('pomoManualMinutes')?.value||0));
  const date=document.getElementById('pomoManualDate')?.value||todayISO();
  const note=(document.getElementById('pomoManualNote')?.value||'').trim();
  const taskId=kind==='focus' ? (document.getElementById('pomoManualTask')?.value||'') : '';
  if(!Number.isFinite(minutes)||minutes<1||minutes>1440){toast('⚠️ مدت را بین ۱ تا ۱۴۴۰ دقیقه وارد کن');return;}
  const id=uid();
  if(!Array.isArray(DB.pomodoro.manualData))DB.pomodoro.manualData=[];
  DB.pomodoro.manualData.push({id,kind,minutes,date,note,taskId,createdAt:Date.now(),migratedToHistory:true});
  const score=window.recordPomoSession(kind,minutes,{date,taskId,plannedMinutes:minutes,pauseCount:0,startedAt:Date.now()-minutes*60000,endedAt:Date.now(),completed:true,source:'manual',manualId:id,note});
  if(kind==='focus' && date===todayISO()) checkPomoGoalBonus();
  save();
  document.getElementById('pomoManualMinutes').value='';document.getElementById('pomoManualNote').value='';
  toast(`✅ ${toFaDigits(minutes)} دقیقه ${kind==='focus'?'مطالعه':'استراحت'} ثبت شد${kind==='focus'?` · امتیاز تمرکز ${toFaDigits(score)}/۱۰۰`:''}`);
  renderManualPomoData(); renderPomoStats(); window.renderPomoV66?.();
}
/* v21.7: deleteManualPomoData() had no caller (the manual list has no delete
   button — it only ever answered "this cannot be deleted") and
   getManualPomoTotal() was a stub that always returned 0. Both are gone;
   pomodoro.history stays the single source for every total. */
function getPomoTotal(date,kind){return (DB.pomodoro.history?.[date]?.[kind]||0);}
function renderManualPomoData(){
  const d=document.getElementById('pomoManualDate');if(d&&!d.value)d.value=todayISO();const date=d?.value||todayISO();
  renderManualTaskOptions();
  const f=document.getElementById('pomoManualTodayFocus'),b=document.getElementById('pomoManualTodayBreak');
  const totalF = getPomoTotal(date,'focus'), totalB = getPomoTotal(date,'break');
  if(f) f.textContent = typeof formatPomoTimeFa==='function' ? formatPomoTimeFa(totalF) : (toFaDigits(totalF)+' دقیقه');
  if(b) b.textContent = typeof formatPomoTimeFa==='function' ? formatPomoTimeFa(totalB) : (toFaDigits(totalB)+' دقیقه');
  const list=document.getElementById('pomoManualList');if(!list)return;
  const arr=(DB.pomodoro.manualData||[]).slice().sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
  list.innerHTML=arr.length?arr.slice(0,30).map(x=>{ const taskName=x.taskId?((DB.tasks||[]).find(t=>String(t.id)===String(x.taskId))?.title||'تسک'):''; const durFmt = typeof formatPomoTimeFa==='function' ? formatPomoTimeFa(x.minutes) : `${toFaDigits(x.minutes)} دقیقه`; return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);"><div><div style="font-weight:800;">${x.kind==='focus'?'📚':'☕'} ${durFmt}</div><div class="muted" style="font-size:11.5px;">${isoToJalaliText(x.date)||x.date}${taskName?' • 🎯 '+esc(taskName):''}${x.note?' • '+esc(x.note):''}</div></div></div>`; }).join(''):'<div class="muted" style="padding:10px 0;">هنوز ثبت دستی نداری.</div>';
}
function renderPomoStats(){
  const d = todayISO();
  const today = DB.pomodoro.history[d] || {focus:0, break:0};
  const totalFocus=getPomoTotal(d,'focus'), totalBreak=getPomoTotal(d,'break');
  const fmtFocus = typeof formatPomoTimeFa==='function' ? formatPomoTimeFa(totalFocus) : (toFaDigits(totalFocus)+' دقیقه');
  const fmtBreak = typeof formatPomoTimeFa==='function' ? formatPomoTimeFa(totalBreak) : (toFaDigits(totalBreak)+' دقیقه');
  const elF = document.getElementById('pomoTodayFocus');
  const elB = document.getElementById('pomoTodayBreak');
  if(elF) elF.textContent = fmtFocus;
  if(elB) elB.textContent = fmtBreak;

  const goal = DB.pomodoro.settings.goalMinutes||0;
  const pct = goal ? Math.min(100, (totalFocus/goal)*100) : 0;
  const bar = document.getElementById('pomoGoalBar');
  if(bar) bar.style.width = pct+'%';
  const goalTxt = document.getElementById('pomoGoalTxt');
  if(goalTxt){
    const fmtGoal = typeof formatPomoTimeFa==='function' ? formatPomoTimeFa(goal) : `${goal} دقیقه`;
    goalTxt.textContent = goal ? `${fmtFocus} از ${fmtGoal}` : `${fmtFocus}`;
  }
  const statusEl = document.getElementById('pomoGoalStatus');
  if(statusEl){
    if(!goal){ statusEl.textContent = 'هنوز هدف روزانه‌ای توی تنظیمات مشخص نکردی'; statusEl.style.color='var(--txt-dim2)'; }
    else if(totalFocus>=goal){ statusEl.textContent='✅ هدف امروز رو کامل کردی، آفرین!'; statusEl.style.color='var(--ok)'; }
    else {
      const remMins = Math.max(0, goal-totalFocus);
      const remFmt = typeof formatPomoTimeFa==='function' ? formatPomoTimeFa(remMins) : `${remMins} دقیقه`;
      statusEl.textContent = `${remFmt} تا رسیدن به هدف امروز مونده`;
      statusEl.style.color='var(--warn)';
    }
  }

  const days = last7();
  const dayLbl = days.map(dd=>new Date(dd).toLocaleDateString('fa-IR',{weekday:'short'}));
  const wc = document.getElementById('pomoWeekChecklist');
  if(wc){
    wc.innerHTML = days.map((dd,i)=>{
      const focusTotal=getPomoTotal(dd,'focus');
      const met = goal>0 && focusTotal>=goal;
      const cls = goal>0 ? (met?'met':'missed') : '';
      const sym = goal>0 ? (met?'✅':'▫️') : '⏺️';
      const durStr = typeof formatPomoHours==='function' ? formatPomoHours(focusTotal) : `${toFaDigits(focusTotal)} دقیقه`;
      return `<div class="pomo-day-chip ${cls}" title="${typeof formatPomoTimeFa==='function'?formatPomoTimeFa(focusTotal):focusTotal+' دقیقه'}"><div class="d">${dayLbl[i]}</div><div class="s">${sym}</div><div class="d num">${durStr}</div></div>`;
    }).join('');
  }
}
function renderPomoChart(){
  const canvas = document.getElementById('chartPomo');
  if(!canvas) return;
  let labels=[], values=[];
  if(pomoPeriod==='week'){
    const days = last7();
    labels = days.map(d=>new Date(d).toLocaleDateString('fa-IR',{weekday:'short'}));
    values = days.map(d=> getPomoTotal(d,'focus'));
  } else if(pomoPeriod==='month'){
    const now = new Date(); const year=now.getFullYear(), month=now.getMonth();
    const daysInMonth = new Date(year, month+1, 0).getDate();
    const weeks = [0,0,0,0,0];
    for(let day=1; day<=daysInMonth; day++){
      const d_=new Date(year, month, day); const iso = dateToLocalISO(d_);
      weeks[Math.floor((day-1)/7)] += getPomoTotal(iso,'focus');
    }
    const activeWeeks = Math.ceil(daysInMonth/7);
    values = weeks.slice(0, activeWeeks);
    labels = values.map((_,i)=>`هفته ${i+1}`);
  } else {
    const year = new Date().getFullYear();
    const months = new Array(12).fill(0);
    const dates=new Set([...(Object.keys(DB.pomodoro.history||{})), ...(DB.pomodoro.manualData||[]).map(x=>x.date)]);
    dates.forEach(dateStr=>{
      const dt = new Date(dateStr);
      if(dt.getFullYear()===year) months[dt.getMonth()] += getPomoTotal(dateStr,'focus');
    });
    labels = Array.from({length:12}, (_,i)=> new Date(year,i,1).toLocaleDateString('fa-IR',{month:'short'}));
    values = months;
  }
  drawBarChart(canvas, labels, values, cssVar('--neon'));
}

/* long-press on the pomo circle → infinite focus (only while idle) */
let pomoHoldTimer = null;
function pomoHoldStart(){
  if(DB.pomodoro.session) return;
  const circle = document.getElementById('pomoCircle');
  circle.classList.add('holding');
  pomoHoldTimer = setTimeout(()=>{
    circle.classList.remove('holding');
    startInfinite();
  }, 1200);
}
function pomoHoldCancel(){
  clearTimeout(pomoHoldTimer);
  document.getElementById('pomoCircle')?.classList.remove('holding');
}
(function initPomoCircleEvents(){
  const c = document.getElementById('pomoCircle');
  if(!c) return;
  c.addEventListener('pointerdown', pomoHoldStart);
  c.addEventListener('pointerup', pomoHoldCancel);
  c.addEventListener('pointerleave', pomoHoldCancel);
  c.addEventListener('pointercancel', pomoHoldCancel);
  c.addEventListener('contextmenu', e=>e.preventDefault());
})();

/* ============ CRITICAL TASK CRISIS MODE ============ */
const CRISIS_DURATION_MS = 60*60*1000; // 60 minutes
const CRISIS_COOLDOWN_MS = 2*60*60*1000; // don't re-trigger for 2h after resolving
function countCriticalOpen(){
  return DB.tasks.filter(t=>!t.inbox && !t.done && t.priority==='critical').length;
}
function applyCrisisTheme(on){
  document.documentElement.classList.toggle('crisis-mode', on);
  const banner = document.getElementById('crisisBanner');
  if(banner) banner.style.display = on ? 'flex' : 'none';
}
function checkCriticalCrisis(){
  if(DB.crisis.active) return;
  if(Date.now() < (DB.crisis.cooldownUntil||0)) return;
  if(countCriticalOpen() > 3){
    DB.crisis.active = true;
    DB.crisis.deadlineAt = Date.now() + CRISIS_DURATION_MS;
    save();
    applyCrisisTheme(true);
    openModal('crisisModalBg');
  }
}
function resolveCrisisSuccess(){
  DB.crisis.active = false;
  DB.crisis.cooldownUntil = Date.now() + CRISIS_COOLDOWN_MS;
  applyCrisisTheme(false);
  addXP(100);
  toast('🎉 عالی! تسک بحرانی رو به‌موقع تموم کردی! +۱۰۰ XP');
  save();
}
function resolveCrisisFailure(){
  DB.crisis.active = false;
  DB.crisis.cooldownUntil = Date.now() + CRISIS_COOLDOWN_MS;
  applyCrisisTheme(false);
  addXP(-10);
  toast('😔 از دستش دادیم! اینم جریمه‌ات که دفعه‌ی بعد بهتر عمل کنی (-۱۰ XP)');
  save();
}
function tickCrisis(){
  if(!DB.crisis.active) return;
  const remain = DB.crisis.deadlineAt - Date.now();
  if(remain<=0){ resolveCrisisFailure(); return; }
  const el = document.getElementById('crisisCountdown');
  if(el) el.textContent = fmtMMSS(remain);
}
setInterval(tickCrisis, 1000);

/* ============ YOU VS YOU (v24.11) ============
   The section is manual-only now: the user writes yesterday's study time,
   daily-plan progress and finished topics by hand in the entry tab, and the
   two all-time records are derived automatically from those entries. */
function yesterdayISO(){
  const d = new Date();
  d.setDate(d.getDate()-1);
  return dateToLocalISO(d);
}
/* The store is re-read on every call: an old backup, or an import that drops
   the key, must never make the section throw. */
function yvyStore(){
  if(!DB.yvyDaily || typeof DB.yvyDaily !== 'object' || Array.isArray(DB.yvyDaily)) DB.yvyDaily = {};
  return DB.yvyDaily;
}
function yvyEntry(dateISO){
  const e = yvyStore()[dateISO];
  if(!e || typeof e !== 'object') return null;
  return {
    studyMin: Math.max(0, Math.round(Number(e.studyMin)||0)),
    planPct:  Math.min(100, Math.max(0, Math.round(Number(e.planPct)||0))),
    topics:   Math.max(0, Math.round(Number(e.topics)||0)),
  };
}
function yvyHasEntry(dateISO){
  const e = yvyEntry(dateISO);
  return !!e && (e.studyMin>0 || e.planPct>0 || e.topics>0);
}
function yvyAllDates(){
  return Object.keys(yvyStore()).filter(d=>yvyHasEntry(d)).sort();
}
function yvyBestEver(field){
  let best = 0, bestDate = null;
  yvyAllDates().forEach(d=>{
    const v = yvyEntry(d)[field] || 0;
    if(v > best){ best = v; bestDate = d; }
  });
  return { value: best, date: bestDate };
}
function setYVYTab(tab){
  const t = tab==='entry' ? 'entry' : 'view';
  document.querySelectorAll('#yvyTabs .chip-opt').forEach(b=>{
    const on = b.dataset.yvyTab===t;
    b.classList.toggle('sel', on);
    b.setAttribute('aria-selected', on?'true':'false');
  });
  const view = document.getElementById('yvyPaneView');
  const entry = document.getElementById('yvyPaneEntry');
  if(view) view.style.display = t==='view' ? '' : 'none';
  if(entry) entry.style.display = t==='entry' ? '' : 'none';
  if(t==='entry') fillYVYEntryForm();
}
function fillYVYEntryForm(){
  const d = yesterdayISO();
  const e = yvyEntry(d) || { studyMin:0, planPct:0, topics:0 };
  const hEl = document.getElementById('yvyStudyH');
  const mEl = document.getElementById('yvyStudyM');
  const pEl = document.getElementById('yvyPlanPct');
  const tEl = document.getElementById('yvyTopics');
  if(hEl) hEl.value = e.studyMin ? Math.floor(e.studyMin/60) || '' : '';
  if(mEl) mEl.value = e.studyMin ? e.studyMin%60 || '' : '';
  if(pEl) pEl.value = yvyHasEntry(d) ? e.planPct : '';
  if(tEl) tEl.value = yvyHasEntry(d) ? e.topics : '';
  const clearBtn = document.getElementById('yvyClearBtn');
  if(clearBtn) clearBtn.style.display = yvyHasEntry(d) ? '' : 'none';
}
/* v24.11: type=number refuses Persian digits in some browsers, so each field
   is read as text and its Persian/Arabic digits are folded to ASCII first. */
/* Study time reads like the rest of the app: Persian digits and the same
   «۲ ساعت و ۳۰ دقیقه» wording the Pomodoro stats use. */
function yvyDurationLabel(mins){
  const m = Math.max(0, Math.round(Number(mins)||0));
  if(typeof window.formatPomoTimeFa === 'function'){
    try { return window.formatPomoTimeFa(m); } catch(_){ }
  }
  const h = Math.floor(m/60), rem = m%60;
  if(!m) return '۰ دقیقه';
  if(!h) return `${toFaDigits(m)} دقیقه`;
  return rem ? `${toFaDigits(h)} ساعت و ${toFaDigits(rem)} دقیقه` : `${toFaDigits(h)} ساعت`;
}
function yvyFieldNum(id){
  const el = document.getElementById(id);
  if(!el) return 0;
  const raw = String(el.value||'').trim()
    .replace(/[۰-۹]/g, d=>String(d.charCodeAt(0)-0x06F0))
    .replace(/[٠-٩]/g, d=>String(d.charCodeAt(0)-0x0660));
  return Math.max(0, Math.round(Number(raw)||0));
}
function saveYVYEntry(){
  const d = yesterdayISO();
  const h = yvyFieldNum('yvyStudyH');
  const m = yvyFieldNum('yvyStudyM');
  const pct = Math.min(100, yvyFieldNum('yvyPlanPct'));
  const topics = yvyFieldNum('yvyTopics');
  const studyMin = h*60 + m;
  if(studyMin<=0 && pct<=0 && topics<=0){
    toast('⚠️ حداقل یکی از سه عدد را وارد کن');
    return;
  }
  yvyStore()[d] = { studyMin, planPct:pct, topics, updatedAt: Date.now() };
  save();
  renderYVY();
  toast('✅ آمار دیروز ذخیره شد');
}
function clearYVYEntry(){
  const d = yesterdayISO();
  if(!yvyStore()[d]) return;
  delete yvyStore()[d];
  save();
  renderYVY();
  toast('🗑️ ثبت دیروز پاک شد');
}
function renderYVYYesterday(){
  const d = yesterdayISO();
  const e = yvyEntry(d) || { studyMin:0, planPct:0, topics:0 };
  const prettyDate = isoToJalaliText(d) || d;
  const dateEl = document.getElementById('yvyYesterdayDate');
  if(dateEl) dateEl.textContent = prettyDate;
  const cardsEl = document.getElementById('yvyYesterdayCards');
  if(cardsEl){
    const cards = [
      { icon:'📚', label:'مطالعه', value: yvyDurationLabel(e.studyMin), sub: e.studyMin>0 ? 'ثبت شده برای دیروز' : 'ثبت نشده' },
      { icon:'📈', label:'پیشروی برنامه روزانه', value: faNum(e.planPct)+'٪', sub: e.planPct>0 ? 'از برنامه‌ی دیروز' : 'ثبت نشده' },
      { icon:'📖', label:'مباحث تمام‌شده', value: faNum(e.topics)+' مبحث', sub: e.topics>0 ? 'تمام‌شده' : 'ثبت نشده' },
    ];
    cardsEl.innerHTML = cards.map(c=>`
      <div class="stat-card yvy-stat-card">
        <div class="stat-lbl">${c.icon} ${c.label}</div>
        <div class="stat-val">${c.value}</div>
        <div class="muted" style="font-size:11.5px; margin-top:4px;">${c.sub}</div>
      </div>`).join('');
  }
  const emptyNote = document.getElementById('yvyEmptyNote');
  if(emptyNote) emptyNote.style.display = yvyHasEntry(d) ? 'none' : '';
  const entryDate = document.getElementById('yvyEntryDate');
  if(entryDate) entryDate.textContent = prettyDate;
}
function renderYVYOverallRecords(){
  const el = document.getElementById('yvyOverallRecords');
  if(!el) return;
  const study = yvyBestEver('studyMin');
  const topics = yvyBestEver('topics');
  const rows = [
    { icon:'⏱️', label:'بیشترین زمان مطالعه در یک روز', rec: study, fmt:(v)=>v>0 ? yvyDurationLabel(v) : '—' },
    { icon:'📖', label:'بیشترین تعداد مباحث تمام‌شده در یک روز', rec: topics, fmt:(v)=>v>0 ? `${faNum(v)} مبحث` : '—' },
  ];
  el.innerHTML = rows.map(r=>`
    <div class="yvy-record-row">
      <div class="yvy-record-name">${r.icon} ${r.label}</div>
      <div class="yvy-record-val">${r.fmt(r.rec.value)}${r.rec.date ? `<span class="muted" style="font-size:11px; display:block;">${isoToJalaliText(r.rec.date)}</span>` : ''}</div>
    </div>`).join('');
}
function renderYVY(){
  if(!document.getElementById('yvyYesterdayCards')) return;
  renderYVYYesterday();
  renderYVYOverallRecords();
  fillYVYEntryForm();
}

/* ============ WEEKLY BOSS FIGHT ============ */
const BOSS_WEEK_MS = 7*24*60*60*1000;
const BOSS_DEADLINE_MS = 14*24*60*60*1000;
function checkBossDeadline(){
  const b = DB.boss.active;
  if(!b || b.noTimeLimit === true) return;
  if(!b.deadlineAt){ b.deadlineAt = Date.now() + BOSS_DEADLINE_MS; return; }
  if(Date.now() > b.deadlineAt){
    DB.boss.active = null;
    DB.boss.nextAvailableAt = Date.now() + BOSS_WEEK_MS;
    save();
    toast('⏰ مهلت ۱۴ روزه باس تموم شد — باس از دست رفت! یک هفته صبر کن تا باس جدید بیاد');
  }
}
function checkBossTrigger(){
  checkBossDeadline();
  if(DB.boss.active) return;
  if(Date.now() >= DB.boss.nextAvailableAt){
    /* v23.5: the daily question is answered better in the tasks section now
       that the fight has a tab of its own — its empty state carries the two
       buttons («شروع باس فایت» / «دیدن بخش باس») without covering the page.
       Only a user who is *already* in the tasks section gets the popup, so
       «الان هیچ باسی در جریان نیست» is never hidden behind a dialog. */
    if(viewActive('tasks')) openModal('bossTriggerModalBg');
  }
}
function declineBossFight(){
  closeModal('bossTriggerModalBg');
  DB.boss.nextAvailableAt = Date.now() + BOSS_WEEK_MS;
  save();
  renderBossContent();
  if(currentStatusFilter==='boss') renderTasks('boss');
  toast('باشه، هفته‌ی بعد دوباره می‌پرسیم ⏳');
}
let bossSetupSelected = [];
let bossEditMode = false;
function openBossSetup(){
  bossSetupSelected = [];
  bossEditMode = false;
  document.getElementById('bossSetupTitle').textContent = '⚔️ باس این هفته رو بساز';
  document.getElementById('bossNameInput').value = '';
  document.getElementById('bossNoTimeLimitInput').checked = false;
  const nt = document.getElementById('bossNewTaskInput'); if(nt) nt.value = '';
  renderBossTaskPicker();
  openModal('bossSetupModalBg');
}
function startEditBoss(){
  const b = DB.boss.active; if(!b) return;
  bossSetupSelected = [...b.taskIds];
  bossEditMode = true;
  document.getElementById('bossSetupTitle').textContent = '✏️ ویرایش باس';
  document.getElementById('bossNameInput').value = b.name;
  document.getElementById('bossNoTimeLimitInput').checked = b.noTimeLimit === true;
  const nt = document.getElementById('bossNewTaskInput'); if(nt) nt.value = '';
  renderBossTaskPicker();
  openModal('bossSetupModalBg');
}
function renderBossTaskPicker(){
  const list = DB.tasks.filter(t=>(!t.inbox) && (!t.done || bossSetupSelected.includes(t.id)));
  const el = document.getElementById('bossTaskPicker');
  if(!list.length){
    el.innerHTML = `<div class="empty" style="padding:16px;">تسک انجام‌نشده‌ای نداری — همین پایین یکی بساز</div>`;
  } else {
    el.innerHTML = list.map(t=>{
      const sel = bossSetupSelected.includes(t.id);
      return `<div class="boss-task-pick-row ${sel?'sel':''}" onclick="toggleBossTaskPick('${t.id}')">
        <div class="chk-box">${sel?'✓':''}</div>
        <div style="font-size:13px;">${esc(t.title)}</div>
      </div>`;
    }).join('');
  }
  document.getElementById('bossTaskCount').textContent = `(${toFaDigits(bossSetupSelected.length)} تسک)`;
}
function toggleBossTaskPick(taskId){
  const idx = bossSetupSelected.indexOf(taskId);
  if(idx>=0){ bossSetupSelected.splice(idx,1); }
  else { bossSetupSelected.push(taskId); }
  renderBossTaskPicker();
}
/* v21.7: a boss is only as good as the tasks behind it, and half a fight used to
   die here — «تسک انجام‌نشده‌ای نداری، اول چندتا تسک بساز» meant closing the
   sheet, going to the tasks section, writing them, and coming back (by which
   time the mood was gone). The picker now builds the task itself: it lands in
   DB.tasks like any other task, is selected for the fight straight away, and is
   still there in the tasks section afterwards. */
function addBossTaskInline(){
  const input = document.getElementById('bossNewTaskInput');
  const title = (input?.value||'').trim();
  if(!title){ toast('⚠️ اول اسم تسک جدید رو بنویس'); input?.focus(); return; }
  const t = {
    id: uid(), title, cat:'', date: todayISO(), priority:'medium', status:'notstarted',
    est:'', note:'', extraDeadlines:[], subtasks:[], inbox:false, color:null,
    done:false, created: todayISO()
  };
  DB.tasks.push(t);
  if(!bossSetupSelected.includes(t.id)) bossSetupSelected.push(t.id);
  if(input) input.value = '';
  save();
  renderBossTaskPicker();
  toast(`✅ تسک «${title}» ساخته و برای باس انتخاب شد`);
}
function confirmBossSetup(){
  const noTimeLimit = document.getElementById('bossNoTimeLimitInput').checked;
  const name = document.getElementById('bossNameInput').value.trim();
  if(!name){ toast('⚠️ اول اسم باس رو بنویس'); return; }
  if(bossSetupSelected.length<1){ toast('⚠️ حداقل یک تسک انتخاب کن'); return; }
  if(bossEditMode && DB.boss.active){
    const b = DB.boss.active;
    b.name = name;
    b.taskIds = [...bossSetupSelected];
    b.hitTaskIds = b.hitTaskIds.filter(id=>b.taskIds.includes(id));
    b.hp = Math.max(0, Math.round(b.maxHp * (1 - b.hitTaskIds.length/b.taskIds.length)));
    b.noTimeLimit = noTimeLimit;
    b.deadlineAt = noTimeLimit ? null : (b.deadlineAt || Date.now() + BOSS_DEADLINE_MS);
    toast('✏️ باس ویرایش شد');
  } else {
    DB.boss.active = { name, hp:100, maxHp:100, taskIds:[...bossSetupSelected], hitTaskIds:[], noTimeLimit, deadlineAt: noTimeLimit ? null : Date.now() + BOSS_DEADLINE_MS };
    toast(`⚔️ نبرد با «${name}» شروع شد!`);
  }
  bossEditMode = false;
  closeModal('bossSetupModalBg');
  save();
  renderBossContent();
  /* the fight's roster just changed, so the boss tab follows immediately */
  if(currentStatusFilter==='boss') renderTasks('boss');
}
function removeBossTaskRef(taskId){
  const b = DB.boss.active;
  if(!b || !b.taskIds.includes(taskId)) return;
  b.taskIds = b.taskIds.filter(id=>id!==taskId);
  b.hitTaskIds = b.hitTaskIds.filter(id=>id!==taskId);
  if(b.taskIds.length===0){
    DB.boss.active = null;
    DB.boss.nextAvailableAt = Date.now();
    toast('⚔️ چون همه‌ی تسک‌های باس پاک شدن، نبرد لغو شد');
  } else {
    b.hp = Math.max(0, Math.round(b.maxHp * (1 - b.hitTaskIds.length/b.taskIds.length)));
    toast('⚔️ یکی از تسک‌های باس پاک شد — HP باس به‌روز شد');
  }
}
function hitBossFromTask(taskId){
  const b = DB.boss.active;
  if(!b || !b.taskIds.includes(taskId) || b.hitTaskIds.includes(taskId)) return;
  const dmg = Math.round(b.maxHp / b.taskIds.length);
  b.hp = Math.max(0, b.hp - dmg);
  b.hitTaskIds.push(taskId);
  if(b.hp<=0){
    const name = b.name;
    DB.boss.active = null;
    DB.boss.nextAvailableAt = Date.now() + BOSS_WEEK_MS;
    addXP(100);
    document.getElementById('bossVictoryText').textContent = `«${name}» شکست خورد! +۱۰۰ XP`;
    openModal('bossVictoryModalBg');
  } else {
    toast(`⚔️ ضربه زدی! HP باس: ${toFaDigits(b.hp)}٪`);
  }
  renderBossContent();
}
function fmtBossCountdown(ms){
  if(ms<0) ms=0;
  const totalHours = Math.floor(ms/3600000);
  const days = Math.floor(totalHours/24);
  const hours = totalHours%24;
  return `${toFaDigits(days)} روز و ${toFaDigits(hours)} ساعت`;
}
function renderBossContent(){
  /* v23.5: the count on the «⚔️ باس» tab of the tasks section is the same
     roster this card draws, so the two are always repainted together. */
  if(typeof renderBossTaskTabBadge==='function') renderBossTaskTabBadge();
  const el = document.getElementById('bossContent');
  if(!el) return;
  checkBossDeadline();
  const b = DB.boss.active;
  if(b){
    const pct = Math.round((b.hp/b.maxHp)*100);
    const deadlineLeft = b.deadlineAt ? Math.max(0, b.deadlineAt - Date.now()) : 0;
    const deadlineHtml = b.noTimeLimit === true
      ? `<div class="boss-deadline">♾️ بدون لیمیت زمانی</div>`
      : b.deadlineAt
      ? `<div class="boss-deadline">⏰ مهلت ۱۴ روزه: <b class="num">${fmtBossCountdown(deadlineLeft)}</b></div>`
      : '';
    el.innerHTML = `<div class="boss-card">
      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
        <div class="boss-name">☠️ ${esc(b.name)}</div>
        <button class="btn ghost sm" onclick="startEditBoss()">✏️ ویرایش</button>
      </div>
      <div class="boss-hp-track"><div class="boss-hp-fill" style="width:${pct}%"></div><div class="boss-hp-text">${faNum(b.hp)} / ${faNum(b.maxHp)} HP</div></div>
      ${deadlineHtml}
      <div style="margin-top:16px;">
        ${b.taskIds.map(id=>{
          const t = DB.tasks.find(x=>x.id===id);
          const hit = b.hitTaskIds.includes(id);
          return `<div class="boss-task-row"><span class="st">${hit?'⚔️':'🛡️'}</span><span style="font-size:12.5px; ${hit?'text-decoration:line-through; color:var(--txt-dim2);':''}">${t?esc(t.title):'(تسک حذف شده)'}</span></div>`;
        }).join('')}
      </div>
    </div>`;
  } else if(Date.now() < DB.boss.nextAvailableAt){
    el.innerHTML = `<div class="card boss-countdown-box">
      <div style="font-size:36px;">⏳</div>
      <div class="muted" style="margin-top:10px;">تا باس فایت بعدی</div>
      <div class="boss-countdown-val num">${fmtBossCountdown(DB.boss.nextAvailableAt-Date.now())}</div>
    </div>`;
  } else {
    el.innerHTML = `<div class="card" style="text-align:center; padding:40px 20px;">
      <div style="font-size:36px;">⚔️</div>
      <p class="muted" style="margin-top:10px; font-size:13px;">یه هدف بزرگ داری؟ بذار به یه باس تبدیلش کنیم</p>
      <button class="btn" style="margin-top:14px;" onclick="openBossSetup()">شروع باس فایت</button>
    </div>`;
  }
  /* the boss tab of the tasks section is a view of this very fight: when the
     fight starts, changes or ends, an open tab follows along */
  if(viewActive('tasks') && currentStatusFilter==='boss') renderTasks('boss');
}
setInterval(()=>{ if(document.getElementById('view-boss')?.classList.contains('active')) renderBossContent(); }, 60000);

/* ============ SKILL TREE ============ */
const SKILL_TREE = [
  { key:'pomoXp',        icon:'⚡', name:'استاد فوکوس',   desc:'هر تیر +۱۰٪ XP پومودورو',                          maxTier:3 },
  { key:'questXp',       icon:'🎯', name:'شکارچی کوئست',  desc:'هر تیر +۱۰٪ XP کوئست‌های رندوم',                    maxTier:3 },
  { key:'shopDiscount',  icon:'💰', name:'چانه‌زن',        desc:'هر تیر ۱۰٪ تخفیف روی قیمت‌های XP Shop',            maxTier:2 },
  { key:'luckyBox',      icon:'🍀', name:'شانس بلند',      desc:'هر تیر شانس جعبه‌ی رایگان توی Mystery Box بیشتر می‌شه', maxTier:3 },
  { key:'criticalBonus', icon:'🔥', name:'قاتل بحران',     desc:'هر تیر +۵ XP برای هر تسک بحرانی که تموم می‌کنی',    maxTier:3 },
  { key:'streakGuard',   icon:'🛡️', name:'محافظ استریک',  desc:'هر تیر همون لحظه ۱ Streak Shield رایگان می‌گیری',  maxTier:5 },
  /* v21.7: five tiers instead of three — the wait for the next quest can now be
     shortened all the way from 60 to 40 minutes. */
  { key:'questCooldown', icon:'⏱️', name:'کوئست سریع',     desc:'هر تیر ۴ دقیقه از زمان انتظار کوئست بعدی کم می‌کنه (از ۶۰ به ۴۰ دقیقه)', maxTier:5 },
];
const SKILL_TIER_COST = 1;   // flat: every tier of every skill costs 1 point
function buySkillTier(key){
  const skill = SKILL_TREE.find(s=>s.key===key); if(!skill) return;
  const current = DB.skillTiers[key]||0;
  if(current>=skill.maxTier){ toast('این مهارت به حداکثر رسیده'); return; }
  if((DB.skillPoints||0) < SKILL_TIER_COST){ toast('⚠️ امتیاز مهارت کافی نداری'); return; }
  DB.skillPoints -= SKILL_TIER_COST;
  DB.skillTiers[key] = current+1;
  if(key==='streakGuard'){ DB.streakShields = (DB.streakShields||0)+1; toast('🛡️ +۱ Streak Shield گرفتی!'); }
  persist();
  renderSkillTree();
  toast(`🌳 ${skill.name} به تیر ${toFaDigits(DB.skillTiers[key])} رسید!`);
}
function renderSkillTree(){
  const ptsEl = document.getElementById('skillPointsVal');
  if(!ptsEl) return;
  ptsEl.textContent = faNum(DB.skillPoints);
  const grid = document.getElementById('skillTreeGrid');
  grid.innerHTML = SKILL_TREE.map(s=>{
    const tier = DB.skillTiers[s.key]||0;
    const maxed = tier>=s.maxTier;
    const dots = Array.from({length:s.maxTier}, (_,i)=> `<div class="skill-tier-dot ${i<tier?'filled':''}"></div>`).join('');
    return `<div class="skill-card">
      <div class="skill-top">
        <div class="skill-ic">${s.icon}</div>
        <div>
          <div class="skill-name">${s.name}</div>
          <div class="skill-desc">${s.desc}</div>
        </div>
      </div>
      <div class="skill-tiers">${dots}</div>
      ${maxed
        ? `<div class="skill-maxed">✓ تکمیل شده (${toFaDigits(tier)}/${toFaDigits(s.maxTier)})</div>`
        : `<button class="btn ${(DB.skillPoints||0)<SKILL_TIER_COST?'ghost':''} sm" style="width:100%; margin-top:12px;" onclick="buySkillTier('${s.key}')">تیر بعدی (${toFaDigits(tier)}/${toFaDigits(s.maxTier)}) — ۱ امتیاز</button>`
      }
    </div>`;
  }).join('');
}
function applyShopDiscount(baseCost){
  const tier = DB.skillTiers.shopDiscount||0;
  return Math.max(1, Math.round(baseCost * (1 - 0.1*tier)));
}

/* ============ XP SHOP ============ */
const STREAK_SHIELD_WEEKLY_LIMIT = 3;
function weekStartMs(){
  const d = new Date();
  d.setHours(0,0,0,0);
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - day);
  return d.getTime();
}
function spendXP(cost){
  if((DB.xpWallet||0) < cost) return false;
  DB.xpWallet -= cost;
  return true;
}
function buyXPBoost(){
  const cost = applyShopDiscount(100);
  if(!spendXP(cost)){ toast('⚠️ XP کافی نداری'); return; }
  DB.xpBoost = { activeUntil: Date.now() + 30*60*1000 };
  persist();
  renderXP();
  renderXPShop();
  toast('⚡ XP Boost ×۲ فعال شد! تا ۳۰ دقیقه همه‌ی XP هات دوبرابر می‌شه');
}
function buyStreakShield(){
  if((DB.streakShields||0) >= 1){ toast('🛡️ الان یه Streak Shield داری — اول مصرفش کن بعد دوباره بخر'); return; }
  const now = weekStartMs();
  const w = DB.streakShieldWeekly || { weekStart: now, count: 0 };
  if(w.weekStart !== now){ w.weekStart = now; w.count = 0; }
  if((w.count||0) >= STREAK_SHIELD_WEEKLY_LIMIT){ toast('⚠️ سقف خرید هفتگی Streak Shield (۳ عدد) پر شده — هفته‌ی بعد دوباره امتحان کن'); return; }
  const cost = applyShopDiscount(500);
  if(!spendXP(cost)){ toast('⚠️ XP کافی نداری'); return; }
  DB.streakShields = (DB.streakShields||0)+1;
  w.count = (w.count||0)+1;
  DB.streakShieldWeekly = w;
  persist();
  renderXP();
  renderXPShop();
  toast('🛡️ یه Streak Shield خریدی! یه روز از‌دست‌رفته‌ی عادت‌ها رو جبران می‌کنه');
}
const CITY_BONUS_ICONS = { tree:'🌳', bench:'🪑', lamp:'💡', fountain:'⛲', building:'🏢' };
const CITY_BONUS_NAMES = { tree:'درخت', bench:'نیمکت', lamp:'چراغ', fountain:'فواره', building:'ساختمان کوچیک' };
const MYSTERY_REWARDS = [
  { key:'xp10', weight:30, label:'⭐ +۱۰ XP — جایزه‌ی معمولی', apply:()=>{ addXP(10); } },
  { key:'xp25', weight:20, label:'⭐⭐ +۲۵ XP — جایزه‌ی خوب', apply:()=>{ addXP(25); } },
  { key:'boost', weight:15, label:'⚡ XP Boost ×۲ برای ۳۰ دقیقه فعال شد', apply:()=>{ DB.xpBoost = { activeUntil: Date.now()+30*60*1000 }; } },
  { key:'quest', weight:12, label:'🎯 یک Quest ویژه با XP بیشتر برات اومد', apply:()=>{ generateQuest(); DB.quest.current.tier = 'bonus'; DB.quest.current.xp = 75; } },
  { key:'shield', weight:10, label:'🔥 یک Streak Shield گرفتی — جلوی از دست رفتن یه روز استریک رو می‌گیره', apply:()=>{ DB.streakShields = (DB.streakShields||0)+1; } },
  { key:'xp50', weight:7, label:'⭐⭐⭐ +۵۰ XP — جایزه‌ی عالی', apply:()=>{ addXP(50); } },
  { key:'cityitem', weight:8, label:'🏙️ یه آیتم جدید برای Life City گرفتی', apply:()=>{
      const types = Object.keys(CITY_BONUS_ICONS);
      const t = types[Math.floor(Math.random()*types.length)];
      DB.cityBonusItems.push(t);
    } },
  { key:'xp100', weight:3, label:'⭐⭐⭐⭐ +۱۰۰ XP — جایزه‌ی بی‌نظیر', apply:()=>{ addXP(100); } },
  { key:'jackpot', weight:1.5, label:'💎 +۲۰۰ XP — Jackpot!! 🎉', apply:()=>{ addXP(200); } },
  { key:'freebox', weight:3, label:'👑 یه جعبه‌ی شانس دیگه، رایگان!', apply:()=>{} },
];
function pickWeightedReward(){
  const luckyBonus = (DB.skillTiers.luckyBox||0) * 3;
  const weights = MYSTERY_REWARDS.map(r=> r.key==='freebox' ? r.weight+luckyBonus : r.weight);
  const total = weights.reduce((s,w)=>s+w,0);
  let r = Math.random()*total;
  for(let i=0;i<MYSTERY_REWARDS.length;i++){ if(r<weights[i]) return MYSTERY_REWARDS[i]; r -= weights[i]; }
  return MYSTERY_REWARDS[0];
}
function openMysteryInfo(){
  const list = document.getElementById('mysteryInfoList');
  if(!list) return;
  const luckyBonus = (DB.skillTiers?.luckyBox||0) * 3;
  const weights = MYSTERY_REWARDS.map(r=>r.key==='freebox' ? r.weight+luckyBonus : r.weight);
  const total = weights.reduce((a,b)=>a+b,0);
  list.innerHTML = MYSTERY_REWARDS.map((r,i)=>{
    const pct = weights[i]/total*100;
    return `<div style="display:grid; grid-template-columns:1fr auto; gap:10px; align-items:center; padding:9px 10px; background:var(--bg2); border:1px solid var(--line); border-radius:10px;">
      <div style="font-size:12.5px; line-height:1.6;">${esc(r.label)}</div>
      <b class="num" style="white-space:nowrap;">${toFaDigits(pct.toFixed(2))}٪</b>
    </div>`;
  }).join('');
  openModal('mysteryInfoModalBg');
}
function buyMysteryBox(){
  const cost = applyShopDiscount(200);
  if(!spendXP(cost)){ toast('⚠️ XP کافی نداری'); return; }
  save();
  renderXPShop();
  openMysteryBox(0);
}
function openMysteryBox(chainDepth){
  const reward = pickWeightedReward();
  reward.apply();
  save();
  renderXPShop();
  showMysteryResult(reward.label, ()=>{
    if(reward.key==='freebox' && chainDepth<4){
      setTimeout(()=>openMysteryBox(chainDepth+1), 350);
    }
  });
}
function showMysteryResult(label, onClose){
  document.getElementById('mysteryResultText').textContent = label;
  openModal('mysteryModalBg');
  window._mysteryOnClose = onClose;
}
function closeMysteryModal(){
  closeModal('mysteryModalBg');
  const cb = window._mysteryOnClose; window._mysteryOnClose = null;
  if(cb) cb();
}
function checkStreakShields(){
  if(DB.streakShieldActive === false) return;
  if(!DB.streakShields || DB.streakShields<=0) return;
  const y1 = new Date(); y1.setDate(y1.getDate()-1);
  const y2 = new Date(); y2.setDate(y2.getDate()-2);
  const y1ISO = dateToLocalISO(y1), y2ISO = dateToLocalISO(y2);
  let used = false;
  (DB.habits||[]).forEach(h=>{
    if(!h.log[y1ISO] && h.log[y2ISO]){
      h.log[y1ISO] = true;
      used = true;
    }
  });
  if(used){
    DB.streakShields = Math.max(0, (DB.streakShields||1) - 1);
    toast('🔥 Streak Shield ازت محافظت کرد و استریکت حفظ شد!');
    save();
    renderAll();
  }
}
let __lastActiveDay = todayISO();
function checkMidnightTransition(){
  const nowDay = todayISO();
  if(nowDay !== __lastActiveDay){
    __lastActiveDay = nowDay;
    checkStreakShields();
    renderAll();
  }
}
setInterval(checkMidnightTransition, 1000);
function buyTheme(theme){
  const meta = THEME_META[theme];
  if(!meta) return;
  if(DB.themes.owned.includes(theme)){ toast('این تم رو قبلاً خریدی'); return; }
  const cost = applyShopDiscount(meta.cost);
  if(!spendXP(cost)){ toast('⚠️ XP کافی نداری'); return; }
  DB.themes.owned.push(theme);
  persist();
  renderXP();
  renderXPShop();
  toast(`🎉 تم ${meta.label} باز شد!`);
  /* v22: unlocking the 2,000 XP theme earns one quiet prismatic burst
     (js/v22.js; it silently does nothing in Performance Mode). */
  if(theme==='auroraPrism'){ try{ if(window.lpCelebrateAurora) window.lpCelebrateAurora(); }catch(_){ } }
}
/* PERF: the shop used to rebuild its entire grid (themes, inventory, costs)
   every second. The full render now runs only when the data signature changes;
   the 1s tick (tickXPShop below) just refreshes the wallet number and the
   boost countdown line. */
let __shopSig = null;
function shopDataSig(){
  const boostLeft = DB.xpBoost ? DB.xpBoost.activeUntil - Date.now() : 0;
  return [
    DB.xpWallet||0,
    (DB.themes.owned||[]).join(','),
    localStorage.getItem(THEME_KEY)||'dark',
    boostLeft>0 ? 1 : 0,
    DB.skillTiers?.shopDiscount||0,
    DB.streakShields||0,
    (DB.streakShieldWeekly||{}).weekStart||0,
    (DB.streakShieldWeekly||{}).count||0,
    (DB.cityBonusItems||[]).length
  ].join('|');
}
function tickXPShop(){
  const walletEl = document.getElementById('xpWalletVal');
  if(!walletEl) return;
  const w = faNum(DB.xpWallet);
  if(walletEl.textContent !== w) walletEl.textContent = w;
  const statusEl = document.getElementById('xpShopStatus');
  const boostLeft = DB.xpBoost ? DB.xpBoost.activeUntil - Date.now() : 0;
  if(statusEl){
    const txt = boostLeft>0
      ? `⚡ XP Boost فعاله — تا ${fmtMMSS(boostLeft)} دیگه همه‌ی XP هات دوبرابره`
      : 'الان بوستی فعال نیست';
    if(statusEl.textContent !== txt) statusEl.textContent = txt;
  }
  const sig = shopDataSig();
  if(sig !== __shopSig) renderXPShop();
}
function renderXPShop(){
  const walletEl = document.getElementById('xpWalletVal');
  if(!walletEl) return;
  __shopSig = shopDataSig();
  walletEl.textContent = faNum(DB.xpWallet);

  document.getElementById('costBoost').textContent = faNum(applyShopDiscount(100))+' XP';
  document.getElementById('costMystery').textContent = faNum(applyShopDiscount(200))+' XP';
  document.getElementById('costShield').textContent = faNum(applyShopDiscount(500))+' XP';

  const shieldLimitEl = document.getElementById('streakShieldWeeklyLimit');
  if(shieldLimitEl){
    const now = weekStartMs();
    const w = DB.streakShieldWeekly || { weekStart: now, count: 0 };
    const count = (w.weekStart===now) ? (w.count||0) : 0;
    const remaining = Math.max(0, STREAK_SHIELD_WEEKLY_LIMIT - count);
    const owned = (DB.streakShields||0) >= 1;
    let txt = `سقف خرید هفتگی: <b class="num">${toFaDigits(count)}/${toFaDigits(STREAK_SHIELD_WEEKLY_LIMIT)}</b> — ${toFaDigits(remaining)} خرید باقی‌مانده`;
    if(owned) txt += '<br>🛡️ الان یک Shield داری — اول مصرفش کن';
    shieldLimitEl.innerHTML = txt;
  }

  const statusEl = document.getElementById('xpShopStatus');
  const boostLeft = DB.xpBoost ? DB.xpBoost.activeUntil - Date.now() : 0;
  statusEl.innerHTML = boostLeft>0
    ? `⚡ XP Boost فعاله — تا ${fmtMMSS(boostLeft)} دیگه همه‌ی XP هات دوبرابره`
    : 'الان بوستی فعال نیست';

  const themesEl = document.getElementById('shopThemes');
  const activeTheme = localStorage.getItem(THEME_KEY) || 'dark';
  themesEl.innerHTML = Object.keys(THEME_META).filter(k=>THEME_META[k].cost>0).map(k=>{
    const meta = THEME_META[k];
    const owned = DB.themes.owned.includes(k);
    const active = activeTheme===k;
    /* v22: «شفق منشوری» is the shop's crown piece, so its card is a wide
       hero instead of a fourth small tile (styles: css/v22.css). Every
       other theme keeps the exact card it always had. */
    if(k==='auroraPrism'){
      return `<div class="theme-card theme-card-aurora" data-theme-card="auroraPrism">
      <div class="aurora-ultra-badge">✦ تم نهایی · ULTRA</div>
      <div class="theme-swatch aurora-swatch" style="background:${meta.swatch}"></div>
      <div class="theme-name aurora-name">${meta.icon} ${meta.label}</div>
      <div class="aurora-tagline">آسمانِ شفقِ زنده روی کل برنامه؛ گرون‌ترین و ظریف‌ترین تم Life Planner</div>
      <div class="aurora-feats"><span>🌈 نور شفقِ شناور</span><span>✨ برق منشوریِ ظریف</span><span>💎 درخشش زنده‌ی کارت‌ها</span></div>
      ${owned
        ? `<button class="btn ${active?'ghost':''} sm aurora-buy" onclick="useTheme('${k}')" ${active?'disabled':''}>${active?'✓ در حال استفاده':'استفاده کن'}</button>`
        : `<div class="theme-cost num aurora-cost">${faNum(applyShopDiscount(meta.cost))} XP</div><button class="btn sm aurora-buy" onclick="buyTheme('${k}')">خرید تم نهایی</button>`
      }
    </div>`;
    }
    return `<div class="theme-card">
      <div class="theme-swatch" style="background:${meta.swatch}"></div>
      <div class="theme-name">${meta.icon} ${meta.label}</div>
      ${owned
        ? `<button class="btn ${active?'ghost':''} sm" style="width:100%; margin-top:8px;" onclick="useTheme('${k}')" ${active?'disabled':''}>${active?'✓ در حال استفاده':'استفاده کن'}</button>`
        : `<div class="theme-cost num">${faNum(applyShopDiscount(meta.cost))} XP</div><button class="btn sm" style="width:100%; margin-top:8px;" onclick="buyTheme('${k}')">خرید</button>`
      }
    </div>`;
  }).join('');

  const invEl = document.getElementById('shopInventory');
  const rows = [];
  if(DB.streakShields>0) rows.push(`<div class="shop-inv-row"><div class="ic">🔥</div><div>Streak Shield · <b class="num">${toFaDigits(DB.streakShields)}</b> عدد</div></div>`);
  const cityCounts = {};
  (DB.cityBonusItems||[]).forEach(t=> cityCounts[t]=(cityCounts[t]||0)+1);
  Object.keys(cityCounts).forEach(t=>{
    rows.push(`<div class="shop-inv-row"><div class="ic">${CITY_BONUS_ICONS[t]}</div><div>${CITY_BONUS_NAMES[t]} توی Life City · <b class="num">${toFaDigits(cityCounts[t])}</b> عدد</div></div>`);
  });
  invEl.innerHTML = rows.length ? rows.join('') : `<div class="empty" style="padding:16px;">هنوز چیزی نخریدی</div>`;
}

/* ============ JALALI (PERSIAN) CALENDAR ============ */
function jDiv(a,b){ return ~~(a/b); }
function jMod(a,b){ return a - ~~(a/b)*b; }
function jalCal(jy){
  const breaks = [-61,9,38,199,426,686,756,818,1111,1181,1210,1635,2060,2097,2192,2262,2324,2394,2456,3178];
  const bl = breaks.length;
  const gy = jy + 621;
  let leapJ = -14, jp = breaks[0], jm, jump = 0, n, i;
  for(i=1;i<bl;i++){
    jm = breaks[i];
    jump = jm - jp;
    if(jy < jm) break;
    leapJ = leapJ + jDiv(jump,33)*8 + jDiv(jMod(jump,33),4);
    jp = jm;
  }
  n = jy - jp;
  leapJ = leapJ + jDiv(n,33)*8 + jDiv(jMod(n,33)+3,4);
  if(jMod(jump,33)===4 && jump-n===4) leapJ += 1;
  const leapG = jDiv(gy,4) - jDiv((jDiv(gy,100)+1)*3,4) - 150;
  const march = 20 + leapJ - leapG;
  if(jump-n < 6) n = n - jump + jDiv(jump,33)*33;
  let leap = jMod(jMod(n+1,33)-1,4);
  if(leap===-1) leap = 4;
  return { leap, gy, march };
}
function jG2d(gy,gm,gd){
  let d = jDiv((gy+jDiv(gm-8,6)+100100)*1461,4) + jDiv(153*jMod(gm+9,12)+2,5) + gd - 34840408;
  d = d - jDiv(jDiv(gy+100100+jDiv(gm-8,6),100)*3,4) + 752;
  return d;
}
function jD2g(jdn){
  let j = 4*jdn + 139361631;
  j = j + jDiv(jDiv(4*jdn+183187720,146097)*3,4)*4 - 3908;
  const i = jDiv(jMod(j,1461),4)*5 + 308;
  const gd = jDiv(jMod(i,153),5) + 1;
  const gm = jMod(jDiv(i,153),12) + 1;
  const gy = jDiv(j,1461) - 100100 + jDiv(8-gm,6);
  return { gy, gm, gd };
}
function toJalaali(gy,gm,gd){
  const jdn = jG2d(gy,gm,gd);
  const gy2 = jD2g(jdn).gy, jy0 = gy2 - 621;
  const r = jalCal(jy0);
  const jdn1f = jG2d(gy2,3,r.march);
  let k = jdn - jdn1f, jy = jy0, jm, jd;
  if(k>=0){
    if(k<=185){ jm = 1+jDiv(k,31); jd = jMod(k,31)+1; return {jy,jm,jd}; }
    k -= 186;
  } else {
    jy -= 1; k += 179;
    if(r.leap===1) k += 1;
  }
  jm = 7 + jDiv(k,30); jd = jMod(k,30) + 1;
  return { jy, jm, jd };
}
function toGregorian(jy,jm,jd){
  const r = jalCal(jy);
  const jdn = jG2d(r.gy,3,r.march) + (jm-1)*31 - jDiv(jm,7)*(jm-7) + jd - 1;
  return jD2g(jdn);
}
function jalaaliMonthLength(jy,jm){
  if(jm<=6) return 31;
  if(jm<=11) return 30;
  return jalCal(jy).leap===0 ? 30 : 29;
}
const JALALI_MONTHS = ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'];
const FA_DIGITS = ['۰','۱','۲','۳','۴','۵','۶','۷','۸','۹'];
function toFaDigits(n){ return String(n).replace(/[0-9]/g, d=>FA_DIGITS[+d]); }
/* v21.7: one way to write a count/price/HP on screen — Persian digits with the
   usual thousand separator. English mode turns the digits back to Latin through
   lang.js, exactly like every other number in the app. Clock faces (MM:SS) stay
   Latin on purpose: they are timers, not counts. */
function faNum(n){ return toFaDigits(Math.round(Number(n)||0).toLocaleString('en-US')); }
function isoToJalaliText(iso){
  if(!iso) return '';
  const [gy,gm,gd] = iso.split('-').map(Number);
  const j = toJalaali(gy,gm,gd);
  return `${toFaDigits(j.jy)}/${toFaDigits(String(j.jm).padStart(2,'0'))}/${toFaDigits(String(j.jd).padStart(2,'0'))}`;
}
function isoFromJalali(jy,jm,jd){
  const g = toGregorian(jy,jm,jd);
  return `${g.gy}-${String(g.gm).padStart(2,'0')}-${String(g.gd).padStart(2,'0')}`;
}

let jalaliTargetHidden = null, jalaliTargetDisplay = null, jalaliViewY = 0, jalaliViewM = 0, jalaliSelectedISO = '';
function openJalaliPicker(hiddenId, displayId){
  jalaliTargetHidden = hiddenId; jalaliTargetDisplay = displayId;
  const current = document.getElementById(hiddenId).value;
  const today = new Date();
  let base;
  if(current){ const [gy,gm,gd] = current.split('-').map(Number); base = toJalaali(gy,gm,gd); }
  else { base = toJalaali(today.getFullYear(), today.getMonth()+1, today.getDate()); }
  jalaliViewY = base.jy; jalaliViewM = base.jm;
  jalaliSelectedISO = current || '';
  renderJalaliGrid();
  openModal('jalaliPickerModalBg');
}
function jalaliPrevMonth(){
  jalaliViewM--; if(jalaliViewM<1){ jalaliViewM=12; jalaliViewY--; }
  renderJalaliGrid();
}
function jalaliNextMonth(){
  jalaliViewM++; if(jalaliViewM>12){ jalaliViewM=1; jalaliViewY++; }
  renderJalaliGrid();
}
function renderJalaliGrid(){
  document.getElementById('jalaliPickerTitle').textContent = `${JALALI_MONTHS[jalaliViewM-1]} ${toFaDigits(jalaliViewY)}`;
  const firstG = toGregorian(jalaliViewY, jalaliViewM, 1);
  const firstDate = new Date(firstG.gy, firstG.gm-1, firstG.gd);
  const startOffset = (firstDate.getDay()+1)%7; // 0=Sat
  const daysInMonth = jalaaliMonthLength(jalaliViewY, jalaliViewM);
  const today = new Date();
  const todayJ = toJalaali(today.getFullYear(), today.getMonth()+1, today.getDate());
  let html = '';
  for(let i=0;i<startOffset;i++) html += `<div class="jalali-day empty"></div>`;
  for(let d=1; d<=daysInMonth; d++){
    const iso = isoFromJalali(jalaliViewY, jalaliViewM, d);
    const isToday = todayJ.jy===jalaliViewY && todayJ.jm===jalaliViewM && todayJ.jd===d;
    const isSel = iso===jalaliSelectedISO;
    html += `<div class="jalali-day ${isToday?'today':''} ${isSel?'selected':''}" onclick="selectJalaliDay(${d})">${toFaDigits(d)}</div>`;
  }
  document.getElementById('jalaliGrid').innerHTML = html;
}
function selectJalaliDay(d){
  const iso = isoFromJalali(jalaliViewY, jalaliViewM, d);
  jalaliSelectedISO = iso;
  // v25.1 — guard: the picker may be opened without a target field
  const hid = jalaliTargetHidden ? document.getElementById(jalaliTargetHidden) : null;
  const disp = jalaliTargetDisplay ? document.getElementById(jalaliTargetDisplay) : null;
  if(hid) hid.value = iso;
  if(disp) disp.value = isoToJalaliText(iso);
  closeModal('jalaliPickerModalBg');
}
function clearJalaliDate(){
  const hid = jalaliTargetHidden ? document.getElementById(jalaliTargetHidden) : null;
  const disp = jalaliTargetDisplay ? document.getElementById(jalaliTargetDisplay) : null;
  if(hid) hid.value = '';
  if(disp) disp.value = '';
  closeModal('jalaliPickerModalBg');
}

/* ============ TASKS ============ */
let editingTaskId = null;
function openTaskModal(id){
  editingTaskId = id || null;
  window.__taskColorPicked = null; // v12.1 — task color resets to "auto" (category color)
  renderTaskColorRow();
  document.querySelectorAll('#tPriority .chip-opt').forEach(o=>o.classList.remove('sel'));
  document.querySelectorAll('#tStatus .chip-opt').forEach(o=>o.classList.remove('sel'));
  if(id){
    const t = DB.tasks.find(x=>x.id===id);
    document.getElementById('tTitle').value = t.title;
    document.getElementById('tCat').value = t.cat||'';
    document.getElementById('tDate').value = t.date||'';
    document.getElementById('tDateDisplay').value = isoToJalaliText(t.date||'');
    document.getElementById('tEst').value = t.est||'';
    // v20: note field removed
    window.__taskColorPicked = t.color||null;
    renderTaskColorRow();
    // v25.1 — an unknown/legacy priority falls back to "medium" instead of crashing the sheet
    const prOpt = document.querySelector('#tPriority [data-v="'+t.priority+'"]') || document.querySelector('#tPriority [data-v="medium"]');
    if(prOpt) prOpt.classList.add('sel');
    const statusOpt = document.querySelector('#tStatus [data-v="'+(t.status||'notstarted')+'"]');
    if(statusOpt) statusOpt.classList.add('sel'); else document.querySelector('#tStatus [data-v="notstarted"]')?.classList.add('sel');
    // load extra deadlines
    const wrap = document.getElementById('extraDeadlinesWrap');
    wrap.innerHTML = '';
    (t.extraDeadlines||[]).filter(Boolean).forEach(dl=>{
      const rid = 'edl_'+Math.random().toString(36).slice(2,8);
      const row = document.createElement('div');
      row.className = 'extra-deadline-row';
      row.style.cssText = 'display:flex; gap:8px; align-items:center;';
      row.setAttribute('data-rid', rid);
      row.innerHTML = `<input type="text" id="${rid}_d" readonly value="${isoToJalaliText(dl)}" onclick="openJalaliPicker('${rid}_v','${rid}_d')" style="flex:1;"><input type="hidden" id="${rid}_v" value="${dl}"><button class="btn ghost sm" type="button" onclick="this.closest('.extra-deadline-row').remove()" style="padding:8px 10px; flex-shrink:0;">✕</button>`;
      wrap.appendChild(row);
    });
    // load subtasks
    const stWrap = document.getElementById('subtaskWrap');
    stWrap.innerHTML = '';
    (t.subtasks||[]).forEach(s=>{
      const row = document.createElement('div');
      row.className = 'subtask-edit-row';
      row.setAttribute('data-sid', s.id);
      row.innerHTML = `<input type="checkbox" class="subtask-edit-check" ${s.done?'checked':''}><input type="text" class="subtask-edit-title" placeholder="عنوان زیرتسک" value="${esc(s.title)}"><button class="btn ghost sm" type="button" onclick="removeSubtaskEditRow(this)">✕</button>`;
      stWrap.appendChild(row);
    });
  } else {
    /* v18.1: the calendar no longer opens this editor — a day plan has its own
       quick-add. The editor therefore always starts from a clean slate. */
    ['tTitle','tCat','tEst'].forEach(i=>{ const el=document.getElementById(i); if(el) el.value=''; });
    const da=document.getElementById('tDate'); if(da) da.value='';
    const dd=document.getElementById('tDateDisplay'); if(dd) dd.value='';
    document.getElementById('extraDeadlinesWrap').innerHTML='';
    document.getElementById('subtaskWrap').innerHTML='';
    const nt = document.getElementById('newSubtaskTitle'); if(nt) nt.value='';
    document.querySelector('#tPriority [data-v="medium"]').classList.add('sel');
    document.querySelector('#tStatus [data-v="notstarted"]').classList.add('sel');
  }
  openModal('taskModalBg');
}
function addExtraDeadline(){
  const wrap = document.getElementById('extraDeadlinesWrap');
  // use uid-based IDs so deleting middle rows never breaks index mapping
  const rid = 'edl_'+Math.random().toString(36).slice(2,8);
  const row = document.createElement('div');
  row.className = 'extra-deadline-row';
  row.style.cssText = 'display:flex; gap:8px; align-items:center;';
  row.setAttribute('data-rid', rid);
  row.innerHTML = `<input type="text" data-display="${rid}" readonly placeholder="انتخاب تاریخ" onclick="openJalaliPicker('${rid}_v','${rid}_d')" style="flex:1;" id="${rid}_d">
    <input type="hidden" id="${rid}_v" value="">
    <button class="btn ghost sm" type="button" onclick="this.closest('.extra-deadline-row').remove()" style="padding:8px 10px; flex-shrink:0;">✕</button>`;
  wrap.appendChild(row);
}
function getExtraDeadlines(){
  const dates = [];
  document.querySelectorAll('#extraDeadlinesWrap .extra-deadline-row').forEach(row=>{
    const rid = row.getAttribute('data-rid');
    const v = document.getElementById(rid+'_v')?.value;
    if(v) dates.push(v);
  });
  return dates;
}
/* subtask editor helpers (edit modal) */
function addSubtaskInput(){
  const wrap = document.getElementById('subtaskWrap');
  if(!wrap) return;
  const titleInput = document.getElementById('newSubtaskTitle');
  const val = titleInput ? titleInput.value.trim() : '';
  const row = document.createElement('div');
  row.className = 'subtask-edit-row';
  row.setAttribute('data-sid', uid());
  row.innerHTML = `<input type="checkbox" class="subtask-edit-check"><input type="text" class="subtask-edit-title" placeholder="عنوان زیرتسک" value="${esc(val)}"><button class="btn ghost sm" type="button" onclick="removeSubtaskEditRow(this)">✕</button>`;
  wrap.appendChild(row);
  if(titleInput) titleInput.value='';
  /* v21 — the new row is added, the keyboard stays down: the user taps the
     row when they are ready to type (see js/v21.js). */
}
function removeSubtaskEditRow(btn){
  const row = btn.closest('.subtask-edit-row');
  if(row) row.remove();
}
function getSubtasksFromModal(){
  const out = [];
  document.querySelectorAll('#subtaskWrap .subtask-edit-row').forEach(row=>{
    const title = row.querySelector('.subtask-edit-title')?.value.trim();
    if(!title) return;
    out.push({ id: row.getAttribute('data-sid') || uid(), title, done: !!row.querySelector('.subtask-edit-check')?.checked });
  });
  return out;
}
function saveTask(){
  const title = document.getElementById('tTitle').value.trim();
  if(!title){ toast('⚠️ عنوان تسک رو بنویس'); return; }
  const priority = document.querySelector('#tPriority .sel').dataset.v;
  const status = document.querySelector('#tStatus .sel')?.dataset.v || 'notstarted';
  const extraDeadlines = getExtraDeadlines();
  const subtasks = getSubtasksFromModal();
  const data = {
    title, cat: document.getElementById('tCat').value.trim(),
    date: document.getElementById('tDate').value, priority, status,
    est: document.getElementById('tEst').value,
    extraDeadlines, subtasks, inbox:false,
    color: window.__taskColorPicked||null // v12.1 — optional custom color
  };
  if(editingTaskId){
    const existing = DB.tasks.find(x=>x.id===editingTaskId);
    if(!existing){ toast('⚠️ تسک یافت نشد'); closeModal('taskModalBg'); return; }
    Object.assign(existing, data);
    existing.inbox = false;
    // keep a completed task consistent: a done task must have all subtasks done
    if(existing.done) (existing.subtasks||[]).forEach(s=>{ s.done = true; });
  } else {
    DB.tasks.push({id:uid(), done:false, created:todayISO(), ...data});
  }
  closeModal('taskModalBg'); save(); renderInboxBadges(); toast('✅ تسک ذخیره شد');
  checkCriticalCrisis();
}
/* ============ INBOX QUICK CAPTURE (v10.1) ============ */
function openInboxQuickAdd(){
  const input = document.getElementById('inboxTitle');
  if(input) input.value='';
  /* v21 — no focus() here: the sheet opens with the keyboard closed and the
     user taps the field when they are ready to type (see js/v21.js). */
  openModal('inboxQuickModalBg');
}
function saveInboxTask(){
  const input = document.getElementById('inboxTitle');
  const title = (input?.value||'').trim();
  if(!title){ toast('⚠️ عنوان تسک رو بنویس'); return; }
  DB.tasks.push({
    id:uid(),
    title,
    cat:'',
    date:'',
    priority:'medium',
    status:'notstarted',
    est:'',
    note:'',
    extraDeadlines:[],
    subtasks:[],
    inbox:true,
    done:false,
    created:todayISO()
  });
  closeModal('inboxQuickModalBg');
  save();
  renderInboxBadges();
  toast('📥 به Inbox اضافه شد — بعداً از بخش تسک‌ها کاملش کن');
}
function openInboxTaskFromAction(){
  const id = window.__taskActionId;
  if(!id) return;
  closeModal('taskActionModalBg');
  window.__taskActionId = null;
  openTaskModal(id);
}
function applyTaskCompletion(t){
  t.doneDate = todayISO();
  (t.subtasks||[]).forEach(s=>{ s.done = true; });
  const critBonus = t.priority==='critical' ? 5*(DB.skillTiers.criticalBonus||0) : 0;
  addXP((t.priority==='critical'?25:t.priority==='high'?18:t.priority==='medium'?12:8) + critBonus);
  logHistory('tasks',1);
  DB.stats.tasksCompleted = (DB.stats.tasksCompleted||0) + 1;
  checkPerfectDay();
  hitBossFromTask(t.id);
  if(t.priority==='critical' && DB.crisis.active) resolveCrisisSuccess();
}
function applyTaskUncompletion(t){
  (t.subtasks||[]).forEach(s=>{ s.done = false; });
}
function toggleTask(id){
  const t = DB.tasks.find(x=>x.id===id);
  if(!t){ console.warn('toggleTask: id not found', id); return; }
  t.done = !t.done;
  if(t.done) applyTaskCompletion(t);
  else applyTaskUncompletion(t);
  if(!DB.stats.weeklyPerfectUnlocked && isWeeklyPerfect()) DB.stats.weeklyPerfectUnlocked = true;
  save();
  checkCriticalCrisis();
}
function toggleSubtask(taskId, subId){
  const t = DB.tasks.find(x=>x.id===taskId);
  if(!t) return;
  const subs = t.subtasks||[];
  const sub = subs.find(s=>s.id===subId);
  if(!sub) return;
  sub.done = !sub.done;
  if(t.done && !sub.done){
    // reopening the task from a subtask — no XP refund, matches manual un-complete
    t.done = false;
  } else if(!t.done && subs.length>0 && subs.every(s=>s.done)){
    // all subtasks checked → the main task is automatically completed
    t.done = true;
    applyTaskCompletion(t);
    toast('🎉 همهی زیرتسکها تکمیل شدن — تسک اصلی هم انجام شد!');
  }
  if(!DB.stats.weeklyPerfectUnlocked && isWeeklyPerfect()) DB.stats.weeklyPerfectUnlocked = true;
  save();
  checkCriticalCrisis();
  if(window.__taskActionId===taskId) renderTaskActionDetails();
}
function deleteTask(id){
  removeBossTaskRef(id);
  DB.tasks = DB.tasks.filter(x=>x.id!==id);
  save();
  renderInboxBadges();
  checkCriticalCrisis();
  renderBossContent();
}
function logHistory(key,inc){
  const d = todayISO();
  /* v21.4: only 'tasks' is still read (YVY + the dashboard), so nothing else is seeded. */
  DB.history[d] = DB.history[d] || {tasks:0};
  DB.history[d][key] = (DB.history[d][key]||0) + inc;
}
const CAT_PALETTE = ['#00e5ff','#8b6bff','#ff5470','#ffb545','#2ee6a6','#ff8fa3','#5eead4','#c084fc','#fbbf24','#60a5fa','#f472b6','#34d399'];
/* v12.1 — shared color helpers for custom event/task colors and categories */
const LP_COLOR_PALETTE = ['#00e5ff','#8b6bff','#ff5470','#ffb545','#2ee6a6','#60a5fa','#f472b6','#fbbf24','#34d399','#fb7185','#a78bfa','#f97316'];
function lpHexToRgba(hex,a){
  let h=String(hex||'').replace('#','').trim();
  if(h.length===3) h=h.split('').map(ch=>ch+ch).join('');
  if(!/^[0-9a-fA-F]{6}$/.test(h)) return `rgba(0,229,255,${a})`;
  const n=parseInt(h,16);
  return `rgba(${(n>>16)&255},${(n>>8)&255},${n&255},${a})`;
}
function categoryById(id){ return (DB.categories||[]).find(c=>c.id===id)||null; }
function categoryByName(name){
  const k=String(name||'').trim(); if(!k) return null;
  return (DB.categories||[]).find(c=>String(c.name||'').trim()===k)||null;
}
function eventColor(ev){
  if(ev&&ev.color) return ev.color;                          // color chosen for this event
  if(ev&&ev.cat){ const c=categoryById(ev.cat); if(c&&c.color) return c.color; } // category default
  return null;                                               // theme default
}
function taskColor(t){
  if(t&&t.color) return t.color;
  if(t&&t.cat){ const c=categoryByName(t.cat); if(c&&c.color) return c.color; }
  return (t&&t.cat) ? colorForCategory(t.cat) : null;
}
function colorForCategory(name){
  const key = (name||'').trim();
  if(!key) return '#7fa6ff';
  const managed = categoryByName(key);
  if(managed && managed.color) return managed.color; // v12.1 — user-picked category color wins
  let hash = 0;
  for(let i=0;i<key.length;i++){ hash = key.charCodeAt(i) + ((hash<<5)-hash); }
  return CAT_PALETTE[Math.abs(hash) % CAT_PALETTE.length];
}
const TASK_STATUS_META = {
  notstarted: { label:'شروع نشده',  icon:'⬜', color:'#9aa4b8' },
  inprogress: { label:'در حال انجام', icon:'▶️', color:'#2ee6a6' },
  queued:     { label:'در صف',      icon:'📥', color:'#4d7fff' },
  paused:     { label:'متوقف',      icon:'⏸️', color:'#ffb545' },
};
function statusLabel(s){ return TASK_STATUS_META[s] ? TASK_STATUS_META[s].label : TASK_STATUS_META.notstarted.label; }
function statusIcon(s){ return TASK_STATUS_META[s] ? TASK_STATUS_META[s].icon : TASK_STATUS_META.notstarted.icon; }
function subtaskProgressHtml(t){
  const subs = t.subtasks||[];
  if(!subs.length) return '';
  const done = subs.filter(s=>s.done).length;
  const pct = Math.round(done/subs.length*100);
  return `<div class="subtask-progress">
    <div class="subtask-bar-track"><div class="subtask-bar-fill" style="width:${pct}%"></div></div>
    <span class="subtask-count num">${done}/${subs.length} · ${pct}٪</span>
  </div>`;
}
function taskRow(t){
  const c = taskColor(t);
  const isInbox = !!t.inbox;
  /* v23.5: the row itself says when a task belongs to the weekly boss, so the
     boss roster also reads correctly in the dashboard's «برنامه‌ی امروز». */
  const inboxPill = isInbox ? `<span class="pill inbox-pill">📥 Inbox</span>`
    : (isBossTask(t) ? `<span class="pill boss-pill">⚔️ باس</span>` : '');
  const statusPill = !t.done && !isInbox ? `<span class="pill st-${esc(t.status||'notstarted')}">${statusIcon(t.status)} ${statusLabel(t.status)}</span>` : '';
  const statusRowClass = (!t.done && !isInbox) ? `st-row-${esc(t.status||'notstarted')}` : '';
  const subHtml = subtaskProgressHtml(t);
  return `<div class="task-row ${isInbox?'inbox-row':''} ${statusRowClass}">
    <div class="chk ${t.done?'done':''}" onclick="toggleTask('${t.id}')">${t.done?'✓':''}</div>
    <div class="task-body" onclick="openTaskDetails('${t.id}')">
      <div class="task-title ${t.done?'done':''}">${t.color?`<span class="lp-tdot" style="background:${esc(t.color)}" aria-label="رنگ تسک"></span>`:''}${esc(t.title)}</div>
      <div class="task-meta">
        ${inboxPill}
        <span class="pill ${t.priority}">${prLabel(t.priority)}</span>
        ${statusPill}
        ${t.cat?`<span class="pill" style="background:${c}22; color:${c};">${esc(t.cat)}</span>`:''}
        ${t.est?`<span style="font-size:11px;color:var(--txt-dim2)">⏱ ${t.est} دقیقه</span>`:''}
      </div>
      ${subHtml}
    </div>
    <div class="task-del" onclick="deleteTask('${t.id}')">🗑️</div>
  </div>`;
}
function prLabel(p){ return {low:'پایین',medium:'متوسط',high:'بالا',critical:'بحرانی'}[p]||p; }
function esc(s){ return (s||'').replace(/[<>&]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;'}[c])); }

/* ============ TASK DETAILS MENU (v10) ============ */
window.__taskActionId = null;
function taskRewardSummary(t){
  if(t.inbox){
    return `<div class="reward-grid"><div class="reward-item reward-inbox"><div class="reward-ic">📥</div><div class="reward-info"><div class="reward-lbl">Inbox</div><div class="reward-val">این تسک هنوز در صندوق ورودیه — ویرایش کن تا وارد برنامه بشه</div></div></div></div>`;
  }
  if(t.done){
    return `<div class="reward-grid"><div class="reward-item reward-done"><div class="reward-ic">✅</div><div class="reward-info"><div class="reward-lbl">انجام شده</div><div class="reward-val">این تسک انجام شده و پاداشش دریافت شده</div></div></div></div>`;
  }
  const baseMap = {critical:25, high:18, medium:12, low:8};
  const base = baseMap[t.priority]||12;
  const critBonus = t.priority==='critical' ? 5*(DB.skillTiers.criticalBonus||0) : 0;
  const boosted = DB.xpBoost && Date.now() < (DB.xpBoost.activeUntil||0);
  const total = base + critBonus;
  const shown = boosted ? total*2 : total;
  let html = '<div class="reward-grid">';
  html += `<div class="reward-item"><div class="reward-ic">⚡</div><div class="reward-info"><div class="reward-lbl">پاداش اصلی</div><div class="reward-val num">+${shown} XP${boosted?` <span class="reward-boost">×۲ بوست فعال (پایه ${total})</span>`:''}</div><div class="reward-sub">پایه ${base} XP${critBonus?` + ${critBonus} بونوس بحرانی`:''}</div></div></div>`;
  if(critBonus){
    html += `<div class="reward-item"><div class="reward-ic">🔥</div><div class="reward-info"><div class="reward-lbl">بونوس قاتل بحران</div><div class="reward-val num">+${critBonus} XP</div><div class="reward-sub">از مهارت 🌳 قاتل بحران</div></div></div>`;
  }
  html += `<div class="reward-item"><div class="reward-ic">✅</div><div class="reward-info"><div class="reward-lbl">پیشرفت</div><div class="reward-val">+۱ تسک انجام‌شده</div><div class="reward-sub">آمار روزانه و Perfect Day</div></div></div>`;
  const b = DB.boss.active;
  if(b && b.taskIds.includes(t.id)){
    html += `<div class="reward-item"><div class="reward-ic">⚔️</div><div class="reward-info"><div class="reward-lbl">باس هفتگی</div><div class="reward-val">ضربه به «${esc(b.name)}»</div><div class="reward-sub">HP باس کم می‌شود</div></div></div>`;
  }
  html += '</div>';
  return html;
}
function openTaskDetails(id){
  const t = DB.tasks.find(x=>x.id===id);
  if(!t){ toast('⚠️ تسک یافت نشد'); return; }
  window.__taskActionId = id;
  document.getElementById('taskActionTitle').textContent = `✅ ${t.title}`;
  renderTaskActionDetails();
  openModal('taskActionModalBg');
}
function renderTaskActionDetails(){
  const id = window.__taskActionId;
  const t = id ? DB.tasks.find(x=>x.id===id) : null;
  if(!t) return;
  const c = taskColor(t);
  const subs = t.subtasks||[];
  const doneSubs = subs.filter(s=>s.done).length;
  const pct = subs.length ? Math.round(doneSubs/subs.length*100) : 0;
  const isInbox = !!t.inbox;

  const pills = [
    ...(isInbox?[`<span class="pill inbox-pill">📥 Inbox</span>`]:[]),
    `<span class="pill ${t.priority}">${prLabel(t.priority)}</span>`,
    ...(t.done?[`<span class="pill done-label">✓ انجام شده</span>`]: isInbox ? [] : [`<span class="pill st-${esc(t.status||'notstarted')}">${statusIcon(t.status)} ${statusLabel(t.status)}</span>`]),
    ...(t.cat?[`<span class="pill" style="background:${c}22; color:${c};">${esc(t.cat)}</span>`]:[])
  ].join('');

  const dates = [];
  if(t.date) dates.push(`📅 ${isoToJalaliText(t.date)}`);
  (t.extraDeadlines||[]).filter(Boolean).forEach(d=>dates.push(`⚑ ${isoToJalaliText(d)}`));
  const infoLines = [];
  if(isInbox){
    infoLines.push('📥 این تسک در Inbox ذخیره شده — فقط عنوان دارد. با «ویرایش و تکمیل» آن را به برنامه اصلی اضافه کن.');
  } else {
    infoLines.push(dates.length ? dates.join(' · ') : '🗓️ بدون ددلاین');
    infoLines.push(t.est ? `⏱ ${t.est} دقیقه` : '⏱ بدون زمان تخمینی');
  }
  if(t.note) infoLines.push(`📝 ${esc(t.note)}`);
  if(t.created) infoLines.push(`🕓 ساخته‌شده: ${isoToJalaliText(t.created)}`);

  const statusChanger = (t.done || isInbox) ? '' : `
    <div class="task-action-status">
      <div class="task-action-lbl">🔄 وضعیت تسک</div>
      <div class="task-action-status-btns">
        ${Object.keys(TASK_STATUS_META).map(k=>`<button type="button" class="chip-opt ${t.status===k?'sel':''}" onclick="setTaskStatus('${t.id}','${k}')">${TASK_STATUS_META[k].icon} ${TASK_STATUS_META[k].label}</button>`).join('')}
      </div>
    </div>`;

  const subHtml = subs.length
    ? `<div class="subtask-list">
        <div class="task-action-lbl">🧩 زیرتسک‌ها — <span class="num">${doneSubs}/${subs.length} · ${pct}٪</span></div>
        ${subs.map(s=>`<div class="subtask-item ${s.done?'done':''}" onclick="toggleSubtask('${t.id}','${s.id}')"><div class="subtask-check">${s.done?'✓':''}</div><span class="subtask-item-title">${esc(s.title)}</span></div>`).join('')}
      </div>`
    : isInbox ? `<div class="subtask-list-empty">📥 Inbox — بعداً با ویرایش، جزئیات، تاریخ و زیرتسک اضافه کن.</div>` : `<div class="subtask-list-empty">🧩 زیرتسکی ندارد — از «ویرایش» می‌توانی چند زیرتسک بسازی.</div>`;

  document.getElementById('taskActionDetails').innerHTML = `
    <div class="task-action-pills">${pills}</div>
    <div class="task-action-info">${infoLines.join('<br>')}</div>
    <div class="task-action-rewards"><div class="task-action-lbl">🎁 پاداش تکمیل</div>${taskRewardSummary(t)}</div>
    ${statusChanger}
    ${subHtml}`;

  const toggleBtn = document.getElementById('taskActionToggleBtn');
  if(toggleBtn){
    if(isInbox){
      toggleBtn.textContent = '✏️';
      toggleBtn.title = 'ویرایش و تکمیل تسک';
      toggleBtn.setAttribute('aria-label', 'ویرایش و تکمیل تسک');
      toggleBtn.classList.remove('ghost');
      toggleBtn.onclick = ()=>{ openInboxTaskFromAction(); };
    } else {
      toggleBtn.textContent = t.done ? '↩️' : '✅';
      toggleBtn.title = t.done ? 'برگردوندن به حالت انجام‌نشده' : 'انجام شد!';
      toggleBtn.setAttribute('aria-label', toggleBtn.title);
      toggleBtn.classList.toggle('ghost', t.done);
      toggleBtn.onclick = ()=>{ toggleTaskFromAction(); };
    }
  }
  const editBtn = document.querySelector('#taskActionModalBg .btn.ghost');
  // keep default edit handler, but for inbox we already changed main btn
}
function toggleTaskFromAction(){
  const id = window.__taskActionId;
  if(!id) return;
  closeModal('taskActionModalBg');
  window.__taskActionId = null;
  toggleTask(id);
}
function startEditTaskFromAction(){
  const id = window.__taskActionId;
  if(!id) return;
  closeModal('taskActionModalBg');
  window.__taskActionId = null;
  openTaskModal(id);
}
function deleteTaskFromAction(){
  const id = window.__taskActionId;
  if(!id) return;
  if(!confirm('این تسک حذف بشه؟')) return;
  closeModal('taskActionModalBg');
  window.__taskActionId = null;
  deleteTask(id);
  toast('🗑️ تسک حذف شد');
}
function setTaskStatus(id, status){
  const t = DB.tasks.find(x=>x.id===id);
  if(!t || !TASK_STATUS_META[status]) return;
  t.status = status;
  save();
  renderTaskActionDetails();
  toast(`${TASK_STATUS_META[status].icon} وضعیت تسک: ${TASK_STATUS_META[status].label}`);
}
/* v20 removed: pickRandomTask — simplified Tasks */

let currentStatusFilter = 'all';
let currentCatFilter = null;
function renderCategoryFolders(){
  const el = document.getElementById('categoryFilters');
  // folders only reflect categories that still have active (not done, not inbox) tasks
  const cats = [...new Set(DB.tasks.filter(t=>!t.inbox && !t.done && t.cat && t.cat.trim()).map(t=>t.cat.trim()))];
  if(currentCatFilter && !cats.includes(currentCatFilter)) currentCatFilter = null;
  if(!cats.length){ el.innerHTML=''; return; }
  const allChip = `<div class="chip-opt cat-folder ${!currentCatFilter?'sel':''}" data-cat="">📁 همه پوشه‌ها</div>`;
  el.innerHTML = allChip + cats.map(c=>{
    const col = colorForCategory(c);
    return `<div class="chip-opt cat-folder ${currentCatFilter===c?'sel':''}" data-cat="${esc(c)}" style="${currentCatFilter===c?`border-color:${col}; color:${col}; background:${col}18;`:''}"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${col};margin-left:6px;"></span>${esc(c)}</div>`;
  }).join('');
}
document.getElementById('categoryFilters').addEventListener('click', e=>{
  const opt = e.target.closest('.cat-folder'); if(!opt) return;
  currentCatFilter = opt.dataset.cat || null;
  renderTasks(currentStatusFilter);
});

/* ------------------------------------------------------------
   v23.5 — «تبِ باس»: the weekly boss owns its tasks.

   The tasks a fight is built from are ordinary tasks (they live in DB.tasks,
   they pay XP, they stay in the list after the fight), but they used to sit in
   the middle of the everyday list, mixed with everything else. They now carry
   no extra flag: the one source of truth is `DB.boss.active.taskIds`, so a
   task leaves this tab the moment the fight ends or the task is removed from
   it — nothing to keep in sync, nothing to migrate. The boss tab shows them
   and only them; every other tab keeps them out of the way.
   ------------------------------------------------------------ */
function bossTaskIdSet(){
  const b = DB.boss && DB.boss.active;
  return new Set(Array.isArray(b&&b.taskIds) ? b.taskIds.map(String) : []);
}
function isBossTask(t){
  if(!t) return false;
  return bossTaskIdSet().has(String(t.id));
}
/* The count on the tab: every task of the running fight, hit or not, because
   the tab is its full roster — the ⚔️/🛡️ marks inside say which ones already
   landed their hit. */
function renderBossTaskTabBadge(){
  const n = bossTaskIdSet().size;
  const el = document.getElementById('bossTaskTabCount');
  if(el){
    el.textContent = n>99 ? '۹۹+' : toFaDigits(String(n));
    el.title = `${toFaDigits(String(n))} تسک در باس`;
  }
  /* The boss chip is pointless when no fight is on — unless the user is
     standing on it, in which case it has to stay (the empty state explains
     how to start a fight). */
  const chip = document.querySelector('#taskFilters .chip-opt[data-f="boss"]');
  if(chip){
    chip.classList.toggle('boss-tab-idle', n===0 && currentStatusFilter!=='boss');
    chip.classList.toggle('boss-tab-has-tasks', n>0);
  }
}

/* The boss tab itself: the fight's header (name, HP, how many hits landed)
   above the same task rows the rest of the section uses, so ticking one works
   exactly like ticking any other task — it pays XP and it hits the boss. */
function bossTaskTabHtml(list){
  const b = DB.boss && DB.boss.active;
  if(!b){
    return `<div class="empty boss-tab-empty"><div class="ic">⚔️</div>الان هیچ باسی در جریان نیست`+
      `<div class="empty-cta"><button class="btn" onclick="closeModal('bossTriggerModalBg'); openBossSetup()">⚔️ شروع باس فایت</button>`+
      `<button class="btn ghost" onclick="closeModal('bossTriggerModalBg'); showView('boss')">دیدن بخش باس</button></div></div>`;
  }
  const hits = new Set((b.hitTaskIds||[]).map(String));
  const hitCount = list.filter(t=>hits.has(String(t.id))).length;
  const pct = b.maxHp ? Math.max(0, Math.round((b.hp/b.maxHp)*100)) : 0;
  const head = `<div class="boss-tab-head">
      <div class="boss-tab-title">☠️ ${esc(b.name)}</div>
      <div class="boss-tab-sub muted">هر تسک فقط یک ضربه می‌زند — تیک بزن تا HP باس کم شود. این تسک‌ها توی تب‌های دیگر نمی‌آیند.</div>
      <div class="boss-tab-hp"><div class="boss-tab-hp-fill" style="width:${pct}%"></div><span class="boss-tab-hp-text num">${faNum(b.hp)} / ${faNum(b.maxHp)} HP</span></div>
      <div class="boss-tab-meta">
        <span class="num">⚔️ ${toFaDigits(String(hitCount))} از ${toFaDigits(String(list.length))} ضربه</span>
        <button class="btn ghost sm" type="button" onclick="startEditBoss()">✏️ ویرایش باس</button>
      </div>
    </div>`;
  if(!list.length){
    return head + `<div class="empty"><div class="ic">🛡️</div>تسکی برای این باس پیدا نشد</div>`;
  }
  /* Each row already wears the fight's mark: ⚔️ once its hit has landed, ⚔️ in
     the neutral tone until then (the pill in taskRow), so the roster needs no
     second icon in front of it. */
  const rows = list.map(t=>{
    const hit = hits.has(String(t.id));
    return `<div class="boss-tab-task ${hit?'is-hit':''}">${taskRow(t)}</div>`;
  }).join('');
  return head + rows;
}

const PRIORITY_ORDER = {critical:0, high:1, medium:2, low:3};
const STATUS_ORDER = {inprogress:0, paused:1, queued:2, notstarted:3};
function sortTasks(list){
  return [...list].sort((a,b)=>{
    const aInbox = a.inbox ? 1 : 0;
    const bInbox = b.inbox ? 1 : 0;
    if(aInbox!==bInbox) return aInbox-bInbox;
    if(a.done!==b.done) return (a.done?1:0)-(b.done?1:0);
    const aStatus = STATUS_ORDER[a.status||'notstarted'] ?? 3;
    const bStatus = STATUS_ORDER[b.status||'notstarted'] ?? 3;
    if(aStatus!==bStatus) return aStatus-bStatus;
    const aPr = PRIORITY_ORDER[a.priority] ?? 2;
    const bPr = PRIORITY_ORDER[b.priority] ?? 2;
    if(aPr!==bPr) return aPr-bPr;
    return String(b.created||'').localeCompare(String(a.created||'')) || 0;
  });
}
function renderTasks(filter='all'){
  currentStatusFilter = filter;
  /* v23.5: the chip and the list are one state. A repaint (save() -> renderAll)
     reads the selected chip, so if the two ever disagreed the list would fall
     back to the wrong tab — for instance straight after a boss fight ended. */
  const tabChips = document.querySelectorAll('#taskFilters .chip-opt[data-f]');
  tabChips.forEach(chip=>chip.classList.toggle('sel', chip.dataset.f===filter));
  renderCategoryFolders();

  // v16: the completed counter now lives on the "✅ تکمیل‌شده" tab itself.
  const completedCountEl = document.getElementById('completedCount');
  if(completedCountEl) completedCountEl.textContent = DB.tasks.filter(t=>!t.inbox && t.done).length + ' تسک';
  // v16.3: red inbox counter
  renderInboxBadges();

  const el = document.getElementById('allTasks');
  /* v23.5 — the boss roster. Every other tab drops the fight's tasks so they
     never mix with the everyday list; the boss tab shows nothing else. */
  const bossIds = bossTaskIdSet();
  const notBoss = t=>!bossIds.has(String(t.id));
  let list;
  if(filter==='inbox'){
    list = sortTasks(DB.tasks).filter(t=>t.inbox);
  } else if(filter==='done'){
    /* v16: "Completed" used to be a permanently open block above the list;
       it is a tab now, so its rows render into the same list container. */
    list = sortTasks(DB.tasks).filter(t=>!t.inbox && t.done && notBoss(t));
  } else if(filter==='boss'){
    /* the whole roster of the running fight, hit or not, in the same order as
       the boss card itself so the two never disagree */
    list = (DB.boss?.active?.taskIds||[])
      .map(id=>DB.tasks.find(x=>String(x.id)===String(id)))
      .filter(t=>!!t);
    if(currentCatFilter) list = list.filter(t=>(t.cat||'').trim()===currentCatFilter);
    el.innerHTML = bossTaskTabHtml(list);
    renderBossTaskTabBadge();
    if(viewActive('dashboard')) renderTodayWidget();
    return;
  } else {
    // default views exclude inbox tasks and show only active (not done) tasks
    list = sortTasks(DB.tasks).filter(t=>!t.inbox && !t.done && notBoss(t));
    if(filter==='inprogress') list = list.filter(t=>!t.done && (t.status||'notstarted')==='inprogress');
    else if(filter==='queued') list = list.filter(t=>!t.done && (t.status||'notstarted')==='queued');
    else if(filter==='paused') list = list.filter(t=>!t.done && (t.status||'notstarted')==='paused');
    else if(filter==='notstarted') list = list.filter(t=>!t.done && (t.status||'notstarted')==='notstarted');
    else if(filter==='active') list = list.filter(t=>!t.done);
    else if(filter==='critical') list = list.filter(t=>t.priority==='critical');
    else if(filter==='high') list = list.filter(t=>t.priority==='high');
    // 'all' shows all active non-inbox tasks
  }
  if(currentCatFilter && filter!=='inbox') list = list.filter(t=>(t.cat||'').trim()===currentCatFilter);
  el.innerHTML = list.length ? list.map(taskRow).join('') : `<div class="empty"><div class="ic">${filter==='done'?'✅':'📭'}</div>${filter==='done'?'هنوز تسکی کامل نکردی':'تسکی پیدا نشد'}</div>`;
  renderBossTaskTabBadge();

  /* PERF (v16): #todayTasks / #todayCount belong to the Dashboard, which is
     display:none while the Tasks view is open, so rebuilding them here wrote
     markup nobody could see — a second pass over the whole task list plus six
     rendered rows on every single toggle. Small, but free to drop:
     renderTodayWidget() repaints the widget when the Dashboard opens again
     (showView -> renderView('dashboard') and renderAll both call it). */
  if(viewActive('dashboard')) renderTodayWidget();
}
/* v13.1: isTaskForToday must be a top-level function. It used to be nested
   inside renderTasks(), so renderTodayWidget() (which runs on every save()
   while the Dashboard is open) threw a ReferenceError, was swallowed by the
   per-widget try/catch, and "برنامه‌ی امروز" stayed stale until the Tasks
   view was opened (whose render repainted the same widget as a side effect). */
function isTaskForToday(t){
  if(t.inbox) return false;
  const d = todayISO();
  const hasMainToday = (t.date === d);
  const hasExtraToday = Array.isArray(t.extraDeadlines) && t.extraDeadlines.includes(d);
  if(hasMainToday || hasExtraToday) return true;
  const hasAnyDeadline = Boolean(t.date) || (Array.isArray(t.extraDeadlines) && t.extraDeadlines.length > 0);
  if(!hasAnyDeadline && !t.done) return true;
  return false;
}
/* Dashboard slice of renderTasks — lets renderAll refresh the visible "today"
   widget without rebuilding the (hidden) full task list. */
function renderTodayWidget(){
  const today = sortTasks(DB.tasks.filter(isTaskForToday));
  const el = document.getElementById('todayTasks');
  if(el) el.innerHTML = today.length ? today.slice(0,6).map(taskRow).join('') : `<div class="empty"><div class="ic">🌤️</div>امروز تسکی نداری، یکی اضافه کن!</div>`;
  const c = document.getElementById('todayCount');
  if(c) c.textContent = today.length + ' تسک';
}

/* ============ HABITS ============ */
/* v16 — the same modal now creates AND edits. openHabitModal() with no
   argument keeps behaving exactly like before (brand new habit). */
let editingHabitId = null;
function openHabitModal(id=null){
  const h = id ? DB.habits.find(x=>x.id===id) : null;
  editingHabitId = h ? h.id : null;
  const titleEl = document.getElementById('habitModalTitle');
  if(titleEl) titleEl.textContent = h ? '✏️ ویرایش عادت' : '🔥 عادت جدید';
  document.getElementById('hName').value = h ? (h.name||'') : '';
  document.querySelectorAll('#hIcon .chip-opt').forEach(o=>o.classList.remove('sel'));
  const wanted = (h && h.icon) ? h.icon : '📚';
  let matched = false;
  document.querySelectorAll('#hIcon .chip-opt').forEach(o=>{
    if(o.dataset.v === wanted){ o.classList.add('sel'); matched = true; }
  });
  if(!matched) document.querySelector('#hIcon [data-v="📚"]')?.classList.add('sel');
  openModal('habitModalBg');
}
function saveHabit(){
  const name = document.getElementById('hName').value.trim();
  if(!name){ toast('⚠️ اسم عادت رو بنویس'); return; }
  const icon = document.querySelector('#hIcon .sel')?.dataset.v || '📚';
  if(editingHabitId){
    const h = DB.habits.find(x=>x.id===editingHabitId);
    if(h){ h.name = name; h.icon = icon; }   // the daily log is never touched
    editingHabitId = null;
    closeModal('habitModalBg'); save(); toast('✏️ عادت ویرایش شد');
    return;
  }
  DB.habits.push({id:uid(), name, icon, log:{}});
  closeModal('habitModalBg'); save(); toast('🔥 عادت اضافه شد');
}
function dateToLocalISO(d){
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}
/* v24.1: the week switcher is gone. There is exactly one week — this one —
   so no offset can drift between the calendar and the Habits grid. */
function weekDates(){
  // Returns 7 dates for THIS week (Sat to Fri, Iranian calendar week) using LOCAL date
  const arr=[];
  const now = new Date();
  const dayOfWeek = (now.getDay()+1)%7; // 0=Sat,1=Sun,...,6=Fri
  const sat = new Date(now);
  sat.setDate(now.getDate() - dayOfWeek);
  for(let i=0;i<7;i++){
    const d=new Date(sat);
    d.setDate(sat.getDate()+i);
    arr.push(dateToLocalISO(d));
  }
  return arr;
}
function toggleHabitDay(hid, date){
  const h = DB.habits.find(x=>x.id===hid);
  if(!h){ console.warn('toggleHabitDay: habit not found', hid); return; }
  h.log[date] = !h.log[date];
  if(h.log[date]){
    /* v21.4: the 6 XP is earned once per habit per day — un-ticking and
       ticking the same day again must not be a way to farm XP. */
    if(h.rewardDate !== date){ h.rewardDate = date; addXP(6); }
    const s = habitStreak(h);
    if(s > (DB.stats.bestStreak||0)) DB.stats.bestStreak = s;
    checkPerfectDay();
  }
  save();
}
function habitStreak(h){
  if(!h || !h.log) return 0;
  let streak=0; let d = new Date();
  const todayIso = dateToLocalISO(d);
  if(!h.log[todayIso]){
    d.setDate(d.getDate()-1);
  }
  while(true){
    const iso = dateToLocalISO(d);
    if(h.log[iso]){ streak++; d.setDate(d.getDate()-1); } else break;
  }
  return streak;
}
function toggleStreakShieldActive(active){
  DB.streakShieldActive = !!active;
  save();
  toast(active ? '🛡️ محافظت Streak Shield فعال شد' : '🛡️ محافظت Streak Shield غیرفعال شد');
  renderHabitShieldToggle();
}
function renderHabitShieldToggle(){
  const toggle = document.getElementById('habitStreakShieldToggle');
  if(!toggle) return;
  toggle.checked = (DB.streakShieldActive !== false);
}
function renderHabits(){
  renderHabitShieldToggle();
  const wDates = weekDates();   /* v24.1: this week is the only week */
  const dayLetters = ['ش','ی','د','س','چ','پ','ج'];
  const listEl = document.getElementById('habitList');
  if(!DB.habits.length){ listEl.innerHTML = `<div class="empty"><div class="ic">🔥</div>هنوز عادتی ثبت نکردی</div>`; }
  else listEl.innerHTML = DB.habits.map(h=>{
    const streak = habitStreak(h);
    return `<div class="habit-card">
      <div class="habit-ic" style="background:rgba(0,229,255,.1)">${h.icon}</div>
      <div class="habit-info"><div class="habit-name">${esc(h.name)}</div><div class="habit-streak">🔥 ${toFaDigits(streak)} روز پیاپی</div></div>
      <div class="habit-right">
        <div class="week-dots">
          ${wDates.map((d)=>{
            const isToday = d===todayISO();
            const dayIdx = (new Date(d+'T00:00:00').getDay()+1)%7;
            const label = dayLetters[dayIdx];
            return `<div class="wd ${h.log[d]?'on':''} ${isToday?'today':''}" onclick="${isToday?`toggleHabitDay('${h.id}','${d}')`:''}" >${label}</div>`;
          }).join('')}
        </div>
        <div class="lp-row-actions">
          <div class="lp-edit" onclick="openHabitModal('${h.id}')" title="ویرایش عادت">✏️</div>
          <div class="task-del" onclick="deleteHabit('${h.id}')">🗑️</div>
        </div>
      </div>
    </div>`;
  }).join('');

  /* v20: the dashboard habit tile is gone; the Habits view is the one place. */
}
/* v21.4: renderHabitMini() was an empty leftover from the day the dashboard
   tile went away — nothing ever called it, so it went with it. */
function deleteHabit(id){
  if(!DB.habits.find(x=>x.id===id)) return;
  if(!confirm('این عادت حذف بشه؟')) return;   /* v21.4: no more silent, irreversible delete */
  DB.habits = DB.habits.filter(x=>x.id!==id);
  save(); toast('🗑️ عادت حذف شد');
}

/* ============ GOALS ============ */
/* v16 — the same modal now creates AND edits. openGoalModal() with no
   argument keeps behaving exactly like before (brand new weekly goal). */
let editingGoalId = null;
function openGoalModal(id=null){
  const g = id ? DB.goals.find(x=>x.id===id) : null;
  editingGoalId = g ? g.id : null;
  const titleEl = document.getElementById('goalModalTitle');
  if(titleEl) titleEl.textContent = g ? '✏️ ویرایش هدف' : '🎯 هدف جدید';
  document.getElementById('gTitle').value = g ? (g.title||'') : '';
  document.getElementById('gProgress').value = g ? (g.progress||0) : 0;
  document.querySelectorAll('#gLevel .chip-opt').forEach(o=>o.classList.remove('sel'));
  const wanted = (g && g.level) ? g.level : 'weekly';
  let matched = false;
  document.querySelectorAll('#gLevel .chip-opt').forEach(o=>{
    if(o.dataset.v === wanted){ o.classList.add('sel'); matched = true; }
  });
  if(!matched) document.querySelector('#gLevel [data-v="weekly"]')?.classList.add('sel');
  openModal('goalModalBg');
}
function saveGoal(){
  const title = document.getElementById('gTitle').value.trim();
  if(!title){ toast('⚠️ عنوان هدف رو بنویس'); return; }
  const level = document.querySelector('#gLevel .sel')?.dataset.v || 'weekly';
  const progress = Math.max(0,Math.min(100, parseInt(document.getElementById('gProgress').value)||0));
  if(editingGoalId){
    const g = DB.goals.find(x=>x.id===editingGoalId);
    if(g){
      const old = g.progress;
      g.title = title; g.level = level; g.progress = progress;
      // same bookkeeping as setGoalProgress(), so Perfect Day / stats agree
      if(progress > old){
        const d = todayISO();
        DB.dailyGoalProgress[d] = DB.dailyGoalProgress[d] || {};
        DB.dailyGoalProgress[d][g.id] = (DB.dailyGoalProgress[d][g.id]||0) + (progress - old);
      }
      if(progress===100 && old<100) addXP(40);
      checkPerfectDay();
    }
    editingGoalId = null;
    closeModal('goalModalBg'); save(); toast('✏️ هدف ویرایش شد');
    return;
  }
  DB.goals.push({id:uid(), title, level, progress});
  closeModal('goalModalBg'); save(); toast('🎯 هدف اضافه شد');
}
function levelLabel(l){ return {daily:'روزانه',weekly:'هفتگی',monthly:'ماهانه',yearly:'سالانه',life:'زندگی'}[l]; }
function setGoalProgress(id, val){
  const g = DB.goals.find(x=>x.id===id); if(!g) return; const old=g.progress;
  const newVal = Math.max(0,Math.min(100,val));
  const delta = newVal - old;
  g.progress = newVal;
  if(delta>0){
    const d = todayISO();
    DB.dailyGoalProgress[d] = DB.dailyGoalProgress[d] || {};
    DB.dailyGoalProgress[d][id] = (DB.dailyGoalProgress[d][id]||0) + delta;
  }
  if(g.progress===100 && old<100) addXP(40);
  checkPerfectDay();
  save();
}
function renderGoals(){
  const el = document.getElementById('goalList');
  if(!DB.goals.length){ el.innerHTML = `<div class="empty"><div class="ic">🎯</div>هنوز هدفی تعریف نکردی</div>`; }
  else el.innerHTML = DB.goals.map(g=>`<div class="goal-card">
    <div class="goal-top">
      <div><div class="goal-title">${esc(g.title)}</div><span class="pill cat">${levelLabel(g.level)}</span></div>
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="num" style="font-weight:800;color:var(--neon)">${toFaDigits(g.progress)}٪</span>
        <div class="lp-edit" onclick="openGoalModal('${g.id}')" title="ویرایش هدف">✏️</div>
        <div class="task-del" onclick="deleteGoal('${g.id}')">🗑️</div>
      </div>
    </div>
    <div class="bar-track"><div class="bar-fill" style="width:${g.progress}%"></div></div>
    <div class="goal-steps">
      <button class="btn ghost sm" onclick="setGoalProgress('${g.id}', ${g.progress-10})">-۱۰٪</button>
      <button class="btn ghost sm" onclick="setGoalProgress('${g.id}', ${g.progress-2})">-۲٪</button>
      <button class="btn ghost sm" onclick="setGoalProgress('${g.id}', ${g.progress+2})">+۲٪</button>
      <button class="btn ghost sm" onclick="setGoalProgress('${g.id}', ${g.progress+10})">+۱۰٪</button>
    </div>
  </div>`).join('');

  /* v20: the dashboard goal tile is gone; the Goals view is the one place. */
}
/* v21.4: renderGoalMini() went the same way as its habit twin. */
function deleteGoal(id){
  if(!DB.goals.find(x=>x.id===id)) return;
  if(!confirm('این هدف حذف بشه؟')) return;   /* v21.4: same question the other deletes ask */
  DB.goals = DB.goals.filter(x=>x.id!==id);
  save(); toast('🗑️ هدف حذف شد');
}

/* ============ NOTES ============ */
let editingNoteId=null;
/* v16.2 — notes workspace state. Plain globals keep the toolbar chips and the
   grid in sync. Every default reproduces the pre-16.2 behaviour (no tag
   filter, newest first, grid layout), so nothing changes until the user
   actually touches one of the new controls. */
window.__lpNoteTag  = window.__lpNoteTag  || '';
window.__lpNoteSort = window.__lpNoteSort || 'newest';
window.__lpNoteView = window.__lpNoteView || 'grid';
window.__noteColorPicked = window.__noteColorPicked || '';

function noteWordCount(n){
  const t=String(n&&n.body||'').trim();
  return t?t.split(/\s+/).length:0;
}
/* A tag can contain quotes, so an inline onclick needs both escapes. */
function noteAttr(v){ return esc(v==null?'':v).replace(/'/g,'&#39;'); }
/* Escape first, highlight afterwards: a search term can never inject markup. */
function noteHighlight(text,q){
  const safe=esc(text||'');
  if(!q) return safe;
  const needle=esc(q).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  try{ return safe.replace(new RegExp(needle,'gi'), m=>'<mark class="note-hl">'+m+'</mark>'); }
  catch(_){ return safe; }
}
/* v23.4 — a note keeps the line breaks the user typed.
   The editor is a <textarea>, so every Enter is stored as "\n" in the body.
   HTML throws plain newlines away, which is why three tidy lines used to come
   back as one long run-on sentence. Every line is escaped + highlighted on its
   own and the lines are joined with <br>, so the card reads exactly like the
   editor — paragraphs stay paragraphs, and a blank line stays one blank line
   (any longer run of empty lines collapses to a single one). */
function noteBodyHtml(body,q){
  const raw=String(body==null?'':body).replace(/\r\n?/g,'\n');
  const out=[];
  let gap=false;
  raw.split('\n').forEach(line=>{
    const t=line.replace(/[ \t]+$/,'');
    if(!t.trim()){
      /* keep at most one empty line, never at the top of the note */
      if(out.length && !gap){ out.push(''); gap=true; }
      return;
    }
    gap=false;
    out.push(noteHighlight(t,q));
  });
  while(out.length && out[out.length-1]==='') out.pop();
  return out.join('<br>');
}
function noteMetaHtml(n){
  const d=isoToJalaliText(n.updatedAt||n.date||'');
  const w=noteWordCount(n);
  return `<span>🕓 ${d||'—'}</span><span>📄 ${toFaDigits(String(w))} کلمه</span>`;
}
function renderNoteColorRow(){
  const box=document.getElementById('nColorRow'); if(!box) return;
  box.innerHTML=lpColorRowHtml(window.__noteColorPicked,'بدون رنگ');
  wireColorRow('nColorRow', hex=>{ window.__noteColorPicked=hex||''; renderNoteColorRow(); });
}
function updateNoteBodyCounter(){
  const el=document.getElementById('nBodyCounter'); if(!el) return;
  const v=document.getElementById('nBody')?.value||'';
  const words=v.trim()?v.trim().split(/\s+/).length:0;
  el.textContent=`📄 ${toFaDigits(String(words))} کلمه · ${toFaDigits(String(v.length))} کاراکتر`;
}
/* Counter / tag chips / sort select / layout: rebuilt from the notes that are
   actually on screen, and never from a saved copy, so it can never drift. */
function renderNoteToolbar(){
  const grid=document.getElementById('noteGrid');
  const asList=(window.__lpNoteView||'grid')==='list';
  if(grid) grid.classList.toggle('notes-list',asList);
  /* v21.4: the toggle shows the view you are IN and names the one a tap
     takes you to — before, its icon never changed at all. */
  const vt=document.getElementById('noteViewToggle');
  if(vt){
    const next=asList?'نمای شبکه‌ای':'نمای لیستی';
    vt.textContent=asList?'☰':'▦';
    vt.title='تغییر به '+next;
    vt.setAttribute('aria-label',vt.title);
    vt.setAttribute('aria-pressed',asList?'true':'false');
  }
  const sortEl=document.getElementById('noteSort');
  if(sortEl) sortEl.value=window.__lpNoteSort||'newest';
  const box=document.getElementById('noteTagFilter');
  if(box){
    const counts={};
    (DB.notes||[]).forEach(n=>{ const t=String(n.tag||'').trim(); if(t) counts[t]=(counts[t]||0)+1; });
    const tags=Object.keys(counts).sort((a,b)=>a.localeCompare(b,'fa'));
    const cur=window.__lpNoteTag||'';
    const chip=(val,label,count)=>`<div class="chip-opt${cur===val?' sel':''}" onclick="setNoteTagFilter('${noteAttr(val)}')">${esc(label)}<span class="chip-count">${toFaDigits(String(count))}</span></div>`;
    box.innerHTML = chip('','🗂️ همه',(DB.notes||[]).length) + tags.map(t=>chip(t,'🏷️ '+t,counts[t])).join('');
  }
  const cnt=document.getElementById('noteCount');
  if(cnt){
    const vis=Number(window.__lpNoteVisible||0);
    const total=Number(window.__lpNoteTotal||(DB.notes||[]).length);
    cnt.textContent = (vis!==total)
      ? `${toFaDigits(String(vis))} از ${toFaDigits(String(total))} یادداشت`
      : `${toFaDigits(String(total))} یادداشت`;
  }
  const reset=document.getElementById('noteResetFilters');
  if(reset){
    const q=(document.getElementById('noteSearch')?.value||'').trim();
    reset.style.display=(q||window.__lpNoteTag)?'':'none';
  }
}
function setNoteTagFilter(tag){ window.__lpNoteTag=tag||''; renderNotes(); }
function setNoteSort(v){ window.__lpNoteSort=v||'newest'; renderNotes(); }
function toggleNoteViewMode(){ window.__lpNoteView=(window.__lpNoteView==='list')?'grid':'list'; renderNotes(); }
function resetNoteFilters(){
  window.__lpNoteTag='';
  window.__lpNoteSort='newest';
  const s=document.getElementById('noteSearch'); if(s) s.value='';
  renderNotes();
}
/* v23.5: a tap on a card used to stretch it inside the grid (the old `.open`
   class). It now opens the note popup instead — the card keeps its size, the
   list never jumps, and nothing on the page has to be re-rendered. */
function toggleNoteExpand(id,ev){
  if(ev&&ev.target&&ev.target.closest&&ev.target.closest('.note-actions')) return;
  openNotePop(id);
}
/* ------------------------------------------------------------
   v23.5 — «یادداشت در یک باکس»: tapping a card opens a popup.

   Until now a tap merely stretched the card in the grid, which pushed every
   other card around and still left the note boxed in by the grid column
   (long notes stayed cramped and half of the screen scrolled away under the
   finger). The card no longer expands at all: it opens this popup, which sits
   above the page, stays put while the note is read, scrolls inside itself when
   the note is long, and carries the very same five actions. A tap on the dark
   backdrop, the ✕ or Escape closes it — the card underneath is untouched.
   ------------------------------------------------------------ */
window.__notePopId = null;
function notePopEl(id){ return document.getElementById(id); }
function openNotePop(id){
  const n = (DB.notes||[]).find(x=>x.id===id);
  if(!n){ toast('⚠️ یادداشت پیدا نشد'); return; }
  window.__notePopId = n.id;
  const q = (document.getElementById('noteSearch')?.value||'').trim().toLowerCase();

  const pop = document.querySelector('#notePopModalBg .note-pop');
  if(pop){
    /* the stripe and the glow take the note's own colour (or the theme's) */
    if(n.color) pop.style.setProperty('--note-accent', n.color);
    else pop.style.removeProperty('--note-accent');
    pop.classList.toggle('is-pinned', !!n.pinned);
  }

  const pills = notePopEl('notePopPills');
  if(pills){
    pills.innerHTML = (n.pinned?'<span class="pill cat tag">📌 سنجاق‌شده</span>':'') +
      (n.tag?`<span class="pill cat tag note-tag">🏷️ ${noteHighlight(n.tag,q)}</span>`:'');
  }
  const title = notePopEl('notePopTitle');
  if(title) title.innerHTML = (n.title? noteHighlight(n.title,q) : 'بدون عنوان');
  const body = notePopEl('notePopBody');
  if(body){
    body.innerHTML = String(n.body||'').trim()
      ? noteBodyHtml(n.body,q)
      : '<span class="note-pop-empty">این یادداشت هنوز متنی ندارد — با «✏️ ویرایش» شروع کن.</span>';
    /* a long note is read from the top, whatever the grid was scrolled to */
    body.scrollTop = 0;
  }
  const meta = notePopEl('notePopMeta');
  if(meta) meta.innerHTML = noteMetaHtml(n);

  const wire = (btnId, handler)=>{
    const el = notePopEl(btnId);
    if(!el) return;
    el.onclick = handler;
  };
  /* Editing happens in the note sheet, which closes this popup for a moment.
     The id is remembered, so saving brings the note straight back on screen
     with the new text — and cancelling brings nothing back at all. */
  wire('notePopEdit', ()=>{ closeNotePop(); openNoteModal(n.id); window.__notePopReopen = n.id; });
  wire('notePopPin', ()=>{ toggleNotePin(n.id); openNotePop(n.id); });
  wire('notePopDup', ()=>{ duplicateNote(n.id); });
  wire('notePopCopy', ()=>{ copyNoteText(n.id); });
  wire('notePopDelete', ()=>{ deleteNote(n.id); });
  /* short labels: the popup has five actions on one line of a phone */
  const pinBtn = notePopEl('notePopPin');
  if(pinBtn){
    pinBtn.textContent = n.pinned ? '📍' : '📌';
    pinBtn.title = n.pinned ? 'برداشتن سنجاق' : 'سنجاق';
    pinBtn.setAttribute('aria-label', pinBtn.title);
  }

  if(typeof openModal === 'function') openModal('notePopModalBg');
  else document.getElementById('notePopModalBg')?.classList.add('open');
}
function closeNotePop(){
  window.__notePopId = null;
  window.__notePopReopen = null;
  const bg = document.getElementById('notePopModalBg');
  if(bg) bg.classList.remove('open');
}
/* Leaving the note sheet without saving is a plain cancel: nothing reopens. */
function cancelNoteModal(){
  window.__notePopReopen = null;
  closeModal('noteModalBg');
}
/* The popup follows the data: editing, pinning or re-colouring a note from
   anywhere re-paints the open popup instead of leaving a stale copy on screen.
   The note itself may have been deleted meanwhile — then the popup closes. */
function refreshNotePop(){
  const id = window.__notePopId || window.__notePopReopen;
  if(!id) return;
  const shown = document.getElementById('notePopModalBg')?.classList.contains('open');
  if(!shown && window.__notePopReopen !== id) return;
  if(!(DB.notes||[]).some(n=>n.id===id)){ closeNotePop(); return; }
  openNotePop(id);
}
(function wireNotePop(){
  const bg = document.getElementById('notePopModalBg');
  if(bg) bg.addEventListener('click', e=>{ if(e.target===bg) closeNotePop(); });
  document.addEventListener('keydown', e=>{
    if(e.key!=='Escape') return;
    if(document.getElementById('notePopModalBg')?.classList.contains('open')) closeNotePop();
  });
})();
function duplicateNote(id){
  const n=DB.notes.find(x=>x.id===id); if(!n) return;
  DB.notes.unshift({
    id:uid(), title:(n.title||'')+' (کپی)', body:n.body||'', tag:n.tag||'',
    color:n.color||'', pinned:false, date:todayISO(), updatedAt:todayISO()
  });
  save(); renderNotes(); toast('📄 کپی یادداشت ساخته شد');
}
function copyNoteText(id){
  const n=DB.notes.find(x=>x.id===id); if(!n) return;
  const text=(String(n.title||'')+'\n'+String(n.body||'')).trim();
  const done=()=>toast('📋 متن یادداشت کپی شد');
  try{
    if(navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(done,()=>lpCopyNoteFallback(text,done));
      return;
    }
  }catch(_){ }
  lpCopyNoteFallback(text,done);
}
function lpCopyNoteFallback(text,done){
  try{
    const ta=document.createElement('textarea');
    ta.value=text; ta.setAttribute('readonly','');
    ta.style.cssText='position:fixed;top:-1000px;left:-1000px;opacity:0;';
    document.body.appendChild(ta);
    ta.select(); ta.setSelectionRange(0,ta.value.length);
    const ok=(typeof document.execCommand==='function')?document.execCommand('copy'):false;
    document.body.removeChild(ta);
    if(ok){ done(); return; }
  }catch(_){ }
  toast('⚠️ کپی خودکار نشد؛ متن را دستی انتخاب کن');
}

function openNoteModal(id=null){
  editingNoteId=id;
  window.__notePopReopen = null;
  const titleEl=document.getElementById('noteModalTitle');
  const ev=id?DB.notes.find(x=>x.id===id):null;
  if(ev){
    titleEl.textContent='✏️ ویرایش یادداشت';
    document.getElementById('nTitle').value=ev.title||'';
    document.getElementById('nBody').value=ev.body||'';
    document.getElementById('nTag').value=ev.tag||'';
    document.getElementById('nPinned').checked=!!ev.pinned;
    window.__noteColorPicked=ev.color||'';
  }else{
    titleEl.textContent='📝 یادداشت جدید';
    document.getElementById('nTitle').value='';
    document.getElementById('nBody').value='';
    document.getElementById('nTag').value='';
    document.getElementById('nPinned').checked=false;
    window.__noteColorPicked='';
  }
  renderNoteColorRow();
  updateNoteBodyCounter();
  openModal('noteModalBg');
  /* v21 — the sheet no longer grabs focus: it opens with the keyboard closed,
     and the user taps the title when they are ready to write (js/v21.js). */
}
function saveNote(){
  const title=document.getElementById('nTitle').value.trim();
  if(!title){toast('⚠️ عنوان یادداشت رو بنویس');return;}
  const body=document.getElementById('nBody').value.trim();
  const tag=document.getElementById('nTag').value.trim();
  const pinned=document.getElementById('nPinned').checked;
  const color=window.__noteColorPicked||'';

  if(editingNoteId){
    const n=DB.notes.find(x=>x.id===editingNoteId);
    if(n){
      n.title=title;n.body=body;n.tag=tag;n.pinned=pinned;n.color=color;
      n.updatedAt=todayISO();
    }
    toast('✏️ یادداشت ویرایش شد');
  }else{
    DB.notes.unshift({id:uid(),title,body,tag,pinned,color,date:todayISO(),updatedAt:todayISO()});
    toast('📝 یادداشت ذخیره شد');
  }
  editingNoteId=null;
  closeModal('noteModalBg');
  save();
  /* v23.5: an edit made from the popup lands back in the popup, so the note
     the user is reading never disagrees with the note that was just saved. */
  if(typeof refreshNotePop==='function') refreshNotePop();
  window.__notePopReopen = null;
}
function deleteNote(id){
  if(!DB.notes.find(x=>x.id===id))return;
  if(!confirm('این یادداشت حذف بشه؟'))return;
  DB.notes=DB.notes.filter(x=>x.id!==id);
  save();renderNotes();toast('🗑️ یادداشت حذف شد');
  if(typeof refreshNotePop==='function') refreshNotePop();
}
function toggleNotePin(id){
  const n=DB.notes.find(x=>x.id===id);if(!n)return;
  n.pinned=!n.pinned;
  save();renderNotes();
  toast(n.pinned?'📌 یادداشت سنجاق شد':'📍 یادداشت از حالت سنجاق خارج شد');
  if(typeof refreshNotePop==='function') refreshNotePop();
}
function renderNotes(){
  const el=document.getElementById('noteGrid');if(!el)return;
  const q=(document.getElementById('noteSearch')?.value||'').trim().toLowerCase();
  const tag=window.__lpNoteTag||'';
  const sort=window.__lpNoteSort||'newest';
  const list=[...DB.notes]
    .filter(n=>{
      if(tag && String(n.tag||'').trim()!==tag) return false;
      if(!q) return true;
      return [n.title,n.body,n.tag].some(v=>String(v||'').toLowerCase().includes(q));
    })
    .sort((a,b)=>{
      const pin=(Number(!!b.pinned)-Number(!!a.pinned));
      if(pin) return pin;   // pinned notes always lead, whatever the sort is
      if(sort==='oldest')  return String(a.updatedAt||a.date||'').localeCompare(String(b.updatedAt||b.date||''));
      if(sort==='title')   return String(a.title||'').localeCompare(String(b.title||''),'fa');
      if(sort==='longest') return String(b.body||'').length-String(a.body||'').length;
      return String(b.updatedAt||b.date||'').localeCompare(String(a.updatedAt||a.date||''));
    });

  window.__lpNoteVisible=list.length;
  window.__lpNoteTotal=(DB.notes||[]).length;

  if(!list.length){
    const filtered=!!(q||tag);
    el.innerHTML=`<div class="empty"><div class="ic">📝</div>${filtered?'چیزی با این جستجو پیدا نشد':'یادداشتی نداری'}`+
      (filtered
        ? '<div class="empty-cta"><button class="btn ghost" onclick="resetNoteFilters()">🧹 پاک کردن فیلتر</button></div>'
        : '<div class="empty-cta"><button class="btn" onclick="openNoteModal()">➕ اولین یادداشت رو بنویس</button></div>')+
      `</div>`;
    if(typeof renderNoteToolbar==='function') renderNoteToolbar();
    return;
  }
  el.innerHTML=list.map(n=>{
    const pills=(n.pinned?'<span class="pill cat tag">📌 سنجاق‌شده</span>':'')+
                (n.tag?`<span class="pill cat tag note-tag">🏷️ ${noteHighlight(n.tag,q)}</span>`:'');
    return `<div class="note-card${n.pinned?' is-pinned':''}" data-note-id="${esc(n.id)}"${n.color?` style="--note-accent:${esc(n.color)};"`:''} onclick="toggleNoteExpand('${esc(n.id)}',event)">
    <span class="note-stripe" aria-hidden="true"></span>
    ${pills?`<div class="note-pills">${pills}</div>`:''}
    <h4>${noteHighlight(n.title,q)}</h4>
    ${n.body?`<p class="note-body">${noteBodyHtml(n.body,q)}</p>`:'<p class="note-empty">بدون محتوا</p>'}
    <div class="note-meta">${noteMetaHtml(n)}</div>
    <div class="note-actions">
      <button class="note-action" onclick="openNoteModal('${esc(n.id)}')">✏️ ویرایش</button>
      <button class="note-action" onclick="toggleNotePin('${esc(n.id)}')">${n.pinned?'📍 برداشتن سنجاق':'📌 سنجاق'}</button>
      <button class="note-action" onclick="duplicateNote('${esc(n.id)}')">📄 کپی</button>
      <button class="note-action" onclick="copyNoteText('${esc(n.id)}')">📋 متن</button>
      <button class="note-action danger" onclick="deleteNote('${esc(n.id)}')">🗑️ حذف</button>
    </div>
  </div>`;
  }).join('');
  if(typeof renderNoteToolbar==='function') renderNoteToolbar();
}

/* ============ CALENDAR ============ */
const dayNames = ['شنبه','یکشنبه','دوشنبه','سه‌شنبه','چهارشنبه','پنجشنبه','جمعه'];
window.__editingEventId = null;
window.__eventActionCtx = null; // {eventId, dayIdx}
/* One source of truth for block difficulty labels and frame colors.
   No selection leaves the block completely normal; easy/medium/hard only
   color the frame green, yellow or red while the block body keeps its own
   custom/category/theme color. */
const LP_EVENT_DIFFICULTIES={
  easy:{label:'آسون',color:'#16a34a'},
  medium:{label:'متوسط',color:'#eab308'},
  hard:{label:'سخت',color:'#ef4444'}
};
function lpEventDifficulty(ev){
  return Object.prototype.hasOwnProperty.call(LP_EVENT_DIFFICULTIES,ev?.difficulty) ? LP_EVENT_DIFFICULTIES[ev.difficulty] : null;
}
function lpSetEventDifficulty(value=''){
  document.querySelectorAll('#eDifficulty .chip-opt').forEach(chip=>{
    const selected=chip.dataset.v===(value||'');
    chip.classList.toggle('sel',selected);
    chip.setAttribute('aria-pressed',String(selected));
  });
  renderEventColorRow();
}
function lpGetEventDifficulty(){ return document.querySelector('#eDifficulty .chip-opt.sel')?.dataset.v||null; }
function lpFillEventDifficulty(ev={}){ lpSetEventDifficulty(ev.difficulty); }
/* v24.5+ — the difficulty is told by the block's FRAME only. Nothing hangs in
   the block's corners so nothing competes with the event name; the sheet
   opened by tapping the block still spells the difficulty out in words. */
const lpDifficultyGroup=document.getElementById('eDifficulty');
if(lpDifficultyGroup){
  lpDifficultyGroup.querySelectorAll('.chip-opt').forEach(chip=>{
    const diff=lpEventDifficulty({difficulty:chip.dataset.v});
    if(diff){
      chip.style.setProperty('--difficulty-color',diff.color);
      chip.style.setProperty('--difficulty-soft',lpHexToRgba(diff.color,.16));
    }
  });
  lpDifficultyGroup.addEventListener('click',e=>{
    const chip=e.target.closest('.chip-opt');
    if(chip) lpSetEventDifficulty(chip.dataset.v);
  });
}
/* ============ v24.22 — BLOCK TYPE: EVENT OR REST («استراحت») ============
   The same sheet serves both kinds of block. A rest block keeps only the
   fields it can actually have — days, time and a description of what to do
   in that break; the name, category, difficulty, color and reminder rows are
   hidden, and so is the type row once an existing block is being edited
   (a rest block never turns into an event, nor the other way round). */
function lpApplyEventFormMode(opts){
  const rest=!!opts.rest, editing=!!opts.editing, showType=!!opts.showType;
  const typeField=document.getElementById('eTypeField');
  if(typeField) typeField.style.display=showType?'':'none';
  document.querySelectorAll('#eType .chip-opt').forEach(o=>o.classList.toggle('sel',(o.dataset.v==='rest')===rest));
  /* Only the «new block» sheet renames itself with the type; the edit titles
     are set by their own functions and must not be touched here. */
  const head=document.getElementById('eventModalTitle');
  if(head && showType) head.textContent = rest ? '☕ بلوک استراحت جدید' : '📅 رویداد جدید';
  ['eTitleField','eCatsField','eDifficultyField','eColorField','eReminderRow'].forEach(id=>{
    const el=document.getElementById(id); if(el) el.style.display=rest?'none':'';
  });
  const desc=document.getElementById('eDesc');
  if(desc){
    if(desc.dataset.origPlaceholder===undefined) desc.dataset.origPlaceholder=desc.placeholder;
    desc.placeholder = rest
      ? 'مثلاً: توی این استراحت چیکار می‌خوای بکنی — پیاده‌روی، آب خوردن یا کشش'
      : desc.dataset.origPlaceholder;
  }
  const del=document.getElementById('eRestDeleteBtn');
  if(del) del.style.display=(rest&&editing)?'flex':'none';
}
/* v24.22 — the type chips live only in the «new block» state. */
const lpTypeGroup=document.getElementById('eType');
if(lpTypeGroup){
  lpTypeGroup.addEventListener('click',e=>{
    const chip=e.target.closest('.chip-opt'); if(!chip) return;
    lpApplyEventFormMode({rest:chip.dataset.v==='rest', showType:true, editing:false});
  });
}
function openEventModal(){
  window.__editingEventId=null;
  window.__editingEventDay=null;
  window.__eventCategoryId=null;
  window.__eventColorPicked=null;
  document.getElementById('eventModalTitle').textContent='📅 رویداد جدید';
  const scopeHint=document.getElementById('eEditScopeHint');
  if(scopeHint){ scopeHint.style.display='none'; scopeHint.innerHTML=''; }
  document.getElementById('eTitle').value='';
  const descBox=document.getElementById('eDesc'); if(descBox) descBox.value='';
  document.getElementById('eHourStart').value='09:00';
  document.getElementById('eHourEnd').value='12:00';
  document.getElementById('eReminder').checked=false;
  lpFillEventDifficulty();
  document.querySelectorAll('#eDays .chip-opt').forEach(o=>o.classList.remove('sel'));
  refreshEventCatChips();
  renderEventColorRow();
  lpApplyEventFormMode({rest:false, showType:true, editing:false});
  openModal('eventModalBg');
}
function timeToMinutes(value){
  const m = String(value||'').match(/^(\d{1,2}):(\d{2})$/);
  if(!m) return NaN;
  return Math.max(0, Math.min(1439, parseInt(m[1],10)*60 + parseInt(m[2],10)));
}
function eventStartMinutes(e){
  if(Number.isFinite(e.startMin)) return e.startMin;
  if(Number.isFinite(e.startHour)) return Math.max(0, Math.min(1440, e.startHour*60));
  return 0;
}
function eventEndMinutes(e){
  if(Number.isFinite(e.endMin)) return e.endMin;
  if(Number.isFinite(e.endHour)) return Math.max(0, Math.min(1440, e.endHour*60));
  return 60;
}
function formatTimeMinutes(min){
  min = Math.max(0, Math.min(1439, Number(min)||0));
  return String(Math.floor(min/60)).padStart(2,'0')+':'+String(min%60).padStart(2,'0');
}
async function requestEventReminderPermission(box){
  if(!box?.checked)return;
  if(!notificationSupported()){ box.checked=false; toast('⚠️ اعلان روی این محیط در دسترس نیست'); return; }
  if(Notification.permission==='granted'){ DB.pomodoro.notifications=true; DB.notifications={enabled:true}; persist(); await ensureNotificationRegistration(); return; }
  try{
    const permission=await Notification.requestPermission();
    if(permission==='granted'){
      DB.pomodoro.notifications=true; DB.notifications={enabled:true}; persist(); await ensureNotificationRegistration();
      toast('✅ یادآوری این رویداد فعاله');
    }else{
      box.checked=false; toast('⛔ بدون اجازه اعلان، یادآوری فعال نمی‌شه');
    }
  }catch(_){ box.checked=false; toast('⚠️ فعال‌سازی یادآوری ناموفق بود'); }
}
async function saveEvent(){
  /* v24.22 — a rest block stores no name, category, difficulty or color;
     its title is only an internal label for menus that never show it. */
  const editingEv=window.__editingEventId ? DB.events.find(x=>x&&x.id===window.__editingEventId) : null;
  const isRest=editingEv ? lpEventIsRest(editingEv)
    : (document.querySelector('#eType .chip-opt.sel')||{dataset:{}}).dataset.v==='rest';
  const title=isRest ? 'استراحت' : document.getElementById('eTitle').value.trim();
  if(!title){toast('⚠️ عنوان رویداد رو بنویس');return;}
  const desc=lpReadEventDesc();
  const days=[...document.querySelectorAll('#eDays .chip-opt.sel')].map(o=>+o.dataset.v);
  if(!days.length){toast('⚠️ حداقل یک روز رو انتخاب کن');return;}

  const startMin=timeToMinutes(document.getElementById('eHourStart').value);
  let endMin=timeToMinutes(document.getElementById('eHourEnd').value);
  if(!Number.isFinite(startMin)||!Number.isFinite(endMin)){toast('⚠️ ساعت را درست وارد کن');return;}

  const crossesMidnight=endMin<=startMin;
  if(crossesMidnight)endMin+=1440;
  if(endMin<=startMin||endMin>2880){toast('⚠️ بازه زمانی نامعتبره');return;}

  let reminder=isRest ? false : !!document.getElementById('eReminder').checked;
  /* v24.29: in the Electron shell the main process shows native toasts,
     so no web permission dance is needed before saving a reminder event */
  if(reminder && !notificationsUsable()){
    if(!notificationSupported()){ toast('⚠️ اعلان روی این محیط در دسترس نیست'); return; }
    const permission=await Notification.requestPermission();
    if(permission!=='granted'){ toast('⛔ اول اجازه نوتیفیکیشن را بده، بعد رویداد را ذخیره کن'); document.getElementById('eReminder').checked=false; return; }
    DB.pomodoro.notifications=true; DB.notifications={enabled:true}; persist();
    await ensureNotificationRegistration();
  }

  if(reminder && !notifKindOn('calendar')) toast('⚠️ یادآور رویدادها در «🔔 اعلان‌ها» خاموش است؛ روشنش کن تا زنگ بزند');
  const cat=isRest ? null : (window.__eventCategoryId||null);
  const color=isRest ? null : (window.__eventColorPicked||null);
  const difficulty=isRest ? null : lpGetEventDifficulty();

  // v12.1 — "edit only this day" mode: detach this occurrence from the series
  // and save it as its own standalone event. The rest of the series is untouched.
  if(window.__editingEventId && window.__editingEventDay!=null){
    const ev=DB.events.find(x=>x.id===window.__editingEventId);
    if(!ev){ window.__editingEventId=null; window.__editingEventDay=null; closeModal('eventModalBg'); return; }
    const editedDay=window.__editingEventDay;
    const before=JSON.parse(JSON.stringify(ev)); // v24.21 — one step back
    const remainderDays=eventDays(ev).filter(d=>d!==editedDay);
    const others=DB.events.filter(x=>x.id!==ev.id);
    if(remainderDays.length) others.push({...ev,days:remainderDays,startMin:eventStartMinutes(ev),endMin:eventEndMinutes(ev)});
    const occConflict=lpCandidateConflicts({title,days,startMin,endMin},others);
    if(occConflict){
      toast(`⚠️ «${occConflict.title}» مانع ثبت این رویداد است؛ ساعت‌ها تداخل دارند`);
      return;
    }
    const splitId=uid();
    if(remainderDays.length){ ev.days=remainderDays; delete ev.day; }
    else { DB.events=DB.events.filter(x=>x.id!==ev.id); }
    DB.events.push({
      id:splitId,title,desc,days,startMin,endMin,reminder,cat,color,difficulty,
      ...(isRest?{rest:true}:{}), // v24.22 — a split-off rest day stays a rest block
      active:lpEventActive(ev), // v24.12 — a split-off day keeps the series' status
      startHour:Math.floor(startMin/60),endHour:Math.min(24,Math.floor(endMin/60))
    });
    window.__editingEventId=null;
    window.__editingEventDay=null;
    closeModal('eventModalBg');
    lpEventUndoRecord={at:Date.now(), run:()=>{
      DB.events=DB.events.filter(x=>x&&x.id!==splitId);
      const j=DB.events.findIndex(x=>x&&x.id===before.id);
      if(j>=0) DB.events[j]=before; else DB.events.push(before);
    }};
    save();
    renderCalendar();
    rescheduleAllEventReminders();
    lpAnnounceEventChange('✏️ فقط این روز ذخیره شد؛ بقیه‌ی روزها دست‌نخورده ماندند');
    return;
  }

  const candidate={title,days,startMin,endMin};
  const conflict=findEventConflict(candidate,window.__editingEventId);
  if(conflict){
    toast(`⚠️ «${conflict.title}» مانع ثبت این رویداد است؛ ساعت‌ها تداخل دارند`);
    return;
  }

  if(window.__editingEventId){
    const ev=DB.events.find(x=>x.id===window.__editingEventId);
    const before=ev?JSON.parse(JSON.stringify(ev)):null; // v24.21 — one step back
    const mates=(ev&&ev.chainId)?lpChainMembers(ev):[];  // …and the stitch it may break
    const matesBefore=mates.map(m=>({id:m.id,before:JSON.parse(JSON.stringify(m))}));
    if(ev){
      ev.title=title;ev.days=days;ev.startMin=startMin;ev.endMin=endMin;ev.reminder=reminder;
      ev.startHour=Math.floor(startMin/60);ev.endHour=Math.min(24,Math.floor(endMin/60));
      ev.cat=cat;ev.color=color;ev.desc=desc;ev.difficulty=difficulty;
      delete ev.bite; // retire the old bite field when this event is edited; other data stays intact
      delete ev.energy; // retire the old energy field when this event is edited; other data stays intact
      delete ev.day;
    }
    if(before) lpEventUndoRecord={at:Date.now(), run:()=>{
      matesBefore.forEach(s=>{ const j=DB.events.findIndex(x=>x&&x.id===s.id); if(j>=0) DB.events[j]=s.before; });
      const j=DB.events.findIndex(x=>x&&x.id===before.id);
      if(j>=0) DB.events[j]=before;
    }};
    lpAnnounceEventChange(isRest?'✏️ بلوک استراحت ویرایش شد':'✏️ رویداد ویرایش شد');
  }else{
    const newId=uid();
    DB.events.push({
      id:newId,title,desc,days,startMin,endMin,reminder,cat,color,difficulty,
      ...(isRest?{rest:true}:{}), // v24.22 — a rest block carries only its flag
      active:true, // v24.12 — a brand-new event is always active
      startHour:Math.floor(startMin/60),endHour:Math.min(24,Math.floor(endMin/60))
    });
    lpEventUndoRecord={at:Date.now(), run:()=>{ DB.events=DB.events.filter(x=>x&&x.id!==newId); }};
    lpAnnounceEventChange(isRest?'☕ بلوک استراحت اضافه شد'
      :(reminder?'📅 رویداد اضافه شد؛ یادآورش فعاله':'📅 رویداد اضافه شد'));
  }
  window.__editingEventId=null;
  window.__editingEventDay=null;
  closeModal('eventModalBg');
  save();
  renderCalendar();
  rescheduleAllEventReminders();
}

function eventSegments(e){
  const out=[];
  const s=eventStartMinutes(e), en=eventEndMinutes(e);
  eventDays(e).forEach(d=>{
    const end=Math.min(en,1440);
    if(end>s)out.push({day:d,start:s,end});
    if(en>1440)out.push({day:(d+1)%7,start:0,end:en-1440});
  });
  return out;
}
function findEventConflict(candidate,ignoreId=null){
  const cSeg=eventSegments(candidate);
  for(const other of DB.events){
    if(other.id===ignoreId)continue;
    if(!lpEventActive(other))continue; // v24.13 — a deactivated event counts for nothing
    for(const a of cSeg){
      for(const b of eventSegments(other)){
        if(a.day===b.day&&a.start<b.end&&b.start<a.end)return other;
      }
    }
  }
  return null;
}
/* ============ v24.27 — RELIABLE EVENT REMINDERS ============
   Three failure modes used to lose calendar reminders:
   1) the app (re)started even ONE minute after an event began — the
      next-occurrence math jumped a whole week ahead and the exact-minute
      catch missed, so that day's reminder never rang at all;
   2) a background tab throttles (or stops) long timers, so the setTimeout
      hook could never fire;
   3) the Windows shell quit when its window closed, so nothing ran in the
      background at all (fixed in electron/main.js — the app now stays alive
      in the tray and reminders keep firing).
   The engine now rings for any occurrence that started within a grace
   window (late, but not lost), re-checks whenever the app regains focus or
   visibility, and never rings the same occurrence twice. */
const REMINDER_GRACE_MS=15*60*1000;
function reminderStorageKey(date,evId,day){
  return `lifePlanner_eventReminder_${date}_${evId}_${day}`;
}
const reminderTimers=new Map();
function markReminderSent(key){ localStorage.setItem(key,String(Date.now())); }
function reminderAlreadySent(key){ const v=Number(localStorage.getItem(key)||0); return v>0 && (Date.now()-v)<20*60*60*1000; }
function reminderKeysPurge(){
  // send-marks only exist to dedupe the same occurrence — anything older
  // than a day can go, so localStorage cannot bloat over months
  try{
    const cutoff=Date.now()-24*60*60*1000; const stale=[];
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i);
      if(k && k.indexOf('lifePlanner_eventReminder_')===0 && Number(localStorage.getItem(k)||0)<=cutoff) stale.push(k);
    }
    stale.forEach(k=>{ try{ localStorage.removeItem(k); }catch(_){} });
  }catch(_){}
}
function lastEventOccurrence(ev,now){
  // the most recent occurrence at or before `now` (null only if the event
  // has no days at all)
  const nowDay=(now.getDay()+1)%7;
  const nowMin=now.getHours()*60+now.getMinutes();
  const mins=eventStartMinutes(ev);
  let best=null;
  eventDays(ev).forEach(day=>{
    let ago=(nowDay-day+7)%7;
    if(ago===0 && mins>nowMin) ago=7; // today's occurrence is still ahead → the last one was a week ago
    const t=new Date(now); t.setHours(0,0,0,0); t.setDate(t.getDate()-ago); t.setHours(Math.floor(mins/60),mins%60,0,0);
    if(!best||t>best) best=t;
  });
  return best;
}
function nextEventOccurrence(ev){
  const now=new Date();
  const nowDay=(now.getDay()+1)%7;
  const nowMin=now.getHours()*60+now.getMinutes();
  let best=null;
  eventDays(ev).forEach(day=>{
    let delta=(day-nowDay+7)%7;
    const mins=eventStartMinutes(ev);
    if(delta===0 && mins<nowMin) delta=7; // strictly past today → next week (the current minute still counts)
    const target=new Date(now); target.setHours(0,0,0,0); target.setDate(target.getDate()+delta); target.setHours(Math.floor(mins/60),mins%60,0,0);
    if(!best||target<best) best=target;
  });
  return best;
}
function reminderBody(ev,lateMin){
  const en=(typeof window.lpIsEnglish==='function')&&window.lpIsEnglish();
  if(en) return lateMin<=2 ? `${ev.title} — started` : `${ev.title} — started ${lateMin} min ago`;
  return lateMin<=2 ? `${ev.title} — شروع شد` : `${ev.title} — ${toFaDigits(lateMin)} دقیقه پیش شروع شده بود`;
}
async function checkEventReminders(){
  if(!notificationsUsable()) return; // v24.29: native toasts in the shell, web permission elsewhere
  if(!notifKindOn('calendar')) return; // v24.30: the user switched calendar reminders off
  const now=new Date();
  for(const ev of DB.events){
    if(!ev.reminder||!lpEventActive(ev))continue;
    const day=(now.getDay()+1)%7; const minute=now.getHours()*60+now.getMinutes();
    // ring when the occurrence starts right now, or when it started within
    // the grace window (the app was closed / the tab was backgrounded)
    const last=(eventDays(ev).includes(day)&&eventStartMinutes(ev)===minute) ? now : lastEventOccurrence(ev,now);
    if(!last||now.getTime()-last.getTime()>REMINDER_GRACE_MS)continue;
    const ldate=dateToLocalISO(last); const lday=(last.getDay()+1)%7;
    const key=reminderStorageKey(ldate,ev.id,lday);
    if(reminderAlreadySent(key))continue;
    markReminderSent(key);
    const lateMin=Math.max(0,Math.round((now.getTime()-last.getTime())/60000));
    await sendNotification('🔔 یادآوری Life Planner',reminderBody(ev,lateMin),{tag:`lp-${ev.id}-${ldate}`,renotify:true});
  }
}
function scheduleEventReminder(ev){
  if(!ev.reminder||!lpEventActive(ev))return; // v24.12: a deactivated event never rings
  const old=reminderTimers.get(ev.id); if(old)clearTimeout(old);
  const target=nextEventOccurrence(ev); if(!target)return;
  const delay=Math.max(1000,target.getTime()-Date.now());
  // the timer is only a wake-up: the actual (windowed + deduped) send
  // happens inside checkEventReminders, so a late wake still works
  const timer=setTimeout(async()=>{
    reminderTimers.delete(ev.id);
    try{ await checkEventReminders(); }catch(_){}
    scheduleEventReminder(ev);
  },Math.min(delay,2147483647));
  reminderTimers.set(ev.id,timer);
}
function rescheduleAllEventReminders(){ reminderTimers.forEach(t=>clearTimeout(t)); reminderTimers.clear(); DB.events.filter(e=>e.reminder&&lpEventActive(e)).forEach(scheduleEventReminder); }
function startEventReminderScheduler(){
  ensureNotificationRegistration();
  reminderKeysPurge();
  try{ checkEventReminders().catch(()=>{}); }catch(_){}
  rescheduleAllEventReminders();
  setInterval(lpKeepAlive(()=>{ try{ checkEventReminders().catch(()=>{}); }catch(_){} }),15000);
  // v24.27: throttled/stopped background timers cannot swallow a reminder —
  // whenever the app comes back to attention, re-check and re-arm at once
  const catchUp=()=>{
    if(document.hidden)return;
    try{ checkEventReminders().catch(()=>{}); rescheduleAllEventReminders(); }catch(_){}
  };
  document.addEventListener('visibilitychange',catchUp);
  window.addEventListener('focus',catchUp);
  window.addEventListener('pageshow',catchUp);
}
function deleteEvent(id){ DB.events = DB.events.filter(x=>x.id!==id); save(); rescheduleAllEventReminders(); }
function eventDays(e){ return e.days || (e.day!==undefined ? [e.day] : []); }
/* v24.12 — a deactivated event stays in the data but is faded out of the week
   view («محو»). `active` defaults to true; only an explicit false deactivates,
   so every older event keeps working exactly as before. */
function lpEventActive(ev){ return !(ev && ev.active === false); }
/* v24.22 — a rest block («بلوک استراحت») is an ordinary event record with
   `rest: true`: it keeps its day, time and description, but has no name,
   category, difficulty or color of its own — the week paints it with the one
   shared DB.restColor picked from the ☕ button above the calendar. */
function lpEventIsRest(ev){ return !!(ev && ev.rest); }
function lpRestColor(){ return /^#[0-9a-fA-F]{6}$/.test(DB.restColor||'') ? DB.restColor : '#8b6bff'; }
/* v16.6 — optional free-text description for a calendar block. */
const LP_EVENT_DESC_MAX=1000;
function eventDesc(e){ return (e && typeof e.desc==='string') ? e.desc.trim() : ''; }
function lpReadEventDesc(){
  const box=document.getElementById('eDesc');
  return box ? String(box.value||'').trim().slice(0,LP_EVENT_DESC_MAX) : '';
}
function lpFillEventDesc(ev){
  const box=document.getElementById('eDesc'); if(box) box.value=eventDesc(ev);
}

/* ============ v24.21 — LINKED BLOCKS («ادغام بلوک پایینی») ============
   Two blocks placed back to back can be STITCHED instead of fused:

     • each keeps its own name, its own time and its own menu — nothing in the
       data is merged;
     • a dashed connector is drawn in the few pixels between them, so it is
       obvious they are still two separate blocks that now belong together;
     • the run moves as ONE: drag either block and the others come along,
       which is the whole point — reordering a stack becomes a single gesture;
     • the link is one shared `chainId` field on every member, and it only
       counts while the members still touch: lpRepairChains() (run from
       save()) drops any junction an edit broke, so a dangling link can never
       survive a save.

   Only the UPPER block offers «🔗 ادغام بلوک پایینی», and only when the block
   straight under it starts exactly where this one ends — «زیر هم» means
   «پشت سر هم», nothing else. */
function lpChainMembers(ev){
  if(!ev||!ev.chainId||typeof DB==='undefined'||!Array.isArray(DB.events)) return [];
  return DB.events.filter(x=>x&&x!==ev&&x.chainId===ev.chainId);
}
/* A member has to be a plain, live, single-day block: a multi-day series
   splits when it is moved or resized, and a faded block is painted behind
   everything else — neither can hold a rigid run together. */
function lpChainEligible(ev){
  return !!ev && lpEventActive(ev) && eventDays(ev).length===1 &&
    Number.isFinite(eventStartMinutes(ev)) && eventEndMinutes(ev)>eventStartMinutes(ev);
}
/* Canonical position inside the week: day 0 minute 1440 and day 1 minute 0
   are the same instant, so a run that crosses midnight compares correctly. */
function lpAbsMinute(ev){ return eventDays(ev)[0]*1440 + eventStartMinutes(ev); }
function lpBlocksTouch(a,b){
  const pa=calEventPlacements(a), pb=calEventPlacements(b);
  for(const x of pa) for(const y of pb){
    if(x.col!==y.col) continue;
    if(x.to===y.from||y.to===x.from) return true; // end to end, in either order
  }
  return false;
}
/* The block drawn straight under `ev` in the same column, starting exactly
   where this one ends. */
function lpBlockBelow(ev, dayIdx){
  if(!lpChainEligible(ev)) return null;
  const me=calEventPlacements(ev).find(p=>p.day===dayIdx) || calEventPlacements(ev)[0];
  if(!me) return null;
  for(const other of DB.events){
    if(!other||other===ev||!lpChainEligible(other)) continue;
    for(const p of calEventPlacements(other)){
      if(p.col===me.col && p.from===me.to) return {ev:other, placement:p, mine:me};
    }
  }
  return null;
}
function lpLinkedBelow(ev, dayIdx){
  const below=lpBlockBelow(ev,dayIdx);
  return (below && ev.chainId && below.ev.chainId===ev.chainId) ? below : null;
}
/* The whole run around one block, as it is right now — taken before a delete
   or a link change so a single undo can put the connection back too. */
function lpChainSnapshotAround(ev){
  if(!ev||!ev.chainId||!Array.isArray(DB.events)) return null;
  const id=ev.chainId;
  return DB.events.filter(x=>x&&x.chainId===id).map(x=>({id:x.id,chainId:x.chainId}));
}
function lpChainRestore(snap){
  if(!Array.isArray(snap)) return;
  snap.forEach(s=>{ const e=(DB.events||[]).find(x=>x&&x.id===s.id); if(e) e.chainId=s.chainId; });
}
/* Keep the data honest: a link is only real while its blocks still touch.
   Every chain is re-walked in time order and split into the runs that are
   still end to end; a run of one loses its chainId, a run that broke off gets
   its own. Called from save(), so no write path can leave a dangling link. */
function lpRepairChains(){
  try{
    if(typeof DB==='undefined'||!Array.isArray(DB.events)) return false;
    const chains=new Map();
    DB.events.forEach(e=>{ if(e&&e.chainId){ if(!chains.has(e.chainId)) chains.set(e.chainId,[]); chains.get(e.chainId).push(e); } });
    let changed=false;
    chains.forEach(members=>{
      if(members.length<2){ members.forEach(e=>{ delete e.chainId; }); changed=true; return; }
      const origId=members[0].chainId;
      const sorted=members.slice().sort((a,b)=>lpAbsMinute(a)-lpAbsMinute(b));
      const runs=[]; let run=[sorted[0]];
      for(let i=1;i<sorted.length;i++){
        if(lpBlocksTouch(sorted[i-1],sorted[i])) run.push(sorted[i]);
        else { runs.push(run); run=[sorted[i]]; }
      }
      runs.push(run);
      if(runs.length===1) return; // still one end-to-end run
      changed=true;
      runs.forEach((r,i)=>{
        const id=(i===0?origId:uid());
        r.forEach(m=>{ m.chainId=id; });
        if(r.length===1) delete r[0].chainId;
      });
    });
    return changed;
  }catch(_){ return false; } // never let the guard break a save
}
/* The confirmation highlight: both blocks (and their stitch) light up for a
   moment so «ادغام انجام شد» is visible without any banner across the page. */
let lpChainFlashState=null, lpChainFlashTimer=0;
function lpChainFlash(ids){
  lpChainFlashState={ids:(ids||[]).filter(Boolean), until:Date.now()+3600};
  clearTimeout(lpChainFlashTimer);
  lpChainFlashTimer=setTimeout(()=>{ lpChainFlashState=null; lpCalRenderSig=''; renderCalendar(); },3700);
}
/* v24.21 — with the message popup gone, a refused drop has to be visible:
   the blocks that were being moved flash red for a moment (the sheet that is
   open instead gets a shake, lpNudgeFeedback). */
let lpRefuseTimer=0;
function lpRefuseDrop(ids){
  renderCalendar();
  const list=(ids||[]).filter(Boolean);
  const els=[...document.querySelectorAll('#weekGrid .ev-block')].filter(b=>list.indexOf(b.dataset.eventId)>=0);
  els.forEach(b=>{ b.classList.remove('lp-drop-refused'); void b.offsetWidth; b.classList.add('lp-drop-refused'); });
  clearTimeout(lpRefuseTimer);
  lpRefuseTimer=setTimeout(()=>els.forEach(b=>b.classList.remove('lp-drop-refused')),1000);
  try{ if(navigator.vibrate) navigator.vibrate([10,40,10]); }catch(_){}
}
function mergeBlockBelow(){
  const ctx=window.__eventActionCtx; if(!ctx) return;
  const ev=DB.events.find(x=>x.id===ctx.eventId); if(!ev) return closeModal('eventActionModalBg');
  const below=lpBlockBelow(ev,ctx.dayIdx);
  // both already stitched (careful: two missing chainIds are also «equal»)
  if(!below||(ev.chainId&&ev.chainId===below.ev.chainId)){ closeModal('eventActionModalBg'); return; }
  const other=below.ev;
  const undo=lpCaptureEventUndo(ev);            // before a single field is written
  const union=new Set([ev.chainId, other.chainId].filter(Boolean));
  const chainId=ev.chainId||other.chainId||uid();
  DB.events.forEach(e=>{ if(e&&e.chainId&&union.has(e.chainId)) e.chainId=chainId; });
  ev.chainId=chainId; other.chainId=chainId;
  if(undo) undo.affected=DB.events.filter(x=>x&&x.chainId===chainId&&x.id!==ev.id)
    .map(x=>({id:x.id,before:JSON.parse(JSON.stringify(x))}));
  window.__eventActionCtx=null;
  closeModal('eventActionModalBg');
  lpEventUndoRecord=undo;
  lpChainFlash([ev.id, other.id]); // before the render, so the highlight lands on it
  save(); rescheduleAllEventReminders(); renderCalendar();
  lpAnnounceEventChange(`🔗 «${esc(ev.title)}» و «${esc(other.title)}» ادغام شدند — حالا پشت سر هم و با هم جابه‌جا می‌شوند`);
}
function unlinkBlockBelow(){
  const ctx=window.__eventActionCtx; if(!ctx) return;
  const ev=DB.events.find(x=>x.id===ctx.eventId); if(!ev) return closeModal('eventActionModalBg');
  const linked=lpLinkedBelow(ev,ctx.dayIdx);
  if(!linked){ closeModal('eventActionModalBg'); return; }
  const undo=lpCaptureEventUndo(ev);
  const members=DB.events.filter(x=>x&&x.chainId===ev.chainId).sort((a,b)=>lpAbsMinute(a)-lpAbsMinute(b));
  const cut=lpAbsMinute(ev);
  if(undo) undo.affected=members.filter(x=>x.id!==ev.id).map(x=>({id:x.id,before:JSON.parse(JSON.stringify(x))}));
  // everything at or above this block keeps the link; the run below gets its
  // own (or none, when it is left with a single block)
  const rest=members.filter(x=>lpAbsMinute(x)>cut);
  const restId=rest.length>1?uid():null;
  rest.forEach(x=>{ if(restId) x.chainId=restId; else delete x.chainId; });
  window.__eventActionCtx=null;
  closeModal('eventActionModalBg');
  lpEventUndoRecord=undo;
  save(); rescheduleAllEventReminders(); renderCalendar();
  lpAnnounceEventChange(`✂️ «${esc(ev.title)}» و «${esc(linked.ev.title)}» از هم جدا شدند`);
}
function onEventBlockClick(eventId, dayIdx, shift=0){
  const ev = DB.events.find(x=>x.id===eventId); if(!ev) return;
  /* v24.22 — a rest block has no action menu (no name, no color, no copy or
     link actions): tapping it opens its own stripped-down edit sheet —
     time and description — straight away. */
  if(lpEventIsRest(ev)){ startEditRestBlock(ev); return; }
  window.__eventActionCtx = { eventId, dayIdx };
  document.getElementById('eventActionTitle').textContent = `📅 ${ev.title}`;
  const multiDay = eventDays(ev).length > 1;
  document.getElementById('deleteThisDayBtn').style.display = multiDay ? 'flex' : 'none';
  const editDayBtn=document.getElementById('editThisDayBtn');
  if(editDayBtn) editDayBtn.style.display = multiDay ? 'flex' : 'none';
  const editWholeBtn=document.getElementById('editWholeEventBtn');
  if(editWholeBtn) editWholeBtn.title = multiDay ? '✏️ ویرایش کل رویداد (همه‌ی روزها)' : '✏️ ویرایش';
  const meta=document.getElementById('eventActionDetails');
  if(meta){
    const s=eventStartMinutes(ev), e=eventEndMinutes(ev), d=Math.max(0,e-s);
    const dur=d>=60?`${Math.floor(d/60)} ساعت${d%60?` و ${d%60} دقیقه`:''}`:`${d} دقیقه`;
    const cat=ev.cat?categoryById(ev.cat):null;
    meta.innerHTML=`🕒 <b style="color:var(--neon);direction:ltr;display:inline-block">${formatTimeMinutes(s%1440)} → ${formatTimeMinutes(e%1440)}</b> · ⏱️ ${dur}${cat?` · 🏷️ ${esc(cat.name)}`:''}`;
    const difficulty=lpEventDifficulty(ev);
    if(difficulty) meta.innerHTML+=`<div class="lp-event-trait-summary"><span class="lp-difficulty-dot" style="background:${difficulty.color}" aria-hidden="true"></span>سختی: ${difficulty.label}</div>`;
    if(!lpEventActive(ev)) meta.innerHTML+=`<div class="lp-event-trait-summary lp-event-inactive-note"><span class="lp-difficulty-dot" style="background:var(--txt-dim)" aria-hidden="true"></span>💤 غیر فعال — در تقویم محو است و یادآوری ندارد</div>`;
  }
  // v24.12: the status toggle follows the event's current state
  const statusBtn=document.getElementById('toggleEventActiveBtn');
  if(statusBtn){
    const actLabel = lpEventActive(ev) ? 'غیر فعال کردن رویداد' : 'فعال کردن رویداد';
    statusBtn.textContent = lpEventActive(ev) ? '💤' : '✅';
    statusBtn.title = actLabel;
    statusBtn.setAttribute('aria-label', actLabel);
    statusBtn.classList.toggle('lp-act-on', !lpEventActive(ev));
  }
  // v16.6: the block's optional description, shown only when one was written
  const descEl=document.getElementById('eventActionDesc');
  if(descEl){
    const desc=eventDesc(ev);
    descEl.textContent=desc;
    descEl.style.display=desc?'block':'none';
  }
  /* v24.21 — the link actions belong to the UPPER block only: «ادغام بلوک
     پایینی» appears when a block sits end to end under this one, and turns
     into «جداسازی» once they are stitched. */
  const below=lpBlockBelow(ev,dayIdx);
  const linked=(below&&ev.chainId&&below.ev.chainId===ev.chainId)?below:null;
  const mergeBtn=document.getElementById('mergeBelowBtn');
  if(mergeBtn) mergeBtn.style.display=(below&&!linked)?'flex':'none';
  const unlinkBtn=document.getElementById('unlinkBelowBtn');
  if(unlinkBtn) unlinkBtn.style.display=linked?'flex':'none';
  const chainLbl=document.getElementById('chainActLbl');
  if(chainLbl) chainLbl.style.display=below?'block':'none';
  const mates=lpChainMembers(ev);
  if(mates.length&&meta){
    meta.innerHTML+=`<div class="lp-event-trait-summary"><span class="lp-difficulty-dot" style="background:var(--neon)" aria-hidden="true"></span>🔗 متصل به «${esc(mates[0].title)}» — با هم جابه‌جا می‌شوند</div>`;
  }
  /* v25 — the mind map and the sub-block section of this block */
  if(typeof window.lpRenderEventSub==='function') window.lpRenderEventSub(ev);
  openModal('eventActionModalBg');
  lpStartRemainTicker(ev, dayIdx, shift||0);
}

/* ============ v24.31 — «چقدر تا پایان این بلوک مانده» ============
   The info sheet of a block counts down to the END of the exact block the
   user tapped: hours, minutes and seconds, live, and under one minute only
   seconds. `shift` is the grid offset the block was drawn with (0 for the
   block on its own day, CAL_DAY_MIN for the night tail of a block that
   started the day before), so the end is the real end of THIS block. */
let lpRemainTimer=null;
function lpBlockSpan(ev, dayIdx, shift){
  const iso=weekDates()[dayIdx];
  if(!iso) return null;
  const [y,m,d]=iso.split('-').map(Number);
  const startMs=new Date(y,m-1,d,0,eventStartMinutes(ev)+shift,0,0).getTime();
  const endMs=new Date(y,m-1,d,0,eventEndMinutes(ev)+shift,0,0).getTime();
  return Number.isFinite(startMs)&&Number.isFinite(endMs) ? {startMs,endMs} : null;
}
/* v24.32 — above one minute only whole hours and minutes are shown (the
   minutes round DOWN, so «دو دقیقه» means 2:00–2:59 left, then «یک دقیقه»,
   then the seconds take over). Only the last minute counts in seconds. */
function lpFormatRemain(totalSec){
  const en=(typeof window.lpIsEnglish==='function')&&window.lpIsEnglish();
  const h=Math.floor(totalSec/3600), m=Math.floor((totalSec%3600)/60);
  if(en){
    if(totalSec<60) return `${totalSec} s`;
    if(h&&m) return `${h} h ${m} min`;
    if(h) return `${h} h`;
    return `${m} min`;
  }
  const f=n=>toFaDigits(n);
  if(totalSec<60) return `${f(totalSec)} ثانیه`;
  if(h&&m) return `${f(h)} ساعت و ${f(m)} دقیقه`;
  if(h) return `${f(h)} ساعت`;
  return `${f(m)} دقیقه`;
}
function lpRemainText(span, nowMs){
  const en=(typeof window.lpIsEnglish==='function')&&window.lpIsEnglish();
  if(nowMs>=span.endMs) return {text: en?'✅ Finished':'✅ تمام شد', urgent:false, done:true};
  const notStarted=nowMs<span.startMs;
  const secs=Math.ceil(((notStarted?span.startMs:span.endMs)-nowMs)/1000); // the last second shows 1, never 0
  const urgent=secs<60;
  const body=lpFormatRemain(secs);
  if(en) return {text:`${notStarted?'⏳':(urgent?'⏱️':'⏳')} ${body} left until the ${notStarted?'start':'end'}`, urgent, done:false};
  return {text:`${urgent?'⏱️':'⏳'} ${body} مانده تا ${notStarted?'شروع':'پایان'}`, urgent, done:false};
}
function lpStopRemainTicker(){
  if(lpRemainTimer){ clearInterval(lpRemainTimer); lpRemainTimer=null; }
}
function lpStartRemainTicker(ev, dayIdx, shift){
  lpStopRemainTicker();
  const el=document.getElementById('eventActionRemain');
  if(!el) return;
  const span=lpBlockSpan(ev, dayIdx, shift);
  if(!span){ el.style.display='none'; return; }
  const paint=()=>{
    const modal=document.getElementById('eventActionModalBg');
    if(!modal || !modal.classList.contains('open')){ lpStopRemainTicker(); return; } // sheet closed
    const r=lpRemainText(span, Date.now());
    el.style.display='block';
    el.textContent=r.text;
    el.classList.toggle('urgent', r.urgent);
    el.classList.toggle('done', r.done);
    if(r.done) lpStopRemainTicker();
  };
  paint();
  lpRemainTimer=setInterval(paint, 1000);
}
/* Copy just the selected occurrence, not the whole recurring series. Search
   minute by minute in both directions around its start, preferring later on a
   tie. The week repeats, so the search wraps across Friday/Saturday. */
function calNearestCopySlot(ev, day){
  const start=eventStartMinutes(ev), duration=eventEndMinutes(ev)-start;
  if(!Number.isInteger(day)||day<0||day>6||!Number.isInteger(start)||start<0||start>=1440||
     !Number.isInteger(duration)||duration<=0||duration>1440) return null;
  const week=7*1440, origin=day*1440+start;
  // Inactive blocks normally don't reserve time, but the source itself must
  // remain visible and distinct from its copy even when it is inactive.
  const occupied=(DB.events||[]).filter(other=>lpEventActive(other)||other.id===ev.id)
    .flatMap(eventSegments);
  for(let distance=1;distance<=week/2;distance++){
    for(const delta of [distance,-distance]){
      const point=((origin+delta)%week+week)%week;
      const candidate={days:[Math.floor(point/1440)],startMin:point%1440,endMin:point%1440+duration};
      // 03:00–06:00 is not drawn; don't create a copy the user cannot find.
      if(candidate.startMin>=180 && candidate.startMin<360) continue;
      const segments=eventSegments(candidate);
      if(!segments.some(a=>occupied.some(b=>a.day===b.day && a.start<b.end && b.start<a.end)))
        return candidate;
    }
  }
  return null;
}
function copyEventOccurrence(){
  const ctx=window.__eventActionCtx; if(!ctx)return;
  const ev=DB.events.find(x=>x.id===ctx.eventId); if(!ev)return;
  const slot=calNearestCopySlot(ev,ctx.dayIdx);
  if(!slot){ toast('⚠️ زمان آزاد قابل نمایشی برای کپی این رویداد پیدا نشد'); return; }
  let id=uid();
  while(DB.events.some(other=>other.id===id)) id=uid();
  const copy={...ev,id,days:slot.days,startMin:slot.startMin,endMin:slot.endMin,
    startHour:Math.floor(slot.startMin/60),endHour:Math.min(24,Math.floor(slot.endMin/60))};
  delete copy.day;
  delete copy.chainId; // v24.21 — a copy starts its own life, never inside the source's run
  DB.events.push(copy);
  window.__eventActionCtx=null;
  closeModal('eventActionModalBg');
  lpEventUndoRecord={at:Date.now(), run:()=>{ DB.events=DB.events.filter(x=>x&&x.id!==id); }};
  save();
  renderCalendar();
  rescheduleAllEventReminders();
  const block=[...document.querySelectorAll('#weekGrid .ev-block')].find(el=>el.dataset.eventId===id);
  if(block){
    block.classList.add('lp-event-copy-highlight');
    const rect=block.getBoundingClientRect();
    lpSmoothScrollToY(window.scrollY+rect.top-window.innerHeight*0.38);
    setTimeout(()=>block.classList.remove('lp-event-copy-highlight'),4000);
  }
  lpAnnounceEventChange(`📋 کپی در ${dayNames[slot.days[0]]} ساعت ${formatTimeMinutes(slot.startMin)} قرار گرفت`);
}
function startEditEvent(){
  const ctx=window.__eventActionCtx;if(!ctx)return;
  const ev=DB.events.find(x=>x.id===ctx.eventId);if(!ev)return;
  if(lpEventIsRest(ev)){ startEditRestBlock(ev); return; } // v24.22 — rest has its own sheet
  closeModal('eventActionModalBg');
  window.__editingEventId=ev.id;
  window.__editingEventDay=null; // whole-series edit
  document.getElementById('eventModalTitle').textContent='✏️ ویرایش کل رویداد';
  const scopeHint=document.getElementById('eEditScopeHint');
  if(scopeHint){ scopeHint.style.display='none'; scopeHint.innerHTML=''; }
  document.getElementById('eTitle').value=ev.title;
  lpFillEventDesc(ev);
  document.getElementById('eHourStart').value=formatTimeMinutes(eventStartMinutes(ev)%1440);
  document.getElementById('eHourEnd').value=formatTimeMinutes(eventEndMinutes(ev)%1440);
  document.getElementById('eReminder').checked=!!ev.reminder;
  lpFillEventDifficulty(ev);
  const days=eventDays(ev);
  document.querySelectorAll('#eDays .chip-opt').forEach(o=>o.classList.toggle('sel',days.includes(+o.dataset.v)));
  window.__eventCategoryId=ev.cat||null;
  window.__eventColorPicked=ev.color||null;
  refreshEventCatChips();
  renderEventColorRow();
  lpApplyEventFormMode({rest:false, showType:false, editing:true});
  openModal('eventModalBg');
}
/* v12.1 — edit ONLY the tapped occurrence of a multi-day event. */
function startEditEventThisDay(){
  const ctx=window.__eventActionCtx;if(!ctx)return;
  const ev=DB.events.find(x=>x.id===ctx.eventId);if(!ev)return;
  if(lpEventIsRest(ev)){ startEditRestBlock(ev); return; } // v24.22 — rest has its own sheet
  closeModal('eventActionModalBg');
  window.__editingEventId=ev.id;
  window.__editingEventDay=ctx.dayIdx;
  document.getElementById('eventModalTitle').textContent='✏️ ویرایش فقط این روز';
  const scopeHint=document.getElementById('eEditScopeHint');
  if(scopeHint){
    scopeHint.style.display='block';
    scopeHint.innerHTML=`📌 این تغییرات <b>فقط ${dayNames[ctx.dayIdx]}</b> را عوض می‌کند؛ بقیه‌ی روزهای این رویداد سر جایشان می‌مانند.`;
  }
  document.getElementById('eTitle').value=ev.title;
  lpFillEventDesc(ev);
  document.getElementById('eHourStart').value=formatTimeMinutes(eventStartMinutes(ev)%1440);
  document.getElementById('eHourEnd').value=formatTimeMinutes(eventEndMinutes(ev)%1440);
  document.getElementById('eReminder').checked=!!ev.reminder;
  lpFillEventDifficulty(ev);
  document.querySelectorAll('#eDays .chip-opt').forEach(o=>o.classList.toggle('sel',+o.dataset.v===ctx.dayIdx));
  window.__eventCategoryId=ev.cat||null;
  window.__eventColorPicked=ev.color||null;
  refreshEventCatChips();
  renderEventColorRow();
  lpApplyEventFormMode({rest:false, showType:false, editing:true});
  openModal('eventModalBg');
}
/* ============ v24.22 — EDITING A REST BLOCK ============
   The whole point of a rest block: there is nothing here to configure but
   WHEN it happens and WHAT to do in it. No title, no category, no difficulty,
   no color (the color lives behind the ☕ button above the calendar) and no
   reminder — plus the one button that can remove it. */
function startEditRestBlock(ev){
  if(!lpEventIsRest(ev)) return;
  closeModal('eventActionModalBg');
  window.__editingEventId=ev.id;
  window.__editingEventDay=null;
  window.__eventCategoryId=null;
  window.__eventColorPicked=null;
  document.getElementById('eventModalTitle').textContent='✏️ ویرایش بلوک استراحت';
  const scopeHint=document.getElementById('eEditScopeHint');
  if(scopeHint){ scopeHint.style.display='none'; scopeHint.innerHTML=''; }
  document.getElementById('eTitle').value='';
  lpFillEventDesc(ev);
  document.getElementById('eHourStart').value=formatTimeMinutes(eventStartMinutes(ev)%1440);
  document.getElementById('eHourEnd').value=formatTimeMinutes(eventEndMinutes(ev)%1440);
  document.getElementById('eReminder').checked=false;
  lpFillEventDifficulty({}); // reset the chips; a rest block never has one
  const days=eventDays(ev);
  document.querySelectorAll('#eDays .chip-opt').forEach(o=>o.classList.toggle('sel',days.includes(+o.dataset.v)));
  refreshEventCatChips();
  renderEventColorRow();
  lpApplyEventFormMode({rest:true, showType:false, editing:true});
  openModal('eventModalBg');
}
function deleteRestBlockFromModal(){
  const id=window.__editingEventId; if(!id) return;
  const ev=DB.events.find(x=>x&&x.id===id);
  const before=ev?JSON.parse(JSON.stringify(ev)):null;
  const idx=ev?DB.events.indexOf(ev):-1;
  window.__editingEventId=null;
  window.__editingEventDay=null;
  closeModal('eventModalBg');
  DB.events=DB.events.filter(x=>x&&x.id!==id);
  if(before) lpEventUndoRecord={at:Date.now(), run:()=>{
    if(DB.events.some(x=>x&&x.id===before.id)) return;
    DB.events.splice(Math.max(0,Math.min(idx,DB.events.length)),0,before);
  }};
  save();
  rescheduleAllEventReminders();
  lpAnnounceEventChange('🗑️ بلوک استراحت حذف شد');
}
function deleteEventDay(){
  const ctx = window.__eventActionCtx; if(!ctx) return;
  const dayIdx=ctx.dayIdx;
  const ev = DB.events.find(x=>x.id===ctx.eventId); if(!ev) return;
  const before=JSON.parse(JSON.stringify(ev));   // v24.21 — one step back
  const chainSnap=lpChainSnapshotAround(ev);
  const days = eventDays(ev).filter(d=>d!==dayIdx);
  if(days.length){ ev.days = days; delete ev.day; }
  else { DB.events = DB.events.filter(x=>x.id!==ev.id); }
  window.__eventActionCtx = null;
  closeModal('eventActionModalBg');
  lpEventUndoRecord={at:Date.now(), run:()=>{
    const j=DB.events.findIndex(x=>x&&x.id===before.id);
    if(j>=0) DB.events[j]=before; else DB.events.push(before);
    lpChainRestore(chainSnap);
  }};
  save();
  rescheduleAllEventReminders();
  lpAnnounceEventChange(`🗑️ ${dayNames[dayIdx]} «${esc(before.title)}» حذف شد`);
}
function deleteWholeEvent(){
  const ctx = window.__eventActionCtx; if(!ctx) return;
  const ev=DB.events.find(x=>x&&x.id===ctx.eventId);
  window.__eventActionCtx = null;
  closeModal('eventActionModalBg');
  if(ev){
    const before=JSON.parse(JSON.stringify(ev)); // v24.21 — one step back
    const idx=DB.events.indexOf(ev);
    const chainSnap=lpChainSnapshotAround(ev);
    DB.events = DB.events.filter(x=>x.id!==ctx.eventId);
    lpEventUndoRecord={at:Date.now(), run:()=>{
      if(DB.events.some(x=>x&&x.id===before.id)) return;
      DB.events.splice(Math.max(0,Math.min(idx,DB.events.length)),0,before);
      lpChainRestore(chainSnap);
    }};
  }else{
    DB.events = DB.events.filter(x=>x.id!==ctx.eventId);
  }
  save();
  rescheduleAllEventReminders();
  lpAnnounceEventChange('🗑️ کل رویداد حذف شد');
}
/* v24.12 — activate / deactivate an event from its action menu.
   Deactivating keeps the event (and its time slot) in the data but fades it
   out of the week view; its reminder stops ringing.
   Activating is guarded against the mixing bug: if the event's own time now
   overlaps a live (active) event — e.g. because another event was dropped on
   top of it while it was deactivated — activation is refused with a clear
   message instead of silently merging the two. */
function toggleEventActive(){
  const ctx = window.__eventActionCtx; if(!ctx) return;
  const ev = DB.events.find(x=>x.id===ctx.eventId); if(!ev) return;
  if(lpEventActive(ev)){
    const undo=lpCaptureEventUndo(ev); // v24.21 — a status change is one step back too
    ev.active=false;
    window.__eventActionCtx=null;
    closeModal('eventActionModalBg');
    lpEventUndoRecord=undo;
    save();
    rescheduleAllEventReminders();
    renderCalendar();
    lpAnnounceEventChange(`💤 «${esc(ev.title)}» غیر فعال شد — در تقویم محو است`);
    return;
  }
  const conflict=lpCandidateConflicts({title:ev.title,days:eventDays(ev),startMin:eventStartMinutes(ev),endMin:eventEndMinutes(ev)},
    DB.events.filter(x=>x.id!==ev.id && lpEventActive(x)));
  if(conflict){
    toast(`⚠️ این زمان با «${esc(conflict.title)}» تداخل دارد؛ اول آن رویداد را جابه‌جا کن یا غیر فعال کن`);
    return;
  }
  const undo=lpCaptureEventUndo(ev);
  ev.active=true;
  window.__eventActionCtx=null;
  closeModal('eventActionModalBg');
  lpEventUndoRecord=undo;
  save();
  rescheduleAllEventReminders();
  renderCalendar();
  lpAnnounceEventChange(`✅ «${esc(ev.title)}» فعال شد — دوباره در تقویم دیده می‌شود`);
}

/* ============ v12.1 — EVENT/TASK COLORS, CATEGORIES & DRAG-AND-DROP ============ */
window.__eventCategoryId = null;  // category selected in the event modal
window.__eventColorPicked = null; // explicit event color (null = follow category/theme)
window.__editingEventDay = null;  // dayIdx when editing only one occurrence of a series
window.__taskColorPicked = null;  // explicit task color (null = follow category/auto)
window.__editingCatId = null;     // category being edited in the manager
window.__catColorPick = LP_COLOR_PALETTE[0];

/* --- shared color-swatch row (default option + palette + custom input) --- */
function lpColorRowHtml(selected, autoLabel){
  const autoSel = !selected;
  let html = autoLabel ? `<div class="lp-swatch lp-swatch-auto${autoSel?' sel':''}" data-c="" title="${esc(autoLabel)}">🎨</div>` : '';
  LP_COLOR_PALETTE.forEach(c=>{
    html += `<div class="lp-swatch${selected===c?' sel':''}" data-c="${c}" style="background:${c}" title="${c}"></div>`;
  });
  const customSel = selected && !LP_COLOR_PALETTE.includes(selected);
  const customVal = /^#[0-9a-fA-F]{6}$/.test(selected||'') ? selected : '#00e5ff';
  html += `<label class="lp-swatch lp-swatch-custom${customSel?' sel':''}" title="رنگ دلخواه"><span class="lp-swatch-custom-ic">🖌️</span><input type="color" value="${customVal}" aria-label="انتخاب رنگ دلخواه"></label>`;
  return html;
}
function wireColorRow(boxId, onPick){
  const box=document.getElementById(boxId); if(!box) return;
  box.querySelectorAll('.lp-swatch[data-c]').forEach(sw=>{
    sw.addEventListener('click', ()=>onPick(sw.dataset.c||null));
  });
  const inp=box.querySelector('.lp-swatch-custom input');
  if(inp) inp.addEventListener('input', ()=>onPick(inp.value));
}
function renderEventColorRow(){
  const box=document.getElementById('eColorRow'); if(!box) return;
  // Difficulty only colors the frame, so the body color picker stays available.
  const field=document.getElementById('eColorField');
  if(field) field.hidden=false;
  box.innerHTML=lpColorRowHtml(window.__eventColorPicked,'پیش‌فرض (رنگ دسته)');
  wireColorRow('eColorRow', hex=>{ window.__eventColorPicked=hex; renderEventColorRow(); });
}
function renderTaskColorRow(){
  const box=document.getElementById('tColorRow'); if(!box) return;
  box.innerHTML=lpColorRowHtml(window.__taskColorPicked,'خودکار (رنگ دسته)');
  wireColorRow('tColorRow', hex=>{ window.__taskColorPicked=hex; renderTaskColorRow(); });
}
function renderCatColorRow(){
  const box=document.getElementById('catColorRow'); if(!box) return;
  box.innerHTML=lpColorRowHtml(window.__catColorPick,null);
  wireColorRow('catColorRow', hex=>{ window.__catColorPick=hex||LP_COLOR_PALETTE[0]; renderCatColorRow(); });
}

/* --- category chips inside the event modal --- */
function refreshEventCatChips(){
  const box=document.getElementById('eCats'); if(!box) return;
  const cats=DB.categories||[];
  let html=cats.map(c=>`<div class="chip-opt lp-cat-chip${window.__eventCategoryId===c.id?' sel':''}" data-cid="${esc(c.id)}"><span class="lp-cat-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</div>`).join('');
  html+=`<div class="chip-opt" data-cid="__add__">➕ دسته جدید</div>`;
  box.innerHTML=html;
  box.querySelectorAll('.lp-cat-chip').forEach(ch=>{
    ch.addEventListener('click', ()=>{
      const id=ch.dataset.cid;
      window.__eventCategoryId = (window.__eventCategoryId===id) ? null : id;
      if(window.__eventCategoryId){
        // selecting a category makes the event follow that category's default color
        window.__eventColorPicked=null;
        const cat=categoryById(window.__eventCategoryId);
        if(cat) toast(`🎨 رنگ دسته «${cat.name}» برای این رویداد استفاده می‌شود`);
      }
      refreshEventCatChips();
      renderEventColorRow();
    });
  });
  const add=box.querySelector('[data-cid="__add__"]');
  if(add) add.addEventListener('click', ()=>openCatManager(true));
}

/* --- category manager modal --- */
function openCatManager(fromEventModal){
  window.__catManagerFromEvent=!!fromEventModal;
  window.__editingCatId=null;
  window.__catColorPick=LP_COLOR_PALETTE[0];
  const inp=document.getElementById('catNameInput'); if(inp) inp.value='';
  renderCatColorRow();
  renderCatManagerList();
  updateCatFormLabels();
  openModal('catManagerModalBg');
}
function closeCatManager(){
  closeModal('catManagerModalBg');
  refreshEventCatChips(); // keep event-modal chips fresh when it is open underneath
  renderCalendar();       // event colors may have changed
}
function lpCatEventCount(id){ return DB.events.filter(e=>e.cat===id).length; }
function renderCatManagerList(){
  const list=document.getElementById('catManagerList'); if(!list) return;
  const cats=DB.categories||[];
  if(!cats.length){
    list.innerHTML='<div class="lp-cat-empty">هنوز دسته‌ای نساخته‌ای. با فرم پایین، اولین دسته را با رنگ دلخواهش بساز — مثلاً «درس» با رنگ سبز.</div>';
    return;
  }
  list.innerHTML=cats.map(c=>`
    <div class="lp-cat-row">
      <span class="lp-cat-dot" style="background:${esc(c.color)}"></span>
      <span class="lp-cat-name">${esc(c.name)}</span>
      <span class="lp-cat-count">${lpCatEventCount(c.id)} رویداد</span>
      <button class="btn ghost sm" type="button" onclick="editCatFromManager('${esc(c.id)}')">✏️ ویرایش</button>
      <button class="btn ghost sm" type="button" onclick="deleteCatFromManager('${esc(c.id)}')">🗑️</button>
    </div>`).join('');
}
function updateCatFormLabels(){
  const editing=!!window.__editingCatId;
  const lbl=document.getElementById('catFormLabel'); if(lbl) lbl.textContent=editing?'ویرایش دسته':'دسته‌ی جدید';
  const btn=document.getElementById('catSaveBtn');
  if(btn){ btn.textContent=editing?'💾':'➕'; btn.title=editing?'ذخیره تغییرات':'افزودن دسته'; btn.setAttribute('aria-label', btn.title); }
}
function editCatFromManager(id){
  const c=categoryById(id); if(!c) return;
  window.__editingCatId=id;
  window.__catColorPick=c.color||LP_COLOR_PALETTE[0];
  const inp=document.getElementById('catNameInput'); if(inp) inp.value=c.name;
  renderCatColorRow();
  updateCatFormLabels();
}
function deleteCatFromManager(id){
  DB.categories=(DB.categories||[]).filter(c=>c.id!==id);
  if(window.__eventCategoryId===id) window.__eventCategoryId=null;
  if(window.__editingCatId===id){
    window.__editingCatId=null;
    updateCatFormLabels();
    const inp=document.getElementById('catNameInput'); if(inp) inp.value='';
  }
  save();
  renderCatManagerList();
  refreshEventCatChips();
  toast('🗑️ دسته حذف شد؛ رویدادها با رنگ خودشان می‌مانند');
}
function saveCategoryFromManager(){
  const name=document.getElementById('catNameInput').value.trim();
  if(!name){ toast('⚠️ اسم دسته رو بنویس'); return; }
  const color=/^#[0-9a-fA-F]{6}$/.test(window.__catColorPick||'')?window.__catColorPick:LP_COLOR_PALETTE[0];
  if(window.__editingCatId){
    const c=categoryById(window.__editingCatId);
    if(c){ c.name=name; c.color=color; }
    toast('✏️ دسته به‌روز شد');
  }else{
    if(categoryByName(name)){ toast('⚠️ دسته‌ای با این اسم از قبل هست'); return; }
    DB.categories.push({id:uid(),name,color});
    toast('🏷️ دسته جدید ساخته شد');
  }
  window.__editingCatId=null;
  const inp=document.getElementById('catNameInput'); if(inp) inp.value='';
  save();
  renderCatManagerList();
  refreshEventCatChips();
  updateCatFormLabels();
}

/* --- v24.22 — the rest block's one shared color (☕ above the calendar) --- */
window.__restColorPick=null;
function renderRestColorRow(){
  const box=document.getElementById('restColorRow'); if(!box) return;
  box.innerHTML=lpColorRowHtml(window.__restColorPick,null);
  wireColorRow('restColorRow', hex=>{ window.__restColorPick=hex||lpRestColor(); renderRestColorRow(); });
}
function openRestBlockSettings(){
  window.__restColorPick=lpRestColor();
  renderRestColorRow();
  openModal('restBlockModalBg');
}
function saveRestBlockColor(){
  const color=/^#[0-9a-fA-F]{6}$/.test(window.__restColorPick||'')?window.__restColorPick:lpRestColor();
  DB.restColor=color;
  closeModal('restBlockModalBg');
  save();       // persists …
  renderCalendar(); // … and repaints every rest block in the week at once
  toast('☕ رنگ بلوک استراحت ذخیره شد');
}

/* --- drag & drop: move an event to another day / time (touch + mouse) --- */
/* v17.1 — the planner day no longer ends at midnight: every column of the
   weekly grid is blocked out hour by hour from 06:00 up to 03:00 of the
   following morning (21 slots). Hours 24..26 on the axis are 00:00..02:00 of
   the next calendar day, so a "grid minute" (0 = midnight that opens the
   column) can legitimately run up to 1620. calNormalizeSlot() converts such a
   value back to the real {day, minute} pair that gets stored on the event. */
const CAL_START_HOUR=6, CAL_END_HOUR=27, CAL_PX_HOUR=52, CAL_SNAP_MIN=15;
const CAL_RESIZE_INTENT_PX=12; // ignore touch jitter; an intentional drag still moves one 15-minute step
/* v21.2 — an edge may never steal a move. The resize strips sit on top of a block
   that is also draggable, so a finger that landed a few pixels off used to change
   the event's time when the user meant to move it. How the gesture starts now
   decides what it is:
     • touch/pen — dragging off the edge (any direction, CAL_EDGE_MOVE_PX) picks
       the block up and MOVES it, exactly like the middle of the block does. Only
       holding the edge still for CAL_EDGE_ARM_MS arms the resize (a tick of
       vibration + the grip lights up); from then on the drag stretches it.
     • mouse — the grip is visible on hover and the pointer is precise, so the
       edge resizes as soon as it is dragged vertically; a clearly sideways first
       movement is handed over to the move instead. */
/* v21.8 — touch gestures arm fast: a short, light press is enough, so the block
   never feels "stuck" to the finger. Vertical touch scroll still wins when the
   finger moves before the arm delay. */
const CAL_HOLD_ARM_MS=170, CAL_DRAG_START_PX=6;
const CAL_EDGE_ARM_MS=200, CAL_EDGE_MOVE_PX=6, CAL_EDGE_SIDE_PX=6;
/* An undo offered in a toast stays valid only as long as that toast is on screen. */
const LP_UNDO_WINDOW_MS=8000;
const CAL_DAY_MIN=1440;
const CAL_SPAN_MIN=(CAL_END_HOUR-CAL_START_HOUR)*60;
/* The grid is drawn in layout px, but clientX/Y and the fixed drag preview
   live in viewport px. Measure the rendered column rather than assuming the
   browser applied a particular zoom or multiplying by the font setting. */
function lpCalScale(rect){
  return rect.height / ((CAL_END_HOUR-CAL_START_HOUR)*CAL_PX_HOUR) || 1;
}
/* Count pointer travel and real page scroll from the grab point. Reading the
   grid's top each frame would also count the view's entrance animation, enough
   to shift a sideways drag by a whole 15-minute step. */
function lpCalDeltaY(g){
  return (g.lastY-g.startY + window.scrollY-g.startScrollY)/g.scale;
}
/* v24.5 — how much room an event name gets inside its block. Both numbers are
   mirrored in css/app.css (`.ev-block .ev-title` line-height / padding), so the
   line count renderCalendar() writes into `--ev-lines` is exactly what fits. */
const LP_EV_TITLE_LINE=13, LP_EV_TITLE_PAD=9;
/* 25:30 on the grid is really 01:30 of the next day — show it as such. */
function calClockLabel(min){ return formatTimeMinutes(((Math.round(min)%CAL_DAY_MIN)+CAL_DAY_MIN)%CAL_DAY_MIN); }
function calHourLabel(h){ return String(((h%24)+24)%24).padStart(2,'0')+':00'; }
function calNormalizeSlot(dayIdx,min){
  let d=dayIdx, m=min;
  while(m>=CAL_DAY_MIN){ m-=CAL_DAY_MIN; d=(d+1)%7; }
  while(m<0){ m+=CAL_DAY_MIN; d=(d+6)%7; }
  return {day:((d%7)+7)%7, min:m};
}
function calendarHeaderDate(iso){
  const parts=String(iso||'').split('-').map(Number);
  if(parts.length!==3||parts.some(n=>!Number.isFinite(n)))return '';
  return new Date(parts[0],parts[1]-1,parts[2],12).toLocaleDateString('fa-IR',{day:'numeric',month:'short'});
}
function updateCalendarNowMarker(now=new Date()){
  const grid=document.getElementById('weekGrid');
  if(!grid)return null;
  const today=(now.getDay()+1)%7;
  const nightTail=now.getHours()<CAL_START_HOUR;
  const activeDay=nightTail?(today+6)%7:today;
  const activeHour=nightTail?now.getHours()+24:now.getHours();
  const gridMinute=activeHour*60+now.getMinutes()+now.getSeconds()/60+now.getMilliseconds()/60000;
  const position=((gridMinute-CAL_START_HOUR*60)/60)*CAL_PX_HOUR;
  const visible=gridMinute>=CAL_START_HOUR*60&&gridMinute<CAL_END_HOUR*60;
  const timeLabel=formatTimeMinutes(now.getHours()*60+now.getMinutes());
  const rows=grid.querySelectorAll('.lp-cal-time-row');
  rows.forEach((row,i)=>row.classList.toggle('current-hour',CAL_START_HOUR+i===activeHour));
  const columns=grid.querySelectorAll('.lp-cal-day');
  columns.forEach((col,day)=>col.querySelectorAll('.lp-cal-hour').forEach((slot,i)=>{
    slot.classList.toggle('current-hour',day===activeDay&&CAL_START_HOUR+i===activeHour);
  }));

  let line=grid.querySelector('.lp-cal-now-line');
  let label=grid.querySelector('.lp-cal-now-label');
  if(!visible||!columns[activeDay]){
    line?.remove();
    label?.remove();
    return {day:activeDay,hour:activeHour,minute:gridMinute,position,visible:false,time:timeLabel};
  }
  const column=columns[activeDay];
  if(!line){
    line=document.createElement('div');
    line.className='lp-cal-now-line';
    line.setAttribute('aria-hidden','true');
  }
  if(line.parentElement!==column)column.appendChild(line);
  line.style.top=position.toFixed(3)+'px';
  line.dataset.time=timeLabel;
  line.title=timeLabel;

  const timeCol=grid.querySelector('.lp-cal-time-col');
  if(timeCol){
    if(!label){
      label=document.createElement('div');
      label.className='lp-cal-now-label';
      label.setAttribute('aria-hidden','true');
    }
    if(label.parentElement!==timeCol)timeCol.appendChild(label);
    label.style.top=position.toFixed(3)+'px';
    label.textContent=timeLabel;
  }
  return {day:activeDay,hour:activeHour,minute:gridMinute,position,visible:true,time:timeLabel};
}
/* Treat events already drawn in the tapped calendar column as booked ranges.
   Placements are used instead of the stored clock fields so overnight events
   occupy the same night-tail minutes the user sees on the grid.
   v24.13 — `activeOnly` drops deactivated events: a faded block no longer
   reserves time, so quick-add and the gap-fit system never see it. */
function calEventIntervalsInColumn(dayIdx, excludeId=null, activeOnly=false){
  const intervals=[];
  (DB.events||[]).forEach(ev=>{
    if(excludeId && ev.id===excludeId) return; // the block being dragged does not block itself
    if(activeOnly && !lpEventActive(ev)) return;
    calEventPlacements(ev).forEach(p=>{
      if(p.col===dayIdx&&p.to>p.from) intervals.push({start:p.from,end:p.to});
    });
  });
  intervals.sort((a,b)=>a.start-b.start||a.end-b.end);
  const merged=[];
  intervals.forEach(interval=>{
    const last=merged[merged.length-1];
    if(last&&interval.start<=last.end) last.end=Math.max(last.end,interval.end);
    else merged.push({start:interval.start,end:interval.end});
  });
  return merged;
}
/* A tap always targets the beginning of its hour. If that point is occupied,
   advance to the first free minute; size the event to fit the gap before the
   next block (up to the normal one-hour quick-add default). */
function calQuickAddWindow(dayIdx,gridHour){
  const day=Number(dayIdx), hour=Number(gridHour);
  if(!Number.isInteger(day)||day<0||day>6||!Number.isInteger(hour)||hour<CAL_START_HOUR||hour>=CAL_END_HOUR)return null;
  const intervals=calEventIntervalsInColumn(day,null,true);
  let start=hour*60, i=0;
  while(i<intervals.length&&intervals[i].end<=start)i++;
  while(i<intervals.length&&intervals[i].start<=start){
    start=Math.max(start,intervals[i].end);
    i++;
  }
  const gridEnd=CAL_END_HOUR*60;
  if(start>=gridEnd)return null;
  const nextBlockStart=i<intervals.length?intervals[i].start:gridEnd;
  const available=nextBlockStart-start;
  if(available<=0)return null;
  const duration=Math.min(60,available);
  const end=start+duration;
  return {
    startGrid:start,
    endGrid:end,
    duration,
    start:calNormalizeSlot(day,start),
    end:calNormalizeSlot(day,end)
  };
}
function openCalendarSlot(dayIdx,gridHour,clientY,slotEl){
  // clientY is intentionally ignored: tapping anywhere in an hour starts at
  // that hour's first free minute, not at the quarter under the finger.
  const addWindow=calQuickAddWindow(dayIdx,gridHour);
  if(!addWindow){ toast('⚠️ این ساعت زمان خالی ندارد'); return; }
  openEventModal();
  document.querySelectorAll('#eDays .chip-opt').forEach(chip=>chip.classList.toggle('sel',Number(chip.dataset.v)===addWindow.start.day));
  document.getElementById('eHourStart').value=formatTimeMinutes(addWindow.start.min);
  document.getElementById('eHourEnd').value=formatTimeMinutes(addWindow.end.min);
  /* v21 — no focus(): the event sheet opens with the keyboard closed, so the
     form is never half covered before the user starts typing (js/v21.js). */
}
/* v21.8 — one rAF-driven easeOutCubic scroll instead of nested/blocking
   scrollIntoView calls. Cancels itself when a newer scroll starts. */
let lpCalScrollAnim=0;
function lpCancelCalScroll(){
  if(lpCalScrollAnim) cancelAnimationFrame(lpCalScrollAnim);
  lpCalScrollAnim=0;
}
function lpSmoothScrollToY(targetY, duration=480){
  lpCancelCalScroll();
  const doc=document.documentElement;
  const maxY=Math.max(0,(doc.scrollHeight||targetY)-window.innerHeight);
  const to=Math.max(0,Math.min(targetY,maxY));
  const from=window.scrollY||doc.scrollTop||0;
  const reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(reduce||Math.abs(to-from)<2){ window.scrollTo(0,to); lpCalScrollAnim=0; return; }
  const t0=performance.now();
  const step=(t)=>{
    const p=Math.min(1,(t-t0)/duration);
    const e=1-Math.pow(1-p,3); // easeOutCubic
    window.scrollTo(0,from+(to-from)*e);
    if(p<1) lpCalScrollAnim=requestAnimationFrame(step); else lpCalScrollAnim=0;
  };
  lpCalScrollAnim=requestAnimationFrame(step);
}
function scrollCalendarToNow(){
  if(!viewActive('calendar')){
    showView('calendar');
    setTimeout(scrollCalendarToNow,60);
    return;
  }
  updateCalendarNowMarker();
  const line=document.querySelector('#weekGrid .lp-cal-now-line');
  if(line){
    const r=line.getBoundingClientRect();
    // a little above center, so the hours around "now" stay in context
    lpSmoothScrollToY(window.scrollY+r.top-window.innerHeight*0.38);
    return;
  }
  const wrap=document.querySelector('#weekGrid .lp-cal-wrap');
  if(wrap) lpSmoothScrollToY(window.scrollY+wrap.getBoundingClientRect().top-12);
}
/* Where an event shows up on the grid. A block lands in its own column, and
   anything that happens before 06:00 is drawn in the night tail of the
   PREVIOUS column — that tail is the same stretch of real time. */
function calEventPlacements(e){
  const out=[];
  const s=eventStartMinutes(e), en=eventEndMinutes(e);
  if(!Number.isFinite(s)||!Number.isFinite(en)||en<=s) return out;
  const lo=CAL_START_HOUR*60, hi=CAL_END_HOUR*60;
  eventDays(e).forEach(day=>{
    [[day,0],[(day+6)%7,CAL_DAY_MIN]].forEach(([col,shift])=>{
      const from=Math.max(s+shift,lo), to=Math.min(en+shift,hi);
      if(to>from) out.push({col:((col%7)+7)%7, day, from, to, shift});
    });
  });
  return out;
}
const lpDragState={ drag:null, resize:null, edgeGrab:null, hold:null, suppressClickUntil:0 };
/* ============ v24.5 — «جا شدن» : DROP INTO THE GAP BETWEEN TWO EVENTS ======
   Dropping a block into a hole that is shorter than the block used to be a
   straight collision — the move was refused (or turned into a swap), even
   though the hole was obviously where the finger was. Now the free stretch of
   the target column under the pointer IS the drop target:

     • the block shrinks to the height of the hole if it is too tall for it,
     • and slides back inside when it only overhangs the hole's end,
     • never below the usual 15-minute step.

   The pointer landing straight on top of another block is untouched: that is
   still the familiar swap / «تداخل» answer, because there the user is aiming
   at an event, not at the space around it. */
function lpFreeGapAt(dayIdx, gridStart, eventId){
  const lo=CAL_START_HOUR*60, hi=CAL_END_HOUR*60;
  let gapStart=lo, gapEnd=hi;
  // v24.13 — deactivated events are not obstacles: the gap only sees live blocks
  const intervals=calEventIntervalsInColumn(dayIdx, eventId, true);
  for(const it of intervals){
    if(it.end<=gridStart){ gapStart=Math.max(gapStart,it.end); continue; }
    if(it.start>=gridStart){ gapEnd=Math.min(gapEnd,it.start); break; }
    return null;                          // the pointer is inside a booked block
  }
  return gapEnd>gapStart ? {start:gapStart, end:gapEnd} : null;
}
/* v24.13 — the faded block under a pointer minute (for the drag ghost) and the
   faded block a drop range overlaps (for the drop itself). Deactivated events
   count for nothing anywhere else, but a deliberate drop onto the faded block
   still stacks onto its exact start. */
function lpInactivePlacementAt(dayIdx, gridMinute){
  let best=null;
  (DB.events||[]).forEach(ev=>{
    if(lpEventActive(ev)) return;
    calEventPlacements(ev).forEach(p=>{
      if(p.col!==dayIdx) return;
      if(gridMinute>=p.from && gridMinute<p.to && (!best || p.from<best.placement.from)) best={ev,placement:p};
    });
  });
  return best;
}
function lpInactiveOverlapAt(dayIdx, gridStart, gridEnd){
  let best=null;
  (DB.events||[]).forEach(ev=>{
    if(lpEventActive(ev)) return;
    calEventPlacements(ev).forEach(p=>{
      if(p.col!==dayIdx) return;
      if(gridStart<p.to && p.from<gridEnd && (!best || p.from<best.placement.from)) best={ev,placement:p};
    });
  });
  return best;
}
/* v24.13 — the fit-into-gap system only turns on for a REAL hole BETWEEN TWO
   events: the gap must be bounded by a live block on both sides and the
   pointer must sit at the gap's start or inside it. Dropping at the start
   edge of a block (a move/swap) or into the open stretch at the top/bottom of
   the column is a plain drop — the block keeps its own size and lands where
   the finger put it, exactly like before v24.5. */
function lpFitEventInGap(dayIdx, gridStart, duration, eventId){
  const gap=lpFreeGapAt(dayIdx,gridStart,eventId);
  if(!gap) return null;
  if(gap.start<=CAL_START_HOUR*60 || gap.end>=CAL_END_HOUR*60) return null; // not between two events
  if(gridStart>=gap.end) return null;     // at the next block's start edge → swap, don't fit
  const room=gap.end-gap.start;
  if(room<CAL_SNAP_MIN) return null;      // no usable hole — leave the old behaviour
  const dur=Math.min(Math.max(CAL_SNAP_MIN,duration),room);
  const start=Math.max(gap.start, Math.min(gridStart, gap.end-dur));
  return {start, duration:dur, end:start+dur,
    gapStart:gap.start, gapEnd:gap.end,
    shrunk:dur<duration, moved:start!==gridStart};
}
function lpCandidateConflicts(candidate,events){
  const cSeg=eventSegments(candidate);
  for(const other of events){
    if(!lpEventActive(other))continue; // v24.13 — a deactivated event counts for nothing
    for(const b of eventSegments(other)){
      for(const a of cSeg){
        if(a.day===b.day && a.start<b.end && b.start<a.end) return other;
      }
    }
  }
  return null;
}
function lpCalColumns(){ return [...document.querySelectorAll('#weekGrid .lp-cal-day')]; }
function lpBlockScroll(e){ if(lpDragState.drag||lpDragState.resize) e.preventDefault(); }
/* True even during the short hold: a render or another pointer should not
   replace the pressed block before we have decided what the gesture is. */
function lpGestureBusy(){ return !!(lpDragState.drag||lpDragState.resize||lpDragState.edgeGrab||lpDragState.hold); }
/* Each phase follows just the pointer that started it. Return a teardown so
   release, Escape, focus loss and changing phases all remove the listeners. */
function lpDragBindPointer(id, move, end, cancel){
  const onMove=e=>{ if(e.pointerId===id) move(e); };
  const onEnd=e=>{ if(e.pointerId===id) end(); };
  const onCancel=e=>{ if(e.pointerId===id) cancel(); };
  document.addEventListener('pointermove',onMove,{passive:true});
  document.addEventListener('pointerup',onEnd);
  document.addEventListener('pointercancel',onCancel);
  window.addEventListener('blur',cancel);
  return ()=>{
    document.removeEventListener('pointermove',onMove);
    document.removeEventListener('pointerup',onEnd);
    document.removeEventListener('pointercancel',onCancel);
    window.removeEventListener('blur',cancel);
  };
}
function attachEventDrag(el, ev, dayIdx, shift){
  el.addEventListener('pointerdown', e=>{
    if(e.target?.closest?.('.ev-resize-handle')) return; // the edge runs its own gesture (lpBeginEdgeGrab)
    if(lpGestureBusy() || e.button!==0) return;
    lpCancelCalScroll();
    const lift=firstMove=>{
      cleanup();
      lpBeginDrag(e, el, ev, dayIdx, shift, firstMove);
    };
    const move=m=>{
      const dx=m.clientX-e.clientX, dy=m.clientY-e.clientY;
      if(Math.max(Math.abs(dx),Math.abs(dy))<=CAL_DRAG_START_PX) return;
      // A mouse drag or a sideways/diagonal touch picks up the event.
      // A vertical touch before the hold delay keeps scrolling the page.
      const sideways=Math.abs(dx)>=CAL_DRAG_START_PX && Math.abs(dx)*1.2>=Math.abs(dy);
      if(e.pointerType==='mouse' || sideways) lift(m);
      else cleanup();
    };
    const cleanup=()=>{
      clearTimeout(timer);
      detach();
      lpDragState.hold=null;
    };
    const timer=setTimeout(lift,CAL_HOLD_ARM_MS);
    const detach=lpDragBindPointer(e.pointerId,move,cleanup,cleanup);
    lpDragState.hold=cleanup;
  });
}
function lpBeginDrag(e, el, ev, dayIdx, shift, firstMove){
  shift=Number(shift)||0;
  const daysWrap=el.closest('.lp-cal-days');
  if(!daysWrap) return;
  try{ if(navigator.vibrate) navigator.vibrate(12); }catch(_){}
  // Anchor to the original press, not the move that crossed the drag threshold.
  const rect=el.getBoundingClientRect();
  const scale=lpCalScale(daysWrap.getBoundingClientRect());
  const w=rect.width/scale, h=rect.height/scale;
  const originCol=Number(el.parentElement.dataset.day);
  const originStart=Math.max(CAL_START_HOUR*60,eventStartMinutes(ev)+shift);
  const clone=el.cloneNode(true);
  clone.classList.add('lp-drag-clone');
  clone.classList.remove('lp-dragging-src');
  clone.tabIndex=-1;
  clone.setAttribute('aria-hidden','true');
  clone.style.top='0px';
  clone.style.width=w+'px';
  clone.style.height=h+'px';
  document.body.appendChild(clone);
  el.classList.add('lp-dragging-src');
  const ghost=document.createElement('div');
  ghost.className='ev-ghost lp-ghost-off';
  const ghostLabel=document.createElement('span');
  ghostLabel.className='ev-ghost-time';
  ghost.appendChild(ghostLabel);
  const d={ evRef:ev, el, clone, ghost, ghostLabel, w, h, dayIdx, originCol, originStart,
    grabX:e.clientX-rect.left, grabY:e.clientY-rect.top,
    startX:e.clientX, startY:e.clientY, startScrollY:window.scrollY, scale,
    curDay:originCol, curStart:originStart,
    moved:false, lastX:e.clientX, lastY:e.clientY, raf:0, firstFrame:true,
    daysWrap, cols:[], colRects:[], vw:window.innerWidth,
    dur:Math.max(15, eventEndMinutes(ev)-eventStartMinutes(ev)),
    lastCol:null, dropCol:-1, ghostLabelTxt:'', fitCache:null, ghostFit:false };
  lpDragState.drag=d;
  lpPrepareChainGhosts(d); // v24.21 — a linked run travels as one
  d.cleanup=lpDragBindPointer(e.pointerId,lpQueueDragMove,lpDragEnd,lpDragCancel);
  lpRefreshDragGeom(d);
  document.addEventListener('touchmove', lpBlockScroll, {passive:false});
  lpDragMove(firstMove||e);
  lpAutoscrollStep(d);
}
/* ============ v24.21 — DRAGGING A LINKED RUN AS ONE ============
   Besides the ghost of the block under the finger, one dashed preview ghost
   per partner is created up front. The run never changes shape while it is
   dragged, so every partner keeps a FIXED vertical offset from the main
   ghost: what you see while the finger is down is exactly what lands. The
   same offsets tell the drop how far the run reaches above and below the
   anchor, so the ghost can never be parked somewhere the rest of the run
   would not fit either. */
function lpPrepareChainGhosts(d){
  d.chainGhosts=[]; d.chainLen=1; d.chainAbove=0; d.chainBelow=0;
  const ev=d.evRef;
  if(!ev||!ev.chainId) return;
  const members=lpChainMembers(ev);
  if(!members.length) return;
  d.chainLen=members.length+1;
  const anchor=calEventPlacements(ev).find(p=>p.col===d.originCol);
  const anchorFrom=anchor?anchor.from:d.originStart;
  const anchorTo=anchor?anchor.to:d.originStart+d.dur;
  members.forEach(m=>{
    const p=calEventPlacements(m).find(q=>q.col===d.originCol);
    if(!p) return;
    d.chainAbove=Math.max(d.chainAbove, anchorFrom-p.from);
    d.chainBelow=Math.max(d.chainBelow, p.to-anchorTo);
    const g=document.createElement('div');
    g.className='ev-ghost lp-ghost-off';
    g.setAttribute('aria-hidden','true');
    d.chainGhosts.push({el:g, off:(p.from-anchorFrom)/60*CAL_PX_HOUR,
      h:Math.max(10,(p.to-p.from)/60*CAL_PX_HOUR-2)});
  });
}
/* Keep the partner previews glued to the main ghost: same column, same top
   plus their own offset, hidden whenever they would fall outside the drawn
   grid (06:00–03:00) or whenever the main ghost itself is hidden. */
function lpSyncChainGhosts(d, show){
  const gs=d.chainGhosts;
  if(!gs||!gs.length) return;
  const parent=d.ghost.parentElement;
  const hi=(CAL_END_HOUR-CAL_START_HOUR)*CAL_PX_HOUR;
  if(!show||d.dropCol<0||!parent){ gs.forEach(g=>g.el.classList.add('lp-ghost-off')); return; }
  const base=parseFloat(d.ghost.style.top)||0;
  gs.forEach(g=>{
    if(g.el.parentElement!==parent) parent.appendChild(g.el);
    const top=base+g.off;
    g.el.style.top=top+'px';
    g.el.style.height=g.h+'px';
    g.el.classList.toggle('lp-ghost-off', top<-1 || top+g.h>hi+1);
  });
}
/* v21.9 — snapshot the column geometry once per drag. Column x-ranges never
   change while a finger is down (only a rotation/resize can move them), so the
   per-frame hit test reads plain numbers instead of forcing 14 synchronous
   layouts. lpDragMove re-snapshots when the viewport width changes. */
function lpRefreshDragGeom(d){
  if(!d||!d.daysWrap) return;
  d.cols=lpCalColumns();
  d.colRects=d.cols.map(col=>{ const r=col.getBoundingClientRect(); return {left:r.left,right:r.right,width:r.width}; });
  d.vw=window.innerWidth;
}
/* Which day column sits under x? Cached rects only — no layout reads. On the
   1px borders between columns the nearest column wins (so crossing days never
   flickers to "no target"). Near an outside edge the nearest column wins;
   further away keep the last valid column. */
function lpColumnAtX(d,x){
  const rs=d.colRects;
  if(!rs.length) return null;
  for(let i=0;i<rs.length;i++){ if(x>=rs[i].left && x<rs[i].right) return i; }
  // In RTL the first column is the rightmost one. Test distance to the
  // nearest physical edge without assuming which way the columns run.
  let best=d.lastCol??null, bd=rs[0].width*0.6;
  rs.forEach((r,i)=>{ const dd=Math.max(r.left-x,x-r.right); if(dd<=bd){ bd=dd; best=i; } });
  return best;
}
/* v21.8 — pointer events can fire several times per frame. Coalesce them into
   one lpDragMove per animation frame (the first move stays synchronous, so a
   tap-drag reacts instantly and headless tests see the preview immediately). */
function lpQueueDragMove(e){
  const d=lpDragState.drag; if(!d) return;
  if(e&&typeof e.clientX==='number'){ d.lastX=e.clientX; d.lastY=e.clientY; }
  if(d.raf) return;
  if(d.firstFrame){ d.firstFrame=false; lpDragMove({}); return; }
  d.raf=requestAnimationFrame(()=>{ d.raf=0; if(lpDragState.drag===d) lpDragMove({}); });
}
/* Edge-zone auto scroll while dragging/resizing. Speed ramps with how deep the
   pointer is inside the zone, instead of jumping a fixed 16px every frame. */
function lpEdgeScrollDelta(lastY, zone, maxPx){
  const vh=window.innerHeight||document.documentElement.clientHeight||0;
  if(!vh||typeof lastY!=='number') return 0;
  if(lastY<zone) return -Math.round(maxPx*Math.max(0,1-lastY/zone));
  if(lastY>vh-zone) return Math.round(maxPx*Math.max(0,1-(vh-lastY)/zone));
  return 0;
}
function lpDragMove(e){
  const d=lpDragState.drag; if(!d) return;
  if(!d.daysWrap){ lpDragCancel(); return; }
  if(typeof e.clientX==='number'){ d.lastX=e.clientX; d.lastY=e.clientY; }
  if(d.vw!==window.innerWidth) lpRefreshDragGeom(d); // rotation / split-screen
  const tx=d.lastX-d.grabX, ty=d.lastY-d.grabY;
  d.clone.style.transform=`translate3d(${tx}px,${ty}px,0) scale(${d.scale})`;
  const target=lpColumnAtX(d,d.lastX);
  const raw=d.originStart+lpCalDeltaY(d)/CAL_PX_HOUR*60;
  /* v24.21 — a linked run is rigid: the ghost may not be parked where the
     partners would fall off the top or bottom of the grid. chainAbove /
     chainBelow are how far the run reaches past the block under the finger. */
  const maxStart=CAL_END_HOUR*60 - Math.min(d.dur,CAL_SPAN_MIN) - (d.chainBelow||0);
  // A hold or a sideways move must not round a hand-entered time (e.g. 10:07).
  const min=Math.abs(raw-d.originStart)<CAL_SNAP_MIN/2 ? d.originStart
    : Math.max(CAL_START_HOUR*60 + (d.chainAbove||0), Math.min(maxStart, Math.round(raw/CAL_SNAP_MIN)*CAL_SNAP_MIN));
  const atOrigin=target===d.originCol && min===d.originStart;
  d.curDay=target;
  const chained=d.chainLen>1; // v24.21 — no fit, no stack: a run moves whole
  /* v24.5 — the ghost previews the same «fit into the gap» the drop applies, so
     the block is already the size and position it will land in. Cached per
     snapped slot: crossing the grid costs a few comparisons, not a DB scan.
     v24.13 — when the pointer sits on a FADED block, the drop will snap onto
     its exact start, so the ghost shows that same snapped position. */
  const fitKey=`${target}:${min}`;
  if(!d.fitCache||d.fitCache.key!==fitKey){
    const check=target!=null && !atOrigin && !chained;
    d.fitCache={key:fitKey, inactiveHit:check?lpInactivePlacementAt(target,min):null,
      value:check?lpFitEventInGap(target,min,d.dur,d.evRef.id):null};
  }
  const fit=d.fitCache.value;
  const faded=d.fitCache.inactiveHit;
  const shownStart=faded?faded.placement.from:(fit?fit.start:min);
  const shownDur=faded?d.dur:(fit?fit.duration:Math.min(d.dur,CAL_SPAN_MIN));
  d.curStart=shownStart;
  if(Math.abs(d.lastX-d.startX)>=CAL_DRAG_START_PX || Math.abs(d.lastY-d.startY)>=CAL_DRAG_START_PX) d.moved=true;
  if(target==null){
    // hide instead of remove/append: re-entering the grid must not rebuild it
    d.ghost.classList.add('lp-ghost-off');
    lpSyncChainGhosts(d,false); // v24.21 — the partners hide with it
    if(d.dropCol!==-1){ d.cols[d.dropCol]?.classList.remove('lp-drop-target'); d.dropCol=-1; }
    return;
  }
  d.lastCol=target;
  d.ghost.classList.remove('lp-ghost-off');
  // the highlight moves only when the column actually changes — no more
  // class toggling on all seven columns every single frame
  if(d.dropCol!==target){
    if(d.dropCol!==-1) d.cols[d.dropCol]?.classList.remove('lp-drop-target');
    d.cols[target]?.classList.add('lp-drop-target');
    d.cols[target]?.appendChild(d.ghost);
    d.dropCol=target;
  }
  const shrunk=!!(fit&&fit.shrunk);
  if(d.ghostFit!==shrunk){
    d.ghostFit=shrunk;
    d.ghost.classList.toggle('ev-ghost-fit',shrunk);
  }
  const slot=calNormalizeSlot(target,shownStart);
  const label=shrunk
    ? `${dayNames[slot.day]} · ${calClockLabel(shownStart)} تا ${calClockLabel(shownStart+shownDur)}`
    : `${dayNames[slot.day]} · ${calClockLabel(shownStart)}`;
  if(d.ghostLabelTxt!==label){ // innerHTML was rebuilt on every crossing before
    d.ghostLabelTxt=label;
    d.ghostLabel.textContent=label;
    d.ghost.classList.toggle('ev-ghost-night', shownStart>=CAL_DAY_MIN);
  }
  if(String(shownStart)!==d.ghost.dataset.min || String(target)!==d.ghost.dataset.day){
    d.ghost.dataset.day=String(target);
    d.ghost.dataset.min=String(shownStart);
    d.ghost.style.top=((shownStart-CAL_START_HOUR*60)/60*CAL_PX_HOUR)+'px';
    d.ghost.style.height=(atOrigin?d.h:Math.max(10, shownDur/60*CAL_PX_HOUR-2))+'px';
  }
  lpSyncChainGhosts(d,true); // v24.21 — the run previews as a whole
}
function lpAutoscrollStep(d){
  if(lpDragState.drag!==d) return;
  const delta=lpEdgeScrollDelta(d.lastY,96,24);
  if(d.moved && delta){ window.scrollBy(0,delta); lpDragMove({}); }
  requestAnimationFrame(()=>lpAutoscrollStep(d));
}
function lpDragCleanup(keepClone=false){
  const d=lpDragState.drag;
  document.removeEventListener('touchmove', lpBlockScroll);
  if(d){
    d.cleanup();
    if(d.raf) cancelAnimationFrame(d.raf);
    if(!keepClone) d.clone.remove();
    d.ghost.remove();
    (d.chainGhosts||[]).forEach(g=>g.el.remove()); // v24.21 — partner previews
    d.el.classList.remove('lp-dragging-src');
    if(d.dropCol>=0) d.cols[d.dropCol]?.classList.remove('lp-drop-target');
    document.querySelectorAll('#weekGrid .lp-cal-day.lp-drop-target').forEach(c=>c.classList.remove('lp-drop-target'));
  }
  lpDragState.drag=null;
}
function lpDragCancel(){
  lpDragCleanup();
  renderCalendar();
}
function lpDragEnd(){
  const d=lpDragState.drag;
  if(!d){ lpDragCleanup(); return; }
  // A quick release can precede the final queued frame. Measure the actual
  // snapped target, not an intermediate frame of the ghost's CSS transition.
  if(d.raf){ cancelAnimationFrame(d.raf); d.raf=0; lpDragMove({}); }
  d.ghost.style.transition='none';
  const land=d.moved && d.curDay!=null && d.ghost.isConnected;
  const destination=land ? d.ghost.getBoundingClientRect() : null;
  lpDragCleanup(land);
  lpDragState.suppressClickUntil=Date.now()+600; // a lifted block is not a tap
  if(!land) return;
  // Like the lift, the landing is absolute from the viewport's top-left.
  requestAnimationFrame(()=>{
    d.clone.classList.add('lp-drag-landing');
    d.clone.style.transform=`translate3d(${destination.left}px,${destination.top}px,0) scale(${destination.width/d.w},${destination.height/d.h})`;
    d.clone.style.opacity='0';
  });
  setTimeout(()=>d.clone.remove(),240);
  if(d.curDay!==d.originCol || d.curStart!==d.originStart) lpApplyEventDrag(d.evRef, d.dayIdx, d.curDay, d.curStart);
}
function lpRelocateEventOccurrence(ev,fromDay,toDay,startMin,endMin){
  const days=eventDays(ev);
  if(days.length>1){
    ev.days=days.filter(day=>day!==fromDay); delete ev.day;
    const copy={...JSON.parse(JSON.stringify(ev)),id:uid(),days:[toDay],startMin,endMin,
      startHour:Math.floor(startMin/60),endHour:Math.min(24,Math.floor(endMin/60))};
    delete copy.bite;
    delete copy.energy; // split occurrences no longer carry retired fields
    DB.events.push(copy); return copy;
  }
  ev.days=[toDay]; delete ev.day; ev.startMin=startMin; ev.endMin=endMin;
  ev.startHour=Math.floor(startMin/60); ev.endHour=Math.min(24,Math.floor(endMin/60));
  return ev;
}
/* v24.12 — stackOnId / stackMsg: when a block is dropped straight onto a
   DEACTIVATED event, the caller snaps the block onto the faded one's exact
   start and hands the move to the normal path with the faded event excluded
   from the collision check. stackMsg replaces the usual «moved» announcement. */
/* ============ v24.21 — MOVING A LINKED RUN ============
   A run is moved as ONE rigid piece: the anchor is translated by a number of
   minutes and every member is translated by the same amount, so the blocks
   stay exactly as end to end as they were. There is no fit-into-the-gap, no
   swap and no stack for a run — and if the translation would put any member
   off the drawn grid or on top of another block, the drop is REFUSED and
   nothing moves (the blocks flash red). A run that silently broke apart
   would be far worse than a drop that does nothing. */
function lpAbsToSlot(abs){
  const week=7*1440;
  const a=((abs%week)+week)%week;
  return {day:Math.floor(a/1440), min:a%1440};
}
function lpWritePlan(t){
  const m=t.m;
  m.days=[t.day]; delete m.day;
  m.startMin=t.min; m.endMin=t.min+t.dur;
  m.startHour=Math.floor(t.min/60);
  m.endHour=Math.min(24,Math.floor((t.min+t.dur)/60));
}
function lpApplyChainDrag(ev, toCol, newStart){
  const members=[ev].concat(lpChainMembers(ev));
  const dur=Math.max(15, eventEndMinutes(ev)-eventStartMinutes(ev));
  const requested=Math.max(CAL_START_HOUR*60, Math.min(CAL_END_HOUR*60-Math.min(dur,CAL_SPAN_MIN), newStart));
  const slot=calNormalizeSlot(toCol, requested);
  const delta=(slot.day*1440+slot.min) - lpAbsMinute(ev);
  if(delta===0){ renderCalendar(); return; } // dropped back where it was
  const plan=members.map(m=>{
    const d0=lpAbsMinute(m);
    const nd=lpAbsToSlot(d0+delta);
    return {m, day:nd.day, min:nd.min, dur:Math.max(15,eventEndMinutes(m)-eventStartMinutes(m))};
  });
  const ids=members.map(m=>m.id);
  const others=DB.events.filter(x=>x&&ids.indexOf(x.id)<0);
  /* Trial run first: write the plan, look at the world it creates, then put
     every field back exactly as it was. Only a clean world is committed. */
  const snap=members.map(m=>({m,
    hadDays:Array.isArray(m.days), days:Array.isArray(m.days)?m.days.slice():null,
    hadDay:Object.prototype.hasOwnProperty.call(m,'day'), day:m.day,
    s:m.startMin, e:m.endMin, sh:m.startHour, eh:m.endHour}));
  let problem=null;
  try{
    plan.forEach(lpWritePlan);
    for(const t of plan){ // (a) still drawn at all — nothing may fall into the 03:00–06:00 hole
      if(!calEventPlacements(t.m).length){ problem='grid'; break; }
    }
    if(!problem){ // (b) the members never overlap each other
      outer: for(let i=0;i<plan.length;i++){
        for(let j=i+1;j<plan.length;j++){
          for(const a of calEventPlacements(plan[i].m)){
            for(const b of calEventPlacements(plan[j].m)){
              if(a.col===b.col&&a.from<b.to&&b.from<a.to){ problem='self'; break outer; }
            }
          }
        }
      }
    }
    if(!problem){ // (c) never on top of a live block
      for(const t of plan){
        if(lpCandidateConflicts({title:t.m.title,days:[t.day],startMin:t.min,endMin:t.min+t.dur},others)){ problem='live'; break; }
      }
    }
    if(!problem){ // (d) never on top of a faded block either
      for(const t of plan){
        for(const pl of calEventPlacements(t.m)){
          const hit=lpInactiveOverlapAt(pl.col,pl.from,pl.to);
          if(hit&&ids.indexOf(hit.ev.id)<0){ problem='faded'; break; }
        }
        if(problem) break;
      }
    }
  }finally{
    snap.forEach(s=>{
      if(s.hadDays) s.m.days=s.days; else delete s.m.days;
      if(s.hadDay) s.m.day=s.day; else delete s.m.day;
      s.m.startMin=s.s; s.m.endMin=s.e; s.m.startHour=s.sh; s.m.endHour=s.eh;
    });
  }
  if(problem){ lpRefuseDrop(ids); return; }
  const undo=lpCaptureEventUndo(ev); // before the plan is written for real
  if(undo) undo.affected=members.filter(m=>m!==ev).map(m=>({id:m.id,before:JSON.parse(JSON.stringify(m))}));
  plan.forEach(lpWritePlan);
  lpEventUndoRecord=undo;
  save(); rescheduleAllEventReminders(); renderCalendar();
  const first=plan[0];
  lpAnnounceEventChange(`🔗 «${esc(ev.title)}» با ${toFaDigits(members.length-1)} بلوک متصلش جابه‌جا شد — ${calClockLabel(first.min)} تا ${calClockLabel(first.min+first.dur)}`);
}
function lpApplyEventDrag(evRef, fromDay, toCol, newStart, stackOnId, stackMsg){
  const ev=DB.events.find(x=>x.id===evRef.id)||evRef;
  /* v24.21 — a linked run never swaps, shrinks or stacks: it is handed to
     lpApplyChainDrag, which moves all of it or none of it. */
  if(!stackOnId && ev.chainId && eventDays(ev).length===1 && lpChainMembers(ev).length){
    lpApplyChainDrag(ev, toCol, newStart);
    return;
  }
  const dur=Math.max(15, eventEndMinutes(ev)-eventStartMinutes(ev));
  const requested=Math.max(CAL_START_HOUR*60, Math.min(CAL_END_HOUR*60-Math.min(dur,CAL_SPAN_MIN), newStart));
  /* v24.5 — dropping into the free stretch between two blocks takes that whole
     stretch: the event shrinks to the hole and/or slides inside it. A drop that
     lands straight ON a block still falls through to the swap/refusal below.
     v24.13 — a stack-on-inactive drop skips the fit entirely so the block lands
     exactly on the faded one's start with its own size. */
  const fit=stackOnId?null:lpFitEventInGap(toCol, requested, dur, ev.id);
  const gridStart=fit?fit.start:requested;
  const duration=fit?fit.duration:dur;
  /* The grid column keeps running past midnight, so a drop at 25:00 of column
     "Saturday" is really 01:00 on Sunday. Store the real day + clock time. */
  const slot=calNormalizeSlot(toCol, gridStart);
  const toDay=slot.day, ns=slot.min;
  const ne=ns+duration;
  const days=eventDays(ev);
  const sameDay=(toDay===fromDay);
  const multiDay=days.length>1;
  if(sameDay && ns===eventStartMinutes(ev) && duration===dur){ return; } // dropped back on its own slot

  const candidate = (!sameDay && multiDay)
    ? {title:ev.title, days:[toDay], startMin:ns, endMin:ne}
    : {title:ev.title, days:(!sameDay?[toDay]:days), startMin:ns, endMin:ne};
  const others=DB.events.filter(x=>x.id!==ev.id&&x.id!==stackOnId);
  if(!sameDay && multiDay){
    const rem=days.filter(dd=>dd!==fromDay);
    if(rem.length) others.push({title:ev.title, days:rem, startMin:eventStartMinutes(ev), endMin:eventEndMinutes(ev)});
  }
  /* v24.13 — dropping a block onto a DEACTIVATED event is not a collision to
     swap. The block snaps onto the faded one's exact start and stacks above it,
     so the two go on top of each other fixed and clean. This is detected from
     the drop range itself (deactivated events no longer count as obstacles
     anywhere else), and it only fires when the snapped slot is free of LIVE
     events — otherwise the normal collision/swap path below takes over. */
  if(lpEventActive(ev) && !stackOnId){
    const inactiveHit=lpInactiveOverlapAt(toCol, gridStart, gridStart+duration);
    if(inactiveHit){
      const snapped=inactiveHit.placement.from;
      const stackSlot=calNormalizeSlot(toCol,snapped);
      const stackDur=Math.max(15,eventEndMinutes(ev)-eventStartMinutes(ev));
      const stackConflict=lpCandidateConflicts({title:ev.title,days:[stackSlot.day],startMin:stackSlot.min,endMin:stackSlot.min+stackDur},
        DB.events.filter(x=>x.id!==ev.id && x.id!==inactiveHit.ev.id));
      if(!stackConflict){
        lpApplyEventDrag(evRef,fromDay,toCol,snapped,inactiveHit.ev.id,
          `📌 «${esc(ev.title)}» دقیقاً روی رویداد غیرفعال «${esc(inactiveHit.ev.title)}» قرار گرفت`);
        /* the menu that opens is the one for the event that just landed,
           never a mix of it with the faded one under it */
        onEventBlockClick(evRef.id,stackSlot.day);
        return;
      }
    }
  }
  const conflict=lpCandidateConflicts(candidate,others);
  if(conflict){
    // A direct collision is a swap: the block under the pointer takes the exact
    // slot that the dragged occurrence just left. Both keep their own duration.
    // A repeated target is intentionally left alone: swapping one occurrence
    // must never silently rewrite the rest of its series.
    if(!conflict.id||eventDays(conflict).length!==1){
      toast(`⚠️ «${esc(conflict.title)}» تکرارشونده است؛ برای جابه‌جایی اول همان روز را جدا کن`);
      lpRefuseDrop([ev.id]);
      return;
    }
    /* v24.21 — a series dropped on a slot that clashes with one of its OTHER
       days must not swap: the swap would teleport that block onto this day.
       Refuse it (and flash) instead of rewriting a day the user never
       touched. */
    if(eventDays(conflict).indexOf(toDay)<0){
      toast(`⚠️ «${esc(conflict.title)}» در روز دیگری با این رویداد تداخل دارد`);
      lpRefuseDrop([ev.id]);
      return;
    }
    /* v24.21 — a swap may never yank ONE block out of a linked run: the run
       would silently fall apart behind the user's back. Refuse it (and flash
       both); the run itself moves as a whole, or it is unlinked first. */
    if(conflict.chainId&&lpChainMembers(conflict).length){
      toast(`⚠️ «${esc(conflict.title)}» به بلوک‌های متصل وصل است؛ اول خودِ آن‌ها را جابه‌جا کن یا جدا کن`);
      lpRefuseDrop([ev.id,conflict.id]);
      return;
    }
    const sourceStart=eventStartMinutes(ev);
    const conflictDuration=Math.max(15,eventEndMinutes(conflict)-eventStartMinutes(conflict));
    const displaced={title:conflict.title,days:[fromDay],startMin:sourceStart,endMin:sourceStart+conflictDuration};
    const unaffected=DB.events.filter(x=>x.id!==ev.id&&x.id!==conflict.id);
    const targetConflict=lpCandidateConflicts(candidate,unaffected);
    const secondConflict=lpCandidateConflicts(displaced,unaffected);
    const candidatesClash=lpCandidateConflicts(candidate,[displaced]);
    if(targetConflict||secondConflict||candidatesClash){
      const blocker=targetConflict||secondConflict||conflict;
      toast(`⚠️ این جابه‌جایی با «${esc(blocker.title)}» تداخل چندگانه دارد`);
      lpRefuseDrop([ev.id]);
      return;
    }
    const undo=lpCaptureEventUndo(ev);
    if(undo) undo.affected=[{id:conflict.id,before:JSON.parse(JSON.stringify(conflict))}];
    const moved=lpRelocateEventOccurrence(ev,fromDay,toDay,ns,ne);
    const displacedEvent=lpRelocateEventOccurrence(conflict,toDay,fromDay,sourceStart,sourceStart+conflictDuration);
    if(undo){
      if(moved!==ev) undo.removedIds.push(moved.id);
      if(displacedEvent!==conflict) undo.removedIds.push(displacedEvent.id);
    }
    lpEventUndoRecord=undo;
    save(); rescheduleAllEventReminders();
    lpAnnounceEventChange(`🔄 «${esc(ev.title)}» و «${esc(conflict.title)}» خیلی مرتب جایشان را عوض کردند`);
    return;
  }

  const undo=lpCaptureEventUndo(ev); // v21.2 — a move is undoable too, exactly like a resize
  let msg;
  if(!sameDay && multiDay){
    // one occurrence of a series is moved → it becomes its own standalone event
    ev.days=days.filter(dd=>dd!==fromDay);
    delete ev.day;
    const newId=uid();
    DB.events.push({
      id:newId, title:ev.title, desc:eventDesc(ev), days:[toDay], startMin:ns, endMin:ne,
      reminder:ev.reminder, cat:ev.cat||null, color:ev.color||null, difficulty:ev.difficulty||null,
      ...(lpEventIsRest(ev)?{rest:true}:{}), // v24.22 — a split-off rest day stays a rest block
      active:lpEventActive(ev), // v24.12 — the split day keeps the series' status
      startHour:Math.floor(ns/60), endHour:Math.min(24,Math.floor(ne/60))
    });
    if(undo) undo.removedIds.push(newId); // undoing the move must take the split day back
    msg=`📌 این روز از «${esc(ev.title)}» جدا شد و به ${dayNames[toDay]} ${calClockLabel(ns)} رفت`;
  }else{
    if(!sameDay){ ev.days=[toDay]; delete ev.day; }
    ev.startMin=ns; ev.endMin=ne;
    ev.startHour=Math.floor(ns/60); ev.endHour=Math.min(24,Math.floor(ne/60));
    msg=!sameDay
      ? `📅 «${esc(ev.title)}» به ${dayNames[toDay]} منتقل شد — ${calClockLabel(ns)} تا ${calClockLabel(ne)}`
      : `🕒 «${esc(ev.title)}» به ${calClockLabel(ns)} تا ${calClockLabel(ne)} منتقل شد`;
  }
  if(fit && fit.shrunk){
    msg=`🪄 «${esc(ev.title)}» به اندازهٔ فضای خالی جمع شد — ${calClockLabel(ns)} تا ${calClockLabel(ne)}`;
  }else if(fit && fit.moved){
    msg=`🪄 «${esc(ev.title)}» داخل فضای خالی جا گرفت — ${calClockLabel(ns)} تا ${calClockLabel(ne)}`;
  }
  if(stackMsg) msg=stackMsg; // v24.12 — the stack-on-inactive announcement
  lpEventUndoRecord=undo;
  save();
  rescheduleAllEventReminders();
  lpAnnounceEventChange(msg);
}
/* ============ v18.2/v18.3 — RESIZE BY DRAGGING AN EDGE (quick time edit) ============
   Grabbing the top or bottom edge of a block stretches / shrinks it right on
   the grid — no event modal, no time fields. The gesture snaps to the same
   15-minute steps as quick-add, never goes below 15 minutes, shows a live
   «start → end · duration» bubble (red while it would clash with another
   block), works past midnight in the night tail, and — exactly like a move —
   resizing one day of a multi-day series splits that day off into its own
   event. Every applied resize offers an «↩️ برگرداندن» (undo) in its toast.
   v18.3: finger jitter under 12px is ignored; the visible grip stays out of the
   way on touch screens. Keyboard: focus a block, ↑/↓ resize the end, Shift+↑/↓ resize the start. */
/* ---- v21.2 — ONE UNDO STEP, KEPT SURGICAL ----
   The first version remembered a deep copy of the whole DB.events array, and
   «↩️ برگرداندن» swapped the entire array back. Two things went wrong with it:

     • the button never reacted. The toast strip is pointer-events:none (so a
       message can never eat a tap meant for the page), and the button inherited
       that — it was painted but unreachable. On a phone the long message also
       pushed it outside the viewport, since the toast had no max-width.
     • rolling the whole array back is a blunt instrument: anything else that
       happened while the toast was up (a deleted event, a second edit) was
       silently undone with it, and the snapshot never expired.

   Now the record describes only the event the gesture touched — plus the
   occurrence a split created, which undo removes again — the button is a real
   tap target wired by delegation on #toast (no inline handler to lose), and the
   step expires together with the toast that offers it.
   v24.21: `lpEventUndoRecord` itself is declared at the very top of this file
   so that toast() may read it at any time. */
function lpCaptureEventUndo(ev){
  try{ return { at:Date.now(), id:ev.id, before:JSON.parse(JSON.stringify(ev)), removedIds:[] }; }
  catch(_){ return null; }
}
/* Says what changed and offers the way back. The text is wrapped in a span so it
   can shrink instead of pushing the button off-screen. */
function lpAnnounceEventChange(msg, ms){
  if(!lpEventUndoRecord){ toast(msg, ms); return; }
  toast(`<span class="dp-undo-msg">${msg}</span><button class="dp-undo-btn" type="button" data-lp-undo="event" title="برگرداندن" aria-label="برگرداندن">↩️</button>`, ms||5600);
}
function lpUndoEventResize(){
  const rec=lpEventUndoRecord;
  lpEventUndoRecord=null; // one shot: a second tap can never undo something older
  if(!rec){ toast('⚠️ چیزی برای بازگرداندن نیست'); return; }
  if(Date.now()-rec.at>LP_UNDO_WINDOW_MS){ toast('⚠️ مهلت بازگرداندن تمام شد'); return; }
  /* v24.21 — actions that are not a plain time change (a delete, a copy, a
     link) describe their own way back. Same pill, same one-shot window. */
  if(typeof rec.run==='function'){
    try{ rec.run(); }catch(_){ toast('⚠️ بازگرداندن انجام نشد'); return; }
    save();
    rescheduleAllEventReminders();
    renderCalendar();
    toast('↩️ برگردانده شد');
    return;
  }
  const list=Array.isArray(DB.events)?DB.events:null;
  const i=list?list.findIndex(x=>x&&x.id===rec.id):-1;
  if(i<0){ toast('⚠️ این رویداد دیگر وجود ندارد؛ بازگردانده نشد'); return; }
  rec.removedIds.forEach(id=>{ const j=list.findIndex(x=>x&&x.id===id); if(j>=0) list.splice(j,1); });
  (rec.affected||[]).forEach(item=>{ const j=list.findIndex(x=>x&&x.id===item.id); if(j>=0) list[j]=JSON.parse(JSON.stringify(item.before)); });
  list[i]=JSON.parse(JSON.stringify(rec.before));
  save();
  rescheduleAllEventReminders();
  renderCalendar();
  toast('↩️ برگردانده شد');
}
function lpDurationLabel(mins){
  const d=Math.max(0,Math.round(Number(mins)||0));
  const h=Math.floor(d/60), m=d%60;
  if(h&&m) return `${h} ساعت و ${m} دقیقه`;
  if(h) return `${h} ساعت`;
  return `${m} دقیقه`;
}
function lpResizeTimes(r){
  // Only the grabbed edge moves. A click, or a placement clipped by the grid,
  // must keep the original stored time exactly as-is.
  return {
    startMin: r.edge==='start' && r.curFrom!==r.origFrom ? r.curFrom-r.shift : r.origStart,
    endMin:   r.edge==='end' && r.curTo!==r.origTo ? r.curTo-r.shift : r.origEnd
  };
}
function lpResizeConflict(r){
  const ev=DB.events.find(x=>x.id===r.evRef.id)||r.evRef;
  const {startMin,endMin}=lpResizeTimes(r);
  const days=eventDays(ev);
  const candidate={title:ev.title, days, startMin, endMin};
  const others=DB.events.filter(x=>x.id!==ev.id);
  if(days.length>1){
    candidate.days=[r.dayIdx];
    const rem=days.filter(dd=>dd!==r.dayIdx);
    if(rem.length) others.push({title:ev.title, days:rem, startMin:r.origStart, endMin:r.origEnd});
  }
  return lpCandidateConflicts(candidate,others);
}
function attachEventResize(el, ev, dayIdx, shift, gridFrom, gridTo){
  shift=Number(shift)||0;
  [['start','ev-resize-handle-top','لبه بالا را بکش تا ساعت شروع عوض شود'],
   ['end','ev-resize-handle-bottom','لبه پایین را بکش تا ساعت پایان عوض شود']].forEach(([edge,cls,label])=>{
    const h=document.createElement('span');
    h.className=`ev-resize-handle ${cls}`;
    h.dataset.edge=edge;
    h.setAttribute('aria-hidden','true');
    h.title=label;
    h.innerHTML='<span class="ev-resize-grip"></span>';
    h.addEventListener('pointerdown', (e)=>{
      if(lpGestureBusy()) return;
      if(e.button!==undefined && e.button!==0) return;
      e.stopPropagation();
      // on a very short block both handles overlap — the half that was
      // actually grabbed decides which edge is being resized
      const rect=el.getBoundingClientRect();
      const realEdge=(rect.height<30 && Number.isFinite(e.clientY))
        ? ((e.clientY-rect.top)<rect.height/2 ? 'start' : 'end') : edge;
      /* v21.2 — the press does not decide anything yet: lpBeginEdgeGrab watches
         how the gesture starts and only then commits to a resize or hands the
         block over to the move. */
      lpBeginEdgeGrab(e, el, ev, dayIdx, shift, realEdge, gridFrom, gridTo);
    });
    el.appendChild(h);
  });
  // keyboard resize: ↑/↓ move the end, Shift+↑/↓ move the start (15-min steps)
  el.addEventListener('keydown', (e)=>{
    if(e.key!=='ArrowDown' && e.key!=='ArrowUp') return;
    if(lpGestureBusy()) return;
    const dir=(e.key==='ArrowDown'?1:-1)*CAL_SNAP_MIN;
    const s=eventStartMinutes(ev), en=eventEndMinutes(ev);
    let gFrom=s+shift, gTo=en+shift;
    if(e.shiftKey) gFrom=Math.max(CAL_START_HOUR*60, Math.min(gTo-CAL_SNAP_MIN, gFrom+dir));
    else gTo=Math.max(gFrom+CAL_SNAP_MIN, Math.min(CAL_END_HOUR*60, gTo+dir));
    e.preventDefault(); e.stopPropagation();
    lpApplyEventResize(ev, dayIdx, shift, gFrom, gTo, e.shiftKey?'start':'end');
  });
}
/* ============ v21.2 — THE EDGE GRAB: MOVE OR RESIZE, DECIDED BY THE GESTURE ====
   The two resize strips lie on top of a block that is also draggable, and on a
   phone they are invisible. Landing a few pixels off used to mean "the time
   changed" when the user wanted "the block moved" — with no way back, because
   the undo button in the toast did not react. So the press on an edge no longer
   decides anything by itself; how the gesture *starts* does:

     • touch / pen — dragging off the edge in ANY direction (≥10px) picks the
       block up and moves it, exactly like grabbing its middle. Only holding the
       edge still for CAL_EDGE_ARM_MS arms the resize: a short vibration, the grip
       lights up, and from then on dragging stretches or shrinks the block. A
       quick tap on the edge still opens the event, as before.
     • mouse — the grip is visible on hover and a pointer is precise, so the edge
       resizes as soon as it is dragged vertically; a clearly sideways first
       movement (≥6px, more than the vertical part) becomes a move instead.

   The state lives in lpDragState.edgeGrab, so a second pointer can never start
   another gesture while one is still being judged, and Escape drops it. */
function lpBeginEdgeGrab(e, el, ev, dayIdx, shift, edge, gridFrom, gridTo){
  if(lpGestureBusy()) return;
  lpCancelCalScroll();
  const fine=(e.pointerType==='mouse');
  const sx=e.clientX, sy=e.clientY;
  const g={ el, ev, dayIdx, shift:Number(shift)||0, edge,
    gridFrom:Number(gridFrom), gridTo:Number(gridTo),
    downEvent:e, armed:false, done:false, timer:null, detach:null };
  lpDragState.edgeGrab=g;
  if(!fine){
    // touch: the edge resizes only when it is deliberately held still
    g.timer=setTimeout(()=>{
      g.timer=null;
      if(g.done||lpDragState.edgeGrab!==g) return;
      g.armed=true;
      try{ if(navigator.vibrate) navigator.vibrate(10); }catch(_){}
      lpEdgeGrabToResize(g, null);
      /* The grip stays lit for as long as the resize runs, so the mode is
         visible on a screen that has no hover; lpResizeCleanup clears it. */
      if(lpDragState.resize) el.classList.add('lp-edge-armed');
    }, CAL_EDGE_ARM_MS);
  }
  const move=(m)=>{
    if(g.done||lpDragState.edgeGrab!==g) return;
    const dx=m.clientX-sx, dy=m.clientY-sy;
    if(fine){
      if(Math.abs(dx)>=CAL_EDGE_SIDE_PX && Math.abs(dx)>Math.abs(dy)){ lpEdgeGrabToMove(g, m); return; }
      if(Math.abs(dy)>=CAL_EDGE_SIDE_PX){ lpEdgeGrabToResize(g, m); return; }
      return; // still inside the jitter window: decide nothing yet
    }
    // touch: any real movement off the edge is a move, never a resize
    if(Math.abs(dx)>=CAL_EDGE_MOVE_PX || Math.abs(dy)>=CAL_EDGE_MOVE_PX) lpEdgeGrabToMove(g, m);
  };
  const release=()=>lpEdgeGrabCleanup(g);
  g.detach=lpDragBindPointer(e.pointerId,move,release,release);
}
function lpEdgeGrabCleanup(g){
  if(!g||g.done) return;
  g.done=true;
  if(g.timer){ clearTimeout(g.timer); g.timer=null; }
  if(g.detach) g.detach();
  g.el.classList.remove('lp-edge-armed');
  if(lpDragState.edgeGrab===g) lpDragState.edgeGrab=null;
}
function lpEdgeGrabToResize(g, m){
  if(g.done) return;
  lpEdgeGrabCleanup(g);
  if(lpDragState.drag||lpDragState.resize) return;
  // the grab point stays the press point, so the first move is measured from it
  lpBeginResize(g.downEvent, g.el, g.ev, g.dayIdx, g.shift, g.edge, g.gridFrom, g.gridTo);
  if(m) lpResizeMove(m);
}
function lpEdgeGrabToMove(g, m){
  if(g.done) return;
  lpEdgeGrabCleanup(g);
  if(lpDragState.drag||lpDragState.resize) return;
  lpBeginDrag(g.downEvent, g.el, g.ev, g.dayIdx, g.shift, m);
}
function lpBeginResize(e, el, ev, dayIdx, shift, edge, gridFrom, gridTo){
  const col=el.parentElement;
  if(!col) return;
  const tip=document.createElement('div');
  tip.className='ev-resize-tip';
  tip.style.display='none';
  tip.setAttribute('aria-hidden','true');
  document.body.appendChild(tip);
  const guide=document.createElement('div');
  guide.className='ev-resize-guide';
  guide.style.display='none';
  guide.setAttribute('aria-hidden','true');
  col.appendChild(guide);
  const r={ evRef:ev, el, col, tip, guide, dayIdx, shift:Number(shift)||0, edge,
    origStart:eventStartMinutes(ev), origEnd:eventEndMinutes(ev),
    origFrom:Number(gridFrom), origTo:Number(gridTo), curFrom:Number(gridFrom), curTo:Number(gridTo),
    startY:e.clientY, startScrollY:window.scrollY, scale:lpCalScale(col.getBoundingClientRect()),
    moved:false, lastX:e.clientX, lastY:e.clientY,
    lastSnap:edge==='start'?Number(gridFrom):Number(gridTo), conflict:null,
    raf:0, firstFrame:true };
  lpDragState.resize=r;
  document.addEventListener('touchmove', lpBlockScroll, {passive:false});
  // Coalesce pointer storms to one apply per frame; the first move stays
  // synchronous so the block reacts the instant the finger starts pulling.
  const queueResizeMove=(m)=>{
    if(m&&typeof m.clientX==='number'){ r.lastX=m.clientX; r.lastY=m.clientY; }
    if(lpDragState.resize!==r) return;
    if(r.raf) return;
    if(r.firstFrame){ r.firstFrame=false; lpResizeMove({}); return; }
    r.raf=requestAnimationFrame(()=>{ r.raf=0; if(lpDragState.resize===r) lpResizeMove({}); });
  };
  r.cleanup=lpDragBindPointer(e.pointerId,queueResizeMove,lpResizeEnd,lpResizeCancel);
  lpResizeMove(e);
  lpResizeAutoscrollStep(r);
}
function lpResizeMove(e){
  const r=lpDragState.resize; if(!r) return;
  if(typeof e.clientX==='number'){ r.lastX=e.clientX; r.lastY=e.clientY; }
  const deltaY=lpCalDeltaY(r);
  if(Math.abs(deltaY)<CAL_RESIZE_INTENT_PX){
    // Tapping or brushing the edge must never change a time. The visible
    // handle itself is deliberately tiny, so require a real drag gesture.
    r.curFrom=r.origFrom;
    r.curTo=r.origTo;
  }else{
    const baseEdge=r.edge==='start'?r.origFrom:r.origTo;
    const gridMin=Math.round((baseEdge+deltaY/CAL_PX_HOUR*60)/CAL_SNAP_MIN)*CAL_SNAP_MIN;
    if(r.edge==='start') r.curFrom=Math.max(CAL_START_HOUR*60, Math.min(r.curTo-CAL_SNAP_MIN, gridMin));
    else r.curTo=Math.max(r.curFrom+CAL_SNAP_MIN, Math.min(CAL_END_HOUR*60, gridMin));
  }
  const intentional=Math.abs(deltaY)>=CAL_RESIZE_INTENT_PX;
  r.moved=r.curFrom!==r.origFrom||r.curTo!==r.origTo;
  r.el.classList.toggle('lp-resizing',intentional);
  r.tip.style.display=intentional?'':'none';
  r.guide.style.display=intentional?'':'none';
  const snapped=(r.edge==='start'?r.curFrom:r.curTo);
  if(intentional&&snapped!==r.lastSnap){
    r.lastSnap=snapped;
    try{ if(navigator.vibrate) navigator.vibrate(3); }catch(_){}
  }
  // live preview: the block itself stretches, the guide marks the snapped edge
  r.el.style.top=((r.curFrom-CAL_START_HOUR*60)/60*CAL_PX_HOUR)+'px';
  r.el.style.height=Math.max(10,(r.curTo-r.curFrom)/60*CAL_PX_HOUR-2)+'px';
  const dur=r.curTo-r.curFrom;
  r.el.classList.toggle('event-tiny', dur<15);
  r.el.classList.toggle('event-short', dur>=15 && dur<30);
  // GPU-friendly guide: translate3d instead of rewriting `top` every frame
  const guideY=((r.edge==='start'?r.curFrom:r.curTo)-CAL_START_HOUR*60)/60*CAL_PX_HOUR-1;
  r.guide.style.transform=`translate3d(0,${guideY.toFixed(2)}px,0)`;
  const {startMin,endMin}=lpResizeTimes(r);
  r.conflict=intentional?lpResizeConflict(r):null;
  r.el.classList.toggle('lp-resize-blocked', !!r.conflict);
  r.tip.classList.toggle('is-blocked', !!r.conflict);
  r.tip.textContent=`${calClockLabel(startMin)} تا ${calClockLabel(endMin)} · ${lpDurationLabel(endMin-startMin)}${r.conflict?' · ⚠️ تداخل دارد':''}`;
  const tipX=Math.max(8, Math.min(window.innerWidth-8-r.tip.offsetWidth, r.lastX-r.tip.offsetWidth/2));
  const tipY=Math.max(8, r.lastY-46);
  r.tip.style.transform=`translate3d(${tipX.toFixed(2)}px,${tipY.toFixed(2)}px,0)`;
}
function lpResizeAutoscrollStep(r){
  if(lpDragState.resize!==r) return;
  const delta=lpEdgeScrollDelta(r.lastY,90,22);
  if(r.moved && delta){ window.scrollBy(0,delta); lpResizeMove({}); }
  requestAnimationFrame(()=>lpResizeAutoscrollStep(r));
}
function lpResizeCleanup(){
  const r=lpDragState.resize;
  document.removeEventListener('touchmove', lpBlockScroll);
  if(r){
    r.cleanup();
    if(r.raf){ cancelAnimationFrame(r.raf); r.raf=0; }
    if(r.moved) lpCalRenderSig=''; // undo the live preview even on Escape or a blocked drop
    r.tip.remove();
    r.guide.remove();
    r.el.classList.remove('lp-resizing','lp-resize-blocked','lp-edge-armed');
  }
  lpDragState.resize=null;
}
function lpResizeCancel(){
  if(!lpDragState.resize) return;
  lpResizeCleanup();
  renderCalendar();
}
function lpResizeEnd(){
  const r=lpDragState.resize;
  // apply the last queued frame before the stored times are read
  if(r&&r.raf){ cancelAnimationFrame(r.raf); r.raf=0; lpResizeMove({}); }
  lpResizeCleanup();
  if(!r) return;
  if(r.moved) lpDragState.suppressClickUntil=Date.now()+600; // swallow the trailing click
  if(!r.moved) return; // preserve the original block so an edge tap still opens its event
  lpApplyEventResize(r.evRef, r.dayIdx, r.shift, r.curFrom, r.curTo, r.edge);
}
function lpApplyEventResize(evRef, dayIdx, shift, gridFrom, gridTo, edge){
  const ev=DB.events.find(x=>x.id===evRef.id)||evRef;
  const origStart=eventStartMinutes(ev), origEnd=eventEndMinutes(ev);
  const shiftMin=Number(shift)||0;
  const ns=edge==='start'?Number(gridFrom)-shiftMin:origStart;
  const ne=edge==='end'?Number(gridTo)-shiftMin:origEnd;
  const r={evRef:ev, dayIdx, shift:shiftMin, edge, origStart, origEnd,
    origFrom:origStart+shiftMin, origTo:origEnd+shiftMin,
    curFrom:Number(gridFrom), curTo:Number(gridTo)};
  if(ns===origStart && ne===origEnd){ renderCalendar(); return; } // put back exactly where it was
  if(ne-ns<CAL_SNAP_MIN){ renderCalendar(); return; }
  const conflict=lpResizeConflict(r);
  if(conflict){
    toast(`⚠️ «${esc(conflict.title)}» مانع این تغییر است؛ ساعت‌ها تداخل دارند`);
    lpRefuseDrop([ev.id]); // v24.21 — visible refusal, no banner across the page
    return;
  }
  const undo=lpCaptureEventUndo(ev); // before anything is mutated
  /* v24.21 — a resize that pulls a block away from its partner breaks the
     stitch (save() → lpRepairChains). Snapshot the partners now so one undo
     brings the time AND the link back together. */
  const chainMates=ev.chainId?lpChainMembers(ev):[];
  if(undo&&chainMates.length) undo.affected=chainMates.map(m=>({id:m.id,before:JSON.parse(JSON.stringify(m))}));
  const days=eventDays(ev);
  const multiDay=days.length>1;
  if(multiDay){
    // resizing one occurrence of a series → that day becomes its own event
    ev.days=days.filter(dd=>dd!==dayIdx);
    delete ev.day;
    const newId=uid();
    DB.events.push({
      id:newId, title:ev.title, desc:eventDesc(ev), days:[dayIdx], startMin:ns, endMin:ne,
      reminder:ev.reminder, cat:ev.cat||null, color:ev.color||null, difficulty:ev.difficulty||null,
      ...(lpEventIsRest(ev)?{rest:true}:{}), // v24.22 — a split-off rest day stays a rest block
      active:lpEventActive(ev), // v24.12 — the split day keeps the series' status
      startHour:Math.floor(ns/60), endHour:Math.min(24,Math.floor(ne/60))
    });
    if(undo) undo.removedIds.push(newId); // undoing must take the split day back
  }else{
    ev.startMin=ns; ev.endMin=ne;
    ev.startHour=Math.floor(ns/60); ev.endHour=Math.min(24,Math.floor(ne/60));
  }
  lpEventUndoRecord=undo;
  save();
  rescheduleAllEventReminders();
  renderCalendar();
  lpAnnounceEventChange(`${multiDay?'📌 این روز جدا شد — ':''}⏱️ «${esc(ev.title)}» شد ${calClockLabel(ns)} تا ${calClockLabel(ne)} (${lpDurationLabel(ne-ns)})`);
}
// swallow the click that follows a finished drag, without touching the block's own handler
(function(){
  const grid=document.getElementById('weekGrid');
  if(grid) grid.addEventListener('click', e=>{
    if(Date.now()<lpDragState.suppressClickUntil){ e.stopPropagation(); e.preventDefault(); }
  }, true);
})();

/* v21.2 — the undo button in a toast is wired here, by delegation, instead of an
   inline onclick: the listener survives re-translation and re-rendering, and it
   does not depend on a global name being reachable from markup. */
(function(){
  const t=document.getElementById('toast');
  if(!t) return;
  t.addEventListener('click', e=>{
    const btn=e.target?.closest?.('[data-lp-undo]');
    if(!btn) return;
    e.preventDefault(); e.stopPropagation();
    if(btn.dataset.lpUndo==='event') lpUndoEventResize();
  });
})();

/* Escape drops whatever calendar gesture is in flight — including an edge that
   has been grabbed but not yet judged — and puts the block back as it was. */
document.addEventListener('keydown', e=>{
  if(e.key!=='Escape' || !lpGestureBusy()) return;
  lpDragState.suppressClickUntil=Date.now()+600;
  if(lpDragState.hold){ lpDragState.hold(); return; }
  if(lpDragState.drag){ e.preventDefault(); lpDragCancel(); return; }
  if(lpDragState.resize){ e.preventDefault(); lpResizeCancel(); return; }
  if(lpDragState.edgeGrab){ lpEdgeGrabCleanup(lpDragState.edgeGrab); }
});

/* ============ v24.5 — A NAME THAT FITS, NOT A NAME THAT IS CUT ============
   A week column on a phone is ~44px wide, and a five-letter Persian word is
   ~40px at the default size — so the browser used to slice it in half
   («محصو / ل») and the event looked like random letters. Instead of guessing
   one font size for every block, each title steps down (11.5 → 8px) just far
   enough for its LONGEST word to fit the column, and only a word that is still
   too wide at the floor size is allowed to break. Every width is read in one
   batch before any style is written, so the grid is still built with a single
   layout, and measurements are cached per word + size. */
const LP_TITLE_SIZES=[11.5,11,10.5,10,9.5,9,8.5,8];
const lpTitleMeter={ctx:null, cache:new Map()};
function lpLongestWordIn(text){
  const words=String(text||'').trim().split(/\s+/);
  return words.reduce((longest,word)=>word.length>longest.length?word:longest,'');
}
function lpTuneEventTitles(root){
  if(!root) return;
  const titles=[...root.querySelectorAll('.ev-block .ev-title')];
  if(!titles.length) return;
  const widths=titles.map(t=>t.clientWidth);            // read…
  const styles=titles.map(t=>getComputedStyle(t));
  const family=styles[0].fontFamily||'sans-serif';
  if(!lpTitleMeter.ctx){
    const canvas=document.createElement('canvas');
    lpTitleMeter.ctx=canvas.getContext('2d');
  }
  const ctx=lpTitleMeter.ctx;
  const measure=(word,size)=>{
    const key=size+'|'+word;
    let width=lpTitleMeter.cache.get(key);
    if(width===undefined){
      ctx.font=`800 ${size}px ${family}`;
      width=ctx.measureText(word).width;
      lpTitleMeter.cache.set(key,width);
    }
    return width;
  };
  titles.forEach((title,i)=>{
    const base=parseFloat(styles[i].fontSize)||11.5;
    const avail=widths[i]-0.5;                          // half a pixel of slack
    const word=lpLongestWordIn(title.textContent);
    if(!(avail>0)||!word) return;
    let size=0;
    for(const candidate of LP_TITLE_SIZES){
      if(candidate>base+0.01) continue;
      if(measure(word,candidate)<=avail){ size=candidate; break; }
    }
    if(!size) size=Math.min(base,LP_TITLE_SIZES[LP_TITLE_SIZES.length-1]);
    if(Math.abs(size-base)>0.01) title.style.fontSize=size+'px';   // …then write
  });
}
/* v24.13 — a cheap signature of everything that affects how the grid is
   painted. renderCalendar() is called on every save() and every 30s tick;
   when nothing about the events or the theme changed, rebuilding ~130 nodes
   (and re-measuring every title) is pure jank. The guard skips the rebuild
   and only refreshes the «now» marker. */
let lpCalRenderSig='';
function lpCalendarSig(){
  try{
    return (DB.events||[]).map(e=>[e.id,e.title,eventStartMinutes(e),eventEndMinutes(e),
      eventDays(e).join(','),e.cat||'',e.color||'',e.difficulty||'',
      lpEventActive(e)?'1':'0',e.reminder?'1':'0',e.chainId||'',
      lpEventIsRest(e)?'1':'0'].join(':')).join('|')
      + '#' + (DB.restColor||'') /* v24.22 — rest blocks repaint on a color change */
      + '#' + (notifKindOn('calendar')?'n1':'n0') /* v24.30 — the reminder dot follows the switch */
      + '#' + (document.documentElement.getAttribute('data-theme')||'')
      + '#' + window.innerWidth + '#' + document.documentElement.classList.contains('lp-phone')
      + '#' + document.documentElement.style.getPropertyValue('--lp-ui-scale')
      + '#' + document.documentElement.style.getPropertyValue('--lp-font-scale');
  }catch(_){ return ''; } // never let the guard break a render
}
function renderCalendar(){
  /* v21.9: never rebuild the grid while a drag/resize owns the pointer.
     save()'s coalesced renderAll used to replace #weekGrid mid-gesture,
     orphaning the lifted clone's cached column geometry so cross-day drops
     silently failed. The gesture's own apply/cancel renders once it ends. */
  if(lpGestureBusy()) return;
  /* v24.13 — nothing changed since the last paint: skip the rebuild, keep the
     «now» marker in sync. */
  const sig=lpCalendarSig();
  if(sig && sig===lpCalRenderSig){
    updateCalendarNowMarker(new Date());
    return;
  }
  lpCalRenderSig=sig;
  const START=CAL_START_HOUR,END=CAL_END_HOUR,PX_HOUR=CAL_PX_HOUR;
  const now=new Date();
  const thisWeek = true;   /* v24.1: the calendar is always this week */
  const today=(now.getDay()+1)%7;
  /* Between midnight and 06:00 we are still inside the night tail of the
     PREVIOUS column, so "now" is highlighted there (e.g. 01:00 Sunday lights
     up the 01:00 slot at the bottom of the Saturday column). */
  const nightTail=now.getHours()<START;
  const activeDay=thisWeek?(nightTail?(today+6)%7:today):-1;
  const activeHour=thisWeek?(nightTail?now.getHours()+24:now.getHours()):-1;

  const dates=weekDates().map(calendarHeaderDate);
  let head='<div class="lp-cal-head lp-cal-time"></div>';
  dayNames.forEach((d,i)=>{
    head+=`<div class="lp-cal-head${thisWeek&&i===today?' today current-day':''}"><span class="lp-cal-day-name">${d}</span><span class="lp-cal-head-date" dir="auto">${dates[i]||''}</span></div>`;
  });

  const hourClasses=h=>(h>=24?' next-day':'')+(h===24?' midnight':'');
  let axis='';
  for(let h=START;h<END;h++){
    axis+=`<div class="lp-cal-time-row${hourClasses(h)}${h===activeHour?' current-hour':''}">${calHourLabel(h)}</div>`;
  }

  let days='';
  for(let d=0;d<7;d++){
    days+=`<div class="lp-cal-day" data-day="${d}">`;
    for(let h=START;h<END;h++)days+=`<div class="lp-cal-hour lp-cal-slot${hourClasses(h)}${d===activeDay&&h===activeHour?' current-hour':''}" data-grid-hour="${h}" title="برای افزودن رویداد در ${calHourLabel(h)}"></div>`;
    days+='</div>';
  }

  document.getElementById('weekGrid').innerHTML=
    `<div class="lp-cal-wrap" style="--lp-cal-rows:${END-START};--lp-cal-px-hour:${PX_HOUR}px"><div class="lp-cal-header">${head}</div><div class="lp-cal-body"><div class="lp-cal-time-col">${axis}</div><div class="lp-cal-days">${days}</div></div></div>`;

  /* v24.1: no week bar, no «قبل/بعد/امروز» buttons, no agenda view and no
     templates — the grid above is simply the current week, always. */

  const cols=document.querySelectorAll('#weekGrid .lp-cal-day');
  cols.forEach(col=>col.querySelectorAll('.lp-cal-slot').forEach(slot=>{
    slot.addEventListener('click',e=>openCalendarSlot(Number(col.dataset.day),Number(slot.dataset.gridHour),e.clientY,slot));
  }));
  // v20: day headers are display-only
  updateCalendarNowMarker(now);
  const offGrid=[]; // blocks that fall in the 03:00–06:00 gap the grid does not draw
  /* v24.12 — deactivated events are drawn FIRST, faded and behind, so every
     active block paints above them. Tapping a fully covered region therefore
     opens the active event on top; a peeking corner of the faded one is still
     tappable on its own. */
  const orderedEvents=[...DB.events.filter(e=>!lpEventActive(e)), ...DB.events.filter(e=>lpEventActive(e))];
  orderedEvents.forEach(e=>{
    const s=eventStartMinutes(e),en=eventEndMinutes(e);
    if(!Number.isFinite(s)||!Number.isFinite(en)||en<=s)return;
    const placements=calEventPlacements(e);
    const drawnDays=new Set(placements.map(p=>p.day));
    eventDays(e).forEach(d=>{ if(!drawnDays.has(d)) offGrid.push({title:e.title, day:d, start:s}); });
    placements.forEach(({col:colIdx, day:d, from, to, shift})=>{
      const col=cols[colIdx];if(!col)return;
      const el=document.createElement('button');
      el.type='button';
      el.dataset.eventId=e.id;
      const duration=to-from;
      const sizeClass=duration<15?' event-tiny':(duration<30?' event-short':'');
      const blockH=Math.max(10,(to-from)/60*PX_HOUR-2);
      /* v24.12 — a deactivated block is faded («محو») and sits behind every
         active block; its own name stays readable where nothing covers it. */
      const inactive=!lpEventActive(e);
      /* v24.22 — a rest block is a plain patch of the shared rest color:
         no name inside, no difficulty frame, nothing to read. */
      const isRest=lpEventIsRest(e);
      el.className='ev-block'+(isRest?' ev-rest':'')+(inactive?' ev-inactive':'')+sizeClass+(from>=CAL_DAY_MIN?' ev-night':'');
      el.style.top=((from-START*60)/60*PX_HOUR)+'px';
      el.style.height=blockH+'px';
      /* v24.5 — the box is only the box: the bite emoji, the reminder dot and
         the description glyph that used to sit in the corners are gone. The
         name owns the whole block and stays centred (v24.6 — the centred look
         was the one people liked), and it shows as many WHOLE lines as the
         block is tall — anything left over ends in an ellipsis instead of being
         sliced mid-letter. The line arithmetic is kept in sync with
         css/app.css (line-height 13px, LP_EV_TITLE_LINE/_PAD). */
      const titleLines=Math.max(1, Math.floor((blockH-LP_EV_TITLE_PAD)/LP_EV_TITLE_LINE));
      /* One-line blocks skip the clamp on purpose: the «…» at the end of a single
         line eats into the last word («مطالع…»), while a plain clip at the block
         edge still shows that word whole. */
      el.style.setProperty('--ev-lines', titleLines>1?String(titleLines):'none');
      const hint=[]
      if(inactive) hint.push('💤 غیر فعال');
      else if(e.reminder) hint.push('یادآور فعال');
      if(eventDesc(e)) hint.push('توضیح دارد');
      /* The hover text still names the block «استراحت» — the stored title is
         only an internal label (v24.22). */
      el.title=`${isRest?'☕ استراحت':e.title} — ${dayNames[d]} ${calClockLabel(s)} تا ${calClockLabel(en)}${hint.length?` · ${hint.join(' · ')}`:''} · لبه را نگه دار و بکش تا زمانش عوض شود؛ وسط را بکش تا جابه‌جا شود`;
      const difficulty=lpEventDifficulty(e);
      /* v24.23 — a rest block shows the SAME fixed word on every block:
         «استراحت», written there for good — the edit sheet has no title
         field, so the label can never be changed. .ev-title is user content
         for the language layer, so the built-in word is translated here. */
      const restLabel=(typeof window.lpTranslate==='function')?window.lpTranslate('استراحت'):'استراحت';
      el.innerHTML=`<span class="ev-title">${esc(isRest?restLabel:e.title)}</span>`;
      /* v24.30 — a tiny red dot in the corner marks a block whose reminder
         will really ring. It is absolutely positioned, so it takes no room
         from the title and never shifts the text. */
      if(e.reminder && !inactive && !isRest && notifKindOn('calendar')){
        el.insertAdjacentHTML('beforeend','<span class="ev-rem-dot" aria-hidden="true"></span>');
      }
      if(isRest){
        el.setAttribute('aria-label',`بلوک استراحت — ${dayNames[d]} ${calClockLabel(s)} تا ${calClockLabel(en)}`);
      }else if(difficulty){
        el.classList.add(`ev-difficulty-${e.difficulty}`);
        el.setAttribute('aria-label',`${e.title} — سختی: ${difficulty.label}`);
      }
      /* A rest block wears the ONE shared color; it never has its own. */
      const ecol=isRest?lpRestColor():eventColor(e);
      if(ecol){
        el.style.background=`linear-gradient(160deg,${lpHexToRgba(ecol,.5)},${lpHexToRgba(ecol,.26)})`;
        el.style.borderColor=lpHexToRgba(ecol,.7);
        // v24.5: keep the glassy top highlight the stylesheet gives every block
        el.style.boxShadow=`inset 0 1px 0 rgba(255,255,255,.16), inset 0 0 0 1px ${lpHexToRgba(ecol,.28)}, 0 2px 10px ${lpHexToRgba(ecol,.22)}`;
      }
      if(difficulty){
        // A simple, slightly stronger frame; never repaint the block body.
        el.style.borderColor=difficulty.color;
        if(!ecol) el.style.boxShadow='none';
      }
      attachEventDrag(el,e,d,shift);
      attachEventResize(el,e,d,shift,from,to);
      el.onclick=()=>onEventBlockClick(e.id,d,shift);
      col.appendChild(el);
      /* v24.21 — the dashed stitch. It belongs to the LOWER block and is only
         drawn while its partner ends exactly where this one starts, so the
         connector can never lie about the link. */
      if(!inactive && e.chainId){
        let upper=null;
        for(const m of DB.events){
          if(!m||m===e||m.chainId!==e.chainId||!lpEventActive(m)) continue;
          if(calEventPlacements(m).some(q=>q.col===colIdx&&q.to===from)){ upper=m; break; }
        }
        if(upper){
          const stitch=document.createElement('div');
          stitch.className='ev-chain-link';
          stitch.dataset.upper=upper.id;
          stitch.dataset.lower=e.id;
          stitch.title=`🔗 «${upper.title}» و «${e.title}» متصل‌اند — با هم جابه‌جا می‌شوند`;
          stitch.setAttribute('aria-hidden','true');
          const boundary=(from-START*60)/60*PX_HOUR;
          const maxTop=(CAL_END_HOUR-CAL_START_HOUR)*CAL_PX_HOUR-18;
          stitch.style.top=Math.max(0,Math.min(boundary-9,maxTop))+'px';
          col.appendChild(stitch);
        }
      }
    });
  });

  /* v24.21 — the «ادغام انجام شد» highlight: both stitched blocks (and their
     connector) light up for a moment, instead of a message over the page. */
  if(lpChainFlashState){
    if(Date.now()>lpChainFlashState.until) lpChainFlashState=null;
    else{
      const ids=lpChainFlashState.ids;
      document.querySelectorAll('#weekGrid .ev-block').forEach(b=>{ if(ids.indexOf(b.dataset.eventId)>=0) b.classList.add('lp-chain-flash'); });
      document.querySelectorAll('#weekGrid .ev-chain-link').forEach(l=>{ if(ids.indexOf(l.dataset.upper)>=0||ids.indexOf(l.dataset.lower)>=0) l.classList.add('lp-chain-flash'); });
    }
  }

  /* 03:00–06:00 is intentionally not drawn. If something lives in there, say
     so instead of letting the block quietly vanish from the week. */
  const wrap=document.querySelector('#weekGrid .lp-cal-wrap');
  if(wrap && offGrid.length){
    const titles=[...new Set(offGrid.map(o=>o.title))];
    const names=titles.slice(0,3).map(t=>`«${esc(t)}»`).join('، ');
    const more=titles.length>3?' <span>و چند مورد دیگر</span>':'';
    const note=document.createElement('div');
    note.className='lp-cal-offgrid';
    note.innerHTML=`🌙 <span>بیرون از بازهٔ نمایش تقویم</span> — ${names}${more}`;
    wrap.appendChild(note);
  }
  lpTuneEventTitles(document.getElementById('weekGrid')); // v24.5 — whole words, not halves
  // v20: day-plan panel removed
}

/* =============================================================
   CALENDAR «برنامه روز» — PER-DAY PLAN (v18.1)

   A day plan is its OWN thing. It lives in DB.dayPlans, keyed by ISO date,
   and never touches DB.tasks. The main Tasks section owns priorities,
   workflow statuses, subtasks, categories, Inbox and XP; this panel owns
   nothing but «what I want to get done on that day». In practice:

     • ticking an item here never moves a task, a streak or a single XP point;
     • nothing is copied over from the Tasks UI — no Inbox, no statuses,
       no folders, no detail sheet, no random picker, no task editor;
     • main tasks are never mixed into the list. If a task happens to be due
       on that day, an opt-in read-only strip can reveal it, and it stays a
       main task (tapping it opens its own details, it is not editable here).

   v18.1 also fixes the rough edges of the first version: a second tap on the
   same day header now closes the panel, a selection left over from a previous
   week no longer keeps a ghost panel open, filters are gone (there is nothing
   left to filter), and adding an item never leaves the page.
   ============================================================= */
/* ============ DAILY CHECKLIST (independent from tasks) ============ */
const DAILY_CHECKLIST_PRIORITY_LABELS = {critical:'بحرانی',high:'بالا',medium:'متوسط',low:'پایین'};
function dailyChecklistItems(date=todayISO()){
  if(!DB.dailyChecklists || typeof DB.dailyChecklists!=='object') DB.dailyChecklists={};
  if(!Array.isArray(DB.dailyChecklists[date])) DB.dailyChecklists[date]=[];
  return DB.dailyChecklists[date];
}
let dailyChecklistTab='today';
let dailyChecklistRenderedDate='';
function setDailyChecklistTab(tab){
  dailyChecklistTab=tab==='history'?'history':'today';
  document.querySelectorAll('#dailyChecklistTabs [data-checklist-tab]').forEach(button=>{
    const selected=button.dataset.checklistTab===dailyChecklistTab;
    button.classList.toggle('sel',selected);
    button.setAttribute('aria-selected',selected?'true':'false');
  });
  const todayPanel=document.getElementById('dailyChecklistTodayPanel');
  const historyPanel=document.getElementById('dailyChecklistHistoryPanel');
  if(todayPanel) todayPanel.style.display=dailyChecklistTab==='today'?'':'none';
  if(historyPanel) historyPanel.style.display=dailyChecklistTab==='history'?'':'none';
  if(dailyChecklistTab==='history') renderDailyChecklistHistory();
}
function dailyChecklistPrioritySorted(items){ return sortTasks(items||[]); }
function dailyChecklistItemMarkup(item,{readOnly=false,date=todayISO()}={}){
  const done=!!item.done;
  const priority=DAILY_CHECKLIST_PRIORITIES.includes(item.priority)?item.priority:'medium';
  const safeId=String(item.id||'').replace(/[^a-z0-9_-]/gi,'');
  const safeDate=/^\d{4}-\d{2}-\d{2}$/.test(date)?date:todayISO();
  const checkId=`daily-check-${safeId}-${safeDate.replace(/-/g,'')}`;
  const toggleAttr=readOnly?'':`onchange="toggleDailyChecklistItem('${safeId}','${safeDate}')"`;
  return `<article class="daily-checklist-row priority-card-${priority} ${done?'is-done':''}">
    <input class="daily-checklist-row-check" id="${checkId}" type="checkbox" ${done?'checked':''} ${readOnly?'disabled':''} ${toggleAttr} aria-label="${done?'انجام‌شده':'انجام‌نشده'}">
    <button class="daily-checklist-body" type="button" onclick="openDailyChecklistDetails('${safeId}','${safeDate}',${readOnly})">
      <span class="daily-checklist-title">${esc(item.title)}</span>
      <span class="daily-checklist-priority priority-${priority}">${DAILY_CHECKLIST_PRIORITY_LABELS[priority]}</span>
      ${readOnly?`<span class="daily-history-item-status">${done?'✅ انجام‌شده':'⬜ انجام‌نشده'}</span>`:''}
    </button>
  </article>`;
}
function renderDailyChecklist(){
  dailyChecklistRenderedDate=todayISO();
  const dateEl=document.getElementById('dailyChecklistDate');
  if(dateEl) dateEl.textContent=new Date().toLocaleDateString('fa-IR',{weekday:'long',year:'numeric',month:'long',day:'numeric'});
  const items=dailyChecklistPrioritySorted(dailyChecklistItems());
  const done=items.filter(item=>item.done).length;
  const progress=document.getElementById('dailyChecklistProgress');
  if(progress) progress.textContent=`${toFaDigits(done)} از ${toFaDigits(items.length)} انجام‌شده`;
  const list=document.getElementById('dailyChecklistItems');
  if(list) list.innerHTML=items.length ? items.map(item=>dailyChecklistItemMarkup(item,{date:todayISO()})).join('') : '<div class="daily-checklist-empty"><span>🌱</span><b>هنوز کاری برای امروز ننوشتی</b><small>اولین قدمت رو اضافه کن؛ تیک‌ها رو هر وقت انجامش دادی بزن.</small></div>';
  setDailyChecklistTab(dailyChecklistTab);
}
function renderDailyChecklistHistory(){
  const box=document.getElementById('dailyChecklistHistory');
  if(!box) return;
  const today=todayISO();
  const days=Object.keys(DB.dailyChecklists||{}).filter(date=>date<today && Array.isArray(DB.dailyChecklists[date]) && DB.dailyChecklists[date].length)
    .sort((a,b)=>b.localeCompare(a));
  if(!days.length){
    box.innerHTML='<div class="daily-checklist-empty"><span>🗓️</span><b>هنوز روز قبلی‌ای ثبت نشده</b><small>چک‌لیست‌های پرشده‌ی روزهای گذشته اینجا می‌مانند تا عملکردت را مرور کنی.</small></div>';
    return;
  }
  box.innerHTML=days.map(date=>{
    const items=dailyChecklistPrioritySorted(DB.dailyChecklists[date]);
    const done=items.filter(item=>item.done).length;
    const pct=items.length?Math.round(done/items.length*100):0;
    const dayLabel=new Date(`${date}T12:00:00`).toLocaleDateString('fa-IR',{weekday:'long',year:'numeric',month:'long',day:'numeric'});
    return `<section class="daily-history-day">
      <header class="daily-history-day-head"><div><h3>${dayLabel}</h3><span>${toFaDigits(done)} از ${toFaDigits(items.length)} کار انجام شد</span></div><strong>${toFaDigits(pct)}٪</strong></header>
      <div class="daily-history-progress"><i style="width:${pct}%"></i></div>
      <div class="daily-checklist-items">${items.map(item=>dailyChecklistItemMarkup(item,{readOnly:true,date})).join('')}</div>
    </section>`;
  }).join('');
}
window.__dailyChecklistEditingId=null;
window.__dailyChecklistDetail=null;
function openDailyChecklistModal(id=null){
  if(!id) setDailyChecklistTab('today');
  const item=id?dailyChecklistItems().find(entry=>String(entry.id)===String(id)):null;
  if(id && !item){ toast('⚠️ این کار برای امروز پیدا نشد'); return; }
  window.__dailyChecklistEditingId=item?String(item.id):null;
  document.getElementById('dailyChecklistModalTitle').textContent=item?'✏️ ویرایش کار روزانه':'☑️ کار جدید';
  document.getElementById('dailyChecklistTitle').value=item?.title||'';
  document.getElementById('dailyChecklistDescription').value=item?.description||'';
  document.querySelectorAll('#dailyChecklistPriority .chip-opt').forEach(chip=>{
    chip.classList.toggle('sel',chip.dataset.v===(item?.priority||'medium'));
  });
  openModal('dailyChecklistModalBg');
}
function saveDailyChecklistItem(){
  const title=String(document.getElementById('dailyChecklistTitle')?.value||'').trim();
  if(!title){ toast('✍️ عنوان کار را بنویس'); return; }
  const priority=document.querySelector('#dailyChecklistPriority .chip-opt.sel')?.dataset.v||'medium';
  const description=String(document.getElementById('dailyChecklistDescription')?.value||'').trim().slice(0,1600);
  const id=window.__dailyChecklistEditingId;
  if(id){
    const item=dailyChecklistItems().find(entry=>String(entry.id)===String(id));
    if(!item){ closeModal('dailyChecklistModalBg'); return; }
    item.title=title.slice(0,120);
    item.description=description;
    item.priority=DAILY_CHECKLIST_PRIORITIES.includes(priority)?priority:'medium';
  } else {
    dailyChecklistItems().push({id:uid(),title:title.slice(0,120),description,priority:DAILY_CHECKLIST_PRIORITIES.includes(priority)?priority:'medium',done:false,created:Date.now(),doneAt:null});
  }
  window.__dailyChecklistEditingId=null;
  closeModal('dailyChecklistModalBg');
  save();
  renderDailyChecklist();
}
function openDailyChecklistDetails(id,date=todayISO(),readOnly=false){
  const item=(DB.dailyChecklists?.[date]||[]).find(entry=>String(entry.id)===String(id));
  if(!item) return;
  window.__dailyChecklistDetail={id:String(item.id),date,readOnly:!!readOnly||date!==todayISO()};
  renderDailyChecklistDetails();
  openModal('dailyChecklistDetailsModalBg');
}
function renderDailyChecklistDetails(){
  const current=window.__dailyChecklistDetail;
  if(!current) return;
  const item=(DB.dailyChecklists?.[current.date]||[]).find(entry=>String(entry.id)===String(current.id));
  if(!item){ closeModal('dailyChecklistDetailsModalBg'); return; }
  const priority=DAILY_CHECKLIST_PRIORITIES.includes(item.priority)?item.priority:'medium';
  const title=document.getElementById('dailyChecklistDetailsTitle');
  if(title) title.textContent=item.title||'☑️ کار روزانه';
  const meta=document.getElementById('dailyChecklistDetailsMeta');
  if(meta) meta.innerHTML=`<span class="pill ${priority}">${DAILY_CHECKLIST_PRIORITY_LABELS[priority]}</span><span class="pill ${item.done?'done-label':'st-notstarted'}">${item.done?'✓ انجام شده':'⬜ انجام نشده'}</span><span class="pill">📅 ${isoToJalaliText(current.date)}</span>`;
  const desc=document.getElementById('dailyChecklistDetailsDescription');
  if(desc) desc.innerHTML=item.description?`<div class="daily-checklist-details-note">${esc(item.description).replace(/\n/g,'<br>')}</div>`:'<div class="muted">📝 توضیحی برای این کار ثبت نشده.</div>';
  const actions=document.getElementById('dailyChecklistDetailsActions');
  if(actions) actions.style.display=current.readOnly?'none':'';
  const toggle=document.getElementById('dailyChecklistDetailsToggle');
  if(toggle){
    toggle.textContent=item.done?'↩️':'✅';
    toggle.title=item.done?'برگرداندن به انجام‌نشده':'انجام شد';
    toggle.setAttribute('aria-label', toggle.title);
  }
}
function toggleDailyChecklistFromDetails(){
  const current=window.__dailyChecklistDetail;
  if(!current||current.readOnly) return;
  toggleDailyChecklistItem(current.id,current.date);
  renderDailyChecklistDetails();
}
function editDailyChecklistFromDetails(){
  const current=window.__dailyChecklistDetail;
  if(!current||current.readOnly) return;
  const id=current.id;
  closeModal('dailyChecklistDetailsModalBg');
  openDailyChecklistModal(id);
}
function deleteDailyChecklistFromDetails(){
  const current=window.__dailyChecklistDetail;
  if(!current||current.readOnly) return;
  const item=(DB.dailyChecklists?.[current.date]||[]).find(entry=>String(entry.id)===String(current.id));
  if(!item||!confirm('این کار روزانه حذف بشه؟')) return;
  DB.dailyChecklists[current.date]=DB.dailyChecklists[current.date].filter(entry=>String(entry.id)!==String(current.id));
  window.__dailyChecklistDetail=null;
  closeModal('dailyChecklistDetailsModalBg');
  save();
  renderDailyChecklist();
}
function toggleDailyChecklistItem(id,date=todayISO()){
  if(date!==todayISO()) return;
  const item=dailyChecklistItems(date).find(entry=>String(entry.id)===String(id));
  if(!item) return;
  item.done=!item.done;
  item.doneAt=item.done?Date.now():null;
  save();
  renderDailyChecklist();
}
/* =============================================================
   v20: the per-day calendar plan («برنامه روز») was removed.

   The old data stays untouched in DB.dayPlans (loadStore still
   normalises it) so nothing is lost if it is ever needed again,
   but no UI, no rendering and no handlers read it any more.
   ============================================================= */

/* ============ CHARTS (self-contained, no external library) ============ */
function last7(){ const arr=[]; for(let i=6;i>=0;i--){ const d=new Date(); d.setDate(d.getDate()-i); arr.push(dateToLocalISO(d)); } return arr; }
function cssVar(name){ return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function setupCanvas(canvas, cssHeight){
  const dpr = window.devicePixelRatio||1;
  const w = canvas.parentElement.clientWidth - 4;
  canvas.width = Math.max(w,50)*dpr; canvas.height = cssHeight*dpr;
  canvas.style.width = '100%'; canvas.style.height = cssHeight+'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,cssHeight);
  return {ctx, w, h:cssHeight};
}
function roundRect(ctx,x,y,w,h,r){
  if(h<=0){ return; }
  r = Math.min(r, w/2, h/2);
  ctx.beginPath();
  ctx.moveTo(x+r,y);
  ctx.arcTo(x+w,y,x+w,y+h,r);
  ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r);
  ctx.arcTo(x,y,x+w,y,r);
  ctx.closePath();
}
function drawBarChart(canvas, labels, values, color){
  const {ctx,w,h} = setupCanvas(canvas, 180);
  const line = cssVar('--line'), dim = cssVar('--txt-dim2');
  const padL=8, padR=8, padT=12, padB=24;
  const plotW = w-padL-padR, plotH = h-padT-padB;
  const maxVal = Math.max(...values, 1);
  ctx.strokeStyle = line; ctx.lineWidth = 1; ctx.font = '10px Segoe UI, Tahoma, sans-serif'; ctx.fillStyle = dim;
  for(let i=0;i<=3;i++){
    const y = padT + plotH - (plotH*i/3);
    ctx.beginPath(); ctx.moveTo(padL,y); ctx.lineTo(w-padR,y); ctx.stroke();
  }
  const n = values.length, slot = plotW/n, barW = slot*0.5;
  values.forEach((v,i)=>{
    const bh = maxVal? (v/maxVal)*plotH : 0;
    const x = padL + i*slot + (slot-barW)/2;
    const y = padT + plotH - bh;
    ctx.fillStyle = color;
    roundRect(ctx, x, y, barW, bh, 5); ctx.fill();
    ctx.fillStyle = dim; ctx.textAlign='center';
    ctx.fillText(labels[i], x+barW/2, h-8);
  });
}
/* v21.4: drawLineChart / drawDoughnut / drawHBarChart / renderCharts are gone.
   renderCharts() had not been called since the v20 cleanup removed its four
   canvases (chartTasks, chartHabits, chartPriority, chartGoals), so all it
   could do was throw on null. drawBarChart, last7, setupCanvas, cssVar and
   roundRect stay — the Pomodoro chart still draws with them. */

/* ============ EXPORT / IMPORT ============ */
function buildBackupPayload(){
  const payload=JSON.parse(JSON.stringify(DB));
  payload.uiSettings={
    fontSize:localStorage.getItem('lifePlannerFontSize_v2')||localStorage.getItem('lifePlannerFontSize_v1')||'medium',
    activeTheme:localStorage.getItem(THEME_KEY)||'dark',
    uiScale:localStorage.getItem('lifePlannerUIScale_v1')||'medium',
    phoneLayout:localStorage.getItem('lifePlannerPhoneLayout_v1')||'0',
    pinnedNav:[...PINNED_VIEWS],
    pinnedNavCount:PINNED_VIEW_COUNT,
    pinnedNavExtra:[...PINNED_VIEWS_EXTRA],
    /* v16.2: the Performance switch travels with the backup like the other UI settings */
    perfMode:localStorage.getItem('lifePlannerPerfMode_v1')||'',
    /* v22: the Liquid Glass switch travels too ('' = never touched) */
    liquidGlass:localStorage.getItem('lifePlannerLiquidGlass_v1')||''
  };
  return payload;
}
function exportBackup(){
  const blob = new Blob([JSON.stringify(buildBackupPayload(),null,2)], {type:'application/json'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'life-planner-backup.json'; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  toast('⬇️ فایل پشتیبان دانلود شد');
}
async function shareBackup(){
  const fileName = 'life-planner-backup.json';
  const blob = new Blob([JSON.stringify(buildBackupPayload(),null,2)], {type:'application/json'});
  try{
    const file = new File([blob], fileName, {type:'application/json'});
    if(navigator.canShare && navigator.canShare({files:[file]})){
      await navigator.share({ files:[file], title:'پشتیبان برنامه‌ریز هوشمند زندگی', text:'فایل پشتیبان — این رو یه‌جای امن (گوگل‌درایو، ایمیل و...) نگه‌دار.' });
      toast('✅ ارسال شد');
      return;
    }
  }catch(e){
    if(e && e.name==='AbortError') return; // user cancelled the share sheet, not an error
  }
  // fallback: browser doesn't support file sharing — just download instead
  exportBackup();
  toast('این مرورگر اشتراک‌گذاری مستقیم رو پشتیبانی نمی‌کنه — فایل دانلود شد، خودت بفرستش به فضای ابری 📤');
}
const _shareBtn = document.getElementById('shareBtn'); if(_shareBtn) _shareBtn.onclick = shareBackup;
const _exportBtn = document.getElementById('exportBtn'); if(_exportBtn) _exportBtn.onclick = exportBackup;
const _importBtn = document.getElementById('importBtn'); if(_importBtn) _importBtn.onclick = ()=> document.getElementById('importFile').click();
document.getElementById('importFile').onchange = (e)=>{
  const file = e.target.files[0]; if(!file) return;
  const reader = new FileReader();
  reader.onload = ()=>{
    try{
      const parsed = JSON.parse(reader.result);
      // validate it's actually a life planner backup
      if(typeof parsed !== 'object' || parsed === null || !('tasks' in parsed)){
        toast('⚠️ فایل نامعتبر است — بک‌آپ لایف پلنر نیست'); return;
      }
      DB = parsed;
      DB.rewards = Array.isArray(DB.rewards) ? DB.rewards : [];
      DB.dailyChecklists = normalizeDailyChecklists(DB.dailyChecklists);
      /* v24.11: manual You VS You entries — older backups simply have none */
      if(!DB.yvyDaily || typeof DB.yvyDaily !== 'object' || Array.isArray(DB.yvyDaily)) DB.yvyDaily = {};
      const restoredUI = (parsed.uiSettings && typeof parsed.uiSettings==='object') ? parsed.uiSettings : null;
      if(restoredUI){
        if(restoredUI.fontSize) localStorage.setItem('lifePlannerFontSize_v2',restoredUI.fontSize);
        if(restoredUI.uiScale) localStorage.setItem('lifePlannerUIScale_v1',restoredUI.uiScale);
        if(restoredUI.phoneLayout === '0' || restoredUI.phoneLayout === '1'){
          localStorage.setItem('lifePlannerPhoneLayout_v1',restoredUI.phoneLayout);
          if(window.applyPhoneLayout) window.applyPhoneLayout();
        }
        if(restoredUI.activeTheme && THEME_META[restoredUI.activeTheme]) useTheme(restoredUI.activeTheme);
        if(Array.isArray(restoredUI.pinnedNav)){
          const restoredNav=restoredUI.pinnedNav;
          const validNav=restoredNav.length>=PINNED_NAV_MIN && restoredNav.length<=PINNED_NAV_MAX &&
            restoredNav.every(id=>PINNED_NAV_OPTIONS.some(o=>o.id===id)) &&
            new Set(restoredNav).size===restoredNav.length;
          if(validNav){
            const requestedCount=Number(restoredUI.pinnedNavCount);
            const count=Number.isInteger(requestedCount) && requestedCount>=PINNED_NAV_MIN && requestedCount<=PINNED_NAV_MAX
              ? Math.min(requestedCount,restoredNav.length) : restoredNav.length;
            const selected=restoredNav.slice(0,count);
            localStorage.setItem(PINNED_NAV_KEY,JSON.stringify(selected));
            localStorage.setItem(PINNED_NAV_COUNT_KEY,String(selected.length));
          }
        }
        if(Array.isArray(restoredUI.pinnedNavExtra) && restoredUI.pinnedNavExtra.length<=PINNED_NAV_EXTRA_MAX){
          localStorage.setItem(PINNED_NAV_EXTRA_KEY,JSON.stringify(restoredUI.pinnedNavExtra));
        }
        PINNED_VIEWS=getPinnedNav();
        PINNED_VIEW_COUNT=PINNED_VIEWS.length;
        localStorage.setItem(PINNED_NAV_COUNT_KEY,String(PINNED_VIEW_COUNT));
        PINNED_VIEWS_EXTRA=getPinnedNavExtra();
        /* v16.2: restore the Performance switch (js/v162.js applies the class) */
        if(restoredUI.perfMode) localStorage.setItem('lifePlannerPerfMode_v1',restoredUI.perfMode);
        try{ if(window.lpV162){ window.lpV162.applyPerfMode(); window.lpV162.syncPerfUI(); } }catch(_){ }
        /* v22: restore the Liquid Glass switch (js/v22.js applies the class) */
        if(restoredUI.liquidGlass) localStorage.setItem('lifePlannerLiquidGlass_v1',restoredUI.liquidGlass);
        try{ if(window.lpV22){ window.lpV22.applyLiquidGlass(); window.lpV22.syncLiquidUI(); } }catch(_){ }
      }
      DB.notes = Array.isArray(DB.notes)?DB.notes:[];
      DB.events = Array.isArray(DB.events)?DB.events:[];
      DB.notes.forEach(n=>{ if(typeof n.pinned!=='boolean') n.pinned=false; if(!n.updatedAt) n.updatedAt=n.date||todayISO(); });
      DB.events.forEach(e=>{ if(typeof e.reminder!=='boolean') e.reminder=false; if(typeof e.active!=='boolean') e.active=true; });
      // run migration guards (same as after loadStore)
      if(!DB.quest){ DB.quest = { current:null, nextAt: Date.now()+60*60*1000, waitStart: Date.now(), bags:{} }; }
      if(DB.quest.waitStart===undefined) DB.quest.waitStart = Date.now();
      /* v17: a backup written before v17 simply comes back with «مرخصی» off */
      if(typeof DB.quest.leave!=='boolean') DB.quest.leave = false;
      rebasePendingQuestWait();
      if(!DB.stats){ DB.stats = { tasksCompleted:0, questsCompleted:0, bestStreak:0 }; }
      if(DB.stats.perfectDays===undefined) DB.stats.perfectDays = 0;
      if(DB.stats.questsCompletedByDate===undefined) DB.stats.questsCompletedByDate = {};
      if(DB.stats.totalXPEarned===undefined) DB.stats.totalXPEarned = 0;
      if(DB.stats.weeklyPerfectUnlocked===undefined) DB.stats.weeklyPerfectUnlocked = false;
      if(!DB.dailyGoalProgress) DB.dailyGoalProgress = {};
      if(!DB.perfectDayHistory) DB.perfectDayHistory = {};
      if(!DB.pomodoro){ DB.pomodoro = { settings:{focusMin:25, breakMin:5, goalMinutes:0}, session:null, history:{}, pendingNext:null }; }
      if(DB.pomodoro.pendingNext===undefined) DB.pomodoro.pendingNext = null;
      if(!DB.motivation || typeof DB.motivation!=='object') DB.motivation = { mood:'energize', custom:'', decks:{} };
      if(typeof DB.motivation.custom!=='string') DB.motivation.custom = '';
      if(!DB.motivation.decks || typeof DB.motivation.decks!=='object' || Array.isArray(DB.motivation.decks)) DB.motivation.decks = {};
      if(DB.xpWallet===undefined) DB.xpWallet = DB.stats.totalXPEarned||0;
      if(!DB.xpBoost) DB.xpBoost = { activeUntil:0 };
      if(DB.streakShields===undefined) DB.streakShields = 0;
      if(DB.streakShieldActive===undefined) DB.streakShieldActive = true;
      if(!DB.cityBonusItems) DB.cityBonusItems = [];
      if(!DB.themes) DB.themes = { owned:['dark','light'] };
      if(DB.lastBackupReminder===undefined) DB.lastBackupReminder = Date.now();
      if(DB.lastAutoBackupAt===undefined) DB.lastAutoBackupAt = Date.now();
      if(DB.skillPoints===undefined) DB.skillPoints = 0;
      if(!DB.skillTiers) DB.skillTiers = { pomoXp:0, questXp:0, shopDiscount:0, luckyBox:0, criticalBonus:0, streakGuard:0, questCooldown:0 };
      if(DB.skillTiers.questCooldown===undefined) DB.skillTiers.questCooldown = 0;
      if(!DB.boss) DB.boss = { active:null, nextAvailableAt: Date.now() };
      if(!DB.crisis) DB.crisis = { active:false, deadlineAt:0, cooldownUntil:0 };
      // ensure tasks have extraDeadlines, subtasks, workflow status and inbox flag
      (DB.tasks||[]).forEach(t=>{
        if(!Array.isArray(t.extraDeadlines)) t.extraDeadlines=[];
        if(!Array.isArray(t.subtasks)) t.subtasks=[];
        if(!t.status) t.status='notstarted';
        if(typeof t.inbox !== 'boolean') t.inbox = false;
      });
      localStorage.setItem(STORE_KEY, JSON.stringify(DB));
      renderPinnedNav();
      renderAll();
      toast('✅ بازیابی کامل شد — ' + (DB.tasks||[]).length + ' تسک بازگردانده شد');
    }
    catch(err){
      console.error('Import error:', err);
      toast('⚠️ فایل نامعتبر است — ' + (err.message||''));
    }
  };
  reader.readAsText(file, 'utf-8');
};

/* ============ DASHBOARD RENDER ============ */
function renderDashboard(){
  const hour = new Date().getHours();
  const greet = hour<5?'شب‌بخیر 🌙': hour<12?'صبح‌بخیر ☀️': hour<18?'ظهر‌بخیر 🌤️':'عصر‌بخیر 🌆';
  const g=document.getElementById('greetTitle'); if(g) g.textContent=greet;
  const ts=document.getElementById('todayStr'); if(ts) ts.textContent=new Date().toLocaleDateString('fa-IR', {weekday:'long', year:'numeric', month:'long', day:'numeric'});
  renderMotivation();
  if(typeof window.renderDashboardRewards==='function') window.renderDashboardRewards();
}

/* ============ RENDER ALL ============ */
/* PERF: renders for hidden views are skipped — rebuilding every subsystem on
   each save() was the single biggest source of interaction jank on phones
   (the calendar grid alone is ~130 nodes). showView() re-renders the incoming
   view via renderView(), so a view is always fresh when it appears, and the
   dashboard widgets owned by other renderers (today tasks / habit & goal
   minis) are refreshed directly while the dashboard is the active view. */
function viewActive(id){ const el=document.getElementById('view-'+id); return !!(el && el.classList.contains('active')); }
function renderView(v){
  const jobs = {
    dashboard: ()=>{ renderXP(); renderDashboard(); renderTodayWidget(); renderQuestBox(); },
    tasks:     ()=>renderTasks(document.querySelector('#taskFilters .sel')?.dataset.f || 'all'),
    'daily-checklist': ()=>renderDailyChecklist(),
    calendar:  ()=>renderCalendar(),
    habits:    ()=>renderHabits(),
    goals:     ()=>renderGoals(),
    rewards:   ()=>{ if(typeof window.renderRewards==='function') window.renderRewards(); },
    notes:     ()=>renderNotes(),
    profile:   ()=>renderProfile(),
    pomodoro:  ()=>{ renderPomoUI(); renderPomoStats(); if(pomoTab==='stats') renderPomoChart(); },
    shop:      ()=>renderXPShop(),
    skills:    ()=>renderSkillTree(),
    boss:      ()=>renderBossContent(),
    yvy:       ()=>renderYVY(),
    settings:  ()=>{ if(typeof renderSettings==='function') renderSettings(); if(typeof renderPomoNotifyStatus==='function') renderPomoNotifyStatus(); }
  };
  const job = jobs[v];
  if(job){ try{ job(); }catch(err){ console.error('[Life Planner render error]', v, err); } }
}
function renderAll(){
  // Keep the app alive if one independent renderer encounters a bad/old state.
  // This is deliberately defensive: it does not change the UI or data model.
  const onDashboard = viewActive('dashboard');
  const jobs = [
    ['XP', ()=>renderXP()],
    ['Tasks', ()=>{ if(viewActive('tasks')) renderTasks(document.querySelector('#taskFilters .sel')?.dataset.f || 'all'); else if(onDashboard) renderTodayWidget(); }],
    ['Daily checklist', ()=>{ if(viewActive('daily-checklist')) renderDailyChecklist(); }],
    ['Habits', ()=>{ if(viewActive('habits')) renderHabits(); }],
    ['Goals', ()=>{ if(viewActive('goals')) renderGoals(); }],
    ['Rewards', ()=>{ if(viewActive('rewards') && typeof window.renderRewards==='function') window.renderRewards(); }],
    ['Notes', ()=>{ if(viewActive('notes')) renderNotes(); }],
    ['Calendar', ()=>{ if(viewActive('calendar') && !lpGestureBusy()) renderCalendar(); }],
    ['Dashboard', ()=>{ if(onDashboard) renderDashboard(); }],
    ['Quest', ()=>{ if(onDashboard) renderQuestBox(); }],
    ['Profile', ()=>{ if(viewActive('profile')) renderProfile(); }],
    ['Pomodoro UI', ()=>{ if(viewActive('pomodoro')) renderPomoUI(); }],
    ['Pomodoro stats', ()=>{ if(viewActive('pomodoro')) renderPomoStats(); }],
    ['Skills', ()=>{ if(viewActive('skills')) renderSkillTree(); }],
    ['Boss', ()=>{ if(viewActive('boss')) renderBossContent(); }],
    ['YVY', ()=>{ if(viewActive('yvy')) renderYVY(); }],
    ['Settings', ()=>{ if(viewActive('settings') && typeof renderSettings==='function') renderSettings(); }]
  ];
  for(const [name, job] of jobs){
    try { job(); }
    catch(err){
      console.error('[Life Planner render error]', name, err);
    }
  }
  // v16.3: keep inbox red badge fresh across every view
  try{ renderInboxBadges(); }catch(_){}
}
checkStreakShields();
renderPinnedNav();
/* v24.28: normalize a pending quest wait left by an old build HERE — after
   every const/function in this file is initialized, the store is fully
   migrated and just before the first render. Calling it during the early
   store migration (v24.27) crashed boot for upgrading users. */
rebasePendingQuestWait();
window.__lpBooted = true;
renderAll();
startEventReminderScheduler();
setInterval(()=>{ const cv=document.getElementById('view-calendar'); if(cv&&cv.classList.contains('active')&&!lpGestureBusy()) renderCalendar(); },30000);
function scheduleCalendarMinuteTick(){
  const now=new Date();
  const delay=60000-now.getSeconds()*1000-now.getMilliseconds()+20;
  setTimeout(()=>{
    const cv=document.getElementById('view-calendar');
    if(cv&&cv.classList.contains('active'))updateCalendarNowMarker();
    scheduleCalendarMinuteTick();
  },Math.max(20,delay));
}
scheduleCalendarMinuteTick();
setInterval(()=>{
  if(viewActive('daily-checklist') && dailyChecklistRenderedDate!==todayISO()) renderDailyChecklist();
},60000);
document.addEventListener('visibilitychange',()=>{
  const cv=document.getElementById('view-calendar');
  if(!document.hidden&&cv&&cv.classList.contains('active'))updateCalendarNowMarker();
});
const DAY_MS = 24*60*60*1000;
function autoLocalBackup(){
  if(Date.now() - (DB.lastAutoBackupAt||0) < DAY_MS) return;
  try{
    exportBackup();
    DB.lastAutoBackupAt = Date.now();
    localStorage.setItem(STORE_KEY, JSON.stringify(DB));
  }catch(e){ /* auto backup failed silently, the daily reminder modal is the fallback */ }
}
/* the backup reminder now rings once a week instead of every day */
const WEEK_MS = 7*DAY_MS;
function checkBackupReminder(){
  if(Date.now() - (DB.lastBackupReminder||0) >= WEEK_MS){
    openModal('backupReminderModalBg');
    DB.lastBackupReminder = Date.now();
    localStorage.setItem(STORE_KEY, JSON.stringify(DB));
  }
}
setTimeout(autoLocalBackup, 1200);
setTimeout(checkBackupReminder, 2200);
setTimeout(checkBossTrigger, 2600);
applyCrisisTheme(DB.crisis.active);
checkCriticalCrisis();

/* ============ APP UPDATE CHECK ============ */
const LP_APP_VERSION='25.2';
let lpUpdateShown=false;
function showLifePlannerUpdate(v){
  if(lpUpdateShown)return;
  lpUpdateShown=true;
  const x=document.createElement('div');
  x.id='lpUpdateNotice'; x.dir='rtl';
  x.style.cssText='position:fixed;left:12px;right:12px;bottom:74px;z-index:99999;background:var(--bg2);border:1px solid var(--neon);border-radius:14px;padding:12px;box-shadow:0 10px 35px rgba(0,0,0,.3);display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;';
  x.innerHTML=`<div><b>🆕 نسخه جدید Life Planner</b><div style="color:var(--txt-dim)">نسخه ${esc(v)} آماده است.</div></div><button class="btn" id="lpUpdateNow">به‌روزرسانی</button>`;
  document.body.appendChild(x);
  document.getElementById('lpUpdateNow').onclick=async()=>{
    /* v20.1: ask the worker for a new build, wait (briefly) for it to take
       control, then reload. If anything stalls, reload anyway — the reloaded
       page fetches CSS/JS with a fresh ?v= query, so it can never show the
       previous release out of an old cache. */
    const btn=document.getElementById('lpUpdateNow');
    if(btn){ btn.disabled=true; btn.textContent='در حال به‌روزرسانی…'; }
    try{
      if(window.lpForceUpdate){ await window.lpForceUpdate(); return; }
    }catch(_){}
    try{
      const reg=await navigator.serviceWorker?.getRegistration();
      if(reg) await reg.update();
    }catch(_){}
    location.reload();
  };
}
async function checkLifePlannerUpdate(){
  try{
    const r=await fetch('app-version.json?t='+Date.now(),{cache:'no-store'});
    if(!r.ok)return;
    const v=String((await r.json()).version||'');
    if(v&&v!==LP_APP_VERSION)showLifePlannerUpdate(v);
  }catch(_){}
}
/* PERF: the update check now runs only from enhancements.js (one network
   poll every 3 minutes instead of two identical ones). */
/* ============ PWA / OFFLINE ============ */
if('serviceWorker' in navigator){
  window.addEventListener('load', ()=>{
    ensureNotificationRegistration();
  });
}
