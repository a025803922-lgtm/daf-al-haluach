'use strict';
// Cross-platform "start with PC" support:
// - Windows: Electron's built-in login-item API (and removes legacy .lnk shortcut).
// - Linux (Ubuntu): standard ~/.config/autostart/daf-al-haluach.desktop entry.
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = __dirname;
const IS_WIN = process.platform === 'win32';

function legacyShortcutPath() {
  return path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Daf Al HaLuach.lnk');
}

function linuxAutostartPath() {
  return path.join(os.homedir(), '.config', 'autostart', 'daf-al-haluach.desktop');
}

function launchTarget() {
  if (!IS_WIN) {
    return path.join(ROOT, 'launch-ubuntu.sh');
  }
  const exe = path.join(ROOT, 'DafAlHaLuach.exe');
  return fs.existsSync(exe) ? exe : path.join(ROOT, 'Launch Classroom Projector.bat');
}

function getStartupStatus() {
  if (!IS_WIN) {
    return fs.existsSync(linuxAutostartPath());
  }
  const opts = { path: launchTarget(), args: [] };
  return app.getLoginItemSettings(opts).openAtLogin || fs.existsSync(legacyShortcutPath());
}

async function setStartupEnabled(enable) {
  try {
    if (!IS_WIN) {
      const desk = linuxAutostartPath();
      if (enable) {
        fs.mkdirSync(path.dirname(desk), { recursive: true });
        const icon = path.join(ROOT, 'assets', 'icon.png');
        const target = launchTarget();
        const execLine = /\s/.test(target) ? `"${target}"` : target;
        const content = [
          '[Desktop Entry]',
          'Type=Application',
          'Name=דף על הלוח (Daf Al HaLuach)',
          `Exec=${execLine}`,
          `Path=${ROOT}`,
          `Icon=${icon}`,
          'Terminal=false',
          'StartupNotify=false',
          'X-GNOME-Autostart-enabled=true',
          'X-GNOME-Autostart-Delay=3',
          '',
        ].join('\n');
        fs.writeFileSync(desk, content, 'utf8');
      } else if (fs.existsSync(desk)) {
        fs.unlinkSync(desk);
      }
      return { ok: true, enabled: !!enable };
    }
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
