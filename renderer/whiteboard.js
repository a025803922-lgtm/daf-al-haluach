import { createOverlays } from './overlays.js';
import { PdfViewer, HIGHLIGHT_COLORS, NIKKUD_MARKS, NIKKUD_COLORS, nikkudSvgMarkup, renderPdfThumbnail } from './pdf-viewer.js';
import { createSettingsPanel } from './settings-panel.js';

const api = window.classroomAPI;
const t = (key) => window.dafT(getLang(), key);

const els = {
  tabsBar: document.getElementById('tabs-bar'),
  tabsList: document.getElementById('tabs-list'),
  btnNewTab: document.getElementById('btn-new-tab'),
  explorerSidebar: document.getElementById('explorer-sidebar'),
  viewerSidebar: document.getElementById('viewer-sidebar'),
  explorerView: document.getElementById('explorer-view'),
  explorerContent: document.getElementById('explorer-content'),
  letterJumpBar: document.getElementById('letter-jump-bar'),
  pdfView: document.getElementById('pdf-view'),
  pdfScroll: document.getElementById('pdf-scroll'),
  pdfPages: document.getElementById('pdf-pages'),
  imageView: document.getElementById('image-view'),
  imageScroll: document.getElementById('image-scroll'),
  imageEl: document.getElementById('image-el'),
  breadcrumbs: document.getElementById('breadcrumbs'),
  filterLabel: document.getElementById('filter-label'),
  sizeLabel: document.getElementById('size-label'),
  pinBtn: document.getElementById('btn-pin'),
  pinLabel: document.getElementById('pin-label'),
  viewerFilename: document.getElementById('viewer-filename'),
  pdfPageControls: document.getElementById('pdf-page-controls'),
  pdfHlSep: document.getElementById('pdf-hl-sep'),
  pdfHlControls: document.getElementById('pdf-hl-controls'),
  btnHighlight: document.getElementById('btn-highlight'),
  btnBoxHighlight: document.getElementById('btn-box-highlight'),
  btnNikkud: document.getElementById('btn-nikkud'),
  btnHlErase: document.getElementById('btn-hl-erase'),
  nikkudBar: document.getElementById('nikkud-bar'),
  nikkudMarksRow: document.getElementById('nikkud-marks-row'),
  nikkudSizeRow: document.getElementById('nikkud-size-row'),
  nikkudColorRow: document.getElementById('nikkud-color-row'),
  btnNikkudUndo: document.getElementById('btn-nikkud-undo'),
  btnNikkudClose: document.getElementById('btn-nikkud-close'),
  shapeBar: document.getElementById('shape-bar'),
  btnShapeBox: document.getElementById('btn-shape-box'),
  btnShapeOval: document.getElementById('btn-shape-oval'),
  btnShapeClose: document.getElementById('btn-shape-close'),
  cursorNikkudPreview: document.getElementById('cursor-nikkud-preview'),
  btnSpotlight: document.getElementById('btn-spotlight'),
  btnLaser: document.getElementById('btn-laser'),
  btnBlackout: document.getElementById('btn-blackout'),
  hlColorGrid: document.getElementById('hl-color-grid'),
  spotlightOverlay: document.getElementById('spotlight-overlay'),
  spotlightTop: document.getElementById('spotlight-top'),
  spotlightBottom: document.getElementById('spotlight-bottom'),
  spotlightLeft: document.getElementById('spotlight-left'),
  spotlightRight: document.getElementById('spotlight-right'),
  spotlightFrame: document.getElementById('spotlight-frame'),
  spotlightToolbar: document.getElementById('spotlight-toolbar'),
  btnSpotMove: document.getElementById('btn-spot-move'),
  btnSpotLock: document.getElementById('btn-spot-lock'),
  btnSpotFullw: document.getElementById('btn-spot-fullw'),
  btnSpotClose: document.getElementById('btn-spot-close'),
  freezePill: document.getElementById('freeze-pill'),
  blackoutOverlay: document.getElementById('blackout-overlay'),
  laserTrail: document.getElementById('laser-trail'),
  pageIndicator: document.getElementById('page-indicator'),
  zoomIndicator: document.getElementById('zoom-indicator'),
  fsRestoreTab: document.getElementById('fs-restore-tab'),
  quickMenuOverlay: document.getElementById('quick-menu-overlay'),
  quickMenuTitle: document.getElementById('quick-menu-title'),
  quickMenuGrid: document.getElementById('quick-menu-grid'),
  wbSettingsOverlay: document.getElementById('wb-settings-overlay'),
  wbSettingsCard: document.getElementById('wb-settings-card'),
  wbSettingsTabs: document.getElementById('wb-settings-tabs'),
  wbSettingsBody: document.getElementById('wb-settings-body'),
  wbSettingsTitle: document.getElementById('wb-settings-title'),
  wbSettingsVersion: document.getElementById('wb-settings-version'),
  wbSettingsClose: document.getElementById('wb-settings-close'),
  loadingOverlay: document.getElementById('loading-overlay'),
  loadingText: document.getElementById('loading-text'),
  toast: document.getElementById('toast'),
  cursor: document.getElementById('whiteboard-cursor'),
};

let config = null;
let mode = 'explorer'; // 'explorer' | 'pdf' | 'image'
let currentPath = null; // null = Home Dashboard
let parentPath = null;
let history = [];
let forwardHistory = [];
let showAllFiles = true;
let pureFullscreen = false;
let imageZoom = 1.0;
let imageRotation = 0;
let currentImageUrl = null;
let toastTimer = null;
let loadingTimer = null;
let lastEntries = [];
let openTabs = [];
let activeTabId = null;
let nextTabSeq = 1;
let isFrozen = false;
const overlays = createOverlays({
  els,
  api,
  t,
  showToast: (...a) => showToast(...a),
  syncUI: () => syncHighlightUI(),
  getMode: () => mode,
  isFrozen: () => isFrozen,
  getPdfViewer: () => pdfViewer,
});
const settingsPanel = createSettingsPanel({
  overlay: els.wbSettingsOverlay,
  cardEl: els.wbSettingsCard,
  tabsEl: els.wbSettingsTabs,
  bodyEl: els.wbSettingsBody,
  titleEl: els.wbSettingsTitle,
  versionEl: els.wbSettingsVersion,
  closeBtn: els.wbSettingsClose,
  api,
  t,
  getConfig: () => config,
  applyConfig: (next) => {
    const langChanged = next?.ui?.language !== config?.ui?.language;
    const filterChanged = next?.explorer?.showAllFiles !== config?.explorer?.showAllFiles;
    config = next;
    applyLanguageAndTheme();
    if ((langChanged || filterChanged) && mode === 'explorer') {
      if (currentPath) renderFolderEntries(lastEntries, false);
      else goHome(false);
    }
  },
  showToast: (...a) => showToast(...a),
  toggleFreeze: () => toggleFreeze(),
  isFrozen: () => isFrozen,
});
let selectedLetter = null;
let folderEntriesRaw = [];
let thumbRunToken = 0;
const thumbCache = new Map();
let sessionSaveTimer = null;
let restoringSession = false;
let lastCursorPos = { x: 640, y: 400 };
let lastShapeTool = 'box';

function getLang() {
  return config?.ui?.language === 'he' ? 'he' : 'en';
}

const pdfViewer = new PdfViewer(els.pdfScroll, els.pdfPages, {
  onChange: (st) => {
    els.pageIndicator.textContent = `${st.currentPage} / ${st.numPages || 1}`;
    els.zoomIndicator.textContent = `${Math.round(st.zoom * 100)}%`;
  },
  onHighlightsChange: (filePath, list) => {
    if (filePath && api.saveAnnotations) {
      api.saveAnnotations(filePath, list).catch(() => {});
    }
  },
  onHighlightErased: () => {
    showToast(t('highlightErased'), 1000);
  },
});

function persistSession() {
  if (restoringSession || !config) return;
  clearTimeout(sessionSaveTimer);
  sessionSaveTimer = setTimeout(() => {
    const activeTab = openTabs.find((x) => x.id === activeTabId);
    const tabs = openTabs.slice(0, 8).map((x) => ({
      filePath: x.filePath,
      fileName: x.fileName,
      kind: x.kind,
      badge: x.badge,
      viewState: x.viewState
        ? {
            zoom: x.viewState.zoom,
            rotation: x.viewState.rotation,
            currentPage: x.viewState.currentPage,
            scrollTop: x.viewState.scrollTop,
            scrollLeft: x.viewState.scrollLeft,
          }
        : null,
    }));
    const activeFilePath = mode !== 'explorer' && activeTab ? activeTab.filePath : '';
    config.session = { tabs, activeFilePath };
    api.saveConfig({ session: config.session }).catch(() => {});
  }, 400);
}

