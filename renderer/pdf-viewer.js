import * as pdfjsLib from 'app://local/vendor/pdfjs/legacy/build/pdf.mjs';
import {
  splitAndMergeWordBoxes,
  selectWholeWordRects,
  snapScannedSelectionFromPixels,
  snapScannedShapeBoundsFromPixels,
  computeShapeRect,
  findLetterBoxAtPixel,
  computeNikkudAnchor,
} from './highlight-snap.js';

export const NIKKUD_COLORS = {
  black: '#000000',
  red: '#dc2626',
  blue: '#2563eb',
};

export const NIKKUD_MARKS = [
  { id: 'kamatz', name: 'קמץ', preview: 'אָ' },
  { id: 'patach', name: 'פתח', preview: 'אַ' },
  { id: 'tzere', name: 'צירי', preview: 'אֵ' },
  { id: 'segol', name: 'סגול', preview: 'אֶ' },
  { id: 'chirik', name: 'חיריק', preview: 'אִ' },
  { id: 'cholam', name: 'חולם', preview: 'אֹ' },
  { id: 'kubutz', name: 'קובוץ', preview: 'אֻ' },
  { id: 'shva', name: 'שוא', preview: 'אְ' },
  { id: 'dagesh', name: 'דגש', preview: 'אּ' },
  { id: 'shin', name: 'שׁ ימין', preview: 'שׁ' },
  { id: 'sin', name: 'שׂ שמאל', preview: 'שׂ' },
];

export function nikkudSvgMarkup(markId, color = '#000000') {
  const c = color || '#000000';
  let shape = '';
  switch (markId) {
    case 'kamatz':
      shape = `<rect x="3" y="6" width="18" height="4.2" rx="1.2" fill="${c}"/><rect x="9.9" y="9" width="4.2" height="9.5" rx="1.2" fill="${c}"/>`;
      break;
    case 'patach':
      shape = `<rect x="2.5" y="9.5" width="19" height="4.8" rx="1.4" fill="${c}"/>`;
      break;
    case 'tzere':
      shape = `<circle cx="7.5" cy="12" r="3.4" fill="${c}"/><circle cx="16.5" cy="12" r="3.4" fill="${c}"/>`;
      break;
    case 'segol':
      shape = `<circle cx="7" cy="8.5" r="3.1" fill="${c}"/><circle cx="17" cy="8.5" r="3.1" fill="${c}"/><circle cx="12" cy="16.5" r="3.1" fill="${c}"/>`;
      break;
    case 'shva':
      shape = `<circle cx="12" cy="7.5" r="3.1" fill="${c}"/><circle cx="12" cy="16.5" r="3.1" fill="${c}"/>`;
      break;
    case 'kubutz':
      shape = `<circle cx="6.5" cy="6.5" r="2.9" fill="${c}"/><circle cx="12" cy="12" r="2.9" fill="${c}"/><circle cx="17.5" cy="17.5" r="2.9" fill="${c}"/>`;
      break;
    case 'cholam':
    case 'chirik':
    case 'dagesh':
    case 'shin':
    case 'sin':
    default:
      shape = `<circle cx="12" cy="12" r="4.2" fill="${c}"/>`;
      break;
  }
  return `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${shape}</svg>`;
}

pdfjsLib.GlobalWorkerOptions.workerSrc = 'app://local/vendor/pdfjs/legacy/build/pdf.worker.mjs';

const MAX_CONCURRENT_RENDERS = 2;
const MAX_CACHED_PAGES = 7;
const EVICT_MARGIN_PX = 750;

export const HIGHLIGHT_COLORS = {
  yellow: { swatch: '#ffe600', fill: '#ffee00', boxFill: 'rgba(255, 238, 0, 0.35)', border: '#f5b800', cursor: '#ffee00', text: '#0f172a' },
  green:  { swatch: '#5cff75', fill: '#7aff8e', boxFill: 'rgba(122, 255, 142, 0.32)', border: '#00d93b', cursor: '#7aff8e', text: '#0f172a' },
  blue:   { swatch: '#59d8ff', fill: '#7ee4ff', boxFill: 'rgba(126, 228, 255, 0.32)', border: '#00a6ff', cursor: '#7ee4ff', text: '#0f172a' },
  pink:   { swatch: '#ff4d6d', fill: '#ff8fa3', boxFill: 'rgba(255, 143, 163, 0.32)', border: '#ff2e55', cursor: '#ff8fa3', text: '#ffffff' },
  orange: { swatch: '#ff941a', fill: '#ffca7a', boxFill: 'rgba(255, 202, 122, 0.32)', border: '#ff7b00', cursor: '#ffca7a', text: '#0f172a' },
  purple: { swatch: '#9d6bff', fill: '#cbb2ff', boxFill: 'rgba(203, 178, 255, 0.32)', border: '#8c4dff', cursor: '#cbb2ff', text: '#ffffff' },
};

