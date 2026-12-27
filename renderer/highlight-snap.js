// Whole-word snapping helpers for PDF text-layer and scanned-image highlights.
// Pure ES module (no DOM or Electron globals) so it can be unit-tested in Node.

const COMBINING_RE = /[\u0591-\u05C7\u0300-\u036F]/;
const ONLY_COMBINING_RE = /^[\u0591-\u05C7\u0300-\u036F]+$/;
const BULLET_RE = /^[•●⚫◦▪▫|│┃]+$/;

function visualWeight(str) {
  let w = 0;
  for (const ch of str) {
    if (COMBINING_RE.test(ch)) continue;
    if (/\s/.test(ch)) w += 0.55;
    else w += 1.0;
  }
  return w;
}

/**
 * Split multi-word PDF.js text items into per-word boxes and merge split
 * per-letter / nikkud clusters on the same baseline back into whole words.
 */
export function splitAndMergeWordBoxes(rawItems) {
  const expanded = [];
  for (const item of rawItems || []) {
    if (!item || typeof item.str !== 'string') continue;
    const trimmed = item.str.trim();
    if (!trimmed || ONLY_COMBINING_RE.test(trimmed)) continue;
    const w = item.x2 - item.x1;
    const h = item.h;
    if (w < 1 || h < 1) continue;

    if (!/\s/.test(trimmed)) {
      expanded.push({
        str: trimmed,
        x1: item.x1,
        y1: item.y1,
        x2: item.x2,
        y2: item.y2,
        ty: item.ty,
        h,
      });
      continue;
    }

    const tokens = item.str.match(/\S+|\s+/g) || [];
    const weights = tokens.map((tok) => visualWeight(tok));
    const totalW = weights.reduce((a, b) => a + b, 0);
    if (totalW <= 0) {
      expanded.push({
        str: trimmed,
        x1: item.x1,
        y1: item.y1,
        x2: item.x2,
        y2: item.y2,
        ty: item.ty,
        h,
      });
      continue;
    }

    const isRtl = item.dir === 'rtl';
    let acc = 0;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const tw = weights[i];
      const startFrac = acc / totalW;
      acc += tw;
      const endFrac = acc / totalW;
      if (/^\s+$/.test(tok) || ONLY_COMBINING_RE.test(tok) || tw <= 0) continue;

      const lx1 = isRtl ? item.x2 - endFrac * w : item.x1 + startFrac * w;
      const lx2 = isRtl ? item.x2 - startFrac * w : item.x1 + endFrac * w;
      if (lx2 - lx1 < 0.5) continue;

      expanded.push({
        str: tok,
        x1: lx1,
        y1: item.y1,
        x2: lx2,
        y2: item.y2,
        ty: item.ty,
        h,
      });
    }
  }

  // Group boxes into lines of comparable height & baseline
  expanded.sort((a, b) => b.ty - a.ty || a.x1 - b.x1);
  const lines = [];
  for (const box of expanded) {
    let targetLine = null;
    for (const line of lines) {
      const minH = Math.min(line.refH, box.h);
      const maxH = Math.max(line.refH, box.h);
      if (maxH > 0 && minH / maxH >= 0.55 && Math.abs(box.ty - line.refTy) <= minH * 0.45) {
        targetLine = line;
        break;
      }
    }
    if (!targetLine) {
      targetLine = { refTy: box.ty, refH: box.h, boxes: [] };
      lines.push(targetLine);
    }
    targetLine.boxes.push(box);
  }

  // Within each line, sort left-to-right and glue split letter/nikkud runs into whole words
  const merged = [];
  for (const line of lines) {
    line.boxes.sort((a, b) => a.x1 - b.x1);
    for (const cur of line.boxes) {
      const prev = merged.length > 0 && merged[merged.length - 1]._line === line
        ? merged[merged.length - 1]
        : null;
      if (prev) {
        const minH = Math.min(prev.h, cur.h);
        const gap = cur.x1 - prev.x2;
        const isBullet = BULLET_RE.test(prev.str) || BULLET_RE.test(cur.str);
        if (!isBullet && gap <= minH * 0.14) {
          prev.x1 = Math.min(prev.x1, cur.x1);
          prev.x2 = Math.max(prev.x2, cur.x2);
          prev.y1 = Math.min(prev.y1, cur.y1);
          prev.y2 = Math.max(prev.y2, cur.y2);
          prev.h = Math.max(prev.h, cur.h);
          prev.str = prev.str + cur.str;
          continue;
        }
      }
      merged.push({ ...cur, _line: line });
    }
  }

  return merged.map(({ _line, ...rest }) => rest);
}

