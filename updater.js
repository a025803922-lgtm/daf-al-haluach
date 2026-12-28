'use strict';

const https = require('https');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');

const DEFAULT_REPO = 'a025803922-lgtm/daf-al-haluach';
const DEFAULT_BRANCH = 'main';

function parseRepoSpec(repoStr) {
  if (!repoStr || typeof repoStr !== 'string') {
    throw new Error('GitHub repository must be in the format "owner/repo"');
  }
  let s = repoStr.trim();
  s = s.replace(/^https?:\/\/github\.com\//i, '');
  s = s.replace(/\.git$/i, '');
  s = s.replace(/^\/+|\/+$/g, '');
  const parts = s.split('/').filter(Boolean);
  if (parts.length !== 2) {
    throw new Error(`Invalid GitHub repository "${repoStr}". Expected "owner/repo".`);
  }
  return { owner: parts[0], repo: parts[1] };
}

function buildGitHubUrls(owner, repo, branch = DEFAULT_BRANCH) {
  const b = encodeURIComponent(branch || DEFAULT_BRANCH);
  return {
    commitApiUrl: `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${b}`,
    zipUrl: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/archive/refs/heads/${b}.zip`,
  };
}

function isUpdateAvailable(currentSha, latestSha) {
  if (!latestSha || typeof latestSha !== 'string') return false;
  if (!currentSha || typeof currentSha !== 'string') return true;
  return currentSha.trim().toLowerCase() !== latestSha.trim().toLowerCase();
}

function httpsGetJson(url, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'DafAlHaLuach-Updater',
          'Accept': 'application/vnd.github+json',
        },
        timeout: 15000,
      },
      (res) => {
        if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && maxRedirects > 0) {
          res.resume();
          const next = new URL(res.headers.location, url).toString();
          httpsGetJson(next, maxRedirects - 1).then(resolve, reject);
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`GitHub API HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(new Error(`Invalid JSON from GitHub: ${err.message}`));
          }
        });
      }
    );
    req.on('timeout', () => { req.destroy(new Error('GitHub request timed out')); });
    req.on('error', reject);
  });
}

function downloadFileWithRedirects(url, destPath, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: { 'User-Agent': 'DafAlHaLuach-Updater' },
        timeout: 60000,
      },
      (res) => {
        if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && maxRedirects > 0) {
          res.resume();
          const next = new URL(res.headers.location, url).toString();
          downloadFileWithRedirects(next, destPath, maxRedirects - 1).then(resolve, reject);
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`Download failed with HTTP ${res.statusCode}`));
          return;
        }
        const out = fs.createWriteStream(destPath);
        res.pipe(out);
        out.on('finish', () => out.close(() => resolve(destPath)));
        out.on('error', (err) => {
          try { fs.unlinkSync(destPath); } catch {}
          reject(err);
        });
      }
    );
    req.on('timeout', () => { req.destroy(new Error('Download timed out')); });
    req.on('error', reject);
  });
}

async function checkForUpdates({ repo = DEFAULT_REPO, branch = DEFAULT_BRANCH, currentSha = '' } = {}) {
  const { owner, repo: repoName } = parseRepoSpec(repo);
  const { commitApiUrl } = buildGitHubUrls(owner, repoName, branch);
  const data = await httpsGetJson(commitApiUrl);
  const latestSha = String(data.sha || '');
  const message = String(data.commit?.message || '').split('\n')[0];
  const date = String(data.commit?.committer?.date || data.commit?.author?.date || '');
  return {
    ok: true,
    owner,
    repo: repoName,
    branch,
    latestSha,
    shortSha: latestSha.slice(0, 7),
    message,
    date,
    updateAvailable: isUpdateAvailable(currentSha, latestSha),
  };
}

