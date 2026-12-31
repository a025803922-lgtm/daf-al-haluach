'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Renderer API name -> IPC channel (request/response, handled in main.js).
const INVOKE = {
  getConfig: 'config:get',
  saveConfig: 'config:save',
  getHomeData: 'fs:getHomeData',
  listDir: 'fs:listDir',
  validatePath: 'fs:validatePath',
  readFileBytes: 'fs:readFileBytes',
  openWordAsPdf: 'fs:openWordAsPdf',
  getAnnotations: 'annotations:get',
  saveAnnotations: 'annotations:save',
  detectWordEngines: 'word:detectEngines',
  clearWordCache: 'word:clearCache',
  browseExe: 'system:browseExe',
  checkForUpdates: 'updater:check',
  installUpdate: 'updater:install',
  getProjectorStatus: 'projector:getStatus',
  getProjectorFrozen: 'projector:getFrozen',
  setProjectorFrozen: 'projector:setFrozen',
  reconnectProjector: 'projector:reconnectNow',
  stopProjector: 'projector:stop',
  startProjector: 'projector:start',
  openProjectorWebPage: 'projector:openWebPage',
  pjlinkStatus: 'projector:pjlinkStatus',
  pjlinkPower: 'projector:pjlinkPower',
  pjlinkInput: 'projector:pjlinkInput',
  pjlinkBlank: 'projector:pjlinkBlank',
  getAirMouseDevices: 'airmouse:getDevices',
  refreshAirMouseDevices: 'airmouse:refreshDevices',
  setAirMouseCaptureMode: 'airmouse:setCaptureMode',
  toggleAirMouseIsolation: 'airmouse:toggleIsolation',
  sendWhiteboardAction: 'whiteboard:sendAction',
  getAppVersion: 'system:getVersion',
  isSmokeTest: 'system:isSmokeTest',
  lockPcScreen: 'system:lockPc',
  unlockWithPin: 'system:unlockPin',
  getLockState: 'system:getLockState',
  browseFolder: 'system:browseFolder',
  getStartupStatus: 'system:getStartupStatus',
  setStartup: 'system:setStartup',
  exitApp: 'system:exitApp',
};

// Renderer API name -> fire-and-forget IPC channel (no round-trip reply needed).
const SEND = {
  sendPreviewInput: 'preview:input',
};

// Renderer API name -> channel pushed from main (returns an unsubscribe function).
const EVENTS = {
  onCursor: 'whiteboard:cursor',
  onCursorClick: 'whiteboard:cursor-click',
  onAirmouseAction: 'whiteboard:airmouse-action',
  onWhiteboardConfig: 'whiteboard:config-updated',
  onWhiteboardProjectorStatus: 'whiteboard:projector-status',
  onWhiteboardFreezeState: 'whiteboard:freeze-state',
  onWordCacheCleared: 'whiteboard:word-cache-cleared',
  onPreviewFrame: 'control:preview-frame',
  onFreezeState: 'control:freeze-state',
  onProjectorStatus: 'control:projector-status',
  onProjectorLog: 'control:projector-log',
  onDevices: 'control:devices',
  onAirMouseEvent: 'control:airmouse-event',
  onControlConfig: 'control:config-updated',
  onUpdateStatus: 'control:update-status',
};

function subscribe(channel, handler) {
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {};
for (const [name, channel] of Object.entries(INVOKE)) {
  api[name] = (...args) => ipcRenderer.invoke(channel, ...args);
}
for (const [name, channel] of Object.entries(SEND)) {
  api[name] = (...args) => ipcRenderer.send(channel, ...args);
}
for (const [name, channel] of Object.entries(EVENTS)) {
  api[name] = (cb) => subscribe(channel, cb);
}

contextBridge.exposeInMainWorld('classroomAPI', api);
