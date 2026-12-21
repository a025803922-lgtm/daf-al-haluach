'use strict';

const { app, BrowserWindow, ipcMain, protocol, globalShortcut, nativeImage, dialog, powerSaveBlocker, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');

const { PwLinkStreamer, checkJpegIsBaseline420 } = require('./pwlink-streamer');
const updater = require('./updater');
const configStore = require('./config-store');
const { createLockScreen } = require('./lock-screen');
const { createAirMouseBridge } = require('./airmouse-bridge');
const { createAirMouseInput } = require('./airmouse-input');
const { createTrayManager } = require('./tray');
const { registerFileIPC } = require('./ipc-files');
const { registerUpdaterIPC } = require('./ipc-updater');
const { DEFAULT_CONFIG, deepMerge } = configStore;
const { registerAppProtocol } = require('./app-protocol');
const { getStartupStatus, setStartupEnabled } = require('./startup');

const IS_SMOKE_TEST = process.argv.includes('--smoke-test');
const NO_PROJECTOR = process.argv.includes('--no-projector');
// Smoke tests run on a throwaway profile so saved settings/recent files can't change the layout.
if (IS_SMOKE_TEST) {
  app.setPath('userData', path.join(require('os').tmpdir(), 'cp-smoke-' + Date.now()));
}
const APP_VERSION = require('./package.json').version || '1.0.0';
const { RENDERER_DIR, SAMPLE_DIR, ICON_PNG } = require('./paths');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

// Software output device ensures offscreen rendering works reliably on headless/cupboard PCs and RDP sessions
app.disableHardwareAcceleration();
// Render offscreen whiteboard at exact 1:1 native pixels (prevents 125% HiDPI fractional softening on Hebrew text)
if (!process.argv.some((a) => a.startsWith('--force-device-scale-factor'))) {
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
}

let configPath = '';
let config = deepMerge(DEFAULT_CONFIG, {});
let annotationsPath = '';
let annotationsMap = {};
let projectorFrozen = false;
let lastLiveJpeg = null;
let sleepBlockerId = null;
let whiteboardWin = null;
let controlWin = null;
let streamer = null;
let lastPaintAt = 0;
let lastPreviewAt = 0;
let lastPreviewBase64 = '';
let paintEvents = 0;
let lastDropReason = 'waiting for first paint';
let triggerWhiteboardCapture = null;
let pendingCaptureTimer = null;
let jpegFormatChecked = false;
let lastJpegInfo = null;
let isQuitting = false;
let captureKeyMode = false;

function loadConfig() {
  configPath = path.join(app.getPath('userData'), 'config.json');
  config = configStore.loadConfigFile(configPath);
}

function saveConfig() {
  configStore.saveConfigFile(configPath, config);
}

function loadAnnotations() {
  annotationsPath = path.join(app.getPath('userData'), 'annotations.json');
  annotationsMap = configStore.loadAnnotationsFile(annotationsPath);
}

function saveAnnotations() {
  configStore.saveAnnotationsFile(annotationsPath, annotationsMap);
}

const lockScreen = createLockScreen({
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

function setProjectorFrozen(enable) {
  projectorFrozen = Boolean(enable);
  if (!projectorFrozen && streamer && lastLiveJpeg) {
    streamer.setFrame(lastLiveJpeg);
  }
  pushControlEvent('control:freeze-state', projectorFrozen);
  pushWhiteboardEvent('whiteboard:freeze-state', projectorFrozen);
  if (streamer) {
    streamer._log(projectorFrozen ? 'Projector stream FROZEN' : 'Projector stream UNFROZEN');
  }
}

function syncSleepBlocker() {
  const want = !IS_SMOKE_TEST && Boolean(config.system?.preventSleep !== false);
  if (want) {
    if (sleepBlockerId === null || !powerSaveBlocker.isStarted(sleepBlockerId)) {
      sleepBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    }
  } else if (sleepBlockerId !== null) {
    if (powerSaveBlocker.isStarted(sleepBlockerId)) {
      powerSaveBlocker.stop(sleepBlockerId);
    }
    sleepBlockerId = null;
  }
}

function pushControlEvent(channel, payload) {
  if (controlWin && !controlWin.isDestroyed()) {
    controlWin.webContents.send(channel, payload);
  }
}

function pushWhiteboardEvent(channel, payload) {
  if (whiteboardWin && !whiteboardWin.isDestroyed()) {
    whiteboardWin.webContents.send(channel, payload);
  }
}

function createWhiteboardWindow() {
  const w = Number(config.projector.width) || 1280;
  const h = Number(config.projector.height) || 800;

  whiteboardWin = new BrowserWindow({
    width: w,
    height: h,
    useContentSize: true,
    frame: false,
    show: false,
    webPreferences: {
      offscreen: true,
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  whiteboardWin.setContentSize(w, h);

  whiteboardWin.webContents.on('console-message', (_e, level, msg) => {
    if (IS_SMOKE_TEST || level >= 2) {
      console.log(`[WB console:${level}]`, msg);
    }
    if (level >= 3 && streamer) {
      streamer._log(`[WB error] ${msg}`);
    }
  });

  whiteboardWin.webContents.on('did-fail-load', (_e, code, desc) => {
    if (streamer) {
      streamer._log(`Whiteboard failed to load: ${code} ${desc}`);
    }
  });

  whiteboardWin.webContents.on('render-process-gone', (_e, details) => {
    lastDropReason = `renderer gone: ${details?.reason || 'unknown'}`;
    if (streamer) streamer._log(`[WB crash] ${lastDropReason}`);
  });

  whiteboardWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  whiteboardWin.webContents.on('will-navigate', (e, targetUrl) => {
    if (!targetUrl.startsWith('app://')) e.preventDefault();
  });

  const processImage = (image) => {
    if (!image || image.isEmpty()) {
      lastDropReason = 'empty image';
      return;
    }
    const sz = image.getSize();
    const expectedW = Number(config.projector.width) || 1280;
    const expectedH = Number(config.projector.height) || 800;
    if (sz.width < 100 || sz.height < 100) {
      lastDropReason = `tiny image ${sz.width}x${sz.height}`;
      return;
    }

    let outImg = image;
    if (sz.width !== expectedW || sz.height !== expectedH) {
      outImg = image.resize({ width: expectedW, height: expectedH, quality: 'best' });
      const rsz = outImg.getSize();
      if (rsz.width !== expectedW || rsz.height !== expectedH) {
        outImg = nativeImage.createFromBitmap(image.toBitmap(), {
          width: sz.width,
          height: sz.height,
          scaleFactor: 1.0,
        }).resize({ width: expectedW, height: expectedH, quality: 'best' });
      }
    }

    const now = Date.now();
    lastPaintAt = now;

    const quality = Math.max(40, Math.min(100, Number(config.projector.jpegQuality) || 85));
    const MAX_SAFE_JPEG_BYTES = 240 * 1024;
    let q = quality;
    let jpg = outImg.toJPEG(q);
    while (jpg.length > MAX_SAFE_JPEG_BYTES && q > 65) {
      q = Math.max(65, q - 7);
      jpg = outImg.toJPEG(q);
    }
    if (jpg.length < 1000) {
      lastDropReason = `tiny jpeg (${jpg.length}B)`;
      return;
    }
    lastDropReason = 'ok';
    if (!jpegFormatChecked && jpg.length > 0) {
      jpegFormatChecked = true;
      lastJpegInfo = checkJpegIsBaseline420(jpg);
      console.log('First captured JPEG info:', JSON.stringify(lastJpegInfo), 'size:', jpg.length);
      if (streamer) {
        streamer._log(`Whiteboard ready (${sz.width}x${sz.height} -> ${lastJpegInfo.width}x${lastJpegInfo.height})`);
      }
    }

    lastLiveJpeg = jpg;
    if (streamer && !projectorFrozen) {
      streamer.setFrame(jpg, q);
    } else if (streamer) {
      streamer.stats.lastJpegQuality = q;
      streamer.stats.lastJpegBytes = jpg.length;
    }

    if (!lastPreviewBase64 || now - lastPreviewAt >= 120) {
      lastPreviewAt = now;
      lastPreviewBase64 = jpg.toString('base64');
      if (controlWin && !controlWin.isDestroyed() && controlWin.isVisible()) {
        controlWin.webContents.send('control:preview-frame', lastPreviewBase64);
      }
    }
  };

  triggerWhiteboardCapture = () => {
    if (!whiteboardWin || whiteboardWin.isDestroyed()) return Promise.resolve();
    return whiteboardWin.webContents.capturePage().then((img) => {
      if (!img || img.isEmpty()) {
        lastDropReason = 'capturePage returned empty';
        if (streamer) streamer._log('[DIAG v2] capturePage returned empty image');
        return;
      }
      const s = img.getSize();
      if (streamer && !streamer._currentJpeg) {
        streamer._log(`[DIAG v2] capturePage fallback got ${s.width}x${s.height}`);
      }
      processImage(img);
    }).catch((err) => {
      lastDropReason = `capturePage error: ${err.message}`;
      if (streamer) streamer._log(`[DIAG v2] ${lastDropReason}`);
    });
  };

  whiteboardWin.webContents.setFrameRate(24);
  whiteboardWin.webContents.on('paint', (_event, _dirty, image) => {
    paintEvents++;
    if (!image || image.isEmpty()) return;
    const now = Date.now();
    if (now - lastPaintAt < 45) {
      if (!pendingCaptureTimer) {
        pendingCaptureTimer = setTimeout(() => {
          pendingCaptureTimer = null;
          if (whiteboardWin && !whiteboardWin.isDestroyed()) {
            whiteboardWin.webContents.capturePage().then(processImage).catch(() => {});
          }
        }, 60);
      }
      return;
    }
    if (pendingCaptureTimer) {
      clearTimeout(pendingCaptureTimer);
      pendingCaptureTimer = null;
    }
    processImage(image);
  });

  whiteboardWin.webContents.on('did-finish-load', () => {
    whiteboardWin.webContents.focus();
    for (const delay of [400, 1500]) {
      setTimeout(() => {
        if (lastPaintAt === 0 && whiteboardWin && !whiteboardWin.isDestroyed()) {
          whiteboardWin.webContents.capturePage().then(processImage).catch(() => {});
        }
      }, delay);
    }
  });

  whiteboardWin.loadURL('app://local/whiteboard.html');
}

function createControlWindow() {
  controlWin = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 940,
    minHeight: 620,
    title: 'דף על הלוח — Gemara Projector',
    icon: fs.existsSync(ICON_PNG) ? ICON_PNG : undefined,
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  controlWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  controlWin.on('close', (e) => {
    if (!isQuitting && trayManager.exists()) {
      e.preventDefault();
      controlWin.hide();
    }
  });

  controlWin.webContents.on('did-finish-load', () => {
    if (lastPreviewBase64 && controlWin && !controlWin.isDestroyed()) {
      controlWin.webContents.send('control:preview-frame', lastPreviewBase64);
    }
  });

  controlWin.loadURL('app://local/control.html');
}

function toggleAirMouseIsolation() {
  config.airmouse.isolate = !config.airmouse.isolate;
  saveConfig();
  bridge.syncConfig();
  trayManager.update();
  pushControlEvent('control:config-updated', config);
  pushWhiteboardEvent('whiteboard:config-updated', config);
}

function registerIPC() {
  registerFileIPC({
    getConfig: () => config,
    getAnnotations: () => annotationsMap,
    saveAnnotations,
  });
  registerUpdaterIPC({
    getConfig: () => config,
    saveConfig,
    pushControlEvent,
    isBridgeRunning: () => bridge.isRunning(),
    startAirMouseBridge: () => bridge.start(),
    stopAirMouseBridge: () => bridge.stop(),
    setQuitting: () => { isQuitting = true; },
  });

  ipcMain.handle('config:get', () => config);
  ipcMain.handle('config:save', (_e, patch) => {
    const prevW = config.projector.width;
    const prevH = config.projector.height;
    const prevQ = config.projector.jpegQuality;
    const prevInk = config.explorer.inkDarkness;
    config = deepMerge(config, patch || {});
    saveConfig();
    if (streamer) {
      streamer.updateConfig(config.projector);
      if (config.projector.autoConnect && streamer.getStatus().status === 'stopped') {
        streamer.start();
      } else if (!config.projector.autoConnect) {
        streamer.stop();
      }
    }
    if (whiteboardWin && !whiteboardWin.isDestroyed() && (config.projector.width !== prevW || config.projector.height !== prevH)) {
      whiteboardWin.setContentSize(Number(config.projector.width) || 1280, Number(config.projector.height) || 800);
    }
    if (config.projector.jpegQuality !== prevQ) {
      if (streamer) {
        streamer._log(`JPEG Quality set to ${config.projector.jpegQuality} (safe cap 240KB)`);
        streamer.forceNextFrame();
      }
      if (triggerWhiteboardCapture) triggerWhiteboardCapture();
    }
    if (config.explorer.inkDarkness !== prevInk) {
      if (streamer) {
        streamer._log(`Text Blackness set to ${config.explorer.inkDarkness}%`);
      }
      setTimeout(() => {
        if (streamer) streamer.forceNextFrame();
        if (triggerWhiteboardCapture) triggerWhiteboardCapture();
      }, 250);
    }
    bridge.syncConfig();
    syncSleepBlocker();
    if (!config.system?.pinLockEnabled && lockScreen.isLocked()) {
      lockScreen.unlock();
    }
    trayManager.update();
    pushWhiteboardEvent('whiteboard:config-updated', config);
    pushControlEvent('control:config-updated', config);
    return config;
  });

  ipcMain.handle('projector:getFrozen', () => projectorFrozen);
  ipcMain.handle('projector:setFrozen', (_e, enable) => {
    setProjectorFrozen(enable);
    return projectorFrozen;
  });
  ipcMain.handle('system:isSmokeTest', () => IS_SMOKE_TEST);
  ipcMain.handle('system:lockPc', () => lockScreen.lock());
  ipcMain.handle('system:unlockPin', (_e, pin) => lockScreen.verifyPin(pin));
  ipcMain.handle('system:getLockState', () => ({
    locked: lockScreen.isLocked(),
    preventSleepActive: sleepBlockerId !== null && powerSaveBlocker.isStarted(sleepBlockerId),
  }));

  ipcMain.handle('projector:getStatus', () => (streamer ? streamer.getStatus() : { status: 'stopped', connected: false, stats: {}, logs: [] }));
  ipcMain.handle('projector:reconnectNow', () => {
    if (streamer) streamer.reconnectNow();
    return streamer ? streamer.getStatus() : null;
  });
  ipcMain.handle('projector:stop', () => {
    if (streamer) streamer.stop();
    return streamer ? streamer.getStatus() : null;
  });
  ipcMain.handle('projector:start', () => {
    if (streamer) streamer.start();
    return streamer ? streamer.getStatus() : null;
  });

  ipcMain.handle('airmouse:getDevices', () => airInput.getDevices());
  ipcMain.handle('airmouse:refreshDevices', () => {
    bridge.send({ cmd: 'listDevices' });
    return airInput.getDevices();
  });
  ipcMain.handle('airmouse:setCaptureMode', (_e, enabled) => {
    captureKeyMode = Boolean(enabled);
    bridge.syncConfig();
    return captureKeyMode;
  });
  ipcMain.handle('airmouse:toggleIsolation', () => {
    toggleAirMouseIsolation();
    return config.airmouse.isolate;
  });

  // Preview interactions from Control Window (using normal PC mouse)
  ipcMain.handle('preview:input', (_e, ev) => {
    if (!whiteboardWin || whiteboardWin.isDestroyed()) return;
    const x = Math.max(0, Math.min((config.projector.width || 1280) - 1, Math.round(ev.x)));
    const y = Math.max(0, Math.min((config.projector.height || 800) - 1, Math.round(ev.y)));
    if (ev.type === 'mouseMove') {
      airInput.setLastCursor({ x, y });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x, y });
      pushWhiteboardEvent('whiteboard:cursor', airInput.getLastCursor());
      bridge.send({ cmd: 'setPos', x, y });
    } else if (ev.type === 'mouseDown' || ev.type === 'mouseUp') {
      if (ev.button === 'right') {
        if (ev.type === 'mouseUp') {
          pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'right-click', x, y });
        }
      } else {
        whiteboardWin.webContents.sendInputEvent({ type: ev.type, x, y, button: ev.button || 'left', clickCount: 1 });
        pushWhiteboardEvent('whiteboard:cursor-click', { button: ev.button || 'left', down: ev.type === 'mouseDown', x, y });
      }
    } else if (ev.type === 'mouseWheel') {
      pushWhiteboardEvent('whiteboard:airmouse-action', {
        type: (ev.deltaY || 0) > 0 ? 'scroll-up' : 'scroll-down',
        amount: Math.abs(ev.deltaY || 0),
        source: 'wheel',
      });
    }
  });

  ipcMain.handle('whiteboard:sendAction', (_e, action) => {
    pushWhiteboardEvent('whiteboard:airmouse-action', action);
  });

  ipcMain.handle('system:getVersion', () => APP_VERSION);
  ipcMain.handle('system:browseExe', async () => {
    const res = await dialog.showOpenDialog(controlWin, {
      properties: ['openFile'],
      filters: [{ name: 'Executable', extensions: ['exe'] }],
    });
    return res.canceled ? null : res.filePaths[0];
  });
  ipcMain.handle('system:browseFolder', async () => {
    const res = await dialog.showOpenDialog(controlWin, { properties: ['openDirectory'] });
    return res.canceled ? null : res.filePaths[0];
  });
  ipcMain.handle('system:getStartupStatus', () => getStartupStatus());
  ipcMain.handle('system:setStartup', (_e, enable) => setStartupEnabled(enable));
  ipcMain.handle('system:exitApp', () => {
    isQuitting = true;
    app.quit();
  });
}

async function runSmokeTest() {
  console.log('=== SMOKE TEST START ===');
  try {
    await new Promise((resolve) => {
      if (whiteboardWin.webContents.isLoading()) {
        whiteboardWin.webContents.once('did-finish-load', resolve);
      } else {
        resolve();
      }
    });
    await new Promise((r) => setTimeout(r, 800));

    // Check JPEG baseline 4:2:0 format
    if (!lastJpegInfo) {
      whiteboardWin.webContents.invalidate();
      await new Promise((r) => setTimeout(r, 500));
    }
    console.log('JPEG Check:', JSON.stringify(lastJpegInfo));
    if (!lastJpegInfo || !lastJpegInfo.baseline || !lastJpegInfo.subsampling420) {
      throw new Error('Captured JPEG is NOT baseline 4:2:0: ' + JSON.stringify(lastJpegInfo));
    }

    // Wait for Home screen cards (Get-CimInstance drives query) before real click test
    whiteboardWin.webContents.focus();
    let clickTarget = null;
    for (let i = 0; i < 30; i++) {
      clickTarget = await whiteboardWin.webContents.executeJavaScript(`
        (() => {
          const cards = Array.from(document.querySelectorAll('.wb-card'));
          const sample = cards.find(c => c.textContent.includes('Sample PDFs'));
          if (!sample) return null;
          const r = sample.getBoundingClientRect();
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        })();
      `);
      if (clickTarget) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!clickTarget) {
      throw new Error('Could not find Sample PDFs card on Home screen for click test');
    }
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: clickTarget.x, y: clickTarget.y });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: clickTarget.x, y: clickTarget.y, button: 'left', clickCount: 1 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: clickTarget.x, y: clickTarget.y, button: 'left', clickCount: 1 });
    await new Promise((r) => setTimeout(r, 400));
    const afterClickState = await whiteboardWin.webContents.executeJavaScript(`window.__wbTest.getState()`);
    console.log('Real sendInputEvent Click Test:', JSON.stringify({ clickTarget, currentPath: afterClickState.currentPath }));
    if (!afterClickState.currentPath || !afterClickState.currentPath.toLowerCase().includes('sample-pdfs')) {
      throw new Error('Real sendInputEvent click did NOT open Sample PDFs folder! State: ' + JSON.stringify(afterClickState));
    }

    // Regression test for Program Files bug: click nested subfolder inside sample-pdfs using real sendInputEvent!
    let subTarget = null;
    for (let i = 0; i < 20; i++) {
      subTarget = await whiteboardWin.webContents.executeJavaScript(`
        (() => {
          const cards = Array.from(document.querySelectorAll('.wb-card'));
          const sub = cards.find(c => c.textContent.includes('Gemara Subfolder'));
          if (!sub) return null;
          const r = sub.getBoundingClientRect();
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        })();
      `);
      if (subTarget) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!subTarget) {
      throw new Error('Could not find Gemara Subfolder inside sample-pdfs');
    }
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: subTarget.x, y: subTarget.y });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: subTarget.x, y: subTarget.y, button: 'left', clickCount: 1 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: subTarget.x, y: subTarget.y, button: 'left', clickCount: 1 });
    await new Promise((r) => setTimeout(r, 400));
    const afterSubState = await whiteboardWin.webContents.executeJavaScript(`window.__wbTest.getState()`);
    console.log('Nested Subfolder Click Test:', JSON.stringify({ subTarget, currentPath: afterSubState.currentPath }));
    if (!afterSubState.currentPath || !afterSubState.currentPath.toLowerCase().includes('gemara subfolder')) {
      throw new Error('Nested subfolder click FAILED! State: ' + JSON.stringify(afterSubState));
    }

    // Open sample PDF via renderer hook
    const samplePdf = path.join(SAMPLE_DIR, 'Welcome Classroom Guide.pdf');
    const sampleDocx = path.join(SAMPLE_DIR, 'Sample Word Lesson.docx');
    const result = await whiteboardWin.webContents.executeJavaScript(`
      (async () => {
        const homeCards = document.querySelectorAll('.wb-card').length;
        await window.__wbTest.openFolder(${JSON.stringify(SAMPLE_DIR)});
        await new Promise(r => setTimeout(r, 300));
        const fileTiles = document.querySelectorAll('.wb-card').length;
        await window.__wbTest.openFile(${JSON.stringify(samplePdf)});
        // Wait for PDF.js render
        for (let i = 0; i < 40; i++) {
          const st = window.__wbTest.getState();
          if (st.numPages > 0 && st.renderedPages > 0) break;
          await new Promise(r => setTimeout(r, 150));
        }
        const st1 = window.__wbTest.getState();
        window.__wbTest.action('zoom-in');
        await new Promise(r => setTimeout(r, 250));
        const st2 = window.__wbTest.getState();
        window.__wbTest.action('zoom-out');
        window.__wbTest.action('toggle-fullscreen');
        await new Promise(r => setTimeout(r, 150));
        const st3 = window.__wbTest.getState();
        window.__wbTest.action('toggle-fullscreen');
        // Verify wheel scroll moves PDF viewer scrollTop directly
        const pdfEl = document.getElementById('pdf-scroll');
        const beforeScroll = pdfEl.scrollTop;
        window.__wbTest.action('scroll-down', { amount: 120, source: 'wheel' });
        await new Promise(r => setTimeout(r, 150));
        const afterScroll = pdfEl.scrollTop;
        // Verify smart D-Pad horizontal pan when zoomed in
        window.__wbTest.action('zoom-in');
        window.__wbTest.action('zoom-in');
        await new Promise(r => setTimeout(r, 250));
        const beforePanX = pdfEl.scrollLeft;
        const canPanX = pdfEl.scrollWidth > pdfEl.clientWidth + 20;
        window.__wbTest.action('dpad-right');
        await new Promise(r => setTimeout(r, 100));
        const afterPanX = pdfEl.scrollLeft;
        // Verify >400% zoom (550%) renders cleanly with canvas safety cap
        await window.__wbTest.setZoom(5.5);
        await new Promise(r => setTimeout(r, 350));
        const stHighZoom = window.__wbTest.getState();
        // Verify Hebrew language toggle updates sidebar labels
        window.__wbTest.setLang('he');
        const heHomeLabel = window.__wbTest.getState().homeBtnText;
        window.__wbTest.setLang('en');
        await window.__wbTest.openFile(${JSON.stringify(sampleDocx)});
        for (let i = 0; i < 80; i++) {
          const st = window.__wbTest.getState();
          if (st.filePath && st.filePath.toLowerCase().endsWith('.docx') && st.numPages > 0 && st.renderedPages > 0) break;
          await new Promise(r => setTimeout(r, 250));
        }
        const stDocx = window.__wbTest.getState();
        // Verify multi-tab state preservation & closing
        const tabsAfterDocx = window.__wbTest.getTabs();
        await window.__wbTest.activateTab(tabsAfterDocx[0].id);
        await new Promise(r => setTimeout(r, 300));
        const stBackToTab1 = window.__wbTest.getState();
        window.__wbTest.closeTab(tabsAfterDocx[1].id);
        const tabsAfterClose = window.__wbTest.getTabs();
        return { homeCards, fileTiles, st1, st2, st3, stHighZoom, stDocx, tabsAfterDocx, stBackToTab1, tabsAfterClose, beforeScroll, afterScroll, canPanX, beforePanX, afterPanX, heHomeLabel };
      })();
    `);

    console.log('Smoke Test Result:', JSON.stringify(result, null, 2));
    if (result.st1.numPages !== 3) {
      throw new Error(`Expected 3 PDF pages, got ${result.st1.numPages}`);
    }
    if (result.st1.renderedPages < 1 || result.st1.nonWhitePixels < 100) {
      throw new Error('PDF canvas did not render visible content');
    }
    if (result.st2.zoom <= result.st1.zoom) {
      throw new Error(`Zoom in failed: ${result.st1.zoom} -> ${result.st2.zoom}`);
    }
    if (!result.stHighZoom || result.stHighZoom.zoom !== 5.5 || result.stHighZoom.nonWhitePixels < 100) {
      throw new Error(`High zoom (550%) failed: ${JSON.stringify(result.stHighZoom)}`);
    }
    if (!result.tabsAfterDocx || result.tabsAfterDocx.length !== 2) {
      throw new Error(`Expected 2 open tabs, got ${JSON.stringify(result.tabsAfterDocx)}`);
    }
    if (!result.stBackToTab1 || result.stBackToTab1.numPages !== 3 || Math.abs(result.stBackToTab1.zoom - 5.5) > 0.05) {
      throw new Error(`Tab 1 state was not preserved: ${JSON.stringify(result.stBackToTab1)}`);
    }
    if (!result.tabsAfterClose || result.tabsAfterClose.length !== 1) {
      throw new Error(`Closing tab failed: ${JSON.stringify(result.tabsAfterClose)}`);
    }
    if (!result.st3.pureFullscreen) {
      throw new Error('Pure fullscreen toggle did not activate');
    }
    if (result.afterScroll <= result.beforeScroll) {
      throw new Error(`Wheel scroll-down failed: ${result.beforeScroll} -> ${result.afterScroll}`);
    }
    if (result.canPanX && result.afterPanX <= result.beforePanX) {
      throw new Error(`Smart D-Pad pan failed: ${result.beforePanX} -> ${result.afterPanX}`);
    }
    if (!result.heHomeLabel || !result.heHomeLabel.includes('בית')) {
      throw new Error(`Hebrew toggle failed: got "${result.heHomeLabel}"`);
    }
    if (!result.stDocx || result.stDocx.numPages < 1 || result.stDocx.nonWhitePixels < 100) {
      throw new Error('Word-to-PDF smoke test failed: ' + JSON.stringify(result.stDocx));
    }

    // Yellow Highlighter smoke test (real sendInputEvent drag + zoom persistence + undo)
    const hlRects = await whiteboardWin.webContents.executeJavaScript(`
      (async () => {
        await window.__wbTest.setZoom(1.0);
        const scroll = document.getElementById('pdf-scroll');
        if (scroll) { scroll.scrollTop = 0; scroll.scrollLeft = 0; }
        await new Promise(r => setTimeout(r, 250));
        window.__wbTest.action('toggle-highlight');
        await new Promise(r => setTimeout(r, 100));
        const slot = document.querySelector('.pdf-page-slot');
        if (!slot) return null;
        const r = slot.getBoundingClientRect();
        const x1 = Math.round(Math.max(r.left + 20, r.left + r.width * 0.25));
        const x2 = Math.round(Math.min(r.right - 20, r.left + r.width * 0.75));
        const y1 = Math.round(Math.max(r.top + 20, r.top + r.height * 0.18));
        const y2 = Math.round(Math.min(r.bottom - 20, r.top + r.height * 0.28));
        return { modeOn: window.__wbTest.getState().highlightMode, x1, y1, x2, y2 };
      })();
    `);
    if (!hlRects || !hlRects.modeOn) {
      throw new Error('Highlight mode did not activate: ' + JSON.stringify(hlRects));
    }
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: hlRects.x1, y: hlRects.y1 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: hlRects.x1, y: hlRects.y1, button: 'left', clickCount: 1 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: hlRects.x2, y: hlRects.y2 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: hlRects.x2, y: hlRects.y2, button: 'left', clickCount: 1 });
    await new Promise((r) => setTimeout(r, 350));
    const hlAfter = await whiteboardWin.webContents.executeJavaScript(`
      (async () => {
        const countAfterDrag = window.__wbTest.getState().highlightCount;
        const rectsAfterDrag = document.querySelectorAll('.pdf-hl-rect').length;
        await window.__wbTest.setZoom(2.0);
        await new Promise(r => setTimeout(r, 350));
        const rectsAfterZoom = document.querySelectorAll('.pdf-hl-rect').length;
        window.__wbTest.action('undo-highlight');
        await new Promise(r => setTimeout(r, 150));
        const countAfterUndo = window.__wbTest.getState().highlightCount;
        const rectsAfterUndo = document.querySelectorAll('.pdf-hl-rect').length;
        window.__wbTest.action('toggle-highlight');
        const modeAfterOff = window.__wbTest.getState().highlightMode;
        return { countAfterDrag, rectsAfterDrag, rectsAfterZoom, countAfterUndo, rectsAfterUndo, modeAfterOff };
      })();
    `);
    console.log('Yellow Highlighter Test:', JSON.stringify(hlAfter));
    if (
      hlAfter.countAfterDrag !== 1 ||
      hlAfter.rectsAfterDrag < 1 ||
      hlAfter.rectsAfterZoom < 1 ||
      hlAfter.countAfterUndo !== 0 ||
      hlAfter.rectsAfterUndo !== 0 ||
      hlAfter.modeAfterOff !== false
    ) {
      throw new Error('Yellow Highlighter smoke test failed: ' + JSON.stringify(hlAfter));
    }

    // Box/Square Highlight + Color Picker smoke test (blue box across multiple lines)
    const boxRects = await whiteboardWin.webContents.executeJavaScript(`
      (async () => {
        await window.__wbTest.setZoom(1.0);
        const scroll = document.getElementById('pdf-scroll');
        if (scroll) { scroll.scrollTop = 0; scroll.scrollLeft = 0; }
        await new Promise(r => setTimeout(r, 200));
        window.__wbTest.action('set-highlight-color', { color: 'blue' });
        window.__wbTest.action('toggle-box-highlight');
        await new Promise(r => setTimeout(r, 100));
        const slot = document.querySelector('.pdf-page-slot');
        if (!slot) return null;
        const r = slot.getBoundingClientRect();
        const x1 = Math.round(Math.max(r.left + 20, r.left + r.width * 0.2));
        const x2 = Math.round(Math.min(r.right - 20, r.left + r.width * 0.8));
        const y1 = Math.round(Math.max(r.top + 20, r.top + r.height * 0.18));
        const y2 = Math.round(Math.min(r.bottom - 20, r.top + r.height * 0.38));
        const st = window.__wbTest.getState();
        return { tool: st.highlightTool, color: st.highlightColor, x1, y1, x2, y2 };
      })();
    `);
    if (!boxRects || boxRects.tool !== 'box' || boxRects.color !== 'blue') {
      throw new Error('Box highlight tool/color failed to activate: ' + JSON.stringify(boxRects));
    }
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: boxRects.x1, y: boxRects.y1 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: boxRects.x1, y: boxRects.y1, button: 'left', clickCount: 1 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: boxRects.x2, y: boxRects.y2 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: boxRects.x2, y: boxRects.y2, button: 'left', clickCount: 1 });
    await new Promise((r) => setTimeout(r, 300));
    const boxAfter = await whiteboardWin.webContents.executeJavaScript(`
      (async () => {
        const countAfterBox = window.__wbTest.getState().highlightCount;
        const boxEls = document.querySelectorAll('.pdf-hl-box').length;
        window.__wbTest.action('undo-highlight');
        await new Promise(r => setTimeout(r, 150));
        const countAfterUndo = window.__wbTest.getState().highlightCount;
        window.__wbTest.action('toggle-box-highlight');
        const toolAfterOff = window.__wbTest.getState().highlightTool;
        return { countAfterBox, boxEls, countAfterUndo, toolAfterOff };
      })();
    `);
    console.log('Box Highlighter Test:', JSON.stringify(boxAfter));
    if (boxAfter.countAfterBox !== 1 || boxAfter.boxEls !== 1 || boxAfter.countAfterUndo !== 0 || boxAfter.toolAfterOff !== null) {
      throw new Error('Box Highlighter smoke test failed: ' + JSON.stringify(boxAfter));
    }

    // Auto-save Annotations + Tap-to-Erase + Spotlight/Laser/Blackout/Freeze smoke tests
    const saveKey = samplePdf.trim().toLowerCase();
    const eraseSetup = await whiteboardWin.webContents.executeJavaScript(`
      (async () => {
        window.__wbTest.action('set-highlight-color', { color: 'green' });
        window.__wbTest.action('toggle-box-highlight');
        await new Promise(r => setTimeout(r, 80));
        const slot = document.querySelector('.pdf-page-slot');
        const r = slot.getBoundingClientRect();
        return {
          x1: Math.round(r.left + r.width * 0.25),
          y1: Math.round(r.top + r.height * 0.22),
          x2: Math.round(r.left + r.width * 0.65),
          y2: Math.round(r.top + r.height * 0.34),
        };
      })();
    `);
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: eraseSetup.x1, y: eraseSetup.y1 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: eraseSetup.x1, y: eraseSetup.y1, button: 'left', clickCount: 1 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: eraseSetup.x2, y: eraseSetup.y2 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: eraseSetup.x2, y: eraseSetup.y2, button: 'left', clickCount: 1 });
    await new Promise((r) => setTimeout(r, 300));
    const savedCount = (annotationsMap[saveKey] || []).length;

    await whiteboardWin.webContents.executeJavaScript(`
      (async () => {
        window.__wbTest.action('toggle-erase-highlight');
        await new Promise(r => setTimeout(r, 80));
      })();
    `);
    const midX = Math.round((eraseSetup.x1 + eraseSetup.x2) / 2);
    const midY = Math.round((eraseSetup.y1 + eraseSetup.y2) / 2);
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: midX, y: midY });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: midX, y: midY, button: 'left', clickCount: 1 });
    whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: midX, y: midY, button: 'left', clickCount: 1 });
    await new Promise((r) => setTimeout(r, 250));
    const afterEraseCount = (annotationsMap[saveKey] || []).length;

    const overlaysRes = await whiteboardWin.webContents.executeJavaScript(`
      (async () => {
        window.__wbTest.action('toggle-erase-highlight');
        window.__wbTest.action('toggle-spotlight');
        const spotOn = window.__wbTest.getState().spotlightOn;
        window.__wbTest.action('toggle-spotlight');
        const spotOff = window.__wbTest.getState().spotlightOn;
        window.__wbTest.action('toggle-laser');
        const laserOn = window.__wbTest.getState().laserOn;
        window.__wbTest.action('toggle-laser');
        const laserOff = window.__wbTest.getState().laserOn;
        window.__wbTest.action('toggle-blackout');
        const blackOn = window.__wbTest.getState().blackoutOn;
        window.__wbTest.action('toggle-blackout');
        const blackOff = window.__wbTest.getState().blackoutOn;
        const hlCount = window.__wbTest.getState().highlightCount;
        return { hlCount, spotOn, spotOff, laserOn, laserOff, blackOn, blackOff };
      })();
    `);
    setProjectorFrozen(true);
    await new Promise((r) => setTimeout(r, 80));
    const frozenOn = await whiteboardWin.webContents.executeJavaScript(`window.__wbTest.getState().frozen`);
    setProjectorFrozen(false);
    await new Promise((r) => setTimeout(r, 80));
    const frozenOff = await whiteboardWin.webContents.executeJavaScript(`window.__wbTest.getState().frozen`);

    console.log('v1.5 Features Test:', JSON.stringify({ savedCount, afterEraseCount, ...overlaysRes, frozenOn, frozenOff }));
    if (
      savedCount !== 1 ||
      afterEraseCount !== 0 ||
      overlaysRes.hlCount !== 0 ||
      !overlaysRes.spotOn || overlaysRes.spotOff ||
      !overlaysRes.laserOn || overlaysRes.laserOff ||
      !overlaysRes.blackOn || overlaysRes.blackOff ||
      !frozenOn || frozenOff
    ) {
      throw new Error('v1.5 Features smoke test failed');
    }

    // PIN Lock verification + lock.html presence check (no fullscreen window opened during smoke test)
    const lockHtmlExists = fs.existsSync(path.join(RENDERER_DIR, 'lock.html'));
    const wrongPinRes = lockScreen.verifyPin('0000');
    const rightPinRes = lockScreen.verifyPin(config.system?.pinCode || '1234');
    console.log('PIN Lock Check:', JSON.stringify({ lockHtmlExists, wrongPinRes, rightPinRes }));
    if (!lockHtmlExists || wrongPinRes.ok !== false || rightPinRes.ok !== true) {
      throw new Error('PIN Lock smoke test failed');
    }

    if (!NO_PROJECTOR) {
      console.log('Running 10-second live stability test against projector...');
      let connectedOnce = false;
      for (let i = 0; i < 40; i++) {
        const st = streamer.getStatus();
        if (st.connected && st.stats.frames >= 2) {
          connectedOnce = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      const startSt = streamer.getStatus();
      await new Promise((r) => setTimeout(r, 10000));
      const finalSt = streamer.getStatus();
      console.log('LIVE STABILITY RESULT:', JSON.stringify({ startFrames: startSt.stats.frames, finalSt }));
      if (!connectedOnce || !finalSt.connected || finalSt.stats.frames < 1 || finalSt.stats.reconnects > startSt.stats.reconnects) {
        throw new Error('Live stability test failed: ' + JSON.stringify(finalSt));
      }
    }

    console.log('=== SMOKE TEST PASSED ===');
    isQuitting = true;
    app.exit(0);
  } catch (err) {
    console.error('=== SMOKE TEST FAILED ===', err);
    isQuitting = true;
    app.exit(1);
  }
}

