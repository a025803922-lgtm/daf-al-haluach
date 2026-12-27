// On-Whiteboard AirMouse-friendly Settings Panel overlay.
export function createSettingsPanel({
  overlay,
  cardEl,
  tabsEl,
  bodyEl,
  titleEl,
  versionEl,
  closeBtn,
  api,
  t,
  getConfig,
  applyConfig,
  showToast,
  toggleFreeze,
  isFrozen,
}) {
  let activeTab = 'display';
  let projectorStatus = null;
  let pjOffArmed = false;
  let pjOffTimer = null;

  function isOpen() {
    return overlay && !overlay.classList.contains('hidden');
  }

  function close() {
    overlay?.classList.add('hidden');
  }

  async function savePatch(patch) {
    const updated = await api.saveConfig(patch);
    applyConfig(updated);
    render();
  }

  function setProjectorStatus(st) {
    projectorStatus = st || null;
    if (isOpen() && activeTab === 'system') {
      render();
    }
  }

  function addPillsRow(label, options, currentVal, onSelect) {
    const row = document.createElement('div');
    row.className = 'ws-row';
    const lbl = document.createElement('div');
    lbl.className = 'ws-label';
    lbl.textContent = label;
    const pills = document.createElement('div');
    pills.className = 'ws-pills';
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ws-pill' + (opt.value === currentVal ? ' active' : '');
      if (opt.accent) btn.classList.add('ws-pill-accent');
      if (opt.id) btn.id = opt.id;
      btn.textContent = opt.label;
      btn.addEventListener('click', () => onSelect(opt.value));
      pills.appendChild(btn);
    }
    row.appendChild(lbl);
    row.appendChild(pills);
    bodyEl.appendChild(row);
  }

  function addToggleRow(label, boolVal, onToggle) {
    addPillsRow(
      label,
      [
        { value: true, label: t('wsOn') },
        { value: false, label: t('wsOff') },
      ],
      Boolean(boolVal),
      (val) => onToggle(Boolean(val))
    );
  }

  function addStepperRow(label, valueText, onDec, onInc) {
    const row = document.createElement('div');
    row.className = 'ws-row';
    const lbl = document.createElement('div');
    lbl.className = 'ws-label';
    lbl.textContent = label;
    const stepper = document.createElement('div');
    stepper.className = 'ws-stepper';

    const dec = document.createElement('button');
    dec.type = 'button';
    dec.className = 'ws-step-btn';
    dec.textContent = '−';
    dec.addEventListener('click', onDec);

    const val = document.createElement('div');
    val.className = 'ws-step-val';
    val.textContent = valueText;

    const inc = document.createElement('button');
    inc.type = 'button';
    inc.className = 'ws-step-btn';
    inc.textContent = '+';
    inc.addEventListener('click', onInc);

    stepper.appendChild(dec);
    stepper.appendChild(val);
    stepper.appendChild(inc);
    row.appendChild(lbl);
    row.appendChild(stepper);
    bodyEl.appendChild(row);
  }

  function renderTabs() {
    tabsEl.innerHTML = '';
    const tabs = [
      { id: 'display', label: t('wsTabDisplay') },
      { id: 'airmouse', label: t('wsTabAirMouse') },
      { id: 'system', label: t('wsTabSystem') },
    ];
    for (const tab of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ws-tab-btn' + (activeTab === tab.id ? ' active' : '');
      btn.dataset.wsTab = tab.id;
      btn.textContent = tab.label;
      btn.addEventListener('click', () => {
        activeTab = tab.id;
        render();
      });
      tabsEl.appendChild(btn);
    }
  }

  function render() {
    const cfg = getConfig();
    if (!cfg || !bodyEl || !tabsEl) return;
    const lang = cfg.ui?.language === 'he' ? 'he' : 'en';
    if (cardEl) cardEl.setAttribute('dir', lang === 'he' ? 'rtl' : 'ltr');
    if (titleEl) titleEl.textContent = t('wbSettingsTitle');
    if (closeBtn) closeBtn.textContent = t('closeSettings');

    renderTabs();
    bodyEl.innerHTML = '';

    if (activeTab === 'display') {
      addPillsRow(
        t('langLabel'),
        [
          { value: 'en', label: 'English' },
          { value: 'he', label: 'עברית' },
        ],
        lang,
        (val) => savePatch({ ui: { language: val } })
      );

      addPillsRow(
        t('themeLabel'),
        [
          { value: 'dark', label: t('wsDark'), id: 'ws-theme-dark' },
          { value: 'light', label: t('wsLight'), id: 'ws-theme-light' },
        ],
        cfg.explorer?.theme === 'light' ? 'light' : 'dark',
        (val) => savePatch({ explorer: { theme: val } })
      );

      addPillsRow(
        t('tileSizeLabel'),
        [
          { value: 'large', label: t('large') },
          { value: 'xl', label: t('xl') },
        ],
        cfg.explorer?.tileSize === 'xl' ? 'xl' : 'large',
        (val) => savePatch({ explorer: { tileSize: val } })
      );

      addToggleRow(t('wsShowAll'), cfg.explorer?.showAllFiles !== false, (val) =>
        savePatch({ explorer: { showAllFiles: val } })
      );

      const ink = Math.max(0, Math.min(100, Number(cfg.explorer?.inkDarkness ?? 35)));
      addStepperRow(
        t('inkDarknessMenu'),
        `${ink}%`,
        () => savePatch({ explorer: { inkDarkness: Math.max(0, ink - 10) } }),
        () => savePatch({ explorer: { inkDarkness: Math.min(100, ink + 10) } })
      );

      const q = Math.max(50, Math.min(100, Number(cfg.projector?.jpegQuality) || 85));
      addStepperRow(
        t('projQualityLabel'),
        `Q${q}`,
        () => savePatch({ projector: { jpegQuality: Math.max(50, q - 5) } }),
        () => savePatch({ projector: { jpegQuality: Math.min(100, q + 5) } })
      );

      addToggleRow(t('wsRestoreSession'), cfg.explorer?.restoreSession !== false, (val) =>
        savePatch({ explorer: { restoreSession: val } })
      );
    } else if (activeTab === 'airmouse') {
      const sens = Math.max(0.5, Math.min(3.5, Number(cfg.airmouse?.sensitivity) || 1.35));
      addStepperRow(
        t('amSensLabel'),
        sens.toFixed(2),
        () => savePatch({ airmouse: { sensitivity: Math.max(0.5, Math.round((sens - 0.15) * 100) / 100) } }),
        () => savePatch({ airmouse: { sensitivity: Math.min(3.5, Math.round((sens + 0.15) * 100) / 100) } })
      );

      const zoomStep = Math.max(0.05, Math.min(0.5, Number(cfg.airmouse?.volumeZoomStep) || 0.15));
      addStepperRow(
        t('amZoomLabel'),
        `${Math.round(zoomStep * 100)}%`,
        () => savePatch({ airmouse: { volumeZoomStep: Math.max(0.05, Math.round((zoomStep - 0.05) * 100) / 100) } }),
        () => savePatch({ airmouse: { volumeZoomStep: Math.min(0.5, Math.round((zoomStep + 0.05) * 100) / 100) } })
      );

      const scrollStep = Math.max(100, Math.min(600, Number(cfg.airmouse?.scrollStepPx) || 260));
      addStepperRow(
        t('amScrollLabel'),
        `${scrollStep} px`,
        () => savePatch({ airmouse: { scrollStepPx: Math.max(100, scrollStep - 40) } }),
        () => savePatch({ airmouse: { scrollStepPx: Math.min(600, scrollStep + 40) } })
      );

      addPillsRow(
        t('amDpadLabel'),
        [
          { value: 'smart', label: t('wsSmart') },
          { value: 'pan', label: t('wsPan') },
          { value: 'page', label: t('wsPages') },
        ],
        cfg.airmouse?.dpadLeftRight || 'smart',
        (val) => savePatch({ airmouse: { dpadLeftRight: val } })
      );

      addToggleRow(t('amSwapLr'), Boolean(cfg.airmouse?.swapLeftRight), (val) =>
        savePatch({ airmouse: { swapLeftRight: val } })
      );

      addPillsRow(
        t('amExtraLabel'),
        [
          { value: 'back', label: t('back') },
          { value: 'fullscreen', label: t('fullscreen') },
          { value: 'home', label: t('home') },
        ],
        cfg.airmouse?.extraButtonAction || 'back',
        (val) => savePatch({ airmouse: { extraButtonAction: val } })
      );

      addPillsRow(
        t('amRcPdfLabel'),
        [
          { value: 'menu', label: t('wsMenu') },
          { value: 'back', label: t('back') },
        ],
        cfg.airmouse?.rightClickPdf || 'menu',
        (val) => savePatch({ airmouse: { rightClickPdf: val } })
      );

      addToggleRow(t('isoLabel'), cfg.airmouse?.isolate !== false, async () => {
        await api.toggleAirMouseIsolation();
        const fresh = await api.getConfig();
        applyConfig(fresh);
        render();
      });
    } else if (activeTab === 'system') {
      const statusRow = document.createElement('div');
      statusRow.className = 'ws-row';
      const statusLbl = document.createElement('div');
      statusLbl.className = 'ws-label';
      statusLbl.textContent = t('wsProjStatus');
      const statusVal = document.createElement('div');
      const connected = Boolean(projectorStatus?.connected);
      statusVal.className = 'ws-status-text ' + (connected ? 'ok' : 'bad');
      const host = projectorStatus?.host || cfg.projector?.host || '';
      const kb = projectorStatus?.stats?.lastJpegBytes
        ? `${Math.round(projectorStatus.stats.lastJpegBytes / 1024)} KB`
        : '';
      const qVal = projectorStatus?.stats?.lastJpegQuality ? `Q${projectorStatus.stats.lastJpegQuality}` : '';
      const meta = [host, kb, qVal].filter(Boolean).join(' · ');
      statusVal.textContent = (connected ? t('wsConnected') : t('wsDisconnected')) + (meta ? ` (${meta})` : '');
      statusRow.appendChild(statusLbl);
      statusRow.appendChild(statusVal);
      bodyEl.appendChild(statusRow);

      const actRow = document.createElement('div');
      actRow.className = 'ws-row';
      const actLbl = document.createElement('div');
      actLbl.className = 'ws-label';
      actLbl.textContent = t('wsQuickActions');
      const actPills = document.createElement('div');
      actPills.className = 'ws-pills';

      const reconnBtn = document.createElement('button');
      reconnBtn.type = 'button';
      reconnBtn.className = 'ws-pill ws-pill-accent';
      reconnBtn.textContent = `⟳ ${t('reconnectBtn')}`;
      reconnBtn.addEventListener('click', async () => {
        if (api.reconnectProjector) await api.reconnectProjector();
        showToast(t('reconnectBtn'), 1400);
      });
      actPills.appendChild(reconnBtn);

      const freezeBtn = document.createElement('button');
      freezeBtn.type = 'button';
      freezeBtn.className = 'ws-pill' + (isFrozen() ? ' active' : '');
      freezeBtn.textContent = `❄ ${isFrozen() ? t('unfreezeScreen') : t('freezeScreen')}`;
      freezeBtn.addEventListener('click', async () => {
        await toggleFreeze();
        render();
      });
      actPills.appendChild(freezeBtn);

      if (cfg.system?.pinLockEnabled !== false && api.lockPcScreen) {
        const lockBtn = document.createElement('button');
        lockBtn.type = 'button';
        lockBtn.className = 'ws-pill';
        lockBtn.textContent = `🔒 ${t('lockPcBtn')}`;
        lockBtn.addEventListener('click', async () => {
          close();
          await api.lockPcScreen();
        });
        actPills.appendChild(lockBtn);
      }

      actRow.appendChild(actLbl);
      actRow.appendChild(actPills);
      bodyEl.appendChild(actRow);

      // PJLink Projector Power & Input row (AirMouse-friendly)
      const pjRow = document.createElement('div');
      pjRow.className = 'ws-row';
      const pjLbl = document.createElement('div');
      pjLbl.className = 'ws-label';
      pjLbl.textContent = t('pjRowLabel');
      const pjPills = document.createElement('div');
      pjPills.className = 'ws-pills';

      const pjOnBtn = document.createElement('button');
      pjOnBtn.type = 'button';
      pjOnBtn.className = 'ws-pill ws-pill-accent';
      pjOnBtn.textContent = `⏻ ${t('pjPowerOn')}`;
      pjOnBtn.addEventListener('click', async () => {
        const res = api.pjlinkPower ? await api.pjlinkPower({ on: true }) : { ok: false, error: 'Unavailable' };
        showToast(res.ok ? t('pjPowerOnSent') : (res.error || 'Error'), 2400);
      });
      pjPills.appendChild(pjOnBtn);

      const pjOffBtn = document.createElement('button');
      pjOffBtn.type = 'button';
      pjOffBtn.className = 'ws-pill';
      pjOffBtn.textContent = pjOffArmed ? t('pjPowerOffConfirm') : `⏻ ${t('pjPowerOff')}`;
      pjOffBtn.addEventListener('click', async () => {
        if (!pjOffArmed) {
          pjOffArmed = true;
          pjOffBtn.textContent = t('pjPowerOffConfirm');
          if (pjOffTimer) clearTimeout(pjOffTimer);
          pjOffTimer = setTimeout(() => {
            pjOffArmed = false;
            pjOffTimer = null;
            if (isOpen() && activeTab === 'system') render();
          }, 3000);
          return;
        }
        pjOffArmed = false;
        if (pjOffTimer) {
          clearTimeout(pjOffTimer);
          pjOffTimer = null;
        }
        const res = api.pjlinkPower ? await api.pjlinkPower({ on: false }) : { ok: false, error: 'Unavailable' };
        showToast(res.ok ? t('pjPowerOffSent') : (res.error || 'Error'), 2400);
        if (isOpen() && activeTab === 'system') render();
      });
      pjPills.appendChild(pjOffBtn);

      const pjNetBtn = document.createElement('button');
      pjNetBtn.type = 'button';
      pjNetBtn.className = 'ws-pill';
      pjNetBtn.textContent = `🌐 ${t('pjNetInput')}`;
      pjNetBtn.addEventListener('click', async () => {
        const res = api.pjlinkInput ? await api.pjlinkInput({ code: '51' }) : { ok: false, error: 'Unavailable' };
        showToast(res.ok ? t('pjInputSent') : (res.error || 'Error'), 2200);
      });
      pjPills.appendChild(pjNetBtn);

      const pjBlankBtn = document.createElement('button');
      pjBlankBtn.type = 'button';
      pjBlankBtn.className = 'ws-pill';
      pjBlankBtn.textContent = `⬛ ${t('pjBlank')}`;
      pjBlankBtn.addEventListener('click', async () => {
        const res = api.pjlinkBlank ? await api.pjlinkBlank() : { ok: false, error: 'Unavailable' };
        showToast(res.ok ? (res.muted ? t('pjBlankOn') : t('pjBlankOff')) : (res.error || 'Error'), 2200);
      });
      pjPills.appendChild(pjBlankBtn);

      pjRow.appendChild(pjLbl);
      pjRow.appendChild(pjPills);
      bodyEl.appendChild(pjRow);

      addPillsRow(
        t('wordEngineLabel'),
        [
          { value: 'auto', label: t('wsAuto') },
          { value: 'libreoffice', label: 'LibreOffice' },
          { value: 'word', label: 'Word' },
          { value: 'builtin', label: t('wsBuiltin') },
        ],
        cfg.explorer?.wordEngine || 'auto',
        (val) => savePatch({ explorer: { wordEngine: val } })
      );

      addToggleRow(t('wsKeepAliveLock'), cfg.system?.preventSleep !== false, (val) =>
        savePatch({ system: { preventSleep: val } })
      );

      addToggleRow(t('wsWakeAirMouse'), cfg.airmouse?.wakeProjectorEnabled !== false, (val) =>
        savePatch({ airmouse: { wakeProjectorEnabled: val } })
      );
    }
  }

  async function open(tab) {
    if (tab) activeTab = tab;
    overlay?.classList.remove('hidden');
    render();
    try {
      const [ver, st] = await Promise.all([
        api.getAppVersion ? api.getAppVersion() : Promise.resolve(''),
        api.getProjectorStatus ? api.getProjectorStatus() : Promise.resolve(null),
      ]);
      if (versionEl && ver) versionEl.textContent = `v${ver}`;
      if (st) projectorStatus = st;
      if (isOpen() && activeTab === 'system') render();
    } catch {}
  }

  function scrollBy(deltaY) {
    if (bodyEl) bodyEl.scrollBy({ top: deltaY, behavior: 'auto' });
  }

  closeBtn?.addEventListener('click', close);
  overlay?.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  return { open, close, isOpen, render, setProjectorStatus, scrollBy };
}
