// Whiteboard overlays: lockable & 4-side-resizable spotlight window, laser pointer trail and blackout screen.
const MIN_SPOT_W = 100;
const MIN_SPOT_H = 64;

export function createOverlays({ els, api, t, showToast, syncUI, getMode, isFrozen, getPdfViewer }) {
  let spotlightOn = false;
  let spotlightLocked = true; // Starts locked on screen so AirMouse stays free to annotate inside
  const SPOTLIGHT_SIZES = [110, 175, 250];
  let spotlightSizeIdx = 1;
  let spotRect = null; // { x, y, w, h } relative to spotlightOverlay
  let laserOn = false;
  const laserPoints = [];
  let laserDots = [];
  let blackoutOn = false;

  function getBounds() {
    const ov = els.spotlightOverlay;
    return {
      w: (ov && ov.clientWidth) || 1130,
      h: (ov && ov.clientHeight) || 752,
    };
  }

  function ensureSpotRect() {
    const b = getBounds();
    if (!spotRect) {
      const h = Math.min(b.h, SPOTLIGHT_SIZES[spotlightSizeIdx] || 175);
      const w = Math.max(MIN_SPOT_W, b.w - 48);
      spotRect = {
        x: Math.round(Math.max(0, (b.w - w) / 2)),
        y: Math.round(Math.max(0, (b.h - h) / 2)),
        w,
        h,
      };
    }
    return clampSpotRect(spotRect, b);
  }

  function clampSpotRect(r, b = getBounds()) {
    const w = Math.max(MIN_SPOT_W, Math.min(b.w, Math.round(r.w)));
    const h = Math.max(MIN_SPOT_H, Math.min(b.h, Math.round(r.h)));
    const x = Math.max(0, Math.min(b.w - w, Math.round(r.x)));
    const y = Math.max(0, Math.min(b.h - h, Math.round(r.y)));
    return { x, y, w, h };
  }

  function renderSpotlight() {
    if (!els.spotlightOverlay) return;
    const active = spotlightOn && getMode() === 'pdf';
    els.spotlightOverlay.classList.toggle('hidden', !active);
    els.spotlightOverlay.classList.toggle('following', !spotlightLocked);
    if (!active) return;

    const b = getBounds();
    spotRect = ensureSpotRect();
    const { x, y, w, h } = spotRect;
    const rightX = x + w;
    const botY = y + h;

    if (els.spotlightTop) {
      els.spotlightTop.style.left = '0px';
      els.spotlightTop.style.top = '0px';
      els.spotlightTop.style.width = `${b.w}px`;
      els.spotlightTop.style.height = `${y}px`;
    }
    if (els.spotlightBottom) {
      els.spotlightBottom.style.left = '0px';
      els.spotlightBottom.style.top = `${botY}px`;
      els.spotlightBottom.style.width = `${b.w}px`;
      els.spotlightBottom.style.height = `${Math.max(0, b.h - botY)}px`;
    }
    if (els.spotlightLeft) {
      els.spotlightLeft.style.left = '0px';
      els.spotlightLeft.style.top = `${y}px`;
      els.spotlightLeft.style.width = `${x}px`;
      els.spotlightLeft.style.height = `${h}px`;
    }
    if (els.spotlightRight) {
      els.spotlightRight.style.left = `${rightX}px`;
      els.spotlightRight.style.top = `${y}px`;
      els.spotlightRight.style.width = `${Math.max(0, b.w - rightX)}px`;
      els.spotlightRight.style.height = `${h}px`;
    }
    if (els.spotlightFrame) {
      els.spotlightFrame.style.left = `${x}px`;
      els.spotlightFrame.style.top = `${y}px`;
      els.spotlightFrame.style.width = `${w}px`;
      els.spotlightFrame.style.height = `${h}px`;
    }
    if (els.spotlightToolbar) {
      els.spotlightToolbar.classList.toggle('below', y < 54);
    }
    if (els.btnSpotMove) {
      els.btnSpotMove.textContent = `✥ ${t('spotMove')}`;
    }
    if (els.btnSpotLock) {
      els.btnSpotLock.textContent = spotlightLocked ? `🔒 ${t('spotLocked')}` : `🧲 ${t('spotFollow')}`;
    }
    if (els.btnSpotFullw) {
      els.btnSpotFullw.textContent = `↔ ${t('spotFullW')}`;
    }
  }

  function updateSpotlightPos(clientY) {
    if (!spotlightOn || spotlightLocked || !els.spotlightOverlay) return;
    if (typeof clientY !== 'number') return;
    const ovRect = els.spotlightOverlay.getBoundingClientRect();
    const relY = clientY - ovRect.top;
    spotRect = ensureSpotRect();
    const b = getBounds();
    spotRect = clampSpotRect({ ...spotRect, y: relY - spotRect.h / 2 }, b);
    renderSpotlight();
  }

  function setSpotlight(enable) {
    spotlightOn = Boolean(enable);
    if (spotlightOn) {
      spotlightLocked = true;
      els.spotlightOverlay?.classList.toggle('hidden', getMode() !== 'pdf');
      spotRect = ensureSpotRect();
      renderSpotlight();
      if (getMode() === 'pdf') showToast(t('spotLockedToast'), 2000);
    } else {
      els.spotlightOverlay?.classList.add('hidden');
    }
    syncUI();
  }

  function setSpotlightLocked(locked) {
    spotlightLocked = Boolean(locked);
    renderSpotlight();
    if (spotlightOn) {
      showToast(spotlightLocked ? t('spotLockedToast') : t('spotFollowToast'), 1800);
    }
    syncUI();
  }

  function resetSpotlightWidth() {
    const b = getBounds();
    spotRect = clampSpotRect({ ...ensureSpotRect(), x: 0, w: b.w }, b);
    renderSpotlight();
  }

  function cycleSpotlightSize() {
    spotlightSizeIdx = (spotlightSizeIdx + 1) % SPOTLIGHT_SIZES.length;
    const cur = ensureSpotRect();
    const newH = SPOTLIGHT_SIZES[spotlightSizeIdx] || 175;
    const midY = cur.y + cur.h / 2;
    spotRect = clampSpotRect({ ...cur, y: midY - newH / 2, h: newH });
    renderSpotlight();
    showToast(`${t('spotlightSize')}: ${newH}px`, 900);
  }

  function getSpotlightRect() {
    return spotRect ? { ...spotRect } : null;
  }

  function setSpotlightRect(r) {
    if (!r) return;
    spotRect = clampSpotRect(r);
    renderSpotlight();
  }

  // Interactive drag handlers (4 resize handles + move button + toolbar buttons)
  let dragState = null;
  let dragRaf = 0;

  function applyDrag(clientX, clientY) {
    if (!dragState) return;
    const { mode: dMode, startX, startY, startRect } = dragState;
    const dx = clientX - startX;
    const dy = clientY - startY;
    const b = getBounds();

    if (dMode === 'move') {
      spotRect = clampSpotRect({ ...startRect, x: startRect.x + dx, y: startRect.y + dy }, b);
    } else if (dMode === 'top') {
      const bottom = startRect.y + startRect.h;
      const newY = Math.max(0, Math.min(bottom - MIN_SPOT_H, Math.round(startRect.y + dy)));
      spotRect = { ...startRect, y: newY, h: bottom - newY };
    } else if (dMode === 'bottom') {
      const newH = Math.max(MIN_SPOT_H, Math.min(b.h - startRect.y, Math.round(startRect.h + dy)));
      spotRect = { ...startRect, h: newH };
    } else if (dMode === 'left') {
      const right = startRect.x + startRect.w;
      const newX = Math.max(0, Math.min(right - MIN_SPOT_W, Math.round(startRect.x + dx)));
      spotRect = { ...startRect, x: newX, w: right - newX };
    } else if (dMode === 'right') {
      const newW = Math.max(MIN_SPOT_W, Math.min(b.w - startRect.x, Math.round(startRect.w + dx)));
      spotRect = { ...startRect, w: newW };
    }
    renderSpotlight();
  }

  function startDrag(dMode, e) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    dragState = {
      mode: dMode,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...ensureSpotRect() },
      lastX: e.clientX,
      lastY: e.clientY,
    };
  }

  if (els.spotlightFrame) {
    els.spotlightFrame.querySelectorAll('.spot-handle[data-edge]').forEach((h) => {
      h.addEventListener('pointerdown', (e) => startDrag(h.dataset.edge, e));
    });
  }
  els.btnSpotMove?.addEventListener('pointerdown', (e) => startDrag('move', e));

  window.addEventListener('pointermove', (e) => {
    if (!dragState) return;
    e.preventDefault();
    dragState.lastX = e.clientX;
    dragState.lastY = e.clientY;
    if (dragRaf) return;
    dragRaf = requestAnimationFrame(() => {
      dragRaf = 0;
      if (!dragState) return;
      applyDrag(dragState.lastX, dragState.lastY);
    });
  });

  window.addEventListener('pointerup', () => {
    if (!dragState) return;
    if (dragRaf) {
      cancelAnimationFrame(dragRaf);
      dragRaf = 0;
    }
    applyDrag(dragState.lastX, dragState.lastY);
    dragState = null;
  });

  els.btnSpotLock?.addEventListener('pointerdown', (e) => e.stopPropagation());
  els.btnSpotLock?.addEventListener('click', (e) => {
    e.stopPropagation();
    setSpotlightLocked(!spotlightLocked);
  });
  els.btnSpotFullw?.addEventListener('pointerdown', (e) => e.stopPropagation());
  els.btnSpotFullw?.addEventListener('click', (e) => {
    e.stopPropagation();
    resetSpotlightWidth();
  });
  els.btnSpotClose?.addEventListener('pointerdown', (e) => e.stopPropagation());
  els.btnSpotClose?.addEventListener('click', (e) => {
    e.stopPropagation();
    setSpotlight(false);
  });

  function ensureLaserDots() {
    if (laserDots.length > 0 || !els.laserTrail) return;
    for (let i = 0; i < 6; i++) {
      const d = document.createElement('div');
      d.className = 'laser-dot';
      d.style.opacity = '0';
      els.laserTrail.appendChild(d);
      laserDots.push(d);
    }
  }

  function pushLaserTrail(x, y) {
    if (!laserOn) return;
    ensureLaserDots();
    laserPoints.unshift({ x, y });
    if (laserPoints.length > 6) laserPoints.length = 6;
    for (let i = 0; i < laserDots.length; i++) {
      const p = laserPoints[i];
      if (!p) {
        laserDots[i].style.opacity = '0';
        continue;
      }
      const scale = 1 - i * 0.14;
      laserDots[i].style.transform = `translate(${p.x}px, ${p.y}px) scale(${scale})`;
      laserDots[i].style.opacity = String(Math.max(0, 0.55 - i * 0.09));
    }
  }

  function setLaser(enable) {
    laserOn = Boolean(enable);
    if (laserOn && getPdfViewer().highlightTool) {
      getPdfViewer().setHighlightTool(null);
    }
    if (!laserOn) {
      laserPoints.length = 0;
      for (const d of laserDots) d.style.opacity = '0';
    }
    els.laserTrail?.classList.toggle('hidden', !laserOn);
    syncUI();
  }

  function setBlackout(enable) {
    blackoutOn = Boolean(enable);
    if (blackoutOn && isFrozen() && api.setProjectorFrozen) {
      api.setProjectorFrozen(false);
    }
    els.blackoutOverlay?.classList.toggle('hidden', !blackoutOn);
    syncUI();
  }

  return {
    get spotlightOn() { return spotlightOn; },
    get spotlightLocked() { return spotlightLocked; },
    get laserOn() { return laserOn; },
    get blackoutOn() { return blackoutOn; },
    updateSpotlightPos,
    setSpotlight,
    setSpotlightLocked,
    resetSpotlightWidth,
    cycleSpotlightSize,
    getSpotlightRect,
    setSpotlightRect,
    renderSpotlight,
    pushLaserTrail,
    setLaser,
    setBlackout,
  };
}
