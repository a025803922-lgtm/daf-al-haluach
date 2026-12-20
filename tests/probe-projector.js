'use strict';

const { PwLinkStreamer, buildPrefix } = require('../pwlink-streamer');

const HOST = process.argv[2] || '10.0.0.211';
const WIDTH = parseInt(process.argv[3] || '1280', 10);
const HEIGHT = parseInt(process.argv[4] || '800', 10);

// Print where 1024x768 appeared in the original prefix
const p1024 = buildPrefix(1024, 768);
const pNew = buildPrefix(WIDTH, HEIGHT);
const diffs = [];
for (let i = 0; i < p1024.length; i++) {
  if (p1024[i] !== pNew[i]) diffs.push(i);
}
console.log(`Prefix length: ${pNew.length}, patched byte offsets for ${WIDTH}x${HEIGHT}:`, diffs);

const streamer = new PwLinkStreamer({
  host: HOST,
  width: WIDTH,
  height: HEIGHT,
  autoConnect: false,
  dialbackTimeoutMs: 6000,
});

let gotRequest = false;
streamer.on('log', (line) => console.log('LOG:', line));
streamer.on('status', (st) => console.log('STATUS:', st.status, '-', st.message));
streamer.on('firstRequest', (req) => {
  gotRequest = true;
  console.log('SUCCESS! First FramebufferUpdateRequest:', req);
  setTimeout(() => {
    streamer.stop();
    process.exit(0);
  }, 500);
});

streamer.start();

setTimeout(() => {
  if (!gotRequest) {
    console.log('TIMEOUT: Did not receive FramebufferUpdateRequest within 7s. Final status:', streamer.getStatus().message);
    streamer.stop();
    process.exit(2);
  }
}, 7000);
