'use strict';
// IPC handlers: file browsing, annotations, Word->PDF conversion.
const fs = require('fs');
const path = require('path');
const { app, ipcMain, BrowserWindow } = require('electron');
const fsService = require('./fs-service');
const { convertWordToPdf, detectEngines } = require('./doc-converter');
const { SAMPLE_DIR } = require('./paths');

function registerFileIPC({ getConfig, getAnnotations, saveAnnotations, pushWhiteboardEvent }) {
  ipcMain.handle('fs:getHomeData', async () => {
    const [drives, quickFolders] = await Promise.all([
      fsService.getDrives(),
      fsService.getQuickFolders(SAMPLE_DIR),
    ]);
    return {
      drives,
      quickFolders,
      pinnedFolders: getConfig().explorer.pinnedFolders || [],
      networkShares: getConfig().explorer.networkShares || [],
      recentFiles: (getConfig().explorer.recentFiles || []).filter((r) => r && r.path && fs.existsSync(r.path)).slice(0, 6),
      sampleDir: SAMPLE_DIR,
    };
  });

  ipcMain.handle('annotations:get', (_e, filePath) => {
    const k = String(filePath || '').trim().toLowerCase();
    return k && Array.isArray(getAnnotations()[k]) ? getAnnotations()[k] : [];
  });
  ipcMain.handle('annotations:save', (_e, filePath, list) => {
    const k = String(filePath || '').trim().toLowerCase();
    if (!k) return false;
    if (!Array.isArray(list) || list.length === 0) {
      delete getAnnotations()[k];
    } else {
      getAnnotations()[k] = list;
    }
    saveAnnotations();
    return true;
  });
  ipcMain.handle('fs:listDir', async (_e, dirPath) => fsService.listDirectory(dirPath));
  ipcMain.handle('fs:validatePath', async (_e, targetPath) => fsService.validatePath(targetPath));
  ipcMain.handle('fs:readFileBytes', async (_e, filePath) => {
    const data = await fs.promises.readFile(filePath);
    return new Uint8Array(data);
  });
  ipcMain.handle('fs:openWordAsPdf', async (_e, filePath) => {
    const cacheDir = path.join(app.getPath('userData'), 'converted-pdfs');
    const preferredEngine = getConfig().explorer.wordEngine || 'auto';
    const customLoPath = getConfig().explorer.libreOfficePath || '';
    const result = await convertWordToPdf(filePath, cacheDir, async (html) => {
      const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
      try {
        await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
        return await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true });
      } finally {
        win.destroy();
      }
    }, preferredEngine, customLoPath);
    const data = await fs.promises.readFile(result.pdfPath);
    return {
      bytes: new Uint8Array(data),
      cached: result.cached,
      engine: result.engine,
    };
  });

  ipcMain.handle('word:detectEngines', async () => detectEngines(getConfig().explorer.libreOfficePath || ''));
  ipcMain.handle('word:clearCache', async () => {
    const cacheDir = path.join(app.getPath('userData'), 'converted-pdfs');
    try {
      await fs.promises.rm(cacheDir, { recursive: true, force: true });
      if (pushWhiteboardEvent) pushWhiteboardEvent('whiteboard:word-cache-cleared');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
}

module.exports = { registerFileIPC };
