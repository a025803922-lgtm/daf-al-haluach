'use strict';
// Windows "start with PC" support using Electron's built-in login-item API
// (replaces the old PowerShell-created Startup-folder shortcut).
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;

function legacyShortcutPath() {
  return path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Daf Al HaLuach.lnk');
}

function launchTarget() {
  const exe = path.join(ROOT, 'DafAlHaLuach.exe');
  return fs.existsSync(exe) ? exe : path.join(ROOT, 'Launch Classroom Projector.bat');
}

function getStartupStatus() {
  const opts = { path: launchTarget(), args: [] };
  return app.getLoginItemSettings(opts).openAtLogin || fs.existsSync(legacyShortcutPath());
}

async function setStartupEnabled(enable) {
  try {
    // Always remove the old shortcut so the app never starts twice.
    const lnk = legacyShortcutPath();
    if (fs.existsSync(lnk)) fs.unlinkSync(lnk);
    app.setLoginItemSettings({ openAtLogin: !!enable, path: launchTarget(), args: [] });
    return { ok: true, enabled: !!enable };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = { getStartupStatus, setStartupEnabled };
