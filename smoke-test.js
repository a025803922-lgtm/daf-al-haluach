'use strict';
// End-to-end smoke test (run with: electron . --smoke-test --no-projector).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { SAMPLE_DIR, RENDERER_DIR } = require('./paths');

function createSmokeTest({ getWhiteboardWin, getStreamer, getConfig, getLastJpegInfo, getAnnotations, setProjectorFrozen, lockScreen, noProjector, markQuitting }) {
  async function run() {
    const whiteboardWin = getWhiteboardWin();
    console.log('=== SMOKE TEST START ===');
    try {
      await new Promise((resolve) => {
        if (whiteboardWin.webContents.isLoading()) {
          whiteboardWin.webContents.once('did-finish-load', resolve);
        } else {
          resolve();
        }
      });
      await new Promise((r) => setTimeout(r, 800));

      // Check JPEG baseline 4:2:0 format
      if (!getLastJpegInfo()) {
        whiteboardWin.webContents.invalidate();
        await new Promise((r) => setTimeout(r, 500));
      }
      console.log('JPEG Check:', JSON.stringify(getLastJpegInfo()));
      if (!getLastJpegInfo() || !getLastJpegInfo().baseline || !getLastJpegInfo().subsampling420) {
        throw new Error('Captured JPEG is NOT baseline 4:2:0: ' + JSON.stringify(getLastJpegInfo()));
      }

      // Check wider Explorer sidebar fits inside 1280x800
      const expSbCheck = await whiteboardWin.webContents.executeJavaScript(`
        (() => {
          const sb = document.getElementById('explorer-sidebar');
          const down = document.getElementById('btn-exp-scroll-down');
          const r = sb.getBoundingClientRect();
          const d = down.getBoundingClientRect();
          return { width: Math.round(r.width), scrollHeight: sb.scrollHeight, clientHeight: sb.clientHeight, downBottom: Math.round(d.bottom) };
        })();
      `);
      console.log('Explorer Sidebar Check:', JSON.stringify(expSbCheck));
      if (expSbCheck.width < 175 || expSbCheck.downBottom > 800 || expSbCheck.scrollHeight > expSbCheck.clientHeight + 2) {
        throw new Error('Explorer sidebar layout check failed: ' + JSON.stringify(expSbCheck));
      }

      // Wait for Home screen cards (Get-CimInstance drives query) before real click test
      whiteboardWin.webContents.focus();
      let clickTarget = null;
      for (let i = 0; i < 30; i++) {
        clickTarget = await whiteboardWin.webContents.executeJavaScript(`
          (() => {
            const cards = Array.from(document.querySelectorAll('.wb-card'));
            const sample = cards.find(c => c.textContent.includes('Sample PDFs'));
            if (!sample) return null;
            const r = sample.getBoundingClientRect();
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
          })();
        `);
        if (clickTarget) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      if (!clickTarget) {
        throw new Error('Could not find Sample PDFs card on Home screen for click test');
      }
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: clickTarget.x, y: clickTarget.y });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: clickTarget.x, y: clickTarget.y, button: 'left', clickCount: 1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: clickTarget.x, y: clickTarget.y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 400));
      const afterClickState = await whiteboardWin.webContents.executeJavaScript(`window.__wbTest.getState()`);
      console.log('Real sendInputEvent Click Test:', JSON.stringify({ clickTarget, currentPath: afterClickState.currentPath }));
      if (!afterClickState.currentPath || !afterClickState.currentPath.toLowerCase().includes('sample-pdfs')) {
        throw new Error('Real sendInputEvent click did NOT open Sample PDFs folder! State: ' + JSON.stringify(afterClickState));
      }

      // Regression test for Program Files bug: click nested subfolder inside sample-pdfs using real sendInputEvent!
      let subTarget = null;
      for (let i = 0; i < 20; i++) {
        subTarget = await whiteboardWin.webContents.executeJavaScript(`
          (() => {
            const cards = Array.from(document.querySelectorAll('.wb-card'));
            const sub = cards.find(c => c.textContent.includes('Gemara Subfolder'));
            if (!sub) return null;
            const r = sub.getBoundingClientRect();
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
          })();
        `);
        if (subTarget) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      if (!subTarget) {
        throw new Error('Could not find Gemara Subfolder inside sample-pdfs');
      }
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: subTarget.x, y: subTarget.y });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: subTarget.x, y: subTarget.y, button: 'left', clickCount: 1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: subTarget.x, y: subTarget.y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 400));
      const afterSubState = await whiteboardWin.webContents.executeJavaScript(`window.__wbTest.getState()`);
      console.log('Nested Subfolder Click Test:', JSON.stringify({ subTarget, currentPath: afterSubState.currentPath }));
      if (!afterSubState.currentPath || !afterSubState.currentPath.toLowerCase().includes('gemara subfolder')) {
        throw new Error('Nested subfolder click FAILED! State: ' + JSON.stringify(afterSubState));
      }

      // Open sample PDF via renderer hook
      const samplePdf = path.join(SAMPLE_DIR, 'Welcome Classroom Guide.pdf');
      const sampleDocx = path.join(SAMPLE_DIR, 'Sample Word Lesson.docx');
      const result = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          const homeCards = document.querySelectorAll('.wb-card').length;
          await window.__wbTest.openFolder(${JSON.stringify(SAMPLE_DIR)});
          await new Promise(r => setTimeout(r, 300));
          const fileTiles = document.querySelectorAll('.wb-card').length;
          await window.__wbTest.openFile(${JSON.stringify(samplePdf)});
          // Wait for PDF.js render
          for (let i = 0; i < 40; i++) {
            const st = window.__wbTest.getState();
            if (st.numPages > 0 && st.renderedPages > 0) break;
            await new Promise(r => setTimeout(r, 150));
          }
          const st1 = window.__wbTest.getState();
          window.__wbTest.action('zoom-in');
          await new Promise(r => setTimeout(r, 250));
          const st2 = window.__wbTest.getState();
          window.__wbTest.action('zoom-out');
          window.__wbTest.action('toggle-fullscreen');
          await new Promise(r => setTimeout(r, 150));
          const st3 = window.__wbTest.getState();
          window.__wbTest.action('toggle-fullscreen');
          // Verify wheel scroll moves PDF viewer scrollTop directly
          const pdfEl = document.getElementById('pdf-scroll');
          const beforeScroll = pdfEl.scrollTop;
          window.__wbTest.action('scroll-down', { amount: 120, source: 'wheel' });
          await new Promise(r => setTimeout(r, 150));
          const afterScroll = pdfEl.scrollTop;
          // Verify smart D-Pad horizontal pan when zoomed in
          window.__wbTest.action('zoom-in');
          window.__wbTest.action('zoom-in');
          await new Promise(r => setTimeout(r, 250));
          const beforePanX = pdfEl.scrollLeft;
          const canPanX = pdfEl.scrollWidth > pdfEl.clientWidth + 20;
          window.__wbTest.action('dpad-right');
          await new Promise(r => setTimeout(r, 100));
          const afterPanX = pdfEl.scrollLeft;
          // Verify >400% zoom (550%) renders cleanly with canvas safety cap
          await window.__wbTest.setZoom(5.5);
          await new Promise(r => setTimeout(r, 350));
          const stHighZoom = window.__wbTest.getState();
          // Verify Hebrew language toggle updates sidebar labels
          window.__wbTest.setLang('he');
          const heHomeLabel = window.__wbTest.getState().homeBtnText;
          window.__wbTest.setLang('en');
          await window.__wbTest.openFile(${JSON.stringify(sampleDocx)});
          for (let i = 0; i < 80; i++) {
            const st = window.__wbTest.getState();
            if (st.filePath && st.filePath.toLowerCase().endsWith('.docx') && st.numPages > 0 && st.renderedPages > 0) break;
            await new Promise(r => setTimeout(r, 250));
          }
          const stDocx = window.__wbTest.getState();
          // Verify multi-tab state preservation & closing
          const tabsAfterDocx = window.__wbTest.getTabs();
          await window.__wbTest.activateTab(tabsAfterDocx[0].id);
          await new Promise(r => setTimeout(r, 300));
          const stBackToTab1 = window.__wbTest.getState();
          window.__wbTest.closeTab(tabsAfterDocx[1].id);
          const tabsAfterClose = window.__wbTest.getTabs();
          return { homeCards, fileTiles, st1, st2, st3, stHighZoom, stDocx, tabsAfterDocx, stBackToTab1, tabsAfterClose, beforeScroll, afterScroll, canPanX, beforePanX, afterPanX, heHomeLabel };
        })();
      `);

      console.log('Smoke Test Result:', JSON.stringify(result, null, 2));
      if (result.st1.numPages !== 3) {
        throw new Error(`Expected 3 PDF pages, got ${result.st1.numPages}`);
      }
      if (result.st1.renderedPages < 1 || result.st1.nonWhitePixels < 100) {
        throw new Error('PDF canvas did not render visible content');
      }
      if (result.st2.zoom <= result.st1.zoom) {
        throw new Error(`Zoom in failed: ${result.st1.zoom} -> ${result.st2.zoom}`);
      }
      if (!result.stHighZoom || result.stHighZoom.zoom !== 5.5 || result.stHighZoom.nonWhitePixels < 100) {
        throw new Error(`High zoom (550%) failed: ${JSON.stringify(result.stHighZoom)}`);
      }
      if (!result.tabsAfterDocx || result.tabsAfterDocx.length !== 2) {
        throw new Error(`Expected 2 open tabs, got ${JSON.stringify(result.tabsAfterDocx)}`);
      }
      if (!result.stBackToTab1 || result.stBackToTab1.numPages !== 3 || Math.abs(result.stBackToTab1.zoom - 5.5) > 0.05) {
        throw new Error(`Tab 1 state was not preserved: ${JSON.stringify(result.stBackToTab1)}`);
      }
      if (!result.tabsAfterClose || result.tabsAfterClose.length !== 1) {
        throw new Error(`Closing tab failed: ${JSON.stringify(result.tabsAfterClose)}`);
      }
      if (!result.st3.pureFullscreen) {
        throw new Error('Pure fullscreen toggle did not activate');
      }
      if (result.afterScroll <= result.beforeScroll) {
        throw new Error(`Wheel scroll-down failed: ${result.beforeScroll} -> ${result.afterScroll}`);
      }
      if (result.canPanX && result.afterPanX <= result.beforePanX) {
        throw new Error(`Smart D-Pad pan failed: ${result.beforePanX} -> ${result.afterPanX}`);
      }
      if (!result.heHomeLabel || !result.heHomeLabel.includes('בית')) {
        throw new Error(`Hebrew toggle failed: got "${result.heHomeLabel}"`);
      }
      if (!result.stDocx || result.stDocx.numPages < 1 || result.stDocx.nonWhitePixels < 100) {
        throw new Error('Word-to-PDF smoke test failed: ' + JSON.stringify(result.stDocx));
      }

      // Yellow Highlighter smoke test (real sendInputEvent drag + zoom persistence + undo)
      const hlRects = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          await window.__wbTest.setZoom(1.0);
          const scroll = document.getElementById('pdf-scroll');
          if (scroll) { scroll.scrollTop = 0; scroll.scrollLeft = 0; }
          await new Promise(r => setTimeout(r, 250));
          window.__wbTest.action('toggle-highlight');
          await new Promise(r => setTimeout(r, 100));
          const slot = document.querySelector('.pdf-page-slot');
          if (!slot) return null;
          const r = slot.getBoundingClientRect();
          const x1 = Math.round(Math.max(r.left + 20, r.left + r.width * 0.25));
          const x2 = Math.round(Math.min(r.right - 20, r.left + r.width * 0.75));
          const y1 = Math.round(Math.max(r.top + 20, r.top + r.height * 0.18));
          const y2 = Math.round(Math.min(r.bottom - 20, r.top + r.height * 0.28));
          return { modeOn: window.__wbTest.getState().highlightMode, x1, y1, x2, y2 };
        })();
      `);
      if (!hlRects || !hlRects.modeOn) {
        throw new Error('Highlight mode did not activate: ' + JSON.stringify(hlRects));
      }
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: hlRects.x1, y: hlRects.y1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: hlRects.x1, y: hlRects.y1, button: 'left', clickCount: 1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: hlRects.x2, y: hlRects.y2 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: hlRects.x2, y: hlRects.y2, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 350));
      const hlAfter = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          const countAfterDrag = window.__wbTest.getState().highlightCount;
          const rectsAfterDrag = document.querySelectorAll('.pdf-hl-rect').length;
          await window.__wbTest.setZoom(2.0);
          await new Promise(r => setTimeout(r, 350));
          const rectsAfterZoom = document.querySelectorAll('.pdf-hl-rect').length;
          window.__wbTest.action('undo-highlight');
          await new Promise(r => setTimeout(r, 150));
          const countAfterUndo = window.__wbTest.getState().highlightCount;
          const rectsAfterUndo = document.querySelectorAll('.pdf-hl-rect').length;
          window.__wbTest.action('toggle-highlight');
          const modeAfterOff = window.__wbTest.getState().highlightMode;
          return { countAfterDrag, rectsAfterDrag, rectsAfterZoom, countAfterUndo, rectsAfterUndo, modeAfterOff };
        })();
      `);
      console.log('Yellow Highlighter Test:', JSON.stringify(hlAfter));
      if (
        hlAfter.countAfterDrag !== 1 ||
        hlAfter.rectsAfterDrag < 1 ||
        hlAfter.rectsAfterZoom < 1 ||
        hlAfter.countAfterUndo !== 0 ||
        hlAfter.rectsAfterUndo !== 0 ||
        hlAfter.modeAfterOff !== false
      ) {
        throw new Error('Yellow Highlighter smoke test failed: ' + JSON.stringify(hlAfter));
      }

      // Box/Square Highlight + Color Picker smoke test (blue box across multiple lines)
      const boxRects = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          await window.__wbTest.setZoom(1.0);
          const scroll = document.getElementById('pdf-scroll');
          if (scroll) { scroll.scrollTop = 0; scroll.scrollLeft = 0; }
          await new Promise(r => setTimeout(r, 200));
          window.__wbTest.action('set-highlight-color', { color: 'blue' });
          window.__wbTest.action('toggle-box-highlight');
          await new Promise(r => setTimeout(r, 100));
          const slot = document.querySelector('.pdf-page-slot');
          if (!slot) return null;
          const r = slot.getBoundingClientRect();
          const x1 = Math.round(Math.max(r.left + 20, r.left + r.width * 0.2));
          const x2 = Math.round(Math.min(r.right - 20, r.left + r.width * 0.8));
          const y1 = Math.round(Math.max(r.top + 20, r.top + r.height * 0.18));
          const y2 = Math.round(Math.min(r.bottom - 20, r.top + r.height * 0.38));
          const st = window.__wbTest.getState();
          return { tool: st.highlightTool, color: st.highlightColor, x1, y1, x2, y2 };
        })();
      `);
      if (!boxRects || boxRects.tool !== 'box' || boxRects.color !== 'blue') {
        throw new Error('Box highlight tool/color failed to activate: ' + JSON.stringify(boxRects));
      }
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: boxRects.x1, y: boxRects.y1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: boxRects.x1, y: boxRects.y1, button: 'left', clickCount: 1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: boxRects.x2, y: boxRects.y2 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: boxRects.x2, y: boxRects.y2, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 300));
      const boxAfter = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          const countAfterBox = window.__wbTest.getState().highlightCount;
          const boxEls = document.querySelectorAll('.pdf-hl-box').length;
          window.__wbTest.action('undo-highlight');
          await new Promise(r => setTimeout(r, 150));
          const countAfterUndo = window.__wbTest.getState().highlightCount;
          window.__wbTest.action('toggle-box-highlight');
          const toolAfterOff = window.__wbTest.getState().highlightTool;
          return { countAfterBox, boxEls, countAfterUndo, toolAfterOff };
        })();
      `);
      console.log('Box Highlighter Test:', JSON.stringify(boxAfter));
      if (boxAfter.countAfterBox !== 1 || boxAfter.boxEls !== 1 || boxAfter.countAfterUndo !== 0 || boxAfter.toolAfterOff !== null) {
        throw new Error('Box Highlighter smoke test failed: ' + JSON.stringify(boxAfter));
      }

      // Oval Shape Outline smoke test (floating #shape-bar visible + .pdf-hl-oval rendered + undo)
      const ovalRects = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          window.__wbTest.action('set-highlight-color', { color: 'pink' });
          window.__wbTest.action('toggle-oval-highlight');
          await new Promise(r => setTimeout(r, 100));
          const shapeBar = document.getElementById('shape-bar');
          const slot = document.querySelector('.pdf-page-slot');
          if (!slot) return null;
          const r = slot.getBoundingClientRect();
          const x1 = Math.round(Math.max(r.left + 20, r.left + r.width * 0.2));
          const x2 = Math.round(Math.min(r.right - 20, r.left + r.width * 0.8));
          const y1 = Math.round(Math.max(r.top + 20, r.top + r.height * 0.18));
          const y2 = Math.round(Math.min(r.bottom - 20, r.top + r.height * 0.38));
          const st = window.__wbTest.getState();
          return {
            tool: st.highlightTool,
            shapeBarVisible: Boolean(shapeBar && !shapeBar.classList.contains('hidden')),
            x1, y1, x2, y2,
          };
        })();
      `);
      if (!ovalRects || ovalRects.tool !== 'oval' || !ovalRects.shapeBarVisible) {
        throw new Error('Oval highlight tool or shape bar failed to activate: ' + JSON.stringify(ovalRects));
      }
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: ovalRects.x1, y: ovalRects.y1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: ovalRects.x1, y: ovalRects.y1, button: 'left', clickCount: 1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: ovalRects.x2, y: ovalRects.y2 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: ovalRects.x2, y: ovalRects.y2, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 300));
      const ovalAfter = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          const countAfterOval = window.__wbTest.getState().highlightCount;
          const ovalEls = document.querySelectorAll('.pdf-hl-oval').length;
          window.__wbTest.action('undo-highlight');
          await new Promise(r => setTimeout(r, 150));
          const countAfterUndo = window.__wbTest.getState().highlightCount;
          window.__wbTest.action('toggle-oval-highlight');
          const toolAfterOff = window.__wbTest.getState().highlightTool;
          return { countAfterOval, ovalEls, countAfterUndo, toolAfterOff };
        })();
      `);
      console.log('Oval Highlighter Test:', JSON.stringify(ovalAfter));
      if (ovalAfter.countAfterOval !== 1 || ovalAfter.ovalEls !== 1 || ovalAfter.countAfterUndo !== 0 || ovalAfter.toolAfterOff !== null) {
        throw new Error('Oval Highlighter smoke test failed: ' + JSON.stringify(ovalAfter));
      }

      // Auto-save Annotations + Tap-to-Erase + Spotlight/Laser/Blackout/Freeze smoke tests
      const saveKey = samplePdf.trim().toLowerCase();
      const eraseSetup = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          window.__wbTest.action('set-highlight-color', { color: 'green' });
          window.__wbTest.action('toggle-box-highlight');
          await new Promise(r => setTimeout(r, 80));
          const slot = document.querySelector('.pdf-page-slot');
          const r = slot.getBoundingClientRect();
          return {
            x1: Math.round(r.left + r.width * 0.25),
            y1: Math.round(r.top + r.height * 0.22),
            x2: Math.round(r.left + r.width * 0.65),
            y2: Math.round(r.top + r.height * 0.34),
          };
        })();
      `);
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: eraseSetup.x1, y: eraseSetup.y1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: eraseSetup.x1, y: eraseSetup.y1, button: 'left', clickCount: 1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: eraseSetup.x2, y: eraseSetup.y2 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: eraseSetup.x2, y: eraseSetup.y2, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 300));
      const savedCount = (getAnnotations()[saveKey] || []).length;

      const eraseTarget = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          window.__wbTest.action('toggle-erase-highlight');
          await new Promise(r => setTimeout(r, 80));
          const box = document.querySelector('.pdf-hl-box');
          if (!box) return null;
          const r = box.getBoundingClientRect();
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        })();
      `);
      const midX = eraseTarget ? eraseTarget.x : Math.round((eraseSetup.x1 + eraseSetup.x2) / 2);
      const midY = eraseTarget ? eraseTarget.y : Math.round((eraseSetup.y1 + eraseSetup.y2) / 2);
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: midX, y: midY });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: midX, y: midY, button: 'left', clickCount: 1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: midX, y: midY, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 250));
      const afterEraseCount = (getAnnotations()[saveKey] || []).length;

      const overlaysRes = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          window.__wbTest.action('toggle-erase-highlight');
          window.__wbTest.action('toggle-spotlight');
          const spotOn = window.__wbTest.getState().spotlightOn;
          const spotLockedStart = window.__wbTest.getState().spotlightLocked;
          const spotHandles = document.querySelectorAll('.spot-handle').length;
          window.__wbTest.action('toggle-spotlight-lock');
          const spotLockedAfterUnlock = window.__wbTest.getState().spotlightLocked;
          window.__wbTest.action('toggle-spotlight-lock');
          const spotLockedAfterRelock = window.__wbTest.getState().spotlightLocked;
          window.__wbTest.action('toggle-spotlight');
          const spotOff = window.__wbTest.getState().spotlightOn;
          window.__wbTest.action('toggle-laser');
          const laserOn = window.__wbTest.getState().laserOn;
          window.__wbTest.action('toggle-laser');
          const laserOff = window.__wbTest.getState().laserOn;
          window.__wbTest.action('toggle-blackout');
          const blackOn = window.__wbTest.getState().blackoutOn;
          window.__wbTest.action('toggle-blackout');
          const blackOff = window.__wbTest.getState().blackoutOn;
          const hlCount = window.__wbTest.getState().highlightCount;
          return { hlCount, spotOn, spotOff, spotLockedStart, spotHandles, spotLockedAfterUnlock, spotLockedAfterRelock, laserOn, laserOff, blackOn, blackOff };
        })();
      `);
      setProjectorFrozen(true);
      await new Promise((r) => setTimeout(r, 80));
      const frozenOn = await whiteboardWin.webContents.executeJavaScript(`window.__wbTest.getState().frozen`);
      setProjectorFrozen(false);
      await new Promise((r) => setTimeout(r, 80));
      const frozenOff = await whiteboardWin.webContents.executeJavaScript(`window.__wbTest.getState().frozen`);

      console.log('v1.5 Features Test:', JSON.stringify({ savedCount, afterEraseCount, ...overlaysRes, frozenOn, frozenOff }));
      if (
        savedCount !== 1 ||
        afterEraseCount !== 0 ||
        overlaysRes.hlCount !== 0 ||
        !overlaysRes.spotOn || overlaysRes.spotOff ||
        !overlaysRes.spotLockedStart || overlaysRes.spotHandles !== 4 ||
        overlaysRes.spotLockedAfterUnlock || !overlaysRes.spotLockedAfterRelock ||
        !overlaysRes.laserOn || overlaysRes.laserOff ||
        !overlaysRes.blackOn || overlaysRes.blackOff ||
        !frozenOn || frozenOff
      ) {
        throw new Error('v1.5 Features smoke test failed');
      }

      // Viewer sidebar fit check + On-Whiteboard Settings modal test
      const viewerSbCheck = await whiteboardWin.webContents.executeJavaScript(`
        (() => {
          const sb = document.getElementById('viewer-sidebar');
          const down = document.getElementById('btn-view-scroll-down');
          const setBtn = document.getElementById('btn-view-settings');
          const r = sb.getBoundingClientRect();
          const d = down.getBoundingClientRect();
          const s = setBtn.getBoundingClientRect();
          return { width: Math.round(r.width), scrollHeight: sb.scrollHeight, clientHeight: sb.clientHeight, downBottom: Math.round(d.bottom), settingsVisible: s.width > 0 && s.height > 0 };
        })();
      `);
      console.log('Viewer Sidebar Check:', JSON.stringify(viewerSbCheck));
      if (viewerSbCheck.width < 175 || viewerSbCheck.downBottom > 800 || viewerSbCheck.scrollHeight > viewerSbCheck.clientHeight + 2 || !viewerSbCheck.settingsVisible) {
        throw new Error('Viewer sidebar layout check failed: ' + JSON.stringify(viewerSbCheck));
      }
      const wsRes = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          document.getElementById('btn-view-settings').click();
          await new Promise(r => setTimeout(r, 150));
          const opened = window.__wbTest.isSettingsOpen();
          document.getElementById('ws-theme-light').click();
          await new Promise(r => setTimeout(r, 150));
          const lightApplied = document.body.classList.contains('theme-light');
          document.getElementById('ws-theme-dark').click();
          await new Promise(r => setTimeout(r, 150));
          const darkRestored = document.body.classList.contains('theme-dark');
          document.getElementById('wb-settings-close').click();
          await new Promise(r => setTimeout(r, 80));
          const closed = !window.__wbTest.isSettingsOpen();
          return { opened, lightApplied, darkRestored, closed };
        })();
      `);
      console.log('Whiteboard Settings Test:', JSON.stringify(wsRes));
      if (!wsRes.opened || !wsRes.lightApplied || !wsRes.darkRestored || !wsRes.closed) {
        throw new Error('Whiteboard Settings smoke test failed: ' + JSON.stringify(wsRes));
      }

      // Nikkud Stamp smoke test (default black + auto size + protected from Undo/Clear + deletable via Erase/Del)
      const nkSetup = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          window.__wbTest.action('toggle-nikkud');
          await new Promise(r => setTimeout(r, 100));
          const barEl = document.getElementById('nikkud-bar');
          const barVisible = !barEl.classList.contains('hidden');
          const barRect = barEl.getBoundingClientRect();
          const svgMarks = barEl.querySelectorAll('.nk-mark-btn .nk-svg-wrap').length;
          const glyphMarks = barEl.querySelectorAll('.nk-mark-btn .nk-glyph').length;
          const slot = document.querySelector('.pdf-page-slot');
          const r = slot.getBoundingClientRect();
          const st = window.__wbTest.getState();
          return {
            barVisible,
            barLeft: Math.round(barRect.left),
            barBottom: Math.round(barRect.bottom),
            svgMarks,
            glyphMarks,
            markCount: document.querySelectorAll('.nk-mark-btn').length,
            defaultColor: st.nikkudColor,
            defaultSize: st.nikkudSizeMode,
            x: Math.round(r.left + r.width * 0.5),
            y: Math.round(r.top + r.height * 0.3),
          };
        })();
      `);
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: nkSetup.x, y: nkSetup.y });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: nkSetup.x, y: nkSetup.y, button: 'left', clickCount: 1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: nkSetup.x, y: nkSetup.y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 250));
      const nkProtected = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          const afterStamp = window.__wbTest.getState().nikkudCount;
          const stampEl = document.querySelector('.pdf-nikkud-stamp');
          const stampEls = document.querySelectorAll('.pdf-nikkud-stamp').length;
          const sr = stampEl ? stampEl.getBoundingClientRect() : null;
          window.__wbTest.action('undo-highlight');
          window.__wbTest.action('clear-highlights');
          await new Promise(r => setTimeout(r, 120));
          const afterUndoClear = window.__wbTest.getState().nikkudCount;
          window.__wbTest.action('toggle-erase-highlight');
          await new Promise(r => setTimeout(r, 80));
          return {
            afterStamp,
            stampEls,
            afterUndoClear,
            eraseX: sr ? Math.round(sr.left + sr.width / 2) : null,
            eraseY: sr ? Math.round(sr.top + sr.height / 2) : null,
          };
        })();
      `);
      const eraseX = nkProtected.eraseX !== null ? nkProtected.eraseX : nkSetup.x;
      const eraseY = nkProtected.eraseY !== null ? nkProtected.eraseY : nkSetup.y;
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: eraseX, y: eraseY });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: eraseX, y: eraseY, button: 'left', clickCount: 1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: eraseX, y: eraseY, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 250));
      const nkAfterErase = await whiteboardWin.webContents.executeJavaScript(`
        (() => {
          const count = window.__wbTest.getState().nikkudCount;
          window.__wbTest.action('toggle-erase-highlight');
          return count;
        })();
      `);
      // Verify dedicated Nikkud Undo button in #nikkud-bar removes last Nikkud mark
      await whiteboardWin.webContents.executeJavaScript(`window.__wbTest.action('toggle-nikkud');`);
      await new Promise((r) => setTimeout(r, 80));
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseMove', x: nkSetup.x, y: nkSetup.y });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseDown', x: nkSetup.x, y: nkSetup.y, button: 'left', clickCount: 1 });
      whiteboardWin.webContents.sendInputEvent({ type: 'mouseUp', x: nkSetup.x, y: nkSetup.y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 200));
      const nkUndoRes = await whiteboardWin.webContents.executeJavaScript(`
        (async () => {
          const before = window.__wbTest.getState().nikkudCount;
          document.getElementById('btn-nikkud-undo').click();
          await new Promise(r => setTimeout(r, 100));
          const after = window.__wbTest.getState().nikkudCount;
          window.__wbTest.action('toggle-nikkud');
          return { before, after };
        })();
      `);
      console.log('Nikkud Stamp Test:', JSON.stringify({ ...nkSetup, ...nkProtected, nkAfterErase, nkUndoRes }));
      if (
        !nkSetup.barVisible ||
        nkSetup.barLeft > 24 ||
        nkSetup.barBottom > 800 ||
        nkSetup.svgMarks !== 8 ||
        nkSetup.glyphMarks !== 3 ||
        nkSetup.markCount !== 11 ||
        nkSetup.defaultColor !== 'black' ||
        nkSetup.defaultSize !== 'auto' ||
        nkProtected.afterStamp !== 1 ||
        nkProtected.stampEls !== 1 ||
        nkProtected.afterUndoClear !== 1 ||
        nkAfterErase !== 0 ||
        nkUndoRes.before !== 1 ||
        nkUndoRes.after !== 0
      ) {
        throw new Error('Nikkud Stamp smoke test failed');
      }

      // PIN Lock verification + lock.html presence check (no fullscreen window opened during smoke test)
      const lockHtmlExists = fs.existsSync(path.join(RENDERER_DIR, 'lock.html'));
      const wrongPinRes = lockScreen.verifyPin('0000');
      const rightPinRes = lockScreen.verifyPin(getConfig().system?.pinCode || '1234');
      console.log('PIN Lock Check:', JSON.stringify({ lockHtmlExists, wrongPinRes, rightPinRes }));
      if (!lockHtmlExists || wrongPinRes.ok !== false || rightPinRes.ok !== true) {
        throw new Error('PIN Lock smoke test failed');
      }

      if (!noProjector) {
        console.log('Running 10-second live stability test against projector...');
        let connectedOnce = false;
        for (let i = 0; i < 40; i++) {
          const st = getStreamer().getStatus();
          if (st.connected && st.stats.frames >= 2) {
            connectedOnce = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
        const startSt = getStreamer().getStatus();
        await new Promise((r) => setTimeout(r, 10000));
        const finalSt = getStreamer().getStatus();
        console.log('LIVE STABILITY RESULT:', JSON.stringify({ startFrames: startSt.stats.frames, finalSt }));
        if (!connectedOnce || !finalSt.connected || finalSt.stats.frames < 1 || finalSt.stats.reconnects > startSt.stats.reconnects) {
          throw new Error('Live stability test failed: ' + JSON.stringify(finalSt));
        }
      }

      console.log('=== SMOKE TEST PASSED ===');
      markQuitting();
      app.exit(0);
    } catch (err) {
      console.error('=== SMOKE TEST FAILED ===', err);
      markQuitting();
      app.exit(1);
    }
  }

  return { run };
}

module.exports = { createSmokeTest };
