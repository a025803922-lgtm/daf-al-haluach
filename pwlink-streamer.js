'use strict';

const net = require('net');
const EventEmitter = require('events');

const DEFAULT_HOST = '10.0.0.211';
const CTRL_PORT = 5500;
const RFB_PORT = 28797;

// 0x82 + version(0,0,1) + 0x11 + port 28797 (0x707d, BE) + 0x01
function buildAnnounce(rfbPort = RFB_PORT) {
  const buf = Buffer.alloc(8);
  buf[0] = 0x82;
  buf[1] = 0x00;
  buf[2] = 0x00;
  buf[3] = 0x01;
  buf[4] = 0x11;
  buf.writeUInt16BE(rfbPort, 5);
  buf[7] = 0x01;
  return buf;
}

// Precomputed AES-128-ECB responses for no-login-code pwLink projectors (indexed by C & 7)
const AUTH_HEX = [
  'dded5152404edfdc1343ffdc0073f27a34d8345373b92a96f9c82504f0168985',
  '3d62a51ee1ae1550228366414c5ec68b0b3dac4e05bc734f10b3bc5662b9539d',
  '3349fc966017596c04c620d2608c0a2b6325f198b204a7c4478bf2318602be96',
  'a67a8602e789befbd8edf263f67e9747f428e87810f6cfdcca9862137e9eb90b',
  '396ee270726742e902a7383fde388b2f641b77f3946fa3f25b0c1405aaab9f82',
  'e9cb1770d093c10f00ade5755f443e3b4b13a4fc0101967ba7194814ae260875',
  '35770d0f2dd3564a44aad91dc81b58a41c43e5758a01d0555093d7664c374ec8',
  'c2ca28b9c7a64cea6e4590942529150ee32730f5e5dbebdcf8e7644f60377069',
];
const AUTH_TRAILER = Buffer.from('28f5', 'hex');

function authResponse(challenge) {
  const c = challenge & 0xff;
  return Buffer.concat([
    Buffer.from([c]),
    Buffer.from(AUTH_HEX[c & 7], 'hex'),
    AUTH_TRAILER,
  ]);
}

// 98-byte RFB ServerInit prefix template (from pwLink capture)
const PREFIX_HEX =
  '505741203030302e3030310a0300524642203030332e3031330a00010f010100040003000000000000000000000000000000000000000000000000105265646d692d3234303543525046444704000300820e0300000c000100000066000400030096';

function buildPrefix(width = 1280, height = 800) {
  const buf = Buffer.from(PREFIX_HEX, 'hex');
  // Patch the three (width, height) u16BE pairs verified in the 98-byte template:
  // Offset 32..35: 0400 0300 (1024x768)
  // Offset 76..79? Let's verify exact offsets programmatically!
  // Let's inspect template offsets explicitly:
  // 0..11  "PWA 000.001\n" (12)
  // 12..13 03 00 (2)
  // 14..25 "RFB 003.013\n" (12)
  // 26..31 00 01 0f 01 01 00 (6) -> offset 32..35 is 0400 0300? Wait, verify bytes!
  const pairs = [];
  for (let i = 0; i <= buf.length - 4; i++) {
    if (buf[i] === 0x04 && buf[i + 1] === 0x00 && buf[i + 2] === 0x03 && buf[i + 3] === 0x00) {
      pairs.push(i);
    }
  }
  for (const off of pairs) {
    buf.writeUInt16BE(width, off);
    buf.writeUInt16BE(height, off + 2);
  }
  return buf;
}

const KEEPALIVE = Buffer.from([0x96]);
const EMPTY_UPDATE = Buffer.from([0x00, 0x00, 0x00, 0x00]); // msgType=0, pad=0, numRects=0

function encodeVarint(n) {
  const out = [];
  let v = n >>> 0;
  while (true) {
    const b = v & 0x7f;
    v >>>= 7;
    out.push(v ? (b | 0x80) : b);
    if (!v) break;
  }
  return Buffer.from(out);
}

