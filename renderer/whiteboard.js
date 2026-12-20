import { PdfViewer, HIGHLIGHT_COLORS } from './pdf-viewer.js';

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
  hlColorGrid: document.getElementById('hl-color-grid'),
  pageIndicator: document.getElementById('page-indicator'),
  zoomIndicator: document.getElementById('zoom-indicator'),
  fsRestoreTab: document.getElementById('fs-restore-tab'),
  quickMenuOverlay: document.getElementById('quick-menu-overlay'),
  quickMenuTitle: document.getElementById('quick-menu-title'),
  quickMenuGrid: document.getElementById('quick-menu-grid'),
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

function getLang() {
  return config?.ui?.language === 'he' ? 'he' : 'en';
}

const pdfViewer = new PdfViewer(els.pdfScroll, els.pdfPages, {
  onChange: (st) => {
    els.pageIndicator.textContent = `${st.currentPage} / ${st.numPages || 1}`;
    els.zoomIndicator.textContent = `${Math.round(st.zoom * 100)}%`;
  },
});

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

function applyLanguageAndTheme() {
  if (!config) return;
  const lang = getLang();
  document.documentElement.lang = lang;
  document.body.classList.toggle('lang-he', lang === 'he');
  document.body.classList.toggle('theme-light', config.explorer.theme === 'light');
  document.body.classList.toggle('theme-dark', config.explorer.theme !== 'light');
  document.body.classList.toggle('tile-xl', config.explorer.tileSize === 'xl');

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
      await pdfViewer.open(tab.filePath, tab.bytes, tab.viewState);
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
}

function setPureFullscreen(enable) {
  pureFullscreen = Boolean(enable);
  document.body.classList.toggle('pure-fullscreen', pureFullscreen);
  els.fsRestoreTab.classList.add('hidden');
  if (pureFullscreen) {
    showToast(t('pureFsToast'));
  }
}

