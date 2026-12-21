'use strict';
// One-off refactor (UTF-8 safe): move runSmokeTest() out of main.js into smoke-test.js.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
let s = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const nl = s.includes('\r\n') ? '\r\n' : '\n';
const toLF = (t) => t.replace(/\r\n/g, '\n');
const idx = (m, from = 0) => { const i = s.indexOf(m, from); if (i < 0) throw new Error('marker not found: ' + m); return i; };

const a = idx('async function runSmokeTest() {');
const b = idx('if (!IS_SMOKE_TEST) {', a);
let body = toLF(s.slice(a, b));
s = s.slice(0, a) + s.slice(b);

body = body
  .replace('async function runSmokeTest() {', 'async function run() {\n  const whiteboardWin = getWhiteboardWin();')
  .replace(/\blastJpegInfo\b/g, 'getLastJpegInfo()')
  .replace(/\bannotationsMap\b/g, 'getAnnotations()')
  .replace(/\bconfig\./g, 'getConfig().')
  .replace(/\bstreamer\./g, 'getStreamer().')
  .replace(/\bNO_PROJECTOR\b/g, 'noProjector')
  .replace(/isQuitting = true;/g, 'markQuitting();');
const ind = (t) => t.split('\n').map((l) => (l.trim() ? '  ' + l : l)).join('\n');

fs.writeFileSync(path.join(root, 'smoke-test.js'), `'use strict';
// End-to-end smoke test (run with: electron . --smoke-test --no-projector).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { SAMPLE_DIR, RENDERER_DIR } = require('./paths');

function createSmokeTest({ getWhiteboardWin, getStreamer, getConfig, getLastJpegInfo, getAnnotations, setProjectorFrozen, lockScreen, noProjector, markQuitting }) {
${ind(body.trimEnd())}

  return { run };
}

module.exports = { createSmokeTest };
`, 'utf8');

const wiring = `const smokeTest = createSmokeTest({
  getWhiteboardWin: () => whiteboardWin,
  getStreamer: () => streamer,
  getConfig: () => config,
  getLastJpegInfo: () => lastJpegInfo,
  getAnnotations: () => annotationsMap,
  setProjectorFrozen: (v) => setProjectorFrozen(v),
  lockScreen,
  noProjector: NO_PROJECTOR,
  markQuitting: () => { isQuitting = true; },
});

`.replace(/\n/g, nl);
const at = idx('function setProjectorFrozen(');
s = s.slice(0, at) + wiring + s.slice(at);
s = s.replace('runSmokeTest();', 'smokeTest.run();');
s = s.replace("const { createTrayManager } = require('./tray');", "const { createTrayManager } = require('./tray');" + nl + "const { createSmokeTest } = require('./smoke-test');");
fs.writeFileSync(path.join(root, 'main.js'), s, 'utf8');
console.log('applied');
