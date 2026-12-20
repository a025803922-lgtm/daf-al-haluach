import * as pdfjsLib from 'app://local/vendor/pdfjs/legacy/build/pdf.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = 'app://local/vendor/pdfjs/legacy/build/pdf.worker.mjs';

export class PdfViewer {
  constructor(scrollEl, pagesEl, callbacks = {}) {
    this.scrollEl = scrollEl;
    this.pagesEl = pagesEl;
    this.onChange = callbacks.onChange || (() => {});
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
    this.filePath = null;
    this.highlightMode = false;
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

    this.scrollEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.highlightMode) return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      startL = this.scrollEl.scrollLeft;
      startT = this.scrollEl.scrollTop;
    });

    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      this.scrollEl.scrollLeft = startL - (e.clientX - startX);
      this.scrollEl.scrollTop = startT - (e.clientY - startY);
    });

    window.addEventListener('pointerup', () => {
      dragging = false;
    });
  }

  _setupHighlightDrag() {
    let active = null;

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

      const preview = document.createElement('div');
      preview.className = 'pdf-hl-preview';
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
      const { slotRect, startX, startY, preview } = active;
      const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
      const curX = clamp(e.clientX - slotRect.left, 0, slotRect.width);
      const curY = clamp(e.clientY - slotRect.top, 0, slotRect.height);
      active.curX = curX;
      active.curY = curY;
      preview.style.left = `${Math.min(startX, curX)}px`;
      preview.style.top = `${Math.min(startY, curY)}px`;
      preview.style.width = `${Math.abs(curX - startX)}px`;
      preview.style.height = `${Math.abs(curY - startY)}px`;
    });

    window.addEventListener('pointerup', () => {
      if (!active) return;
      const { pageNum, startX, startY, curX, curY, preview } = active;
      active = null;
      preview.remove();

      const vx1 = Math.min(startX, curX);
      const vx2 = Math.max(startX, curX);
      const vy1 = Math.min(startY, curY);
      const vy2 = Math.max(startY, curY);
      if (Math.max(vx2 - vx1, vy2 - vy1) >= 8) {
        this._commitHighlight(pageNum, vx1, vy1, vx2, vy2);
      }
    });
  }

  async _getPageTextBoxes(pageNum) {
    if (this.pageTextBoxes.has(pageNum)) {
      return this.pageTextBoxes.get(pageNum);
    }
    const boxes = [];
    try {
      const page = await this.pdfDoc.getPage(pageNum);
      const tc = await page.getTextContent();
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
        boxes.push({
          x1: tx,
          y1: ty - h * botFactor,
          x2: tx + w,
          y2: ty + h * topFactor,
          ty,
          h,
        });
      }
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

  async _commitHighlight(pageNum, vx1, vy1, vx2, vy2) {
    if (!this.pdfDoc) return;
    let vp = this.pageViewports.get(pageNum);
    if (!vp) {
      const page = await this.pdfDoc.getPage(pageNum);
      vp = page.getViewport({ scale: this.zoom, rotation: this.rotation });
      this.pageViewports.set(pageNum, vp);
    }

    const boxes = await this._getPageTextBoxes(pageNum);
    let matched = [];
    const candidates = [];
    for (const b of boxes) {
      const vr = vp.convertToViewportRectangle([b.x1, b.y1, b.x2, b.y2]);
      const bl = Math.min(vr[0], vr[2]);
      const br = Math.max(vr[0], vr[2]);
      const bt = Math.min(vr[1], vr[3]);
      const bb = Math.max(vr[1], vr[3]);
      if (br > vx1 && bl < vx2 && bb > vy1 && bt < vy2) {
        const l = Math.max(bl, vx1);
        const r = Math.min(br, vx2);
        if (r - l >= 4) {
          const overlapY = Math.min(bb, vy2) - Math.max(bt, vy1);
          const minReqY = Math.min(bb - bt, vy2 - vy1) * 0.35;
          const entry = { l, t: bt, r, b: bb, overlapY };
          candidates.push(entry);
          if (overlapY >= minReqY) {
            matched.push(entry);
          }
        }
      }
    }
    if (matched.length === 0 && candidates.length > 0) {
      let bestOverlap = 0;
      for (const c of candidates) {
        if (c.overlapY > bestOverlap) bestOverlap = c.overlapY;
      }
      if (bestOverlap > 0) {
        const bestItem = candidates.find((c) => c.overlapY === bestOverlap);
        const bestMidY = (bestItem.t + bestItem.b) / 2;
        const bestH = bestItem.b - bestItem.t;
        matched = candidates.filter(
          (c) => c.overlapY >= bestOverlap * 0.75 && Math.abs((c.t + c.b) / 2 - bestMidY) < bestH * 0.6
        );
      }
    }

    let finalViewRects = [];
    if (matched.length > 0) {
      matched.sort((a, b) => {
        const midA = (a.t + a.b) / 2;
        const midB = (b.t + b.b) / 2;
        const minH = Math.min(a.b - a.t, b.b - b.t);
        return Math.abs(midA - midB) < minH * 0.55 ? a.l - b.l : a.t - b.t;
      });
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
    } else {
      let t = vy1;
      let b = vy2;
      if (b - t < 18) {
        const mid = (t + b) / 2;
        t = Math.max(0, mid - 9);
        b = Math.min(vp.height, mid + 9);
      }
      finalViewRects = [{ l: vx1, t, r: vx2, b }];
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

    this.highlights.push({ id: this.nextHighlightId++, page: pageNum, rects: pdfRects });
    this._renderPageHighlights(pageNum);
    this.onChange(this.getState());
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

    for (const h of this.highlights) {
      if (h.page !== pageNum) continue;
      for (const r of h.rects) {
        const vr = vp.convertToViewportRectangle(r);
        const l = Math.min(vr[0], vr[2]);
        const t = Math.min(vr[1], vr[3]);
        const w = Math.max(4, Math.abs(vr[2] - vr[0]));
        const hh = Math.max(6, Math.abs(vr[3] - vr[1]));
        const el = document.createElement('div');
        el.className = 'pdf-hl-rect';
        el.style.left = `${l}px`;
        el.style.top = `${t}px`;
        el.style.width = `${w}px`;
        el.style.height = `${hh}px`;
        layer.appendChild(el);
      }
    }
  }

  setHighlightMode(enabled) {
    this.highlightMode = Boolean(enabled);
    this.scrollEl.classList.toggle('highlight-mode', this.highlightMode);
    this.onChange(this.getState());
  }

  undoHighlight() {
    if (this.highlights.length === 0) return false;
    const removed = this.highlights.pop();
    this._renderPageHighlights(removed.page);
    this.onChange(this.getState());
    return true;
  }

  clearHighlights() {
    if (this.highlights.length === 0) return 0;
    const hasOnCurrent = this.highlights.some((h) => h.page === this.currentPage);
    const pages = new Set();
    let removedCount = 0;
    if (hasOnCurrent) {
      this.highlights = this.highlights.filter((h) => {
        if (h.page === this.currentPage) {
          pages.add(h.page);
          removedCount++;
          return false;
        }
        return true;
      });
    } else {
      removedCount = this.highlights.length;
      for (const h of this.highlights) pages.add(h.page);
      this.highlights = [];
    }
    for (const p of pages) this._renderPageHighlights(p);
    this.onChange(this.getState());
    return removedCount;
  }

  _setupScrollTrack() {
    this.scrollEl.addEventListener('scroll', () => {
      if (!this.slots.length) return;
      const midY = this.scrollEl.scrollTop + this.scrollEl.clientHeight * 0.4;
      let best = 1;
      for (let i = 0; i < this.slots.length; i++) {
        const el = this.slots[i];
        if (el.offsetTop <= midY) best = i + 1;
      }
      if (best !== this.currentPage) {
        this.currentPage = best;
        this.onChange(this.getState());
      }
    });
  }

  getState() {
    let nonWhitePixels = 0;
    const firstCanvas = this.pagesEl.querySelector('canvas');
    if (firstCanvas && firstCanvas.width > 0 && firstCanvas.height > 0) {
      try {
        const ctx = firstCanvas.getContext('2d');
        const img = ctx.getImageData(0, 0, Math.min(firstCanvas.width, 400), Math.min(firstCanvas.height, 400)).data;
        for (let i = 0; i < img.length; i += 16) {
          if (img[i] < 245 || img[i + 1] < 245 || img[i + 2] < 245) nonWhitePixels++;
        }
      } catch {}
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
      highlightCount: this.highlights.length,
    };
  }

  getViewSnapshot() {
    return {
      zoom: this.zoom,
      rotation: this.rotation,
      currentPage: this.currentPage,
      scrollTop: this.scrollEl.scrollTop,
      scrollLeft: this.scrollEl.scrollLeft,
      highlights: this.highlights.map((h) => ({
        id: h.id,
        page: h.page,
        rects: h.rects.map((r) => [...r]),
      })),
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

  async setZoom(newZoom) {
    if (!this.pdfDoc) return;
    const clamped = Math.max(0.5, Math.min(10.0, newZoom));
    if (Math.abs(clamped - this.zoom) < 0.01) return;
    const ratioY = this.scrollEl.scrollHeight > 0 ? this.scrollEl.scrollTop / this.scrollEl.scrollHeight : 0;
    const ratioX = this.scrollEl.scrollWidth > 0 ? (this.scrollEl.scrollLeft + this.scrollEl.clientWidth / 2) / this.scrollEl.scrollWidth : 0.5;
    this.zoom = clamped;
    await this._rebuildLayout();
    this.scrollEl.scrollTop = ratioY * this.scrollEl.scrollHeight;
    if (this.scrollEl.scrollWidth > this.scrollEl.clientWidth) {
      this.scrollEl.scrollLeft = Math.max(0, ratioX * this.scrollEl.scrollWidth - this.scrollEl.clientWidth / 2);
    }
    this.onChange(this.getState());
  }

  async zoomBy(delta) {
    await this.setZoom(this.zoom + delta);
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
            this._renderPage(pNum, token);
          }
        }
      },
      { root: this.scrollEl, rootMargin: '600px 0px' }
    );

    for (const slot of this.slots) this.observer.observe(slot);

    // Immediately render current & next page for fast visual feedback
    await this._renderPage(this.currentPage, token);
    if (this.currentPage + 1 <= this.numPages) {
      this._renderPage(this.currentPage + 1, token);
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
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      const maxDim = 6000;
      const maxPixels = 20000000;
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

      const ctx = canvas.getContext('2d');
      ctx.scale(renderScale, renderScale);

      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      if (token !== this.renderToken) return;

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
