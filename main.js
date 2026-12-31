'use strict';

const { app, BrowserWindow, ipcMain, protocol, globalShortcut, nativeImage, dialog, powerSaveBlocker, powerMonitor, shell } = require('electron');
const path = require('path');
const fs = require('fs');

for (const stream of [process.stdout, process.stderr]) {
  if (stream && typeof stream.on === 'function') {
    stream.on('error', (err) => {
      if (err && (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED')) return;
    });
  }
}

const CRASH_LOG_MAX_BYTES = 256 * 1024;
function appendCrashLog(tag, detail) {
  try {
    const dir = app.getPath('userData');
    const logPath = path.join(dir, 'crash.log');
    if (fs.existsSync(logPath)) {
      const st = fs.statSync(logPath);
      if (st.size > CRASH_LOG_MAX_BYTES) {
        const keep = fs.readFileSync(logPath, 'utf8').slice(-Math.floor(CRASH_LOG_MAX_BYTES / 2));
        fs.writeFileSync(logPath, keep, 'utf8');
      }
    }
    const line = `[${new Date().toISOString()}] [${tag}] ${String(detail || '').trim()}\n`;
    fs.appendFileSync(logPath, line, 'utf8');
  } catch {}
}

const { PwLinkStreamer, checkJpegIsBaseline420 } = require('./pwlink-streamer');
const pjlink = require('./pjlink');
const updater = require('./updater');
const configStore = require('./config-store');
const { createLockScreen } = require('./lock-screen');
const { createAirMouseBridge } = require('./airmouse-bridge');
const { createAirMouseInput } = require('./airmouse-input');
const { createTrayManager } = require('./tray');
const { createSmokeTest } = require('./smoke-test');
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
const PROJECTOR_MIN_INTERVAL_MS = 36;
const TARGET_FPS = 40;
const MIN_PAINT_INTERVAL_MS = 16;
const MOTION_WINDOW_MS = 450;
const MOTION_HEAVY_BYTES = 68 * 1024;
const MOTION_CAP_BYTES = 80 * 1024;
const SETTLE_DELAY_MS = 350;
const { ICON_PNG } = require('./paths');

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
let pendingPaintImage = null;
let adaptiveQuality = null;
let fastResetCooldownUntil = 0;
let qualityHoldUntil = 0;
let lastFullQBytes = 0;
let lastMotionAt = 0;
let adaptiveMotionQ = null;
let avgEncodeMs = 12;
let motionSettleTimer = null;
let pendingSettleImage = null;
let lastBridgeSetPosAt = 0;
let paintEvents = 0;
let lastDropReason = 'waiting for first paint';
let triggerWhiteboardCapture = null;
let pendingCaptureTimer = null;
let jpegFormatChecked = false;
let lastJpegInfo = null;
let isQuitting = false;
let captureKeyMode = false;
let wbCrashTimes = [];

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
  syncBridgeConfig: () => bridge.syncConfig(true),
  log: (msg) => { if (streamer) streamer._log(msg); },
  isProjectorConnected: () => Boolean(streamer && streamer.getStatus().connected),
  onWakeProjector: (label) => sendPjlinkPower({ on: true, source: `AirMouse Wake: ${label}` }),
  onToggleBlank: () => toggleProjectorBlank({ source: 'AirMouse Double-Fullscreen', fallbackBlackout: true }),
});

