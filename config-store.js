'use strict';
// Default settings plus load/save helpers for config.json and annotations.json.
const fs = require('fs');
const path = require('path');
const updater = require('./updater');

const DEFAULT_CONFIG = {
  projector: {
    host: '10.0.0.211',
    ctrlPort: 5500,
    rfbPort: 28797,
    width: 1280,
    height: 800,
    jpegQuality: 85,
    autoConnect: true,
    pjlinkPort: 4352,
    pjlinkPassword: '',
  },
  airmouse: {
    vidPid: 'VID_1919&PID_1919',
    isolate: true,
    sensitivity: 1.35,
    volumeZoomStep: 0.15,
    scrollStepPx: 260,
    panStepPx: 260,
    rightClickExplorer: 'back',
    rightClickPdf: 'menu',
    dpadLeftRight: 'smart',
    swapLeftRight: false,
    extraButtonAction: 'back',
    fullscreenVKey: 116, // Presenter Shift+F5 / Esc (F11 always works too)
    fullscreenConsumerUsage: 0,
    wakeProjectorEnabled: true,
    wakeGesture: 'both', // 'double' | 'long' | 'both'
    wakeButton: '',
    wakeVKey: 0,
    wakeConsumerUsage: 0,
  },
  explorer: {
    pinnedFolders: [],
    networkShares: [],
    showAllFiles: true,
    tileSize: 'large',
    theme: 'dark',
    wordEngine: 'auto',
    libreOfficePath: '',
    recentFiles: [],
    restoreSession: true,
    inkDarkness: 35,
  },
  session: {
    tabs: [],
    activeFilePath: '',
  },
  ui: {
    language: 'en',
  },
  updater: {
    repo: updater.DEFAULT_REPO,
    branch: updater.DEFAULT_BRANCH,
    autoCheck: true,
    lastInstalledSha: '',
  },
  system: {
    preventSleep: true,
    pinLockEnabled: true,
    pinCode: '1234',
  },
};

function deepMerge(target, source) {
  const out = { ...target };
  if (!source || typeof source !== 'object') return out;
  for (const key of Object.keys(source)) {
    if (
      source[key] &&
      typeof source[key] === 'object' &&
      !Array.isArray(source[key]) &&
      target[key] &&
      typeof target[key] === 'object'
    ) {
      out[key] = deepMerge(target[key], source[key]);
    } else if (source[key] !== undefined) {
      out[key] = source[key];
    }
  }
  return out;
}

function loadConfigFile(file) {
  try {
    if (fs.existsSync(file)) {
      return deepMerge(DEFAULT_CONFIG, JSON.parse(fs.readFileSync(file, 'utf8')));
    }
  } catch (err) {
    console.warn('Failed to load config, using defaults:', err.message);
  }
  return deepMerge(DEFAULT_CONFIG, {});
}

function saveConfigFile(file, config) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(config, null, 2), 'utf8');
  } catch (err) {
    console.warn('Failed to save config:', err.message);
  }
}

function loadAnnotationsFile(file) {
  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.warn('Failed to load annotations:', err.message);
  }
  return {};
}

const MAX_ANNOTATED_FILES = 200;

function saveAnnotationsFile(file, map) {
  try {
    const keys = Object.keys(map);
    if (keys.length > MAX_ANNOTATED_FILES) {
      for (const k of keys.slice(0, keys.length - MAX_ANNOTATED_FILES)) delete map[k];
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(map), 'utf8');
  } catch (err) {
    console.warn('Failed to save annotations:', err.message);
  }
}

module.exports = { DEFAULT_CONFIG, deepMerge, loadConfigFile, saveConfigFile, loadAnnotationsFile, saveAnnotationsFile };
