'use strict';

const api = window.classroomAPI;

let config = null;
let devices = [];
let capturingFs = false;
let capturingWake = false;
let hasUpdateAvailable = false;
let isFrozen = false;
const t = (key) => window.dafT(config?.ui?.language === 'he' ? 'he' : 'en', key);

const els = {
  headerDot: document.getElementById('header-dot'),
  headerStatus: document.getElementById('header-status'),
  appVersion: document.getElementById('app-version'),
  isoState: document.getElementById('iso-state'),
  previewImg: document.getElementById('preview-img'),
  previewPlaceholder: document.getElementById('preview-placeholder'),
  previewMeta: document.getElementById('preview-meta'),
  projHost: document.getElementById('proj-host'),
  projRes: document.getElementById('proj-res'),
  projQuality: document.getElementById('proj-quality'),
  projQVal: document.getElementById('proj-q-val'),
  projAuto: document.getElementById('proj-autoconnect'),
  projInkDarkness: document.getElementById('proj-ink-darkness'),
  projInkVal: document.getElementById('proj-ink-val'),
  projPjlinkPass: document.getElementById('proj-pjlink-pass'),
  pjlinkStatus: document.getElementById('pjlink-status'),
  pjlinkMsg: document.getElementById('pjlink-msg'),
  btnPjOn: document.getElementById('btn-pj-on'),
  btnPjOff: document.getElementById('btn-pj-off'),
  btnPjNet: document.getElementById('btn-pj-net'),
  btnPjBlank: document.getElementById('btn-pj-blank'),
  btnPjStatus: document.getElementById('btn-pj-status'),
  btnPjWeb: document.getElementById('btn-pj-web'),
  stFrames: document.getElementById('st-frames'),
  stReqs: document.getElementById('st-reqs'),
  stRecon: document.getElementById('st-recon'),
  stFps: document.getElementById('st-fps'),
  projLogs: document.getElementById('proj-logs'),
  btnCopyLog: document.getElementById('btn-copy-log'),
  amIsolate: document.getElementById('am-isolate'),
  amDevice: document.getElementById('am-device'),
  amSens: document.getElementById('am-sens'),
  amSensVal: document.getElementById('am-sens-val'),
  amZoom: document.getElementById('am-zoom'),
  amZoomVal: document.getElementById('am-zoom-val'),
  amScroll: document.getElementById('am-scroll'),
  amScrollVal: document.getElementById('am-scroll-val'),
  amPan: document.getElementById('am-pan'),
  amPanVal: document.getElementById('am-pan-val'),
  amRcExp: document.getElementById('am-rc-exp'),
  amRcPdf: document.getElementById('am-rc-pdf'),
  amDpad: document.getElementById('am-dpad'),
  amSwapLr: document.getElementById('am-swap-lr'),
  amExtra: document.getElementById('am-extra'),
  amFsBadge: document.getElementById('am-fs-badge'),
  btnCaptureFs: document.getElementById('btn-capture-fs'),
  amWakeEnabled: document.getElementById('am-wake-enabled'),
  amWakeGesture: document.getElementById('am-wake-gesture'),
  amWakeBadge: document.getElementById('am-wake-badge'),
  btnCaptureWake: document.getElementById('btn-capture-wake'),
  btnResetWake: document.getElementById('btn-reset-wake'),
  amEventLog: document.getElementById('am-event-log'),
  uiLang: document.getElementById('ui-lang'),
  btnLangToggle: document.getElementById('btn-lang-toggle'),
  expTheme: document.getElementById('exp-theme'),
  expTile: document.getElementById('exp-tile'),
  expWordEngine: document.getElementById('exp-word-engine'),
  expLoPath: document.getElementById('exp-lo-path'),
  wordEnginesStatus: document.getElementById('word-engines-status'),
  expShowAll: document.getElementById('exp-show-all'),
  netName: document.getElementById('net-name'),
  netPath: document.getElementById('net-path'),
  netMsg: document.getElementById('net-msg'),
  sharesList: document.getElementById('shares-list'),
  pinnedList: document.getElementById('pinned-list'),
  sysStartup: document.getElementById('sys-startup'),
  expRestoreSession: document.getElementById('exp-restore-session'),
  btnCtrlFreeze: document.getElementById('btn-ctrl-freeze'),
  btnLockPc: document.getElementById('btn-lock-pc'),
  sysPreventSleep: document.getElementById('sys-prevent-sleep'),
  sysPinLockEnabled: document.getElementById('sys-pin-lock-enabled'),
  sysPinCode: document.getElementById('sys-pin-code'),
  pinCodeRow: document.getElementById('pin-code-row'),
  btnSavePin: document.getElementById('btn-save-pin'),
  updRepo: document.getElementById('upd-repo'),
  updAuto: document.getElementById('upd-auto'),
  updStatus: document.getElementById('upd-status'),
  btnHeaderUpdate: document.getElementById('btn-header-update'),
  btnCheckUpd: document.getElementById('btn-check-upd'),
  btnInstallUpd: document.getElementById('btn-install-upd'),
};

// Tab switching
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// Whiteboard toolbar shortcuts
document.querySelectorAll('[data-wb]').forEach((btn) => {
  btn.addEventListener('click', () => {
    api.sendWhiteboardAction({ type: btn.dataset.wb });
  });
});

