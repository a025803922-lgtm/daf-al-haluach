'use strict';
// One-off helper: converts the old hand-written preload.js into a table-driven one.
const fs = require('fs');
const path = require('path');
const target = path.join(__dirname, '..', 'preload.js');
const src = fs.readFileSync(target, 'utf8');

const inv = [...src.matchAll(/^\s*(\w+): \(([^)]*)\) => ipcRenderer\.invoke\('([^']+)'/gm)].map((m) => [m[1], m[3]]);
const sub = [...src.matchAll(/^\s*(\w+): \(cb\) => subscribe\('([^']+)', cb\),/gm)].map((m) => [m[1], m[2]]);
const totalInvoke = (src.match(/ipcRenderer\.invoke\(/g) || []).length;
const totalSub = (src.match(/=> subscribe\(/g) || []).length;
console.log({ inv: inv.length, totalInvoke, sub: sub.length, totalSub });
if (inv.length !== totalInvoke || sub.length !== totalSub) throw new Error('count mismatch');

const rows = (a) => a.map(([k, v]) => `  ${k}: '${v}',`).join('\n');
const out = `'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Renderer API name -> IPC channel (request/response, handled in main.js).
const INVOKE = {
${rows(inv)}
};

// Renderer API name -> channel pushed from main (returns an unsubscribe function).
const EVENTS = {
${rows(sub)}
};

function subscribe(channel, handler) {
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {};
for (const [name, channel] of Object.entries(INVOKE)) {
  api[name] = (...args) => ipcRenderer.invoke(channel, ...args);
}
for (const [name, channel] of Object.entries(EVENTS)) {
  api[name] = (cb) => subscribe(channel, cb);
}

contextBridge.exposeInMainWorld('classroomAPI', api);
`;
fs.writeFileSync(target + '.new', out);
console.log('wrote preload.js.new');
