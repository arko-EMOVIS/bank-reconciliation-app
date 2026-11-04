'use strict';
/* BankRec for Windows: Electron around the single-file build (app/index.html).
   - Data (the page's IndexedDB) lives in %APPDATA%\BankRec; automatic backup copies in %APPDATA%\BankRec\Backups.
   - Closing the window or ending the Windows session first asks the page to finish its last save. */
const { app, BrowserWindow, ipcMain, shell, Menu, session } = require('electron');
const path = require('node:path');
const backups = require('./backups.cjs');

const FLUSH_TIMEOUT_MS = 8000;

// Same folder on every machine, whatever the product name: %APPDATA%\BankRec (set before the app is ready)
app.setName('BankRec');
app.setPath('userData', path.join(app.getPath('appData'), 'BankRec'));
const dataDir = app.getPath('userData');
const backupDir = path.join(dataDir, 'Backups');
const indexFile = path.join(__dirname, 'app', 'index.html');

let win = null;

/** Ask the page to finish its pending save and answer; give up after a few seconds so a hung page can't block closing. */
function requestFlush(w) {
  return new Promise(resolve => {
    if (!w || w.isDestroyed() || w.webContents.isDestroyed() || w.webContents.isCrashed()) return resolve();
    let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(timer); ipcMain.removeListener('bankrec:flushed', onAnswer); resolve(); };
    const onAnswer = ev => { if (ev.sender === w.webContents) finish(); };
    const timer = setTimeout(finish, FLUSH_TIMEOUT_MS);
    ipcMain.on('bankrec:flushed', onAnswer);
    try { w.webContents.send('bankrec:flush'); } catch { finish(); }
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    title: 'BankRec', backgroundColor: '#ffffff', autoHideMenuBar: true, show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (url !== win.webContents.getURL()) e.preventDefault(); });

  let flushed = false, flushing = false;
  win.on('close', e => {
    if (flushed) return;
    e.preventDefault(); // hold the close until the last save is on disk
    if (flushing) return;
    flushing = true;
    void requestFlush(win).then(() => { flushed = true; if (win && !win.isDestroyed()) win.close(); });
  });
  // Windows is shutting down / signing out: hold it back while the page saves (Windows only grants a few seconds)
  win.on('query-session-end', e => { e.preventDefault(); void requestFlush(win); });
  win.on('closed', () => { win = null; });
  win.loadFile(indexFile);
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
  ]));
}

function wireIpc() {
  ipcMain.on('bankrec:info', ev => { ev.returnValue = { dataDir, backupDir, version: app.getVersion() }; });
  ipcMain.handle('bankrec:openDataFolder', async () => { await shell.openPath(dataDir); });
  ipcMain.handle('bankrec:autoBackup', (_ev, json) => backups.writeDaily(backupDir, json));
  ipcMain.handle('bankrec:listBackups', () => backups.list(backupDir));
}

if (!app.requestSingleInstanceLock()) {
  app.quit(); // a second copy would fight over the same data folder; the first one is brought to the front below
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(['fileSystem', 'clipboard-sanitized-write', 'persistent-storage'].includes(permission)));
    wireIpc(); buildMenu(); createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}

module.exports = { requestFlush };
