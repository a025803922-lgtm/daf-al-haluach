// Unit tests for whole-word PDF highlight snapping (text-layer + scanned-canvas).
import assert from 'assert';
import {
  splitAndMergeWordBoxes,
  selectWholeWordRects,
  snapScannedSelectionFromPixels,
  estimateInkLineHeightFromPixels,
  findLetterBoxAtPixel,
  computeNikkudAnchor,
  computeShapeRect,
  snapScannedShapeBoundsFromPixels,
} from '../renderer/highlight-snap.js';

// 1. Multi-word LTR item splitting
{
  const words = splitAndMergeWordBoxes([
    { str: 'hello world', dir: 'ltr', x1: 100, y1: 10, x2: 210, y2: 26, ty: 12, h: 16 },
  ]);
  assert.strictEqual(words.length, 2, 'should split into 2 words');
  assert.strictEqual(words[0].str, 'hello');
  assert.strictEqual(words[1].str, 'world');
  assert.ok(words[0].x2 < words[1].x1, 'first word must be left of second word in LTR');
}

// 2. Multi-word RTL Hebrew with nikkud (combining marks must not skew word split)
{
  const words = splitAndMergeWordBoxes([
    { str: 'הַהּוא גַּבְרָא', dir: 'rtl', x1: 100, y1: 10, x2: 220, y2: 26, ty: 12, h: 16 },
  ]);
  assert.strictEqual(words.length, 2, 'should split RTL Hebrew into 2 words');
  // In RTL, the first logical word is on the RIGHT (higher x1)
  const rightWord = words[1];
  const leftWord = words[0];
  assert.strictEqual(rightWord.str, 'הַהּוא');
  assert.strictEqual(leftWord.str, 'גַּבְרָא');
  assert.ok(rightWord.x1 > leftWord.x2);
  // Nikkud has 0 visual weight so widths are roughly proportional to base chars (4 vs 4 -> ~50/50)
  const wR = rightWord.x2 - rightWord.x1;
  const wL = leftWord.x2 - leftWord.x1;
  assert.ok(Math.abs(wR - wL) < 10, `expected balanced base-letter widths, got ${wR} vs ${wL}`);
}

// 3. Merge split per-letter Hebrew + standalone nikkud clusters into whole words
{
  const words = splitAndMergeWordBoxes([
    { str: 'גַּ', dir: 'ltr', x1: 140, y1: 10, x2: 152, y2: 26, ty: 12, h: 16 },
    { str: 'בְ', dir: 'ltr', x1: 128, y1: 10, x2: 139, y2: 26, ty: 12, h: 16 },
    { str: 'ָ', dir: 'ltr', x1: 127, y1: 10, x2: 130, y2: 26, ty: 12, h: 16 }, // detached nikkud
    { str: 'רָ', dir: 'ltr', x1: 115, y1: 10, x2: 127, y2: 26, ty: 12, h: 16 },
    { str: 'א', dir: 'ltr', x1: 102, y1: 10, x2: 114, y2: 26, ty: 12, h: 16 },
    // Space gap (12px > 16 * 0.2 = 3.2px) to next word
    { str: 'רב', dir: 'ltr', x1: 60, y1: 10, x2: 90, y2: 26, ty: 12, h: 16 },
  ]);
  assert.strictEqual(words.length, 2, 'should merge 4 letter clusters into 1 word and keep separated word distinct');
  assert.ok(words[0].x1 === 60 && words[0].x2 === 90);
  assert.ok(words[1].x1 === 102 && words[1].x2 === 152);
}

// 4. Partial-word drag snaps to full word without grabbing barely grazed neighbor
{
  const wordRects = [
    { l: 10, t: 20, r: 60, b: 40 },   // word 1 (50px wide)
    { l: 72, t: 20, r: 132, b: 40 },  // word 2 (60px wide)
    { l: 144, t: 20, r: 194, b: 40 }, // word 3 (50px wide)
  ];
  // Drag covers 80..124 of word 2 (misses 8px on left and 8px on right)
  const r1 = selectWholeWordRects(wordRects, 80, 22, 124, 38);
  assert.strictEqual(r1.length, 1);
  assert.strictEqual(r1[0].l, 72, 'left edge should snap to start of word 2');
  assert.strictEqual(r1[0].r, 132, 'right edge should snap to end of word 2');

  // Drag covers word 2 and grazes 2px of word 1 (58..60) and 2px of word 3 (144..146)
  const r2 = selectWholeWordRects(wordRects, 58, 22, 146, 38);
  assert.strictEqual(r2.length, 1);
  assert.strictEqual(r2[0].l, 72, 'barely grazed left neighbor must NOT be included');
  assert.strictEqual(r2[0].r, 132, 'barely grazed right neighbor must NOT be included');
}