async function recordRecentFile(filePath, fileName, kind, badge) {
  if (!filePath || !config) return;
  const list = Array.isArray(config.explorer?.recentFiles) ? [...config.explorer.recentFiles] : [];
  const filtered = list.filter((x) => x && x.path && x.path.toLowerCase() !== filePath.toLowerCase());
  filtered.unshift({ path: filePath, name: fileName, kind: kind || 'pdf', badge: badge || 'PDF', openedAt: Date.now() });
  const trimmed = filtered.slice(0, 8);
  config.explorer = { ...(config.explorer || {}), recentFiles: trimmed };
  api.saveConfig({ explorer: { recentFiles: trimmed } }).catch(() => {});
}

function showToast(msg, ms = 1800) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), ms);
}

function setLoading(show, text = 'Loading...') {
  clearTimeout(loadingTimer);
  loadingTimer = null;
  if (show) {
    els.loadingText.textContent = text;
    loadingTimer = setTimeout(() => {
      els.loadingOverlay.classList.remove('hidden');
    }, 300);
  } else {
    els.loadingOverlay.classList.add('hidden');
  }
}

function applyInkDarkness(level) {
  const pct = Math.max(0, Math.min(100, Number(level) || 0));
  pdfViewer.setInkDarkness(pct);
}

function applyLanguageAndTheme() {
  if (!config) return;
  const lang = getLang();
  document.documentElement.lang = lang;
  document.body.classList.toggle('lang-he', lang === 'he');
  document.body.classList.toggle('theme-light', config.explorer.theme === 'light');
  document.body.classList.toggle('theme-dark', config.explorer.theme !== 'light');
  document.body.classList.toggle('tile-xl', config.explorer.tileSize === 'xl');
  applyInkDarkness(Number(config.explorer?.inkDarkness ?? 35));

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });

  els.sizeLabel.textContent = config.explorer.tileSize === 'xl' ? t('xl') : t('large');
  showAllFiles = config.explorer.showAllFiles !== false;
  els.filterLabel.textContent = showAllFiles ? t('allFiles') : t('docsAndPdfs');
  renderBreadcrumbs();
}

function formatSize(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function renderTabsBar() {
  const hasTabs = openTabs.length > 0;
  document.body.classList.toggle('has-tabs', hasTabs);
  els.tabsBar.classList.toggle('hidden', !hasTabs);
  els.tabsList.innerHTML = '';

  for (const tab of openTabs) {
    const el = document.createElement('div');
    el.className = 'doc-tab' + (mode !== 'explorer' && tab.id === activeTabId ? ' active' : '');
    el.title = tab.filePath;

    const badge = document.createElement('span');
    badge.className = 'doc-tab-badge';
    badge.textContent = tab.badge || (tab.kind === 'image' ? 'IMG' : 'PDF');

    const title = document.createElement('span');
    title.className = 'doc-tab-title';
    title.setAttribute('dir', 'auto');
    title.textContent = tab.fileName;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tab-close';
    closeBtn.textContent = '×';
    closeBtn.title = t('closeTab');
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab.id);
    });

    el.appendChild(badge);
    el.appendChild(title);
    el.appendChild(closeBtn);
    el.addEventListener('click', () => activateTab(tab.id));
    els.tabsList.appendChild(el);
  }
}

function saveActiveTabState() {
  if (!activeTabId || mode === 'explorer') return;
  const tab = openTabs.find((x) => x.id === activeTabId);
  if (!tab) return;
  if (tab.kind === 'pdf' && mode === 'pdf' && pdfViewer.pdfDoc) {
    tab.viewState = pdfViewer.getViewSnapshot();
  } else if (tab.kind === 'image' && mode === 'image') {
    tab.viewState = {
      zoom: imageZoom,
      rotation: imageRotation,
      scrollTop: els.imageScroll.scrollTop,
      scrollLeft: els.imageScroll.scrollLeft,
    };
  }
}

function isWordTab(tab) {
  if (!tab) return false;
  if (['DOCX', 'DOC', 'RTF', 'ODT'].includes(String(tab.badge || '').toUpperCase())) return true;
  return /\.(docx|doc|rtf|odt)$/i.test(String(tab.filePath || ''));
}

async function activateTab(tabId) {
  const tab = openTabs.find((x) => x.id === tabId);
  if (!tab) return;
  if (activeTabId && activeTabId !== tabId && mode !== 'explorer') {
    saveActiveTabState();
  }
  activeTabId = tab.id;
  els.viewerFilename.textContent = tab.fileName;

  if (tab.kind === 'pdf') {
    switchMode('pdf');
    setLoading(true, `${tab.fileName}...`);
    try {
      if (isWordTab(tab) && (tab.needsWordReload || !tab.bytes) && api.openWordAsPdf) {
        const conv = await api.openWordAsPdf(tab.filePath);
        tab.bytes = conv.bytes;
        tab.needsWordReload = false;
      }
      let viewState = tab.viewState ? { ...tab.viewState } : null;
      if ((!viewState || !Array.isArray(viewState.highlights) || viewState.highlights.length === 0) && api.getAnnotations) {
        const saved = await api.getAnnotations(tab.filePath);
        if (Array.isArray(saved) && saved.length > 0) {
          viewState = { ...(viewState || {}), highlights: saved };
        }
      }
      await pdfViewer.open(tab.filePath, tab.bytes, viewState);
      recordRecentFile(tab.filePath, tab.fileName, tab.kind, tab.badge);
    } catch (err) {
      console.error('activateTab PDF error:', err);
      showToast(`Failed to open PDF: ${err.message}`, 3500);
      closeTab(tab.id);
    } finally {
      setLoading(false);
    }
  } else {
    switchMode('image');
    setLoading(true, `${tab.fileName}...`);
    try {
      if (currentImageUrl) URL.revokeObjectURL(currentImageUrl);
      currentImageUrl = URL.createObjectURL(new Blob([tab.bytes], { type: tab.mime }));
      els.imageEl.src = currentImageUrl;
      await new Promise((res) => { els.imageEl.onload = res; els.imageEl.onerror = res; });
      if (tab.viewState) {
        imageZoom = tab.viewState.zoom || 1.0;
        imageRotation = tab.viewState.rotation || 0;
        applyImageTransform();
        els.imageScroll.scrollTop = tab.viewState.scrollTop || 0;
        els.imageScroll.scrollLeft = tab.viewState.scrollLeft || 0;
      } else {
        imageRotation = 0;
        fitImagePage();
      }
    } catch (err) {
      showToast(`Failed to open image: ${err.message}`, 3000);
      closeTab(tab.id);
    } finally {
      setLoading(false);
    }
  }
  renderTabsBar();
  persistSession();
}

function closeTab(tabId) {
  const idx = openTabs.findIndex((x) => x.id === tabId);
  if (idx === -1) return;
  const wasActive = tabId === activeTabId && mode !== 'explorer';
  openTabs.splice(idx, 1);

  if (wasActive) {
    if (openTabs.length > 0) {
      const next = openTabs[Math.min(idx, openTabs.length - 1)];
      activeTabId = null;
      activateTab(next.id);
      return;
    }
    activeTabId = null;
    switchMode('explorer');
  } else if (tabId === activeTabId) {
    activeTabId = null;
  }
  renderTabsBar();
  persistSession();
}

function cycleNextTab() {
  if (openTabs.length < 2) return;
  const idx = openTabs.findIndex((x) => x.id === activeTabId);
  const next = openTabs[(idx + 1) % openTabs.length];
  activateTab(next.id);
}

function switchMode(newMode) {
  if (mode !== 'explorer' && newMode === 'explorer') {
    saveActiveTabState();
  }
  mode = newMode;
  els.explorerSidebar.classList.toggle('hidden', newMode !== 'explorer');
  els.viewerSidebar.classList.toggle('hidden', newMode === 'explorer');
  els.explorerView.classList.toggle('hidden', newMode !== 'explorer');
  els.pdfView.classList.toggle('hidden', newMode !== 'pdf');
  els.imageView.classList.toggle('hidden', newMode !== 'image');
  els.pdfPageControls.classList.toggle('hidden', newMode !== 'pdf');
  els.pdfHlSep?.classList.toggle('hidden', newMode !== 'pdf');
  els.pdfHlControls?.classList.toggle('hidden', newMode !== 'pdf');
  els.spotlightOverlay?.classList.toggle('hidden', !(overlays.spotlightOn && newMode === 'pdf'));
  if (newMode !== 'explorer') {
    els.letterJumpBar?.classList.add('hidden');
  }
  syncHighlightUI();

  if (newMode === 'explorer') {
    setPureFullscreen(false);
    pdfViewer.close();
    if (currentImageUrl) {
      URL.revokeObjectURL(currentImageUrl);
      currentImageUrl = null;
    }
  }
  renderTabsBar();
  if (overlays.spotlightOn) requestAnimationFrame(() => overlays.renderSpotlight());
}

