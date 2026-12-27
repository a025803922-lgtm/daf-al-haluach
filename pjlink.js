'use strict';
// Pure Node TCP client for PJLink Class 1 projector control (Power, Input, Lamp status).
const net = require('net');
const crypto = require('crypto');

const DEFAULT_PORT = 4352;
const DEFAULT_SONY_PASSWORDS = ['JBMIAProjectorLink', 'Projector'];

const POWER_STATES = {
  '0': 'standby',
  '1': 'on',
  '2': 'cooling',
  '3': 'warming',
};

const INPUT_LABELS = {
  '11': 'RGB / VGA 1',
  '12': 'RGB / VGA 2',
  '21': 'Video 1',
  '22': 'S-Video',
  '31': 'HDMI 1',
  '32': 'HDMI 2',
  '33': 'HDMI 3',
  '34': 'HDBaseT',
  '41': 'USB 1',
  '42': 'USB 2',
  '51': 'Network',
  '52': 'Network 2',
};

const ERROR_MESSAGES = {
  ERR1: 'Unsupported command on this projector',
  ERR2: 'Invalid parameter or input code',
  ERR3: 'Projector busy (warming up or cooling)',
  ERR4: 'Projector reported a hardware/internal failure',
};

function formatInputCode(code) {
  const c = String(code || '').trim();
  if (!c) return '';
  return INPUT_LABELS[c] || `Input ${c}`;
}

function parseLampResponse(value) {
  const s = String(value || '').trim();
  if (!s) return { lampHours: null, lampOn: null };
  const parts = s.split(/\s+/);
  const hours = Number(parts[0]);
  const on = parts[1] === '1' ? true : parts[1] === '0' ? false : null;
  return {
    lampHours: Number.isFinite(hours) && hours >= 0 ? hours : null,
    lampOn: on,
  };
}

function sendCommand({ host, port = DEFAULT_PORT, password = '', command, timeoutMs = 4000 }) {
  return new Promise((resolve) => {
    const cleanHost = String(host || '').trim();
    const cleanPort = Number(port) || DEFAULT_PORT;
    const cleanCmd = String(command || '').trim();
    if (!cleanHost) {
      resolve({ ok: false, error: 'Projector IP address is empty' });
      return;
    }
    if (!cleanCmd) {
      resolve({ ok: false, error: 'PJLink command is empty' });
      return;
    }

    let done = false;
    let stage = 'greeting';
    let buf = '';
    const sock = new net.Socket();

    const finish = (result) => {
      if (done) return;
      done = true;
      sock.removeAllListeners();
      try { sock.destroy(); } catch {}
      resolve(result);
    };

    sock.setTimeout(timeoutMs);

    sock.on('timeout', () => {
      finish({
        ok: false,
        error: `No reply from ${cleanHost}:${cleanPort} (timeout — check Standby Mode=Standard and PJLink=On)`,
      });
    });

    sock.on('error', (err) => {
      const code = err && err.code ? err.code : '';
      let msg = err && err.message ? err.message : 'TCP error';
      if (code === 'ECONNREFUSED') {
        msg = `PJLink port ${cleanPort} refused by ${cleanHost} (enable PJLink in projector Network settings)`;
      } else if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
        msg = `Projector ${cleanHost} unreachable (check cable and Standby Mode=Standard)`;
      }
      finish({ ok: false, code, error: msg });
    });

    sock.on('close', () => {
      if (!done) {
        finish({ ok: false, error: 'Projector closed PJLink connection unexpectedly' });
      }
    });

    sock.on('data', (chunk) => {
      buf += chunk.toString('ascii');
      let cr;
      while ((cr = buf.indexOf('\r')) !== -1) {
        const line = buf.slice(0, cr).trim();
        buf = buf.slice(cr + 1);
        if (!line) continue;

        if (stage === 'greeting') {
          if (line === 'PJLINK 0') {
            stage = 'response';
            sock.write(`${cleanCmd}\r`, 'ascii');
            return;
          }
          const m = /^PJLINK 1 (\S+)$/.exec(line);
          if (m) {
            const rand = m[1];
            const hash = crypto.createHash('md5').update(rand + String(password || '')).digest('hex');
            stage = 'response';
            sock.write(`${hash}${cleanCmd}\r`, 'ascii');
            return;
          }
          finish({ ok: false, error: `Unexpected PJLink greeting: ${line}` });
          return;
        }

        if (stage === 'response') {
          if (line === 'PJLINK ERRA') {
            finish({ ok: false, authError: true, error: 'PJLink authentication failed (check password)' });
            return;
          }
          const m = /^%1[A-Z0-9]{4}=(.+)$/.exec(line);
          if (!m) {
            finish({ ok: false, error: `Unexpected PJLink response: ${line}` });
            return;
          }
          const value = m[1].trim();
          if (ERROR_MESSAGES[value]) {
            finish({ ok: false, code: value, error: ERROR_MESSAGES[value] });
            return;
          }
          finish({ ok: true, value });
          return;
        }
      }
    });

    sock.connect(cleanPort, cleanHost);
  });
}