// Preview mouse interaction (lets normal PC mouse control preview cleanly)
function mapPreviewCoords(e) {
  const rect = els.previewImg.getBoundingClientRect();
  const w = config?.projector?.width || 1280;
  const h = config?.projector?.height || 800;
  const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
  const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
  return { x: Math.round(rx * (w - 1)), y: Math.round(ry * (h - 1)) };
}

let lastMoveSentAt = 0;
let lastSentX = -1;
let lastSentY = -1;
let pendingPreviewMove = null;
let previewMoveTimer = null;

function flushPreviewMove() {
  if (previewMoveTimer) {
    clearTimeout(previewMoveTimer);
    previewMoveTimer = null;
  }
  if (!pendingPreviewMove) return;
  const { x, y } = pendingPreviewMove;
  pendingPreviewMove = null;
  if (x === lastSentX && y === lastSentY) return;
  lastSentX = x;
  lastSentY = y;
  lastMoveSentAt = performance.now();
  api.sendPreviewInput({ type: 'mouseMove', x, y });
}

els.previewImg.addEventListener('mousemove', (e) => {
  const { x, y } = mapPreviewCoords(e);
  if (x === lastSentX && y === lastSentY && !pendingPreviewMove) return;
  pendingPreviewMove = { x, y };
  const elapsed = performance.now() - lastMoveSentAt;
  if (elapsed >= 33) {
    flushPreviewMove();
  } else if (!previewMoveTimer) {
    previewMoveTimer = setTimeout(flushPreviewMove, Math.max(4, Math.ceil(33 - elapsed)));
  }
});
els.previewImg.addEventListener('mousedown', (e) => {
  if (previewMoveTimer) {
    clearTimeout(previewMoveTimer);
    previewMoveTimer = null;
  }
  pendingPreviewMove = null;
  const { x, y } = mapPreviewCoords(e);
  lastSentX = x;
  lastSentY = y;
  lastMoveSentAt = performance.now();
  const button = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left';
  api.sendPreviewInput({ type: 'mouseDown', x, y, button });
});
els.previewImg.addEventListener('mouseup', (e) => {
  if (previewMoveTimer) {
    clearTimeout(previewMoveTimer);
    previewMoveTimer = null;
  }
  pendingPreviewMove = null;
  const { x, y } = mapPreviewCoords(e);
  lastSentX = x;
  lastSentY = y;
  lastMoveSentAt = performance.now();
  const button = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left';
  api.sendPreviewInput({ type: 'mouseUp', x, y, button });
});
els.previewImg.addEventListener('contextmenu', (e) => e.preventDefault());
els.previewImg.addEventListener('wheel', (e) => {
  e.preventDefault();
  const { x, y } = mapPreviewCoords(e);
  api.sendPreviewInput({ type: 'mouseWheel', x, y, deltaY: -Math.sign(e.deltaY) * 120 });
}, { passive: false });

function applyLanguage() {
  const lang = config?.ui?.language === 'he' ? 'he' : 'en';
  document.documentElement.lang = lang;
  document.body.classList.toggle('lang-he', lang === 'he');
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  if (hasUpdateAvailable && els.btnHeaderUpdate) {
    els.btnHeaderUpdate.textContent = t('updateBadgeBtn');
  }
  if (els.btnLangToggle) els.btnLangToggle.textContent = t('langToggle');
  if (els.uiLang) els.uiLang.value = lang;
  if (els.projPjlinkPass) els.projPjlinkPass.placeholder = t('pjPassPlaceholder');
}

