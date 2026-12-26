'use strict';
/* ============================================================
   Life Planner — Electron main process (Windows shell)

   The desktop app is the EXACT same web app (index.html + js/ +
   css/ + audio/ …) served from a local loopback HTTP server, so
   everything — service worker, fetch('app-version.json'),
   localStorage, RTL UI, sounds — behaves exactly like the PWA.
   The shell adds only:
     • a Chromium window (pixel-identical rendering to the web app)
     • update logic:
         1) manifest check — update-manifest.json (GitHub Pages),
            a few hundred bytes, drives the settings indicator;
         2) electron-updater — differential (block-map) download of
            the new installer when global internet is available.
     • a minimal auto-hidden Edit/View menu (copy/paste, devtools).
   No app feature is added or removed by this wrapper.
   ============================================================ */
const { app, BrowserWindow, Menu, ipcMain, shell, net, Tray, nativeImage, Notification: NativeNotification } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

const APP_ROOT = app.isPackaged
  ? path.join(process.resourcesPath, 'app.asar')
  : path.resolve(__dirname, '..');

const USER_MODEL_ID = 'com.karoangus.lifeplanner';
const MANIFEST_URL = 'https://karoangus.github.io/Life-Planner/update-manifest.json';
const RELEASES_PAGE = 'https://github.com/karoangus/Life-Planner/releases/latest';
const CHECK_INTERVAL_MS = 15 * 60 * 1000; // same cadence as the PWA's own poll

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8'
};

let win = null;
let server = null;
let appOrigin = '';
let autoUpdater = null;
let tray = null;
let quitFromTray = false;
let notifyIcon = null;
let dlWatchdog = null;

/* The app calls itself "24.23" while package.json says "24.23.0".
   Normalize to the app's language before comparing versions. */
function normVersion(v) { return String(v || '').trim().replace(/\.0$/, ''); }
function installedVersion() { return normVersion(app.getVersion()); }

/* ---------------- static server (127.0.0.1 only) ---------------- */

/* IMPORTANT — the port must be FIXED, never random.
   Chromium keeps localStorage / IndexedDB / service workers per ORIGIN,
   and the PORT is part of the origin
   (http://127.0.0.1:41731 is a different storage realm than :52314).
   The old code used listen(0) → the OS picked a random free port on
   EVERY launch → every start was a brand-new, EMPTY origin → the whole
   app looked "reset" (all saved data gone). A fixed port makes the
   origin stable, so everything the user saved survives between
   launches.
   The fallback list (then, as a last resort, a random port) only covers
   the virtually impossible case where a foreign program is holding all
   preferred ports. */
const PREFERRED_PORTS = [41731, 41732, 41733];

function handleRequest(req, res) {
  try {
    let p = decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]);
    if (p === '/' || p === '') p = '/index.html';
    const filePath = path.normalize(path.join(APP_ROOT, p));
    if (filePath !== APP_ROOT && !filePath.startsWith(APP_ROOT + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('forbidden');
      return;
    }
    fs.stat(filePath, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      fs.createReadStream(filePath)
        .on('error', () => { try { res.destroy(); } catch (_) { /* noop */ } })
        .pipe(res);
    });
  } catch (_) {
    try { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('error'); } catch (_) { /* noop */ }
  }
}

function startServer() {
  return new Promise((resolve, reject) => {
    const attempt = (i) => {
      const s = http.createServer(handleRequest);
      const port = i < PREFERRED_PORTS.length ? PREFERRED_PORTS[i] : 0;
      s.on('error', (err) => {
        if (err && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
          if (port === 0) { reject(err); return; }
          console.warn('[life-planner] local port ' + PREFERRED_PORTS[i] + ' is busy — trying the next one');
          attempt(i + 1);
          return;
        }
        reject(err);
      });
      if (port === 0) {
        console.warn('[life-planner] all preferred local ports are busy — using a random port; saved data will NOT persist on this launch');
      }
      s.listen(port, '127.0.0.1', () => { server = s; resolve(s.address().port); });
    };
    attempt(0);
  });
}

/* ---------------- update state (shared snapshot) ---------------- */
const up = {
  manifest: null,          // last successful manifest payload
  latest: '',              // latest version string (normalized)
  manifestPhase: 'idle',   // idle | checking | up-to-date | available | error
  auPhase: 'idle',         // electron-updater pipeline phase
  auProgress: 0,
  autoAvailable: false
};

function currentPhase() {
  if (up.auPhase === 'downloading' || up.auPhase === 'ready' || up.auPhase === 'available') return up.auPhase;
  return up.manifestPhase || 'idle';
}

function snapshot() {
  return {
    platform: 'windows',
    installed: installedVersion(),
    phase: currentPhase(),
    latest: up.latest,
    progress: up.auProgress,
    manifest: up.manifest,
    auto: up.autoAvailable
  };
}

function broadcast() {
  if (win && !win.isDestroyed()) {
    try { win.webContents.send('shell:update-state', snapshot()); } catch (_) { /* noop */ }
  }
}

