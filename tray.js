'use strict';
// System-tray icon and menu.
const fs = require('fs');
const { Tray, Menu, nativeImage } = require('electron');
const { ICON_PNG } = require('./paths');

function makeTrayIcon() {
  if (fs.existsSync(ICON_PNG)) {
    const img = nativeImage.createFromPath(ICON_PNG);
    if (!img.isEmpty()) return img.resize({ width: 32, height: 32 });
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect x="2" y="2" width="28" height="28" rx="6" fill="#0f2557" stroke="#f5b942" stroke-width="2"/>
  </svg>`;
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