/**
 * Select whole words overlapping the drag rectangle (no mid-word letter clipping)
 * and merge consecutive matched words on the same line into smooth bars.
 */
export function selectWholeWordRects(wordViewRects, vx1, vy1, vx2, vy2) {
  let matched = [];
  const candidates = [];

  for (const w of wordViewRects || []) {
    const bl = Math.min(w.l, w.r);
    const br = Math.max(w.l, w.r);
    const bt = Math.min(w.t, w.b);
    const bb = Math.max(w.t, w.b);
    if (br <= vx1 || bl >= vx2 || bb <= vy1 || bt >= vy2) continue;

    const overlapX = Math.min(br, vx2) - Math.max(bl, vx1);
    const overlapY = Math.min(bb, vy2) - Math.max(bt, vy1);
    const wordW = br - bl;
    const wordH = bb - bt;
    const minReqY = Math.min(wordH, vy2 - vy1) * 0.35;
    const minReqX = Math.max(3, Math.min(wordW * 0.28, wordH * 0.45));

    if (overlapX >= 3) {
      const entry = { l: bl, t: bt, r: br, b: bb, overlapX, overlapY };
      candidates.push(entry);
      if (overlapY >= minReqY && overlapX >= minReqX) {
        matched.push(entry);
      }
    }
  }

  if (matched.length === 0 && candidates.length > 0) {
    let best = candidates[0];
    for (const c of candidates) {
      if (c.overlapY > best.overlapY || (c.overlapY === best.overlapY && c.overlapX > best.overlapX)) {
        best = c;
      }
    }
    const bestMidY = (best.t + best.b) / 2;
    const bestH = best.b - best.t;
    matched = candidates.filter(
      (c) => c.overlapY >= best.overlapY * 0.75 && c.overlapX >= 4 && Math.abs((c.t + c.b) / 2 - bestMidY) < bestH * 0.6
    );
  }

  if (matched.length === 0) return [];

  matched.sort((a, b) => {
    const midA = (a.t + a.b) / 2;
    const midB = (b.t + b.b) / 2;
    const minH = Math.min(a.b - a.t, b.b - b.t);
    return Math.abs(midA - midB) < minH * 0.55 ? a.l - b.l : a.t - b.t;
  });

  const finalViewRects = [];
  for (const rect of matched) {
    const prev = finalViewRects[finalViewRects.length - 1];
    if (prev) {
      const prevH = prev.b - prev.t;
      const rectH = rect.b - rect.t;
      const minH = Math.min(prevH, rectH);
      const overlapY = Math.min(prev.b, rect.b) - Math.max(prev.t, rect.t);
      const gapTol = Math.max(12, minH * 1.15);
      if (overlapY >= minH * 0.45 && rect.l <= prev.r + gapTol) {
        prev.l = Math.min(prev.l, rect.l);
        prev.r = Math.max(prev.r, rect.r);
        // Do not let small superscripts/footnotes stretch the line box vertically
        if (rectH >= prevH * 0.65) {
          prev.t = Math.min(prev.t, rect.t);
          prev.b = Math.max(prev.b, rect.b);
        }
        continue;
      }
    }
    finalViewRects.push({ l: rect.l, t: rect.t, r: rect.r, b: rect.b });
  }

  return finalViewRects;
}

/**
 * Snap a text highlight drag to whole ink words on a scanned PDF canvas crop.
 * Coordinates dragX1..dragY2 and returned rects are in crop-local pixel space.
 */