function setPureFullscreen(enable) {
  pureFullscreen = Boolean(enable);
  document.body.classList.toggle('pure-fullscreen', pureFullscreen);
  els.fsRestoreTab.classList.add('hidden');
  if (overlays.spotlightOn) requestAnimationFrame(() => overlays.renderSpotlight());
  if (pureFullscreen) {
    showToast(t('pureFsToast'));
  }
}

function makeCard({ iconClass, iconText, title, subtitle, barPercent, thumbPath, onClick }) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'wb-card';

  const icon = document.createElement('div');
  icon.className = `card-icon ${iconClass}`;
  icon.textContent = iconText;
  if (thumbPath) {
    icon.dataset.thumbPath = thumbPath;
    const cached = thumbCache.get(thumbPath.toLowerCase());
    if (cached) {
      applyThumbToIcon(icon, cached);
    }
  }

  const titleEl = document.createElement('div');
  titleEl.className = 'card-title';
  titleEl.setAttribute('dir', 'auto');
  titleEl.textContent = title;

  card.appendChild(icon);
  card.appendChild(titleEl);

  if (subtitle) {
    const s = document.createElement('div');
    s.className = 'card-sub';
    s.setAttribute('dir', 'auto');
    s.textContent = subtitle;
    card.appendChild(s);
  }

  if (typeof barPercent === 'number') {
    const bar = document.createElement('div');
    bar.className = 'drive-bar';
    const fill = document.createElement('div');
    fill.className = 'drive-bar-fill';
    fill.style.width = `${Math.max(2, Math.min(100, barPercent))}%`;
    bar.appendChild(fill);
    card.appendChild(bar);
  }

  card.addEventListener('click', onClick);
  return card;
}

function renderBreadcrumbs() {
  els.breadcrumbs.innerHTML = '';
  const homeCrumb = document.createElement('span');
  homeCrumb.className = 'crumb';
  homeCrumb.textContent = t('home');
  homeCrumb.addEventListener('click', () => goHome(true));
  els.breadcrumbs.appendChild(homeCrumb);

  if (!currentPath || !config) {
    els.pinBtn.classList.add('hidden');
    return;
  }

  els.pinBtn.classList.remove('hidden');
  const isPinned = (config.explorer.pinnedFolders || []).some((p) => p.path === currentPath);
  els.pinLabel.textContent = isPinned ? t('pinned') : t('pin');
  const pinIcon = els.pinBtn.querySelector('.btn-icon');
  if (pinIcon) pinIcon.textContent = isPinned ? '★' : '☆';

  const parts = [];
  if (currentPath.startsWith('/')) {
    const trimmed = currentPath.split('/').filter(Boolean);
    parts.push({ label: '/', path: '/' });
    let acc = '';
    for (let i = 0; i < trimmed.length; i++) {
      acc += `/${trimmed[i]}`;
      parts.push({ label: trimmed[i], path: acc });
    }
  } else if (currentPath.startsWith('\\\\')) {
    const trimmed = currentPath.replace(/^\\\\/, '').split('\\').filter(Boolean);
    if (trimmed.length >= 2) {
      let acc = `\\\\${trimmed[0]}\\${trimmed[1]}`;
      parts.push({ label: `\\\\${trimmed[0]}\\${trimmed[1]}`, path: acc });
      for (let i = 2; i < trimmed.length; i++) {
        acc += `\\${trimmed[i]}`;
        parts.push({ label: trimmed[i], path: acc });
      }
    }
  } else {
    const trimmed = currentPath.split('\\').filter(Boolean);
    let acc = '';
    for (let i = 0; i < trimmed.length; i++) {
      acc = i === 0 ? `${trimmed[0]}\\` : `${acc}${acc.endsWith('\\') ? '' : '\\'}${trimmed[i]}`;
      parts.push({ label: trimmed[i], path: acc });
    }
  }

  for (const part of parts) {
    const sep = document.createElement('span');
    sep.className = 'crumb-sep';
    sep.textContent = '›';
    els.breadcrumbs.appendChild(sep);

    const c = document.createElement('span');
    c.className = 'crumb';
    c.setAttribute('dir', 'auto');
    c.textContent = part.label;
    c.addEventListener('click', () => openFolder(part.path, true));
    els.breadcrumbs.appendChild(c);
  }
}

function applyThumbToIcon(iconEl, dataUrl) {
  if (!iconEl || !dataUrl) return;
  iconEl.className = 'card-thumb-wrap';
  iconEl.textContent = '';
  const img = document.createElement('img');
  img.className = 'card-thumb';
  img.src = dataUrl;
  img.alt = '';
  img.draggable = false;
  iconEl.appendChild(img);
}

async function queuePdfThumbnails() {
  const token = ++thumbRunToken;
  const targets = Array.from(els.explorerContent.querySelectorAll('[data-thumb-path]')).slice(0, 24);
  for (const el of targets) {
    if (token !== thumbRunToken || mode !== 'explorer') return;
    const fp = el.dataset.thumbPath;
    if (!fp) continue;
    const key = fp.toLowerCase();
    if (thumbCache.has(key)) {
      applyThumbToIcon(el, thumbCache.get(key));
      continue;
    }
    try {
      const raw = await api.readFileBytes(fp);
      if (token !== thumbRunToken || mode !== 'explorer') return;
      const url = await renderPdfThumbnail(raw, 140);
      if (token !== thumbRunToken || mode !== 'explorer') return;
      if (thumbCache.size >= 80) {
        const firstKey = thumbCache.keys().next().value;
        thumbCache.delete(firstKey);
      }
      thumbCache.set(key, url);
      applyThumbToIcon(el, url);
    } catch {}
  }
}

async function goHome(pushHistory = false) {
  switchMode('explorer');
  thumbRunToken++;
  selectedLetter = null;
  folderEntriesRaw = [];
  els.letterJumpBar?.classList.add('hidden');
  if (pushHistory && currentPath !== null) {
    history.push(currentPath);
    forwardHistory = [];
  }
  currentPath = null;
  parentPath = null;
  renderBreadcrumbs();
  setLoading(true, t('loadingHome'));
  try {
    const data = await api.getHomeData();
    els.explorerContent.innerHTML = '';

    if (data.recentFiles && data.recentFiles.length > 0) {
      const block = createSection(t('recentFiles'));
      for (const r of data.recentFiles) {
        const isWord = r.kind === 'pdf' && r.badge && r.badge !== 'PDF';
        const isImg = r.kind === 'image';
        block.grid.appendChild(makeCard({
          iconClass: isImg ? 'image' : isWord ? 'word' : 'pdf',
          iconText: r.badge || 'PDF',
          title: r.name || r.path.split(/[\\/]/).pop() || r.path,
          subtitle: isWord ? 'Word → PDF' : '',
          thumbPath: !isWord && !isImg ? r.path : '',
          onClick: () => openFile(r.path),
        }));
      }
      els.explorerContent.appendChild(block.el);
    }

    if (data.pinnedFolders && data.pinnedFolders.length > 0) {
      const block = createSection(t('pinnedFolders'));
      for (const f of data.pinnedFolders) {
        block.grid.appendChild(makeCard({
          iconClass: 'folder',
          iconText: '★',
          title: f.name || f.path.split(/[\\/]/).filter(Boolean).pop() || f.path,
          subtitle: f.path,
          onClick: () => openFolder(f.path, true),
        }));
      }
      els.explorerContent.appendChild(block.el);
    }

    const netDrives = (data.drives || []).filter((d) => d.type === 'network');
    const customShares = data.networkShares || [];
    if (netDrives.length > 0 || customShares.length > 0) {
      const block = createSection(t('networkShares'));
      for (const d of netDrives) {
        block.grid.appendChild(makeCard({
          iconClass: 'network',
          iconText: 'NET',
          title: d.label ? `${d.label} (${d.id})` : `Network (${d.id})`,
          subtitle: d.path,
          onClick: () => openFolder(d.path, true),
        }));
      }
      for (const s of customShares) {
        block.grid.appendChild(makeCard({
          iconClass: 'network',
          iconText: 'LAN',
          title: s.name || s.path,
          subtitle: s.path,
          onClick: () => openFolder(s.path, true),
        }));
      }
      els.explorerContent.appendChild(block.el);
    }

    const localDrives = (data.drives || []).filter((d) => d.type !== 'network');
    if (localDrives.length > 0) {
      const block = createSection(t('drivesUsb'));
      for (const d of localDrives) {
        const usedPct = d.size > 0 ? ((d.size - d.freeSpace) / d.size) * 100 : undefined;
        const freeTxt = d.freeSpace > 0 ? `${formatSize(d.freeSpace)} ${t('free')}` : '';
        block.grid.appendChild(makeCard({
          iconClass: d.type === 'usb' ? 'usb' : 'local',
          iconText: d.type === 'usb' ? 'USB' : d.id,
          title: d.label ? `${d.label} (${d.id})` : `${d.type === 'usb' ? 'USB' : 'Disk'} (${d.id})`,
          subtitle: freeTxt,
          barPercent: usedPct,
          onClick: () => openFolder(d.path, true),
        }));
      }
      els.explorerContent.appendChild(block.el);
    }

    if (data.quickFolders && data.quickFolders.length > 0) {
      const block = createSection(t('quickAccess'));
      for (const q of data.quickFolders) {
        block.grid.appendChild(makeCard({
          iconClass: q.icon === 'samples' ? 'pdf' : 'folder',
          iconText: q.icon === 'samples' ? 'PDF' : 'DIR',
          title: q.name,
          subtitle: '',
          onClick: () => openFolder(q.path, true),
        }));
      }
      els.explorerContent.appendChild(block.el);
    }

    els.explorerView.scrollTop = 0;
    queuePdfThumbnails();
  } catch (err) {
    els.explorerContent.innerHTML = `<div class="empty-state">Error: ${err.message}</div>`;
  } finally {
    setLoading(false);
  }
}

