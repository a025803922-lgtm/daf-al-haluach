'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('classroomAPI', {
  // Config
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (patch) => ipcRenderer.invoke('config:save', patch),

  // Filesystem (local, USB, mapped & UNC network shares)
  getHomeData: () => ipcRenderer.invoke('fs:getHomeData'),
  listDir: (dirPath) => ipcRenderer.invoke('fs:listDir', dirPath),
  validatePath: (targetPath) => ipcRenderer.invoke('fs:validatePath', targetPath),
  readFileBytes: (filePath) => ipcRenderer.invoke('fs:readFileBytes', filePath),
  openWordAsPdf: (filePath) => ipcRenderer.invoke('fs:openWordAsPdf', filePath),
  getAnnotations: (filePath) => ipcRenderer.invoke('annotations:get', filePath),
  saveAnnotations: (filePath, list) => ipcRenderer.invoke('annotations:save', filePath, list),
  detectWordEngines: () => ipcRenderer.invoke('word:detectEngines'),
  clearWordCache: () => ipcRenderer.invoke('word:clearCache'),
  browseExe: () => ipcRenderer.invoke('system:browseExe'),
  checkForUpdates: (repo) => ipcRenderer.invoke('updater:check', repo),
  installUpdate: (repo) => ipcRenderer.invoke('updater:install', repo),

  // Projector streamer
  getProjectorStatus: () => ipcRenderer.invoke('projector:getStatus'),
  getProjectorFrozen: () => ipcRenderer.invoke('projector:getFrozen'),
  setProjectorFrozen: (enable) => ipcRenderer.invoke('projector:setFrozen', enable),
  reconnectProjector: () => ipcRenderer.invoke('projector:reconnectNow'),
  stopProjector: () => ipcRenderer.invoke('projector:stop'),
  startProjector: () => ipcRenderer.invoke('projector:start'),

  // AirMouse bridge
  getAirMouseDevices: () => ipcRenderer.invoke('airmouse:getDevices'),
  refreshAirMouseDevices: () => ipcRenderer.invoke('airmouse:refreshDevices'),
  setAirMouseCaptureMode: (enabled) => ipcRenderer.invoke('airmouse:setCaptureMode', enabled),
  toggleAirMouseIsolation: () => ipcRenderer.invoke('airmouse:toggleIsolation'),

  // Control window preview interaction
  sendPreviewInput: (ev) => ipcRenderer.invoke('preview:input', ev),
  sendWhiteboardAction: (action) => ipcRenderer.invoke('whiteboard:sendAction', action),

  // System
  getAppVersion: () => ipcRenderer.invoke('system:getVersion'),
  isSmokeTest: () => ipcRenderer.invoke('system:isSmokeTest'),
  lockPcScreen: () => ipcRenderer.invoke('system:lockPc'),
  unlockWithPin: (pin) => ipcRenderer.invoke('system:unlockPin', pin),
  getLockState: () => ipcRenderer.invoke('system:getLockState'),
  browseFolder: () => ipcRenderer.invoke('system:browseFolder'),
  getStartupStatus: () => ipcRenderer.invoke('system:getStartupStatus'),
  setStartup: (enable) => ipcRenderer.invoke('system:setStartup', enable),
  exitApp: () => ipcRenderer.invoke('system:exitApp'),

  // Events
  onCursor: (cb) => subscribe('whiteboard:cursor', cb),
  onCursorClick: (cb) => subscribe('whiteboard:cursor-click', cb),
  onAirmouseAction: (cb) => subscribe('whiteboard:airmouse-action', cb),
  onWhiteboardConfig: (cb) => subscribe('whiteboard:config-updated', cb),
  onWhiteboardProjectorStatus: (cb) => subscribe('whiteboard:projector-status', cb),
  onWhiteboardFreezeState: (cb) => subscribe('whiteboard:freeze-state', cb),

  onPreviewFrame: (cb) => subscribe('control:preview-frame', cb),
  onFreezeState: (cb) => subscribe('control:freeze-state', cb),
  onProjectorStatus: (cb) => subscribe('control:projector-status', cb),
  onProjectorLog: (cb) => subscribe('control:projector-log', cb),
  onDevices: (cb) => subscribe('control:devices', cb),
  onAirMouseEvent: (cb) => subscribe('control:airmouse-event', cb),
  onControlConfig: (cb) => subscribe('control:config-updated', cb),
  onUpdateStatus: (cb) => subscribe('control:update-status', cb),
});