export function snapScannedSelectionFromPixels({
  pixels,
  width,
  height,
  dragX1,
  dragY1,
  dragX2,
  dragY2,
  scaleX = 1,
  scaleY = 1,
}) {
  if (!pixels || width <= 0 || height <= 0) return [];
  const x1 = Math.max(0, Math.min(width - 1, Math.floor(dragX1)));
  const x2 = Math.max(0, Math.min(width - 1, Math.ceil(dragX2)));
  const y1 = Math.max(0, Math.min(height - 1, Math.floor(dragY1)));
  const y2 = Math.max(0, Math.min(height - 1, Math.ceil(dragY2)));
  if (x2 <= x1 || y2 <= y1) return [];

  const isInk = (x, y) => {
    const idx = (y * width + x) * 4;
    const r = pixels[idx];
    const g = pixels[idx + 1];
    const b = pixels[idx + 2];
    return (r * 3 + g * 6 + b) / 10 < 185;
  };

  // Find ink rows inside the drag horizontal span
  const rowHasInk = new Uint8Array(height);
  for (let y = 0; y < height; y++) {
    let count = 0;
    for (let x = x1; x <= x2; x++) {
      if (isInk(x, y)) count++;
    }
    if (count >= 2) rowHasInk[y] = 1;
  }

  const maxRowGap = Math.max(2, Math.round(scaleY * 2));
  const minBandH = Math.max(4, Math.round(scaleY * 4));
  const rawBands = [];
  let inRun = false;
  let rStart = 0;
  let rLast = 0;
  for (let y = 0; y < height; y++) {
    if (rowHasInk[y]) {
      if (!inRun) {
        inRun = true;
        rStart = y;
      }
      rLast = y;
    } else if (inRun && y - rLast > maxRowGap) {
      rawBands.push([rStart, rLast]);
      inRun = false;
    }
  }
  if (inRun) rawBands.push([rStart, rLast]);

  const bands = rawBands.filter(([rt, rb]) => rb - rt + 1 >= minBandH && rb >= y1 && rt <= y2);
  if (bands.length === 0) return [];

  const results = [];
  const padLR = Math.round(2 * scaleX);
  const padTB = Math.round(1.5 * scaleY);

  for (const [rTop, rBot] of bands) {
    const bandH = rBot - rTop + 1;
    const spaceGap = Math.max(3, Math.round(bandH * 0.24));
    const maxExpand = Math.round(bandH * 3.8);

    const colInk = new Uint16Array(width);
    const colDivider = new Uint8Array(width);
    const divNeed = Math.max(3, Math.round(bandH * 0.6));
    const aboveStart = Math.max(0, rTop - divNeed);
    const belowEnd = Math.min(height - 1, rBot + divNeed);

    for (let x = 0; x < width; x++) {
      let c = 0;
      for (let y = rTop; y <= rBot; y++) {
        if (isInk(x, y)) c++;
      }
      colInk[x] = c;

      if (c >= bandH * 0.7 && rTop - aboveStart >= divNeed && belowEnd - rBot >= divNeed) {
        let up = 0;
        let dn = 0;
        for (let y = aboveStart; y < rTop; y++) if (isInk(x, y)) up++;
        for (let y = rBot + 1; y <= belowEnd; y++) if (isInk(x, y)) dn++;
        if (up >= divNeed * 0.7 && dn >= divNeed * 0.7) {
          colDivider[x] = 1;
        }
      }
    }

    const active = (x) => x >= 0 && x < width && colInk[x] > 0 && !colDivider[x];

    // Check if there is any ink in this band overlapping [x1, x2]
    let firstIn = -1;
    let lastIn = -1;
    for (let x = x1; x <= x2; x++) {
      if (active(x)) {
        if (firstIn === -1) firstIn = x;
        lastIn = x;
      }
    }
    if (firstIn === -1) continue;

    // Snap LEFT edge outward if user started inside a word or missed a nearby letter
    let snapL = firstIn;
    let nearLeft = false;
    for (let dx = 0; dx < spaceGap; dx++) {
      if (active(x1 - dx)) {
        nearLeft = true;
        break;
      }
    }
    if (nearLeft) {
      let emptyRun = 0;
      let leftmostInk = active(x1) ? x1 : firstIn;
      const limit = Math.max(0, x1 - maxExpand);
      for (let x = x1; x >= limit; x--) {
        if (colDivider[x]) break;
        if (colInk[x] > 0) {
          leftmostInk = x;
          emptyRun = 0;
        } else {
          emptyRun++;
          if (emptyRun >= spaceGap) break;
        }
      }
      snapL = leftmostInk;
    }

    // Snap RIGHT edge outward if user ended inside a word or missed a nearby letter
    let snapR = lastIn;
    let nearRight = false;
    for (let dx = 0; dx < spaceGap; dx++) {
      if (active(x2 + dx)) {
        nearRight = true;
        break;
      }
    }
    if (nearRight) {
      let emptyRun = 0;
      let rightmostInk = active(x2) ? x2 : lastIn;
      const limit = Math.min(width - 1, x2 + maxExpand);
      for (let x = x2; x <= limit; x++) {
        if (colDivider[x]) break;
        if (colInk[x] > 0) {
          rightmostInk = x;
          emptyRun = 0;
        } else {
          emptyRun++;
          if (emptyRun >= spaceGap) break;
        }
      }
      snapR = rightmostInk;
    }

    const l = Math.max(0, snapL - padLR);
    const r = Math.min(width - 1, snapR + padLR);
    const t = Math.max(0, rTop - padTB);
    const b = Math.min(height - 1, rBot + padTB);
    if (r > l + 2 && b > t + 2) {
      results.push({ l, t, r, b });
    }
  }

  return results;
}

