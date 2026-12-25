'use strict';
/* Updates from this repository's GitHub Releases (latest.yml + the installer, published by CI's release job). Nothing about the user or the
   data is sent: the app only asks for the newest version and downloads it. A ready update is installed when the app closes, or at once from
   "Restart to Update". With Automatic Updates off the app only looks when asked and never installs by itself.
   While the repository is private GitHub only answers with a key: each person pastes a read-only one in Settings. It is kept encrypted by
   Windows for that Windows user (window.json), and never goes back to the page, into a backup or into a log. */
const EVERY_MS = 4 * 60 * 60 * 1000, FIRST_MS = 5000;
const REPO = { provider: 'github', owner: 'arko-EMOVIS', repo: 'bank-reconciliation-app' };

function startUpdates({ app, updater, settings, send, secret, fetch }) {
  const readKey = () => { try { const k = settings.get('updateKey'); return k ? secret.decryptString(Buffer.from(k, 'base64')) : ''; } catch { return ''; } }; // e.g. the folder was copied from another computer
  const keyed = () => ({ key: !!readKey(), keyUntil: settings.get('updateKeyUntil') || undefined });
  let state = { status: app.isPackaged ? 'idle' : 'off', auto: settings.get('autoUpdate') !== false, ...keyed() }, busy = false;
  const set = p => { state = { ...state, ...p }; send(state); };
  const api = { state: () => state, check: async () => undefined, setAuto: on => { settings.set('autoUpdate', !!on); set({ auto: !!on }); }, install: () => false, setKey: async () => ({ ok: false, error: 'Only in the installed app' }) };
  if (!app.isPackaged) return api;
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = state.auto;
  updater.allowDowngrade = false;
  updater.logger = null;
  updater.on('update-available', i => set({ status: 'downloading', version: i.version, percent: 0, needKey: false }));
  updater.on('download-progress', p => { const n = Math.round(p.percent); if (n !== state.percent) set({ percent: n }); });
  updater.on('update-not-available', () => set({ status: 'current', at: Date.now(), needKey: false }));
  updater.on('update-downloaded', i => set({ status: 'ready', version: i.version }));
  // GitHub says "not found" about a private repository without a key (or with one that can't open it), and 401 once a key has expired
  const wantsKey = e => !!e && e.code !== 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' && (e.statusCode === 404 || e.statusCode === 401 || /\b(401|404)\b/.test(String(e.message).slice(0, 600)));
  const failed = e => { if (state.status !== 'ready') set({ status: 'error', at: Date.now(), needKey: wantsKey(e) }); };
  updater.on('error', failed);

  const where = async () => { try { const c = await updater.configOnDisk?.value; if (c && c.provider === 'github') return c; } catch { /* the usual place */ } return REPO; };
  const point = async () => { const key = readKey(); if (key) updater.setFeedURL({ ...(await where()), token: key }); };
  let pointed = point().catch(() => undefined);

  api.check = async () => {
    if (busy || state.status === 'ready' || state.status === 'downloading') return;
    busy = true; set({ status: 'checking' });
    try { await pointed; const r = await updater.checkForUpdates(); await r?.downloadPromise; } catch (e) { failed(e); } finally { busy = false; }
  };
  /** Saves a key after trying it, or takes it out (''). */
  api.setKey = async text => {
    const key = String(text ?? '').trim();
    if (!key) {
      settings.set('updateKey', undefined); settings.set('updateKeyUntil', undefined);
      updater.setFeedURL(await where()); set({ ...keyed(), needKey: false }); return { ok: true };
    }
    // the older kind (ghp_…) opens everything its owner can, so it is never kept here
    if (!/^github_pat_\w{20,}$/.test(key)) return { ok: false, error: /^gh[a-z]_/.test(key) ? 'This kind of key opens too much. Make a fine-grained one' : 'A key starts with github_pat_' };
    if (!secret.isEncryptionAvailable()) return { ok: false, error: "Windows can't keep a key safe on this computer" };
    const c = await where(); let r;
    try { r = await fetch(`${c.host ? `${c.protocol || 'https'}://${c.host}/api/v3` : 'https://api.github.com'}/repos/${c.owner}/${c.repo}/releases/latest`, { headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${key}` }, redirect: 'error' }); }
    catch { return { ok: false, error: "Couldn't reach GitHub. Try again when you're online" }; }
    if (r.status === 401) return { ok: false, error: "GitHub doesn't know this key, or it has expired" };
    if (r.status === 404) return { ok: false, error: "This key can't open the app's releases. It needs this repository, with Contents set to Read-only" };
    if (!r.ok) return { ok: false, error: `GitHub answered ${r.status}. Try again later` };
    settings.set('updateKey', secret.encryptString(key).toString('base64'));
    settings.set('updateKeyUntil', (/^\d{4}-\d{2}-\d{2}/.exec(r.headers.get('github-authentication-token-expiration') || '') || [])[0]);
    pointed = point(); await pointed; set({ ...keyed(), needKey: false }); void api.check();
    return { ok: true };
  };
  const setAuto = api.setAuto;
  api.setAuto = on => { setAuto(on); updater.autoInstallOnAppQuit = !!on; if (on) void api.check(); };
  api.install = () => { if (state.status !== 'ready') return false; updater.quitAndInstall(true, true); return true; };
  const tick = () => { if (state.auto) void api.check(); };
  setTimeout(tick, FIRST_MS); setInterval(tick, EVERY_MS);
  return api;
}
module.exports = { startUpdates };
