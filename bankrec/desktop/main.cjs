'use strict';
/* BankRec for Windows: Electron around the single-file build (app/index.html).
   - Data (the page's IndexedDB) lives in %APPDATA%\BankRec; automatic backup copies in %APPDATA%\BankRec\Backups.
   - The window draws its own top strip (Windows puts its buttons over it) in the app's light or dark colour.
   - Updates: updates.cjs.
   - Closing the window or ending the Windows session first asks the page to finish its last save. */
const { app, BrowserWindow, ipcMain, shell, Menu, session, screen, safeStorage, net } = require('electron');
const path = require('node:path');
const backups = require('./backups.cjs');
const { startUpdates } = require('./updates.cjs');

const FLUSH_TIMEOUT_MS = 8000, STRIP = 32;
const RELEASES = 'https://github.com/arko-EMOVIS/bank-reconciliation-app/releases';
const colors = dark => (dark ? { color: '#0e0e0e', symbolColor: '#e6e6e6' } : { color: '#efefef', symbolColor: '#1b1b1b' });

// Same folder on every machine, whatever the product name: %APPDATA%\BankRec (set before the app is ready)
app.setName('BankRec');
app.setPath('userData', path.join(app.getPath('appData'), 'BankRec'));
const dataDir = app.getPath('userData');
const backupDir = path.join(dataDir, 'Backups');
const indexFile = path.join(__dirname, 'app', 'index.html');

const settings = require('./settings.cjs')(dataDir);
let win = null, updates = null, flushedAll = false;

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

/** The size and place it was closed at, as long as that is still on a connected screen; else as big as the screen allows. */
function placeOf() {
  const b = settings.get('bounds');
  if (b && [b.x, b.y, b.width, b.height].every(Number.isFinite) && screen.getAllDisplays().some(({ workArea: w }) => b.x + b.width > w.x + 100 && b.x < w.x + w.width - 100 && b.y >= w.y - 10 && b.y < w.y + w.height - 60)) return b;
  const w = screen.getPrimaryDisplay().workAreaSize;
  return { width: Math.min(1440, w.width), height: Math.min(900, w.height) };
}

function createWindow() {
  const dark = settings.get('dark') === true;
  win = new BrowserWindow({
    ...placeOf(), minWidth: 900, minHeight: 600,
    title: 'Bank Reconciliation', backgroundColor: colors(dark).color, autoHideMenuBar: true, show: false,
    titleBarStyle: 'hidden', titleBarOverlay: { ...colors(dark), height: STRIP },
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  if (settings.get('maximized') !== false) win.maximize(); // the first start fills the screen
  win.once('ready-to-show', () => win.show());
  win.on('page-title-updated', e => e.preventDefault());
  win.webContents.on('context-menu', (_e, p) => { // the page draws its own menus on rows; text gets the usual one
    if (!p.isEditable && !p.selectionText) return;
    Menu.buildFromTemplate([...(p.isEditable ? [{ role: 'cut', enabled: p.editFlags.canCut }] : []), { role: 'copy', enabled: p.editFlags.canCopy }, ...(p.isEditable ? [{ role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' }] : [])]).popup({ window: win });
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (url !== win.webContents.getURL()) e.preventDefault(); });

  let flushing = false;
  flushedAll = false;
  win.on('close', e => {
    settings.set('maximized', win.isMaximized()); settings.set('bounds', win.getNormalBounds());
    if (flushedAll) return;
    e.preventDefault(); // hold the close until the last save is on disk
    if (flushing) return;
    flushing = true;
    void requestFlush(win).then(() => { flushedAll = true; if (win && !win.isDestroyed()) win.close(); });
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
  ipcMain.handle('bankrec:openBackupFolder', async () => { require('node:fs').mkdirSync(backupDir, { recursive: true }); await shell.openPath(backupDir); });
  ipcMain.handle('bankrec:openReleases', () => shell.openExternal(RELEASES));
  ipcMain.on('bankrec:dark', (_ev, dark) => { settings.set('dark', !!dark); if (!win) return; win.setBackgroundColor(colors(dark).color); try { win.setTitleBarOverlay({ ...colors(dark), height: STRIP }); } catch { /* no overlay on this system */ } });
  ipcMain.handle('bankrec:updateState', () => updates.state());
  ipcMain.handle('bankrec:checkUpdate', () => updates.check());
  ipcMain.handle('bankrec:autoUpdate', (_ev, on) => updates.setAuto(on));
  ipcMain.handle('bankrec:updateKey', (_ev, key) => updates.setKey(key));
  ipcMain.handle('bankrec:installUpdate', async () => { if (updates.state().status !== 'ready') return; await requestFlush(win); flushedAll = true; updates.install(); });
}

if (!app.requestSingleInstanceLock()) {
  app.quit(); // a second copy would fight over the same data folder; the first one is brought to the front below
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(['fileSystem', 'clipboard-sanitized-write', 'persistent-storage'].includes(permission)));
    updates = startUpdates({ app, settings, secret: safeStorage, fetch: (u, o) => net.fetch(u, o), updater: app.isPackaged ? require('electron-updater').autoUpdater : null, send: st => { if (win && !win.isDestroyed()) win.webContents.send('bankrec:update', st); } });
    wireIpc(); buildMenu(); createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}

module.exports = { requestFlush };