if (!IS_SMOKE_TEST) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (controlWin && !controlWin.isDestroyed()) {
        if (controlWin.isMinimized()) controlWin.restore();
        controlWin.show();
        controlWin.focus();
      }
    });
  }
}

app.whenReady().then(() => {
  loadConfig();
  loadAnnotations();
  syncSleepBlocker();
  registerAppProtocol();
  registerIPC();

  powerMonitor.on('lock-screen', () => {
    if (config.system?.preventSleep !== false && streamer) {
      streamer._log('Windows locked — projector stream kept alive');
      if (!projectorFrozen && lastLiveJpeg) streamer.setFrame(lastLiveJpeg);
    }
  });
  powerMonitor.on('unlock-screen', () => {
    bridge.syncConfig();
    if (streamer) streamer._log('Windows unlocked — AirMouse re-synced');
  });

  streamer = new PwLinkStreamer(config.projector);
  streamer.on('status', (st) => {
    pushControlEvent('control:projector-status', st);
    pushWhiteboardEvent('whiteboard:projector-status', st);
  });
  streamer.on('log', (entry) => {
    pushControlEvent('control:projector-log', entry);
  });
  streamer.on('firstRequest', () => {
    if (!streamer._currentJpeg) {
      streamer._log(`[DIAG v2] No whiteboard frame yet (paints=${paintEvents}, reason=${lastDropReason})`);
      if (triggerWhiteboardCapture) triggerWhiteboardCapture();
    } else if (!projectorFrozen) {
      // Force fresh frame on reconnect (e.g. Ethernet -> Wi-Fi switch) so projector never stays blank
      streamer.forceNextFrame();
      if (triggerWhiteboardCapture) {
        setTimeout(() => { if (triggerWhiteboardCapture) triggerWhiteboardCapture(); }, 250);
      }
    }
  });

  createWhiteboardWindow();
  if (!IS_SMOKE_TEST) {
    createControlWindow();
    trayManager.create();
    bridge.start();

    // Emergency shortcut to toggle AirMouse isolation so PC mouse/keyboard always stays safe
    globalShortcut.register('CommandOrControl+Shift+M', () => {
      toggleAirMouseIsolation();
    });
  }

  if (!NO_PROJECTOR && config.projector.autoConnect) {
    streamer.start();
  }
  streamer._log(`Build v${APP_VERSION}: software OSR + HiDPI scaling enabled`);

  if (IS_SMOKE_TEST) {
    runSmokeTest();
  } else if (config.updater && config.updater.autoCheck) {
    setTimeout(async () => {
      try {
        const res = await updater.checkForUpdates({
          repo: config.updater.repo || updater.DEFAULT_REPO,
          branch: config.updater.branch || updater.DEFAULT_BRANCH,
          currentSha: config.updater.lastInstalledSha || '',
        });
        pushControlEvent('control:update-status', res);
      } catch {}
    }, 4000);
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  lockScreen.unlock();
  if (sleepBlockerId !== null && powerSaveBlocker.isStarted(sleepBlockerId)) {
    powerSaveBlocker.stop(sleepBlockerId);
    sleepBlockerId = null;
  }
  bridge.stop();
  if (streamer) streamer.stop();
});

app.on('window-all-closed', () => {
  if (isQuitting) app.quit();
});
