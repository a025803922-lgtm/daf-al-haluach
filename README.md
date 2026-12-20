# Classroom Projector Studio

A direct-to-Sony-projector classroom File Explorer & PDF Viewer built for **USB AirMouse** control on a whiteboard — while keeping the **PC's own screen 100% normal Windows**.

## How It Works
- Streams **directly** over LAN to your **Sony VPL-EW575** (`10.0.0.211`) using the Pixelworks `pwLink` / PrioRFB protocol (`TCP 5500` → `TCP 28797`, native `1280×800` WXGA).
- **No Sony software required**, no Windows taskbar, no browser, and no floating toolbar can ever appear on the whiteboard.
- **Built-in permanent auto-reconnect:** automatically reconnects if the projector restarts or loses LAN.
- **Isolated USB AirMouse (`VID_1919&PID_1919`):** drives the big virtual cursor on the whiteboard without moving or clicking on your normal PC screen (press **`Ctrl+Shift+M`** anytime to toggle isolation).

## Quick Start
1. Double-click **`DafAlHaLuach.exe`** (with the Hebrew **דף** icon). *(You can also use `Launch Classroom Projector.bat`.)*
2. The **Control Window** opens normally on your PC monitor (showing a live interactive preview + settings).
3. Your **Sony projector whiteboard** automatically receives ONLY the big-icon File Explorer & PDF Viewer.

## AirMouse Controls
| Button | Action |
|---|---|
| **Left Click** | Open folder / PDF / image, click buttons, or drag-to-pan when zoomed in |
| **Right Click** | **Back / Parent Folder** in Explorer · **Big Quick Menu Overlay** in PDF/Image Viewer |
| **Volume Up / Down** | **Zoom In / Zoom Out** (PDF & Image) · icon size in Explorer |
| **Scroll Up / Down** | Smooth scroll through folders and PDF pages |
| **Fullscreen Button** | Toggle **Pure Fullscreen PDF Mode** (hides even the top bar — move cursor to top edge or right-click to restore). Use **Capture Fullscreen Button** in the AirMouse tab to map any button on your remote! |

## Keyboard Shortcut
- **`Ctrl + Shift + M`** — Emergency toggle for AirMouse Isolation (returns AirMouse control to Windows desktop immediately).

## Moving to the Classroom PC
1. Copy the entire `classroom-projector` folder to the classroom PC (Node.js + `npm install` are only needed if `node_modules` wasn't copied).
2. Plug in the USB AirMouse and double-click **`DafAlHaLuach.exe`**.
3. Open **AirMouse** tab → click **Refresh** and select your AirMouse device if different from `VID_1919&PID_1919`.
4. Open **Folders & Network** tab → enable **Start automatically when PC turns on**.
5. Make sure Windows Firewall allows inbound **TCP 28797** if prompted on the new PC.
