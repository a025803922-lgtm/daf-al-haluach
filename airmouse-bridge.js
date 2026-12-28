'use strict';
// Owns the AirMouseBridge.exe child process (JSON lines over stdin/stdout).
const fs = require('fs');
const { spawn } = require('child_process');
const { BRIDGE_EXE, LINUX_BRIDGE_PY } = require('./paths');

function createAirMouseBridge({ getConfig, getCaptureKeyMode, onMessage, disabled, log }) {
  let proc = null;
  let stopping = false;
  let restartTimer = null;
  let lastStartAt = 0;
  let backoffMs = 1000;
  let lastSentConfigJson = '';

  function send(obj) {
    if (proc && !proc.killed && proc.stdin.writable) {
      try {
        proc.stdin.write(JSON.stringify(obj) + '\n');
      } catch {}
    }
  }

  function syncConfig(force = false) {
    const config = getConfig();
    const captureKeyMode = getCaptureKeyMode();
    const payload = {
      cmd: 'config',
      vidPid: config.airmouse.vidPid || '',
      width: config.projector.width,
      height: config.projector.height,
      sensitivity: Number(config.airmouse.sensitivity) || 1.35,
      isolate: Boolean(config.airmouse.isolate && !captureKeyMode),
      captureAny: Boolean(captureKeyMode),
    };
    const json = JSON.stringify(payload);
    if (!force && json === lastSentConfigJson) return;
    lastSentConfigJson = json;
    send(payload);
  }

  function start() {
    if (disabled) return;
    stopping = false;
    lastSentConfigJson = '';
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    const isLinux = process.platform === 'linux';
    if (isLinux) {
      if (!fs.existsSync(LINUX_BRIDGE_PY)) {
        console.warn('linux-airmouse-bridge.py not found at', LINUX_BRIDGE_PY);
        return;
      }
      lastStartAt = Date.now();
      proc = spawn('python3', ['-u', LINUX_BRIDGE_PY], { stdio: ['pipe', 'pipe', 'pipe'] });
    } else {
      if (!fs.existsSync(BRIDGE_EXE)) {
        console.warn('AirMouseBridge.exe not found at', BRIDGE_EXE);
        return;
      }
      lastStartAt = Date.now();
      proc = spawn(BRIDGE_EXE, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    }

    if (proc.stderr) {
      proc.stderr.on('data', (chunk) => {
        const text = chunk.toString('utf8').trim();
        if (text && log) {
          for (const line of text.split(/\r?\n/)) {
            if (line.trim()) log(`[AirMouse] ${line.trim()}`);
          }
        }
      });
    }

    let buf = '';
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        try {
          onMessage(JSON.parse(line));
        } catch {}
      }
    });

    proc.on('exit', (code) => {
      proc = null;
      if (!stopping && !disabled) {
        const livedMs = Date.now() - lastStartAt;
        backoffMs = livedMs > 5000 ? 1000 : Math.min(backoffMs + 1000, 5000);
        if (log) log(`AirMouse bridge exited (code=${code}) — restarting in ${backoffMs / 1000}s`);
        restartTimer = setTimeout(() => {
          restartTimer = null;
          if (!stopping) start();
        }, backoffMs);
      }
    });
  }

  function stop() {
    stopping = true;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (proc) {
      send({ cmd: 'quit' });
      const dying = proc;
      setTimeout(() => {
        if (proc === dying) {
          try { dying.kill(); } catch {}
          proc = null;
        }
      }, 300);
    }
  }

  return { send, syncConfig, start, stop, isRunning: () => !!proc };
}

module.exports = { createAirMouseBridge };
