'use strict';

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const {
  buildAnnounce,
  authResponse,
  buildPrefix,
  encodeVarint,
  buildFramePacket,
  EMPTY_UPDATE,
  checkJpegIsBaseline420,
  parseFramebufferUpdateRequests,
} = require('../pwlink-streamer');

const os = require('os');
const {
  classifyFile,
  sortEntries,
  getParentPath,
  listDirectory,
} = require('../fs-service');
const { isWordFile, detectRealFormat, normalizeDocxBordersXml, getEngineOrder, convertWordToPdf } = require('../doc-converter');
const { parseRepoSpec, buildGitHubUrls, isUpdateAvailable, applyExtractedUpdate } = require('../updater');

async function run() {
  // 1. pwLink protocol helpers
  const ann = buildAnnounce(28797);
  assert.strictEqual(ann.toString('hex'), '8200000111707d01', 'Announce packet exact match');

  const auth0 = authResponse(0x00);
  assert.strictEqual(auth0.length, 35, 'Auth response length must be 1 + 32 + 2');
  assert.strictEqual(auth0[0], 0x00);
  assert.strictEqual(auth0.subarray(33).toString('hex'), '28f5');

  const prefix1280 = buildPrefix(1280, 800);
  assert.strictEqual(prefix1280.length, 98, 'Prefix length must be 98 bytes');
  assert.strictEqual(prefix1280.readUInt16BE(32), 1280);
  assert.strictEqual(prefix1280.readUInt16BE(34), 800);
  assert.strictEqual(prefix1280.readUInt16BE(76), 1280);
  assert.strictEqual(prefix1280.readUInt16BE(78), 800);
  assert.strictEqual(prefix1280.readUInt16BE(93), 1280);
  assert.strictEqual(prefix1280.readUInt16BE(95), 800);

  assert.deepStrictEqual(encodeVarint(127), Buffer.from([0x7f]));
  assert.deepStrictEqual(encodeVarint(128), Buffer.from([0x80, 0x01]));
  assert.deepStrictEqual(encodeVarint(300), Buffer.from([0xac, 0x02]));

  const fakeJpg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x20, 0x05, 0x00, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
  const info420 = checkJpegIsBaseline420(fakeJpg);
  assert.strictEqual(info420.valid, true);
  assert.strictEqual(info420.baseline, true);
  assert.strictEqual(info420.subsampling420, true);
  assert.strictEqual(info420.width, 1280);
  assert.strictEqual(info420.height, 800);

  const pkt = buildFramePacket(fakeJpg, 1280, 800);
  assert.strictEqual(pkt.readUInt16BE(2), 1, 'numRects = 1');
  assert.strictEqual(pkt.readUInt32BE(12), 0x20, 'JPEG encoding = 0x20');
  assert.strictEqual(pkt[16], 0x90, 'JPEG sub-header = 0x90');
  assert.deepStrictEqual(EMPTY_UPDATE, Buffer.from([0x00, 0x00, 0x00, 0x00]), 'Empty 0-rect update');

  const reqBuf = Buffer.from('030000000000050003200301', 'hex');
  const parsed = parseFramebufferUpdateRequests(reqBuf);
  assert.strictEqual(parsed.reqs.length, 1);
  assert.strictEqual(parsed.reqs[0].width, 1280);
  assert.strictEqual(parsed.reqs[0].height, 800);
  assert.strictEqual(parsed.remainder.length, 2, 'Partial trailing request preserved');

  // 2. fs-service helpers
  assert.strictEqual(classifyFile('Lessons', true), 'folder');
  assert.strictEqual(classifyFile('Math.PDF', false), 'pdf');
  assert.strictEqual(classifyFile('Lesson.docx', false), 'word');
  assert.strictEqual(classifyFile('Handout.doc', false), 'word');
  assert.strictEqual(classifyFile('board.jpg', false), 'image');
  assert.strictEqual(classifyFile('notes.docx', false), 'word');
  assert.strictEqual(classifyFile('notes.txt', false), 'other');
  assert.strictEqual(isWordFile('C:\\docs\\lesson.DOCX'), true);
  assert.strictEqual(isWordFile('C:\\docs\\lesson.pdf'), false);
  assert.strictEqual(getParentPath('/home/user/Documents/Gemara'), '/home/user/Documents');
  assert.strictEqual(getParentPath('/home/user'), '/home');
  assert.strictEqual(getParentPath('/'), null);
  assert.deepStrictEqual(getEngineOrder('auto'), ['libreoffice', 'word', 'builtin'], 'Auto prefers LibreOffice first');
  assert.deepStrictEqual(getEngineOrder('libreoffice'), ['libreoffice']);
  assert.deepStrictEqual(getEngineOrder('word'), ['word']);
  assert.deepStrictEqual(getEngineOrder('builtin'), ['builtin']);

  // 3. GitHub updater helpers
  assert.deepStrictEqual(parseRepoSpec('a025803922-lgtm/daf-al-haluach'), {
    owner: 'a025803922-lgtm',
    repo: 'daf-al-haluach',
  });
  assert.deepStrictEqual(parseRepoSpec('https://github.com/owner/my-repo.git'), {
    owner: 'owner',
    repo: 'my-repo',
  });
  const urls = buildGitHubUrls('a025803922-lgtm', 'daf-al-haluach', 'main');
  assert.strictEqual(urls.commitApiUrl, 'https://api.github.com/repos/a025803922-lgtm/daf-al-haluach/commits/main');
  assert.strictEqual(urls.zipUrl, 'https://github.com/a025803922-lgtm/daf-al-haluach/archive/refs/heads/main.zip');
  assert.strictEqual(isUpdateAvailable('', 'abc123'), true);
  assert.strictEqual(isUpdateAvailable('abc123', 'abc123'), false);
  assert.strictEqual(isUpdateAvailable('abc123', 'def456'), true);

  // Magic-byte detection for misnamed Word files
  assert.deepStrictEqual(detectRealFormat(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), '.docx'), { format: 'zip', ext: '.docx' });
  assert.deepStrictEqual(detectRealFormat(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), '.docx'), { format: 'ole2', ext: '.doc' });
  assert.deepStrictEqual(detectRealFormat(Buffer.from('{\\rtf1\\ansi test'), '.docx'), { format: 'rtf', ext: '.rtf' });
  assert.deepStrictEqual(detectRealFormat(Buffer.from('  <html><body>hi</body></html>'), '.docx'), { format: 'html', ext: '.html' });
  assert.deepStrictEqual(detectRealFormat(Buffer.from('%PDF-1.7 test'), '.docx'), { format: 'pdf', ext: '.pdf' });

  // LibreOffice border normalization for Word compound/3D borders
  const borderIn = '<w:tblBorders><w:top w:val="thinThickSmallGap" w:sz="24" w:space="0" w:color="auto"/><w:left w:val="thickThinSmallGap" w:sz="24" w:space="0" w:color="auto"/><w:bottom w:val="dashDotStroked" w:sz="24" w:space="0" w:color="auto"/><w:right w:val="threeDEmboss" w:sz="24" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="nil"/></w:tblBorders>';
  const borderOut = normalizeDocxBordersXml(borderIn);
  assert.strictEqual(borderOut, '<w:tblBorders><w:top w:val="single" w:sz="16" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="16" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="16" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="16" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="nil"/></w:tblBorders>');

  // Direct Node.js updater applyExtractedUpdate test
  {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-upd-test-'));
    const tempDir = path.join(tmpRoot, 'download-tmp');
    const extractedRoot = path.join(tempDir, 'extracted');
    const targetDir = path.join(tmpRoot, 'app');
    try {
      fs.mkdirSync(path.join(extractedRoot, 'renderer'), { recursive: true });
      fs.mkdirSync(path.join(extractedRoot, 'node_modules'), { recursive: true });
      fs.mkdirSync(path.join(extractedRoot, '.git'), { recursive: true });
      fs.writeFileSync(path.join(extractedRoot, 'main.js'), 'NEW_MAIN');
      fs.writeFileSync(path.join(extractedRoot, 'renderer', 'control.html'), 'NEW_CONTROL');
      fs.writeFileSync(path.join(extractedRoot, 'node_modules', 'skip.txt'), 'SKIP');
      fs.writeFileSync(path.join(extractedRoot, '.git', 'skip.txt'), 'SKIP');

      fs.mkdirSync(path.join(targetDir, 'renderer'), { recursive: true });
      fs.mkdirSync(path.join(targetDir, 'node_modules'), { recursive: true });
      fs.writeFileSync(path.join(targetDir, 'main.js'), 'OLD_MAIN');
      fs.writeFileSync(path.join(targetDir, 'renderer', 'control.html'), 'OLD_CONTROL');
      fs.writeFileSync(path.join(targetDir, 'node_modules', 'keep.txt'), 'KEEP');

      const res = await applyExtractedUpdate({ extractedRoot, targetDir, tempDir });
      assert.strictEqual(res.copiedCount, 2, 'Should copy only non-ignored files');
      assert.strictEqual(fs.readFileSync(path.join(targetDir, 'main.js'), 'utf8'), 'NEW_MAIN');
      assert.strictEqual(fs.readFileSync(path.join(targetDir, 'renderer', 'control.html'), 'utf8'), 'NEW_CONTROL');
      assert.strictEqual(fs.readFileSync(path.join(targetDir, 'node_modules', 'keep.txt'), 'utf8'), 'KEEP');
      assert.strictEqual(fs.existsSync(path.join(targetDir, 'node_modules', 'skip.txt')), false);
      assert.strictEqual(fs.existsSync(path.join(targetDir, '.git')), false);
      assert.strictEqual(fs.existsSync(tempDir), false, 'Should clean up tempDir');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }

  const sorted = sortEntries([
    { name: 'notes.txt', type: 'other' },
    { name: 'Lesson 10.pdf', type: 'pdf' },
    { name: 'Lesson 2.pdf', type: 'pdf' },
    { name: 'Worksheet.docx', type: 'word' },
    { name: 'א.pdf', type: 'pdf' },
    { name: 'Slides', type: 'folder' },
    { name: 'diagram.png', type: 'image' },
  ]);
  assert.strictEqual(sorted[0].name, 'Slides');
  const idxL2 = sorted.findIndex((e) => e.name === 'Lesson 2.pdf');
  const idxL10 = sorted.findIndex((e) => e.name === 'Lesson 10.pdf');
  const idxHeb = sorted.findIndex((e) => e.name === 'א.pdf');
  const idxWord = sorted.findIndex((e) => e.name === 'Worksheet.docx');
  const idxImg = sorted.findIndex((e) => e.name === 'diagram.png');
  assert.ok(idxL2 > 0 && idxL2 < idxL10, 'Numeric natural ordering Lesson 2 < Lesson 10');
  assert.ok(idxHeb > 0 && idxHeb < idxWord, 'PDFs come before Word docs');
  assert.ok(idxWord > idxHeb && idxWord < idxImg, 'Word docs come before images');
  assert.strictEqual(sorted[sorted.length - 1].name, 'notes.txt');

  assert.strictEqual(getParentPath('\\\\server\\share'), null, 'UNC root parent is Home');
  assert.strictEqual(getParentPath('\\\\server\\share\\folder'), '\\\\server\\share');
  assert.strictEqual(getParentPath('C:\\'), null);
  assert.strictEqual(getParentPath('C:\\Users\\Test'), 'C:\\Users');

  const sampleDir = path.join(__dirname, '..', 'sample-pdfs');
  if (fs.existsSync(sampleDir)) {
    const listed = await listDirectory(sampleDir);
    assert.ok(listed.entries.some((e) => e.name === 'Welcome Classroom Guide.pdf'));
  }

  let threw = false;
  try {
    await listDirectory('Z:\\__definitely_nonexistent_folder_12345__');
  } catch {
    threw = true;
  }
  assert.strictEqual(threw, true, 'Non-existent path must throw cleanly');

  const sampleDocx = path.join(sampleDir, 'Sample Word Lesson.docx');
  if (fs.existsSync(sampleDocx)) {
    const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-word-test-'));
    try {
      const r1 = await convertWordToPdf(sampleDocx, tmpCache);
      assert.strictEqual(r1.cached, false, 'First conversion must not be cached');
      assert.ok(fs.statSync(r1.pdfPath).size > 500, 'Converted PDF must be non-empty');
      const r2 = await convertWordToPdf(sampleDocx, tmpCache);
      assert.strictEqual(r2.cached, true, 'Second conversion must hit cache');
      assert.strictEqual(r2.engine, 'cache');
      console.log(`Word conversion OK: engine=${r1.engine}, size=${fs.statSync(r1.pdfPath).size} bytes`);
    } finally {
      fs.rmSync(tmpCache, { recursive: true, force: true });
    }
  }

  console.log('ALL CORE UNIT TESTS PASSED!');
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
