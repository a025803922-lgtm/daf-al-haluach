'use strict';
// IPC handlers: check for / install updates from GitHub.
const { app, ipcMain } = require('electron');
const updater = require('./updater');
const { ROOT } = require('./paths');

function registerUpdaterIPC({ getConfig, saveConfig, pushControlEvent, isBridgeRunning, startAirMouseBridge, stopAirMouseBridge, setQuitting }) {
  ipcMain.handle('updater:check', async (_e, overrideRepo) => {
    try {
      const repo = (overrideRepo || getConfig().updater.repo || updater.DEFAULT_REPO).trim();
      const branch = getConfig().updater.branch || updater.DEFAULT_BRANCH;
      const res = await updater.checkForUpdates({
        repo,
        branch,
        currentSha: getConfig().updater.lastInstalledSha || '',
      });
      pushControlEvent('control:update-status', res);
      return res;
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('updater:install', async (_e, overrideRepo) => {
    let stoppedBridge = false;
    try {
      const repo = (overrideRepo || getConfig().updater.repo || updater.DEFAULT_REPO).trim();
      const branch = getConfig().updater.branch || updater.DEFAULT_BRANCH;
      const check = await updater.checkForUpdates({
        repo,
        branch,
        currentSha: getConfig().updater.lastInstalledSha || '',
      });
      const { tempDir, extractedRoot } = await updater.downloadAndExtractUpdate({ repo, branch });
      if (isBridgeRunning()) {
        stopAirMouseBridge();
        stoppedBridge = true;
        await new Promise((r) => setTimeout(r, 350));
      }
      const applyRes = await updater.applyExtractedUpdate({
        extractedRoot,
        targetDir: ROOT,
        tempDir,
      });
      getConfig().updater.repo = repo;
      getConfig().updater.lastInstalledSha = check.latestSha || '';
      saveConfig();
      setTimeout(() => {
        setQuitting();
        delete process.env.ELECTRON_RUN_AS_NODE;
        app.relaunch();
        app.exit(0);
      }, 400);
      return {
        ok: true,
        shortSha: check.shortSha,
        copiedCount: applyRes.copiedCount,
        failedFiles: applyRes.failedFiles,
      };
    } catch (err) {
      if (stoppedBridge && !isBridgeRunning()) {
        startAirMouseBridge();
      }
      return { ok: false, error: err.message };
    }
  });
}

module.exports = { registerUpdaterIPC };
