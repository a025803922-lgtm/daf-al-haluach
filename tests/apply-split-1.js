'use strict';
// One-off refactor (UTF-8 safe): move paths, config store and app:// protocol out of main.js.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
let s = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const nl = s.includes('\r\n') ? '\r\n' : '\n';
const toLF = (t) => t.replace(/\r\n/g, '\n');
const idx = (m, from = 0) => { const i = s.indexOf(m, from); if (i < 0) throw new Error('marker not found: ' + m); return i; };
const cut = (startMarker, endMarker) => {
  const a = idx(startMarker); const b = idx(endMarker, a);
  const text = s.slice(a, b);
  s = s.slice(0, a) + s.slice(b);
  return { text: toLF(text), at: a };
};
const insertAt = (at, text) => { s = s.slice(0, at) + text.replace(/\n/g, nl) + s.slice(at); };

// 1. protocol handler (+ MIME table)
const mime = cut('const MIME_TYPES = {', 'const DEFAULT_CONFIG = {');
const proto = cut('function registerAppProtocol() {', 'function sendBridgeCmd(');

// 2. config defaults + deepMerge
const defaults = cut('const DEFAULT_CONFIG = {', 'let configPath = \'\';');

// 3. config / annotation persistence -> wrappers
const persist = cut('function loadConfig() {', 'function setProjectorFrozen(');
insertAt(persist.at, `function loadConfig() {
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

`);

// 4. path constants
const pathsStart = idx("const RENDERER_DIR = path.join(__dirname, 'renderer');");
const pathsEnd = idx("const ICON_ICO = path.join(ASSETS_DIR, 'icon.ico');") + "const ICON_ICO = path.join(ASSETS_DIR, 'icon.ico');".length;
const pathsText = toLF(s.slice(pathsStart, pathsEnd));
s = s.slice(0, pathsStart) + `const { RENDERER_DIR, PDFJS_DIR, ASSETS_DIR, SAMPLE_DIR, BRIDGE_EXE, ICON_PNG, ICON_ICO } = require('./paths');` + s.slice(pathsEnd);

// requires
s = s.replace("const updater = require('./updater');", "const updater = require('./updater');" + nl + "const configStore = require('./config-store');" + nl + "const { registerAppProtocol } = require('./app-protocol');");
s = s.replace("const { PwLinkStreamer", "const { DEFAULT_CONFIG, deepMerge } = configStore;" + nl + "const { PwLinkStreamer");
fs.writeFileSync(path.join(root, 'main.js'), s, 'utf8');

// new files
fs.writeFileSync(path.join(root, 'paths.js'), `'use strict';
const path = require('path');

${pathsText.replace(/__dirname/g, 'ROOT')}

module.exports = { ROOT, RENDERER_DIR, PDFJS_DIR, ASSETS_DIR, SAMPLE_DIR, BRIDGE_EXE, ICON_PNG, ICON_ICO };
`.replace("'use strict';\nconst path = require('path');\n", "'use strict';\nconst path = require('path');\n\nconst ROOT = __dirname;"), 'utf8');

fs.writeFileSync(path.join(root, 'config-store.js'), `'use strict';
// Default settings plus load/save helpers for config.json and annotations.json.
const fs = require('fs');
const path = require('path');
const updater = require('./updater');

${defaults.text.trimEnd()}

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
`, 'utf8');

fs.writeFileSync(path.join(root, 'app-protocol.js'), `'use strict';
// Serves the renderer, pdf.js and assets over the privileged app:// scheme.
const fs = require('fs');
const path = require('path');
const { protocol } = require('electron');
const { RENDERER_DIR, PDFJS_DIR, ASSETS_DIR } = require('./paths');

${mime.text.trimEnd()}

${proto.text.trimEnd()}

module.exports = { registerAppProtocol };
`, 'utf8');
console.log('refactor applied');