function buildFramePacket(jpegBytes, width, height) {
  const header = Buffer.alloc(17);
  header[0] = 0x00; // msgType = FramebufferUpdate
  header[1] = 0x00; // pad
  header.writeUInt16BE(1, 2); // numRects = 1
  header.writeUInt16BE(0, 4); // x = 0
  header.writeUInt16BE(0, 6); // y = 0
  header.writeUInt16BE(width, 8);
  header.writeUInt16BE(height, 10);
  header.writeUInt32BE(0x20, 12); // encoding = JPEG (4 bytes BE)
  header[16] = 0x90; // JPEG sub-header marker
  return Buffer.concat([header, encodeVarint(jpegBytes.length), jpegBytes]);
}

function checkJpegIsBaseline420(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return { valid: false, baseline: false, subsampling420: false, reason: 'Not a JPEG' };
  }
  let i = 2;
  while (i < buf.length - 1) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (i + 3 >= buf.length) break;
    const segLen = buf.readUInt16BE(i + 2);
    if (marker === 0xc0) {
      // SOF0 (Baseline DCT)
      if (i + 2 + segLen > buf.length) break;
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      const comps = buf[i + 9];
      if (comps >= 3) {
        const ySamp = buf[i + 11];
        const cbSamp = buf[i + 14];
        const crSamp = buf[i + 17];
        const is420 = ySamp === 0x22 && cbSamp === 0x11 && crSamp === 0x11;
        return {
          valid: true,
          baseline: true,
          subsampling420: is420,
          width,
          height,
          sampling: [ySamp, cbSamp, crSamp].map((b) => '0x' + b.toString(16)),
        };
      }
      return { valid: true, baseline: true, subsampling420: false, width, height, comps };
    }
    if (marker === 0xc1 || marker === 0xc2) {
      return { valid: true, baseline: false, subsampling420: false, marker: '0x' + marker.toString(16) };
    }
    i += 2 + segLen;
  }
  return { valid: false, baseline: false, subsampling420: false, reason: 'SOF marker not found' };
}

function parseFramebufferUpdateRequests(buf) {
  const reqs = [];
  let i = 0;
  while (i + 10 <= buf.length) {
    if (buf[i] === 0x03 && (buf[i + 1] === 0x00 || buf[i + 1] === 0x01)) {
      const inc = buf[i + 1];
      const x = buf.readUInt16BE(i + 2);
      const y = buf.readUInt16BE(i + 4);
      const w = buf.readUInt16BE(i + 6);
      const h = buf.readUInt16BE(i + 8);
      if (w >= 64 && w <= 4096 && h >= 64 && h <= 4096 && x === 0 && y === 0) {
        reqs.push({ incremental: inc, x, y, width: w, height: h });
        i += 10;
        continue;
      }
    }
    i++;
  }
  const remainder = i < buf.length ? buf.subarray(i) : Buffer.alloc(0);
  // Keep at most last 16 bytes so partial 10-byte requests survive across chunks
  return { reqs, remainder: remainder.length > 16 ? remainder.subarray(remainder.length - 16) : remainder };
}

class PwLinkStreamer extends EventEmitter {
  constructor(options = {}) {
    super();
    this.host = options.host || DEFAULT_HOST;
    this.ctrlPort = options.ctrlPort || CTRL_PORT;
    this.rfbPort = options.rfbPort || RFB_PORT;
    this.width = options.width || 1280;
    this.height = options.height || 800;
    this.autoConnect = options.autoConnect !== false;
    this.keepaliveMs = options.keepaliveMs || 2000;
    this.dialbackTimeoutMs = options.dialbackTimeoutMs || 8000;
    this.stallTimeoutMs = options.stallTimeoutMs || 15000;
    this.periodicFullRefreshMs = options.periodicFullRefreshMs || 15000;

    this._running = false;
    this._connected = false;
    this._status = 'stopped';
    this._message = 'Stopped';
    this._currentJpeg = null;
    this._lastSentJpeg = null;
    this._frameDirty = false;
    this._waitingDrain = false;
    this._pendingReqs = [];
    this._firstReqLogged = false;
    this._firstFrameLogged = false;
    this._lastReqAt = 0;
    this._lastSentBytes = 0;
    this._lastReqSize = null;
    this._lastFrameSentAt = 0;
    this._lastFullJpegSentAt = 0;
    this._postConnectFullLeft = 0;
    this.minFullIntervalMs = options.minFullIntervalMs || 36;
    this._baseMinFullIntervalMs = this.minFullIntervalMs;
    this.maxBytesPerMs = options.maxBytesPerMs || 1560;
    this._lastSentBytes = 0;
    this.idleUpdateMs = options.idleUpdateMs || 1200;
    this._frameTimes = [];
    this._logs = [];
    this._reconnectTimer = null;
    this._paceTimer = null;
    this._loopTimer = null;
    this._keepaliveTimer = null;
    this._ctrlSocket = null;
    this._rfbServer = null;
    this._rfbSocket = null;
    this._sessionStartAt = 0;
    this._backoffMs = 1000;
    this._sessionId = 0; // bumped on every teardown/start so events from old sessions are ignored

    this.stats = {
      frames: 0,
      reqs: 0,
      reconnects: 0,
      fps: 0,
      width: this.width,
      height: this.height,
      lastChallenge: null,
      lastReqWidth: null,
      lastReqHeight: null,
      lastError: null,
      lastConnectedAt: null,
      lastJpegQuality: null,
      lastJpegBytes: 0,
    };
  }

