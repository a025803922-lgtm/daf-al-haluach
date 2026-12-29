'use strict';
// Unit tests for AirMouse input mapping (no Electron window needed).
const assert = require('assert');
const { createAirMouseInput } = require('../airmouse-input');

function setup(configOverrides = {}, opts = {}) {
  const wbEvents = [];
  const ctlEvents = [];
  const inputEvents = [];
  const logs = [];
  const wakes = [];
  const blanks = [];
  const config = {
    airmouse: { swapLeftRight: false, extraButtonAction: 'back', fullscreenVKey: 122, fullscreenConsumerUsage: 0, ...configOverrides },
  };
  const win = { isDestroyed: () => false, webContents: { sendInputEvent: (e) => inputEvents.push(e) } };
  let capture = !!opts.capture;
  let synced = 0;
  const air = createAirMouseInput({
    getConfig: () => config,
    getWhiteboardWin: () => (opts.noWindow ? null : win),
    pushWhiteboardEvent: (ch, p) => wbEvents.push([ch, p]),
    pushControlEvent: (ch, p) => ctlEvents.push([ch, p]),
    getCaptureKeyMode: () => capture,
    syncBridgeConfig: () => { synced++; },
    log: (m) => logs.push(m),
    isProjectorConnected: opts.isProjectorConnected || (() => true),
    onWakeProjector: (label) => wakes.push(label),
    onToggleBlank: () => blanks.push(1),
    wakeCooldownMs: opts.wakeCooldownMs !== undefined ? opts.wakeCooldownMs : 15000,
    wakeLongMs: opts.wakeLongMs !== undefined ? opts.wakeLongMs : 900,
    wakeDoubleMs: opts.wakeDoubleMs !== undefined ? opts.wakeDoubleMs : 700,
    ...(opts.fsDoubleMs === 'default' ? {} : { fsDoubleMs: opts.fsDoubleMs !== undefined ? opts.fsDoubleMs : 0 }),
  });
  const actions = () => wbEvents.filter((e) => e[0] === 'whiteboard:airmouse-action').map((e) => e[1].type);
  return { air, wbEvents, ctlEvents, inputEvents, logs, wakes, blanks, actions, getSynced: () => synced, setCapture: (v) => { capture = v; } };
}

const key = (vkey, extra = {}) => ({ type: 'key', down: true, vkey, fromAirMouse: true, ...extra });
const consumer = (name, extra = {}) => ({ type: 'consumer', name, usage: 0, ...extra });

// ready -> pushes config to the bridge
{ const t = setup(); t.air.handleBridgeMessage({ type: 'ready' }); assert.strictEqual(t.getSynced(), 1); }

// devices list is stored and forwarded to the control window
{
  const t = setup();
  t.air.handleBridgeMessage({ type: 'devices', devices: [{ vidPid: 'VID_1919&PID_1919' }] });
  assert.deepStrictEqual(t.air.getDevices(), [{ vidPid: 'VID_1919&PID_1919' }]);
  assert.strictEqual(t.ctlEvents[0][0], 'control:devices');
}

// target_status hot-plug events log connect/disconnect and notify control window
{
  const t = setup();
  t.air.handleBridgeMessage({ type: 'target_status', connected: true, vidPid: 'VID_1919&PID_1919' });
  t.air.handleBridgeMessage({ type: 'target_status', connected: false, vidPid: 'VID_1919&PID_1919' });
  assert.strictEqual(t.logs.length, 2);
  assert.ok(/connected/i.test(t.logs[0]) && t.logs[0].includes('VID_1919&PID_1919'));
  assert.ok(/disconnected/i.test(t.logs[1]) && t.logs[1].includes('VID_1919&PID_1919'));
  assert.strictEqual(t.ctlEvents[0][0], 'control:airmouse-event');
  assert.strictEqual(t.ctlEvents[0][1].event, 'target_status');
  assert.strictEqual(t.ctlEvents[0][1].connected, true);
  assert.strictEqual(t.ctlEvents[1][1].connected, false);
}

// move updates cursor and moves the virtual mouse
{
  const t = setup();
  t.air.handleBridgeMessage({ type: 'move', x: 100, y: 200 });
  assert.deepStrictEqual(t.air.getLastCursor(), { x: 100, y: 200 });
  assert.deepStrictEqual(t.inputEvents[0], { type: 'mouseMove', x: 100, y: 200 });
}

