'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const info = ipcRenderer.sendSync('bankrec:info'); // { dataDir, backupDir, version }
let flushCb = () => ipcRenderer.send('bankrec:flushed');
ipcRenderer.on('bankrec:flush', () => flushCb());
contextBridge.exposeInMainWorld('bankrecDesktop', {
  ...info,
  openDataFolder: () => ipcRenderer.invoke('bankrec:openDataFolder'),
  writeAutoBackup: json => ipcRenderer.invoke('bankrec:autoBackup', json),
  listAutoBackups: () => ipcRenderer.invoke('bankrec:listBackups'),
  openBackupFolder: () => ipcRenderer.invoke('bankrec:openBackupFolder'),
  openReleases: () => ipcRenderer.invoke('bankrec:openReleases'),
  setDark: dark => ipcRenderer.send('bankrec:dark', !!dark),
  updateState: () => ipcRenderer.invoke('bankrec:updateState'),
  onUpdate: cb => { ipcRenderer.on('bankrec:update', (_e, st) => cb(st)); },
  checkForUpdate: () => ipcRenderer.invoke('bankrec:checkUpdate'),
  setAutoUpdate: on => ipcRenderer.invoke('bankrec:autoUpdate', !!on),
  setUpdateKey: key => ipcRenderer.invoke('bankrec:updateKey', String(key ?? '')),
  installUpdate: () => ipcRenderer.invoke('bankrec:installUpdate'),
  onFlushRequest: cb => { flushCb = cb; },
  flushed: () => ipcRenderer.send('bankrec:flushed'),
});
