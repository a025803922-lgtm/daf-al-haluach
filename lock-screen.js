'use strict';
// Full-screen PIN lock for the PC monitor (the whiteboard/AirMouse keep working).
const path = require('path');
const { BrowserWindow, screen } = require('electron');
const { ROOT } = require('./paths');

function createLockScreen({ getConfig, syncBridgeConfig, isQuitting, log }) {
  let isPcLocked = false;
  let lockWins = [];

  function lockPcScreen() {
    if (!getConfig().system?.pinLockEnabled) {
      return { ok: false, error: 'PIN lock is disabled in Settings' };
    }
    if (isPcLocked) return { ok: true };
    isPcLocked = true;
    syncBridgeConfig();

    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const ordered = [primary, ...displays.filter((d) => d.id !== primary.id)];

    ordered.forEach((d, idx) => {
      const isPrimary = idx === 0;
      const win = new BrowserWindow({
        x: d.bounds.x,
        y: d.bounds.y,
        width: d.bounds.width,
        height: d.bounds.height,
        kiosk: true,
        fullscreen: true,
        alwaysOnTop: true,
        frame: false,
        movable: false,
        minimizable: false,
        skipTaskbar: true,
        autoHideMenuBar: true,
        show: false,
        backgroundColor: '#020617',
        webPreferences: {
          preload: path.join(ROOT, 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      win.setAlwaysOnTop(true, 'screen-saver', 1);
      win.on('close', (e) => {
        if (isPcLocked && !isQuitting()) e.preventDefault();
      });
      if (isPrimary) {
        win.on('blur', () => {
          if (isPcLocked && !win.isDestroyed()) {
            win.setAlwaysOnTop(true, 'screen-saver', 1);
            win.moveTop();
          }
        });
      }
      win.once('ready-to-show', () => {
        win.setBounds(d.bounds);
        win.setFullScreen(true);
        win.setKiosk(true);
        win.setAlwaysOnTop(true, 'screen-saver', 1);
        win.show();
        if (isPrimary) {
          win.moveTop();
          win.focus();
        }
      });
      win.loadURL(isPrimary ? 'app://local/lock.html' : 'app://local/lock.html?secondary=1');
      lockWins.push(win);
    });
    log('PC Monitor PIN Lock ENABLED (AirMouse stays active)');
    return { ok: true };
  }

  function unlockPcScreen() {
    isPcLocked = false;
    const wins = lockWins;
    lockWins = [];
    for (const w of wins) {
      try {
        if (w && !w.isDestroyed()) {
          try { w.setKiosk(false); w.setFullScreen(false); } catch {}
          w.destroy();
        }
      } catch {}
    }
    if (wins.length > 0) log('PC Monitor PIN Lock UNLOCKED');
    return { ok: true };
  }

  function verifyAndUnlockPin(enteredPin) {
    const expected = String(getConfig().system?.pinCode || '1234').trim();
    const actual = String(enteredPin || '').trim();
    if (actual && actual === expected) {
      unlockPcScreen();
      return { ok: true };
    }
    return { ok: false };
  }

  return {
    lock: lockPcScreen,
    unlock: unlockPcScreen,
    verifyPin: verifyAndUnlockPin,
    isLocked: () => isPcLocked,
  };
}

module.exports = { createLockScreen };