const bridge = createAirMouseBridge({
  getConfig: () => config,
  getCaptureKeyMode: () => captureKeyMode,
  onMessage: (msg) => airInput.handleBridgeMessage(msg),
  disabled: IS_SMOKE_TEST,
  log: (msg) => { if (streamer) streamer._log(msg); },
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

const smokeTest = createSmokeTest({
  getWhiteboardWin: () => whiteboardWin,
  getStreamer: () => streamer,
  getConfig: () => config,
  getLastJpegInfo: () => lastJpegInfo,
  getAnnotations: () => annotationsMap,
  setProjectorFrozen: (v) => setProjectorFrozen(v),
  lockScreen,
  noProjector: NO_PROJECTOR,
  markQuitting: () => { isQuitting = true; },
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
      sleepBlockerId = powerSaveBlocker.start('prevent-display-sleep');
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

function pushPreviewFrame(jpg) {
  if (!jpg || !controlWin || controlWin.isDestroyed() || !controlWin.isVisible() || controlWin.isMinimized()) return;
  controlWin.webContents.send('control:preview-frame', new Uint8Array(jpg.buffer, jpg.byteOffset, jpg.byteLength));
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

  whiteboardWin.webContents.on('console-message', (e) => {
    const rawLevel = e && e.level !== undefined ? e.level : 0;
    const msg = e && e.message !== undefined ? e.message : String(e || '');
    const isError = rawLevel === 'error' || (typeof rawLevel === 'number' && rawLevel >= 3);
    const isWarn = isError || rawLevel === 'warning' || (typeof rawLevel === 'number' && rawLevel >= 2);
    if (IS_SMOKE_TEST) {
      console.log(`[WB console:${rawLevel}]`, msg);
    }
    if (isError) {
      if (streamer) streamer._log(`[WB error] ${msg}`);
      appendCrashLog('WB console error', msg);
    } else if (isWarn && streamer) {
      streamer._log(`[WB warn] ${msg}`);
    }
  });

  whiteboardWin.webContents.on('did-fail-load', (_e, code, desc) => {
    if (streamer) {
      streamer._log(`Whiteboard failed to load: ${code} ${desc}`);
    }
  });

  whiteboardWin.webContents.on('render-process-gone', (_e, details) => {
    const reason = details?.reason || 'unknown';
    lastDropReason = `renderer gone: ${reason}`;
    appendCrashLog('render-process-gone', JSON.stringify(details || { reason }));
    if (streamer) streamer._log(`[WB crash] ${lastDropReason}`);
    if (!isQuitting && reason !== 'clean-exit') {
      const now = Date.now();
      wbCrashTimes = wbCrashTimes.filter((t) => now - t < 60000);
      if (wbCrashTimes.length < 3) {
        wbCrashTimes.push(now);
        if (streamer) streamer._log(`[WB crash] Auto-reloading whiteboard (${wbCrashTimes.length}/3 in 60s)...`);
        setTimeout(() => {
          if (!isQuitting && whiteboardWin && !whiteboardWin.isDestroyed()) {
            whiteboardWin.loadURL('app://local/whiteboard.html');
          }
        }, 800);
      } else if (streamer) {
        streamer._log('[WB crash] Too many crashes in 60s — auto-reload paused');
      }
    }
  });

  whiteboardWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  whiteboardWin.webContents.on('will-navigate', (e, targetUrl) => {
    if (!targetUrl.startsWith('app://')) e.preventDefault();
  });

  const clearMotionSettle = () => {
    if (motionSettleTimer) {
      clearTimeout(motionSettleTimer);
      motionSettleTimer = null;
    }
    pendingSettleImage = null;
  };

  const processImage = (image, opts = {}) => {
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

    const now = Date.now();
    lastPaintAt = now;

    let outImg = image;
    if (sz.width !== expectedW || sz.height !== expectedH) {
      outImg = image.resize({ width: expectedW, height: expectedH, quality: 'good' });
      const rsz = outImg.getSize();
      if (rsz.width !== expectedW || rsz.height !== expectedH) {
        outImg = nativeImage.createFromBitmap(image.toBitmap(), {
          width: sz.width,
          height: sz.height,
          scaleFactor: 1.0,
        }).resize({ width: expectedW, height: expectedH, quality: 'good' });
      }
    }

    const quality = Math.max(40, Math.min(100, Number(config.projector.jpegQuality) || 85));
    const baseQ = adaptiveQuality !== null ? Math.min(quality, adaptiveQuality) : quality;
    const forceFull = Boolean(opts && opts.forceFullQuality);
    if (!forceFull && motionSettleTimer) {
      clearTimeout(motionSettleTimer);
      motionSettleTimer = null;
    }
    const isMotion = !forceFull && (now - lastMotionAt < MOTION_WINDOW_MS) && lastFullQBytes > MOTION_HEAVY_BYTES;
    if (!forceFull) {
      lastMotionAt = now;
    }

    let q = baseQ;
    let jpg;
    const tEnc0 = Date.now();
    if (isMotion) {
      const initialQ = Math.max(60, Math.min(baseQ - 18, 66));
      q = adaptiveMotionQ !== null ? Math.min(baseQ, adaptiveMotionQ) : initialQ;
      jpg = outImg.toJPEG(q);
      if (jpg.length > MOTION_CAP_BYTES && q > 58) {
        q = Math.max(58, q - 6);
        jpg = outImg.toJPEG(q);
        adaptiveMotionQ = q;
      } else if (adaptiveMotionQ !== null && jpg.length < 64 * 1024 && adaptiveMotionQ < initialQ) {
        adaptiveMotionQ = Math.min(initialQ, adaptiveMotionQ + 4);
      }
      pendingSettleImage = outImg;
      motionSettleTimer = setTimeout(() => {
        motionSettleTimer = null;
        const img = pendingSettleImage;
        pendingSettleImage = null;
        if (img && whiteboardWin && !whiteboardWin.isDestroyed()) {
          processImage(img, { forceFullQuality: true });
        }
      }, SETTLE_DELAY_MS);
    } else {
      clearMotionSettle();
      adaptiveMotionQ = null;
      const MAX_SAFE_JPEG_BYTES = 165 * 1024;
      const startQ = q;
      jpg = outImg.toJPEG(q);
      let steppedDown = false;
      while (jpg.length > MAX_SAFE_JPEG_BYTES && q > 38) {
        const step = jpg.length > MAX_SAFE_JPEG_BYTES * 1.35 ? 14 : 8;
        q = Math.max(38, q - step);
        jpg = outImg.toJPEG(q);
        steppedDown = true;
      }
      if (startQ < quality || steppedDown) {
        if (jpg.length > MAX_SAFE_JPEG_BYTES || steppedDown) {
          adaptiveQuality = q;
          if (steppedDown) qualityHoldUntil = now + 3000;
        } else if (now < Math.max(fastResetCooldownUntil, qualityHoldUntil)) {
          adaptiveQuality = q;
        } else if (jpg.length < 90 * 1024) {
          adaptiveQuality = quality;
        } else if (jpg.length < 130 * 1024) {
          adaptiveQuality = Math.min(quality, q + 5);
        } else {
          adaptiveQuality = q;
        }
      } else {
        adaptiveQuality = null;
      }
      if (jpg.length >= 1000) {
        lastFullQBytes = jpg.length;
      }
    }
    avgEncodeMs = Math.max(6, Math.min(22, avgEncodeMs * 0.75 + (Date.now() - tEnc0) * 0.25));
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

    if (now - lastPreviewAt >= 150) {
      if (controlWin && !controlWin.isDestroyed() && controlWin.isVisible() && !controlWin.isMinimized()) {
        lastPreviewAt = now;
        pushPreviewFrame(jpg);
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
      processImage(img, { forceFullQuality: true });
    }).catch((err) => {
      lastDropReason = `capturePage error: ${err.message}`;
      if (streamer) streamer._log(`[DIAG v2] ${lastDropReason}`);
    });
  };

  whiteboardWin.webContents.setFrameRate(TARGET_FPS);
  whiteboardWin.webContents.on('paint', (_event, _dirty, image) => {
    paintEvents++;
    if (!image || image.isEmpty()) return;
    const now = Date.now();
    const elapsed = now - lastPaintAt;
    const paintWait = Math.max(0, MIN_PAINT_INTERVAL_MS - elapsed);
    const streamWait = (streamer && streamer.getStatus().connected && !projectorFrozen) ? streamer.msUntilReady() : 0;
    const leadMs = Math.round(avgEncodeMs);
    const deferMs = Math.max(paintWait, streamWait > leadMs + 3 ? Math.min(60, streamWait - leadMs) : 0);
    if (deferMs > 0) {
      pendingPaintImage = image;
      if (!pendingCaptureTimer) {
        pendingCaptureTimer = setTimeout(() => {
          pendingCaptureTimer = null;
          const img = pendingPaintImage;
          pendingPaintImage = null;
          if (img && whiteboardWin && !whiteboardWin.isDestroyed()) {
            processImage(img);
          }
        }, Math.max(4, deferMs));
      }
      return;
    }
    pendingPaintImage = null;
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
          whiteboardWin.webContents.capturePage().then((img) => processImage(img, { forceFullQuality: true })).catch(() => {});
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
    if (lastLiveJpeg) pushPreviewFrame(lastLiveJpeg);
  });
  controlWin.on('show', () => {
    if (lastLiveJpeg) pushPreviewFrame(lastLiveJpeg);
  });
  controlWin.on('restore', () => {
    if (lastLiveJpeg) pushPreviewFrame(lastLiveJpeg);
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

async function sendPjlinkPower({ on, host, password, source = 'UI' } = {}) {
  const targetHost = String(host || config.projector.host || '').trim();
  const port = Number(config.projector.pjlinkPort) || pjlink.DEFAULT_PORT;
  const pwd = password !== undefined ? String(password) : String(config.projector.pjlinkPassword || '');
  const res = await pjlink.setPower({ host: targetHost, port, password: pwd, on: Boolean(on) });
  const msg = res.ok
    ? `[${source}] PJLink Power ${on ? 'ON' : 'OFF'} sent to ${targetHost}`
    : `[${source}] PJLink Power ${on ? 'ON' : 'OFF'} failed: ${res.error}`;
  if (streamer) streamer._log(msg);
  if (!IS_SMOKE_TEST) console.log(`[${new Date().toISOString()}] ${msg}`);
  if (res.ok && !on && streamer && streamer.getStatus().connected) {
    streamer._scheduleReconnect('Projector powered OFF');
  }
  if (res.ok && on && streamer && config.projector.autoConnect) {
    for (const delayMs of [6000, 15000]) {
      setTimeout(() => {
        if (streamer && config.projector.autoConnect && !streamer.getStatus().connected) {
          streamer.reconnectNow();
        }
      }, delayMs);
    }
  }
  return res;
}

let blankInFlight = false;
async function toggleProjectorBlank({ muted, host, password, source = 'UI', fallbackBlackout = false } = {}) {
  if (blankInFlight) return { ok: false, error: 'Blank toggle already in progress' };
  blankInFlight = true;
  try {
    const targetHost = String(host || config.projector.host || '').trim();
    const port = Number(config.projector.pjlinkPort) || pjlink.DEFAULT_PORT;
    const pwd = password !== undefined ? String(password) : String(config.projector.pjlinkPassword || '');
    const res = typeof muted === 'boolean'
      ? await pjlink.setAvMute({ host: targetHost, port, password: pwd, muted })
      : await pjlink.toggleAvMute({ host: targetHost, port, password: pwd });
    const msg = res.ok
      ? `[${source}] Projector Blank Screen ${res.muted ? 'ON' : 'OFF'} (${targetHost})`
      : `[${source}] Projector Blank Screen failed: ${res.error}`;
    if (streamer) streamer._log(msg);
    if (!IS_SMOKE_TEST) console.log(`[${new Date().toISOString()}] ${msg}`);
    if (!res.ok && fallbackBlackout) {
      pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'toggle-blackout' });
    }
    return res;
  } finally {
    blankInFlight = false;
  }
}

function registerIPC() {
  registerFileIPC({
    getConfig: () => config,
    getAnnotations: () => annotationsMap,
    saveAnnotations,
    pushWhiteboardEvent,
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
    if (config.projector.jpegQuality !== prevQ || config.projector.width !== prevW || config.projector.height !== prevH || config.explorer.inkDarkness !== prevInk) {
      adaptiveQuality = null;
      fastResetCooldownUntil = 0;
      qualityHoldUntil = 0;
      lastFullQBytes = 0;
      adaptiveMotionQ = null;
      if (motionSettleTimer) {
        clearTimeout(motionSettleTimer);
        motionSettleTimer = null;
      }
      pendingSettleImage = null;
    }
    if (whiteboardWin && !whiteboardWin.isDestroyed() && (config.projector.width !== prevW || config.projector.height !== prevH)) {
      whiteboardWin.setContentSize(Number(config.projector.width) || 1280, Number(config.projector.height) || 800);
    }
    if (config.projector.jpegQuality !== prevQ) {
      if (streamer) {
        streamer._log(`JPEG Quality set to ${config.projector.jpegQuality} (safe cap 165KB)`);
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
  ipcMain.handle('projector:openWebPage', async (_e, hostOverride) => {
    const host = String(hostOverride || config.projector.host || '').trim();
    if (!host || !/^[a-zA-Z0-9.-]+$/.test(host)) {
      return { ok: false, error: 'Invalid projector IP address' };
    }
    const url = `http://${host}`;
    try {
      await shell.openExternal(url);
      if (streamer) streamer._log(`Opened projector web page: ${url}`);
      return { ok: true, url };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });
  ipcMain.handle('projector:pjlinkStatus', async (_e, overrides = {}) => {
    const host = String((overrides && overrides.host) || config.projector.host || '').trim();
    const port = Number(config.projector.pjlinkPort) || pjlink.DEFAULT_PORT;
    const password = overrides && overrides.password !== undefined
      ? String(overrides.password)
      : String(config.projector.pjlinkPassword || '');
    return pjlink.getInfo({ host, port, password });
  });
  ipcMain.handle('projector:pjlinkPower', async (_e, { on, host, password } = {}) => {
    return sendPjlinkPower({ on, host, password, source: 'UI' });
  });
  ipcMain.handle('projector:pjlinkInput', async (_e, { code = '51', host, password } = {}) => {
    const targetHost = String(host || config.projector.host || '').trim();
    const port = Number(config.projector.pjlinkPort) || pjlink.DEFAULT_PORT;
    const pwd = password !== undefined ? String(password) : String(config.projector.pjlinkPassword || '');
    const res = await pjlink.setInput({ host: targetHost, port, password: pwd, code });
    if (streamer) {
      streamer._log(
        res.ok
          ? `PJLink switched ${targetHost} to ${res.label} (${res.code})`
          : `PJLink input switch failed: ${res.error}`
      );
    }
    return res;
  });
  ipcMain.handle('projector:pjlinkBlank', async (_e, opts = {}) => {
    return toggleProjectorBlank({ ...opts, source: 'UI', fallbackBlackout: false });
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
  ipcMain.on('preview:input', (_e, ev) => {
    if (!whiteboardWin || whiteboardWin.isDestroyed() || !ev) return;
    const x = Math.max(0, Math.min((config.projector.width || 1280) - 1, Math.round(ev.x)));
    const y = Math.max(0, Math.min((config.projector.height || 800) - 1, Math.round(ev.y)));
    if (ev.type === 'mouseMove') {
      airInput.setLastCursor({ x, y });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x, y });
      pushWhiteboardEvent('whiteboard:cursor', airInput.getLastCursor());
      const now = Date.now();
      if (now - lastBridgeSetPosAt >= 100) {
        lastBridgeSetPosAt = now;
        bridge.send({ cmd: 'setPos', x, y });
      }
    } else if (ev.type === 'mouseDown' || ev.type === 'mouseUp') {
      lastBridgeSetPosAt = Date.now();
      bridge.send({ cmd: 'setPos', x, y });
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
    const opts = { properties: ['openFile'] };
    if (process.platform === 'win32') {
      opts.filters = [{ name: 'Executable', extensions: ['exe'] }];
    }
    const res = await dialog.showOpenDialog(controlWin, opts);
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

process.on('uncaughtException', (err) => {
  if (err && (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED')) return;
  const detail = (err && err.stack) ? err.stack : String(err);
  appendCrashLog('uncaughtException', detail);
  if (streamer) streamer._log(`[uncaughtException] ${err && err.message ? err.message : detail}`);
});

process.on('unhandledRejection', (reason) => {
  const detail = (reason && reason.stack) ? reason.stack : String(reason);
  appendCrashLog('unhandledRejection', detail);
  if (streamer) streamer._log(`[unhandledRejection] ${reason && reason.message ? reason.message : detail}`);
});

app.on('child-process-gone', (_e, details) => {
  appendCrashLog('child-process-gone', JSON.stringify(details || {}));
  if (streamer) streamer._log(`[child-process-gone] ${details?.type || 'unknown'}: ${details?.reason || 'unknown'}`);
});

if (process.platform !== 'win32') {
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
      if (isQuitting) return;
      isQuitting = true;
      appendCrashLog('signal', `Received ${sig}, shutting down cleanly`);
      app.quit();
      const timer = setTimeout(() => app.exit(0), 1500);
      if (timer.unref) timer.unref();
    });
  }
  process.on('SIGHUP', () => {
    appendCrashLog('signal', 'Received SIGHUP (ignored)');
  });
}

app.whenReady().then(() => {
  loadConfig();
  loadAnnotations();
  syncSleepBlocker();
  registerAppProtocol();
  registerIPC();

  powerMonitor.on('lock-screen', () => {
    if (config.system?.preventSleep !== false && streamer) {
      streamer._log('Screen locked — projector stream kept alive');
      if (!projectorFrozen && lastLiveJpeg) streamer.setFrame(lastLiveJpeg);
    }
  });
  powerMonitor.on('unlock-screen', () => {
    bridge.syncConfig(true);
    if (streamer) streamer._log('Screen unlocked — AirMouse re-synced');
  });

  streamer = new PwLinkStreamer({ ...config.projector, minFullIntervalMs: PROJECTOR_MIN_INTERVAL_MS });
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
        setTimeout(() => {
          if (!triggerWhiteboardCapture) return;
          triggerWhiteboardCapture().then(() => {
            if (streamer && !projectorFrozen) streamer.forceNextFrame();
          });
        }, 350);
      }
    }
  });
  streamer.on('fastReset', ({ reason }) => {
    const baseQ = adaptiveQuality !== null
      ? adaptiveQuality
      : Math.max(40, Math.min(100, Number(config.projector.jpegQuality) || 85));
    const nextQ = Math.max(38, baseQ - 8);
    if (nextQ < baseQ) {
      adaptiveQuality = nextQ;
    }
    fastResetCooldownUntil = Date.now() + 20000;
    const nextIntervalMs = streamer.stepBackPacing(15, 75);
    if (streamer) {
      streamer._log(`Stepping JPEG quality down to Q${adaptiveQuality || nextQ} and pacing to ${nextIntervalMs}ms after fast disconnect (${reason})`);
    }
    if (triggerWhiteboardCapture) triggerWhiteboardCapture();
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
    smokeTest.run();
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

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (motionSettleTimer) {
    clearTimeout(motionSettleTimer);
    motionSettleTimer = null;
  }
  pendingSettleImage = null;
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