function renderConfig() {
  if (!config) return;
  applyLanguage();
  els.projHost.value = config.projector.host || '10.0.0.211';
  els.projRes.value = `${config.projector.width}x${config.projector.height}`;
  els.projQuality.value = String(config.projector.jpegQuality || 85);
  els.projQVal.textContent = String(config.projector.jpegQuality || 85);
  els.projAuto.checked = config.projector.autoConnect !== false;
  if (els.projPjlinkPass) els.projPjlinkPass.value = config.projector.pjlinkPassword || '';
  const ink = Math.max(0, Math.min(100, Number(config.explorer?.inkDarkness ?? 35)));
  if (els.projInkDarkness) els.projInkDarkness.value = String(ink);
  if (els.projInkVal) els.projInkVal.textContent = `${ink}%`;

  els.amIsolate.checked = Boolean(config.airmouse.isolate);
  els.isoState.textContent = config.airmouse.isolate ? t('isoOn') : t('isoOff');
  els.amSens.value = String(config.airmouse.sensitivity || 1.35);
  els.amSensVal.textContent = Number(config.airmouse.sensitivity || 1.35).toFixed(2);
  const zPct = Math.round((config.airmouse.volumeZoomStep || 0.15) * 100);
  els.amZoom.value = String(zPct);
  els.amZoomVal.textContent = `${zPct}%`;
  const scPx = Number(config.airmouse.scrollStepPx) || 260;
  els.amScroll.value = String(scPx);
  els.amScrollVal.textContent = `${scPx} px`;
  const panPx = Number(config.airmouse.panStepPx) || 260;
  els.amPan.value = String(panPx);
  els.amPanVal.textContent = `${panPx} px`;
  els.amRcExp.value = config.airmouse.rightClickExplorer || 'back';
  els.amRcPdf.value = config.airmouse.rightClickPdf || 'menu';
  els.amDpad.value = config.airmouse.dpadLeftRight || 'smart';
  els.amSwapLr.checked = Boolean(config.airmouse.swapLeftRight);
  els.amExtra.value = config.airmouse.extraButtonAction || 'back';
  if (Number(config.airmouse.fullscreenConsumerUsage) > 0) {
    els.amFsBadge.textContent = `Fullscreen: HID Usage 0x${Number(config.airmouse.fullscreenConsumerUsage).toString(16).toUpperCase()}`;
  } else {
    const fsVk = Number(config.airmouse.fullscreenVKey) || 116;
    els.amFsBadge.textContent = (fsVk === 116 || fsVk === 27)
      ? `Fullscreen Key: Shift+F5 / Esc (VK ${fsVk})`
      : `Fullscreen Key: VK ${fsVk}`;
  }
  if (els.amWakeEnabled) els.amWakeEnabled.checked = config.airmouse.wakeProjectorEnabled !== false;
  if (els.amWakeGesture) els.amWakeGesture.value = config.airmouse.wakeGesture || 'both';
  if (els.amWakeBadge) {
    if (Number(config.airmouse.wakeConsumerUsage) > 0) {
      els.amWakeBadge.textContent = `Wake: HID 0x${Number(config.airmouse.wakeConsumerUsage).toString(16).toUpperCase()}`;
    } else if (Number(config.airmouse.wakeVKey) > 0) {
      els.amWakeBadge.textContent = `Wake Key: VK ${config.airmouse.wakeVKey}`;
    } else if (config.airmouse.wakeButton) {
      els.amWakeBadge.textContent = `Wake Button: ${config.airmouse.wakeButton}`;
    } else {
      els.amWakeBadge.textContent = t('amWakeAnyBadge');
    }
  }

  els.expTheme.value = config.explorer.theme || 'dark';
  els.expTile.value = config.explorer.tileSize || 'large';
  els.expWordEngine.value = config.explorer.wordEngine || 'auto';
  els.expLoPath.value = config.explorer.libreOfficePath || '';
  els.expShowAll.checked = config.explorer.showAllFiles !== false;
  if (els.expRestoreSession) els.expRestoreSession.checked = config.explorer?.restoreSession !== false;
  if (els.sysPreventSleep) els.sysPreventSleep.checked = config.system?.preventSleep !== false;
  const pinOn = config.system?.pinLockEnabled !== false;
  if (els.sysPinLockEnabled) els.sysPinLockEnabled.checked = pinOn;
  if (els.sysPinCode) els.sysPinCode.value = config.system?.pinCode || '1234';
  els.btnLockPc?.classList.toggle('hidden', !pinOn);
  els.pinCodeRow?.classList.toggle('hidden', !pinOn);
  els.updRepo.value = config.updater?.repo || 'a025803922-lgtm/daf-al-haluach';
  els.updAuto.checked = config.updater?.autoCheck !== false;

  renderDeviceSelect();
  renderFolderLists();
}

function renderDeviceSelect() {
  const unique = new Map();
  for (const d of devices) {
    if (!unique.has(d.vidPid)) unique.set(d.vidPid, new Set());
    unique.get(d.vidPid).add(d.kind);
  }
  const current = config?.airmouse?.vidPid || '';
  els.amDevice.innerHTML = '';
  if (current && !unique.has(current)) {
    const opt = document.createElement('option');
    opt.value = current;
    opt.textContent = `${current} (saved)`;
    els.amDevice.appendChild(opt);
  }
  for (const [vp, kinds] of unique.entries()) {
    const opt = document.createElement('option');
    opt.value = vp;
    opt.textContent = `${vp} (${Array.from(kinds).join(' + ')})`;
    if (vp === current) opt.selected = true;
    els.amDevice.appendChild(opt);
  }
}

function renderFolderLists() {
  const shares = config?.explorer?.networkShares || [];
  els.sharesList.innerHTML = shares.length === 0 ? '<div class="small-muted">No custom network shares added yet.</div>' : '';
  shares.forEach((s, idx) => {
    const item = document.createElement('div');
    item.className = 'list-item';
    item.innerHTML = `<div><strong>${escapeHtml(s.name)}</strong><div class="item-path">${escapeHtml(s.path)}</div></div>`;
    const del = document.createElement('button');
    del.className = 'ctrl-btn';
    del.textContent = t('remove');
    del.addEventListener('click', async () => {
      const next = shares.filter((_, i) => i !== idx);
      config = await api.saveConfig({ explorer: { networkShares: next } });
      renderFolderLists();
    });
    item.appendChild(del);
    els.sharesList.appendChild(item);
  });

  const pinned = config?.explorer?.pinnedFolders || [];
  els.pinnedList.innerHTML = pinned.length === 0 ? '<div class="small-muted">No pinned folders yet.</div>' : '';
  pinned.forEach((p, idx) => {
    const item = document.createElement('div');
    item.className = 'list-item';
    item.innerHTML = `<div><strong>${escapeHtml(p.name)}</strong><div class="item-path">${escapeHtml(p.path)}</div></div>`;
    const del = document.createElement('button');
    del.className = 'ctrl-btn';
    del.textContent = t('unpin');
    del.addEventListener('click', async () => {
      const next = pinned.filter((_, i) => i !== idx);
      config = await api.saveConfig({ explorer: { pinnedFolders: next } });
      renderFolderLists();
    });
    item.appendChild(del);
    els.pinnedList.appendChild(item);
  });
}

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

