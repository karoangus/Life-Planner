'use strict';
/* Life Planner — Electron preload: the only bridge between the
   (isolated) renderer and the main process. The renderer only ever
   sees window.electronShell — no Node, no fs, no child_process. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronShell', {
  platform: 'windows',

  /** { platform, version, installed, packaged, manifestUrl, releasesPage } */
  getInfo: () => ipcRenderer.invoke('shell:get-info'),

  /** Open an http(s) URL in the system browser (update downloads etc.). */
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),

  /** v24.29: show a REAL native toast from the main process. Returns
      a Promise<boolean> (true when the toast was handed to the OS). */
  nativeNotify: (title, body) => ipcRenderer.invoke('shell:notify', title, body),

  /** Run the update check (manifest + electron-updater). Resolves with a snapshot. */
  checkUpdate: () => ipcRenderer.invoke('shell:update-check'),

  /** Start the differential download of the new installer. */
  downloadUpdate: () => ipcRenderer.invoke('shell:update-download'),

  /** Quit and install the downloaded update. */
  installUpdate: () => ipcRenderer.invoke('shell:update-install'),

  /** Subscribe to push update-state snapshots. Returns an unsubscribe fn. */
  onState(cb) {
    const listener = (_e, state) => { try { cb(state); } catch (_) { /* noop */ } };
    ipcRenderer.on('shell:update-state', listener);
    return () => ipcRenderer.removeListener('shell:update-state', listener);
  }
});
