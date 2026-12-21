'use strict';
// Reconnect-race test using a fake projector (control port + dial-back) on localhost.
const assert = require('assert');
const net = require('net');
const { PwLinkStreamer } = require('../pwlink-streamer');

const CTRL = 45500;
const RFB = 45797;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startFakeProjector({ dialbackDelayMs = 150 } = {}) {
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
          const back = net.createConnection({ host: '127.0.0.1', port: RFB });
          sockets.add(back);
          back.on('error', () => {});
          back.on('close', () => sockets.delete(back));
          back.on('data', () => {});
        }, dialbackDelayMs);
      }
    });
  });
  return new Promise((resolve) => server.listen(CTRL, '127.0.0.1', () => resolve({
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
  console.log('STREAMER RECONNECT TESTS PASSED!');
  process.exit(0);
})().catch((err) => {
  console.error('STREAMER RECONNECT TEST FAILED:', err.message);
  process.exit(1);
});
