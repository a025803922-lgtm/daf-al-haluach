'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const IS_WIN = process.platform === 'win32';
const WORD_EXTS = new Set(['.docx', '.doc', '.rtf', '.odt']);
const LIBREOFFICE_PATHS = IS_WIN
  ? [
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
      'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
    ]
  : [
      '/usr/bin/soffice',
      '/usr/bin/libreoffice',
      '/snap/bin/libreoffice',
      '/usr/local/bin/soffice',
    ];

const inFlight = new Map();

function isWordFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  return WORD_EXTS.has(path.extname(filePath).toLowerCase());
}

function detectRealFormat(buf, origExt = '.docx') {
  if (!buf || buf.length < 4) {
    return { format: 'unknown', ext: origExt };
  }
  // %PDF-
  if (buf.length >= 5 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d) {
    return { format: 'pdf', ext: '.pdf' };
  }
  // ZIP (real .docx / .odt)
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return { format: 'zip', ext: origExt === '.odt' ? '.odt' : '.docx' };
  }
  // OLE2 Compound Document (legacy binary .doc)
  if (
    buf.length >= 8 &&
    buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0 &&
    buf[4] === 0xa1 && buf[5] === 0xb1 && buf[6] === 0x1a && buf[7] === 0xe1
  ) {
    return { format: 'ole2', ext: '.doc' };
  }
  let start = 0;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    start = 3;
  }
  const head = buf.subarray(start, Math.min(buf.length, start + 128)).toString('utf8').trimStart();
  const lower = head.toLowerCase();
  if (lower.startsWith('{\\rtf')) {
    return { format: 'rtf', ext: '.rtf' };
  }
  if (
    lower.startsWith('<html') ||
    lower.startsWith('<!doctype') ||
    lower.startsWith('<head') ||
    lower.startsWith('<meta')
  ) {
    return { format: 'html', ext: '.html' };
  }
  if (lower.startsWith('mime-version:')) {
    return { format: 'mht', ext: '.mht' };
  }
  if (lower.startsWith('<?xml')) {
    return { format: 'xml', ext: '.xml' };
  }
  return { format: 'unknown', ext: origExt };
}