  _log(msg) {
    const entry = `[${new Date().toLocaleTimeString()}] ${msg}`;
    this._logs.push(entry);
    if (this._logs.length > 50) this._logs.shift();
    this.emit('log', entry);
  }

  _setStatus(status, message) {
    this._status = status;
    this._message = message;
    this.emit('status', this.getStatus());
  }

  getStatus() {
    const now = Date.now();
    this._frameTimes = this._frameTimes.filter((t) => now - t < 2000);
    this.stats.fps = Math.round((this._frameTimes.length / 2) * 10) / 10;
    this.stats.width = this.width;
    this.stats.height = this.height;
    return {
      status: this._status,
      connected: this._connected,
      message: this._message,
      host: this.host,
      ctrlPort: this.ctrlPort,
      rfbPort: this.rfbPort,
      width: this.width,
      height: this.height,
      autoConnect: this.autoConnect,
      stats: { ...this.stats },
      logs: [...this._logs],
    };
  }

  setFrame(jpegBuffer, quality = null) {
    if (!Buffer.isBuffer(jpegBuffer) || jpegBuffer.length === 0) return;
    if (quality !== null) this.stats.lastJpegQuality = quality;
    this.stats.lastJpegBytes = jpegBuffer.length;
    if (this._lastSentJpeg && jpegBuffer.equals(this._lastSentJpeg)) {
      return; // Identical frame — skip redundant JPEG send to prevent projector flicker
    }
    this._currentJpeg = jpegBuffer;
    this._frameDirty = true;
    this._trySendFrame();
  }

  forceNextFrame() {
    this._lastSentJpeg = null;
    this._frameDirty = Boolean(this._currentJpeg);
    this._trySendFrame();
  }

  stepBackPacing(stepMs = 15, maxMs = 75) {
    this.minFullIntervalMs = Math.min(maxMs, this.minFullIntervalMs + stepMs);
    return this.minFullIntervalMs;
  }

  _getEffectiveMinIntervalMs() {
    const byteIntervalMs = this._lastSentBytes > 0
      ? Math.min(65, Math.round(this._lastSentBytes / this.maxBytesPerMs))
      : 0;
    return Math.max(this.minFullIntervalMs, byteIntervalMs);
  }

  msUntilReady() {
    if (!this._connected || !this._rfbSocket || this._rfbSocket.destroyed) return 0;
    const effectiveMin = this._getEffectiveMinIntervalMs();
    const paceWait = Math.max(0, effectiveMin - (Date.now() - this._lastFullJpegSentAt));
    if (this._waitingDrain || this._rfbSocket.writableLength > 0) return Math.max(20, paceWait);
    if (this._pendingReqs.length === 0) return Math.max(12, paceWait);
    return paceWait;
  }