function fetchManifest() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) { /* noop */ } }, 10000);
  return net.fetch(MANIFEST_URL, { cache: 'no-store', signal: ctrl.signal })
    .then(res => {
      if (!res.ok) throw new Error('http ' + res.status);
      return res.json();
    })
    .finally(() => clearTimeout(timer));
}

function checkManifest() {
  up.manifestPhase = 'checking';
  broadcast();
  return fetchManifest()
    .then(m => {
      up.manifest = m || null;
      const latest = normVersion(m && m.version);
      if (latest && latest !== installedVersion()) {
        up.manifestPhase = 'available';
        if (!up.latest) up.latest = latest;
      } else {
        up.manifestPhase = 'up-to-date';
      }
      broadcast();
      return snapshot();
    })
    .catch(e => {
      up.manifestPhase = 'error';
      broadcast();
      return snapshot();
    });
}

/* electron-updater (differential download from the GitHub release).
   In unpackaged/dev mode this quietly does nothing. */

/* v24.29 — a stalled download must become a VISIBLE error, not an
   eternal 0%. electron-updater has no stall detection: on a national
   internet the GitHub asset CDN is unreachable, no progress event ever
   arrives, and the UI froze. 90 s without any progress = failed. */
function armDlWatchdog() {
  if (dlWatchdog) clearTimeout(dlWatchdog);
  dlWatchdog = setTimeout(() => {
    dlWatchdog = null;
    if (up.auPhase === 'downloading') {
      up.auPhase = 'dl-failed';
      up.auProgress = 0;
      broadcast();
    }
  }, 90000);
}

function initAutoUpdater() {
  try {
    const { autoUpdater: au } = require('electron-updater');
    autoUpdater = au;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.logger = { info() {}, warn() {}, error() {}, debug() {} };
    autoUpdater.on('checking-for-update', () => { up.auPhase = 'checking'; broadcast(); });
    autoUpdater.on('update-available', info => {
      up.auPhase = 'available';
      up.autoAvailable = true;
      if (info && info.version) up.latest = normVersion(info.version) || up.latest;
      broadcast();
    });
    autoUpdater.on('update-not-available', () => {
      if (up.auPhase !== 'downloading' && up.auPhase !== 'ready') up.auPhase = 'up-to-date';
      broadcast();
    });
    autoUpdater.on('download-progress', p => {
      up.auPhase = 'downloading';
      up.auProgress = Math.round((p && p.percent) || 0);
      armDlWatchdog(); // any progress keeps the stall watchdog alive
      broadcast();
    });
    autoUpdater.on('update-downloaded', () => {
      if (dlWatchdog) { clearTimeout(dlWatchdog); dlWatchdog = null; }
      up.auPhase = 'ready'; up.auProgress = 100; broadcast();
    });
    autoUpdater.on('error', () => {
      /* Missing latest.yml, no global internet, blocked CDN — surface a
         real failure when it happens mid-download, stay quiet otherwise
         (the manifest path already told the story). */
      if (up.auPhase === 'downloading') {
        if (dlWatchdog) { clearTimeout(dlWatchdog); dlWatchdog = null; }
        up.auPhase = 'dl-failed';
        up.auProgress = 0;
        broadcast();
        return;
      }
      if (up.auPhase !== 'ready') up.auPhase = 'idle';
    });
  } catch (_) {
    autoUpdater = null;
  }
}

function checkAutoUpdater() {
  return new Promise(resolve => {
    if (!autoUpdater) { resolve(); return; }
    const done = () => resolve();
    autoUpdater.on('error', done);
    try { autoUpdater.checkForUpdates().then(done, done); } catch (_) { done(); }
  });
}

/* ---------------- IPC ---------------- */
function registerIpc() {
  ipcMain.handle('shell:get-info', () => ({
    platform: 'windows',
    version: app.getVersion(),
    installed: installedVersion(),
    packaged: app.isPackaged,
    manifestUrl: MANIFEST_URL,
    releasesPage: RELEASES_PAGE
  }));

  ipcMain.handle('shell:open-external', (_e, url) => {
    const u = String(url || '');
    if (/^https?:\/\//i.test(u)) {
      try { shell.openExternal(u); return true; } catch (_) { /* noop */ }
    }
    return false;
  });

  ipcMain.handle('shell:update-check', async () => {
    try { await checkManifest(); } catch (_) { /* noop */ }
    try { await checkAutoUpdater(); } catch (_) { /* noop */ }
    return snapshot();
  });

  ipcMain.handle('shell:update-download', () => {
    if (!autoUpdater) return snapshot();
    up.auPhase = 'downloading';
    up.auProgress = 0;
    broadcast();
    armDlWatchdog();
    try { autoUpdater.downloadUpdate().catch(() => {}); } catch (_) { /* noop */ }
    return snapshot();
  });

  /* v24.29 — native toast from the MAIN process. In a packaged app the
     renderer's Web Notification / SW showNotification are unreliable
     (SW can resolve without showing anything); this one is a real
     Windows toast and it works while the window is hidden in the tray. */
  ipcMain.handle('shell:notify', (_e, title, body) => {
    try {
      let icon = notifyIcon;
      if (!icon) {
        const img = nativeImage.createFromPath(path.join(APP_ROOT, 'icon-512.png'));
        icon = img && !img.isEmpty() ? img : null;
        if (icon) notifyIcon = icon;
      }
      const n = new NativeNotification({
        title: String(title || ''),
        body: String(body || ''),
        icon: icon || undefined,
        urgency: 'normal'
      });
      n.on('click', () => { showMainWindow(); });
      n.show();
      return true;
    } catch (_) { return false; }
  });

  ipcMain.handle('shell:update-install', () => {
    if (autoUpdater) {
      try { autoUpdater.quitAndInstall(); return true; } catch (_) { /* noop */ }
    }
    app.quit();
    return true;
  });
}

