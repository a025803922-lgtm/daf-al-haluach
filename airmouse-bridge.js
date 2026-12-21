'use strict';
// Owns the AirMouseBridge.exe child process (JSON lines over stdin/stdout).
const fs = require('fs');
const { spawn } = require('child_process');
const { BRIDGE_EXE } = require('./paths');

function createAirMouseBridge({ getConfig, getCaptureKeyMode, onMessage, disabled }) {
  let proc = null;

  function send(obj) {
    if (proc && !proc.killed && proc.stdin.writable) {
      try {
        proc.stdin.write(JSON.stringify(obj) + '\n');
      } catch {}
    }
  }

  function syncConfig() {
    const config = getConfig();
    const captureKeyMode = getCaptureKeyMode();
    send({
      cmd: 'config',
      vidPid: config.airmouse.vidPid || '',
      width: config.projector.width,
      height: config.projector.height,
      sensitivity: Number(config.airmouse.sensitivity) || 1.35,
      isolate: Boolean(config.airmouse.isolate && !captureKeyMode),
      captureAny: Boolean(captureKeyMode),
    });
  }

  function start() {
    if (disabled) return;
    if (!fs.existsSync(BRIDGE_EXE)) {
      console.warn('AirMouseBridge.exe not found at', BRIDGE_EXE);
      return;
    }
    proc = spawn(BRIDGE_EXE, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });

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

    proc.on('exit', () => {
      proc = null;
    });
  }

  function stop() {
    if (proc) {
      send({ cmd: 'quit' });
      setTimeout(() => {
        if (proc) {
          try { proc.kill(); } catch {}
          proc = null;
        }
      }, 300);
    }
  }

  return { send, syncConfig, start, stop, isRunning: () => !!proc };
}

module.exports = { createAirMouseBridge };
