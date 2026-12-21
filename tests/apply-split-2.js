'use strict';
// One-off refactor (UTF-8 safe): move file/annotation/Word IPC and updater IPC out of main.js.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
let s = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const nl = s.includes('\r\n') ? '\r\n' : '\n';
const toLF = (t) => t.replace(/\r\n/g, '\n');
const idx = (m, from = 0) => { const i = s.indexOf(m, from); if (i < 0) throw new Error('marker not found: ' + m); return i; };
const cut = (a1, b1) => { const a = idx(a1); const b = idx(b1, a); const t = s.slice(a, b); s = s.slice(0, a) + s.slice(b); return { text: toLF(t), at: a }; };

const A = cut("  ipcMain.handle('fs:getHomeData'", "  ipcMain.handle('projector:getFrozen'");
const B = cut("  ipcMain.handle('fs:listDir'", "  ipcMain.handle('projector:getStatus'");
const C = cut("  ipcMain.handle('word:detectEngines'", "  ipcMain.handle('updater:check'");
const D = cut("  ipcMain.handle('updater:check'", "  ipcMain.handle('system:getVersion'");

// register calls at top of registerIPC
const reg = idx('function registerIPC() {') + 'function registerIPC() {'.length;
const calls = `
  registerFileIPC({
    getConfig: () => config,
    getAnnotations: () => annotationsMap,
    saveAnnotations,
  });
  registerUpdaterIPC({
    getConfig: () => config,
    saveConfig,
    pushControlEvent,
    isBridgeRunning: () => !!bridgeProc,
    startAirMouseBridge,
    stopAirMouseBridge,
    setQuitting: () => { isQuitting = true; },
  });
`.replace(/\n/g, nl);
s = s.slice(0, reg) + calls + s.slice(reg);

// requires
s = s.replace("const configStore = require('./config-store');", "const configStore = require('./config-store');" + nl + "const { registerFileIPC } = require('./ipc-files');" + nl + "const { registerUpdaterIPC } = require('./ipc-updater');");
fs.writeFileSync(path.join(root, 'main.js'), s, 'utf8');

const filesBody = (A.text + B.text + C.text)
  .replace(/\bconfig\./g, 'getConfig().')
  .replace(/\bannotationsMap\b/g, 'getAnnotations()')
  .replace(/\n{3,}/g, '\n\n');
fs.writeFileSync(path.join(root, 'ipc-files.js'), `'use strict';
// IPC handlers: file browsing, annotations, Word->PDF conversion.
const fs = require('fs');
const path = require('path');
const { app, ipcMain, BrowserWindow } = require('electron');
const fsService = require('./fs-service');
const { convertWordToPdf, detectEngines } = require('./doc-converter');
const { SAMPLE_DIR } = require('./paths');

function registerFileIPC({ getConfig, getAnnotations, saveAnnotations }) {
${filesBody.trimEnd()}
}

module.exports = { registerFileIPC };
`, 'utf8');

const updBody = D.text
  .replace(/\bconfig\./g, 'getConfig().')
  .replace(/\bbridgeProc\b/g, 'isBridgeRunning()')
  .replace(/stopAirMouseBridge\(\);/g, 'stopAirMouseBridge();')
  .replace(/isQuitting = true;/g, 'setQuitting();')
  .replace(/targetDir: __dirname/g, 'targetDir: ROOT')
  .replace(/!isBridgeRunning\(\)\) \{/g, '!isBridgeRunning()) {');
fs.writeFileSync(path.join(root, 'ipc-updater.js'), `'use strict';
// IPC handlers: check for / install updates from GitHub.
const { app, ipcMain } = require('electron');
const updater = require('./updater');
const { ROOT } = require('./paths');

function registerUpdaterIPC({ getConfig, saveConfig, pushControlEvent, isBridgeRunning, startAirMouseBridge, stopAirMouseBridge, setQuitting }) {
${updBody.trimEnd()}
}

module.exports = { registerUpdaterIPC };
`, 'utf8');
console.log('applied');