// 5. Scanned-canvas pixel word snapping (3 synthetic words with 2px intra-letter gaps & 12px word spaces)
{
  const width = 200;
  const height = 50;
  const pixels = new Uint8ClampedArray(width * height * 4);
  pixels.fill(255); // pure white background

  const drawBar = (x1, x2, y1, y2) => {
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const idx = (y * width + x) * 4;
        pixels[idx] = 0;
        pixels[idx + 1] = 0;
        pixels[idx + 2] = 0;
      }
    }
  };

  // Word 1: x=10..42 (bars with 2px intra-letter gaps)
  drawBar(10, 18, 15, 34);
  drawBar(21, 29, 15, 34);
  drawBar(32, 42, 15, 34);

  // Word 2: x=56..126 (5 letters separated by 2px gaps; 14px gap from word 1 and word 3)
  drawBar(56, 66, 15, 34);   // missed first letter on left!
  drawBar(69, 80, 15, 34);
  drawBar(83, 95, 15, 34);
  drawBar(98, 110, 15, 34);
  drawBar(113, 126, 15, 34); // missed last letter on right!

  // Word 3: x=142..182
  drawBar(142, 152, 15, 34);
  drawBar(155, 167, 15, 34);
  drawBar(170, 182, 15, 34);

  // Drag covers middle of word 2 (72..106), missing its first letter (56..66) and last letter (113..126)
  const snapped = snapScannedSelectionFromPixels({
    pixels,
    width,
    height,
    dragX1: 72,
    dragY1: 18,
    dragX2: 106,
    dragY2: 31,
    scaleX: 1,
    scaleY: 1,
  });

  assert.strictEqual(snapped.length, 1, 'should detect 1 text line');
  assert.ok(snapped[0].l <= 56 && snapped[0].l >= 48, `left edge should snap to start of word 2 (got ${snapped[0].l})`);
  assert.ok(snapped[0].r >= 126 && snapped[0].r <= 134, `right edge should snap to end of word 2 (got ${snapped[0].r})`);
}

// 6. Local ink line height estimation for Nikkud auto-size on scanned pages
{
  const makeCrop = (bandTop, bandBottom) => {
    const w = 44;
    const h = 44;
    const px = new Uint8ClampedArray(w * h * 4);
    px.fill(255);
    for (let y = bandTop; y <= bandBottom; y++) {
      for (let x = 8; x <= 34; x++) {
        const idx = (y * w + x) * 4;
        px[idx] = 0;
        px[idx + 1] = 0;
        px[idx + 2] = 0;
      }
    }
    return { pixels: px, width: w, height: h, scaleY: 1 };
  };
  const hSmall = estimateInkLineHeightFromPixels(makeCrop(18, 29)); // 12px tall
  const hMed = estimateInkLineHeightFromPixels(makeCrop(12, 33));   // 22px tall
  assert.strictEqual(hSmall, 12, `expected 12px small band, got ${hSmall}`);
  assert.strictEqual(hMed, 22, `expected 22px medium band, got ${hMed}`);
}

// 7. Letter detection & exact typographic Nikkud anchoring
{
  const w = 72;
  const h = 68;
  const px = new Uint8ClampedArray(w * h * 4);
  px.fill(255);
  // Synthetic Hebrew letter: x=26..44, y=20..41 (19px wide, 22px tall)
  for (let y = 20; y <= 41; y++) {
    for (let x = 26; x <= 44; x++) {
      const idx = (y * w + x) * 4;
      px[idx] = 0;
      px[idx + 1] = 0;
      px[idx + 2] = 0;
    }
  }
  const box = findLetterBoxAtPixel({ pixels: px, width: w, height: h, clickX: 35, clickY: 30, scaleX: 1, scaleY: 1 });
  assert.ok(box, 'should detect letter box');
  assert.strictEqual(box.charL, 26);
  assert.strictEqual(box.charR, 44);
  assert.strictEqual(box.bodyTop, 20);
  assert.strictEqual(box.bodyBot, 41);

  const stamp = 10;
  const kamatz = computeNikkudAnchor('kamatz', box, stamp);
  const dagesh = computeNikkudAnchor('dagesh', box, stamp);
  const cholam = computeNikkudAnchor('cholam', box, stamp);
  const shin = computeNikkudAnchor('shin', box, stamp);
  const sin = computeNikkudAnchor('sin', box, stamp);

  assert.strictEqual(kamatz.cx, 35, 'kamatz should be horizontally centered under letter');
  assert.ok(kamatz.cy > box.bodyBot, 'kamatz must sit below letter baseline');
  assert.ok(dagesh.cx === 35 && dagesh.cy >= box.bodyTop && dagesh.cy <= box.bodyBot, 'dagesh must sit inside letter body');
  assert.ok(cholam.cx < box.charL && cholam.cy < box.bodyTop, 'cholam must sit above top-left corner');
  assert.ok(shin.cy < box.bodyTop && sin.cy < box.bodyTop, 'shin/sin dots must sit above letter');
  assert.ok(shin.cx > sin.cx, 'shin dot must be right of sin dot');
}

