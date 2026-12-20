'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.svg']);
const WORD_EXTS = new Set(['.docx', '.doc', '.rtf', '.odt']);

function classifyFile(name, isDirectory) {
  if (isDirectory) return 'folder';
  const ext = path.extname(name || '').toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (WORD_EXTS.has(ext)) return 'word';
  if (IMAGE_EXTS.has(ext)) return 'image';
  return 'other';
}

const TYPE_RANK = {
  folder: 0,
  pdf: 1,
  word: 2,
  image: 3,
  other: 4,
};

function sortEntries(entries) {
  return [...entries].sort((a, b) => {
    const ra = TYPE_RANK[a.type] ?? 4;
    const rb = TYPE_RANK[b.type] ?? 4;
    if (ra !== rb) return ra - rb;
    return String(a.name).localeCompare(String(b.name), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });
}

function getParentPath(dirPath) {
  if (!dirPath) return null;
  let normalized = path.win32.normalize(dirPath);
  // Strip trailing backslash except for drive root like C:\
  if (/^[a-zA-Z]:\\$/.test(normalized)) return null;
  if (normalized.endsWith('\\') && normalized.length > 3) {
    normalized = normalized.slice(0, -1);
  }
  // UNC root like \\server\share -> parent is null (Home)
  if (/^\\\\[^\\]+\\[^\\]+$/.test(normalized)) {
    return null;
  }
  let parent = path.win32.dirname(normalized);
  if (parent === normalized || parent === '.' || parent === '\\') return null;
  if (parent.endsWith('\\') && !/^[a-zA-Z]:\\$/.test(parent)) {
    parent = parent.slice(0, -1);
  }
  return parent;
}

async function listDirectory(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') {
    throw new Error('Invalid folder path');
  }
  const cleanPath = path.win32.normalize(dirPath.trim());
  const dirents = await fsp.readdir(cleanPath, { withFileTypes: true });
  const entries = [];

  for (const dirent of dirents) {
    const name = dirent.name;
    // Skip Windows system hidden meta files & Office temporary lock files
    if (name === 'desktop.ini' || name === 'Thumbs.db' || name === '$RECYCLE.BIN' || name === 'System Volume Information' || name.startsWith('~$')) {
      continue;
    }
    const fullPath = path.win32.join(cleanPath, name);
    let isDir = dirent.isDirectory();
    let size = 0;
    let mtimeMs = 0;
    try {
      const st = await fsp.stat(fullPath);
      isDir = st.isDirectory();
      size = isDir ? 0 : st.size;
      mtimeMs = st.mtimeMs;
    } catch {
      // Skip unreadable/broken symlinks without failing the whole folder
      continue;
    }
    entries.push({
      name,
      path: fullPath,
      type: classifyFile(name, isDir),
      ext: isDir ? '' : path.extname(name).toLowerCase(),
      size,
      mtimeMs,
    });
  }

  return {
    path: cleanPath,
    parentPath: getParentPath(cleanPath),
    entries: sortEntries(entries),
  };
}

function mapDriveType(driveTypeNum) {
  switch (Number(driveTypeNum)) {
    case 2: return 'usb';
    case 3: return 'local';
    case 4: return 'network';
    case 5: return 'optical';
    default: return 'local';
  }
}

function getDrives() {
  return new Promise((resolve) => {
    const psCmd =
      "Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,DriveType,Size,FreeSpace | ConvertTo-Json -Compress";
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCmd],
      { timeout: 6000, windowsHide: true },
      async (err, stdout) => {
        if (!err && stdout && stdout.trim()) {
          try {
            const parsed = JSON.parse(stdout.trim());
            const arr = Array.isArray(parsed) ? parsed : [parsed];
            const drives = arr
              .filter((d) => d && d.DeviceID)
              .map((d) => ({
                id: d.DeviceID,
                path: d.DeviceID.endsWith('\\') ? d.DeviceID : `${d.DeviceID}\\`,
                label: d.VolumeName || '',
                type: mapDriveType(d.DriveType),
                size: Number(d.Size) || 0,
                freeSpace: Number(d.FreeSpace) || 0,
              }));
            resolve(drives);
            return;
          } catch {}
        }
        // Fallback: probe drive letters A:-Z:
        const found = [];
        for (let code = 67; code <= 90; code++) {
          const letter = String.fromCharCode(code);
          const p = `${letter}:\\`;
          try {
            await fsp.access(p, fs.constants.R_OK);
            found.push({
              id: `${letter}:`,
              path: p,
              label: '',
              type: 'local',
              size: 0,
              freeSpace: 0,
            });
          } catch {}
        }
        resolve(found);
      }
    );
  });
}

async function getQuickFolders(sampleDir) {
  const home = os.homedir();
  const candidates = [
    { name: 'Desktop', path: path.win32.join(home, 'Desktop'), icon: 'desktop' },
    { name: 'Documents', path: path.win32.join(home, 'Documents'), icon: 'documents' },
    { name: 'Downloads', path: path.win32.join(home, 'Downloads'), icon: 'downloads' },
  ];
  if (sampleDir) {
    candidates.unshift({ name: 'Sample PDFs', path: sampleDir, icon: 'samples' });
  }
  const existing = [];
  for (const c of candidates) {
    try {
      const st = await fsp.stat(c.path);
      if (st.isDirectory()) existing.push(c);
    } catch {}
  }
  return existing;
}

async function validatePath(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') {
    return { ok: false, error: 'Please enter a folder path.' };
  }
  const clean = path.win32.normalize(targetPath.trim());
  try {
    const st = await fsp.stat(clean);
    if (!st.isDirectory()) {
      return { ok: false, error: 'That path is a file, not a folder.' };
    }
    await fsp.readdir(clean);
    return { ok: true, path: clean };
  } catch (err) {
    return { ok: false, error: err.message || 'Folder not accessible' };
  }
}

module.exports = {
  classifyFile,
  sortEntries,
  getParentPath,
  listDirectory,
  getDrives,
  getQuickFolders,
  validatePath,
};
