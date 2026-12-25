'use strict';
/* Rolling automatic backup copies: one file per day (the newest copy of that day), the newest N days kept. */
const fs = require('node:fs');
const path = require('node:path');

const PREFIX = 'BankRec-auto-';
const RE = /^BankRec-auto-\d{4}-\d{2}-\d{2}\.json$/;

function dayName(d) {
  const p = n => String(n).padStart(2, '0');
  return `${PREFIX}${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}

function list(dir) {
  try {
    return fs.readdirSync(dir).filter(f => RE.test(f)).sort().reverse()
      .map(name => { const st = fs.statSync(path.join(dir, name)); return { name, size: st.size, time: st.mtimeMs }; });
  } catch { return []; }
}

/** Write today's copy (temp file + rename, so a crash never leaves half a backup), then drop the oldest beyond `keep`. */
function writeDaily(dir, json, now = new Date(), keep = 30) {
  if (typeof json !== 'string' || json.length < 2 || json[0] !== '{') return { ok: false, error: 'Not backup data' };
  try {
    fs.mkdirSync(dir, { recursive: true });
    const name = dayName(now), file = path.join(dir, name), tmp = file + '.tmp';
    fs.writeFileSync(tmp, json);
    fs.renameSync(tmp, file);
    for (const old of list(dir).slice(keep)) { try { fs.unlinkSync(path.join(dir, old.name)); } catch { /* in use – next time */ } }
    return { ok: true, file: name };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
}

module.exports = { writeDaily, list, dayName, RE };
