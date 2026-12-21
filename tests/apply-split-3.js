'use strict';
// One-off refactor (UTF-8 safe): extract lock screen, AirMouse bridge process,
// AirMouse input mapping and tray out of main.js into factory modules.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
let s = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const nl = s.includes('\r\n') ? '\r\n' : '\n';
const toLF = (t) => t.replace(/\r\n/g, '\n');
const CRLF = (t) => t.replace(/\n/g, nl);
const idx = (m, from = 0) => { const i = s.indexOf(m, from); if (i < 0) throw new Error('marker not found: ' + m); return i; };
const cut = (a1, b1) => { const a = idx(a1); const b = idx(b1, a + 1); const t = s.slice(a, b); s = s.slice(0, a) + s.slice(b); return toLF(t); };
const indent = (t) => t.split('\n').map((l) => (l.trim() ? '  ' + l : l)).join('\n');
const write = (name, text) => fs.writeFileSync(path.join(root, name), text, 'utf8');

// ---- cut blocks from main.js ----
const lockText = cut('function lockPcScreen() {', 'function sendBridgeCmd(obj) {');
cut('function sendBridgeCmd(obj) {', 'function pushControlEvent(');          // bridge: send + syncConfig (rewritten by hand)
cut('function startAirMouseBridge() {', 'function vkeyToLabel(');               // bridge: start + stop (rewritten by hand)
const inputText = cut('function vkeyToLabel(vk) {', 'function createWhiteboardWindow(');
cut('function makeTrayIcon() {', 'function toggleAirMouseIsolation() {');      // tray (rewritten by hand)

// ---- remove state variables now owned by modules ----
for (const v of ['let isPcLocked = false;', 'let lockWins = [];', 'let tray = null;', 'let bridgeProc = null;',
  'let airMouseDevices = [];', "let lastCursor = { x: 640, y: 400 };", 'let lastZoomAt = 0;']) {
  const i = idx(v + nl); s = s.slice(0, i) + s.slice(i + v.length + nl.length);
}

