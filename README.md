# Classroom Projector Studio (דף על הלוח)

A classroom File Explorer and PDF/Word viewer that streams **directly to a Sony VPL projector** over the LAN, built for a **USB AirMouse** on a whiteboard. The PC's own screen stays a normal Windows desktop.

## How it works
- Streams over LAN to the projector (default `10.0.0.211`) using the Pixelworks pwLink / PrioRFB protocol (control `TCP 5500`, projector dials back to `TCP 28797`, native 1280x800).
- No Sony software, no taskbar and no floating toolbar ever appear on the whiteboard.
- Permanent auto-reconnect if the projector restarts or the LAN drops.
- The USB AirMouse (`VID_1919&PID_1919`) drives a large virtual cursor on the whiteboard without moving the normal PC mouse. Press `Ctrl+Shift+M` any time to toggle isolation.

## Quick start
1. Double-click `DafAlHaLuach.exe` (or `Launch Classroom Projector.bat`).
2. The Control Window opens on the PC monitor (live preview and settings).
3. The projector receives only the big-icon Explorer and the PDF viewer.

## AirMouse controls
| Button | Action |
|---|---|
| Left click | Open folder / file, press buttons, drag-to-pan when zoomed |
| Right click | Back / parent folder (Explorer) - quick menu (viewer) |
| Volume up / down | Zoom in / out (viewer), icon size (Explorer) |
| Scroll | Scroll folders and pages |
| Fullscreen button | Pure fullscreen PDF (move to the top edge or right-click to restore). Use "Capture Fullscreen Button" in the AirMouse tab to map any remote button |

## Quick start (Ubuntu Linux)
```bash
git clone https://github.com/a025803922-lgtm/daf-al-haluach.git
cd daf-al-haluach
chmod +x setup-ubuntu.sh && ./setup-ubuntu.sh
```
Log out and back in once so the AirMouse `evdev` isolation permissions (`input` group + udev rule) apply, then launch **דף על הלוח** from your Desktop or Application Menu (or `./launch-ubuntu.sh`). Online updates from GitHub work identically on both Windows and Ubuntu.

## Network setup
The PC and the projector must be on the **same local network**: the projector connects back to the PC, so a router in between will block it. If the PC uses Wi-Fi for internet and a cable for the projector, give the Ethernet adapter a fixed address on the projector's subnet (for example `10.0.0.50 / 255.255.255.0`, **no gateway**). Allow inbound `TCP 28797` in Windows Firewall (`Allow Projector Firewall Port.bat`, run as administrator).

## Moving to another PC
1. Copy the whole folder (including `node_modules`), or run `npm install` (Electron needs its post-install download).
2. Plug in the AirMouse and run `DafAlHaLuach.exe`.
3. AirMouse tab: Refresh and pick the device if it differs from the default.
4. Folders & Network tab: enable "Start automatically when PC turns on".

## Project layout
| File | Purpose |
|---|---|
| `main.js` | App start-up, windows, projector capture pipeline, IPC wiring |
| `preload.js` | Renderer API (table of IPC channels) |
| `pwlink-streamer.js` | pwLink protocol, connection and auto-reconnect |
| `airmouse-bridge.js` / `airmouse-input.js` | Native mouse helper process and button/key -> action mapping |
| `lock-screen.js`, `tray.js`, `startup.js` | PIN lock, tray icon, start with Windows |
| `config-store.js`, `paths.js`, `app-protocol.js` | Settings, paths, `app://` content server |
| `ipc-files.js`, `ipc-updater.js`, `fs-service.js`, `doc-converter.js`, `updater.js` | Files / Word conversion / GitHub updates |
| `smoke-test.js` | End-to-end UI test |
| `renderer/` | Whiteboard and control-window UI |

## Tests
- `npm test` - unit tests (core, AirMouse mapping, projector reconnect with a fake projector).
- `node_modules\electron\dist\electron.exe . --smoke-test --no-projector` - full UI smoke test on a temporary profile.
