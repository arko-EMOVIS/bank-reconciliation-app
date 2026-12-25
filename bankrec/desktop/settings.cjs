'use strict';
/* The window's own small settings (size, theme colour at start, automatic updates) in …/BankRec/window.json. The bank data is never here. */
const fs = require('node:fs'), path = require('node:path');
module.exports = dir => {
  const file = path.join(dir, 'window.json'); let v = {};
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && typeof j === 'object') v = j; } catch { /* first start, or damaged: defaults */ }
  return { get: k => v[k], set: (k, x) => { v = { ...v, [k]: x }; try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(v)); fs.renameSync(file + '.tmp', file); } catch { /* not important enough to stop for */ } } };
};