let lastLogsText = '';
function renderProjectorStatus(st) {
  if (!st) return;
  els.headerDot.className = `brand-dot ${st.status}`;
  els.headerStatus.textContent = st.message || st.status;
  els.stFrames.textContent = String(st.stats?.frames ?? 0);
  els.stReqs.textContent = String(st.stats?.reqs ?? 0);
  els.stRecon.textContent = String(st.stats?.reconnects ?? 0);
  els.stFps.textContent = String(st.stats?.fps ?? 0);
  const qPart = st.stats?.lastJpegQuality ? ` · Q${st.stats.lastJpegQuality} (${Math.round((st.stats.lastJpegBytes || 0) / 1024)} KB)` : '';
  const inkVal = Number(config?.explorer?.inkDarkness ?? 35);
  const inkPart = inkVal > 0 ? ` · Ink ${inkVal}%` : '';
  const baseMeta = `${st.width || 1280}×${st.height || 800}${qPart}${inkPart} · ${st.stats?.fps ?? 0} FPS`;
  els.previewMeta.textContent = isFrozen ? `${baseMeta} · ${t('frozenBadge')}` : baseMeta;
  if (Array.isArray(st.logs)) {
    const nextText = st.logs.slice(-25).join('\n');
    if (nextText !== lastLogsText) {
      lastLogsText = nextText;
      els.projLogs.textContent = nextText;
      els.projLogs.scrollTop = els.projLogs.scrollHeight;
    }
  }
}

// Header controls
els.btnLangToggle.addEventListener('click', async () => {
  const next = config?.ui?.language === 'he' ? 'en' : 'he';
  config = await api.saveConfig({ ui: { language: next } });
});
els.uiLang.addEventListener('change', async () => {
  config = await api.saveConfig({ ui: { language: els.uiLang.value } });
});
document.getElementById('btn-toggle-iso').addEventListener('click', () => api.toggleAirMouseIsolation());
document.getElementById('btn-reconnect').addEventListener('click', () => api.reconnectProjector());
document.getElementById('btn-exit').addEventListener('click', () => api.exitApp());

// Projector controls
els.projQuality.addEventListener('input', () => { els.projQVal.textContent = els.projQuality.value; });
els.projQuality.addEventListener('change', async () => {
  config = await api.saveConfig({ projector: { jpegQuality: Number(els.projQuality.value) } });
});
els.projAuto.addEventListener('change', async () => {
  config = await api.saveConfig({ projector: { autoConnect: els.projAuto.checked } });
});
els.projInkDarkness?.addEventListener('input', () => {
  if (els.projInkVal) els.projInkVal.textContent = `${els.projInkDarkness.value}%`;
});
els.projInkDarkness?.addEventListener('change', async () => {
  config = await api.saveConfig({ explorer: { inkDarkness: Number(els.projInkDarkness.value) } });
});
els.projRes.addEventListener('change', async () => {
  const [w, h] = els.projRes.value.split('x').map(Number);
  config = await api.saveConfig({ projector: { width: w, height: h } });
});
document.getElementById('btn-save-proj').addEventListener('click', async () => {
  const [w, h] = els.projRes.value.split('x').map(Number);
  config = await api.saveConfig({
    projector: {
      host: els.projHost.value.trim(),
      width: w,
      height: h,
      jpegQuality: Number(els.projQuality.value),
      autoConnect: els.projAuto.checked,
      pjlinkPassword: els.projPjlinkPass ? els.projPjlinkPass.value : '',
    },
  });
});
document.getElementById('btn-stop-proj').addEventListener('click', () => api.stopProjector());
document.getElementById('btn-start-proj').addEventListener('click', () => api.startProjector());

// Projector Remote (PJLink & Web Page)
let pjOffConfirmTimer = null;
let pjOffArmed = false;

function resetPjOffBtn() {
  pjOffArmed = false;
  if (pjOffConfirmTimer) {
    clearTimeout(pjOffConfirmTimer);
    pjOffConfirmTimer = null;
  }
  const span = els.btnPjOff?.querySelector('[data-i18n="pjPowerOff"]');
  if (span) span.textContent = t('pjPowerOff');
}

function getPjlinkCreds() {
  return {
    host: els.projHost.value.trim(),
    password: els.projPjlinkPass ? els.projPjlinkPass.value : '',
  };
}

function formatPjlinkStatus(res) {
  const stateMap = {
    on: t('pjStateOn'),
    standby: t('pjStateStandby'),
    cooling: t('pjStateCooling'),
    warming: t('pjStateWarming'),
  };
  const parts = [stateMap[res.powerState] || res.powerState || 'OK'];
  if (typeof res.lampHours === 'number') {
    parts.push(`${res.lampHours.toLocaleString()} ${t('pjHours')}`);
  }
  if (res.inputLabel) {
    parts.push(res.inputLabel);
  }
  return parts.join(' · ');
}

els.projPjlinkPass?.addEventListener('change', async () => {
  config = await api.saveConfig({ projector: { pjlinkPassword: els.projPjlinkPass.value } });
});