function findLibreOffice(customPath) {
  if (customPath && typeof customPath === 'string' && fs.existsSync(customPath.trim())) {
    return customPath.trim();
  }
  for (const p of LIBREOFFICE_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  const pathDirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const binNames = IS_WIN ? ['soffice.exe'] : ['soffice', 'libreoffice'];
  for (const dir of pathDirs) {
    for (const bin of binNames) {
      const candidate = path.join(dir, bin);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function detectEngines(customLibreOfficePath = '') {
  return new Promise((resolve) => {
    const libreofficePath = findLibreOffice(customLibreOfficePath);
    const hasLibreOffice = Boolean(libreofficePath);
    if (!IS_WIN) {
      resolve({ libreofficePath: libreofficePath || '', hasLibreOffice, hasWord: false });
      return;
    }
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', "$null -ne ([Type]::GetTypeFromProgID('Word.Application'))"],
      { timeout: 6000, windowsHide: true },
      (err, stdout) => {
        const hasWord = !err && String(stdout || '').trim().toLowerCase() === 'true';
        resolve({ libreofficePath: libreofficePath || '', hasLibreOffice, hasWord });
      }
    );
  });
}

function getEngineOrder(preferredEngine = 'auto') {
  if (preferredEngine === 'libreoffice') return ['libreoffice'];
  if (preferredEngine === 'word') return ['word'];
  if (preferredEngine === 'builtin') return ['builtin'];
  // Default 'auto': LibreOffice FIRST (avoids crashing Word installs), then Word COM, then built-in HTML fallback
  return ['libreoffice', 'word', 'builtin'];
}

function convertWithWordCom(srcPath, dstPath) {
  if (!IS_WIN) {
    return Promise.reject(new Error('Microsoft Word is only available on Windows'));
  }
  return new Promise((resolve, reject) => {
    const psScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$word = $null
$doc = $null
$ok = $false
$beforePids = @(Get-Process -Name WINWORD -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
try {
  $src = [string]$env:CP_SRC
  $dst = [string]$env:CP_DST
  Unblock-File -LiteralPath $src -ErrorAction SilentlyContinue
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  try { $word.AutomationSecurity = 3 } catch {}
  $missing = [Type]::Missing
  try {
    $doc = $word.Documents.Open($src, $false, $true, $false)
  } catch {
    # Retry with OpenAndRepair for legacy or slightly damaged .doc/.docx files
    $doc = $word.Documents.OpenNoRepairDialog($src, $false, $true, $false)
  }
  if (-not $doc -and $word.ProtectedViewWindows.Count -gt 0) {
    $doc = $word.ProtectedViewWindows.Item(1).Edit()
  }
  if (-not $doc) { throw 'Word returned null document' }
  try {
    $doc.ExportAsFixedFormat($dst, 17)
  } catch {
    try {
      $doc.SaveAs2($dst, 17)
    } catch {
      $doc.SaveAs([ref]$dst, [ref]17)
    }
  }
  if ((Test-Path -LiteralPath $dst) -and (Get-Item -LiteralPath $dst).Length -gt 0) { $ok = $true }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
} finally {
  if ($doc) {
    try { $doc.Close(0) } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($doc) } catch {}
  }
  if ($word) {
    try { $word.NormalTemplate.Saved = $true } catch {}
    try { $word.Quit(0) } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($word) } catch {}
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
  Start-Sleep -Milliseconds 250
  Get-Process -Name WINWORD -ErrorAction SilentlyContinue | Where-Object {
    ($beforePids -notcontains $_.Id) -and ($_.MainWindowHandle -eq 0)
  } | Stop-Process -Force -ErrorAction SilentlyContinue
}
if ($ok) { exit 0 } else { exit 1 }
`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        env: { ...process.env, CP_SRC: srcPath, CP_DST: dstPath },
        timeout: 45000,
        windowsHide: true,
      },
      (err, _stdout, stderr) => {
        if (err && !(fs.existsSync(dstPath) && fs.statSync(dstPath).size > 0)) {
          reject(new Error(`Word COM failed: ${(stderr || err.message || '').trim()}`));
          return;
        }
        resolve('word');
      }
    );
  });
}

const LO_BROKEN_BORDERS = [
  'dashDotStroked',
  'thinThickSmallGap', 'thickThinSmallGap',
  'thinThickMediumGap', 'thickThinMediumGap',
  'thinThickLargeGap', 'thickThinLargeGap',
  'thinThickThinSmallGap', 'thinThickThinMediumGap', 'thinThickThinLargeGap',
  'threeDEmboss', 'threeDEngrave',
];
const LO_BORDER_TAG_RE = new RegExp(
  `(<w:(?:top|bottom|left|right|insideH|insideV|start|end|between)\\b[^>]*?)w:val="(?:${LO_BROKEN_BORDERS.join('|')})"([^>]*>)`,
  'g'
);
const LO_BORDER_SZ_RE = /w:sz="(\d+)"/g;

function normalizeDocxBordersXml(xml) {
  if (!xml || typeof xml !== 'string') return xml;
  return xml.replace(LO_BORDER_TAG_RE, (_m, pre, post) => {
    const combined = `${pre}w:val="single"${post}`;
    return combined.replace(LO_BORDER_SZ_RE, (_sm, n) => `w:sz="${Math.min(Number(n), 16)}"`);
  });
}

function prepareDocxForLibreOffice(srcPath, dstPath) {
  if (IS_WIN) {
    return Promise.resolve(false);
  }
  return new Promise((resolve, reject) => {
    const py = [
      'import re, sys, zipfile',
      'src, dst = sys.argv[1], sys.argv[2]',
      `pat = re.compile(r'(<w:(?:top|bottom|left|right|insideH|insideV|start|end|between)\\b[^>]*?)w:val="(?:${LO_BROKEN_BORDERS.join('|')})"([^>]*>)')`,
      `sz_pat = re.compile(r'w:sz="(\\d+)"')`,
      'fix = lambda m: sz_pat.sub(lambda sm: f\'w:sz="{min(int(sm.group(1)), 16)}"\', m.group(1) + \'w:val="single"\' + m.group(2))',
      'changed = 0',
      'with zipfile.ZipFile(src, "r") as zin, zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zout:',
      '    for item in zin.infolist():',
      '        data = zin.read(item.filename)',
      '        if item.filename.startswith("word/") and item.filename.endswith(".xml"):',
      '            text = data.decode("utf-8", errors="ignore")',
      '            new_text, n = pat.subn(fix, text)',
      '            if n:',
      '                changed += n',
      '                data = new_text.encode("utf-8")',
      '        zout.writestr(item, data)',
      'sys.stdout.write(str(changed))',
    ].join('\n');
    execFile('python3', ['-c', py, srcPath, dstPath], { timeout: 20000 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(Number(String(stdout || '').trim()) > 0);
    });
  });
}

function convertWithLibreOffice(sofficePath, srcPath, outDir, expectedPdf, profileDir) {
  return new Promise((resolve, reject) => {
    const args = [];
    if (profileDir) {
      const fileUrl = 'file:///' + profileDir.replace(/\\/g, '/').replace(/^\/+/, '');
      args.push(`-env:UserInstallation=${fileUrl}`);
    }
    args.push('--headless', '--convert-to', 'pdf', '--outdir', outDir, srcPath);
    execFile(
      sofficePath,
      args,
      { timeout: 45000, windowsHide: true },
      (err, _stdout, stderr) => {
        if (err) {
          reject(new Error(`LibreOffice failed: ${(stderr || err.message || '').trim()}`));
          return;
        }
        if (!fs.existsSync(expectedPdf)) {
          reject(new Error('LibreOffice did not produce a PDF file'));
          return;
        }
        resolve('libreoffice');
      }
    );
  });
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function extractDocxXml(srcPath) {
  if (!IS_WIN) {
    return new Promise((resolve, reject) => {
      const py = "import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); sys.stdout.buffer.write(z.read('word/document.xml'))";
      execFile(
        'python3',
        ['-c', py, srcPath],
        { timeout: 15000, maxBuffer: 20 * 1024 * 1024 },
        (err, stdout) => {
          if (err) reject(err);
          else resolve(stdout);
        }
      );
    });
  }
  return new Promise((resolve, reject) => {
    const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($env:CP_SRC)
try {
  $entry = $zip.GetEntry('word/document.xml')
  if (-not $entry) { throw 'No word/document.xml found' }
  $sr = New-Object System.IO.StreamReader($entry.Open(), [System.Text.Encoding]::UTF8)
  try { [Console]::Out.Write($sr.ReadToEnd()) } finally { $sr.Dispose() }
} finally {
  $zip.Dispose()
}
`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        env: { ...process.env, CP_SRC: srcPath },
        timeout: 15000,
        maxBuffer: 20 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout) => {
        if (err) reject(err);
        else resolve(stdout);
      }
    );
  });
}

function docxXmlToHtml(xml, title) {
  const paras = xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
  const parts = [];
  for (const p of paras) {
    const isRtl = /<w:bidi\b/.test(p);
    const isHeading = /<w:pStyle[^>]*w:val="Heading/i.test(p) || /<w:pStyle[^>]*w:val="Title/i.test(p);
    const texts = [];
    const tRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g;
    let m;
    while ((m = tRegex.exec(p)) !== null) {
      if (m[0] === '<w:tab/>') texts.push('&emsp;');
      else if (m[0] === '<w:br/>') texts.push('<br/>');
      else texts.push(m[1]);
    }
    const line = texts.join('').trim();
    if (!line) {
      parts.push('<div class="spacer"></div>');
      continue;
    }
    const dirAttr = isRtl ? ' dir="rtl"' : ' dir="auto"';
    if (isHeading) parts.push(`<h2${dirAttr}>${line}</h2>`);
    else parts.push(`<p${dirAttr}>${line}</p>`);
  }
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #111827; padding: 36px 44px; line-height: 1.55; font-size: 13pt; }
  h2 { color: #0f172a; margin: 16px 0 8px; }
  p { margin: 0 0 8px; }
  .spacer { height: 8px; }
</style>
</head>
<body>${parts.join('\n')}</body>
</html>`;
}

async function convertWordToPdf(filePath, cacheDir, printHtmlToPdfFn, preferredEngine = 'auto', customLibreOfficePath = '') {
  if (!filePath || typeof filePath !== 'string') {
    throw new Error('Invalid Word document path');
  }
  const st = await fsp.stat(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const hash = crypto
    .createHash('sha1')
    .update(`${filePath}|${st.mtimeMs}|${st.size}|${preferredEngine || 'auto'}|v2`)
    .digest('hex');

  await fsp.mkdir(cacheDir, { recursive: true });
  const finalPdfPath = path.join(cacheDir, `${hash}.pdf`);

  try {
    const existing = await fsp.stat(finalPdfPath);
    if (existing.size > 0) {
      return { pdfPath: finalPdfPath, cached: true, engine: 'cache' };
    }
  } catch {}

  if (inFlight.has(hash)) {
    return inFlight.get(hash);
  }

  const job = (async () => {
    // Read raw bytes first to strip Windows NTFS Zone.Identifier and detect true file format
    const rawBytes = await fsp.readFile(filePath);
    if (rawBytes.length === 0) {
      throw new Error('File is empty (0 bytes)');
    }
    const detected = detectRealFormat(rawBytes, ext);
    if (detected.format === 'pdf') {
      await fsp.writeFile(finalPdfPath, rawBytes);
      return { pdfPath: finalPdfPath, cached: false, engine: 'direct-pdf' };
    }

    // Use ASCII temp filename with detected true extension so Word/LibreOffice never reject misnamed files
    const srcTemp = path.join(cacheDir, `src_${hash}${detected.ext}`);
    const outTemp = path.join(cacheDir, `out_${hash}.pdf`);
    let loInput = null;
    let loExpected = path.join(cacheDir, `src_${hash}.pdf`);
    const loProfileDir = path.join(cacheDir, `lo_prof_${hash}`);

    try {
      await fsp.writeFile(srcTemp, rawBytes);

      let engine = null;
      const errors = [];
      const order = getEngineOrder(preferredEngine);

      for (const candidate of order) {
        if (engine) break;
        if (candidate === 'libreoffice') {
          const soffice = findLibreOffice(customLibreOfficePath);
          if (!soffice) {
            errors.push('LibreOffice not installed');
            continue;
          }
          try {
            let convertSrc = srcTemp;
            if (!IS_WIN && detected.format === 'zip' && detected.ext === '.docx') {
              const preparedPath = path.join(cacheDir, `lo_${hash}.docx`);
              try {
                await prepareDocxForLibreOffice(srcTemp, preparedPath);
                loInput = preparedPath;
                convertSrc = preparedPath;
                loExpected = path.join(cacheDir, `lo_${hash}.pdf`);
              } catch {
                try { if (fs.existsSync(preparedPath)) await fsp.unlink(preparedPath); } catch {}
                loInput = null;
                convertSrc = srcTemp;
                loExpected = path.join(cacheDir, `src_${hash}.pdf`);
              }
            }
            await fsp.mkdir(loProfileDir, { recursive: true });
            engine = await convertWithLibreOffice(soffice, convertSrc, cacheDir, loExpected, loProfileDir);
            await fsp.rename(loExpected, outTemp);
          } catch (err) {
            errors.push(err.message);
          }
        } else if (candidate === 'word') {
          try {
            engine = await convertWithWordCom(srcTemp, outTemp);
          } catch (err) {
            errors.push(err.message);
          }
        } else if (candidate === 'builtin') {
          if (detected.format === 'zip' && detected.ext === '.docx' && typeof printHtmlToPdfFn === 'function') {
            try {
              const xml = await extractDocxXml(srcTemp);
              const html = docxXmlToHtml(xml, path.basename(filePath));
              const pdfBuf = await printHtmlToPdfFn(html);
              await fsp.writeFile(outTemp, pdfBuf);
              engine = 'builtin-html';
            } catch (err) {
              errors.push(`Built-in fallback failed: ${err.message}`);
            }
          } else if (detected.format === 'html' && typeof printHtmlToPdfFn === 'function') {
            try {
              const pdfBuf = await printHtmlToPdfFn(rawBytes.toString('utf8'));
              await fsp.writeFile(outTemp, pdfBuf);
              engine = 'builtin-html';
            } catch (err) {
              errors.push(`Built-in HTML fallback failed: ${err.message}`);
            }
          } else {
            errors.push(`Built-in converter only supports real .docx/HTML (detected ${detected.format})`);
          }
        }
      }

      if (!engine) {
        const magic = rawBytes.subarray(0, 8).toString('hex');
        throw new Error(
          `Could not convert Word document (mode=${preferredEngine || 'auto'}). ${errors.join(' | ')} [size=${rawBytes.length}B, detected=${detected.format}, magic=${magic}]`
        );
      }

      const outStat = await fsp.stat(outTemp);
      if (outStat.size <= 0) {
        throw new Error('Converted PDF is empty');
      }

      await fsp.rename(outTemp, finalPdfPath);
      return { pdfPath: finalPdfPath, cached: false, engine };
    } finally {
      try { await fsp.unlink(srcTemp); } catch {}
      try { if (loInput && fs.existsSync(loInput)) await fsp.unlink(loInput); } catch {}
      try { if (fs.existsSync(outTemp)) await fsp.unlink(outTemp); } catch {}
      try { if (fs.existsSync(loExpected)) await fsp.unlink(loExpected); } catch {}
      try { if (fs.existsSync(loProfileDir)) await fsp.rm(loProfileDir, { recursive: true, force: true }); } catch {}
    }
  })();

  inFlight.set(hash, job);
  try {
    return await job;
  } finally {
    inFlight.delete(hash);
  }
}

module.exports = {
  WORD_EXTS,
  isWordFile,
  detectRealFormat,
  normalizeDocxBordersXml,
  findLibreOffice,
  detectEngines,
  getEngineOrder,
  convertWordToPdf,
};