/**
 * Estimate the height (in canvas pixels) of the nearest printed text line
 * inside a small crop around/above a Nikkud click on a scanned PDF page.
 */
export function estimateInkLineHeightFromPixels({ pixels, width, height, scaleY = 1 }) {
  if (!pixels || width <= 0 || height <= 0) return 0;
  const rowHasInk = new Uint8Array(height);
  for (let y = 0; y < height; y++) {
    let count = 0;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if ((pixels[idx] * 3 + pixels[idx + 1] * 6 + pixels[idx + 2]) / 10 < 185) {
        count++;
      }
    }
    if (count >= 2) rowHasInk[y] = 1;
  }

  const maxGap = Math.max(2, Math.round(scaleY * 2));
  const minH = Math.max(5, Math.round(scaleY * 5));
  const bands = [];
  let inRun = false;
  let rStart = 0;
  let rLast = 0;
  for (let y = 0; y < height; y++) {
    if (rowHasInk[y]) {
      if (!inRun) {
        inRun = true;
        rStart = y;
      }
      rLast = y;
    } else if (inRun && y - rLast > maxGap) {
      if (rLast - rStart + 1 >= minH) bands.push([rStart, rLast]);
      inRun = false;
    }
  }
  if (inRun && rLast - rStart + 1 >= minH) bands.push([rStart, rLast]);
  if (bands.length === 0) return 0;

  const targetY = height * 0.55;
  let best = bands[0];
  let bestDist = Infinity;
  for (const b of bands) {
    const mid = (b[0] + b[1]) / 2;
    const dist = Math.abs(mid - targetY);
    if (dist < bestDist) {
      bestDist = dist;
      best = b;
    }
  }
  return best[1] - best[0] + 1;
}

/**
 * Detect the single Hebrew letter ink bounding box and its line's typographic
 * body top/baseline inside a small crop around (clickX, clickY) on a PDF canvas.
 */