function createSection(title) {
  const el = document.createElement('section');
  el.className = 'section-block';
  const h = document.createElement('h2');
  h.className = 'section-title';
  h.textContent = title;
  const grid = document.createElement('div');
  grid.className = 'cards-grid';
  el.appendChild(h);
  el.appendChild(grid);
  return { el, grid };
}

async function openFolder(dirPath, pushHistory = false) {
  if (!dirPath) return goHome(pushHistory);
  switchMode('explorer');
  setLoading(true, t('loadingFolder'));
  try {
    const res = await api.listDir(dirPath);
    if (pushHistory && currentPath !== dirPath) {
      history.push(currentPath);
      forwardHistory = [];
    }
    currentPath = res.path;
    parentPath = res.parentPath;
    renderBreadcrumbs();
    renderFolderEntries(res.entries || []);
    els.explorerView.scrollTop = 0;
    queuePdfThumbnails();
  } catch (err) {
    showToast(`${err.message}`, 3200);
  } finally {
    setLoading(false);
  }
}

function getEntryLetterKey(name) {
  const s = String(name || '').trim();
  if (!s) return '#';
  const ch = s[0];
  if (/[\u0590-\u05FF]/.test(ch)) return ch;
  if (/[A-Za-z]/.test(ch)) return ch.toUpperCase();
  return '#';
}

function renderLetterJumpBar(entries) {
  if (!els.letterJumpBar) return;
  if (!entries || entries.length < 8 || mode !== 'explorer' || !currentPath) {
    els.letterJumpBar.classList.add('hidden');
    els.letterJumpBar.innerHTML = '';
    return;
  }
  const lettersSet = new Set(entries.map((e) => getEntryLetterKey(e.name)));
  if (lettersSet.size < 2) {
    els.letterJumpBar.classList.add('hidden');
    els.letterJumpBar.innerHTML = '';
    return;
  }
  const heb = [];
  const lat = [];
  let hasOther = false;
  for (const k of lettersSet) {
    if (/[\u0590-\u05FF]/.test(k)) heb.push(k);
    else if (/[A-Z]/.test(k)) lat.push(k);
    else hasOther = true;
  }
  heb.sort((a, b) => a.localeCompare(b, 'he'));
  lat.sort();
  const ordered = [...heb, ...lat, ...(hasOther ? ['#'] : [])];

  els.letterJumpBar.innerHTML = '';
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = `letter-btn${selectedLetter === null ? ' active' : ''}`;
  allBtn.textContent = t('allLetters');
  allBtn.addEventListener('click', () => {
    selectedLetter = null;
    renderFolderEntries(folderEntriesRaw, false);
    els.explorerView.scrollTop = 0;
  });
  els.letterJumpBar.appendChild(allBtn);

  for (const k of ordered) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `letter-btn${selectedLetter === k ? ' active' : ''}`;
    b.textContent = k;
    b.addEventListener('click', () => {
      selectedLetter = selectedLetter === k ? null : k;
      renderFolderEntries(folderEntriesRaw, false);
      els.explorerView.scrollTop = 0;
    });
    els.letterJumpBar.appendChild(b);
  }
  els.letterJumpBar.classList.remove('hidden');
}

function renderFolderEntries(entries, resetLetter = true) {
  folderEntriesRaw = entries;
  lastEntries = entries;
  if (resetLetter) selectedLetter = null;

  const baseFiltered = showAllFiles ? entries : entries.filter((e) => e.type === 'folder' || e.type === 'pdf' || e.type === 'word');
  renderLetterJumpBar(baseFiltered);

  const filtered = selectedLetter
    ? baseFiltered.filter((e) => getEntryLetterKey(e.name) === selectedLetter)
    : baseFiltered;
  els.explorerContent.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = showAllFiles ? t('emptyFolder') : t('noDocs');
    els.explorerContent.appendChild(empty);
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'cards-grid';
  for (const entry of filtered) {
    let iconClass = 'other';
    let iconText = (entry.ext || 'FILE').replace('.', '').toUpperCase().slice(0, 4) || 'FILE';
    let sub = formatSize(entry.size);
    if (entry.type === 'folder') {
      iconClass = 'folder';
      iconText = 'DIR';
      sub = t('folder');
    } else if (entry.type === 'pdf') {
      iconClass = 'pdf';
      iconText = 'PDF';
    } else if (entry.type === 'word') {
      iconClass = 'word';
      iconText = (entry.ext || '.DOCX').replace('.', '').toUpperCase().slice(0, 4);
      sub = sub ? `Word → PDF · ${sub}` : 'Word → PDF';
    } else if (entry.type === 'image') {
      iconClass = 'image';
      iconText = 'IMG';
    }
    grid.appendChild(makeCard({
      iconClass,
      iconText,
      title: entry.name,
      subtitle: sub,
      thumbPath: entry.type === 'pdf' ? entry.path : '',
      onClick: () => (entry.type === 'folder' ? openFolder(entry.path, true) : openFile(entry)),
    }));
  }
  els.explorerContent.appendChild(grid);
  queuePdfThumbnails();
}

async function openFile(entryOrPath) {
  const filePath = typeof entryOrPath === 'string' ? entryOrPath : entryOrPath.path;
  const fileName = filePath.split(/[\\/]/).pop() || filePath;
  const ext = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')).toLowerCase() : '';

  // Reuse existing tab if already open
  const existing = openTabs.find((x) => x.filePath === filePath);
  if (existing) {
    await activateTab(existing.id);
    return;
  }

  if (ext === '.pdf') {
    setLoading(true, `${fileName}...`);
    try {
      const raw = await api.readFileBytes(filePath);
      const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      const tab = {
        id: `tab-${nextTabSeq++}`,
        filePath,
        fileName,
        kind: 'pdf',
        badge: 'PDF',
        bytes,
        viewState: null,
      };
      openTabs.push(tab);
      await activateTab(tab.id);
    } catch (err) {
      console.error('openFile PDF error:', err && err.name, err && err.message, err && err.details, err && err.stack);
      showToast(`Failed to open PDF: ${err.message}`, 3500);
    } finally {
      setLoading(false);
    }
    return;
  }

  if (['.docx', '.doc', '.rtf', '.odt'].includes(ext)) {
    setLoading(true, t('convertingWord'));
    try {
      const res = await api.openWordAsPdf(filePath);
      const bytes = res.bytes instanceof Uint8Array ? res.bytes : new Uint8Array(res.bytes);
      const tab = {
        id: `tab-${nextTabSeq++}`,
        filePath,
        fileName,
        kind: 'pdf',
        badge: ext.replace('.', '').toUpperCase().slice(0, 4),
        bytes,
        viewState: null,
      };
      openTabs.push(tab);
      await activateTab(tab.id);
      const eng = res.engine && res.engine !== 'cache' ? ` (${res.engine})` : '';
      showToast((res.cached ? t('openedWordCached') : t('convertedWord')) + eng, 2200);
    } catch (err) {
      console.error('openFile Word error:', err && err.name, err && err.message, err && err.stack);
      showToast(`Word conversion failed: ${err.message}`, 4000);
    } finally {
      setLoading(false);
    }
    return;
  }

  if (['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.svg'].includes(ext)) {
    setLoading(true, `${fileName}...`);
    try {
      const raw = await api.readFileBytes(filePath);
      const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      const mime = ext === '.svg' ? 'image/svg+xml' : `image/${ext === '.jpg' ? 'jpeg' : ext.slice(1)}`;
      const tab = {
        id: `tab-${nextTabSeq++}`,
        filePath,
        fileName,
        kind: 'image',
        badge: 'IMG',
        bytes,
        mime,
        viewState: null,
      };
      openTabs.push(tab);
      await activateTab(tab.id);
    } catch (err) {
      showToast(`Failed to open image: ${err.message}`, 3000);
    } finally {
      setLoading(false);
    }
    return;
  }

  showToast(t('onlySupported'), 2600);
}

