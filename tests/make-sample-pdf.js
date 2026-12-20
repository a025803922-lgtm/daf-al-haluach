'use strict';

const fs = require('fs');
const path = require('path');

function escapePdfText(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildPageStream(lines, bgRgb, accentRgb) {
  const ops = [];
  // Page background header bar
  ops.push(`${accentRgb[0]} ${accentRgb[1]} ${accentRgb[2]} rg`);
  ops.push('0 720 612 72 re f');
  // Subtle tint body card
  ops.push(`${bgRgb[0]} ${bgRgb[1]} ${bgRgb[2]} rg`);
  ops.push('36 80 540 600 re f');
  ops.push('0.85 0.88 0.92 RG 1.5 w');
  ops.push('36 80 540 600 re S');

  for (const item of lines) {
    ops.push('BT');
    ops.push(`/F1 ${item.size} Tf`);
    ops.push(`${item.rgb[0]} ${item.rgb[1]} ${item.rgb[2]} rg`);
    ops.push(`${item.x} ${item.y} Td`);
    ops.push(`(${escapePdfText(item.text)}) Tj`);
    ops.push('ET');
  }
  return ops.join('\n');
}

function buildSimplePdf(pageStreams) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length; // 1-based object number
  };

  const catalogId = addObj(''); // placeholder 1
  const pagesId = addObj(''); // placeholder 2
  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const pageIds = [];
  for (const stream of pageStreams) {
    const contentId = addObj(
      `<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`
    );
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objects.length + 1}\n`;
  out += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    out += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}

const page1 = buildPageStream([
  { x: 54, y: 746, size: 24, rgb: [1, 1, 1], text: 'Classroom Projector Studio - Page 1' },
  { x: 64, y: 630, size: 22, rgb: [0.06, 0.09, 0.16], text: 'Welcome to Your Whiteboard Viewer' },
  { x: 64, y: 580, size: 15, rgb: [0.2, 0.25, 0.33], text: 'Only this big-icon File Explorer and PDF Viewer appear on' },
  { x: 64, y: 556, size: 15, rgb: [0.2, 0.25, 0.33], text: 'your Sony VPL-EW575 projector. No Windows taskbar, no' },
  { x: 64, y: 532, size: 15, rgb: [0.2, 0.25, 0.33], text: 'browsers, and no floating Sony controller toolbar.' },
  { x: 64, y: 470, size: 18, rgb: [0.01, 0.52, 0.78], text: 'AirMouse Controls:' },
  { x: 76, y: 434, size: 14, rgb: [0.06, 0.09, 0.16], text: '- Volume Up / Down  : Zoom In / Zoom Out' },
  { x: 76, y: 406, size: 14, rgb: [0.06, 0.09, 0.16], text: '- Scroll Up / Down  : Smooth Scroll Pages' },
  { x: 76, y: 378, size: 14, rgb: [0.06, 0.09, 0.16], text: '- Left Click        : Open / Select / Drag Pan' },
  { x: 76, y: 350, size: 14, rgb: [0.06, 0.09, 0.16], text: '- Right Click       : Back (Explorer) or Quick Menu (PDF)' },
  { x: 76, y: 322, size: 14, rgb: [0.06, 0.09, 0.16], text: '- Fullscreen Button : Pure Fullscreen PDF Mode' },
  { x: 64, y: 120, size: 13, rgb: [0.39, 0.45, 0.55], text: 'Direct LAN Stream: 1280 x 800 WXGA | Auto-Reconnect Enabled' },
], [0.97, 0.98, 1], [0.01, 0.52, 0.78]);

const page2 = buildPageStream([
  { x: 54, y: 746, size: 24, rgb: [1, 1, 1], text: 'Classroom Projector Studio - Page 2' },
  { x: 64, y: 630, size: 22, rgb: [0.06, 0.09, 0.16], text: 'Zoom & Readability Test Page' },
  { x: 64, y: 575, size: 15, rgb: [0.2, 0.25, 0.33], text: 'Use Volume Up on your AirMouse to zoom in on fine text:' },
  { x: 64, y: 525, size: 20, rgb: [0.75, 0.07, 0.24], text: 'Formula:  E = m * c^2   |   a^2 + b^2 = c^2' },
  { x: 64, y: 470, size: 12, rgb: [0.06, 0.09, 0.16], text: 'Small note (12pt): Zooming in renders crisp vector text using PDF.js.' },
  { x: 64, y: 440, size: 10, rgb: [0.2, 0.25, 0.33], text: 'Fine print (10pt): Left-click and drag to pan around while zoomed in.' },
  { x: 64, y: 380, size: 16, rgb: [0.06, 0.52, 0.44], text: 'PC Screen Stays 100% Normal Windows!' },
  { x: 64, y: 346, size: 14, rgb: [0.2, 0.25, 0.33], text: 'Press Ctrl+Shift+M anytime on the PC keyboard to toggle' },
  { x: 64, y: 322, size: 14, rgb: [0.2, 0.25, 0.33], text: 'AirMouse Isolation between Whiteboard and Windows Desktop.' },
], [0.97, 1, 0.99], [0.06, 0.46, 0.43]);

const page3 = buildPageStream([
  { x: 54, y: 746, size: 24, rgb: [1, 1, 1], text: 'Classroom Projector Studio - Page 3' },
  { x: 64, y: 630, size: 22, rgb: [0.06, 0.09, 0.16], text: 'Network Folders & Auto-Reconnect' },
  { x: 64, y: 575, size: 15, rgb: [0.2, 0.25, 0.33], text: '1. Browse all local drives, USB sticks, mapped network' },
  { x: 64, y: 550, size: 15, rgb: [0.2, 0.25, 0.33], text: '   drives, and custom UNC shares (\\\\server\\share).' },
  { x: 64, y: 505, size: 15, rgb: [0.2, 0.25, 0.33], text: '2. If the projector restarts or drops LAN, the built-in' },
  { x: 64, y: 480, size: 15, rgb: [0.2, 0.25, 0.33], text: '   streamer reconnects automatically within seconds.' },
  { x: 64, y: 435, size: 15, rgb: [0.2, 0.25, 0.33], text: '3. Right-click anywhere in PDF View to open the big' },
  { x: 64, y: 410, size: 15, rgb: [0.2, 0.25, 0.33], text: '   AirMouse Quick Menu overlay - even in Pure Fullscreen.' },
  { x: 64, y: 120, size: 13, rgb: [0.39, 0.45, 0.55], text: 'End of Sample Guide (Page 3 of 3)' },
], [1, 0.98, 0.95], [0.85, 0.47, 0.02]);

const outDir = path.join(__dirname, '..', 'sample-pdfs');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'Welcome Classroom Guide.pdf');
fs.writeFileSync(outFile, buildSimplePdf([page1, page2, page3]));
console.log('Generated sample PDF:', outFile, fs.statSync(outFile).size, 'bytes');
