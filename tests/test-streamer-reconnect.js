'use strict';
// Reconnect-race test using a fake projector (control port + dial-back) on localhost.
const assert = require('assert');
const net = require('net');
const { PwLinkStreamer } = require('../pwlink-streamer');

const CTRL = 45500;
const RFB = 45797;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE_JPEG = Buffer.alloc(4096, 0xaa);
FAKE_JPEG[0] = 0xff;
FAKE_JPEG[1] = 0xd8;

function makeFbUpdateReq(inc = 0, w = 1280, h = 800) {
  const b = Buffer.alloc(10);
  b[0] = 0x03;
  b[1] = inc ? 1 : 0;
  b.writeUInt16BE(0, 2);
  b.writeUInt16BE(0, 4);
  b.writeUInt16BE(w, 6);
  b.writeUInt16BE(h, 8);
  return b;
}

function startFakeProjector({ ctrlPort = CTRL, rfbPort = RFB, dialbackDelayMs = 150, onDialback = null } = {}) {
  const sockets = new Set();
  let handshakes = 0;
  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => {});
    let stage = 0;
    sock.on('data', () => {
      stage++;
      if (stage === 1) {
        handshakes++;
        const b = Buffer.alloc(17, 1);
        b[16] = 0x26; // challenge byte
        sock.write(b);
      } else if (stage === 2) {
        setTimeout(() => {
          const back = net.createConnection({ host: '127.0.0.1', port: rfbPort });
          sockets.add(back);
          back.on('error', () => {});
          back.on('close', () => sockets.delete(back));
          if (onDialback) {
            onDialback(back);
          } else {
            back.on('data', () => {});
          }
        }, dialbackDelayMs);
      }
    });
  });
  return new Promise((resolve) => server.listen(ctrlPort, '127.0.0.1', () => resolve({
    handshakes: () => handshakes,
    close: () => { for (const s of sockets) s.destroy(); server.close(); },
  })));
}

async function waitFor(cond, ms, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (cond()) return;
    await sleep(50);
  }
  throw new Error('timeout waiting for ' + label);
}

