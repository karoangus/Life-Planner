/* ============================================================
   Life Planner — native shell updates (Electron / Capacitor)

   Runs ONLY inside the native shells. In a browser / PWA it exits
   immediately and does nothing — the web version keeps its own
   update path (app-version.json + service worker) completely
   untouched.

   Inside the native shell it (additive — no app element is
   replaced):
     1. appends a small "🔄 به‌روزرسانی برنامه" block at the bottom
        of the "📴 آفلاین و اینترنت ملی" settings card
        (#offlineSettingsCard);
     2. fetches update-manifest.json (a few hundred bytes) and
        compares it with the installed version — on the same 15-min
        cadence the PWA itself uses;
     3. Windows: "⬇️ دانلود" opens the new installer in the system
        browser; "⚡ دانلود مستقیم" uses electron-updater's
        differential download (only the changed bytes — small);
        then "✅ نصب با ریستارت".
     4. Android: "⬇️ دانلود" opens the new APK in the system browser;
        the user installs it like any other APK.

   The check needs global internet (github.io). In national-internet
   mode the app itself works 100% offline — only this check is
   unavailable; a direct link to the GitHub release page is offered.
   ============================================================ */
(function () {
  'use strict';

  var MANIFEST_URL = 'https://karoangus.github.io/Life-Planner/update-manifest.json';
  var RELEASES_PAGE = 'https://github.com/karoangus/Life-Planner/releases/latest';
  var CHECK_INTERVAL_MS = 15 * 60 * 1000;

  function norm(v) { return String(v || '').trim().replace(/\.0$/, ''); }
  function detectElectron() {
    try { return !!(window.electronShell && window.electronShell.getInfo); } catch (_) { return false; }
  }
  function detectCapacitor() {
    try {
      return !!(window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform() === 'android');
    } catch (_) { return false; }
  }
  function capApp() {
    try { return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) || null; } catch (_) { return null; }
  }

  var kind = null; // 'electron' | 'capacitor'
  var installed = '';
  var state = { phase: 'idle', latest: '', progress: 0, manifest: null, auto: false };
  var els = {};
  var started = false;

  /* ---------------- tiny DOM helper ---------------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  /* ---------------- injected UI (additive only) ---------------- */
  function renderCard() {
    var card = document.getElementById('offlineSettingsCard');
    if (!card || document.getElementById('shellUpdateBox')) return;

    var box = el('div');
    box.id = 'shellUpdateBox';
    box.dir = 'rtl';
    box.style.cssText = 'margin-top:12px; border-top:1px dashed var(--line, rgba(255,255,255,.12)); padding-top:10px;';

    var head = el('div');
    head.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:10px;';

    var title = el('div');
    title.appendChild(el('b', null, '🔄 به‌روزرسانی برنامه'));
    var sub = el('div');
    sub.className = 'muted';
    sub.id = 'shellUpdateInstalled';
    sub.style.fontSize = '11.5px';
    sub.style.marginTop = '2px';
    var verSpan = el('span');
    verSpan.id = 'shellUpdateVer';
    sub.appendChild(document.createTextNode('نسخه نصب‌شده: '));
    sub.appendChild(verSpan);
    title.appendChild(sub);

    var checkBtn = el('button', 'btn ghost');
    checkBtn.type = 'button';
    checkBtn.id = 'shellUpdateCheckBtn';
    checkBtn.textContent = 'بررسی';
    checkBtn.style.whiteSpace = 'nowrap';

    head.appendChild(title);
    head.appendChild(checkBtn);

    var status = el('div');
    status.id = 'shellUpdateStatus';
    status.className = 'muted';
    status.style.cssText = 'margin-top:6px; font-size:12px; line-height:1.8;';

    var actions = el('div');
    actions.id = 'shellUpdateActions';
    actions.style.cssText = 'display:none; margin-top:8px; flex-wrap:wrap; gap:8px;';

    var dlBtn = el('button', 'btn');
    dlBtn.type = 'button';
    dlBtn.id = 'shellUpdateDownloadBtn';
    dlBtn.textContent = '⬇️ دانلود نسخه جدید';

    var directBtn = el('button', 'btn ghost');
    directBtn.type = 'button';
    directBtn.id = 'shellUpdateDirectBtn';
    directBtn.textContent = '⚡ دانلود مستقیم (کم‌حجم)';
    directBtn.style.display = 'none';

    var installBtn = el('button', 'btn');
    installBtn.type = 'button';
    installBtn.id = 'shellUpdateInstallBtn';
    installBtn.textContent = '✅ نصب با ریستارت';
    installBtn.style.display = 'none';

    actions.appendChild(dlBtn);
    actions.appendChild(directBtn);
    actions.appendChild(installBtn);

    var dlHint = el('div');
    dlHint.id = 'shellUpdateDlHint';
    dlHint.className = 'muted';
    dlHint.style.cssText = 'display:none; margin-top:6px; font-size:11px; line-height:1.8;';
    dlHint.appendChild(document.createTextNode('دانلود از GitHub فقط با اینترنت جهانی (یا پراکسی/میرر) ممکن است؛ خود برنامه ۱۰۰٪ آفلاین کار می‌کند.'));

    var errHint = el('div');
    errHint.id = 'shellUpdateErrorHint';
    errHint.className = 'muted';
    errHint.style.cssText = 'display:none; margin-top:6px; font-size:11.5px; line-height:1.9;';
    errHint.appendChild(document.createTextNode('در حالت اینترنت ملی github باز نمی‌شود؛ وقتی اینترنت جهانی داری می‌توانی از لینک زیر نسخه را دریافت کنی: '));
    var ghBtn = el('button', 'btn ghost');
    ghBtn.type = 'button';
    ghBtn.id = 'shellUpdateGithubBtn';
    ghBtn.textContent = 'لینک دانلود از GitHub';
    ghBtn.style.marginTop = '6px';
    errHint.appendChild(ghBtn);

    box.appendChild(head);
    box.appendChild(status);
    box.appendChild(actions);
    box.appendChild(dlHint);
    box.appendChild(errHint);
    card.appendChild(box);

    els = {
      ver: verSpan, status: status, actions: actions,
      dlBtn: dlBtn, directBtn: directBtn, installBtn: installBtn,
      errHint: errHint, checkBtn: checkBtn, ghBtn: ghBtn, dlHint: dlHint
    };

    checkBtn.addEventListener('click', function () { check(true); });
    dlBtn.addEventListener('click', downloadLatest);
    directBtn.addEventListener('click', directDownload);
    installBtn.addEventListener('click', installNow);
    ghBtn.addEventListener('click', function () { openExternal(RELEASES_PAGE); });

    renderState();
  }

  function renderState() {
    if (!els.status) return;
    var phase = state.phase;

    if (els.ver) els.ver.textContent = installed || '…';

    /* status line (static parts are translatable; dynamic version/percent
       live in their own spans) */
    els.status.textContent = '';
    if (phase === 'idle' || phase === 'checking') {
      els.status.appendChild(document.createTextNode('در حال بررسی آپدیت…'));
    } else if (phase === 'up-to-date') {
      els.status.appendChild(document.createTextNode('آخرین نسخه نصب است ✅'));
    } else if (phase === 'available') {
      els.status.appendChild(document.createTextNode('🆕 نسخه جدید منتشر شده است'));
      if (state.latest) {
        var s = el('span');
        s.textContent = ' (نسخه ' + state.latest + ')';
        els.status.appendChild(s);
      }
    } else if (phase === 'downloading') {
      els.status.appendChild(document.createTextNode('⬇️ در حال دریافت به‌روزرسانی… '));
      var p = el('span');
      p.id = 'shellUpdatePct';
      p.textContent = Math.round(state.progress) + '٪';
      els.status.appendChild(p);
    } else if (phase === 'ready') {
      els.status.appendChild(document.createTextNode('✅ به‌روزرسانی آماده نصب است'));
    } else if (phase === 'error') {
      els.status.appendChild(document.createTextNode('📡 بررسی آپدیت به اینترنت جهانی نیاز دارد.'));
    } else if (phase === 'dl-failed') {
      els.status.appendChild(document.createTextNode('📡 دریافت آنلاین ناکام بود — احتمالاً به اینترنت جهانی دسترسی نیست'));
    } else {
      els.status.appendChild(document.createTextNode('…'));
    }

    /* buttons */
    var showActions = (phase === 'available' || phase === 'downloading' || phase === 'ready' || phase === 'dl-failed');
    els.actions.style.display = showActions ? 'flex' : 'none';
    els.errHint.style.display = (phase === 'error' || phase === 'dl-failed') ? '' : 'none';
    els.dlHint.style.display = (phase === 'available' || phase === 'dl-failed') ? '' : 'none';
    if (!showActions) return;

    els.dlBtn.style.display = (phase === 'downloading') ? 'none' : '';
    els.directBtn.style.display = (kind === 'electron' && (phase === 'available' || phase === 'downloading' || phase === 'ready' || phase === 'dl-failed')) ? '' : 'none';
    els.installBtn.style.display = (phase === 'ready') ? '' : 'none';
    if (phase === 'downloading') {
      els.directBtn.textContent = '⚡ در حال دریافت… ' + Math.round(state.progress) + '٪';
      els.directBtn.disabled = true;
    } else {
      els.directBtn.textContent = '⚡ دانلود مستقیم (کم‌حجم)';
      els.directBtn.disabled = false;
    }
    if (phase === 'ready') {
      var pct = document.getElementById('shellUpdatePct');
      if (pct) pct.textContent = '100٪';
    }
  }

  /* ---------------- actions ---------------- */
  function openExternal(url) {
    var u = String(url || RELEASES_PAGE);
    if (kind === 'electron') {
      try { window.electronShell.openExternal(u); } catch (_) { /* noop */ }
      return;
    }
    var App = capApp();
    if (App && App.openUrl) {
      try { App.openUrl({ url: u }); return; } catch (_) { /* fall through */ }
    }
    try { window.open(u, '_blank'); } catch (_) { /* noop */ }
  }

  function downloadLatest() {
    var m = state.manifest || {};
    var part = (kind === 'electron') ? m.windows : m.android;
    openExternal((part && part.url) || RELEASES_PAGE);
  }

  function directDownload() {
    if (kind !== 'electron') return;
    try {
      els.directBtn.disabled = true;
      window.electronShell.downloadUpdate();
    } catch (_) {
      els.directBtn.disabled = false;
    }
  }

  function installNow() {
    if (kind !== 'electron') return;
    try { window.electronShell.installUpdate(); } catch (_) { /* noop */ }
  }

  /* ---------------- checks ---------------- */
  function applySnapshot(s) {
    if (!s) return;
    state.phase = s.phase || 'idle';
    if (s.latest) state.latest = String(s.latest);
    state.progress = Number(s.progress) || 0;
    if (s.manifest) state.manifest = s.manifest;
    state.auto = !!s.auto;
    if (s.installed && !installed) installed = norm(s.installed);
    renderState();
  }

  function checkElectron(manual) {
    state.phase = 'checking';
    renderState();
    try {
      window.electronShell.checkUpdate()
        .then(applySnapshot)
        .catch(function () { state.phase = 'error'; renderState(); });
    } catch (_) {
      state.phase = 'error';
      renderState();
    }
    void manual;
  }

  function checkCapacitor(manual) {
    state.phase = 'checking';
    renderState();
    var failed = false;
    var timer = setTimeout(function () {
      if (!failed) { failed = true; state.phase = 'error'; renderState(); }
    }, 12000);
    fetch(MANIFEST_URL + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('http ' + r.status);
        return r.json();
      })
      .then(function (m) {
        if (failed) return;
        failed = true;
        clearTimeout(timer);
        state.manifest = m || null;
        var latest = norm(m && m.version);
        if (latest && installed && latest !== installed) {
          state.phase = 'available';
          state.latest = latest;
        } else {
          state.phase = 'up-to-date';
        }
        renderState();
      })
      .catch(function () {
        if (!failed) { failed = true; state.phase = 'error'; renderState(); }
      });
    void manual;
  }

  function check(manual) {
    if (kind === 'electron') checkElectron(manual);
    else if (kind === 'capacitor') checkCapacitor(manual);
  }

  function getCapacitorVersion() {
    return new Promise(function (resolve) {
      var App = capApp();
      if (App && App.getInfo) {
        App.getInfo()
          .then(function (i) { resolve(norm(i && i.version)); })
          .catch(function () { resolve(''); });
        return;
      }
      resolve('');
    });
  }

  /* ---------------- boot ---------------- */
  function start() {
    if (started) return;
    started = true;

    kind = detectElectron() ? 'electron' : (detectCapacitor() ? 'capacitor' : null);
    if (!kind) {
      /* The Capacitor bridge is injected by the native side while the page
         finishes loading; retry a few times before giving up. */
      var tries = 0;
      var timer = setInterval(function () {
        tries += 1;
        if (detectCapacitor()) { clearInterval(timer); kind = 'capacitor'; start(); return; }
        if (tries >= 24) clearInterval(timer); // ~12 s
      }, 500);
      return;
    }

    renderCard();

    if (kind === 'electron') {
      try { window.electronShell.onState(applySnapshot); } catch (_) { /* noop */ }
      try {
        window.electronShell.getInfo()
          .then(function (i) { installed = norm(i && (i.installed || i.version)); renderState(); })
          .catch(function () {});
      } catch (_) { /* noop */ }
      /* the main process runs the periodic checks and pushes snapshots;
         the renderer only triggers manual checks from the button */
    } else {
      getCapacitorVersion()
        .then(function (v) { installed = v; renderState(); check(false); })
        .catch(function () { renderState(); check(false); });
      /* v25.1: the periodic check is a system-level update check, so it stays alive in the tray */
      var keep = window.lpKeepAlive || function (f) { return f; };
      setInterval(keep(function () { check(false); }), CHECK_INTERVAL_MS);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
