'use strict';
/* Updates from this repository's GitHub Releases (latest.yml + the installer, published by CI's release job). Nothing about the user or the
   data is sent: the app only asks for the newest version and downloads it. A ready update is installed when the app closes, or at once from
   "Restart to Update". With Automatic Updates off the app only looks when asked and never installs by itself. */
const EVERY_MS = 4 * 60 * 60 * 1000, FIRST_MS = 5000;

function startUpdates({ app, updater, settings, send }) {
  let state = { status: app.isPackaged ? 'idle' : 'off', auto: settings.get('autoUpdate') !== false }, busy = false;
  const set = p => { state = { ...state, ...p }; send(state); };
  const api = { state: () => state, check: async () => undefined, setAuto: on => { settings.set('autoUpdate', !!on); set({ auto: !!on }); }, install: () => false };
  if (!app.isPackaged) return api;
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = state.auto;
  updater.allowDowngrade = false;
  updater.logger = null;
  updater.on('update-available', i => set({ status: 'downloading', version: i.version, percent: 0 }));
  updater.on('download-progress', p => { const n = Math.round(p.percent); if (n !== state.percent) set({ percent: n }); });
  updater.on('update-not-available', () => set({ status: 'current', at: Date.now() }));
  updater.on('update-downloaded', i => set({ status: 'ready', version: i.version }));
  updater.on('error', () => { if (state.status !== 'ready') set({ status: 'error', at: Date.now() }); });
  api.check = async () => {
    if (busy || state.status === 'ready' || state.status === 'downloading') return;
    busy = true; set({ status: 'checking' });
    try { const r = await updater.checkForUpdates(); await r?.downloadPromise; } catch { if (state.status !== 'ready') set({ status: 'error', at: Date.now() }); } finally { busy = false; }
  };
  const setAuto = api.setAuto;
  api.setAuto = on => { setAuto(on); updater.autoInstallOnAppQuit = !!on; if (on) void api.check(); };
  api.install = () => { if (state.status !== 'ready') return false; updater.quitAndInstall(true, true); return true; };
  const tick = () => { if (state.auto) void api.check(); };
  setTimeout(tick, FIRST_MS); setInterval(tick, EVERY_MS);
  return api;
}
module.exports = { startUpdates };