  updateConfig(cfg = {}) {
    let needsRestart = false;
    if (cfg.host && cfg.host !== this.host) {
      this.host = cfg.host;
      needsRestart = true;
    }
    if (cfg.ctrlPort && cfg.ctrlPort !== this.ctrlPort) {
      this.ctrlPort = cfg.ctrlPort;
      needsRestart = true;
    }
    if (cfg.rfbPort && cfg.rfbPort !== this.rfbPort) {
      this.rfbPort = cfg.rfbPort;
      needsRestart = true;
    }
    if (cfg.width && cfg.width !== this.width) {
      this.width = cfg.width;
      needsRestart = true;
    }
    if (cfg.height && cfg.height !== this.height) {
      this.height = cfg.height;
      needsRestart = true;
    }
    if (typeof cfg.autoConnect === 'boolean') {
      this.autoConnect = cfg.autoConnect;
    }
    if (needsRestart && this._running) {
      this.minFullIntervalMs = this._baseMinFullIntervalMs;
      this._log(`Config changed (${this.host} ${this.width}x${this.height}), reconnecting...`);
      this.reconnectNow();
    }
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._backoffMs = 1000;
    this._log(`Starting pwLink streamer -> ${this.host}:${this.ctrlPort} (${this.width}x${this.height})`);
    this._startSession();
  }

  stop() {
    this._running = false;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    this._teardownSession();
    this._setStatus('stopped', 'Stopped');
  }

  reconnectNow() {
    if (!this._running) {
      this.start();
      return;
    }
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    this._backoffMs = 1000;
    this.minFullIntervalMs = this._baseMinFullIntervalMs;
    this._teardownSession();
    this.stats.reconnects++;
    this._log('Manual reconnect triggered');
    this._startSession();
  }

  _teardownSession() {
    this._sessionId++; // invalidate any late events (close/error/timers) of the session being torn down
    this._connected = false;
    this._pendingReqs = [];
    this._waitingDrain = false;
    this._lastSentJpeg = null;
    this._frameDirty = Boolean(this._currentJpeg);
    this._firstReqLogged = false;
    this._firstFrameLogged = false;
    this._lastReqAt = 0;
    this._lastSentBytes = 0;
    if (this._paceTimer) {
      clearTimeout(this._paceTimer);
      this._paceTimer = null;
    }
    if (this._keepaliveTimer) {
      clearInterval(this._keepaliveTimer);
      this._keepaliveTimer = null;
    }
    if (this._loopTimer) {
      clearInterval(this._loopTimer);
      this._loopTimer = null;
    }
    if (this._rfbSocket) {
      try { this._rfbSocket.destroy(); } catch {}
      this._rfbSocket = null;
    }
    if (this._ctrlSocket) {
      try { this._ctrlSocket.destroy(); } catch {}
      this._ctrlSocket = null;
    }
    if (this._rfbServer) {
      try { this._rfbServer.close(); } catch {}
      this._rfbServer = null;
    }
  }

