'use strict';
// Puts the built single-file app next to the Electron wrapper (desktop/app/index.html) and stamps the installer with the app's version.
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const src = path.join(root, 'dist', 'index.html');
if (!fs.existsSync(src)) { console.error('dist/index.html is missing – run `npm run build` first'); process.exit(1); }
fs.mkdirSync(path.join(__dirname, 'app'), { recursive: true });
fs.copyFileSync(src, path.join(__dirname, 'app', 'index.html'));
const v = require(path.join(root, 'package.json')).version;
const pj = path.join(__dirname, 'package.json'), j = JSON.parse(fs.readFileSync(pj, 'utf8'));
if (j.version !== v) { j.version = v; fs.writeFileSync(pj, JSON.stringify(j, null, 2) + '\n'); }
console.log('desktop/app/index.html ready, installer version', v);
