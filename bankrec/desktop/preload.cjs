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
  onFlushRequest: cb => { flushCb = cb; },
  flushed: () => ipcRenderer.send('bankrec:flushed'),
});