export function findLetterBoxAtPixel({
  pixels,
  width,
  height,
  clickX,
  clickY,
  scaleX = 1,
  scaleY = 1,
  preferLine = 'auto',
}) {
  if (!pixels || width <= 0 || height <= 0) return null;
  const cx = Math.max(0, Math.min(width - 1, Math.round(clickX)));
  const cy = Math.max(0, Math.min(height - 1, Math.round(clickY)));

  const isInk = (x, y) => {
    const idx = (y * width + x) * 4;
    return (pixels[idx] * 3 + pixels[idx + 1] * 6 + pixels[idx + 2]) / 10 < 185;
  };

  // Horizontal ink counts per row within a local window around clickX
  // so distant ascenders/descenders never bridge two tight lines together
  const winHalf = Math.round(18 * scaleX);
  const wx1 = Math.max(0, cx - winHalf);
  const wx2 = Math.min(width - 1, cx + winHalf);
  const rowCounts = new Uint16Array(height);
  for (let y = 0; y < height; y++) {
    let c = 0;
    for (let x = wx1; x <= wx2; x++) {
      if (isInk(x, y)) c++;
    }
    rowCounts[y] = c;
  }

  const maxGap = Math.max(1, Math.round(scaleY * 1.0));
  const minH = Math.max(5, Math.round(scaleY * 5));
  const bands = [];
  let inRun = false;
  let rStart = 0;
  let rLast = 0;
  for (let y = 0; y < height; y++) {
    if (rowCounts[y] >= 2) {
      if (!inRun) {
        inRun = true;
        rStart = y;
      }
      rLast = y;
    } else if (inRun && y - rLast > maxGap) {
      if (rLast - rStart + 1 >= minH) bands.push([rStart, rLast]);
      inRun = false;
    }
  }
  if (inRun && rLast - rStart + 1 >= minH) bands.push([rStart, rLast]);
  if (bands.length === 0) return null;

  // Choose the line band strictly containing clickY, else honor preferLine in white gaps
  const maxLineDist = Math.round(22 * scaleY);
  let chosen = bands.find(([lt, lb]) => cy >= lt && cy <= lb) || null;
  if (!chosen) {
    const pickNearest = (list) => {
      let best = null;
      let bestDist = Infinity;
      for (const b of list) {
        const [lt, lb] = b;
        const dist = cy < lt ? lt - cy : cy > lb ? cy - lb : 0;
        if (dist <= maxLineDist && dist < bestDist) {
          bestDist = dist;
          best = b;
        }
      }
      return best;
    };
    if (preferLine === 'above') {
      chosen = pickNearest(bands.filter(([, lb]) => lb < cy)) || pickNearest(bands);
    } else if (preferLine === 'below') {
      chosen = pickNearest(bands.filter(([lt]) => lt > cy)) || pickNearest(bands);
    } else {
      chosen = pickNearest(bands);
    }
  }
  const bandPeakWide = (band) => {
    let peak = 0;
    for (let y = band[0]; y <= band[1]; y++) {
      let c = 0;
      for (let x = 0; x < width; x++) {
        if (isInk(x, y)) c++;
      }
      if (c > peak) peak = c;
    }
    return peak;
  };

  if (chosen && chosen[1] - chosen[0] + 1 < Math.round(10 * scaleY)) {
    const idx = bands.indexOf(chosen);
    if (idx >= 0 && idx + 1 < bands.length) {
      const next = bands[idx + 1];
      if (next[0] - chosen[1] <= Math.round(6 * scaleY)) {
        const curPeak = bandPeakWide(chosen);
        const nextPeak = bandPeakWide(next);
        if (nextPeak >= curPeak * 2.5) {
          chosen = next;
        }
      }
    }
  }
  if (!chosen) return null;

  const [lineTop, lineBot] = chosen;
  // Compute line's typographic body top/baseline across the FULL crop width
  // so tapered tall letters like Lamed keep their true line height & baseline
  const wideRowCounts = new Uint16Array(height);
  let peakWide = 0;
  for (let y = lineTop; y <= lineBot; y++) {
    let c = 0;
    for (let x = 0; x < width; x++) {
      if (isInk(x, y)) c++;
    }
    wideRowCounts[y] = c;
    if (c > peakWide) peakWide = c;
  }
  let bodyTop = lineTop;
  let bodyBot = lineBot;
  if (peakWide >= 4) {
    const thresh = Math.max(2, peakWide * 0.16);
    let firstBody = -1;
    let lastBody = -1;
    for (let y = lineTop; y <= lineBot; y++) {
      if (wideRowCounts[y] >= thresh) {
        if (firstBody === -1) firstBody = y;
        lastBody = y;
      }
    }
    if (firstBody !== -1 && lastBody - firstBody + 1 >= minH) {
      bodyTop = firstBody;
      bodyBot = lastBody;
    }
  }
  const bodyH = Math.max(minH, bodyBot - bodyTop + 1);

  // Column ink within the chosen line band to isolate the single clicked letter
  const colInk = new Uint16Array(width);
  for (let x = 0; x < width; x++) {
    let c = 0;
    for (let y = lineTop; y <= lineBot; y++) {
      if (isInk(x, y)) c++;
    }
    colInk[x] = c;
  }

  const maxSeek = Math.round(14 * scaleX);
  let seedX = -1;
  for (let dx = 0; dx <= maxSeek; dx++) {
    if (cx + dx < width && colInk[cx + dx] > 0) { seedX = cx + dx; break; }
    if (cx - dx >= 0 && colInk[cx - dx] > 0) { seedX = cx - dx; break; }
  }
  if (seedX === -1) return null;

  let charL = seedX;
  while (charL > 0 && colInk[charL - 1] > 0) charL--;
  let charR = seedX;
  while (charR < width - 1 && colInk[charR + 1] > 0) charR++;

  // If adjacent letters touch on a scan, clamp around clickX to typical letter width
  if (charR - charL > bodyH * 1.45) {
    const estW = Math.max(4, Math.round(bodyH * 0.85));
    const halfW = Math.round(estW / 2);
    charL = Math.max(charL, cx - halfW);
    charR = Math.min(charR, charL + estW);
  }

  let charT = lineBot;
  let charB = lineTop;
  let found = false;
  for (let y = lineTop; y <= lineBot; y++) {
    for (let x = charL; x <= charR; x++) {
      if (isInk(x, y)) {
        if (y < charT) charT = y;
        if (y > charB) charB = y;
        found = true;
      }
    }
  }
  if (!found) {
    charT = bodyTop;
    charB = bodyBot;
  }

  return { charL, charT, charR, charB, bodyTop, bodyBot, bodyH };
}

