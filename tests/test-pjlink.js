'use strict';
// Unit tests for pjlink.js using a fake local TCP PJLink Class 1 projector server.
const assert = require('assert');
const net = require('net');
const crypto = require('crypto');
const pjlink = require('../pjlink');

function startFakeProjector({ authSalt = null, password = '', state = {} }) {
  const proj = {
    power: state.power !== undefined ? state.power : '1',
    lamp: state.lamp !== undefined ? state.lamp : '1240 1',
    input: state.input !== undefined ? state.input : '51',
    avmt: state.avmt !== undefined ? state.avmt : '30',
    reject3xAvmt: Boolean(state.reject3xAvmt),
    busy: Boolean(state.busy),
    commands: [],
  };

  const server = net.createServer((sock) => {
    sock.write(authSalt ? `PJLINK 1 ${authSalt}\r` : 'PJLINK 0\r');
    let buf = '';
    sock.on('data', (chunk) => {
      buf += chunk.toString('ascii');
      let cr;
      while ((cr = buf.indexOf('\r')) !== -1) {
        let line = buf.slice(0, cr);
        buf = buf.slice(cr + 1);
        if (authSalt) {
          const expected = crypto.createHash('md5').update(authSalt + password).digest('hex');
          if (!line.startsWith(expected)) {
            sock.write('PJLINK ERRA\r');
            sock.end();
            return;
          }
          line = line.slice(expected.length);
        }
        proj.commands.push(line);
        if (proj.busy) {
          sock.write('%1POWR=ERR3\r');
        } else if (line === '%1POWR ?') {
          sock.write(`%1POWR=${proj.power}\r`);
        } else if (line === '%1POWR 1') {
          proj.power = '1';
          sock.write('%1POWR=OK\r');
        } else if (line === '%1POWR 0') {
          proj.power = '0';
          sock.write('%1POWR=OK\r');
        } else if (line === '%1LAMP ?') {
          sock.write(`%1LAMP=${proj.lamp}\r`);
        } else if (line === '%1INPT ?') {
          sock.write(`%1INPT=${proj.input}\r`);
        } else if (line.startsWith('%1INPT ')) {
          proj.input = line.slice(7).trim();
          sock.write('%1INPT=OK\r');
        } else if (line === '%1AVMT ?') {
          sock.write(`%1AVMT=${proj.avmt}\r`);
        } else if (line.startsWith('%1AVMT ')) {
          const val = line.slice(7).trim();
          if (proj.reject3xAvmt && val.startsWith('3')) {
            sock.write('%1AVMT=ERR2\r');
          } else {
            proj.avmt = val;
            sock.write('%1AVMT=OK\r');
          }
        } else {
          sock.write('%1POWR=ERR1\r');
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        proj,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

(async () => {
  // 1. Unauthenticated PJLINK 0: getInfo, power off/on, input switch
  {
    const fake = await startFakeProjector({ state: { power: '1', lamp: '1240 1', input: '31' } });
    try {
      const info = await pjlink.getInfo({ host: '127.0.0.1', port: fake.port });
      assert.strictEqual(info.ok, true);
      assert.strictEqual(info.powerState, 'on');
      assert.strictEqual(info.lampHours, 1240);
      assert.strictEqual(info.lampOn, true);
      assert.strictEqual(info.inputCode, '31');
      assert.strictEqual(info.inputLabel, 'HDMI 1');

      const sw = await pjlink.setInput({ host: '127.0.0.1', port: fake.port, code: '51' });
      assert.strictEqual(sw.ok, true);
      assert.strictEqual(sw.label, 'Network');
      assert.strictEqual(fake.proj.input, '51');

      const off = await pjlink.setPower({ host: '127.0.0.1', port: fake.port, on: false });
      assert.strictEqual(off.ok, true);
      assert.strictEqual(fake.proj.power, '0');

      const on = await pjlink.setPower({ host: '127.0.0.1', port: fake.port, on: true });
      assert.strictEqual(on.ok, true);
      assert.strictEqual(fake.proj.power, '1');

      const t1 = await pjlink.toggleAvMute({ host: '127.0.0.1', port: fake.port });
      assert.strictEqual(t1.ok, true);
      assert.strictEqual(t1.muted, true);
      assert.strictEqual(fake.proj.avmt, '31');

      const t2 = await pjlink.toggleAvMute({ host: '127.0.0.1', port: fake.port });
      assert.strictEqual(t2.ok, true);
      assert.strictEqual(t2.muted, false);
      assert.strictEqual(fake.proj.avmt, '30');
    } finally {
      await fake.close();
    }
  }

  // 1b. AV Mute ERR2 fallback to 11/10 (video-only mute)
  {
    const fake = await startFakeProjector({ state: { avmt: '10', reject3xAvmt: true } });
    try {
      const mOn = await pjlink.setAvMute({ host: '127.0.0.1', port: fake.port, muted: true });
      assert.strictEqual(mOn.ok, true);
      assert.strictEqual(mOn.muted, true);
      assert.strictEqual(fake.proj.avmt, '11');

      const mOff = await pjlink.setAvMute({ host: '127.0.0.1', port: fake.port, muted: false });
      assert.strictEqual(mOff.ok, true);
      assert.strictEqual(mOff.muted, false);
      assert.strictEqual(fake.proj.avmt, '10');
    } finally {
      await fake.close();
    }
  }

  // 2. MD5-authenticated PJLINK 1: valid password, wrong password, Sony default auto-fallback
  {
    const fake = await startFakeProjector({ authSalt: '498e4a0c', password: 'JBMIAProjectorLink', state: { power: '0', lamp: '815 0' } });
    try {
      // Explicit valid password succeeds
      const okInfo = await pjlink.getInfo({ host: '127.0.0.1', port: fake.port, password: 'JBMIAProjectorLink' });
      assert.strictEqual(okInfo.ok, true);
      assert.strictEqual(okInfo.powerState, 'standby');
      assert.strictEqual(okInfo.lampHours, 815);
      assert.strictEqual(okInfo.lampOn, false);
      assert.strictEqual(okInfo.inputLabel, '');

      // Explicit wrong password fails with authError: true (no fallback retry)
      const badRes = await pjlink.getInfo({ host: '127.0.0.1', port: fake.port, password: 'wrong' });
      assert.strictEqual(badRes.ok, false);
      assert.strictEqual(badRes.authError, true);

      // Empty password auto-retries Sony default JBMIAProjectorLink and succeeds
      const autoRes = await pjlink.getInfo({ host: '127.0.0.1', port: fake.port, password: '' });
      assert.strictEqual(autoRes.ok, true);
      assert.strictEqual(autoRes.powerState, 'standby');
    } finally {
      await fake.close();
    }
  }

  // 3. Busy error (ERR3) & unreachable port error handling
  {
    const fake = await startFakeProjector({ state: { busy: true } });
    const closedPort = fake.port;
    try {
      const busy = await pjlink.setPower({ host: '127.0.0.1', port: fake.port, on: false });
      assert.strictEqual(busy.ok, false);
      assert.strictEqual(busy.code, 'ERR3');
      assert.ok(/busy/i.test(busy.error));
    } finally {
      await fake.close();
    }

    const down = await pjlink.getInfo({ host: '127.0.0.1', port: closedPort, timeoutMs: 800 });
    assert.strictEqual(down.ok, false);
    assert.ok(down.error && down.error.length > 0);
  }

  console.log('PJLINK TESTS PASSED!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