// 8. Tight two-line gap: clicking below Line 1 (even slightly closer to Line 2) stays on Line 1 for bottom vowels
{
  const w = 72;
  const h = 68;
  const px = new Uint8ClampedArray(w * h * 4);
  px.fill(255);
  const fillRect = (x1, x2, y1, y2) => {
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const idx = (y * w + x) * 4;
        px[idx] = 0; px[idx + 1] = 0; px[idx + 2] = 0;
      }
    }
  };
  fillRect(26, 44, 10, 27); // Line 1
  fillRect(26, 44, 34, 51); // Line 2 (only 6px white gap: y=28..33)

  // Click at y=32 (closer to Line 2 than Line 1!) with preferLine='above'
  const b1 = findLetterBoxAtPixel({ pixels: px, width: w, height: h, clickX: 35, clickY: 32, scaleX: 1, scaleY: 1, preferLine: 'above' });
  assert.ok(b1, 'should find Line 1');
  assert.strictEqual(b1.bodyBot, 27, 'bottom vowel click in gap must stay anchored to Line 1, NOT jump to Line 2');
  const kamatz = computeNikkudAnchor('kamatz', b1, 8);
  assert.ok(kamatz.cy > 27 && kamatz.cy < 34, `kamatz should sit cleanly in the gap below Line 1 (got ${kamatz.cy})`);
}

// 9. Hebrew Lamed (tall thin ascender + tapered dipping bottom) keeps full line bodyH & clear spacing
{
  const w = 144;
  const h = 72;
  const px = new Uint8ClampedArray(w * h * 4);
  px.fill(255);
  const fill = (x1, x2, y1, y2) => {
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const idx = (y * w + x) * 4;
        px[idx] = 0; px[idx + 1] = 0; px[idx + 2] = 0;
      }
    }
  };
  // Neighboring regular letters on the same line: body y=24..43 (20px tall)
  fill(10, 26, 24, 43);
  fill(32, 48, 24, 43);
  fill(96, 112, 24, 43);
  fill(118, 134, 24, 43);
  // Lamed in center: thin tall ascender (y=12..23), body (y=24..43), thin dipping bottom tail (y=44..47)
  fill(64, 67, 12, 23);
  fill(62, 82, 24, 43);
  fill(67, 72, 44, 47);

  const lamed = findLetterBoxAtPixel({ pixels: px, width: w, height: h, clickX: 72, clickY: 34, scaleX: 1, scaleY: 1, preferLine: 'above' });
  assert.ok(lamed, 'should detect Lamed box');
  assert.ok(lamed.bodyH >= 20, `Lamed bodyH must match neighboring letters (>=20), got ${lamed.bodyH}`);
  assert.ok(lamed.charB >= 47, `Lamed charB should include dipping tail (got ${lamed.charB})`);

  const kamatz = computeNikkudAnchor('kamatz', lamed, 10);
  assert.ok(kamatz.cy > lamed.charB, `kamatz under Lamed must sit cleanly below charB=${lamed.charB} (got ${kamatz.cy})`);
}

// 10. Square border marker (box) applies equal uniform padding on all 4 sides
{
  const bounds = { l: 100, t: 120, r: 260, b: 190 };
  const box = computeShapeRect(bounds, 'box', 1000, 1000, 25);
  const padL = bounds.l - box.l;
  const padR = box.r - bounds.r;
  const padT = bounds.t - box.t;
  const padB = box.b - bounds.b;
  assert.strictEqual(padL, padR, `left/right padding must match (${padL} vs ${padR})`);
  assert.strictEqual(padT, padB, `top/bottom padding must match (${padT} vs ${padB})`);
  assert.strictEqual(padL, padT, `horizontal/vertical padding must match (${padL} vs ${padT})`);
  assert.ok(padL >= 6 && padL <= 14, `expected reasonable padding 6..14, got ${padL}`);
}