(async () => {
  // 1. Existing reconnect-race test
  {
    const projector = await startFakeProjector();
    const st = new PwLinkStreamer({ host: '127.0.0.1', ctrlPort: CTRL, rfbPort: RFB, dialbackTimeoutMs: 3000 });
    st.start();
    await waitFor(() => st.getStatus().connected, 5000, 'first connect');

    // Manual reconnects, including two in quick succession (the case that caused the loop)
    st.reconnectNow();
    await sleep(40);
    st.reconnectNow();
    await waitFor(() => st.getStatus().connected, 6000, 'connect after manual reconnects');

    // Must stay connected (the bug dropped the stream a few seconds later)
    await sleep(4500);
    const status = st.getStatus();
    assert.ok(status.connected, 'must still be connected 4.5s after reconnects');
    const logs = (status.logs || []).join('\n');
    assert.ok(!/EADDRINUSE/.test(logs), 'no EADDRINUSE listen errors expected:\n' + logs);
    assert.ok(!/No dial-back/.test(logs), 'no dial-back timeouts expected:\n' + logs);

    st.stop();
    projector.close();
  }

  // 2. firstRequest ordering + First frame sent log + stall watchdog
  {
    const ctrlPort = 45501;
    const rfbPort = 45798;
    let sentOneReq = false;
    const projector = await startFakeProjector({
      ctrlPort,
      rfbPort,
      dialbackDelayMs: 40,
      onDialback: (back) => {
        back.on('data', () => {
          if (!sentOneReq) {
            sentOneReq = true;
            back.write(makeFbUpdateReq(0));
          }
        });
      },
    });
    const st = new PwLinkStreamer({
      host: '127.0.0.1',
      ctrlPort,
      rfbPort,
      dialbackTimeoutMs: 2000,
      stallTimeoutMs: 450,
    });
    st.setFrame(FAKE_JPEG, 82);
    let pendingOnFirstReq = -1;
    st.on('firstRequest', () => {
      pendingOnFirstReq = st._pendingReqs.length;
    });
    st.start();
    await waitFor(() => pendingOnFirstReq >= 0, 3000, 'firstRequest event');
    assert.ok(pendingOnFirstReq > 0, '_pendingReqs must be populated before firstRequest fires');
    await waitFor(() => st.getStatus().stats.frames >= 1, 2000, 'first frame sent');
    await waitFor(() => st.getStatus().stats.reconnects >= 1, 2500, 'stall watchdog reconnect');
    const logs = (st.getStatus().logs || []).join('\n');
    assert.ok(/First frame sent:/.test(logs), 'First frame sent log missing:\n' + logs);
    assert.ok(/stall/i.test(logs), 'stall watchdog log missing:\n' + logs);
    st.stop();
    projector.close();
  }

  // 3. Periodic full-frame self-heal beyond the 3-frame post-connect burst
  {
    const ctrlPort = 45502;
    const rfbPort = 45799;
    const timers = [];
    const projector = await startFakeProjector({
      ctrlPort,
      rfbPort,
      dialbackDelayMs: 40,
      onDialback: (back) => {
        let started = false;
        back.on('data', () => {
          if (!started) {
            started = true;
            back.write(makeFbUpdateReq(0));
            const t = setInterval(() => {
              if (!back.destroyed) back.write(makeFbUpdateReq(1));
            }, 70);
            timers.push(t);
          }
        });
        back.on('close', () => {
          for (const t of timers) clearInterval(t);
        });
      },
    });
    const st = new PwLinkStreamer({
      host: '127.0.0.1',
      ctrlPort,
      rfbPort,
      dialbackTimeoutMs: 2000,
      periodicFullRefreshMs: 220,
      idleUpdateMs: 80,
      minFullIntervalMs: 30,
      stallTimeoutMs: 5000,
    });
    st.setFrame(FAKE_JPEG, 80);
    st.start();
    await waitFor(() => st.getStatus().stats.frames >= 5, 2500, 'periodic full-frame refresh (>=5 frames)');
    for (const t of timers) clearInterval(t);
    st.stop();
    projector.close();
  }

  // 4. fastReset event fires when projector resets socket right after first frame
  {
    const ctrlPort = 45503;
    const rfbPort = 45800;
    const projector = await startFakeProjector({
      ctrlPort,
      rfbPort,
      dialbackDelayMs: 40,
      onDialback: (back) => {
        let reqSent = false;
        let dropped = false;
        back.on('data', (chunk) => {
          if (!reqSent) {
            reqSent = true;
            back.write(makeFbUpdateReq(0));
          } else if (!dropped && chunk.length > 100) {
            dropped = true;
            if (typeof back.resetAndDestroy === 'function') {
              back.resetAndDestroy();
            } else {
              back.destroy();
            }
          }
        });
      },
    });
    const st = new PwLinkStreamer({
      host: '127.0.0.1',
      ctrlPort,
      rfbPort,
      dialbackTimeoutMs: 2000,
      stallTimeoutMs: 5000,
    });
    st.setFrame(FAKE_JPEG, 85);
    let fastResetInfo = null;
    st.on('fastReset', (info) => {
      if (!fastResetInfo) fastResetInfo = info;
    });
    st.start();
    await waitFor(() => Boolean(fastResetInfo), 3000, 'fastReset event');
    assert.ok(fastResetInfo.livedMs > 0 && fastResetInfo.livedMs < 15000, 'fastReset livedMs out of range');
    st.stop();
    projector.close();
  }

  // 5. Precise _paceTimer delivery & stepBackPacing()
  {
    const ctrlPort = 45504;
    const rfbPort = 45801;
    const timers = [];
    const projector = await startFakeProjector({
      ctrlPort,
      rfbPort,
      dialbackDelayMs: 40,
      onDialback: (back) => {
        let started = false;
        back.on('data', () => {
          if (!started) {
            started = true;
            back.write(makeFbUpdateReq(0));
            const t = setInterval(() => {
              if (!back.destroyed) back.write(makeFbUpdateReq(1));
            }, 15);
            timers.push(t);
          }
        });
        back.on('close', () => {
          for (const t of timers) clearInterval(t);
        });
      },
    });
    const st = new PwLinkStreamer({
      host: '127.0.0.1',
      ctrlPort,
      rfbPort,
      dialbackTimeoutMs: 2000,
      minFullIntervalMs: 40,
      stallTimeoutMs: 5000,
    });
    const frameA = Buffer.from(FAKE_JPEG);
    const frameB = Buffer.from(FAKE_JPEG);
    frameB[100] = 0x55;
    st.setFrame(frameA, 85);
    st.start();
    await waitFor(() => st.getStatus().stats.frames >= 1, 2000, 'pace test first frame');
    // Immediately sync _lastFullJpegSentAt = Date.now() so the test verifies _paceTimer fires near 40ms
    const t0 = Date.now();
    st._lastFullJpegSentAt = t0;
    st.setFrame(frameB, 85);
    await new Promise((resolve, reject) => {
      const check = setInterval(() => {
        if (st.getStatus().stats.frames >= 2) {
          clearInterval(check);
          resolve();
        } else if (Date.now() - t0 > 500) {
          clearInterval(check);
          reject(new Error('timeout waiting for pace test second frame'));
        }
      }, 4);
    });
    const dt = Date.now() - t0;
    assert.ok(dt >= 35 && dt < 90, `expected _paceTimer to fire near 40ms, got ${dt}ms`);

    // stepBackPacing clamps to maxMs and reconnectNow resets to _baseMinFullIntervalMs
    assert.strictEqual(st.stepBackPacing(15, 75), 55);
    assert.strictEqual(st.stepBackPacing(15, 75), 70);
    assert.strictEqual(st.stepBackPacing(15, 75), 75);
    assert.strictEqual(st.stepBackPacing(15, 75), 75);
    st.reconnectNow();
    assert.strictEqual(st.minFullIntervalMs, 40, 'reconnectNow must reset pacing to base interval');

    for (const t of timers) clearInterval(t);
    st.stop();
    projector.close();
  }

  // 6. Byte-rate pacing (maxBytesPerMs) & msUntilReady()
  {
    const st = new PwLinkStreamer({ host: '127.0.0.1', minFullIntervalMs: 36, maxBytesPerMs: 1560 });
    st._connected = true;
    st._rfbSocket = { destroyed: false, writableLength: 0 };
    st._pendingReqs = [{ incremental: 1 }];
    st._lastFullJpegSentAt = Date.now();

    // Small frame (48 KB -> 31ms) stays at minFullIntervalMs (36ms)
    st._lastSentBytes = 48000;
    assert.strictEqual(st._getEffectiveMinIntervalMs(), 36);
    assert.ok(st.msUntilReady() > 0 && st.msUntilReady() <= 36);

    // Large frame (93.6 KB -> 60ms) extends pacing interval to 60ms
    st._lastSentBytes = 93600;
    assert.strictEqual(st._getEffectiveMinIntervalMs(), 60);
    assert.ok(st.msUntilReady() >= 45 && st.msUntilReady() <= 60);

    // Regression: msUntilReady() must still respect paceWait when _pendingReqs is empty
    st._pendingReqs = [];
    const waitNoReq = st.msUntilReady();
    assert.ok(waitNoReq >= 45 && waitNoReq <= 60, `expected msUntilReady() >= 45 with empty _pendingReqs, got ${waitNoReq}`);

    // Huge frame clamps byte interval at 65ms
    st._pendingReqs = [{ incremental: 1 }];
    st._lastSentBytes = 250000;
    assert.strictEqual(st._getEffectiveMinIntervalMs(), 65);

    // Resetting session clears _lastSentBytes
    st._teardownSession();
    assert.strictEqual(st._lastSentBytes, 0);
  }

  console.log('STREAMER RECONNECT TESTS PASSED!');
  process.exit(0);
})().catch((err) => {
  console.error('STREAMER RECONNECT TEST FAILED:', err.message);
  process.exit(1);
});
