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
    this._setupPan();
    this._setupScrollTrack();
  }

  _setupPan() {
    let dragging = false;
    let startX = 0, startY = 0, startL = 0, startT = 0;

    this.scrollEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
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
    };
  }

  getViewSnapshot() {
    return {
      zoom: this.zoom,
      rotation: this.rotation,
      currentPage: this.currentPage,
      scrollTop: this.scrollEl.scrollTop,
      scrollLeft: this.scrollEl.scrollLeft,
    };
  }

  async open(filePath, arrayBuffer, savedState = null) {
    this.close();
    this.filePath = filePath;
    this.rotation = savedState?.rotation || 0;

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
      this.rendered.add(pageNum);
      this.onChange(this.getState());
    } catch (err) {
      console.error(`Error rendering page ${pageNum}:`, err);
    } finally {
      this.rendering.delete(pageNum);
    }
  }
}