// left click sends real down/up; right click up -> right-click action; x1/x2 -> dpad
{
  const t = setup();
  t.air.handleBridgeMessage({ type: 'button', button: 'left', down: true, x: 5, y: 6 });
  t.air.handleBridgeMessage({ type: 'button', button: 'left', down: false, x: 5, y: 6 });
  assert.deepStrictEqual(t.inputEvents.map((e) => e.type), ['mouseMove', 'mouseDown', 'mouseUp']);
  t.air.handleBridgeMessage({ type: 'button', button: 'right', down: true, x: 1, y: 1 });
  t.air.handleBridgeMessage({ type: 'button', button: 'right', down: false, x: 1, y: 1 });
  t.air.handleBridgeMessage({ type: 'button', button: 'x1', down: false, x: 1, y: 1 });
  t.air.handleBridgeMessage({ type: 'button', button: 'x2', down: false, x: 1, y: 1 });
  assert.deepStrictEqual(t.actions(), ['right-click', 'dpad-left', 'dpad-right']);
}

// wheel -> scroll direction
{
  const t = setup();
  t.air.handleBridgeMessage({ type: 'wheel', delta: 120 });
  t.air.handleBridgeMessage({ type: 'wheel', delta: -120 });
  assert.deepStrictEqual(t.actions(), ['scroll-up', 'scroll-down']);
}

// volume keys / consumer keys zoom (debounced)
{
  const t = setup();
  t.air.handleBridgeMessage(consumer('VolumeUp'));
  t.air.handleBridgeMessage(consumer('VolumeUp')); // inside debounce window -> ignored
  assert.deepStrictEqual(t.actions(), ['zoom-in']);
  const t2 = setup();
  t2.air.handleBridgeMessage(key(174));
  assert.deepStrictEqual(t2.actions(), ['zoom-out']);
}

// configured fullscreen key and consumer usage
{
  const t = setup({ fullscreenVKey: 123, fullscreenConsumerUsage: 999 });
  t.air.handleBridgeMessage(key(123));
  t.air.handleBridgeMessage(consumer('X', { usage: 999 }));
  assert.deepStrictEqual(t.actions(), ['toggle-fullscreen', 'toggle-fullscreen']);
}

// D-pad keys and swapLeftRight
{
  const t = setup();
  t.air.handleBridgeMessage(key(37));
  t.air.handleBridgeMessage(key(39));
  assert.deepStrictEqual(t.actions(), ['dpad-left', 'dpad-right']);
  const sw = setup({ swapLeftRight: true });
  sw.air.handleBridgeMessage(key(37));
  sw.air.handleBridgeMessage(key(39));
  assert.deepStrictEqual(sw.actions(), ['dpad-right', 'dpad-left']);
}

// page keys scroll; Backspace = back; extra buttons follow extraButtonAction
{
  const t = setup({ extraButtonAction: 'fullscreen' });
  t.air.handleBridgeMessage(key(34));
  t.air.handleBridgeMessage(key(33));
  t.air.handleBridgeMessage(key(8));
  t.air.handleBridgeMessage(key(27));
  assert.deepStrictEqual(t.actions(), ['scroll-down', 'scroll-up', 'back', 'toggle-fullscreen']);
}

// keys that do not come from the AirMouse are ignored (except zoom/fullscreen)
{
  const t = setup();
  t.air.handleBridgeMessage(key(34, { fromAirMouse: false }));
  assert.deepStrictEqual(t.actions(), []);
}

// presenter pen button (Ctrl+P) suppresses its synthetic left click
{
  const t = setup();
  t.air.handleBridgeMessage(key(80));
  const before = t.inputEvents.length;
  t.air.handleBridgeMessage({ type: 'button', button: 'left', down: true, x: 1, y: 1 });
  assert.strictEqual(t.inputEvents.length, before, 'synthetic click must be suppressed');
  t.air.handleBridgeMessage(key(85)); // Ctrl+U releases the suppression
  t.air.handleBridgeMessage({ type: 'button', button: 'left', down: true, x: 1, y: 1 });
  assert.ok(t.inputEvents.length > before);
}

// capture mode: keys are reported to the control window but trigger no whiteboard action
{
  const t = setup({}, { capture: true });
  t.air.handleBridgeMessage(key(34));
  t.air.handleBridgeMessage(consumer('VolumeUp'));
  assert.deepStrictEqual(t.actions(), []);
  assert.ok(t.ctlEvents.some((e) => e[1].event === 'key'));
}

// no whiteboard window: must not throw
{
  const t = setup({}, { noWindow: true });
  t.air.handleBridgeMessage({ type: 'move', x: 1, y: 2 });
  t.air.handleBridgeMessage({ type: 'button', button: 'left', down: true, x: 1, y: 2 });
  t.air.handleBridgeMessage(key(13));
}