function applyImageTransform() {
  const natW = els.imageEl.naturalWidth || 800;
  const natH = els.imageEl.naturalHeight || 600;
  els.imageEl.style.width = `${Math.round(natW * imageZoom)}px`;
  els.imageEl.style.height = `${Math.round(natH * imageZoom)}px`;
  els.imageEl.style.transform = `rotate(${imageRotation}deg)`;
  els.zoomIndicator.textContent = `${Math.round(imageZoom * 100)}%`;
}

function fitImageWidth() {
  const natW = els.imageEl.naturalWidth || 800;
  imageZoom = Math.max(0.2, Math.min(10.0, (els.imageScroll.clientWidth - 40) / natW));
  applyImageTransform();
}

function fitImagePage() {
  const natW = els.imageEl.naturalWidth || 800;
  const natH = els.imageEl.naturalHeight || 600;
  const zw = (els.imageScroll.clientWidth - 40) / natW;
  const zh = (els.imageScroll.clientHeight - 40) / natH;
  imageZoom = Math.max(0.2, Math.min(10.0, Math.min(zw, zh)));
  applyImageTransform();
}

function goBack() {
  if (mode !== 'explorer') {
    switchMode('explorer');
    return;
  }
  if (history.length > 0) {
    forwardHistory.push(currentPath);
    const prev = history.pop();
    if (prev === null) goHome(false);
    else openFolder(prev, false);
  } else if (parentPath) {
    openFolder(parentPath, false);
  } else if (currentPath !== null) {
    goHome(false);
  }
}

function goUp() {
  if (mode !== 'explorer') {
    switchMode('explorer');
    return;
  }
  if (parentPath) openFolder(parentPath, true);
  else if (currentPath !== null) goHome(true);
}

function handleDpadHorizontal(dir) {
  if (mode === 'explorer') {
    if (dir === 'left') {
      goBack();
    } else if (forwardHistory.length > 0) {
      history.push(currentPath);
      const next = forwardHistory.pop();
      if (next === null) goHome(false);
      else openFolder(next, false);
    }
    return;
  }
  const setting = config?.airmouse?.dpadLeftRight || 'smart';
  const scrollEl = mode === 'pdf' ? els.pdfScroll : els.imageScroll;
  const canPanX = scrollEl.scrollWidth > scrollEl.clientWidth + 20;

  if (setting === 'pan' || (setting === 'smart' && canPanX)) {
    const panStep = Number(config?.airmouse?.panStepPx) || 260;
    const dx = dir === 'left' ? -panStep : panStep;
    scrollEl.scrollBy({ left: dx, behavior: 'auto' });
    showToast(dir === 'left' ? `← ${t('panLeft')}` : `${t('panRight')} →`, 800);
  } else if (mode === 'pdf') {
    if (pdfViewer.numPages > 1) {
      pdfViewer.goToPage(pdfViewer.currentPage + (dir === 'left' ? -1 : 1));
      showToast(`${pdfViewer.currentPage} / ${pdfViewer.numPages}`, 900);
    } else {
      showToast(`1 / ${pdfViewer.numPages || 1}`, 700);
    }
  }
}

function openQuickMenu() {
  els.quickMenuGrid.innerHTML = '';
  const items = mode === 'explorer'
    ? [
        { label: `⌂ ${t('home')}`, action: () => goHome(true) },
        { label: `← ${t('back')}`, action: () => goBack() },
        { label: `↑ ${t('up')}`, action: () => goUp() },
        { label: showAllFiles ? t('docsAndPdfs') : t('allFiles'), action: () => toggleFilter() },
        { label: isFrozen ? `❄ ${t('unfreezeScreen')}` : `❄ ${t('freezeScreen')}`, action: () => toggleFreeze() },
        { label: `⬛ ${t('blackScreen')}`, action: () => overlays.setBlackout(!overlays.blackoutOn) },
        { label: `⟳ ${t('refresh')}`, action: () => refreshCurrent() },
        { label: `⚙ ${t('settings')}`, action: () => settingsPanel.open() },
      ]
    : [
        { label: `＋ ${t('zoomIn')}`, action: () => handleAction('zoom-in') },
        { label: `－ ${t('zoomOut')}`, action: () => handleAction('zoom-out') },
        { label: pureFullscreen ? t('exitFs') : `⛶ ${t('pureFs')}`, action: () => setPureFullscreen(!pureFullscreen) },
        { label: t('fitW'), action: () => mode === 'pdf' ? pdfViewer.fitWidth() : fitImageWidth() },
        { label: t('fitP'), action: () => mode === 'pdf' ? pdfViewer.fitPage() : fitImagePage() },
        { label: `↻ ${t('rotate')}`, action: () => handleAction('rotate') },
        ...(mode === 'pdf' ? [
          { label: `🖍 ${pdfViewer.highlightTool === 'text' ? t('highlightOn') : t('highlightOff')}`, action: () => toggleHighlightTool('text') },
          { label: `▭ ${pdfViewer.highlightTool === 'box' ? t('boxOn') : t('boxOff')}`, action: () => toggleHighlightTool('box') },
          { label: `⬭ ${pdfViewer.highlightTool === 'oval' ? t('ovalOn') : t('ovalOff')}`, action: () => toggleHighlightTool('oval') },
          { label: `אָ ${pdfViewer.highlightTool === 'nikkud' ? t('nikkudOn') : t('nikkudOff')}`, action: () => toggleHighlightTool('nikkud') },
          { label: `⌫ ${pdfViewer.highlightTool === 'erase' ? t('eraseOn') : t('eraseOff')}`, action: () => toggleHighlightTool('erase') },
          { label: `↶ ${t('undoHighlight')}`, action: () => handleAction('undo-highlight') },
          { label: `✕ ${t('clearHighlights')}`, action: () => handleAction('clear-highlights') },
          { label: `🔦 ${overlays.spotlightOn ? t('spotlightOn') : t('spotlightOff')}`, action: () => overlays.setSpotlight(!overlays.spotlightOn) },
          ...(overlays.spotlightOn ? [
            { label: overlays.spotlightLocked ? `🧲 ${t('spotFollowAction')}` : `🔒 ${t('spotLockAction')}`, action: () => overlays.setSpotlightLocked(!overlays.spotlightLocked) },
            { label: `↕ ${t('spotlightSize')}`, action: () => overlays.cycleSpotlightSize() },
          ] : []),
          { label: `◐ ${t('inkDarknessMenu')}: ${Number(config?.explorer?.inkDarkness ?? 35)}%`, action: () => cycleInkDarkness() },
        ] : []),
        { label: `🔴 ${overlays.laserOn ? t('laserOn') : t('laserOff')}`, action: () => overlays.setLaser(!overlays.laserOn) },
        { label: isFrozen ? `❄ ${t('unfreezeScreen')}` : `❄ ${t('freezeScreen')}`, action: () => toggleFreeze() },
        { label: `⬛ ${t('blackScreen')}`, action: () => overlays.setBlackout(!overlays.blackoutOn) },
        { label: `← ${t('backToFiles')}`, action: () => switchMode('explorer') },
        ...(openTabs.length > 1 ? [{ label: `⇄ ${t('nextTab')}`, action: () => cycleNextTab() }] : []),
        ...(activeTabId ? [{ label: `× ${t('closeTab')}`, action: () => closeTab(activeTabId) }] : []),
        { label: `⚙ ${t('settings')}`, action: () => settingsPanel.open() },
      ];

  els.quickMenuTitle.textContent = mode === 'explorer' ? t('explorerMenu') : t('viewerMenu');
  for (const item of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'qm-btn';
    b.textContent = item.label;
    b.addEventListener('click', () => {
      closeQuickMenu();
      item.action();
    });
    els.quickMenuGrid.appendChild(b);
  }
  const oldColorRow = document.querySelector('.qm-color-row');
  if (oldColorRow) oldColorRow.remove();
  if (mode === 'pdf') {
    const colorRow = document.createElement('div');
    colorRow.className = 'qm-color-row';
    for (const [key, col] of Object.entries(HIGHLIGHT_COLORS)) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = `hl-swatch${pdfViewer.highlightColor === key ? ' active' : ''}`;
      sw.style.background = col.swatch;
      sw.dataset.hlColor = key;
      sw.addEventListener('click', () => {
        setHighlightColor(key);
        closeQuickMenu();
      });
      colorRow.appendChild(sw);
    }
    const closeBtn = document.getElementById('quick-menu-close');
    closeBtn.parentNode.insertBefore(colorRow, closeBtn);
  }
  els.quickMenuOverlay.classList.remove('hidden');
}