// 11. Oval border encloses all 4 corners of text rect strictly inside the ellipse
{
  const bounds = { l: 100, t: 120, r: 300, b: 180 };
  const oval = computeShapeRect(bounds, 'oval', 1000, 1000, 22);
  const cx = (oval.l + oval.r) / 2;
  const cy = (oval.t + oval.b) / 2;
  const rx = (oval.r - oval.l) / 2;
  const ry = (oval.b - oval.t) / 2;
  const corners = [
    [bounds.l, bounds.t],
    [bounds.r, bounds.t],
    [bounds.l, bounds.b],
    [bounds.r, bounds.b],
  ];
  for (const [x, y] of corners) {
    const val = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
    assert.ok(val < 1.0, `corner (${x},${y}) must lie strictly inside oval (val=${val.toFixed(3)})`);
  }

  // Single-word check: snug height (no ballooning into neighboring lines) while enclosing all 4 corners
  const word = { l: 100, t: 100, r: 190, b: 122 };
  const wordOval = computeShapeRect(word, 'oval', 1000, 1000, 22);
  const wH = wordOval.b - wordOval.t;
  assert.ok(wH <= 40, `single-word oval height should stay snug (<=40), got ${wH.toFixed(1)}`);
  const wcx = (wordOval.l + wordOval.r) / 2;
  const wcy = (wordOval.t + wordOval.b) / 2;
  const wrx = (wordOval.r - wordOval.l) / 2;
  const wry = (wordOval.b - wordOval.t) / 2;
  for (const [x, y] of [[word.l, word.t], [word.r, word.t], [word.l, word.b], [word.r, word.b]]) {
    const val = ((x - wcx) / wrx) ** 2 + ((y - wcy) / wry) ** 2;
    assert.ok(val < 1.0, `single-word corner (${x},${y}) must lie strictly inside oval (val=${val.toFixed(3)})`);
  }
}

// 12. Scanned shape bounds snapping ignores asymmetric sloppy drag margin
{
  const width = 220;
  const height = 100;
  const px = new Uint8ClampedArray(width * height * 4);
  px.fill(255);
  const fill = (x1, x2, y1, y2) => {
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const idx = (y * width + x) * 4;
        px[idx] = 0; px[idx + 1] = 0; px[idx + 2] = 0;
      }
    }
  };
  // Two scanned lines strictly inside x=60..150, y=25..70
  fill(60, 150, 25, 42);
  fill(60, 150, 53, 70);

  // Sloppy asymmetric drag: huge extra room on left (10) & bottom (92), tight on top (22) & right (155)
  const snapped = snapScannedShapeBoundsFromPixels({
    pixels: px,
    width,
    height,
    dragX1: 10,
    dragY1: 22,
    dragX2: 155,
    dragY2: 92,
    scaleX: 1,
    scaleY: 1,
  });
  assert.ok(snapped, 'should detect scanned shape bounds');
  assert.strictEqual(snapped.l, 60);
  assert.strictEqual(snapped.r, 150);
  assert.strictEqual(snapped.t, 25);
  assert.strictEqual(snapped.b, 70);

  const box = computeShapeRect(snapped, 'box', width, height, snapped.avgLineH);
  assert.strictEqual(snapped.l - box.l, box.r - snapped.r, 'uniform left/right distance from scanned ink');
  assert.strictEqual(snapped.t - box.t, box.b - snapped.b, 'uniform top/bottom distance from scanned ink');
  assert.strictEqual(snapped.l - box.l, snapped.t - box.t, 'uniform distance on all 4 sides from scanned ink');

  // Grazing check: drag covers Line 1 (25..42) and barely grazes 1px of Line 2 (53..54) -> snaps ONLY to Line 1
  const singleLine = snapScannedShapeBoundsFromPixels({
    pixels: px,
    width,
    height,
    dragX1: 58,
    dragY1: 24,
    dragX2: 152,
    dragY2: 54,
    scaleX: 1,
    scaleY: 1,
  });
  assert.ok(singleLine, 'should detect Line 1');
  assert.strictEqual(singleLine.t, 25);
  assert.strictEqual(singleLine.b, 42, `barely-grazed Line 2 must be ignored (got b=${singleLine.b})`);
}

console.log('HIGHLIGHT SNAP TESTS PASSED!');