/* ---------------- tray & background (Windows) ---------------- */

/* v24.27 — reminders must keep firing after the window is closed. On
   Windows the app therefore HIDES to the system tray instead of quitting:
   the renderer (and its reminder timers) stay alive, notifications keep
   appearing in the Action Center, and clicking one re-opens the window.
   Quitting happens only through the tray menu. On other platforms (and if
   tray creation fails) the old behaviour — quit when the window closes —
   is kept. */
function showMainWindow(){
  if (win && !win.isDestroyed()) {
    win.show();
    if (win.isMinimized()) win.restore();
    win.focus();
  }
}
function buildTray(){
  if (process.platform !== 'win32' || tray) return;
  try {
    let icon = nativeImage.createEmpty();
    try {
      const big = nativeImage.createFromPath(path.join(APP_ROOT, 'icon-512.png'));
      if (!big.isEmpty()) icon = big.resize({ width: 32, height: 32 });
    } catch (_) { /* fall back to the empty image — the tray still works */ }
    tray = new Tray(icon);
    tray.setToolTip('برنامه‌ریز هوشمند زندگی — فعال در پس‌زمینه');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'باز کردن برنامه', click: showMainWindow },
      { type: 'separator' },
      { label: 'خروج از برنامه', click: () => { quitFromTray = true; app.quit(); } }
    ]));
    tray.on('click', showMainWindow);
  } catch (_) { tray = null; }
}

/* ---------------- window ---------------- */
function createWindow(port) {
  appOrigin = 'http://127.0.0.1:' + port;

  win = new BrowserWindow({
    width: 540,
    height: 920,
    minWidth: 380,
    minHeight: 560,
    show: false,
    backgroundColor: '#070a14',
    title: 'برنامه‌ریز هوشمند زندگی',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });

  /* Minimal menu (auto-hidden): keeps copy/paste + devtools working. */
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: '&Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
        { role: 'delete' }, { role: 'selectAll' }
      ]
    },
    {
      label: '&View',
      submenu: [
        { role: 'reload' }, { role: 'forceReload' }, { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }, { type: 'separator' },
        { role: 'toggleDevTools' }
      ]
    }
  ]));

  /* External links (update downloads, GitHub) go to the system browser. */
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) { try { shell.openExternal(url); } catch (_) { /* noop */ } }
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(appOrigin)) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) { try { shell.openExternal(url); } catch (_) { /* noop */ } }
    }
  });

  /* Clicking a web notification re-opens the (possibly hidden) window. */
  win.webContents.on('notification-clicked', () => { showMainWindow(); });

  /* v24.29 — keep the reminder timers running at FULL speed while the
     window is hidden in the tray; without this Chromium throttles (or
     stops) background timers and event reminders get late or lost. */
  try { win.webContents.setBackgroundThrottling(false); } catch (_) { /* noop */ }

  /* v24.27: on Windows, closing the window hides it to the tray instead of
     quitting, so scheduled reminders keep running (see buildTray). */
  win.on('close', (e) => {
    if (process.platform === 'win32' && tray && !quitFromTray) {
      e.preventDefault();
      win.hide();
    }
  });

  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  win.loadURL(appOrigin + '/');
}

/* ---------------- lifecycle ---------------- */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    /* v24.27: re-launching while the app is hiding in the tray re-opens it */
    showMainWindow();
  });

  let bootPort = 0;

  app.whenReady().then(async () => {
    app.setAppUserModelId(USER_MODEL_ID);
    initAutoUpdater();
    registerIpc();
    bootPort = await startServer();
    createWindow(bootPort);
    buildTray();

    /* First silent check shortly after boot, then on the PWA cadence. */
    setTimeout(() => {
      checkManifest().catch(() => {});
      checkAutoUpdater().catch(() => {});
    }, 3000);
    setInterval(() => {
      checkManifest().catch(() => {});
      checkAutoUpdater().catch(() => {});
    }, CHECK_INTERVAL_MS);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0 && bootPort) createWindow(bootPort);
      else if (win) win.show();
    });
  });

  /* v24.27: on Windows the window "closing" just hides it to the tray
     (handled in createWindow), so this event only fires for a real quit. */
  app.on('window-all-closed', () => app.quit());
  app.on('quit', () => {
    if (server) { try { server.close(); } catch (_) { /* noop */ } }
  });
}