/**
 * Compute exact typographic center (cx, cy) for a Nikkud mark anchored to a
 * detected Hebrew letter box (all values in the same coordinate space).
 */
export function computeNikkudAnchor(markId, letterBox, stampPx) {
  const charW = Math.max(1, letterBox.charR - letterBox.charL);
  const midX = (letterBox.charL + letterBox.charR) / 2;
  const topY = Math.min(letterBox.charT, letterBox.bodyTop);

  if (markId === 'dagesh') {
    return { cx: midX, cy: (letterBox.bodyTop + letterBox.bodyBot) / 2 };
  }
  if (markId === 'cholam') {
    return { cx: letterBox.charL - stampPx * 0.08, cy: topY - stampPx * 0.46 };
  }
  if (markId === 'shin') {
    return { cx: letterBox.charR - charW * 0.14, cy: topY - stampPx * 0.44 };
  }
  if (markId === 'sin') {
    return { cx: letterBox.charL + charW * 0.14, cy: topY - stampPx * 0.44 };
  }
  // Bottom vowels: kamatz, patach, tzere, segol, chirik, kubutz, shva
  // Anchor below actual letter bottom when it dips slightly below bodyBot (e.g. Lamed),
  // capped at 0.35 * bodyH so long final descenders never drop onto the next line.
  const effectiveBot = Math.max(
    letterBox.bodyBot,
    Math.min(letterBox.charB, letterBox.bodyBot + letterBox.bodyH * 0.35)
  );
  return { cx: midX, cy: effectiveBot + stampPx * 0.56 };
}

/**
 * Compute uniform-padding box or aspect-aware enclosing oval around text bounds.
 */
