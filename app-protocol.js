'use strict';
// Serves the renderer, pdf.js and assets over the privileged app:// scheme.
const fs = require('fs');
const path = require('path');
const { protocol } = require('electron');
const { RENDERER_DIR, PDFJS_DIR, ASSETS_DIR } = require('./paths');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.icc': 'application/octet-stream',
  '.wasm': 'application/wasm',
};

function registerAppProtocol() {
  protocol.handle('app', (request) => {
    try {
      const url = new URL(request.url);
      let reqPath = decodeURIComponent(url.pathname || '/');
      if (reqPath === '/') reqPath = '/whiteboard.html';

      let baseDir = RENDERER_DIR;
      let relPath = reqPath.replace(/^\/+/, '');

      if (relPath.startsWith('vendor/pdfjs/')) {
        baseDir = PDFJS_DIR;
        relPath = relPath.slice('vendor/pdfjs/'.length);
      } else if (relPath.startsWith('assets/')) {
        baseDir = ASSETS_DIR;
        relPath = relPath.slice('assets/'.length);
      }

      const fullPath = path.resolve(baseDir, relPath);
      if (!fullPath.startsWith(path.resolve(baseDir))) {
        return new Response('Forbidden', { status: 403 });
      }
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        return new Response('Not Found', { status: 404 });
      }
      const data = fs.readFileSync(fullPath);
      const ext = path.extname(fullPath).toLowerCase();
      return new Response(data, {
        status: 200,
        headers: {
          'content-type': MIME_TYPES[ext] || 'application/octet-stream',
          'access-control-allow-origin': '*',
          'cache-control': 'no-cache',
        },
      });
    } catch (err) {
      return new Response(String(err.message || err), { status: 500 });
    }
  });
}

module.exports = { registerAppProtocol };
