// Whiteboard overlays: spotlight band, laser pointer trail and blackout screen.
export function createOverlays({ els, api, t, showToast, syncUI, getMode, isFrozen, getPdfViewer }) {
  let spotlightOn = false;
  const SPOTLIGHT_SIZES = [110, 175, 250];
  let spotlightSizeIdx = 1;
  let spotlightY = 380;
  let laserOn = false;
  const laserPoints = [];
  let laserDots = [];
  let blackoutOn = false;

  function updateSpotlightPos(y) {
    if (typeof y === 'number') spotlightY = y;
    if (!spotlightOn || !els.spotlightOverlay) return;
    const bandH = SPOTLIGHT_SIZES[spotlightSizeIdx] || 175;
    const totalH = window.innerHeight || 800;
    const topH = Math.max(0, Math.min(totalH - bandH, Math.round(spotlightY - bandH / 2)));
    const botH = Math.max(0, totalH - topH - bandH);
    els.spotlightTop.style.height = `${topH}px`;
    els.spotlightBand.style.height = `${bandH}px`;
    els.spotlightBottom.style.height = `${botH}px`;
  }

  function setSpotlight(enable) {
    spotlightOn = Boolean(enable);
    els.spotlightOverlay?.classList.toggle('hidden', !(spotlightOn && getMode() === 'pdf'));
    if (spotlightOn) updateSpotlightPos(spotlightY);
    syncUI();
  }

  function cycleSpotlightSize() {
    spotlightSizeIdx = (spotlightSizeIdx + 1) % SPOTLIGHT_SIZES.length;
    updateSpotlightPos(spotlightY);
    showToast(`${t('spotlightSize')}: ${SPOTLIGHT_SIZES[spotlightSizeIdx]}px`, 900);
  }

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
    get laserOn() { return laserOn; },
    get blackoutOn() { return blackoutOn; },
    updateSpotlightPos,
    setSpotlight,
    cycleSpotlightSize,
    pushLaserTrail,
    setLaser,
    setBlackout,
  };
}