async function sendWithAuthFallback(opts) {
  const provided = opts.password !== undefined && opts.password !== null ? String(opts.password) : '';
  const candidates = provided ? [provided] : ['', ...DEFAULT_SONY_PASSWORDS];
  let lastRes = { ok: false, error: 'PJLink command failed' };
  for (const pwd of candidates) {
    const res = await sendCommand({ ...opts, password: pwd });
    if (res.ok) return { ...res, usedPassword: pwd };
    lastRes = res;
    if (!res.authError) return res;
  }
  return lastRes;
}

async function getInfo({ host, port = DEFAULT_PORT, password = '', timeoutMs = 4000 }) {
  const powRes = await sendWithAuthFallback({ host, port, password, command: '%1POWR ?', timeoutMs });
  if (!powRes.ok) return powRes;

  const usedPassword = powRes.usedPassword !== undefined ? powRes.usedPassword : password;
  const powerCode = String(powRes.value).trim();
  const powerState = POWER_STATES[powerCode] || 'unknown';

  const lampRes = await sendCommand({ host, port, password: usedPassword, command: '%1LAMP ?', timeoutMs });
  const { lampHours, lampOn } = lampRes.ok ? parseLampResponse(lampRes.value) : { lampHours: null, lampOn: null };

  let inputCode = '';
  let inputLabel = '';
  if (powerCode === '1') {
    const inpRes = await sendCommand({ host, port, password: usedPassword, command: '%1INPT ?', timeoutMs });
    if (inpRes.ok) {
      inputCode = String(inpRes.value).trim();
      inputLabel = formatInputCode(inputCode);
    }
  }

  return {
    ok: true,
    powerCode,
    powerState,
    lampHours,
    lampOn,
    inputCode,
    inputLabel,
  };
}

async function setPower({ host, port = DEFAULT_PORT, password = '', on, timeoutMs = 4000 }) {
  const cmd = on ? '%1POWR 1' : '%1POWR 0';
  const res = await sendWithAuthFallback({ host, port, password, command: cmd, timeoutMs });
  if (!res.ok) return res;
  return { ok: true, on: Boolean(on), value: res.value };
}

async function setInput({ host, port = DEFAULT_PORT, password = '', code = '51', timeoutMs = 4000 }) {
  const cleanCode = String(code || '51').trim();
  const res = await sendWithAuthFallback({ host, port, password, command: `%1INPT ${cleanCode}`, timeoutMs });
  if (!res.ok) return res;
  return { ok: true, code: cleanCode, label: formatInputCode(cleanCode), value: res.value };
}

async function getAvMute({ host, port = DEFAULT_PORT, password = '', timeoutMs = 4000 }) {
  const res = await sendWithAuthFallback({ host, port, password, command: '%1AVMT ?', timeoutMs });
  if (!res.ok) return res;
  const value = String(res.value || '').trim();
  return {
    ok: true,
    value,
    muted: value === '11' || value === '31',
    usedPassword: res.usedPassword !== undefined ? res.usedPassword : password,
  };
}

async function setAvMute({ host, port = DEFAULT_PORT, password = '', muted, timeoutMs = 4000 }) {
  const primary = muted ? '31' : '30';
  let res = await sendWithAuthFallback({ host, port, password, command: `%1AVMT ${primary}`, timeoutMs });
  if (!res.ok && res.code === 'ERR2') {
    const fallback = muted ? '11' : '10';
    res = await sendWithAuthFallback({ host, port, password, command: `%1AVMT ${fallback}`, timeoutMs });
  }
  if (!res.ok) return res;
  return { ok: true, muted: Boolean(muted), value: res.value };
}

async function toggleAvMute({ host, port = DEFAULT_PORT, password = '', timeoutMs = 4000 }) {
  const cur = await getAvMute({ host, port, password, timeoutMs });
  if (!cur.ok) return cur;
  const usedPassword = cur.usedPassword !== undefined ? cur.usedPassword : password;
  return setAvMute({ host, port, password: usedPassword, muted: !cur.muted, timeoutMs });
}

module.exports = {
  DEFAULT_PORT,
  POWER_STATES,
  INPUT_LABELS,
  sendCommand,
  getInfo,
  setPower,
  setInput,
  getAvMute,
  setAvMute,
  toggleAvMute,
  parseLampResponse,
  formatInputCode,
};