function closeQuickMenu() {
  els.quickMenuOverlay.classList.add('hidden');
}

function toggleFilter() {
  showAllFiles = !showAllFiles;
  els.filterLabel.textContent = showAllFiles ? t('allFiles') : t('docsAndPdfs');
  api.saveConfig({ explorer: { showAllFiles } });
  if (currentPath) renderFolderEntries(lastEntries);
}

function toggleTileSize() {
  const next = config.explorer.tileSize === 'xl' ? 'large' : 'xl';
  config.explorer.tileSize = next;
  applyLanguageAndTheme();
  api.saveConfig({ explorer: { tileSize: next } });
}

function syncHighlightUI() {
  const tool = pdfViewer.highlightTool;
  const colKey = pdfViewer.highlightColor || 'yellow';
  const col = HIGHLIGHT_COLORS[colKey] || HIGHLIGHT_COLORS.yellow;
  document.documentElement.style.setProperty('--hl-cursor-color', col.cursor);
  document.documentElement.style.setProperty('--hl-active-bg', col.swatch);
  document.documentElement.style.setProperty('--hl-active-border', col.fill);
  document.documentElement.style.setProperty('--hl-active-text', col.text);

  const isShape = tool === 'box' || tool === 'oval';
  els.btnHighlight?.classList.toggle('active', tool === 'text');
  els.btnBoxHighlight?.classList.toggle('active', isShape);
  const boxIcon = els.btnBoxHighlight?.querySelector('.btn-icon');
  if (boxIcon) boxIcon.textContent = lastShapeTool === 'oval' ? '⬭' : '▭';
  els.btnNikkud?.classList.toggle('active', tool === 'nikkud');
  els.btnHlErase?.classList.toggle('active', tool === 'erase');
  els.shapeBar?.classList.toggle('hidden', !(mode === 'pdf' && isShape));
  els.btnShapeBox?.classList.toggle('active', tool === 'box');
  els.btnShapeOval?.classList.toggle('active', tool === 'oval');
  els.btnSpotlight?.classList.toggle('active', overlays.spotlightOn);
  els.btnLaser?.classList.toggle('active', overlays.laserOn);
  els.btnBlackout?.classList.toggle('active', overlays.blackoutOn);
  els.hlColorGrid?.querySelectorAll('[data-hl-color]').forEach((sw) => {
    sw.classList.toggle('active', sw.dataset.hlColor === colKey);
  });
  const showNikkud = mode === 'pdf' && tool === 'nikkud';
  els.nikkudBar?.classList.toggle('hidden', !showNikkud);
  if (els.nikkudMarksRow) {
    els.nikkudMarksRow.querySelectorAll('[data-nk-mark]').forEach((b) => {
      b.classList.toggle('active', b.dataset.nkMark === pdfViewer.nikkudMark);
    });
  }
  if (els.nikkudSizeRow) {
    els.nikkudSizeRow.querySelectorAll('[data-nk-size]').forEach((b) => {
      b.classList.toggle('active', b.dataset.nkSize === pdfViewer.nikkudSizeMode);
    });
  }
  if (els.nikkudColorRow) {
    els.nikkudColorRow.querySelectorAll('[data-nk-color]').forEach((b) => {
      b.classList.toggle('active', b.dataset.nkColor === pdfViewer.nikkudColor);
    });
  }
  els.cursor.classList.toggle('highlight-active', mode === 'pdf' && (tool === 'text' || tool === 'box' || tool === 'oval'));
  els.cursor.classList.toggle('cursor-erase', mode === 'pdf' && tool === 'erase');
  els.cursor.classList.toggle('cursor-nikkud', showNikkud);
  if (els.cursorNikkudPreview) {
    els.cursorNikkudPreview.classList.toggle('hidden', !showNikkud);
    if (showNikkud) {
      els.cursorNikkudPreview.innerHTML = nikkudSvgMarkup(
        pdfViewer.nikkudMark,
        NIKKUD_COLORS[pdfViewer.nikkudColor] || NIKKUD_COLORS.black
      );
    }
  }
  els.cursor.classList.toggle('cursor-laser', overlays.laserOn && !(mode === 'pdf' && tool));
  if (overlays.laserOn) {
    clearCursorIdleTimer();
    els.cursor.classList.remove('cursor-idle');
  } else if (!els.cursor.classList.contains('cursor-idle') && !cursorIdleTimer && !cursorButtonDown) {
    scheduleCursorHide();
  }
}

function toggleHighlightTool(tool) {
  const next = pdfViewer.highlightTool === tool ? null : tool;
  if (next && overlays.laserOn) overlays.setLaser(false);
  if (next === 'box' || next === 'oval') lastShapeTool = next;
  pdfViewer.setHighlightTool(next);
  syncHighlightUI();
  if (next === 'text') showToast(t('highlightOnToast'), 1800);
  else if (next === 'box') showToast(t('boxOnToast'), 1800);
  else if (next === 'oval') showToast(t('ovalOnToast'), 1800);
  else if (next === 'nikkud') showToast(t('nikkudOnToast'), 2200);
  else if (next === 'erase') showToast(t('eraseOnToast'), 1800);
  else showToast(t('highlightOffToast'), 1500);
}

function setHighlightColor(colorKey) {
  if (!HIGHLIGHT_COLORS[colorKey]) return;
  pdfViewer.setHighlightColor(colorKey);
  syncHighlightUI();
}

async function toggleFreeze() {
  if (api.setProjectorFrozen) {
    await api.setProjectorFrozen(!isFrozen);
  }
}

async function cycleInkDarkness() {
  const steps = [0, 35, 65, 100];
  const cur = Number(config?.explorer?.inkDarkness ?? 35);
  const next = steps.find((s) => s > cur) ?? 0;
  config = await api.saveConfig({ explorer: { inkDarkness: next } });
  applyInkDarkness(next);
  showToast(`${t('inkDarknessMenu')}: ${next}%`, 1100);
}

function refreshCurrent() {
  if (currentPath) openFolder(currentPath, false);
  else goHome(false);
}