  _scheduleReconnect(reason) {
    const livedMs = this._sessionStartAt ? Date.now() - this._sessionStartAt : 0;
    const hadSentFrame = this._firstFrameLogged;
    this._teardownSession();
    if (hadSentFrame && livedMs > 0 && livedMs < 15000 && /ECONNRESET|closed stream/i.test(reason || '')) {
      this.emit('fastReset', {
        reason: reason || '',
        livedMs,
        lastJpegBytes: this.stats.lastJpegBytes,
        lastJpegQuality: this.stats.lastJpegQuality,
      });
    }
    if (!this._running) return;
    if (!this.autoConnect) {
      this._setStatus('disconnected', reason || 'Disconnected');
      return;
    }
    this._backoffMs = livedMs > 5000 ? 1000 : Math.min(this._backoffMs + 1000, 5000);
    this.stats.lastError = reason || null;
    this.stats.reconnects++;
    this._log(`Reconnecting in ${this._backoffMs / 1000}s (${reason || 'session ended'})`);
    this._setStatus('reconnecting', `Reconnecting (${reason || 'retry'})...`);
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      if (this._running) this._startSession();
    }, this._backoffMs);
  }

  _trySendFrame() {
    if (!this._connected || !this._rfbSocket || this._rfbSocket.destroyed) return;
    if (this._waitingDrain) return;
    if (this._rfbSocket.writableLength > 0) {
      this._waitingDrain = true;
      this._rfbSocket.once('drain', () => {
        this._waitingDrain = false;
        this._trySendFrame();
      });
      return;
    }
    if (this._pendingReqs.length === 0 || !this._currentJpeg) return;

    const req = this._pendingReqs[0];
    const now = Date.now();
    const forcePostConnect = this._postConnectFullLeft > 0 && now - this._lastFullJpegSentAt >= 500;
    const forcePeriodicRefresh = this._lastFullJpegSentAt > 0 && now - this._lastFullJpegSentAt >= this.periodicFullRefreshMs;
    const shouldSendFull = req.incremental === 0 || this._frameDirty || forcePostConnect || forcePeriodicRefresh;

    try {
      if (shouldSendFull) {
        const effectiveMin = this._getEffectiveMinIntervalMs();
        const sinceLastFull = now - this._lastFullJpegSentAt;
        if (sinceLastFull < effectiveMin) {
          if (!this._paceTimer) {
            const waitMs = Math.max(1, effectiveMin - sinceLastFull);
            this._paceTimer = setTimeout(() => {
              this._paceTimer = null;
              this._trySendFrame();
            }, waitMs);
          }
          return;
        }
        if (this._paceTimer) {
          clearTimeout(this._paceTimer);
          this._paceTimer = null;
        }
        const pkt = buildFramePacket(this._currentJpeg, this.width, this.height);
        const ok = this._rfbSocket.write(pkt);
        if (!this._firstFrameLogged) {
          this._firstFrameLogged = true;
          const kb = Math.round(this._currentJpeg.length / 1024);
          const qTag = this.stats.lastJpegQuality ? ` (Q${this.stats.lastJpegQuality})` : '';
          this._log(`First frame sent: ${kb} KB${qTag}`);
        }
        this._pendingReqs.shift();
        this._lastSentJpeg = this._currentJpeg;
        this._lastSentBytes = this._currentJpeg.length;
        this._frameDirty = false;
        if (this._postConnectFullLeft > 0) this._postConnectFullLeft--;
        this._lastFullJpegSentAt = now;
        this._lastFrameSentAt = now;
        this.stats.frames++;
        this._frameTimes.push(now);
        if (!ok) {
          this._waitingDrain = true;
          this._rfbSocket.once('drain', () => {
            this._waitingDrain = false;
            this._trySendFrame();
          });
        }
      } else if (now - req.receivedAt >= this.idleUpdateMs) {
        // Screen unchanged — send valid 0-rect update so projector stays synced with zero flash
        const ok = this._rfbSocket.write(EMPTY_UPDATE);
        this._pendingReqs.shift();
        this._lastFrameSentAt = now;
        if (!ok) {
          this._waitingDrain = true;
          this._rfbSocket.once('drain', () => {
            this._waitingDrain = false;
            this._trySendFrame();
          });
        }
      }
    } catch (err) {
      this._scheduleReconnect(`Send error: ${err.message}`);
    }
  }

  _startSession() {
    this._setStatus('connecting', `Connecting to ${this.host}...`);
    this._sessionStartAt = 0;

    const sid = ++this._sessionId;
    let sessionClosed = false;
    const failOnce = (reason) => {
      if (sessionClosed) return;
      sessionClosed = true;
      clearTimeout(dialbackTimer);
      // A newer session (manual reconnect / config change) already replaced this one: do nothing.
      if (sid !== this._sessionId) return;
      this._scheduleReconnect(reason);
    };

    const dialbackTimer = setTimeout(() => {
      failOnce(`No dial-back from projector on TCP ${this.rfbPort}`);
    }, this.dialbackTimeoutMs);

    // 1. Start listening on RFB_PORT BEFORE announcing
    const srv = net.createServer((sock) => {
      if (sessionClosed || sid !== this._sessionId || this._rfbSocket) {
        try { sock.destroy(); } catch {}
        return;
      }
      clearTimeout(dialbackTimer);
      this._rfbSocket = sock;
      sock.setNoDelay(true);
      sock.setKeepAlive(true, 3000);
      const dialAt = Date.now();
      this._sessionStartAt = dialAt;
      this._lastFrameSentAt = dialAt;
      this._lastReqAt = dialAt;
      this._firstFrameLogged = false;
      this._lastSentJpeg = null;
      this._frameDirty = Boolean(this._currentJpeg);
      this._postConnectFullLeft = 3;
      this._connected = true;
      this.stats.lastConnectedAt = new Date().toISOString();
      this.stats.lastError = null;
      const prefix = buildPrefix(this.width, this.height);
      sock.write(prefix);
      this._log(`Projector dialed back from ${sock.remoteAddress}:${sock.remotePort} (sent ${prefix.length}B prefix for ${this.width}x${this.height})`);
      this._setStatus('connected', `Streaming to ${this.host} (${this.width}x${this.height})`);

      let recvBuf = Buffer.alloc(0);
      sock.on('data', (chunk) => {
        recvBuf = Buffer.concat([recvBuf, chunk]);
        const { reqs, remainder } = parseFramebufferUpdateRequests(recvBuf);
        recvBuf = remainder;
        if (reqs.length > 0) {
          const rxNow = Date.now();
          this._lastReqAt = rxNow;
          let emitFirstReq = null;
          for (const r of reqs) {
            this.stats.lastReqWidth = r.width;
            this.stats.lastReqHeight = r.height;
            this._pendingReqs.push({ ...r, receivedAt: rxNow });
            if (!this._firstReqLogged) {
              this._firstReqLogged = true;
              this._log(`First FramebufferUpdateRequest: ${r.width}x${r.height} (inc=${r.incremental})`);
              emitFirstReq = r;
            }
          }
          this.stats.reqs += reqs.length;
          if (emitFirstReq) {
            this.emit('firstRequest', emitFirstReq);
          }
          this._trySendFrame();
        }
      });

      sock.on('close', () => failOnce('Projector closed stream'));
      sock.on('error', (err) => failOnce(`Stream error: ${err.message}`));

      const watchdogTickMs = Math.min(1000, Math.max(50, Math.floor(this.stallTimeoutMs / 4)));
      this._keepaliveTimer = setInterval(() => {
        if (sid !== this._sessionId || !this._connected || !this._rfbSocket || this._rfbSocket.destroyed) return;
        const now = Date.now();
        if (this._lastReqAt > 0 && (!this._firstReqLogged || this._currentJpeg) && now - this._lastReqAt >= this.stallTimeoutMs) {
          failOnce(`Projector stopped requesting frames (${Math.round((now - this._lastReqAt) / 1000)}s stall)`);
          return;
        }
        if (this._firstReqLogged && this._pendingReqs.length === 0 && !this._waitingDrain && now - this._lastFrameSentAt >= 2500) {
          try {
            this._rfbSocket.write(KEEPALIVE);
            this._lastFrameSentAt = now;
          } catch {}
        }
      }, watchdogTickMs);

      this._loopTimer = setInterval(() => {
        if (this._pendingReqs.length > 0 && !this._waitingDrain && this._currentJpeg) {
          this._trySendFrame();
        }
      }, 100);
    });

    srv.on('error', (err) => {
      failOnce(`RFB listen error (${this.rfbPort}): ${err.message}`);
    });

    this._rfbServer = srv;
    srv.listen(this.rfbPort, '0.0.0.0', () => {
      if (sessionClosed || sid !== this._sessionId) return;
      // 2. Connect to projector control port 5500
      const ctrl = net.createConnection({ host: this.host, port: this.ctrlPort });
      this._ctrlSocket = ctrl;
      ctrl.setTimeout(5000);

      let ctrlBuf = Buffer.alloc(0);
      let authed = false;

      ctrl.on('connect', () => {
        ctrl.write(buildAnnounce(this.rfbPort));
      });

      ctrl.on('data', (chunk) => {
        if (authed) return;
        ctrlBuf = Buffer.concat([ctrlBuf, chunk]);
        if (ctrlBuf.length >= 17) {
          authed = true;
          const chal = ctrlBuf[ctrlBuf.length - 1];
          this.stats.lastChallenge = '0x' + chal.toString(16).padStart(2, '0');
          ctrl.write(authResponse(chal));
          this._log(`Control handshake OK (challenge=${this.stats.lastChallenge})`);
        }
      });

      ctrl.on('timeout', () => {
        if (!this._connected) failOnce(`Control timeout (${this.host}:${this.ctrlPort})`);
        try { ctrl.destroy(); } catch {}
      });

      ctrl.on('error', (err) => {
        if (!this._connected) failOnce(`Control error: ${err.message}`);
      });
    });
  }
}

module.exports = {
  PwLinkStreamer,
  DEFAULT_HOST,
  CTRL_PORT,
  RFB_PORT,
  buildAnnounce,
  authResponse,
  buildPrefix,
  encodeVarint,
  buildFramePacket,
  EMPTY_UPDATE,
  checkJpegIsBaseline420,
  parseFramebufferUpdateRequests,
};