// rapid move messages coalesce (leading + trailing edge); button cancels pending move
(async () => {
  const t = setup();
  t.air.handleBridgeMessage({ type: 'move', x: 10, y: 10 });
  t.air.handleBridgeMessage({ type: 'move', x: 20, y: 20 });
  t.air.handleBridgeMessage({ type: 'move', x: 30, y: 30 });
  assert.deepStrictEqual(t.inputEvents, [{ type: 'mouseMove', x: 10, y: 10 }]);
  assert.deepStrictEqual(t.air.getLastCursor(), { x: 30, y: 30 });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepStrictEqual(t.inputEvents, [
    { type: 'mouseMove', x: 10, y: 10 },
    { type: 'mouseMove', x: 30, y: 30 },
  ]);

  const t2 = setup();
  t2.air.handleBridgeMessage({ type: 'move', x: 1, y: 1 });
  t2.air.handleBridgeMessage({ type: 'move', x: 2, y: 2 });
  t2.air.handleBridgeMessage({ type: 'button', button: 'left', down: true, x: 50, y: 60 });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepStrictEqual(t2.inputEvents, [
    { type: 'mouseMove', x: 1, y: 1 },
    { type: 'mouseMove', x: 50, y: 60 },
    { type: 'mouseDown', x: 50, y: 60, button: 'left', clickCount: 1 },
  ]);

  // AirMouse Wake Projector tests (double-press, connected guard, long-press, custom button)
  {
    // 1. Double-press wakes when disconnected; cooldown blocks rapid duplicate
    const w1 = setup({ wakeProjectorEnabled: true, wakeGesture: 'double' }, { isProjectorConnected: () => false, wakeCooldownMs: 5000 });
    w1.air.handleBridgeMessage({ type: 'button', button: 'right', down: true, x: 10, y: 10 });
    w1.air.handleBridgeMessage({ type: 'button', button: 'right', down: false, x: 10, y: 10 });
    assert.strictEqual(w1.wakes.length, 0, 'single press must not wake');
    w1.air.handleBridgeMessage({ type: 'button', button: 'right', down: true, x: 10, y: 10 });
    w1.air.handleBridgeMessage({ type: 'button', button: 'right', down: false, x: 10, y: 10 });
    assert.strictEqual(w1.wakes.length, 1, 'double-press must wake when disconnected');
    assert.ok(/double-press/i.test(w1.wakes[0]));
    // Rapid second double-press blocked by cooldown
    w1.air.handleBridgeMessage({ type: 'button', button: 'right', down: true, x: 10, y: 10 });
    w1.air.handleBridgeMessage({ type: 'button', button: 'right', down: true, x: 10, y: 10 });
    assert.strictEqual(w1.wakes.length, 1, 'cooldown must block repeat wake');

    // 2. When projector IS connected, double-press must NOT wake
    const w2 = setup({ wakeProjectorEnabled: true, wakeGesture: 'double' }, { isProjectorConnected: () => true });
    w2.air.handleBridgeMessage({ type: 'button', button: 'right', down: true, x: 10, y: 10 });
    w2.air.handleBridgeMessage({ type: 'button', button: 'right', down: false, x: 10, y: 10 });
    w2.air.handleBridgeMessage({ type: 'button', button: 'right', down: true, x: 10, y: 10 });
    assert.strictEqual(w2.wakes.length, 0, 'must not wake when projector is already connected');

    // 3. Long-press triggers when held and cancels cleanly when released early
    const w3 = setup({ wakeProjectorEnabled: true, wakeGesture: 'long' }, { isProjectorConnected: () => false, wakeLongMs: 60 });
    w3.air.handleBridgeMessage(key(13));
    await new Promise((r) => setTimeout(r, 20));
    w3.air.handleBridgeMessage({ type: 'key', down: false, vkey: 13, fromAirMouse: true });
    await new Promise((r) => setTimeout(r, 80));
    assert.strictEqual(w3.wakes.length, 0, 'early release must cancel long-press wake');
    w3.air.handleBridgeMessage(key(13));
    await new Promise((r) => setTimeout(r, 95));
    assert.strictEqual(w3.wakes.length, 1, 'holding key past wakeLongMs must wake');
    assert.ok(/long-press/i.test(w3.wakes[0]));

    // 4. Custom wake button only reacts to the captured button
    const w4 = setup({ wakeProjectorEnabled: true, wakeGesture: 'double', wakeButton: 'right' }, { isProjectorConnected: () => false });
    w4.air.handleBridgeMessage({ type: 'button', button: 'left', down: true, x: 1, y: 1 });
    w4.air.handleBridgeMessage({ type: 'button', button: 'left', down: false, x: 1, y: 1 });
    w4.air.handleBridgeMessage({ type: 'button', button: 'left', down: true, x: 1, y: 1 });
    assert.strictEqual(w4.wakes.length, 0, 'non-matching button must not wake');
    w4.air.handleBridgeMessage({ type: 'button', button: 'right', down: true, x: 1, y: 1 });
    w4.air.handleBridgeMessage({ type: 'button', button: 'right', down: false, x: 1, y: 1 });
    w4.air.handleBridgeMessage({ type: 'button', button: 'right', down: true, x: 1, y: 1 });
    assert.strictEqual(w4.wakes.length, 1, 'matching captured button must wake');

    // 5. Alternating presenter keys (Shift+F5 then Esc) in default Any Button + 'both' mode must wake
    const w5 = setup({ wakeProjectorEnabled: true, wakeGesture: 'both' }, { isProjectorConnected: () => false });
    w5.air.handleBridgeMessage(key(16));  // Shift modifier ignored
    w5.air.handleBridgeMessage(key(116)); // F5
    w5.air.handleBridgeMessage({ type: 'key', down: false, vkey: 116, fromAirMouse: true });
    w5.air.handleBridgeMessage({ type: 'key', down: false, vkey: 16, fromAirMouse: true });
    assert.strictEqual(w5.wakes.length, 0, 'single Shift+F5 press must not wake');
    w5.air.handleBridgeMessage(key(27));  // Esc (alternated code from same presenter button)
    assert.strictEqual(w5.wakes.length, 1, 'alternating presenter keys within window must wake in Any Button mode');

    // 6. Custom captured wakeVKey=116 (F5) matches alternating Shift+F5 <-> Esc double-press
    const w6 = setup({ wakeProjectorEnabled: true, wakeGesture: 'double', wakeVKey: 116 }, { isProjectorConnected: () => false });
    w6.air.handleBridgeMessage(key(16));
    w6.air.handleBridgeMessage(key(116));
    w6.air.handleBridgeMessage({ type: 'key', down: false, vkey: 116, fromAirMouse: true });
    w6.air.handleBridgeMessage({ type: 'key', down: false, vkey: 16, fromAirMouse: true });
    assert.strictEqual(w6.wakes.length, 0);
    w6.air.handleBridgeMessage(key(27));
    assert.strictEqual(w6.wakes.length, 1, 'custom wakeVKey=116 must match alternating Esc double-press');

    // 7. Mis-captured modifier wakeVKey=16 (Shift) auto-recovers to Any Button mode and still wakes
    const w7 = setup({ wakeProjectorEnabled: true, wakeGesture: 'double', wakeVKey: 16 }, { isProjectorConnected: () => false });
    w7.air.handleBridgeMessage(key(16));
    w7.air.handleBridgeMessage(key(116));
    w7.air.handleBridgeMessage({ type: 'key', down: false, vkey: 116, fromAirMouse: true });
    w7.air.handleBridgeMessage({ type: 'key', down: false, vkey: 16, fromAirMouse: true });
    w7.air.handleBridgeMessage(key(27));
    assert.strictEqual(w7.wakes.length, 1, 'mis-captured Shift wakeVKey=16 must auto-recover and wake');

    // 8. Corner cursor-lock button (VK 66 'B'): single short pulse wakes when disconnected
    const w8 = setup({ wakeProjectorEnabled: true, wakeGesture: 'both' }, { isProjectorConnected: () => false });
    w8.air.handleBridgeMessage(key(66));
    w8.air.handleBridgeMessage({ type: 'key', down: false, vkey: 66, fromAirMouse: true });
    assert.strictEqual(w8.wakes.length, 1, 'single VK 66 pulse must wake disconnected projector');
    assert.ok(/hardware long-press/i.test(w8.wakes[0]));

    const w9 = setup({ wakeProjectorEnabled: true, wakeGesture: 'both' }, { isProjectorConnected: () => true });
    w9.air.handleBridgeMessage(key(66));
    w9.air.handleBridgeMessage({ type: 'key', down: false, vkey: 66, fromAirMouse: true });
    assert.strictEqual(w9.wakes.length, 0, 'single VK 66 pulse must NOT wake when projector is connected');
    assert.strictEqual(w9.blanks.length, 0, 'single VK 66 pulse must NOT toggle blank when connected');
  }

  // Fullscreen button: single press toggles fullscreen; double press toggles projector Blank Screen
  {
    const f1 = setup({ fullscreenVKey: 123 }, { fsDoubleMs: 60 });
    f1.air.handleBridgeMessage(key(123));
    f1.air.handleBridgeMessage({ type: 'key', down: false, vkey: 123, fromAirMouse: true });
    assert.deepStrictEqual(f1.actions(), [], 'single fullscreen press waits for double-press window');
    await new Promise((r) => setTimeout(r, 90));
    assert.deepStrictEqual(f1.actions(), ['toggle-fullscreen'], 'single fullscreen press toggles fullscreen after window');
    assert.strictEqual(f1.blanks.length, 0);

    const f2 = setup({ fullscreenVKey: 123 }, { fsDoubleMs: 80 });
    f2.air.handleBridgeMessage(key(123));
    f2.air.handleBridgeMessage({ type: 'key', down: false, vkey: 123, fromAirMouse: true });
    f2.air.handleBridgeMessage(key(123));
    await new Promise((r) => setTimeout(r, 110));
    assert.strictEqual(f2.blanks.length, 1, 'double fullscreen press triggers projector blank');
    assert.deepStrictEqual(f2.actions(), [], 'double fullscreen press must NOT toggle fullscreen');

    // Alternating presenter Fullscreen keys (Shift+F5 <-> Esc) with default fsDoubleMs (550ms)
    const f3 = setup({ fullscreenVKey: 116 }, { fsDoubleMs: 'default' });
    f3.air.handleBridgeMessage(key(16));
    f3.air.handleBridgeMessage(key(116));
    f3.air.handleBridgeMessage({ type: 'key', down: false, vkey: 116, fromAirMouse: true });
    f3.air.handleBridgeMessage({ type: 'key', down: false, vkey: 16, fromAirMouse: true });
    await new Promise((r) => setTimeout(r, 450));
    f3.air.handleBridgeMessage(key(27));
    f3.air.handleBridgeMessage({ type: 'key', down: false, vkey: 27, fromAirMouse: true });
    await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(f3.blanks.length, 1, 'Shift+F5 then Esc within 450ms must toggle projector blank');
    assert.deepStrictEqual(f3.actions(), [], 'alternating double-press must NOT toggle fullscreen');

    // Reverse pair (Esc then Shift+F5) when fullscreenVKey is 27
    const f4 = setup({ fullscreenVKey: 27 }, { fsDoubleMs: 120 });
    f4.air.handleBridgeMessage(key(27));
    f4.air.handleBridgeMessage({ type: 'key', down: false, vkey: 27, fromAirMouse: true });
    f4.air.handleBridgeMessage(key(116));
    await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(f4.blanks.length, 1, 'Esc then Shift+F5 with fullscreenVKey=27 must toggle projector blank');
    assert.deepStrictEqual(f4.actions(), []);

    // F11 (VK 122) still toggles fullscreen/blank even when fullscreenVKey is 116
    const f5 = setup({ fullscreenVKey: 116 }, { fsDoubleMs: 80 });
    f5.air.handleBridgeMessage(key(122));
    await new Promise((r) => setTimeout(r, 110));
    assert.deepStrictEqual(f5.actions(), ['toggle-fullscreen'], 'F11 must still toggle fullscreen');

    // Disconnected projector: double-press presenter Fullscreen wakes projector WITHOUT blank/fullscreen
    const f6 = setup({ fullscreenVKey: 116, wakeProjectorEnabled: true, wakeGesture: 'both' }, { isProjectorConnected: () => false, fsDoubleMs: 120 });
    f6.air.handleBridgeMessage(key(16));
    f6.air.handleBridgeMessage(key(116));
    f6.air.handleBridgeMessage({ type: 'key', down: false, vkey: 116, fromAirMouse: true });
    f6.air.handleBridgeMessage({ type: 'key', down: false, vkey: 16, fromAirMouse: true });
    f6.air.handleBridgeMessage(key(27));
    await new Promise((r) => setTimeout(r, 160));
    assert.strictEqual(f6.wakes.length, 1, 'double-press presenter FS while disconnected must wake projector');
    assert.strictEqual(f6.blanks.length, 0, 'wake double-press must NOT also trigger blank');
    assert.deepStrictEqual(f6.actions(), [], 'wake double-press must NOT also toggle fullscreen');
  }

  console.log('AIRMOUSE INPUT TESTS PASSED!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
