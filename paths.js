'use strict';
const path = require('path');

const ROOT = __dirname;
const RENDERER_DIR = path.join(ROOT, 'renderer');
const PDFJS_DIR = path.join(ROOT, 'node_modules', 'pdfjs-dist');
const ASSETS_DIR = path.join(ROOT, 'assets');
const SAMPLE_DIR = path.join(ROOT, 'sample-pdfs');
const BRIDGE_EXE = path.join(ROOT, 'airmouse-bridge', 'AirMouseBridge.exe');
const ICON_PNG = path.join(ASSETS_DIR, 'icon.png');
const ICON_ICO = path.join(ASSETS_DIR, 'icon.ico');

module.exports = { ROOT, RENDERER_DIR, PDFJS_DIR, ASSETS_DIR, SAMPLE_DIR, BRIDGE_EXE, ICON_PNG, ICON_ICO };