export function computeShapeRect(bounds, shape, vpWidth, vpHeight, avgLineH = 22) {
  const pad = Math.max(6, Math.min(14, Math.round((avgLineH || 22) * 0.26)));
  if (shape === 'oval') {
    const w = Math.max(10, bounds.r - bounds.l);
    const h = Math.max(10, bounds.b - bounds.t);
    const cx = (bounds.l + bounds.r) / 2;
    const cy = (bounds.t + bounds.b) / 2;
    const padY = Math.max(4, Math.min(16, Math.round(h * 0.22) + Math.round(pad * 0.4)));
    const ry = h / 2 + padY;
    const rem = Math.max(0.28, 0.96 - (h / (2 * ry)) ** 2);
    const maxRx = w / 2 + Math.max(10, Math.min(36, Math.round(w * 0.22) + pad));
    const rx = Math.min(maxRx, (w / 2) / Math.sqrt(rem) + 2);
    return {
      l: Math.max(0, cx - rx),
      t: Math.max(0, cy - ry),
      r: Math.min(vpWidth, cx + rx),
      b: Math.min(vpHeight, cy + ry),
    };
  }
  return {
    l: Math.max(0, bounds.l - pad),
    t: Math.max(0, bounds.t - pad),
    r: Math.min(vpWidth, bounds.r + pad),
    b: Math.min(vpHeight, bounds.b + pad),
  };
}

/**
 * Snap a shape outline drag (box/oval) to tight ink bounds on a scanned PDF crop.
 * Returned { l, t, r, b, avgLineH } are in crop-local pixel space.
 */
export function snapScannedShapeBoundsFromPixels({
  pixels,
  width,
  height,
  dragX1,
  dragY1,
  dragX2,
  dragY2,
  scaleX = 1,
  scaleY = 1,
}) {
  const bands = snapScannedSelectionFromPixels({
    pixels,
    width,
    height,
    dragX1,
    dragY1,
    dragX2,
    dragY2,
    scaleX,
    scaleY,
  });
  if (!bands.length) return null;

  // Filter out barely-grazed neighboring lines before taking the union
  const dragH = Math.max(1, dragY2 - dragY1);
  let filteredBands = bands.filter((band) => {
    const bandH = Math.max(1, band.b - band.t);
    const ov = Math.min(band.b, dragY2) - Math.max(band.t, dragY1);
    return ov >= Math.min(bandH, dragH) * 0.35;
  });
  if (!filteredBands.length) {
    let best = bands[0];
    let bestOv = -Infinity;
    for (const band of bands) {
      const ov = Math.min(band.b, dragY2) - Math.max(band.t, dragY1);
      if (ov > bestOv) {
        bestOv = ov;
        best = band;
      }
    }
    filteredBands = [best];
  }

  let uL = Infinity;
  let uT = Infinity;
  let uR = -Infinity;
  let uB = -Infinity;
  let sumH = 0;
  for (const band of filteredBands) {
    uL = Math.min(uL, band.l);
    uT = Math.min(uT, band.t);
    uR = Math.max(uR, band.r);
    uB = Math.max(uB, band.b);
    sumH += band.b - band.t;
  }
  const avgLineH = sumH / filteredBands.length;

  const x1 = Math.max(0, Math.floor(uL));
  const y1 = Math.max(0, Math.floor(uT));
  const x2 = Math.min(width - 1, Math.ceil(uR));
  const y2 = Math.min(height - 1, Math.ceil(uB));

  let minL = width;
  let minT = height;
  let maxR = -1;
  let maxB = -1;
  for (let y = y1; y <= y2; y++) {
    for (let x = x1; x <= x2; x++) {
      const idx = (y * width + x) * 4;
      if ((pixels[idx] * 3 + pixels[idx + 1] * 6 + pixels[idx + 2]) / 10 < 185) {
        if (x < minL) minL = x;
        if (x > maxR) maxR = x;
        if (y < minT) minT = y;
        if (y > maxB) maxB = y;
      }
    }
  }
  if (maxR < minL || maxB < minT) return null;
  return { l: minL, t: minT, r: maxR, b: maxB, avgLineH };
}