els.btnPjWeb?.addEventListener('click', async () => {
  const res = await api.openProjectorWebPage(els.projHost.value.trim());
  if (els.pjlinkMsg) {
    els.pjlinkMsg.textContent = res.ok ? res.url : `Error: ${res.error}`;
  }
});

els.btnPjStatus?.addEventListener('click', async () => {
  if (els.pjlinkMsg) els.pjlinkMsg.textContent = t('pjChecking');
  const res = await api.pjlinkStatus(getPjlinkCreds());
  if (res.ok) {
    if (els.pjlinkStatus) els.pjlinkStatus.textContent = formatPjlinkStatus(res);
    if (els.pjlinkMsg) els.pjlinkMsg.textContent = '';
  } else {
    if (els.pjlinkStatus) els.pjlinkStatus.textContent = '—';
    if (els.pjlinkMsg) els.pjlinkMsg.textContent = res.error || 'Error';
  }
});

els.btnPjOn?.addEventListener('click', async () => {
  resetPjOffBtn();
  if (els.pjlinkMsg) els.pjlinkMsg.textContent = t('pjChecking');
  const res = await api.pjlinkPower({ ...getPjlinkCreds(), on: true });
  if (res.ok) {
    if (els.pjlinkMsg) els.pjlinkMsg.textContent = t('pjPowerOnSent');
    if (els.pjlinkStatus) els.pjlinkStatus.textContent = t('pjStateWarming');
  } else if (els.pjlinkMsg) {
    els.pjlinkMsg.textContent = res.error || 'Error';
  }
});

els.btnPjOff?.addEventListener('click', async () => {
  if (!pjOffArmed) {
    pjOffArmed = true;
    const span = els.btnPjOff.querySelector('[data-i18n="pjPowerOff"]');
    if (span) span.textContent = t('pjPowerOffConfirm');
    pjOffConfirmTimer = setTimeout(resetPjOffBtn, 3000);
    return;
  }
  resetPjOffBtn();
  if (els.pjlinkMsg) els.pjlinkMsg.textContent = t('pjChecking');
  const res = await api.pjlinkPower({ ...getPjlinkCreds(), on: false });
  if (res.ok) {
    if (els.pjlinkMsg) els.pjlinkMsg.textContent = t('pjPowerOffSent');
    if (els.pjlinkStatus) els.pjlinkStatus.textContent = t('pjStateCooling');
  } else if (els.pjlinkMsg) {
    els.pjlinkMsg.textContent = res.error || 'Error';
  }
});

els.btnPjNet?.addEventListener('click', async () => {
  if (els.pjlinkMsg) els.pjlinkMsg.textContent = t('pjChecking');
  const res = await api.pjlinkInput({ ...getPjlinkCreds(), code: '51' });
  if (els.pjlinkMsg) {
    els.pjlinkMsg.textContent = res.ok ? t('pjInputSent') : (res.error || 'Error');
  }
});

els.btnPjBlank?.addEventListener('click', async () => {
  if (els.pjlinkMsg) els.pjlinkMsg.textContent = t('pjChecking');
  const res = await api.pjlinkBlank(getPjlinkCreds());
  if (els.pjlinkMsg) {
    els.pjlinkMsg.textContent = res.ok ? (res.muted ? t('pjBlankOn') : t('pjBlankOff')) : (res.error || 'Error');
  }
});

// AirMouse controls (auto-save on change so whiteboard updates immediately)
els.amSens.addEventListener('input', () => { els.amSensVal.textContent = Number(els.amSens.value).toFixed(2); });
els.amSens.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { sensitivity: Number(els.amSens.value) } });
});
els.amZoom.addEventListener('input', () => { els.amZoomVal.textContent = `${els.amZoom.value}%`; });
els.amZoom.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { volumeZoomStep: Number(els.amZoom.value) / 100 } });
});
els.amScroll.addEventListener('input', () => { els.amScrollVal.textContent = `${els.amScroll.value} px`; });
els.amScroll.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { scrollStepPx: Number(els.amScroll.value) } });
});
els.amPan.addEventListener('input', () => { els.amPanVal.textContent = `${els.amPan.value} px`; });
els.amPan.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { panStepPx: Number(els.amPan.value) } });
});
document.getElementById('btn-refresh-dev').addEventListener('click', () => api.refreshAirMouseDevices());

document.getElementById('btn-save-am').addEventListener('click', async () => {
  config = await api.saveConfig({
    airmouse: {
      vidPid: els.amDevice.value,
      isolate: els.amIsolate.checked,
      sensitivity: Number(els.amSens.value),
      volumeZoomStep: Number(els.amZoom.value) / 100,
      scrollStepPx: Number(els.amScroll.value),
      panStepPx: Number(els.amPan.value),
      rightClickExplorer: els.amRcExp.value,
      rightClickPdf: els.amRcPdf.value,
      dpadLeftRight: els.amDpad.value,
      swapLeftRight: els.amSwapLr.checked,
      extraButtonAction: els.amExtra.value,
      wakeProjectorEnabled: els.amWakeEnabled ? els.amWakeEnabled.checked : true,
      wakeGesture: els.amWakeGesture ? els.amWakeGesture.value : 'both',
    },
  });
});

els.amRcExp.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { rightClickExplorer: els.amRcExp.value } });
});
els.amRcPdf.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { rightClickPdf: els.amRcPdf.value } });
});
els.amDpad.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { dpadLeftRight: els.amDpad.value } });
});
els.amSwapLr.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { swapLeftRight: els.amSwapLr.checked } });
});
els.amExtra.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { extraButtonAction: els.amExtra.value } });
});