function makeCard({ iconClass, iconText, title, subtitle, barPercent, onClick }) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'wb-card';

  const icon = document.createElement('div');
  icon.className = `card-icon ${iconClass}`;
  icon.textContent = iconText;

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
  if (currentPath.startsWith('\\\\')) {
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

async function goHome(pushHistory = false) {
  switchMode('explorer');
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

    if (data.pinnedFolders && data.pinnedFolders.length > 0) {
      const block = createSection(t('pinnedFolders'));
      for (const f of data.pinnedFolders) {
        block.grid.appendChild(makeCard({
          iconClass: 'folder',
          iconText: '★',
          title: f.name || f.path.split('\\').filter(Boolean).pop() || f.path,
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
  } catch (err) {
    showToast(`${err.message}`, 3200);
  } finally {
    setLoading(false);
  }
}

function renderFolderEntries(entries) {
  lastEntries = entries;
  const filtered = showAllFiles ? entries : entries.filter((e) => e.type === 'folder' || e.type === 'pdf' || e.type === 'word');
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
      onClick: () => (entry.type === 'folder' ? openFolder(entry.path, true) : openFile(entry)),
    }));
  }
  els.explorerContent.appendChild(grid);
}

async function openFile(entryOrPath) {
  const filePath = typeof entryOrPath === 'string' ? entryOrPath : entryOrPath.path;
  const fileName = filePath.split('\\').pop() || filePath;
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
        { label: config.explorer.tileSize === 'xl' ? t('large') : t('xl'), action: () => toggleTileSize() },
        { label: `⟳ ${t('refresh')}`, action: () => refreshCurrent() },
      ]
    : [
        { label: `＋ ${t('zoomIn')}`, action: () => handleAction('zoom-in') },
        { label: `－ ${t('zoomOut')}`, action: () => handleAction('zoom-out') },
        { label: pureFullscreen ? t('exitFs') : `⛶ ${t('pureFs')}`, action: () => setPureFullscreen(!pureFullscreen) },
        { label: t('fitW'), action: () => mode === 'pdf' ? pdfViewer.fitWidth() : fitImageWidth() },
        { label: t('fitP'), action: () => mode === 'pdf' ? pdfViewer.fitPage() : fitImagePage() },
        { label: `↻ ${t('rotate')}`, action: () => handleAction('rotate') },
        { label: `‹ ${t('prevPage')}`, action: () => mode === 'pdf' && pdfViewer.goToPage(pdfViewer.currentPage - 1) },
        { label: `› ${t('nextPage')}`, action: () => mode === 'pdf' && pdfViewer.goToPage(pdfViewer.currentPage + 1) },
        { label: `← ${t('backToFiles')}`, action: () => switchMode('explorer') },
        { label: `＋ ${t('newTab')}`, action: () => switchMode('explorer') },
        ...(openTabs.length > 1 ? [{ label: `⇄ ${t('nextTab')}`, action: () => cycleNextTab() }] : []),
        ...(mode === 'pdf' ? [
          { label: `🖍 ${pdfViewer.highlightTool === 'text' ? t('highlightOn') : t('highlightOff')}`, action: () => toggleHighlightTool('text') },
          { label: `▭ ${pdfViewer.highlightTool === 'box' ? t('boxOn') : t('boxOff')}`, action: () => toggleHighlightTool('box') },
          { label: `↶ ${t('undoHighlight')}`, action: () => handleAction('undo-highlight') },
          { label: `✕ ${t('clearHighlights')}`, action: () => handleAction('clear-highlights') },
        ] : []),
        ...(activeTabId ? [{ label: `× ${t('closeTab')}`, action: () => closeTab(activeTabId) }] : []),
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

  els.btnHighlight?.classList.toggle('active', tool === 'text');
  els.btnBoxHighlight?.classList.toggle('active', tool === 'box');
  els.hlColorGrid?.querySelectorAll('[data-hl-color]').forEach((sw) => {
    sw.classList.toggle('active', sw.dataset.hlColor === colKey);
  });
  els.cursor.classList.toggle('highlight-active', mode === 'pdf' && Boolean(tool));
}

function toggleHighlightTool(tool) {
  const next = pdfViewer.highlightTool === tool ? null : tool;
  pdfViewer.setHighlightTool(next);
  syncHighlightUI();
  if (next === 'text') showToast(t('highlightOnToast'), 1800);
  else if (next === 'box') showToast(t('boxOnToast'), 1800);
  else showToast(t('highlightOffToast'), 1500);
}

function setHighlightColor(colorKey) {
  if (!HIGHLIGHT_COLORS[colorKey]) return;
  pdfViewer.setHighlightColor(colorKey);
  syncHighlightUI();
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
        await pdfViewer.zoomBy(zoomStep);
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
        await pdfViewer.zoomBy(-zoomStep);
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
      const el = mode === 'pdf' ? els.pdfScroll : mode === 'image' ? els.imageScroll : els.explorerView;
      const step = payload.source === 'wheel' ? Math.round(scrollStep * Math.max(1, (payload.amount || 120) / 120)) : scrollStep;
      el.scrollBy({ top: -step, behavior: 'auto' });
      break;
    }
    case 'scroll-down': {
      const el = mode === 'pdf' ? els.pdfScroll : mode === 'image' ? els.imageScroll : els.explorerView;
      const step = payload.source === 'wheel' ? Math.round(scrollStep * Math.max(1, (payload.amount || 120) / 120)) : scrollStep;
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
    case 'set-highlight-color':
      if (payload.color) setHighlightColor(payload.color);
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
document.getElementById('btn-pin').addEventListener('click', async () => {
  if (!currentPath) return;
  const pinned = [...(config.explorer.pinnedFolders || [])];
  const idx = pinned.findIndex((p) => p.path === currentPath);
  if (idx >= 0) {
    pinned.splice(idx, 1);
    showToast(t('unpinnedToast'));
  } else {
    const name = currentPath.split('\\').filter(Boolean).pop() || currentPath;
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
document.getElementById('btn-zoom-in').addEventListener('click', () => handleAction('zoom-in'));
document.getElementById('btn-zoom-out').addEventListener('click', () => handleAction('zoom-out'));
document.getElementById('btn-fit-width').addEventListener('click', () => mode === 'pdf' ? pdfViewer.fitWidth() : fitImageWidth());
document.getElementById('btn-fit-page').addEventListener('click', () => mode === 'pdf' ? pdfViewer.fitPage() : fitImagePage());
document.getElementById('btn-rotate').addEventListener('click', () => handleAction('rotate'));
document.getElementById('btn-pure-fs').addEventListener('click', () => setPureFullscreen(true));
els.btnHighlight?.addEventListener('click', () => toggleHighlightTool('text'));
els.btnBoxHighlight?.addEventListener('click', () => toggleHighlightTool('box'));
els.hlColorGrid?.querySelectorAll('[data-hl-color]').forEach((sw) => {
  sw.addEventListener('click', () => setHighlightColor(sw.dataset.hlColor));
});
document.getElementById('btn-hl-undo')?.addEventListener('click', () => handleAction('undo-highlight'));
document.getElementById('btn-hl-clear')?.addEventListener('click', () => handleAction('clear-highlights'));
document.getElementById('btn-exp-scroll-up').addEventListener('click', () => handleAction('scroll-up'));
document.getElementById('btn-exp-scroll-down').addEventListener('click', () => handleAction('scroll-down'));
document.getElementById('btn-view-scroll-up').addEventListener('click', () => handleAction('scroll-up'));
document.getElementById('btn-view-scroll-down').addEventListener('click', () => handleAction('scroll-down'));
els.fsRestoreTab.addEventListener('click', () => setPureFullscreen(false));
document.getElementById('quick-menu-close').addEventListener('click', closeQuickMenu);
window.addEventListener('contextmenu', (e) => e.preventDefault());

// Virtual AirMouse cursor updates
api.onCursor(({ x, y }) => {
  els.cursor.style.transform = `translate(${x}px, ${y}px)`;
  if (pureFullscreen) {
    const winW = window.innerWidth || 1280;
    if (x >= winW - 22) els.fsRestoreTab.classList.remove('hidden');
    else if (x < winW - 110) els.fsRestoreTab.classList.add('hidden');
  }
});

api.onCursorClick(({ down }) => {
  els.cursor.classList.toggle('clicking', Boolean(down));
});

api.onAirmouseAction((msg) => {
  handleAction(msg.type, msg);
});

api.onWhiteboardConfig((next) => {
  const langChanged = next?.ui?.language !== config?.ui?.language;
  config = next;
  applyLanguageAndTheme();
  if (langChanged && mode === 'explorer') {
    if (currentPath) renderFolderEntries(lastEntries);
    else goHome(false);
  }
});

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
  getState: () => ({
    mode,
    currentPath,
    pureFullscreen,
    lang: getLang(),
    homeBtnText: document.getElementById('btn-home').textContent.trim(),
    ...pdfViewer.getState(),
  }),
};

async function init() {
  config = await api.getConfig();
  applyLanguageAndTheme();
  await goHome(false);
}

init();