export async function renderPdfThumbnail(arrayBuffer, maxW = 140) {
  let doc = null;
  try {
    const src = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    const bytes = src.slice();
    const task = pdfjsLib.getDocument({
      data: bytes,
      cMapUrl: 'app://local/vendor/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'app://local/vendor/pdfjs/standard_fonts/',
      wasmUrl: 'app://local/vendor/pdfjs/wasm/',
      iccUrl: 'app://local/vendor/pdfjs/iccs/',
    });
    doc = await task.promise;
    const page = await doc.getPage(1);
    const vp1 = page.getViewport({ scale: 1.0 });
    const scale = Math.min(maxW / Math.max(1, vp1.width), (maxW * 1.4) / Math.max(1, vp1.height));
    const vp = page.getViewport({ scale: Math.max(0.1, scale) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return canvas.toDataURL('image/jpeg', 0.78);
  } finally {
    if (doc) {
      try { doc.destroy(); } catch {}
    }
  }
}

export class PdfViewer {
  constructor(scrollEl, pagesEl, callbacks = {}) {
    this.scrollEl = scrollEl;
    this.pagesEl = pagesEl;
    this.onChange = callbacks.onChange || (() => {});
    this.onHighlightsChange = callbacks.onHighlightsChange || (() => {});
    this.onHighlightErased = callbacks.onHighlightErased || (() => {});
    this.pdfDoc = null;
    this.numPages = 0;
    this.currentPage = 1;
    this.zoom = 1.0;
    this.rotation = 0;
    this.baseViewport = null;
    this.slots = [];
    this.observer = null;
    this.renderToken = 0;
    this.rendering = new Set();
    this.rendered = new Set();
    this.renderQueue = [];
    this.activeRenders = 0;
    this.filePath = null;
    this.highlightMode = false;
    this.highlightTool = null; // null | 'text' | 'box' | 'oval' | 'erase' | 'nikkud'
    this.highlightColor = 'yellow';
    this.nikkudMark = 'kamatz';
    this.nikkudColor = 'black';
    this.nikkudSizeMode = 'auto'; // 'auto' | 'sm' | 'md' | 'lg'
    this.inkDarkness = 35;
    this.highlights = [];
    this.nextHighlightId = 1;
    this.pageViewports = new Map();
    this.pageTextBoxes = new Map();
    this._setupPan();
    this._setupHighlightDrag();
    this._setupScrollTrack();
  }

  _setupPan() {
    let dragging = false;
    let startX = 0, startY = 0, startL = 0, startT = 0;
    let pendingX = 0, pendingY = 0, hasPending = false, panRaf = 0;

    const applyPan = () => {
      if (!hasPending) return;
      hasPending = false;
      this.scrollEl.scrollLeft = startL - (pendingX - startX);
      this.scrollEl.scrollTop = startT - (pendingY - startY);
    };

    this.scrollEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.highlightMode) return;
      dragging = true;
      hasPending = false;
      startX = e.clientX;
      startY = e.clientY;
      startL = this.scrollEl.scrollLeft;
      startT = this.scrollEl.scrollTop;
    });

    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      pendingX = e.clientX;
      pendingY = e.clientY;
      hasPending = true;
      if (panRaf) return;
      panRaf = requestAnimationFrame(() => {
        panRaf = 0;
        applyPan();
      });
    });

    window.addEventListener('pointerup', () => {
      if (!dragging) return;
      if (panRaf) {
        cancelAnimationFrame(panRaf);
        panRaf = 0;
      }
      applyPan();
      dragging = false;
    });
  }

  _setupHighlightDrag() {
    let active = null;
    let previewRaf = 0;

    this.scrollEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.highlightMode || !this.pdfDoc) return;
      const slot = e.target.closest('.pdf-page-slot');
      if (!slot) return;
      e.preventDefault();
      const pageNum = Number(slot.dataset.page);
      const slotRect = slot.getBoundingClientRect();
      const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
      const startX = clamp(e.clientX - slotRect.left, 0, slotRect.width);
      const startY = clamp(e.clientY - slotRect.top, 0, slotRect.height);

      if (this.highlightTool === 'erase') {
        this._eraseHighlightAt(pageNum, startX, startY);
        return;
      }
      if (this.highlightTool === 'nikkud') {
        this._placeNikkudAt(pageNum, startX, startY);
        return;
      }

      const preview = document.createElement('div');
      preview.className = 'pdf-hl-preview';
      const col = HIGHLIGHT_COLORS[this.highlightColor] || HIGHLIGHT_COLORS.yellow;
      if (this.highlightTool === 'box' || this.highlightTool === 'oval') {
        preview.style.background = 'transparent';
        preview.style.border = `3.5px solid ${col.border}`;
        preview.style.borderRadius = this.highlightTool === 'oval' ? '50%' : '6px';
      } else {
        preview.style.background = col.fill;
        preview.style.opacity = '0.55';
        preview.style.border = `2px dashed ${col.border}`;
        preview.style.borderRadius = '3px';
      }
      preview.style.left = `${startX}px`;
      preview.style.top = `${startY}px`;
      preview.style.width = '0px';
      preview.style.height = '0px';
      slot.appendChild(preview);

      active = { pageNum, slotRect, startX, startY, curX: startX, curY: startY, preview };
    });

    window.addEventListener('pointermove', (e) => {
      if (!active) return;
      e.preventDefault();
      const { slotRect } = active;
      const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
      active.curX = clamp(e.clientX - slotRect.left, 0, slotRect.width);
      active.curY = clamp(e.clientY - slotRect.top, 0, slotRect.height);
      if (previewRaf) return;
      previewRaf = requestAnimationFrame(() => {
        previewRaf = 0;
        if (!active) return;
        const { startX, startY, curX, curY, preview } = active;
        preview.style.left = `${Math.min(startX, curX)}px`;
        preview.style.top = `${Math.min(startY, curY)}px`;
        preview.style.width = `${Math.abs(curX - startX)}px`;
        preview.style.height = `${Math.abs(curY - startY)}px`;
      });
    });

    window.addEventListener('pointerup', () => {
      if (!active) return;
      if (previewRaf) {
        cancelAnimationFrame(previewRaf);
        previewRaf = 0;
      }
      const { pageNum, startX, startY, curX, curY, preview } = active;
      active = null;

      const vx1 = Math.min(startX, curX);
      const vx2 = Math.max(startX, curX);
      const vy1 = Math.min(startY, curY);
      const vy2 = Math.max(startY, curY);
      if (Math.max(vx2 - vx1, vy2 - vy1) >= 8) {
        this._commitHighlight(pageNum, vx1, vy1, vx2, vy2).finally(() => {
          preview.remove();
        });
      } else {
        preview.remove();
      }
    });
  }

  async _getPageTextBoxes(pageNum) {
    if (this.pageTextBoxes.has(pageNum)) {
      return this.pageTextBoxes.get(pageNum);
    }
    let boxes = [];
    try {
      const page = await this.pdfDoc.getPage(pageNum);
      const tc = await page.getTextContent();
      const rawItems = [];
      for (const item of tc.items) {
        if (!item || !(item.str || '').trim()) continue;
        const tx = item.transform[4];
        const ty = item.transform[5];
        const h = Math.hypot(item.transform[2], item.transform[3]) || Math.abs(item.height) || 12;
        const w = Math.abs(item.width || 0);
        if (w < 1 || h < 1) continue;
        const isHeb = /[\u0590-\u05FF]/.test(item.str);
        const botFactor = isHeb ? 0.14 : 0.16;
        const topFactor = isHeb ? 0.74 : 0.84;
        rawItems.push({
          str: item.str,
          dir: item.dir || 'ltr',
          x1: tx,
          y1: ty - h * botFactor,
          x2: tx + w,
          y2: ty + h * topFactor,
          ty,
          h,
        });
      }
      boxes = splitAndMergeWordBoxes(rawItems);
      // Clamp vertical bounds using neighboring lines so dense/tight-gap pages never bleed
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        let minDyAbove = Infinity;
        let minDyBelow = Infinity;
        for (let j = 0; j < boxes.length; j++) {
          if (i === j) continue;
          const o = boxes[j];
          // Ignore tiny superscripts/footnotes and non-overlapping columns
          if (o.h < b.h * 0.65) continue;
          if (o.x2 <= b.x1 - b.h || o.x1 >= b.x2 + b.h) continue;
          const dy = o.ty - b.ty;
          if (dy >= b.h * 0.65 && dy <= b.h * 1.45 && dy < minDyAbove) {
            minDyAbove = dy;
          } else if (-dy >= b.h * 0.65 && -dy <= b.h * 1.45 && -dy < minDyBelow) {
            minDyBelow = -dy;
          }
        }
        if (minDyAbove < Infinity) {
          b.y2 = Math.min(b.y2, b.ty + minDyAbove * 0.74);
        }
        if (minDyBelow < Infinity) {
          b.y1 = Math.max(b.y1, b.ty - minDyBelow * 0.16);
        }
      }
    } catch {}
    this.pageTextBoxes.set(pageNum, boxes);
    return boxes;
  }

  _snapScannedHighlight(pageNum, vp, vx1, vy1, vx2, vy2) {
    try {
      const slot = this.slots[pageNum - 1];
      const canvas = slot && slot.querySelector('canvas');
      if (!canvas || canvas.width <= 0 || canvas.height <= 0) return [];
      const scaleX = canvas.width / Math.max(1, vp.width);
      const scaleY = canvas.height / Math.max(1, vp.height);
      const padX = Math.min(Math.round(320 * scaleX), Math.round(Math.max(55, (vy2 - vy1) * 2.5) * scaleX));
      const padY = Math.round(18 * scaleY);

      const cx1 = vx1 * scaleX;
      const cy1 = vy1 * scaleY;
      const cx2 = vx2 * scaleX;
      const cy2 = vy2 * scaleY;

      const cropX = Math.max(0, Math.floor(cx1 - padX));
      const cropY = Math.max(0, Math.floor(cy1 - padY));
      const cropR = Math.min(canvas.width, Math.ceil(cx2 + padX));
      const cropB = Math.min(canvas.height, Math.ceil(cy2 + padY));
      const cropW = cropR - cropX;
      const cropH = cropB - cropY;
      if (cropW <= 0 || cropH <= 0) return [];

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const imgData = ctx.getImageData(cropX, cropY, cropW, cropH);
      const snapped = snapScannedSelectionFromPixels({
        pixels: imgData.data,
        width: cropW,
        height: cropH,
        dragX1: cx1 - cropX,
        dragY1: cy1 - cropY,
        dragX2: cx2 - cropX,
        dragY2: cy2 - cropY,
        scaleX,
        scaleY,
      });
      return snapped.map((r) => ({
        l: (cropX + r.l) / scaleX,
        t: (cropY + r.t) / scaleY,
        r: (cropX + r.r) / scaleX,
        b: (cropY + r.b) / scaleY,
      }));
    } catch {
      return [];
    }
  }

  _snapScannedShapeBounds(pageNum, vp, vx1, vy1, vx2, vy2) {
    try {
      const slot = this.slots[pageNum - 1];
      const canvas = slot && slot.querySelector('canvas');
      if (!canvas || canvas.width <= 0 || canvas.height <= 0) return null;
      const scaleX = canvas.width / Math.max(1, vp.width);
      const scaleY = canvas.height / Math.max(1, vp.height);
      const padX = Math.min(Math.round(320 * scaleX), Math.round(Math.max(55, (vy2 - vy1) * 2.5) * scaleX));
      const padY = Math.round(18 * scaleY);

      const cx1 = vx1 * scaleX;
      const cy1 = vy1 * scaleY;
      const cx2 = vx2 * scaleX;
      const cy2 = vy2 * scaleY;

      const cropX = Math.max(0, Math.floor(cx1 - padX));
      const cropY = Math.max(0, Math.floor(cy1 - padY));
      const cropR = Math.min(canvas.width, Math.ceil(cx2 + padX));
      const cropB = Math.min(canvas.height, Math.ceil(cy2 + padY));
      const cropW = cropR - cropX;
      const cropH = cropB - cropY;
      if (cropW <= 0 || cropH <= 0) return null;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const imgData = ctx.getImageData(cropX, cropY, cropW, cropH);
      const raw = snapScannedShapeBoundsFromPixels({
        pixels: imgData.data,
        width: cropW,
        height: cropH,
        dragX1: cx1 - cropX,
        dragY1: cy1 - cropY,
        dragX2: cx2 - cropX,
        dragY2: cy2 - cropY,
        scaleX,
        scaleY,
      });
      if (!raw) return null;
      return {
        l: (cropX + raw.l) / scaleX,
        t: (cropY + raw.t) / scaleY,
        r: (cropX + raw.r) / scaleX,
        b: (cropY + raw.b) / scaleY,
        avgLineH: raw.avgLineH / scaleY,
      };
    } catch {
      return null;
    }
  }

  async _commitHighlight(pageNum, vx1, vy1, vx2, vy2) {
    if (!this.pdfDoc) return;
    let vp = this.pageViewports.get(pageNum);
    if (!vp) {
      const page = await this.pdfDoc.getPage(pageNum);
      vp = page.getViewport({ scale: this.zoom, rotation: this.rotation });
      this.pageViewports.set(pageNum, vp);
    }

    const kind = (this.highlightTool === 'box' || this.highlightTool === 'oval') ? this.highlightTool : 'text';
    const color = HIGHLIGHT_COLORS[this.highlightColor] ? this.highlightColor : 'yellow';

    let finalViewRects = [];
    if (kind === 'box' || kind === 'oval') {
      const boxes = await this._getPageTextBoxes(pageNum);
      if (boxes.length > 0) {
        const wordViewRects = boxes.map((b) => {
          const vr = vp.convertToViewportRectangle([b.x1, b.y1, b.x2, b.y2]);
          return {
            l: Math.min(vr[0], vr[2]),
            t: Math.min(vr[1], vr[3]),
            r: Math.max(vr[0], vr[2]),
            b: Math.max(vr[1], vr[3]),
          };
        });
        const matched = selectWholeWordRects(wordViewRects, vx1, vy1, vx2, vy2);
        if (matched.length > 0) {
          let uL = Infinity;
          let uT = Infinity;
          let uR = -Infinity;
          let uB = -Infinity;
          let sumH = 0;
          for (const mr of matched) {
            uL = Math.min(uL, mr.l);
            uT = Math.min(uT, mr.t);
            uR = Math.max(uR, mr.r);
            uB = Math.max(uB, mr.b);
            sumH += mr.b - mr.t;
          }
          const avgLineH = sumH / matched.length;
          finalViewRects = [computeShapeRect({ l: uL, t: uT, r: uR, b: uB }, kind, vp.width, vp.height, avgLineH)];
        }
      }
      if (finalViewRects.length === 0) {
        const scanned = this._snapScannedShapeBounds(pageNum, vp, vx1, vy1, vx2, vy2);
        if (scanned) {
          finalViewRects = [computeShapeRect(scanned, kind, vp.width, vp.height, scanned.avgLineH)];
        }
      }
      if (finalViewRects.length === 0) {
        let l = vx1;
        let r = vx2;
        let t = vy1;
        let b = vy2;
        if (r - l < 14) {
          const midX = (l + r) / 2;
          l = Math.max(0, midX - 7);
          r = Math.min(vp.width, midX + 7);
        }
        if (b - t < 14) {
          const midY = (t + b) / 2;
          t = Math.max(0, midY - 7);
          b = Math.min(vp.height, midY + 7);
        }
        finalViewRects = [{ l, t, r, b }];
      }
    } else {
      const boxes = await this._getPageTextBoxes(pageNum);
      if (boxes.length > 0) {
        const wordViewRects = boxes.map((b) => {
          const vr = vp.convertToViewportRectangle([b.x1, b.y1, b.x2, b.y2]);
          return {
            l: Math.min(vr[0], vr[2]),
            t: Math.min(vr[1], vr[3]),
            r: Math.max(vr[0], vr[2]),
            b: Math.max(vr[1], vr[3]),
          };
        });
        finalViewRects = selectWholeWordRects(wordViewRects, vx1, vy1, vx2, vy2);
      }
      if (finalViewRects.length === 0) {
        finalViewRects = this._snapScannedHighlight(pageNum, vp, vx1, vy1, vx2, vy2);
      }
      if (finalViewRects.length === 0) {
        let t = vy1;
        let b = vy2;
        if (b - t < 18) {
          const mid = (t + b) / 2;
          t = Math.max(0, mid - 9);
          b = Math.min(vp.height, mid + 9);
        }
        finalViewRects = [{ l: vx1, t, r: vx2, b }];
      }
    }

    const pdfRects = finalViewRects.map((vr) => {
      const p1 = vp.convertToPdfPoint(vr.l, vr.t);
      const p2 = vp.convertToPdfPoint(vr.r, vr.b);
      return [
        Math.min(p1[0], p2[0]),
        Math.min(p1[1], p2[1]),
        Math.max(p1[0], p2[0]),
        Math.max(p1[1], p2[1]),
      ];
    });

    this.highlights.push({ id: this.nextHighlightId++, page: pageNum, kind, color, rects: pdfRects });
    this._renderPageHighlights(pageNum);
    this.onHighlightsChange(this.filePath, this.getSerializedHighlights());
    this.onChange(this.getState());
  }

  async _placeNikkudAt(pageNum, vx, vy) {
    if (!this.pdfDoc) return;
    let vp = this.pageViewports.get(pageNum);
    if (!vp) {
      const page = await this.pdfDoc.getPage(pageNum);
      vp = page.getViewport({ scale: this.zoom, rotation: this.rotation });
      this.pageViewports.set(pageNum, vp);
    }

    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
    // Detect the exact clicked Hebrew letter box & typographic baseline from the rendered canvas
    let letterBox = null;
    try {
      const slot = this.slots[pageNum - 1];
      const canvas = slot && slot.querySelector('canvas');
      if (canvas && canvas.width > 0 && canvas.height > 0) {
        const scaleX = canvas.width / Math.max(1, vp.width);
        const scaleY = canvas.height / Math.max(1, vp.height);
        const cropX = Math.max(0, Math.floor((vx - 72) * scaleX));
        const cropY = Math.max(0, Math.floor((vy - 34) * scaleY));
        const cropR = Math.min(canvas.width, Math.ceil((vx + 72) * scaleX));
        const cropB = Math.min(canvas.height, Math.ceil((vy + 34) * scaleY));
        const cropW = cropR - cropX;
        const cropH = cropB - cropY;
        if (cropW > 4 && cropH > 4) {
          const preferLine = (this.nikkudMark === 'cholam' || this.nikkudMark === 'shin' || this.nikkudMark === 'sin')
            ? 'below'
            : this.nikkudMark === 'dagesh'
              ? 'auto'
              : 'above';
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          const imgData = ctx.getImageData(cropX, cropY, cropW, cropH);
          const raw = findLetterBoxAtPixel({
            pixels: imgData.data,
            width: cropW,
            height: cropH,
            clickX: vx * scaleX - cropX,
            clickY: vy * scaleY - cropY,
            scaleX,
            scaleY,
            preferLine,
          });
          if (raw) {
            letterBox = {
              charL: (cropX + raw.charL) / scaleX,
              charT: (cropY + raw.charT) / scaleY,
              charR: (cropX + raw.charR) / scaleX,
              charB: (cropY + raw.charB) / scaleY,
              bodyTop: (cropY + raw.bodyTop) / scaleY,
              bodyBot: (cropY + raw.bodyBot) / scaleY,
              bodyH: raw.bodyH / scaleY,
            };
          }
        }
      }
    } catch {}

    let stampPx = 12 * vp.scale;
    if (this.nikkudSizeMode === 'sm') {
      stampPx = 8 * vp.scale;
    } else if (this.nikkudSizeMode === 'md') {
      stampPx = 12 * vp.scale;
    } else if (this.nikkudSizeMode === 'lg') {
      stampPx = 17 * vp.scale;
    } else if (letterBox) {
      // Auto-size directly to the clicked letter's typographic body height
      stampPx = clamp(letterBox.bodyH * 0.48, 8, 28);
    } else {
      // Fallback: auto-size to nearest digital text box if user clicked in open margin
      const boxes = await this._getPageTextBoxes(pageNum);
      if (boxes.length > 0) {
        let bestDist = Infinity;
        let matchedH = 0;
        for (const b of boxes) {
          const vr = vp.convertToViewportRectangle([b.x1, b.y1, b.x2, b.y2]);
          const l = Math.min(vr[0], vr[2]);
          const r = Math.max(vr[0], vr[2]);
          const t = Math.min(vr[1], vr[3]);
          const bot = Math.max(vr[1], vr[3]);
          const dx = vx < l ? l - vx : vx > r ? vx - r : 0;
          const dy = vy < t ? t - vy : vy > bot ? vy - bot : 0;
          const dist = Math.hypot(dx, dy);
          if (dist < 45 && dist < bestDist) {
            bestDist = dist;
            matchedH = bot - t;
          }
        }
        if (matchedH > 0) {
          stampPx = clamp(matchedH * 0.48, 8, 28);
        }
      }
    }

    const anchor = letterBox
      ? computeNikkudAnchor(this.nikkudMark, letterBox, stampPx)
      : { cx: vx, cy: vy };
    const half = stampPx / 2;
    const l = clamp(anchor.cx - half, 0, vp.width);
    const t = clamp(anchor.cy - half, 0, vp.height);
    const r = clamp(anchor.cx + half, 0, vp.width);
    const b = clamp(anchor.cy + half, 0, vp.height);
    const p1 = vp.convertToPdfPoint(l, t);
    const p2 = vp.convertToPdfPoint(r, b);
    const pdfRect = [
      Math.min(p1[0], p2[0]),
      Math.min(p1[1], p2[1]),
      Math.max(p1[0], p2[0]),
      Math.max(p1[1], p2[1]),
    ];

    this.highlights.push({
      id: this.nextHighlightId++,
      page: pageNum,
      kind: 'nikkud',
      mark: this.nikkudMark,
      color: this.nikkudColor,
      rects: [pdfRect],
    });
    this._renderPageHighlights(pageNum);
    this.onHighlightsChange(this.filePath, this.getSerializedHighlights());
    this.onChange(this.getState());
  }

  _eraseHighlightAt(pageNum, cx, cy) {
    const vp = this.pageViewports.get(pageNum);
    if (!vp) return false;
    for (let i = this.highlights.length - 1; i >= 0; i--) {
      const h = this.highlights[i];
      if (h.page !== pageNum) continue;
      const pad = h.kind === 'nikkud' ? 14 : (h.kind === 'box' || h.kind === 'oval') ? 10 : 4;
      const hit = h.rects.some((r) => {
        const vr = vp.convertToViewportRectangle(r);
        const l = Math.min(vr[0], vr[2]);
        const rr = Math.max(vr[0], vr[2]);
        const t = Math.min(vr[1], vr[3]);
        const b = Math.max(vr[1], vr[3]);
        return cx >= l - pad && cx <= rr + pad && cy >= t - pad && cy <= b + pad;
      });
      if (hit) {
        this.highlights.splice(i, 1);
        this._renderPageHighlights(pageNum);
        this.onHighlightsChange(this.filePath, this.getSerializedHighlights());
        this.onChange(this.getState());
        this.onHighlightErased();
        return true;
      }
    }
    return false;
  }

  getSerializedHighlights() {
    return this.highlights.map((h) => ({
      id: h.id,
      page: h.page,
      kind: h.kind || 'text',
      ...(h.mark ? { mark: h.mark } : {}),
      color: h.color || (h.kind === 'nikkud' ? 'black' : 'yellow'),
      rects: h.rects.map((r) => [...r]),
    }));
  }

  _renderPageHighlights(pageNum) {
    const slot = this.slots[pageNum - 1];
    const vp = this.pageViewports.get(pageNum);
    if (!slot || !vp) return;

    let layer = slot.querySelector('.pdf-highlight-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'pdf-highlight-layer';
      const badge = slot.querySelector('.pdf-page-badge');
      if (badge) slot.insertBefore(layer, badge);
      else slot.appendChild(layer);
    }
    layer.innerHTML = '';

    let nikkudLayer = slot.querySelector('.pdf-nikkud-layer');
    if (!nikkudLayer) {
      nikkudLayer = document.createElement('div');
      nikkudLayer.className = 'pdf-nikkud-layer';
      const badge = slot.querySelector('.pdf-page-badge');
      if (badge) slot.insertBefore(nikkudLayer, badge);
      else slot.appendChild(nikkudLayer);
    }
    nikkudLayer.innerHTML = '';

    let hasHighlightEls = false;
    for (const h of this.highlights) {
      if (h.page !== pageNum) continue;
      if (h.kind === 'nikkud') {
        const nkColor = NIKKUD_COLORS[h.color] || NIKKUD_COLORS.black;
        for (const r of h.rects) {
          const vr = vp.convertToViewportRectangle(r);
          const l = Math.min(vr[0], vr[2]);
          const t = Math.min(vr[1], vr[3]);
          const w = Math.max(6, Math.abs(vr[2] - vr[0]));
          const hh = Math.max(6, Math.abs(vr[3] - vr[1]));
          const el = document.createElement('div');
          el.className = 'pdf-nikkud-stamp';
          el.style.left = `${l}px`;
          el.style.top = `${t}px`;
          el.style.width = `${w}px`;
          el.style.height = `${hh}px`;
          el.innerHTML = nikkudSvgMarkup(h.mark, nkColor);
          nikkudLayer.appendChild(el);
        }
        continue;
      }
      const col = HIGHLIGHT_COLORS[h.color] || HIGHLIGHT_COLORS.yellow;
      const isBox = h.kind === 'box';
      const isOval = h.kind === 'oval';
      for (const r of h.rects) {
        const vr = vp.convertToViewportRectangle(r);
        const l = Math.min(vr[0], vr[2]);
        const t = Math.min(vr[1], vr[3]);
        const w = Math.max(4, Math.abs(vr[2] - vr[0]));
        const hh = Math.max(6, Math.abs(vr[3] - vr[1]));
        const el = document.createElement('div');
        el.className = isOval ? 'pdf-hl-rect pdf-hl-box pdf-hl-oval' : isBox ? 'pdf-hl-rect pdf-hl-box' : 'pdf-hl-rect';
        if (isBox || isOval) {
          el.style.background = 'transparent';
          el.style.borderColor = col.border;
        } else {
          el.style.background = col.fill;
        }
        el.style.left = `${l}px`;
        el.style.top = `${t}px`;
        el.style.width = `${w}px`;
        el.style.height = `${hh}px`;
        layer.appendChild(el);
        hasHighlightEls = true;
      }
    }
    layer.style.display = hasHighlightEls ? '' : 'none';
  }

  setHighlightTool(tool) {
    this.highlightTool = ['text', 'box', 'oval', 'erase', 'nikkud'].includes(tool) ? tool : null;
    this.highlightMode = Boolean(this.highlightTool);
    this.scrollEl.classList.toggle('highlight-mode', this.highlightMode);
    this.scrollEl.classList.toggle('erase-mode', this.highlightTool === 'erase');
    this.scrollEl.classList.toggle('nikkud-mode', this.highlightTool === 'nikkud');
    this.onChange(this.getState());
  }

  setNikkudMark(mark) {
    if (!NIKKUD_MARKS.some((m) => m.id === mark)) return;
    this.nikkudMark = mark;
    this.onChange(this.getState());
  }

  setNikkudColor(colorKey) {
    if (!NIKKUD_COLORS[colorKey]) return;
    this.nikkudColor = colorKey;
    this.onChange(this.getState());
  }

  setNikkudSizeMode(mode) {
    if (!['auto', 'sm', 'md', 'lg'].includes(mode)) return;
    this.nikkudSizeMode = mode;
    this.onChange(this.getState());
  }

  setHighlightMode(enabled) {
    this.setHighlightTool(enabled ? (this.highlightTool || 'text') : null);
  }

  setHighlightColor(colorKey) {
    if (!HIGHLIGHT_COLORS[colorKey]) return;
    this.highlightColor = colorKey;
    this.onChange(this.getState());
  }

  _applyInkLut(ctx, width, height, level) {
    const p = Math.max(0, Math.min(100, Number(level) || 0)) / 100;
    if (p <= 0 || width <= 0 || height <= 0) return;
    const lut = new Uint8Array(256);
    const blackFloor = Math.round(p * 95);
    const whiteCeil = Math.round(255 - p * 16);
    const span = Math.max(1, whiteCeil - blackFloor);
    const gamma = 1 + p * 2.8;
    for (let i = 0; i < 256; i++) {
      if (i <= blackFloor) {
        lut[i] = 0;
      } else if (i >= whiteCeil) {
        lut[i] = 255;
      } else {
        const norm = (i - blackFloor) / span;
        lut[i] = Math.max(0, Math.min(255, Math.round(Math.pow(norm, gamma) * 255)));
      }
    }
    const imgData = ctx.getImageData(0, 0, width, height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = lut[d[i]];
      d[i + 1] = lut[d[i + 1]];
      d[i + 2] = lut[d[i + 2]];
    }
    ctx.putImageData(imgData, 0, 0);
  }

  async setInkDarkness(level) {
    const next = Math.max(0, Math.min(100, Number(level) || 0));
    if (next === this.inkDarkness) return;
    this.inkDarkness = next;
    if (!this.pdfDoc) return;
    const st = this.scrollEl.scrollTop;
    const sl = this.scrollEl.scrollLeft;
    await this._rebuildLayout();
    this.scrollEl.scrollTop = st;
    this.scrollEl.scrollLeft = sl;
  }

  undoNikkud() {
    let idx = -1;
    for (let i = this.highlights.length - 1; i >= 0; i--) {
      if (this.highlights[i].kind === 'nikkud') {
        idx = i;
        break;
      }
    }
    if (idx === -1) return false;
    const [removed] = this.highlights.splice(idx, 1);
    this._renderPageHighlights(removed.page);
    this.onHighlightsChange(this.filePath, this.getSerializedHighlights());
    this.onChange(this.getState());
    return true;
  }

  undoHighlight() {
    // Undo only removes highlights/boxes; Nikkud stamps are protected and only removed with Tap-to-Erase (Del)
    let idx = -1;
    for (let i = this.highlights.length - 1; i >= 0; i--) {
      if (this.highlights[i].kind !== 'nikkud') {
        idx = i;
        break;
      }
    }
    if (idx === -1) return false;
    const [removed] = this.highlights.splice(idx, 1);
    this._renderPageHighlights(removed.page);
    this.onHighlightsChange(this.filePath, this.getSerializedHighlights());
    this.onChange(this.getState());
    return true;
  }

  clearHighlights() {
    // Clear Page only removes highlights/boxes on the current page; Nikkud stamps stay protected
    if (this.highlights.length === 0) return 0;
    let removedCount = 0;
    this.highlights = this.highlights.filter((h) => {
      if (h.page === this.currentPage && h.kind !== 'nikkud') {
        removedCount++;
        return false;
      }
      return true;
    });
    if (removedCount > 0) {
      this._renderPageHighlights(this.currentPage);
      this.onHighlightsChange(this.filePath, this.getSerializedHighlights());
      this.onChange(this.getState());
    }
    return removedCount;
  }

  _setupScrollTrack() {
    let scrollTrackRaf = 0;
    this.scrollEl.addEventListener('scroll', () => {
      if (!this.slots.length || scrollTrackRaf) return;
      scrollTrackRaf = requestAnimationFrame(() => {
        scrollTrackRaf = 0;
        if (!this.slots.length) return;
        const midY = this.scrollEl.scrollTop + this.scrollEl.clientHeight * 0.4;
        let best = 1;
        for (let i = 0; i < this.slots.length; i++) {
          const el = this.slots[i];
          if (el.offsetTop <= midY) best = i + 1;
        }
        if (best !== this.currentPage) {
          this.currentPage = best;
          this._enqueueRender(best, this.renderToken);
          if (best + 1 <= this.numPages) this._enqueueRender(best + 1, this.renderToken);
          if (best - 1 >= 1) this._enqueueRender(best - 1, this.renderToken);
          this._evictFarPages();
          this.onChange(this.getState());
        }
      });
    });
  }

  getState({ includePixels = false } = {}) {
    let nonWhitePixels = 0;
    if (includePixels) {
      const curSlot = this.slots[this.currentPage - 1];
      const firstCanvas = (curSlot && curSlot.querySelector('canvas')) || this.pagesEl.querySelector('canvas');
      if (firstCanvas && firstCanvas.width > 0 && firstCanvas.height > 0) {
        try {
          const ctx = firstCanvas.getContext('2d');
          const sw = Math.min(firstCanvas.width, 1600);
          const sh = Math.min(firstCanvas.height, 1200);
          const img = ctx.getImageData(0, 0, sw, sh).data;
          for (let i = 0; i < img.length; i += 256) {
            if (img[i] < 245 || img[i + 1] < 245 || img[i + 2] < 245) nonWhitePixels++;
          }
        } catch {}
      }
    }
    return {
      filePath: this.filePath,
      numPages: this.numPages,
      currentPage: this.currentPage,
      zoom: Math.round(this.zoom * 100) / 100,
      rotation: this.rotation,
      renderedPages: this.rendered.size,
      nonWhitePixels,
      highlightMode: this.highlightMode,
      highlightTool: this.highlightTool,
      highlightColor: this.highlightColor,
      highlightCount: this.highlights.length,
      nikkudCount: this.highlights.filter((h) => h.kind === 'nikkud').length,
      nikkudMark: this.nikkudMark,
      nikkudColor: this.nikkudColor,
      nikkudSizeMode: this.nikkudSizeMode,
    };
  }

  getViewSnapshot() {
    return {
      zoom: this.zoom,
      rotation: this.rotation,
      currentPage: this.currentPage,
      scrollTop: this.scrollEl.scrollTop,
      scrollLeft: this.scrollEl.scrollLeft,
      highlights: this.getSerializedHighlights(),
    };
  }

  async open(filePath, arrayBuffer, savedState = null) {
    this.close();
    this.filePath = filePath;
    this.rotation = savedState?.rotation || 0;
    if (savedState?.highlights && Array.isArray(savedState.highlights)) {
      this.highlights = savedState.highlights.map((h) => ({
        id: h.id,
        page: h.page,
        kind: h.kind || 'text',
        ...(h.mark ? { mark: h.mark } : {}),
        color: h.color || (h.kind === 'nikkud' ? 'black' : 'yellow'),
        rects: h.rects.map((r) => [...r]),
      }));
      this.nextHighlightId = this.highlights.reduce((m, h) => Math.max(m, (h.id || 0) + 1), 1);
    }

    // Copy bytes so PDF.js worker transfer never detaches the tab's cached buffer
    const src = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    const bytes = src.slice();
    const loadingTask = pdfjsLib.getDocument({
      data: bytes,
      cMapUrl: 'app://local/vendor/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'app://local/vendor/pdfjs/standard_fonts/',
      wasmUrl: 'app://local/vendor/pdfjs/wasm/',
      iccUrl: 'app://local/vendor/pdfjs/iccs/',
    });

    this.pdfDoc = await loadingTask.promise;
    this.numPages = this.pdfDoc.numPages;
    this.currentPage = Math.max(1, Math.min(this.numPages, savedState?.currentPage || 1));

    const firstPage = await this.pdfDoc.getPage(1);
    this.baseViewport = firstPage.getViewport({ scale: 1.0, rotation: this.rotation });
    this.zoom = savedState?.zoom ? Math.max(0.5, Math.min(10.0, savedState.zoom)) : this._computeFitWidthZoom();
    await this._rebuildLayout();
    this.scrollEl.scrollTop = savedState?.scrollTop || 0;
    this.scrollEl.scrollLeft = savedState?.scrollLeft || 0;
    this.onChange(this.getState());
  }

  close() {
    this.renderToken++;
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.pdfDoc) {
      try { this.pdfDoc.destroy(); } catch {}
      this.pdfDoc = null;
    }
    this.pagesEl.innerHTML = '';
    this.slots = [];
    this.rendered.clear();
    this.rendering.clear();
    this.renderQueue = [];
    this.activeRenders = 0;
    this.highlights = [];
    this.nextHighlightId = 1;
    this.pageViewports.clear();
    this.pageTextBoxes.clear();
    this.numPages = 0;
    this.currentPage = 1;
    this.filePath = null;
  }

  _computeFitWidthZoom() {
    if (!this.baseViewport) return 1.0;
    const availW = Math.max(300, this.scrollEl.clientWidth - 96);
    return Math.max(0.5, Math.min(3.5, availW / this.baseViewport.width));
  }

  _computeFitPageZoom() {
    if (!this.baseViewport) return 1.0;
    const availW = Math.max(300, this.scrollEl.clientWidth - 96);
    const availH = Math.max(240, this.scrollEl.clientHeight - 48);
    return Math.max(0.4, Math.min(3.5, Math.min(availW / this.baseViewport.width, availH / this.baseViewport.height)));
  }

  async setZoom(newZoom, anchorClientPos = null) {
    if (!this.pdfDoc) return;
    const clamped = Math.max(0.5, Math.min(10.0, newZoom));
    if (Math.abs(clamped - this.zoom) < 0.01) return;

    const sr = this.scrollEl.getBoundingClientRect();
    const hasAnchor = Boolean(
      anchorClientPos &&
      Number.isFinite(anchorClientPos.x) &&
      Number.isFinite(anchorClientPos.y) &&
      anchorClientPos.x >= sr.left &&
      anchorClientPos.x <= sr.right &&
      anchorClientPos.y >= sr.top &&
      anchorClientPos.y <= sr.bottom
    );
    const anchorClientX = hasAnchor ? anchorClientPos.x : sr.left + this.scrollEl.clientWidth / 2;
    const anchorClientY = hasAnchor ? anchorClientPos.y : sr.top + this.scrollEl.clientHeight / 2;
    const anchorViewX = anchorClientX - sr.left;
    const anchorViewY = anchorClientY - sr.top;

    let pageIdx = -1;
    let normX = 0.5;
    let normY = 0.5;
    if (this.slots.length > 0) {
      let bestDist = Infinity;
      for (let i = 0; i < this.slots.length; i++) {
        const r = this.slots[i].getBoundingClientRect();
        if (anchorClientY >= r.top && anchorClientY <= r.bottom) {
          pageIdx = i;
          break;
        }
        const dist = anchorClientY < r.top ? r.top - anchorClientY : anchorClientY - r.bottom;
        if (dist < bestDist) {
          bestDist = dist;
          pageIdx = i;
        }
      }
      const tr = this.slots[pageIdx].getBoundingClientRect();
      normX = tr.width > 0 ? Math.max(0, Math.min(1, (anchorClientX - tr.left) / tr.width)) : 0.5;
      normY = tr.height > 0 ? Math.max(0, Math.min(1, (anchorClientY - tr.top) / tr.height)) : 0.5;
      this.currentPage = pageIdx + 1;
    }

    const ratioY = this.scrollEl.scrollHeight > 0 ? this.scrollEl.scrollTop / this.scrollEl.scrollHeight : 0;
    const ratioX = this.scrollEl.scrollWidth > 0 ? (this.scrollEl.scrollLeft + this.scrollEl.clientWidth / 2) / this.scrollEl.scrollWidth : 0.5;
    this.zoom = clamped;
    await this._rebuildLayout();

    if (pageIdx >= 0 && this.slots[pageIdx]) {
      const nr = this.slots[pageIdx].getBoundingClientRect();
      const sr2 = this.scrollEl.getBoundingClientRect();
      this.scrollEl.scrollLeft = Math.max(0, Math.round((nr.left - sr2.left) + this.scrollEl.scrollLeft + normX * nr.width - anchorViewX));
      this.scrollEl.scrollTop = Math.max(0, Math.round((nr.top - sr2.top) + this.scrollEl.scrollTop + normY * nr.height - anchorViewY));
    } else {
      this.scrollEl.scrollTop = ratioY * this.scrollEl.scrollHeight;
      if (this.scrollEl.scrollWidth > this.scrollEl.clientWidth) {
        this.scrollEl.scrollLeft = Math.max(0, ratioX * this.scrollEl.scrollWidth - this.scrollEl.clientWidth / 2);
      }
    }
    this.onChange(this.getState());
  }

  async zoomBy(delta, anchorClientPos = null) {
    await this.setZoom(this.zoom + delta, anchorClientPos);
  }

  async fitWidth() {
    if (!this.pdfDoc) return;
    const p1 = await this.pdfDoc.getPage(1);
    this.baseViewport = p1.getViewport({ scale: 1.0, rotation: this.rotation });
    await this.setZoom(this._computeFitWidthZoom());
  }

  async fitPage() {
    if (!this.pdfDoc) return;
    const p1 = await this.pdfDoc.getPage(1);
    this.baseViewport = p1.getViewport({ scale: 1.0, rotation: this.rotation });
    await this.setZoom(this._computeFitPageZoom());
  }

  async rotate90() {
    if (!this.pdfDoc) return;
    this.rotation = (this.rotation + 90) % 360;
    const p1 = await this.pdfDoc.getPage(1);
    this.baseViewport = p1.getViewport({ scale: 1.0, rotation: this.rotation });
    this.zoom = this._computeFitPageZoom();
    await this._rebuildLayout();
    this.onChange(this.getState());
  }

  scrollBy(dy) {
    this.scrollEl.scrollBy({ top: dy, behavior: 'smooth' });
  }

  goToPage(pageNum) {
    if (!this.slots.length) return;
    const idx = Math.max(1, Math.min(this.numPages, pageNum));
    this.currentPage = idx;
    this.slots[idx - 1].scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.onChange(this.getState());
  }

  async _rebuildLayout() {
    const token = ++this.renderToken;
    if (this.observer) this.observer.disconnect();
    this.pagesEl.innerHTML = '';
    this.slots = [];
    this.rendered.clear();
    this.rendering.clear();
    this.renderQueue = [];
    this.activeRenders = 0;
    this.pageViewports.clear();

    const p1 = await this.pdfDoc.getPage(1);
    if (token !== this.renderToken) return;
    const vp1 = p1.getViewport({ scale: this.zoom, rotation: this.rotation });

    for (let p = 1; p <= this.numPages; p++) {
      const slot = document.createElement('div');
      slot.className = 'pdf-page-slot';
      slot.dataset.page = String(p);
      slot.style.width = `${Math.round(vp1.width)}px`;
      slot.style.height = `${Math.round(vp1.height)}px`;
      const badge = document.createElement('div');
      badge.className = 'pdf-page-badge';
      badge.textContent = `${p} / ${this.numPages}`;
      slot.appendChild(badge);
      this.pagesEl.appendChild(slot);
      this.slots.push(slot);
    }

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const pNum = Number(entry.target.dataset.page);
            this._enqueueRender(pNum, token);
          }
        }
      },
      { root: this.scrollEl, rootMargin: '600px 0px' }
    );

    for (const slot of this.slots) this.observer.observe(slot);

    // Immediately render current page & enqueue next page for fast visual feedback
    await this._renderPage(this.currentPage, token);
    if (this.currentPage + 1 <= this.numPages) {
      this._enqueueRender(this.currentPage + 1, token);
    }
  }

  _enqueueRender(pageNum, token) {
    if (!this.pdfDoc || token !== this.renderToken) return;
    if (this.rendered.has(pageNum) || this.rendering.has(pageNum)) return;
    if (!this.renderQueue.includes(pageNum)) {
      this.renderQueue.push(pageNum);
    }
    this._drainRenderQueue(token);
  }

  _drainRenderQueue(token) {
    if (!this.pdfDoc || token !== this.renderToken) return;
    const sr = this.scrollEl.getBoundingClientRect();
    while (this.activeRenders < MAX_CONCURRENT_RENDERS && this.renderQueue.length > 0 && token === this.renderToken) {
      this.renderQueue.sort((a, b) => Math.abs(a - this.currentPage) - Math.abs(b - this.currentPage));
      const pNum = this.renderQueue.shift();
      if (this.rendered.has(pNum) || this.rendering.has(pNum)) continue;
      if (Math.abs(pNum - this.currentPage) > 4) {
        const slot = this.slots[pNum - 1];
        if (slot) {
          const r = slot.getBoundingClientRect();
          if (r.bottom < sr.top - EVICT_MARGIN_PX || r.top > sr.bottom + EVICT_MARGIN_PX) {
            continue;
          }
        }
      }
      this.activeRenders++;
      this._renderPage(pNum, token).finally(() => {
        if (token === this.renderToken) {
          this.activeRenders = Math.max(0, this.activeRenders - 1);
          this._evictFarPages();
          this._drainRenderQueue(token);
        }
      });
    }
  }

  _evictFarPages() {
    if (this.rendered.size <= MAX_CACHED_PAGES) return;
    const sr = this.scrollEl.getBoundingClientRect();
    const candidates = [];
    for (const pNum of this.rendered) {
      if (Math.abs(pNum - this.currentPage) <= 3) continue;
      const slot = this.slots[pNum - 1];
      if (!slot) continue;
      const r = slot.getBoundingClientRect();
      if (r.bottom < sr.top - EVICT_MARGIN_PX || r.top > sr.bottom + EVICT_MARGIN_PX) {
        candidates.push(pNum);
      }
    }
    candidates.sort((a, b) => Math.abs(b - this.currentPage) - Math.abs(a - this.currentPage));
    for (const pNum of candidates) {
      if (this.rendered.size <= MAX_CACHED_PAGES) break;
      const slot = this.slots[pNum - 1];
      const canvas = slot && slot.querySelector('canvas');
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
        canvas.remove();
      }
      this.rendered.delete(pNum);
    }
  }

  async _renderPage(pageNum, token) {
    if (!this.pdfDoc || token !== this.renderToken) return;
    if (this.rendered.has(pageNum) || this.rendering.has(pageNum)) return;
    const slot = this.slots[pageNum - 1];
    if (!slot) return;

    this.rendering.add(pageNum);
    try {
      const page = await this.pdfDoc.getPage(pageNum);
      if (token !== this.renderToken) return;
      const vp = page.getViewport({ scale: this.zoom, rotation: this.rotation });
      const dpr = this.zoom <= 1.25 ? 2 : this.zoom <= 1.75 ? 1.5 : 1.0;

      const maxDim = 3200;
      const maxPixels = 6000000;
      const dimCap = maxDim / Math.max(1, vp.width, vp.height);
      const areaCap = Math.sqrt(maxPixels / Math.max(1, vp.width * vp.height));
      const renderScale = Math.max(0.25, Math.min(dpr, dimCap, areaCap));

      slot.style.width = `${Math.round(vp.width)}px`;
      slot.style.height = `${Math.round(vp.height)}px`;

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width * renderScale);
      canvas.height = Math.round(vp.height * renderScale);
      canvas.style.width = `${Math.round(vp.width)}px`;
      canvas.style.height = `${Math.round(vp.height)}px`;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.scale(renderScale, renderScale);

      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      if (token !== this.renderToken) return;
      if (this.inkDarkness > 0) {
        try {
          this._applyInkLut(ctx, canvas.width, canvas.height, this.inkDarkness);
        } catch {}
      }

      const oldCanvas = slot.querySelector('canvas');
      if (oldCanvas) oldCanvas.remove();
      slot.insertBefore(canvas, slot.firstChild);
      this.pageViewports.set(pageNum, vp);
      this._renderPageHighlights(pageNum);
      this.rendered.add(pageNum);
      this.onChange(this.getState());
    } catch (err) {
      console.error(`Error rendering page ${pageNum}:`, err);
    } finally {
      this.rendering.delete(pageNum);
    }
  }
}