els.amIsolate.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { isolate: els.amIsolate.checked } });
});

els.amWakeEnabled?.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { wakeProjectorEnabled: els.amWakeEnabled.checked } });
});
els.amWakeGesture?.addEventListener('change', async () => {
  config = await api.saveConfig({ airmouse: { wakeGesture: els.amWakeGesture.value } });
});

els.btnCaptureFs.addEventListener('click', async () => {
  capturingFs = !capturingFs;
  if (capturingFs) {
    capturingWake = false;
    if (els.btnCaptureWake) els.btnCaptureWake.textContent = t('amWakeCaptureBtn');
  }
  await api.setAirMouseCaptureMode(capturingFs || capturingWake);
  els.btnCaptureFs.textContent = capturingFs ? 'Press AirMouse Button Now... (Cancel)' : 'Capture Fullscreen Button';
});

els.btnCaptureWake?.addEventListener('click', async () => {
  capturingWake = !capturingWake;
  if (capturingWake) {
    capturingFs = false;
    els.btnCaptureFs.textContent = 'Capture Fullscreen Button';
  }
  await api.setAirMouseCaptureMode(capturingFs || capturingWake);
  els.btnCaptureWake.textContent = capturingWake ? t('amWakeCapturePrompt') : t('amWakeCaptureBtn');
});

els.btnResetWake?.addEventListener('click', async () => {
  capturingWake = false;
  if (els.btnCaptureWake) els.btnCaptureWake.textContent = t('amWakeCaptureBtn');
  await api.setAirMouseCaptureMode(capturingFs);
  config = await api.saveConfig({ airmouse: { wakeButton: '', wakeVKey: 0, wakeConsumerUsage: 0 } });
});

// Folders & Network controls
els.expTheme.addEventListener('change', async () => {
  config = await api.saveConfig({ explorer: { theme: els.expTheme.value } });
});
els.expTile.addEventListener('change', async () => {
  config = await api.saveConfig({ explorer: { tileSize: els.expTile.value } });
});
async function refreshWordEngineStatus() {
  if (!els.wordEnginesStatus || !api.detectWordEngines) return;
  try {
    const info = await api.detectWordEngines();
    const lo = info.hasLibreOffice ? t('statusInstalled') : t('statusNotFound');
    const wd = info.hasWord ? t('statusInstalled') : t('statusNotFound');
    els.wordEnginesStatus.textContent = `LibreOffice: ${lo}  ·  Word: ${wd}  ·  Built-in: ${t('statusReady')}`;
  } catch {}
}

els.expWordEngine.addEventListener('change', async () => {
  config = await api.saveConfig({ explorer: { wordEngine: els.expWordEngine.value } });
  refreshWordEngineStatus();
});
els.expLoPath.addEventListener('change', async () => {
  config = await api.saveConfig({ explorer: { libreOfficePath: els.expLoPath.value.trim() } });
  refreshWordEngineStatus();
});
document.getElementById('btn-browse-lo').addEventListener('click', async () => {
  const exe = await api.browseExe();
  if (!exe) return;
  els.expLoPath.value = exe;
  config = await api.saveConfig({ explorer: { libreOfficePath: exe } });
  refreshWordEngineStatus();
});
document.getElementById('btn-clear-word-cache').addEventListener('click', async () => {
  const res = await api.clearWordCache();
  els.netMsg.textContent = res.ok ? t('cacheCleared') : `Error: ${res.error}`;
});
els.expShowAll.addEventListener('change', async () => {
  config = await api.saveConfig({ explorer: { showAllFiles: els.expShowAll.checked } });
});

document.getElementById('btn-add-net').addEventListener('click', async () => {
  const name = els.netName.value.trim();
  const target = els.netPath.value.trim();
  els.netMsg.textContent = 'Testing network folder...';
  const res = await api.validatePath(target);
  if (!res.ok) {
    els.netMsg.textContent = `Could not access folder: ${res.error}`;
    return;
  }
  const shares = [...(config.explorer.networkShares || [])];
  shares.push({ name: name || target, path: res.path });
  config = await api.saveConfig({ explorer: { networkShares: shares } });
  els.netName.value = '';
  els.netPath.value = '';
  els.netMsg.textContent = 'Added network folder!';
  renderFolderLists();
});

document.getElementById('btn-add-local').addEventListener('click', async () => {
  const folder = await api.browseFolder();
  if (!folder) return;
  const pinned = [...(config.explorer.pinnedFolders || [])];
  if (!pinned.some((p) => p.path === folder)) {
    pinned.push({ name: folder.split(/[\\/]/).filter(Boolean).pop() || folder, path: folder });
    config = await api.saveConfig({ explorer: { pinnedFolders: pinned } });
    renderFolderLists();
  }
});

els.sysStartup.addEventListener('change', async () => {
  const res = await api.setStartup(els.sysStartup.checked);
  if (!res.ok) {
    els.sysStartup.checked = !els.sysStartup.checked;
    els.netMsg.textContent = `Startup toggle failed: ${res.error}`;
  }
});