async function handleAction(type, payload = {}) {
  const zoomStep = Number(config?.airmouse?.volumeZoomStep) || 0.15;
  const scrollStep = Number(config?.airmouse?.scrollStepPx) || 260;

  switch (type) {
    case 'home':
      goHome(true);
      break;
    case 'back':
      if (settingsPanel.isOpen()) {
        settingsPanel.close();
        return;
      }
      goBack();
      break;
    case 'dpad-left':
      handleDpadHorizontal('left');
      break;
    case 'dpad-right':
      handleDpadHorizontal('right');
      break;
    case 'zoom-in':
      if (mode === 'pdf') {
        await pdfViewer.zoomBy(zoomStep, payload.fromSidebar ? null : lastCursorPos);
        showToast(`${t('zoomPrefix')}: ${Math.round(pdfViewer.zoom * 100)}%`, 1100);
      } else if (mode === 'image') {
        imageZoom = Math.min(10.0, imageZoom + zoomStep);
        applyImageTransform();
        showToast(`${t('zoomPrefix')}: ${Math.round(imageZoom * 100)}%`, 1100);
      } else {
        toggleTileSize();
        showToast(`${t('iconsPrefix')}: ${config.explorer.tileSize.toUpperCase()}`, 1100);
      }
      break;
    case 'zoom-out':
      if (mode === 'pdf') {
        await pdfViewer.zoomBy(-zoomStep, payload.fromSidebar ? null : lastCursorPos);
        showToast(`${t('zoomPrefix')}: ${Math.round(pdfViewer.zoom * 100)}%`, 1100);
      } else if (mode === 'image') {
        imageZoom = Math.max(0.2, imageZoom - zoomStep);
        applyImageTransform();
        showToast(`${t('zoomPrefix')}: ${Math.round(imageZoom * 100)}%`, 1100);
      } else {
        toggleTileSize();
        showToast(`${t('iconsPrefix')}: ${config.explorer.tileSize.toUpperCase()}`, 1100);
      }
      break;
    case 'scroll-up': {
      const step = payload.source === 'wheel' ? Math.round(scrollStep * Math.max(1, (payload.amount || 120) / 120)) : scrollStep;
      if (settingsPanel.isOpen()) {
        settingsPanel.scrollBy(-step);
        break;
      }
      const el = mode === 'pdf' ? els.pdfScroll : mode === 'image' ? els.imageScroll : els.explorerView;
      el.scrollBy({ top: -step, behavior: 'auto' });
      break;
    }
    case 'scroll-down': {
      const step = payload.source === 'wheel' ? Math.round(scrollStep * Math.max(1, (payload.amount || 120) / 120)) : scrollStep;
      if (settingsPanel.isOpen()) {
        settingsPanel.scrollBy(step);
        break;
      }
      const el = mode === 'pdf' ? els.pdfScroll : mode === 'image' ? els.imageScroll : els.explorerView;
      el.scrollBy({ top: step, behavior: 'auto' });
      break;
    }
    case 'prev-page':
      if (mode === 'pdf') pdfViewer.goToPage(pdfViewer.currentPage - 1);
      break;
    case 'next-page':
      if (mode === 'pdf') pdfViewer.goToPage(pdfViewer.currentPage + 1);
      break;
    case 'rotate':
      if (mode === 'pdf') pdfViewer.rotate90();
      else if (mode === 'image') {
        imageRotation = (imageRotation + 90) % 360;
        applyImageTransform();
      }
      break;
    case 'toggle-fullscreen':
      setPureFullscreen(!pureFullscreen);
      break;
    case 'toggle-highlight':
      if (mode === 'pdf') toggleHighlightTool('text');
      break;
    case 'toggle-box-highlight':
      if (mode === 'pdf') toggleHighlightTool('box');
      break;
    case 'toggle-oval-highlight':
      if (mode === 'pdf') toggleHighlightTool('oval');
      break;
    case 'toggle-nikkud':
      if (mode === 'pdf') toggleHighlightTool('nikkud');
      break;
    case 'toggle-erase-highlight':
      if (mode === 'pdf') toggleHighlightTool('erase');
      break;
    case 'set-highlight-color':
      if (payload.color) setHighlightColor(payload.color);
      break;
    case 'toggle-spotlight':
      overlays.setSpotlight(!overlays.spotlightOn);
      break;
    case 'toggle-spotlight-lock':
      overlays.setSpotlightLocked(!overlays.spotlightLocked);
      break;
    case 'cycle-spotlight-size':
      overlays.cycleSpotlightSize();
      break;
    case 'toggle-laser':
      overlays.setLaser(!overlays.laserOn);
      break;
    case 'toggle-blackout':
      overlays.setBlackout(!overlays.blackoutOn);
      break;
    case 'toggle-freeze':
      toggleFreeze();
      break;
    case 'toggle-crisp-ink':
      cycleInkDarkness();
      break;
    case 'undo-nikkud':
      if (mode === 'pdf') {
        showToast(pdfViewer.undoNikkud() ? t('nikkudUndone') : t('noNikkud'), 1100);
      }
      break;
    case 'undo-highlight':
      if (mode === 'pdf') {
        showToast(pdfViewer.undoHighlight() ? t('highlightUndone') : t('noHighlights'), 1100);
      }
      break;
    case 'clear-highlights':
      if (mode === 'pdf') {
        showToast(pdfViewer.clearHighlights() > 0 ? t('highlightsCleared') : t('noHighlights'), 1200);
      }
      break;
    case 'right-click':
      if (overlays.blackoutOn) {
        overlays.setBlackout(false);
        return;
      }
      if (settingsPanel.isOpen()) {
        settingsPanel.close();
        return;
      }
      if (!els.quickMenuOverlay.classList.contains('hidden')) {
        closeQuickMenu();
        return;
      }
      if (mode === 'explorer') {
        const rc = config?.airmouse?.rightClickExplorer || 'back';
        if (rc === 'menu') openQuickMenu();
        else if (rc === 'fullscreen') setPureFullscreen(!pureFullscreen);
        else goBack();
      } else {
        const rc = config?.airmouse?.rightClickPdf || 'menu';
        if (rc === 'back') switchMode('explorer');
        else if (rc === 'fullscreen') setPureFullscreen(!pureFullscreen);
        else openQuickMenu();
      }
      break;
  }
}

// Sidebar button listeners
document.getElementById('btn-home').addEventListener('click', () => goHome(true));
document.getElementById('btn-back').addEventListener('click', () => goBack());
document.getElementById('btn-up').addEventListener('click', () => goUp());
document.getElementById('btn-filter').addEventListener('click', () => toggleFilter());
document.getElementById('btn-size').addEventListener('click', () => toggleTileSize());
document.getElementById('btn-refresh').addEventListener('click', () => refreshCurrent());
document.getElementById('btn-exp-settings')?.addEventListener('click', () => settingsPanel.open());
document.getElementById('btn-pin').addEventListener('click', async () => {
  if (!currentPath) return;
  const pinned = [...(config.explorer.pinnedFolders || [])];
  const idx = pinned.findIndex((p) => p.path === currentPath);
  if (idx >= 0) {
    pinned.splice(idx, 1);
    showToast(t('unpinnedToast'));
  } else {
    const name = currentPath.split(/[\\/]/).filter(Boolean).pop() || currentPath;
    pinned.push({ name, path: currentPath });
    showToast(t('pinnedToast'));
  }
  config = await api.saveConfig({ explorer: { pinnedFolders: pinned } });
  renderBreadcrumbs();
});

document.getElementById('btn-close-viewer').addEventListener('click', () => switchMode('explorer'));
els.btnNewTab.addEventListener('click', () => switchMode('explorer'));
document.getElementById('btn-prev-page').addEventListener('click', () => pdfViewer.goToPage(pdfViewer.currentPage - 1));
document.getElementById('btn-next-page').addEventListener('click', () => pdfViewer.goToPage(pdfViewer.currentPage + 1));
document.getElementById('btn-zoom-in').addEventListener('click', () => handleAction('zoom-in', { fromSidebar: true }));
document.getElementById('btn-zoom-out').addEventListener('click', () => handleAction('zoom-out', { fromSidebar: true }));
document.getElementById('btn-fit-width').addEventListener('click', () => mode === 'pdf' ? pdfViewer.fitWidth() : fitImageWidth());
document.getElementById('btn-fit-page').addEventListener('click', () => mode === 'pdf' ? pdfViewer.fitPage() : fitImagePage());
document.getElementById('btn-rotate').addEventListener('click', () => handleAction('rotate'));
document.getElementById('btn-pure-fs').addEventListener('click', () => setPureFullscreen(true));
els.btnHighlight?.addEventListener('click', () => toggleHighlightTool('text'));
els.btnBoxHighlight?.addEventListener('click', () => {
  if (pdfViewer.highlightTool === 'box' || pdfViewer.highlightTool === 'oval') {
    toggleHighlightTool(pdfViewer.highlightTool);
  } else {
    toggleHighlightTool(lastShapeTool);
  }
});
els.shapeBar?.addEventListener('pointerdown', (e) => e.stopPropagation());
els.btnShapeBox?.addEventListener('click', (e) => {
  e.stopPropagation();
  lastShapeTool = 'box';
  pdfViewer.setHighlightTool('box');
  syncHighlightUI();
  showToast(t('boxOnToast'), 1800);
});
els.btnShapeOval?.addEventListener('click', (e) => {
  e.stopPropagation();
  lastShapeTool = 'oval';
  pdfViewer.setHighlightTool('oval');
  syncHighlightUI();
  showToast(t('ovalOnToast'), 1800);
});
els.btnShapeClose?.addEventListener('click', (e) => {
  e.stopPropagation();
  pdfViewer.setHighlightTool(null);
  syncHighlightUI();
});
els.btnNikkud?.addEventListener('click', () => toggleHighlightTool('nikkud'));
els.hlColorGrid?.querySelectorAll('[data-hl-color]').forEach((sw) => {
  sw.addEventListener('click', () => setHighlightColor(sw.dataset.hlColor));
});
// Build & wire Floating Nikkud Stamp Bar
if (els.nikkudMarksRow) {
  for (const m of NIKKUD_MARKS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nk-mark-btn';
    b.dataset.nkMark = m.id;
    if (m.id === 'cholam' || m.id === 'shin' || m.id === 'sin') {
      const glyph = document.createElement('span');
      glyph.className = 'nk-glyph';
      glyph.textContent = m.preview;
      b.appendChild(glyph);
    } else {
      const shapeWrap = document.createElement('span');
      shapeWrap.className = 'nk-svg-wrap';
      shapeWrap.innerHTML = nikkudSvgMarkup(m.id, '#ffffff');
      b.appendChild(shapeWrap);
    }
    const name = document.createElement('span');
    name.className = 'nk-name';
    name.textContent = m.name;
    b.appendChild(name);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      pdfViewer.setNikkudMark(m.id);
      syncHighlightUI();
    });
    els.nikkudMarksRow.appendChild(b);
  }
}
els.nikkudBar?.addEventListener('pointerdown', (e) => e.stopPropagation());
els.nikkudSizeRow?.querySelectorAll('[data-nk-size]').forEach((b) => {
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    pdfViewer.setNikkudSizeMode(b.dataset.nkSize);
    syncHighlightUI();
  });
});
els.nikkudColorRow?.querySelectorAll('[data-nk-color]').forEach((b) => {
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    pdfViewer.setNikkudColor(b.dataset.nkColor);
    syncHighlightUI();
  });
});
els.btnNikkudUndo?.addEventListener('click', (e) => {
  e.stopPropagation();
  showToast(pdfViewer.undoNikkud() ? t('nikkudUndone') : t('noNikkud'), 1100);
});
els.btnNikkudClose?.addEventListener('click', (e) => {
  e.stopPropagation();
  pdfViewer.setHighlightTool(null);
  syncHighlightUI();
});
els.btnHlErase?.addEventListener('click', () => toggleHighlightTool('erase'));
document.getElementById('btn-hl-undo')?.addEventListener('click', () => handleAction('undo-highlight'));
document.getElementById('btn-hl-clear')?.addEventListener('click', () => handleAction('clear-highlights'));
els.btnSpotlight?.addEventListener('click', () => overlays.setSpotlight(!overlays.spotlightOn));
els.btnLaser?.addEventListener('click', () => overlays.setLaser(!overlays.laserOn));
els.btnBlackout?.addEventListener('click', () => overlays.setBlackout(!overlays.blackoutOn));
document.getElementById('btn-view-settings')?.addEventListener('click', () => settingsPanel.open());
els.blackoutOverlay?.addEventListener('click', () => overlays.setBlackout(false));
els.pdfView?.addEventListener('mousemove', (e) => {
  lastCursorPos = { x: e.clientX, y: e.clientY };
  if (overlays.spotlightOn) overlays.updateSpotlightPos(e.clientY);
});
els.pdfView?.addEventListener('pointerdown', (e) => {
  if (e.button === 0 && overlays.spotlightOn && !overlays.spotlightLocked && !pdfViewer.highlightTool) {
    e.stopPropagation();
    e.preventDefault();
    overlays.setSpotlightLocked(true);
  }
}, true);
document.getElementById('btn-exp-scroll-up').addEventListener('click', () => handleAction('scroll-up'));
document.getElementById('btn-exp-scroll-down').addEventListener('click', () => handleAction('scroll-down'));
document.getElementById('btn-view-scroll-up').addEventListener('click', () => handleAction('scroll-up'));
document.getElementById('btn-view-scroll-down').addEventListener('click', () => handleAction('scroll-down'));
els.fsRestoreTab.addEventListener('click', () => setPureFullscreen(false));
document.getElementById('quick-menu-close').addEventListener('click', closeQuickMenu);
window.addEventListener('contextmenu', (e) => e.preventDefault());

