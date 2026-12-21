'use strict';
// One-off: remove the old PowerShell startup-shortcut code from main.js (UTF-8 safe).
const fs = require('fs');
const path = require('path');
const f = path.join(__dirname, '..', 'main.js');
let s = fs.readFileSync(f, 'utf8');
const nl = s.includes('\r\n') ? '\r\n' : '\n';
const a = s.indexOf('function getStartupShortcutPath()');
const b = s.indexOf('function registerIPC()');
if (a < 0 || b < a) throw new Error('markers not found');
s = s.slice(0, a) + s.slice(b);
s = s.replace("const updater = require('./updater');", "const updater = require('./updater');" + nl + "const { getStartupStatus, setStartupEnabled } = require('./startup');");
s = s.replace("const { spawn, execFile } = require('child_process');", "const { spawn } = require('child_process');");
if (/execFile/.test(s)) throw new Error('execFile still used');
fs.writeFileSync(f, s, 'utf8');
console.log('main.js updated');