// GitHub Online Updater controls
function renderUpdateStatus(res) {
  if (!res) return;
  if (!res.ok) {
    els.updStatus.textContent = `${t('updateError')}: ${res.error}`;
    return;
  }
  if (res.updateAvailable) {
    hasUpdateAvailable = true;
    els.btnHeaderUpdate.textContent = t('updateBadgeBtn');
    els.btnHeaderUpdate.classList.add('ctrl-btn-primary');
    els.btnHeaderUpdate.classList.remove('ctrl-btn-lang');
    els.updStatus.textContent = `${t('updateFound')} (${res.shortSha}) — ${res.message || ''}`;
  } else {
    hasUpdateAvailable = false;
    els.btnHeaderUpdate.textContent = t('updatesBtn');
    els.btnHeaderUpdate.classList.remove('ctrl-btn-primary');
    els.btnHeaderUpdate.classList.add('ctrl-btn-lang');
    els.updStatus.textContent = `${t('upToDate')} (${res.shortSha})`;
  }
}

els.updRepo.addEventListener('change', async () => {
  config = await api.saveConfig({ updater: { repo: els.updRepo.value.trim() } });
});
els.updAuto.addEventListener('change', async () => {
  config = await api.saveConfig({ updater: { autoCheck: els.updAuto.checked } });
});
els.btnHeaderUpdate.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((tb) => tb.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  document.querySelector('[data-tab="folders"]').classList.add('active');
  document.getElementById('tab-folders').classList.add('active');
  document.getElementById('updates-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
els.btnCheckUpd.addEventListener('click', async () => {
  const repo = els.updRepo.value.trim();
  config = await api.saveConfig({ updater: { repo } });
  els.updStatus.textContent = t('checkingUpdate');
  const res = await api.checkForUpdates(repo);
  renderUpdateStatus(res);
});
els.btnInstallUpd.addEventListener('click', async () => {
  const repo = els.updRepo.value.trim();
  els.btnInstallUpd.disabled = true;
  els.updStatus.textContent = t('downloadingUpdate');
  const res = await api.installUpdate(repo);
  if (!res.ok) {
    els.btnInstallUpd.disabled = false;
    els.updStatus.textContent = `${t('updateError')}: ${res.error}`;
  } else {
    els.updStatus.textContent = `${t('restartingUpdate')} (${res.shortSha || ''}, ${res.copiedCount || 0} files)...`;
  }
});

if (api.onUpdateStatus) {
  api.onUpdateStatus((res) => renderUpdateStatus(res));
}

// Events
let activePreviewUrl = null;
let pendingPreviewUrl = null;

api.onPreviewFrame((payload) => {
  if (!payload) return;
  els.previewPlaceholder.style.display = 'none';
  if (typeof payload === 'string') {
    if (pendingPreviewUrl) {
      URL.revokeObjectURL(pendingPreviewUrl);
      pendingPreviewUrl = null;
    }
    if (activePreviewUrl) {
      URL.revokeObjectURL(activePreviewUrl);
      activePreviewUrl = null;
    }
    els.previewImg.src = `data:image/jpeg;base64,${payload}`;
    return;
  }
  const url = URL.createObjectURL(new Blob([payload], { type: 'image/jpeg' }));
  if (pendingPreviewUrl) {
    URL.revokeObjectURL(pendingPreviewUrl);
  }
  pendingPreviewUrl = url;
  const finish = () => {
    if (activePreviewUrl && activePreviewUrl !== url) {
      URL.revokeObjectURL(activePreviewUrl);
    }
    activePreviewUrl = url;
    if (pendingPreviewUrl === url) pendingPreviewUrl = null;
  };
  els.previewImg.onload = finish;
  els.previewImg.onerror = finish;
  els.previewImg.src = url;
});

api.onProjectorStatus((st) => renderProjectorStatus(st));
api.onProjectorLog((line) => {
  const lines = (els.projLogs.textContent ? els.projLogs.textContent.split('\n') : []);
  lines.push(line);
  els.projLogs.textContent = lines.slice(-25).join('\n');
  els.projLogs.scrollTop = els.projLogs.scrollHeight;
});

els.btnCopyLog?.addEventListener('click', async () => {
  const text = els.projLogs.textContent || '';
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch {}
    ta.remove();
  }
  els.btnCopyLog.textContent = t('copiedLogBtn');
  setTimeout(() => {
    els.btnCopyLog.textContent = t('copyLogBtn');
  }, 1500);
});

api.onDevices((list) => {
  devices = list || [];
  renderDeviceSelect();
});

api.onControlConfig((next) => {
  config = next;
  renderConfig();
});

const evLines = [];
api.onAirMouseEvent(async (ev) => {
  const detail = ev.label || ev.name || ev.button || ev.vidPid || '';
  const codeTxt = ev.vkey
    ? `(VK ${ev.vkey})`
    : ev.usage
      ? `(HID 0x${Number(ev.usage).toString(16).toUpperCase()}${ev.rawHex ? ' raw=' + ev.rawHex : ''})`
      : (ev.delta !== undefined ? `(delta=${ev.delta})` : '');
  const line = `[${new Date().toLocaleTimeString()}] ${ev.event}: ${detail} ${codeTxt} ${ev.fromAirMouse ? '[AirMouse]' : ''}`;
  evLines.push(line);
  if (evLines.length > 20) evLines.shift();
  els.amEventLog.textContent = evLines.join('\n');
  els.amEventLog.scrollTop = els.amEventLog.scrollHeight;

  const MODIFIER_VKS = new Set([16, 17, 18, 91, 92, 160, 161, 162, 163, 164, 165]);

  if (capturingWake) {
    if (ev.event === 'key' && ev.vkey && !MODIFIER_VKS.has(Number(ev.vkey))) {
      capturingWake = false;
      await api.setAirMouseCaptureMode(false);
      if (els.btnCaptureWake) els.btnCaptureWake.textContent = t('amWakeCaptureBtn');
      config = await api.saveConfig({ airmouse: { wakeVKey: ev.vkey, wakeButton: '', wakeConsumerUsage: 0 } });
      return;
    }
    if (ev.event === 'consumer' && ev.usage) {
      capturingWake = false;
      await api.setAirMouseCaptureMode(false);
      if (els.btnCaptureWake) els.btnCaptureWake.textContent = t('amWakeCaptureBtn');
      config = await api.saveConfig({ airmouse: { wakeConsumerUsage: ev.usage, wakeButton: '', wakeVKey: 0 } });
      return;
    }
    if (ev.event === 'button' && ev.button) {
      capturingWake = false;
      await api.setAirMouseCaptureMode(false);
      if (els.btnCaptureWake) els.btnCaptureWake.textContent = t('amWakeCaptureBtn');
      config = await api.saveConfig({ airmouse: { wakeButton: ev.button, wakeVKey: 0, wakeConsumerUsage: 0 } });
      return;
    }
  }

  if (capturingFs && ev.event === 'key' && ev.vkey && !MODIFIER_VKS.has(Number(ev.vkey))) {
    capturingFs = false;
    await api.setAirMouseCaptureMode(false);
    els.btnCaptureFs.textContent = 'Capture Fullscreen Button';
    config = await api.saveConfig({ airmouse: { fullscreenVKey: ev.vkey, fullscreenConsumerUsage: 0 } });
    const fsVk = Number(ev.vkey);
    els.amFsBadge.textContent = (fsVk === 116 || fsVk === 27)
      ? `Fullscreen Key: Shift+F5 / Esc (VK ${fsVk})`
      : `Fullscreen Key: ${ev.label} (VK ${fsVk})`;
  } else if (capturingFs && ev.event === 'consumer' && ev.usage) {
    capturingFs = false;
    await api.setAirMouseCaptureMode(false);
    els.btnCaptureFs.textContent = 'Capture Fullscreen Button';
    config = await api.saveConfig({ airmouse: { fullscreenConsumerUsage: ev.usage, fullscreenVKey: 0 } });
    els.amFsBadge.textContent = `Fullscreen: ${ev.name} (0x${Number(ev.usage).toString(16).toUpperCase()})`;
  }
});

function renderFreezeUI(frozen) {
  isFrozen = Boolean(frozen);
  if (els.btnCtrlFreeze) {
    els.btnCtrlFreeze.classList.toggle('ctrl-btn-primary', isFrozen);
  }
  if (els.previewMeta) {
    const base = els.previewMeta.textContent.replace(/\s*·\s*❄.*$/, '');
    els.previewMeta.textContent = isFrozen ? `${base} · ${t('frozenBadge')}` : base;
  }
}

els.btnCtrlFreeze?.addEventListener('click', async () => {
  if (api.setProjectorFrozen) {
    const next = await api.setProjectorFrozen(!isFrozen);
    renderFreezeUI(next);
  }
});

if (api.onFreezeState) {
  api.onFreezeState((frozen) => renderFreezeUI(frozen));
}

els.expRestoreSession?.addEventListener('change', async () => {
  config = await api.saveConfig({ explorer: { restoreSession: els.expRestoreSession.checked } });
});

els.btnLockPc?.addEventListener('click', () => {
  if (api.lockPcScreen) api.lockPcScreen();
});

els.sysPreventSleep?.addEventListener('change', async () => {
  config = await api.saveConfig({ system: { preventSleep: els.sysPreventSleep.checked } });
});

els.sysPinLockEnabled?.addEventListener('change', async () => {
  config = await api.saveConfig({ system: { pinLockEnabled: els.sysPinLockEnabled.checked } });
});

async function savePinCode() {
  const pin = (els.sysPinCode?.value || '').trim();
  if (!pin) return;
  config = await api.saveConfig({ system: { pinCode: pin } });
  if (els.btnSavePin) {
    els.btnSavePin.textContent = t('pinSavedBtn');
    setTimeout(() => { els.btnSavePin.textContent = t('savePinBtn'); }, 1400);
  }
}

els.btnSavePin?.addEventListener('click', savePinCode);
els.sysPinCode?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') savePinCode();
});

async function init() {
  config = await api.getConfig();
  const ver = api.getAppVersion ? await api.getAppVersion() : '';
  if (ver && els.appVersion) els.appVersion.textContent = `v${ver}`;
  devices = await api.getAirMouseDevices();
  els.sysStartup.checked = await api.getStartupStatus();
  if (api.getProjectorFrozen) {
    renderFreezeUI(await api.getProjectorFrozen());
  }
  renderConfig();
  refreshWordEngineStatus();
  renderProjectorStatus(await api.getProjectorStatus());
  setInterval(async () => {
    renderProjectorStatus(await api.getProjectorStatus());
  }, 1500);
}

init();