// ---- rewrite call sites ----
const rep = (re, to) => { if (!re.test(s)) throw new Error('no match: ' + re); s = s.replace(re, to); };
rep(/\bsendBridgeCmd\(/g, 'bridge.send(');
rep(/\bsyncBridgeConfig\(\)/g, 'bridge.syncConfig()');
rep(/\bstartAirMouseBridge\(\);/g, 'bridge.start();');
rep(/\bstopAirMouseBridge\(\);/g, 'bridge.stop();');
rep(/\bunlockPcScreen\(/g, 'lockScreen.unlock(');
rep(/\bverifyAndUnlockPin\(/g, 'lockScreen.verifyPin(');
rep(/\blockPcScreen\(\)/g, 'lockScreen.lock()');
rep(/\bisPcLocked\b/g, 'lockScreen.isLocked()');
rep(/\bupdateTrayMenu\(\)/g, 'trayManager.update()');
rep(/\bcreateTray\(\)/g, 'trayManager.create()');
rep(/!isQuitting && tray\)/g, '!isQuitting && trayManager.exists())');
rep(/isBridgeRunning: \(\) => !!bridgeProc,\s+startAirMouseBridge,\s+stopAirMouseBridge,/, 'isBridgeRunning: () => bridge.isRunning(),' + nl + '    startAirMouseBridge: () => bridge.start(),' + nl + '    stopAirMouseBridge: () => bridge.stop(),');
rep(/lastCursor = \{ x, y \};/, 'airInput.setLastCursor({ x, y });');
rep(/pushWhiteboardEvent\('whiteboard:cursor', lastCursor\);/, "pushWhiteboardEvent('whiteboard:cursor', airInput.getLastCursor());");
rep(/\(\) => airMouseDevices\);/, '() => airInput.getDevices());');
rep(/return airMouseDevices;/, 'return airInput.getDevices();');
if (/\bbridgeProc\b|\blastCursor\b|\bairMouseDevices\b|\blockWins\b/.test(s)) throw new Error('stale reference left in main.js');

// ---- wiring block ----
const wiring = CRLF(`const lockScreen = createLockScreen({
  getConfig: () => config,
  syncBridgeConfig: () => bridge.syncConfig(),
  isQuitting: () => isQuitting,
  log: (msg) => { if (streamer) streamer._log(msg); },
});

const airInput = createAirMouseInput({
  getConfig: () => config,
  getWhiteboardWin: () => whiteboardWin,
  pushWhiteboardEvent,
  pushControlEvent,
  getCaptureKeyMode: () => captureKeyMode,
  syncBridgeConfig: () => bridge.syncConfig(),
});

const bridge = createAirMouseBridge({
  getConfig: () => config,
  getCaptureKeyMode: () => captureKeyMode,
  onMessage: (msg) => airInput.handleBridgeMessage(msg),
  disabled: IS_SMOKE_TEST,
});

const trayManager = createTrayManager({
  getConfig: () => config,
  getControlWin: () => controlWin,
  getStreamer: () => streamer,
  lockScreen: () => lockScreen.lock(),
  toggleAirMouseIsolation: () => toggleAirMouseIsolation(),
  requestQuit: () => { isQuitting = true; app.quit(); },
  disabled: IS_SMOKE_TEST,
});

`);
const at = idx('function setProjectorFrozen(');
s = s.slice(0, at) + wiring + s.slice(at);

rep(/const configStore = require\('\.\/config-store'\);/, "const configStore = require('./config-store');" + nl +
  "const { createLockScreen } = require('./lock-screen');" + nl +
  "const { createAirMouseBridge } = require('./airmouse-bridge');" + nl +
  "const { createAirMouseInput } = require('./airmouse-input');" + nl +
  "const { createTrayManager } = require('./tray');");
fs.writeFileSync(path.join(root, 'main.js'), s, 'utf8');

// ---- lock-screen.js ----
const lockBody = lockText
  .replace(/\bconfig\./g, 'getConfig().')
  .replace(/!isQuitting/g, '!isQuitting()')
  .replace(/syncBridgeConfig\(\);/g, 'syncBridgeConfig();')
  .replace(/path\.join\(__dirname, 'preload\.js'\)/g, "path.join(ROOT, 'preload.js')")
  .replace(/if \(streamer && wins\.length > 0\) streamer\._log\(/g, 'if (wins.length > 0) log(')
  .replace(/if \(streamer\) streamer\._log\(/g, 'log(');
write('lock-screen.js', `'use strict';
// Full-screen PIN lock for the PC monitor (the whiteboard/AirMouse keep working).
const path = require('path');
const { BrowserWindow, screen } = require('electron');
const { ROOT } = require('./paths');

function createLockScreen({ getConfig, syncBridgeConfig, isQuitting, log }) {
  let isPcLocked = false;
  let lockWins = [];

${indent(lockBody.trimEnd())}

  return {
    lock: lockPcScreen,
    unlock: unlockPcScreen,
    verifyPin: verifyAndUnlockPin,
    isLocked: () => isPcLocked,
  };
}

module.exports = { createLockScreen };
`);

// ---- airmouse-input.js ----
const inputBody = inputText
  .replace(/whiteboardWin && !whiteboardWin\.isDestroyed\(\)/g, 'wb()')
  .replace(/whiteboardWin\.webContents/g, 'wb().webContents')
  .replace(/\bconfig(?=[.?])/g, 'getConfig()')
  .replace(/\bcaptureKeyMode\b/g, 'getCaptureKeyMode()');
if (/\bwhiteboardWin\b/.test(inputBody)) throw new Error('whiteboardWin left in input module');
write('airmouse-input.js', `'use strict';
// Translates raw AirMouse bridge messages (move/button/wheel/key/consumer) into whiteboard actions.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

function createAirMouseInput({ getConfig, getWhiteboardWin, pushWhiteboardEvent, pushControlEvent, getCaptureKeyMode, syncBridgeConfig }) {
  let lastCursor = { x: 640, y: 400 };
  let airMouseDevices = [];
  let lastZoomAt = 0;
  const wb = () => {
    const w = getWhiteboardWin();
    return w && !w.isDestroyed() ? w : null;
  };

${indent(inputBody.trimEnd())}

  return {
    handleBridgeMessage,
    getLastCursor: () => lastCursor,
    setLastCursor: (c) => { lastCursor = c; },
    getDevices: () => airMouseDevices,
  };
}

module.exports = { createAirMouseInput, vkeyToLabelForTests: null };
`.replace(', vkeyToLabelForTests: null', ''));

// ---- airmouse-bridge.js ----
write('airmouse-bridge.js', `'use strict';
// Owns the AirMouseBridge.exe child process (JSON lines over stdin/stdout).
const fs = require('fs');
const { spawn } = require('child_process');
const { BRIDGE_EXE } = require('./paths');

function createAirMouseBridge({ getConfig, getCaptureKeyMode, onMessage, disabled }) {
  let proc = null;

  function send(obj) {
    if (proc && !proc.killed && proc.stdin.writable) {
      try {
        proc.stdin.write(JSON.stringify(obj) + '\\n');
      } catch {}
    }
  }

  function syncConfig() {
    const config = getConfig();
    const captureKeyMode = getCaptureKeyMode();
    send({
      cmd: 'config',
      vidPid: config.airmouse.vidPid || '',
      width: config.projector.width,
      height: config.projector.height,
      sensitivity: Number(config.airmouse.sensitivity) || 1.35,
      isolate: Boolean(config.airmouse.isolate && !captureKeyMode),
      captureAny: Boolean(captureKeyMode),
    });
  }

  function start() {
    if (disabled) return;
    if (!fs.existsSync(BRIDGE_EXE)) {
      console.warn('AirMouseBridge.exe not found at', BRIDGE_EXE);
      return;
    }
    proc = spawn(BRIDGE_EXE, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });

    let buf = '';
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        try {
          onMessage(JSON.parse(line));
        } catch {}
      }
    });

    proc.on('exit', () => {
      proc = null;
    });
  }

  function stop() {
    if (proc) {
      send({ cmd: 'quit' });
      setTimeout(() => {
        if (proc) {
          try { proc.kill(); } catch {}
          proc = null;
        }
      }, 300);
    }
  }

  return { send, syncConfig, start, stop, isRunning: () => !!proc };
}

module.exports = { createAirMouseBridge };
`);

// ---- tray.js ----
write('tray.js', `'use strict';
// System-tray icon and menu.
const fs = require('fs');
const { Tray, Menu, nativeImage } = require('electron');
const { ICON_PNG } = require('./paths');

function makeTrayIcon() {
  if (fs.existsSync(ICON_PNG)) {
    const img = nativeImage.createFromPath(ICON_PNG);
    if (!img.isEmpty()) return img.resize({ width: 32, height: 32 });
  }
  const svg = \`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect x="2" y="2" width="28" height="28" rx="6" fill="#0f2557" stroke="#f5b942" stroke-width="2"/>
  </svg>\`;
  return nativeImage.createFromDataURL('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'));
}

function createTrayManager({ getConfig, getControlWin, getStreamer, lockScreen, toggleAirMouseIsolation, requestQuit, disabled }) {
  let tray = null;

  function showControl() {
    const win = getControlWin();
    if (win) {
      win.show();
      win.focus();
    }
  }

  function update() {
    if (!tray) return;
    const config = getConfig();
    const isoLabel = config.airmouse.isolate ? '✓ Isolate AirMouse to Whiteboard' : 'Isolate AirMouse to Whiteboard';
    const menu = Menu.buildFromTemplate([
      { label: 'Open Control Window', click: showControl },
      ...(config.system?.pinLockEnabled !== false ? [{
        label: '🔒 Lock PC Screen',
        click: () => lockScreen(),
      }] : []),
      {
        label: 'Reconnect Projector Now',
        click: () => { const st = getStreamer(); if (st) st.reconnectNow(); },
      },
      { label: isoLabel, click: () => toggleAirMouseIsolation() },
      { type: 'separator' },
      { label: 'Exit דף על הלוח', click: () => requestQuit() },
    ]);
    tray.setContextMenu(menu);
  }

  function create() {
    if (disabled) return;
    try {
      tray = new Tray(makeTrayIcon());
      tray.setToolTip('דף על הלוח — Gemara Projector');
      update();
      tray.on('double-click', showControl);
    } catch (err) {
      console.warn('Tray creation failed:', err.message);
    }
  }

  return { create, update, exists: () => !!tray };
}

module.exports = { createTrayManager };
`);
console.log('applied');