// Virtual AirMouse cursor updates (coalesced per animation frame)
const CURSOR_IDLE_MS = 2500;
let cursorIdleTimer = null;
let cursorButtonDown = false;
let pendingCursor = null;
let cursorRaf = 0;

function clearCursorIdleTimer() {
  if (cursorIdleTimer) {
    clearTimeout(cursorIdleTimer);
    cursorIdleTimer = null;
  }
}

function scheduleCursorHide() {
  clearCursorIdleTimer();
  if (overlays.laserOn || cursorButtonDown) {
    els.cursor.classList.remove('cursor-idle');
    return;
  }
  cursorIdleTimer = setTimeout(() => {
    cursorIdleTimer = null;
    if (!overlays.laserOn && !cursorButtonDown) {
      els.cursor.classList.add('cursor-idle');
    }
  }, CURSOR_IDLE_MS);
}

function showCursorActivity() {
  els.cursor.classList.remove('cursor-idle');
  scheduleCursorHide();
}

api.onCursor(({ x, y }) => {
  lastCursorPos = { x, y };
  showCursorActivity();
  // Move cursor immediately on IPC receipt to avoid 1 extra OSR frame of rAF delay
  els.cursor.style.transform = `translate(${x}px, ${y}px)`;
  pendingCursor = { x, y };
  if (cursorRaf) return;
  cursorRaf = requestAnimationFrame(() => {
    cursorRaf = 0;
    if (!pendingCursor) return;
    const { x: cx, y: cy } = pendingCursor;
    pendingCursor = null;
    if (overlays.spotlightOn) overlays.updateSpotlightPos(cy);
    if (overlays.laserOn) overlays.pushLaserTrail(cx, cy);
    if (pureFullscreen) {
      const winW = window.innerWidth || 1280;
      if (cx >= winW - 22) els.fsRestoreTab.classList.remove('hidden');
      else if (cx < winW - 110) els.fsRestoreTab.classList.add('hidden');
    }
  });
});

api.onCursorClick(({ down }) => {
  cursorButtonDown = Boolean(down);
  els.cursor.classList.toggle('clicking', cursorButtonDown);
  showCursorActivity();
});

api.onAirmouseAction((msg) => {
  handleAction(msg.type, msg);
});

api.onWhiteboardConfig((next) => {
  const langChanged = next?.ui?.language !== config?.ui?.language;
  const filterChanged = next?.explorer?.showAllFiles !== config?.explorer?.showAllFiles;
  config = next;
  applyLanguageAndTheme();
  if ((langChanged || filterChanged) && mode === 'explorer') {
    if (currentPath) renderFolderEntries(lastEntries, false);
    else goHome(false);
  }
  if (settingsPanel.isOpen()) settingsPanel.render();
});

if (api.onWhiteboardProjectorStatus) {
  api.onWhiteboardProjectorStatus((st) => {
    settingsPanel.setProjectorStatus(st);
  });
}

if (api.onWhiteboardFreezeState) {
  api.onWhiteboardFreezeState((frozen) => {
    isFrozen = Boolean(frozen);
    els.freezePill?.classList.toggle('hidden', !isFrozen);
  });
}

if (api.onWordCacheCleared) {
  api.onWordCacheCleared(() => {
    for (const tab of openTabs) {
      if (isWordTab(tab)) tab.needsWordReload = true;
    }
    const active = openTabs.find((x) => x.id === activeTabId);
    if (active && isWordTab(active) && mode === 'pdf') {
      saveActiveTabState();
      activateTab(active.id);
    }
  });
}

// Smoke test hook
window.__wbTest = {
  openFolder: (p) => openFolder(p, true),
  openFile: (p) => openFile(p),
  action: (type, payload) => handleAction(type, payload),
  setZoom: (z) => pdfViewer.setZoom(z),
  getTabs: () => openTabs.map((x) => ({ id: x.id, fileName: x.fileName, filePath: x.filePath, active: x.id === activeTabId })),
  activateTab: (id) => activateTab(id),
  closeTab: (id) => closeTab(id),
  setLang: (lang) => {
    config.ui = { ...(config.ui || {}), language: lang };
    applyLanguageAndTheme();
  },
  openSettings: (tab) => settingsPanel.open(tab),
  closeSettings: () => settingsPanel.close(),
  isSettingsOpen: () => settingsPanel.isOpen(),
  getState: () => ({
    mode,
    currentPath,
    pureFullscreen,
    lang: getLang(),
    spotlightOn: overlays.spotlightOn,
    spotlightLocked: overlays.spotlightLocked,
    spotlightRect: overlays.getSpotlightRect(),
    laserOn: overlays.laserOn,
    cursorHidden: els.cursor.classList.contains('cursor-idle'),
    blackoutOn: overlays.blackoutOn,
    frozen: isFrozen,
    letterJumpCount: els.letterJumpBar ? els.letterJumpBar.querySelectorAll('.letter-btn').length : 0,
    homeBtnText: document.getElementById('btn-home').textContent.trim(),
    ...pdfViewer.getState({ includePixels: true }),
  }),
};

async function restoreLastSession() {
  const sess = config?.session;
  if (!sess || !Array.isArray(sess.tabs) || sess.tabs.length === 0) return false;
  restoringSession = true;
  let restoredAny = false;
  try {
    for (const st of sess.tabs) {
      if (!st || !st.filePath) continue;
      try {
        const chk = await api.validatePath(st.filePath);
        if (!chk || !chk.isFile) continue;
        await openFile(st.filePath);
        const tab = openTabs.find((x) => x.filePath.toLowerCase() === st.filePath.toLowerCase());
        if (tab && st.viewState) {
          tab.viewState = { ...(tab.viewState || {}), ...st.viewState };
        }
        restoredAny = true;
      } catch {}
    }
    if (restoredAny && sess.activeFilePath) {
      const target = openTabs.find((x) => x.filePath.toLowerCase() === sess.activeFilePath.toLowerCase());
      if (target) await activateTab(target.id);
    } else if (restoredAny) {
      switchMode('explorer');
    }
  } finally {
    restoringSession = false;
  }
  return restoredAny;
}

async function init() {
  config = await api.getConfig();
  if (api.getProjectorFrozen) {
    isFrozen = Boolean(await api.getProjectorFrozen());
    els.freezePill?.classList.toggle('hidden', !isFrozen);
  }
  applyLanguageAndTheme();
  scheduleCursorHide();
  await goHome(false);
  const isSmoke = api.isSmokeTest ? await api.isSmokeTest() : false;
  if (!isSmoke && config?.explorer?.restoreSession !== false) {
    await restoreLastSession();
  }
}

init();
