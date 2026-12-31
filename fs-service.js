'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const IS_WIN = process.platform === 'win32';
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
  // Support both Windows and POSIX paths cleanly on any platform
  const looksPosix = dirPath.startsWith('/') && !dirPath.startsWith('//');
  const looksWin = !looksPosix && (IS_WIN || /^[a-zA-Z]:/.test(dirPath) || /^\\\\/.test(dirPath));
  if (looksWin) {
    let normalized = path.win32.normalize(dirPath);
    if (/^[a-zA-Z]:\\$/.test(normalized)) return null;
    if (normalized.endsWith('\\') && normalized.length > 3) {
      normalized = normalized.slice(0, -1);
    }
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
  let normalized = path.posix.normalize(dirPath);
  if (normalized === '/') return null;
  if (normalized.endsWith('/') && normalized.length > 1) {
    normalized = normalized.slice(0, -1);
  }
  const parent = path.posix.dirname(normalized);
  return parent === normalized ? null : parent;
}

async function listDirectory(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') {
    throw new Error('Invalid folder path');
  }
  const pMod = IS_WIN ? path.win32 : path.posix;
  const cleanPath = pMod.normalize(dirPath.trim());
  const dirents = await fsp.readdir(cleanPath, { withFileTypes: true });
  const entries = [];

  for (const dirent of dirents) {
    const name = dirent.name;
    // Skip Windows system hidden meta files, Office temporary lock files, and Linux dotfiles
    if (
      name === 'desktop.ini' ||
      name === 'Thumbs.db' ||
      name === '$RECYCLE.BIN' ||
      name === 'System Volume Information' ||
      name.startsWith('~$') ||
      (!IS_WIN && name.startsWith('.'))
    ) {
      continue;
    }
    const fullPath = pMod.join(cleanPath, name);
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

function getLinuxDrives() {
  return new Promise((resolve) => {
    execFile(
      'df',
      ['-B1', '--output=source,fstype,size,avail,target'],
      { timeout: 5000 },
      (err, stdout) => {
        const drives = [];
        const seen = new Set();
        if (!err && stdout) {
          const lines = stdout.trim().split(/\r?\n/).slice(1);
          for (const line of lines) {
            const parts = line.trim().split(/\s+/);
            if (parts.length < 5) continue;
            const fstype = parts[1].toLowerCase();
            const size = Number(parts[2]) || 0;
            const avail = Number(parts[3]) || 0;
            const target = parts.slice(4).join(' ');
            if (seen.has(target)) continue;

            const isNet = ['cifs', 'smb3', 'nfs', 'nfs4', 'fuse.gvfsd-fuse', 'fuse.sshfs'].includes(fstype) ||
              /^\/run\/user\/\d+\/gvfs/.test(target);
            const isRemovable = target.startsWith('/media/') || target.startsWith('/run/media/') || target.startsWith('/mnt/');
            const isRoot = target === '/';
            if (!isRoot && !isRemovable && !isNet) continue;

            seen.add(target);
            const label = isRoot ? 'System Disk' : (path.posix.basename(target) || target);
            drives.push({
              id: isRoot ? '/' : label,
              path: target,
              label,
              type: isNet ? 'network' : isRemovable ? 'usb' : 'local',
              size,
              freeSpace: avail,
            });
          }
        }
        if (drives.length === 0) {
          drives.push({ id: '/', path: '/', label: 'System Disk', type: 'local', size: 0, freeSpace: 0 });
        }
        resolve(drives);
      }
    );
  });
}

function getDrives() {
  if (!IS_WIN) return getLinuxDrives();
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
    ...(IS_WIN ? [] : [{ name: 'Home', path: home, icon: 'folder' }]),
    { name: 'Desktop', path: path.join(home, 'Desktop'), icon: 'desktop' },
    { name: 'Documents', path: path.join(home, 'Documents'), icon: 'documents' },
    { name: 'Downloads', path: path.join(home, 'Downloads'), icon: 'downloads' },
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
  let raw = targetPath.trim();
  if (!IS_WIN && raw.startsWith('~/')) {
    raw = path.posix.join(os.homedir(), raw.slice(2));
  }
  const pMod = IS_WIN ? path.win32 : path.posix;
  const clean = pMod.normalize(raw);
  try {
    const st = await fsp.stat(clean);
    if (!st.isDirectory()) {
      return { ok: false, isFile: true, error: 'That path is a file, not a folder.' };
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