function extractZip(zipPath, extractDir) {
  if (process.platform !== 'win32') {
    return new Promise((resolve, reject) => {
      const py = 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])';
      execFile(
        'python3',
        ['-c', py, zipPath, extractDir],
        { timeout: 60000 },
        (err, _stdout, stderr) => {
          if (err) reject(new Error(`Extract failed: ${(stderr || err.message || '').trim()}`));
          else resolve();
        }
      );
    });
  }
  return new Promise((resolve, reject) => {
    const ps = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::ExtractToDirectory([string]$env:CP_ZIP, [string]$env:CP_DST)
`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', ps],
      {
        env: { ...process.env, CP_ZIP: zipPath, CP_DST: extractDir },
        timeout: 60000,
        windowsHide: true,
      },
      (err, _stdout, stderr) => {
        if (err) reject(new Error(`Extract failed: ${(stderr || err.message || '').trim()}`));
        else resolve();
      }
    );
  });
}

async function downloadAndExtractUpdate({ repo = DEFAULT_REPO, branch = DEFAULT_BRANCH } = {}) {
  const { owner, repo: repoName } = parseRepoSpec(repo);
  const { zipUrl } = buildGitHubUrls(owner, repoName, branch);
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'daf-update-'));
  const zipPath = path.join(tempDir, 'update.zip');
  const extractDir = path.join(tempDir, 'extracted');
  await fsp.mkdir(extractDir, { recursive: true });

  await downloadFileWithRedirects(zipUrl, zipPath);
  await extractZip(zipPath, extractDir);

  const items = await fsp.readdir(extractDir, { withFileTypes: true });
  const dirEntry = items.find((d) => d.isDirectory());
  if (!dirEntry) {
    throw new Error('Downloaded update ZIP did not contain a project folder');
  }
  const extractedRoot = path.join(extractDir, dirEntry.name);
  return { tempDir, extractedRoot };
}

async function applyExtractedUpdate({ extractedRoot, targetDir, tempDir }) {
  let copiedCount = 0;
  const failedFiles = [];

  const copyDirRecursive = async (srcDir, dstDir, isRoot) => {
    const entries = await fsp.readdir(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (isRoot && (entry.name === 'node_modules' || entry.name === '.git')) {
        continue;
      }
      const srcPath = path.join(srcDir, entry.name);
      const dstPath = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        await copyDirRecursive(srcPath, dstPath, false);
      } else if (entry.isFile()) {
        const rel = path.relative(targetDir, dstPath);
        await fsp.mkdir(path.dirname(dstPath), { recursive: true });
        try {
          await fsp.copyFile(srcPath, dstPath);
          if (process.platform !== 'win32' && (dstPath.endsWith('.sh') || path.basename(dstPath) === 'linux-airmouse-bridge.py')) {
            await fsp.chmod(dstPath, 0o755).catch(() => {});
          }
          copiedCount++;
        } catch (err) {
          if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
            await new Promise((r) => setTimeout(r, 350));
            try {
              await fsp.copyFile(srcPath, dstPath);
              copiedCount++;
              continue;
            } catch (retryErr) {
              if (path.extname(dstPath).toLowerCase() === '.exe') {
                failedFiles.push(rel);
                continue;
              }
              throw new Error(`Failed to update ${rel}: ${retryErr.message}`);
            }
          }
          throw new Error(`Failed to update ${rel}: ${err.message}`);
        }
      }
    }
  };

  await copyDirRecursive(extractedRoot, targetDir, true);
  if (copiedCount === 0) {
    throw new Error('Update archive contained no files to copy');
  }
  const hasMain = fs.existsSync(path.join(targetDir, 'main.js'));
  const hasControl = fs.existsSync(path.join(targetDir, 'renderer', 'control.html'));
  if (!hasMain || !hasControl) {
    throw new Error('Update verification failed: missing main.js or renderer/control.html after copy');
  }
  if (tempDir) {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
  return { copiedCount, failedFiles };
}

function launchApplyScriptAndQuit({ extractedRoot, targetDir, tempDir, parentPid, relaunchExe }) {
  const scriptPath = path.join(tempDir, 'apply-update.ps1');
  const esc = (s) => String(s || '').replace(/'/g, "''");
  const psContent = `
$ErrorActionPreference = 'SilentlyContinue'
$parentPid = ${Number(parentPid) || 0}
$src = '${esc(extractedRoot)}'
$dst = '${esc(targetDir)}'
$tmp = '${esc(tempDir)}'
$exe = '${esc(relaunchExe)}'

for ($i = 0; $i -lt 40; $i++) {
  if (-not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 250
}
Stop-Process -Name 'AirMouseBridge' -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300

# Copy everything from extracted GitHub archive except node_modules and .git
Get-ChildItem -LiteralPath $src -Force | ForEach-Object {
  if ($_.Name -eq 'node_modules' -or $_.Name -eq '.git') { return }
  $target = Join-Path $dst $_.Name
  if ($_.PSIsContainer) {
    Copy-Item -LiteralPath $_.FullName -Destination $dst -Recurse -Force
  } else {
    Copy-Item -LiteralPath $_.FullName -Destination $target -Force
  }
}

$env:ELECTRON_RUN_AS_NODE = $null
if (Test-Path -LiteralPath $exe) {
  Start-Process -FilePath $exe -WorkingDirectory $dst
}
Start-Sleep -Seconds 2
Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
`;
  fs.writeFileSync(scriptPath, '\ufeff' + psContent, 'utf8');
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
    { detached: true, stdio: 'ignore', windowsHide: true }
  );
  child.unref();
}

module.exports = {
  DEFAULT_REPO,
  DEFAULT_BRANCH,
  parseRepoSpec,
  buildGitHubUrls,
  isUpdateAvailable,
  checkForUpdates,
  downloadFileWithRedirects,
  downloadAndExtractUpdate,
  applyExtractedUpdate,
  launchApplyScriptAndQuit,
};
