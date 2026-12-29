'use strict';
// Translates raw AirMouse bridge messages (move/button/wheel/key/consumer) into whiteboard actions.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

function createAirMouseInput({
  getConfig,
  getWhiteboardWin,
  pushWhiteboardEvent,
  pushControlEvent,
  getCaptureKeyMode,
  syncBridgeConfig,
  log,
  isProjectorConnected = () => true,
  onWakeProjector = () => {},
  onToggleBlank = () => {},
  wakeCooldownMs = 15000,
  wakeLongMs = 900,
  wakeDoubleMs = 900,
  fsDoubleMs = 550,
}) {
  const MODIFIER_VKS = new Set([16, 17, 18, 91, 92, 160, 161, 162, 163, 164, 165]);
  const PRESENTER_FS_PAIR = new Set([116, 27]);

  function normalizeWakeId(sig) {
    if (sig.kind === 'key' && PRESENTER_FS_PAIR.has(Number(sig.code))) {
      return 'key:presenter-fs';
    }
    return `${sig.kind}:${sig.code}`;
  }
  let lastCursor = { x: 640, y: 400 };
  let airMouseDevices = [];
  let lastZoomAt = 0;
  let lastWakeAt = 0;
  let lastWakeTapId = '';
  let lastWakeTapAt = 0;
  let wakeLongTimer = null;
  let wakeLongId = '';
  let fsDoubleTimer = null;
  const heldKeys = new Set();

  function matchesFullscreenKey(vk) {
    if (vk === 122) return true;
    const customVk = Number(getConfig()?.airmouse?.fullscreenVKey) || 0;
    if (customVk <= 0 || MODIFIER_VKS.has(customVk)) return false;
    if (PRESENTER_FS_PAIR.has(customVk)) return PRESENTER_FS_PAIR.has(vk);
    return vk === customVk;
  }

  function clearFsDouble() {
    if (fsDoubleTimer) {
      clearTimeout(fsDoubleTimer);
      fsDoubleTimer = null;
    }
  }

  function handleFullscreenButtonPress() {
    if (fsDoubleMs <= 0) {
      pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'toggle-fullscreen' });
      return;
    }
    if (fsDoubleTimer) {
      clearFsDouble();
      if (isProjectorConnected() || getConfig()?.airmouse?.wakeProjectorEnabled === false) {
        try {
          onToggleBlank();
        } catch {}
      }
      return;
    }
    fsDoubleTimer = setTimeout(() => {
      fsDoubleTimer = null;
      pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'toggle-fullscreen' });
    }, fsDoubleMs);
    if (fsDoubleTimer.unref) fsDoubleTimer.unref();
  }

  function clearWakeLong() {
    if (wakeLongTimer) {
      clearTimeout(wakeLongTimer);
      wakeLongTimer = null;
    }
    wakeLongId = '';
  }

  function hasCustomWakeTarget() {
    const am = getConfig()?.airmouse || {};
    const customVk = Number(am.wakeVKey) || 0;
    return Boolean(
      String(am.wakeButton || '').trim() ||
      (customVk > 0 && !MODIFIER_VKS.has(customVk)) ||
      Number(am.wakeConsumerUsage) > 0
    );
  }

  function matchesWakeTarget(sig) {
    const am = getConfig()?.airmouse || {};
    if (am.wakeProjectorEnabled === false) return false;
    if (isProjectorConnected()) return false;
    if (sig.kind === 'key' && MODIFIER_VKS.has(Number(sig.code))) return false;
    if (hasCustomWakeTarget()) {
      const customBtn = String(am.wakeButton || '').trim();
      const customVk = Number(am.wakeVKey) || 0;
      const customUsage = Number(am.wakeConsumerUsage) || 0;
      if (sig.kind === 'button') return Boolean(customBtn && sig.code === customBtn);
      if (sig.kind === 'key') {
        if (customVk <= 0 || MODIFIER_VKS.has(customVk)) return false;
        if (PRESENTER_FS_PAIR.has(customVk)) return PRESENTER_FS_PAIR.has(Number(sig.code));
        return Number(sig.code) === customVk;
      }
      if (sig.kind === 'consumer') return Boolean(customUsage > 0 && Number(sig.code) === customUsage);
      return false;
    }
    return true;
  }

  function triggerWake(label) {
    const now = Date.now();
    clearWakeLong();
    lastWakeTapId = '';
    lastWakeTapAt = 0;
    if (now - lastWakeAt < wakeCooldownMs) return false;
    lastWakeAt = now;
    try {
      onWakeProjector(label);
    } catch {}
    return true;
  }

  function handleWakeDown(sig, label) {
    if (!matchesWakeTarget(sig)) return false;
    const am = getConfig()?.airmouse || {};
    const gesture = am.wakeGesture || 'both';
    const id = normalizeWakeId(sig);
    const now = Date.now();

    // Presenter corner cursor-lock button emits a single short VK 66 ('B') pulse only after
    // a hardware long-press, so treat it as a completed long-press wake.
    if (sig.kind === 'key' && Number(sig.code) === 66 && (gesture === 'long' || gesture === 'both')) {
      return triggerWake(`${label} (hardware long-press)`);
    }

    if (gesture === 'double' || gesture === 'both') {
      const matchedTap = hasCustomWakeTarget()
        ? lastWakeTapId === id
        : lastWakeTapAt > 0;
      if (matchedTap && now - lastWakeTapAt <= wakeDoubleMs) {
        return triggerWake(`${label} (double-press)`);
      }
      lastWakeTapId = id;
      lastWakeTapAt = now;
    }

    if ((gesture === 'long' || gesture === 'both') && (sig.kind === 'button' || sig.kind === 'key')) {
      clearWakeLong();
      wakeLongId = id;
      wakeLongTimer = setTimeout(() => {
        wakeLongTimer = null;
        if (wakeLongId === id && !isProjectorConnected()) {
          triggerWake(`${label} (long-press)`);
        }
      }, wakeLongMs);
      if (wakeLongTimer.unref) wakeLongTimer.unref();
    }
    return false;
  }

  function handleWakeUp(sig) {
    const id = normalizeWakeId(sig);
    if (wakeLongId === id) {
      clearWakeLong();
    }
  }
  const wb = () => {
    const w = getWhiteboardWin();
    return w && !w.isDestroyed() ? w : null;
  };

  function vkeyToLabel(vk) {
    const map = {
      8: 'Backspace', 9: 'Tab', 13: 'Enter', 27: 'Esc', 32: 'Space',
      33: 'PageUp', 34: 'PageDown', 35: 'End', 36: 'Home',
      37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown',
      112: 'F1', 113: 'F2', 114: 'F3', 115: 'F4', 116: 'F5', 117: 'F6',
      118: 'F7', 119: 'F8', 120: 'F9', 121: 'F10', 122: 'F11', 123: 'F12',
      166: 'BrowserBack', 167: 'BrowserForward', 172: 'BrowserHome',
      173: 'VolumeMute', 174: 'VolumeDown', 175: 'VolumeUp',
      176: 'MediaNext', 177: 'MediaPrev', 178: 'MediaStop', 179: 'MediaPlayPause',
    };
    if (map[vk]) return map[vk];
    if (vk >= 65 && vk <= 90) return String.fromCharCode(vk);
    if (vk >= 48 && vk <= 57) return String.fromCharCode(vk);
    return `VK_${vk}`;
  }

  const airMouseDebugLines = [];
  let debugFlushTimer = null;
  function logAirMouseDebug(obj) {
    try {
      const line = `[${new Date().toISOString()}] ${JSON.stringify(obj)}`;
      airMouseDebugLines.push(line);
      if (airMouseDebugLines.length > 80) airMouseDebugLines.shift();
      if (!debugFlushTimer) {
        debugFlushTimer = setTimeout(() => {
          debugFlushTimer = null;
          try {
            const logPath = path.join(app.getPath('userData'), 'airmouse-debug.log');
            fs.promises.writeFile(logPath, airMouseDebugLines.join('\n') + '\n', 'utf8').catch(() => {});
          } catch {}
        }, 500);
        if (debugFlushTimer.unref) debugFlushTimer.unref();
      }
    } catch {}
  }

  let lastMoveDispatchedAt = 0;
  let pendingMove = null;
  let pendingMoveTimer = null;

  function dispatchMove(x, y) {
    lastMoveDispatchedAt = Date.now();
    if (wb()) {
      wb().webContents.sendInputEvent({ type: 'mouseMove', x, y });
      pushWhiteboardEvent('whiteboard:cursor', { x, y });
    }
  }

  function cancelPendingMove() {
    if (pendingMoveTimer) {
      clearTimeout(pendingMoveTimer);
      pendingMoveTimer = null;
    }
    pendingMove = null;
  }

  function flushPendingMove() {
    if (pendingMoveTimer) {
      clearTimeout(pendingMoveTimer);
      pendingMoveTimer = null;
    }
    if (!pendingMove) return;
    const { x, y } = pendingMove;
    pendingMove = null;
    dispatchMove(x, y);
  }

  let airMousePenSuppressUntil = 0;

  function emitDpad(dir) {
    let finalDir = dir;
    if (getConfig()?.airmouse?.swapLeftRight) {
      finalDir = dir === 'left' ? 'right' : 'left';
    }
    pushWhiteboardEvent('whiteboard:airmouse-action', {
      type: finalDir === 'left' ? 'dpad-left' : 'dpad-right',
    });
  }

  function dispatchExtraButton() {
    const act = getConfig().airmouse.extraButtonAction || 'back';
    if (act === 'fullscreen') {
      handleFullscreenButtonPress();
      return;
    }
    pushWhiteboardEvent('whiteboard:airmouse-action', {
      type: act,
    });
  }

  function emitZoomDebounced(direction) {
    const now = Date.now();
    if (now - lastZoomAt < 120) return;
    lastZoomAt = now;
    pushWhiteboardEvent('whiteboard:airmouse-action', { type: direction });
  }

  function handleBridgeMessage(msg) {
    if (msg.type === 'ready') {
      syncBridgeConfig();
      return;
    }
    if (msg.type === 'devices') {
      airMouseDevices = msg.devices || [];
      pushControlEvent('control:devices', airMouseDevices);
      return;
    }
    if (msg.type === 'target_status') {
      if (log) {
        log(msg.connected
          ? `AirMouse USB connected (${msg.vidPid || 'target'})`
          : `AirMouse USB disconnected (${msg.vidPid || 'target'})`);
      }
      pushControlEvent('control:airmouse-event', {
        event: 'target_status',
        connected: Boolean(msg.connected),
        vidPid: msg.vidPid || '',
      });
      return;
    }
    if (msg.type === 'device_detected') {
      pushControlEvent('control:airmouse-event', {
        event: 'device_detected',
        vidPid: msg.vidPid,
        kind: msg.kind,
      });
      return;
    }
    if (msg.type === 'move') {
      lastCursor = { x: msg.x, y: msg.y };
      const now = Date.now();
      const elapsed = now - lastMoveDispatchedAt;
      if (elapsed >= 4) {
        cancelPendingMove();
        dispatchMove(msg.x, msg.y);
      } else {
        pendingMove = { x: msg.x, y: msg.y };
        if (!pendingMoveTimer) {
          pendingMoveTimer = setTimeout(() => {
            pendingMoveTimer = null;
            flushPendingMove();
          }, Math.max(2, 4 - elapsed));
          if (pendingMoveTimer.unref) pendingMoveTimer.unref();
        }
      }
      return;
    }
    logAirMouseDebug(msg);
    if (msg.type === 'button') {
      if (!getCaptureKeyMode()) {
        if (msg.down) handleWakeDown({ kind: 'button', code: msg.button }, `Button ${msg.button}`);
        else handleWakeUp({ kind: 'button', code: msg.button });
      }
      if (msg.button === 'left' && Date.now() < airMousePenSuppressUntil) {
        return; // Suppress synthetic click emitted by presenter Ctrl+P/Ctrl+U pen button
      }
      const hadPendingMove = Boolean(pendingMove);
      const movedSinceLast = msg.x !== lastCursor.x || msg.y !== lastCursor.y;
      cancelPendingMove();
      lastCursor = { x: msg.x, y: msg.y };
      if (msg.down) {
        pushControlEvent('control:airmouse-event', {
          event: 'button',
          button: msg.button,
          x: msg.x,
          y: msg.y,
          fromAirMouse: true,
        });
      }
      if (wb()) {
        if (msg.down || hadPendingMove || movedSinceLast) {
          wb().webContents.sendInputEvent({ type: 'mouseMove', x: msg.x, y: msg.y });
          pushWhiteboardEvent('whiteboard:cursor', lastCursor);
        }
        if (msg.button === 'right') {
          if (!msg.down) {
            pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'right-click', x: msg.x, y: msg.y });
          }
        } else if (msg.button === 'x1') {
          if (!msg.down) {
            pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'dpad-left' });
          }
        } else if (msg.button === 'x2') {
          if (!msg.down) {
            pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'dpad-right' });
          }
        } else {
          wb().webContents.sendInputEvent({
            type: msg.down ? 'mouseDown' : 'mouseUp',
            x: msg.x,
            y: msg.y,
            button: msg.button,
            clickCount: 1,
          });
          pushWhiteboardEvent('whiteboard:cursor-click', { button: msg.button, down: msg.down, x: msg.x, y: msg.y });
        }
      }
      return;
    }
    if (msg.type === 'wheel') {
      flushPendingMove();
      pushControlEvent('control:airmouse-event', {
        event: 'wheel',
        delta: msg.delta,
        fromAirMouse: true,
      });
      if (wb()) {
        pushWhiteboardEvent('whiteboard:airmouse-action', {
          type: msg.delta > 0 ? 'scroll-up' : 'scroll-down',
          amount: Math.abs(msg.delta),
          source: 'wheel',
        });
      }
      return;
    }
    if (msg.type === 'hwheel') {
      flushPendingMove();
      pushControlEvent('control:airmouse-event', {
        event: 'hwheel',
        delta: msg.delta,
        fromAirMouse: true,
      });
      if (wb()) {
        pushWhiteboardEvent('whiteboard:airmouse-action', {
          type: msg.delta < 0 ? 'dpad-left' : 'dpad-right',
        });
      }
      return;
    }
    if (msg.type === 'consumer') {
      const ev = {
        event: 'consumer',
        usage: msg.usage,
        name: msg.name,
        rawHex: msg.rawHex || '',
        fromAirMouse: msg.fromAirMouse,
        vidPid: msg.vidPid,
      };
      pushControlEvent('control:airmouse-event', ev);
      if (getCaptureKeyMode()) return;
      if (msg.fromAirMouse !== false) {
        const cLabel = msg.name || `HID 0x${Number(msg.usage).toString(16).toUpperCase()}`;
        if (handleWakeDown({ kind: 'consumer', code: Number(msg.usage) }, cLabel)) {
          clearFsDouble();
          return;
        }
      }
      if (Number(getConfig().airmouse.fullscreenConsumerUsage) > 0 && Number(msg.usage) === Number(getConfig().airmouse.fullscreenConsumerUsage)) {
        handleFullscreenButtonPress();
        return;
      }
      if (msg.name === 'VolumeUp') {
        emitZoomDebounced('zoom-in');
      } else if (msg.name === 'VolumeDown') {
        emitZoomDebounced('zoom-out');
      } else if (msg.name === 'ChannelUp') {
        pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'scroll-up' });
      } else if (msg.name === 'ChannelDown') {
        pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'scroll-down' });
      } else if (msg.name === 'PrevTrack') {
        pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'dpad-left' });
      } else if (msg.name === 'NextTrack') {
        pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'dpad-right' });
      } else if (msg.name === 'Home' || msg.name === 'Back') {
        dispatchExtraButton();
      }
      return;
    }
    if (msg.type === 'key') {
      const vk = Number(msg.vkey);
      if (!msg.down) {
        heldKeys.delete(vk);
        handleWakeUp({ kind: 'key', code: vk });
        return;
      }
      const isRepeat = heldKeys.has(vk);
      heldKeys.add(vk);
      const label = vkeyToLabel(vk);
      pushControlEvent('control:airmouse-event', {
        event: 'key',
        vkey: vk,
        label,
        fromAirMouse: msg.fromAirMouse,
        vidPid: msg.vidPid,
      });
      if (getCaptureKeyMode()) return;
      const woke = (!isRepeat && (msg.fromAirMouse || vk === 174 || vk === 175))
        ? handleWakeDown({ kind: 'key', code: vk }, label)
        : false;
      if (woke) {
        clearFsDouble();
        return;
      }

      if (vk === 175) {
        emitZoomDebounced('zoom-in');
        return;
      }
      if (vk === 174) {
        emitZoomDebounced('zoom-out');
        return;
      }
      if (matchesFullscreenKey(vk)) {
        handleFullscreenButtonPress();
        return;
      }
      if (!msg.fromAirMouse) return;

      if (vk === 33 || vk === 38) {
        pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'scroll-up' });
      } else if (vk === 34 || vk === 40) {
        pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'scroll-down' });
      } else if (vk === 37 || vk === 177) {
        emitDpad('left');
      } else if (vk === 39 || vk === 176 || vk === 167) {
        emitDpad('right');
      } else if (vk === 80) {
        // AirMouse presenter button (Ctrl+P -> synthetic click -> Ctrl+U)
        airMousePenSuppressUntil = Date.now() + 1500;
        emitDpad('left');
      } else if (vk === 85) {
        // Release of presenter Ctrl+P/Ctrl+U button
        airMousePenSuppressUntil = 0;
      } else if (vk === 69) {
        // AirMouse presenter button (E = PowerPoint Erase)
        emitDpad('right');
      } else if (vk === 8) {
        pushWhiteboardEvent('whiteboard:airmouse-action', { type: 'back' });
      } else if (vk === 116 || vk === 27 || vk === 166 || vk === 172 || vk === 36) {
        // Presenter fullscreen button alternates Shift+F5 (VK 116) and Esc (VK 27)
        dispatchExtraButton();
      } else if (vk === 13) {
        // AirMouse OK/Enter clicks at current cursor
        flushPendingMove();
        if (wb()) {
          wb().webContents.sendInputEvent({
            type: 'mouseDown', x: lastCursor.x, y: lastCursor.y, button: 'left', clickCount: 1,
          });
          setTimeout(() => {
            if (wb()) {
              wb().webContents.sendInputEvent({
                type: 'mouseUp', x: lastCursor.x, y: lastCursor.y, button: 'left', clickCount: 1,
              });
            }
          }, 40);
        }
      }
    }
  }

  return {
    handleBridgeMessage,
    getLastCursor: () => lastCursor,
    setLastCursor: (c) => { lastCursor = c; },
    getDevices: () => airMouseDevices,
  };
}

module.exports = { createAirMouseInput };
