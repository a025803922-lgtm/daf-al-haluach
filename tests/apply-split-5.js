'use strict';
// One-off refactor (UTF-8 safe): move spotlight / laser / blackout overlays out of renderer/whiteboard.js.
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..', 'renderer');
let s = fs.readFileSync(path.join(dir, 'whiteboard.js'), 'utf8');
const nl = s.includes('\r\n') ? '\r\n' : '\n';
const toLF = (t) => t.replace(/\r\n/g, '\n');
const idx = (m, from = 0) => { const i = s.indexOf(m, from); if (i < 0) throw new Error('marker not found: ' + m); return i; };
const cut = (a1, b1) => { const a = idx(a1); const b = idx(b1, a + 1); const t = s.slice(a, b); s = s.slice(0, a) + s.slice(b); return { text: toLF(t), at: a }; };

const decl = cut('let spotlightOn = false;', 'let isFrozen = false;');
const fns = cut('function updateSpotlightPos(y) {', 'async function toggleFreeze() {');

// call sites in whiteboard.js
const rep = (re, to) => { if (!re.test(s)) throw new Error('no match ' + re); s = s.replace(re, to); };
rep(/^(\s+)(spotlightOn|laserOn|blackoutOn),\r?$/gm, (m, ws, name) => `${ws}${name}: overlays.${name},\r`);
rep(/(?<![.\w])(spotlightOn|laserOn|blackoutOn)\b(?!:)/g, 'overlays.$1');
rep(/(?<![.\w])(setSpotlight|cycleSpotlightSize|updateSpotlightPos|pushLaserTrail|setLaser|setBlackout)\(/g, 'overlays.$1(');

// instance (placed where the state used to live)
const at = idx('let isFrozen = false;') + 'let isFrozen = false;'.length;
const inst = `
const overlays = createOverlays({
  els,
  api,
  t,
  showToast: (...a) => showToast(...a),
  syncUI: () => syncHighlightUI(),
  getMode: () => mode,
  isFrozen: () => isFrozen,
  getPdfViewer: () => pdfViewer,
});`.replace(/\n/g, nl);
s = s.slice(0, at) + inst + s.slice(at);
s = s.replace("import { PdfViewer,", "import { createOverlays } from './overlays.js';" + nl + "import { PdfViewer,");
fs.writeFileSync(path.join(dir, 'whiteboard.js'), s, 'utf8');

let body = fns.text
  .replace(/\bmode ===/g, 'getMode() ===')
  .replace(/\bisFrozen\b/g, 'isFrozen()')
  .replace(/\bpdfViewer\b/g, 'getPdfViewer()')
  .replace(/syncHighlightUI\(\)/g, 'syncUI()');
const ind = (t) => t.split('\n').map((l) => (l.trim() ? '  ' + l : l)).join('\n');
const declText = ind(decl.text.replace(/^\s*\/\/.*\n/gm, (m) => m).trimEnd());
fs.writeFileSync(path.join(dir, 'overlays.js'), `// Whiteboard overlays: spotlight band, laser pointer trail and blackout screen.
export function createOverlays({ els, api, t, showToast, syncUI, getMode, isFrozen, getPdfViewer }) {
${declText}

${ind(body.trimEnd())}

  return {
    get spotlightOn() { return spotlightOn; },
    get laserOn() { return laserOn; },
    get blackoutOn() { return blackoutOn; },
    updateSpotlightPos,
    setSpotlight,
    cycleSpotlightSize,
    pushLaserTrail,
    setLaser,
    setBlackout,
  };
}
`, 'utf8');
console.log('applied');
