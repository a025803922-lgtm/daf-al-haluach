#!/usr/bin/env python3
"""
Linux evdev AirMouse bridge for דף על הלוח (Daf Al HaLuach).
Pure Python 3 standard library — reads /dev/input/event* directly and uses
EVIOCGRAB to exclusively isolate the AirMouse USB receiver from the desktop.
Communicates over stdin/stdout JSON lines identical to AirMouseBridge.exe.
"""

import fcntl
import glob
import json
import os
import select
import struct
import sys
import threading
import time

EVIOCGRAB = 0x40044590
EV_KEY = 0x01
EV_REL = 0x02

REL_X = 0
REL_Y = 1
REL_HWHEEL = 6
REL_WHEEL = 8

INPUT_EVENT_FMT = "llHHi"
INPUT_EVENT_SIZE = struct.calcsize(INPUT_EVENT_FMT)

MOUSE_BUTTONS = {
    272: "left",    # BTN_LEFT
    273: "right",   # BTN_RIGHT
    274: "middle",  # BTN_MIDDLE
    275: "x1",      # BTN_SIDE
    276: "x2",      # BTN_EXTRA
}

# Linux KEY_* -> Windows VK_* mapping so airmouse-input.js works identically on both OSes.
LINUX_KEY_TO_VK = {
    1: 27,    # ESC
    2: 49, 3: 50, 4: 51, 5: 52, 6: 53, 7: 54, 8: 55, 9: 56, 10: 57, 11: 48,  # 1-9, 0
    14: 8,    # BACKSPACE
    15: 9,    # TAB
    16: 81, 17: 87, 18: 69, 19: 82, 20: 84, 21: 89, 22: 85, 23: 73, 24: 79, 25: 80,  # Q-P
    28: 13,   # ENTER
    29: 17,   # LEFTCTRL
    30: 65, 31: 83, 32: 68, 33: 70, 34: 71, 35: 72, 36: 74, 37: 75, 38: 76,  # A-L
    42: 16,   # LEFTSHIFT
    44: 90, 45: 88, 46: 67, 47: 86, 48: 66, 49: 78, 50: 77,  # Z-M
    54: 16,   # RIGHTSHIFT
    56: 18,   # LEFTALT
    57: 32,   # SPACE
    59: 112, 60: 113, 61: 114, 62: 115, 63: 116,  # F1-F5
    64: 117, 65: 118, 66: 119, 67: 120, 68: 121,  # F6-F10
    87: 122, 88: 123,  # F11, F12
    96: 13,   # KPENTER
    97: 17,   # RIGHTCTRL
    100: 18,  # RIGHTALT
    102: 36,  # HOME
    103: 38,  # UP
    104: 33,  # PAGEUP
    105: 37,  # LEFT
    106: 39,  # RIGHT
    107: 35,  # END
    108: 40,  # DOWN
    109: 34,  # PAGEDOWN
    113: 173, # MUTE
    114: 174, # VOLUMEDOWN
    115: 175, # VOLUMEUP
    158: 166, # BACK
    159: 167, # FORWARD
    163: 176, # NEXTSONG
    164: 179, # PLAYPAUSE
    165: 177, # PREVIOUSSONG
    166: 178, # STOPCD
    172: 172, # HOMEPAGE
}

LINUX_KEY_TO_CONSUMER = {
    116: (0x30, "Power"),        # KEY_POWER
    142: (0x30, "Power"),        # KEY_SLEEP
    402: (0x9C, "ChannelUp"),    # KEY_CHANNELUP
    403: (0x9D, "ChannelDown"),  # KEY_CHANNELDOWN
}


class LinuxAirMouseBridge:
    def __init__(self):
        self.lock = threading.Lock()
        self.out_lock = threading.Lock()
        self.stop_event = threading.Event()

        self.target_vid_pid = "VID_1919&PID_1919"
        self.width = 1280
        self.height = 800
        self.sensitivity = 1.35
        self.isolate = True
        self.capture_any = False
        self.config_dirty = True

        self.cx = 640.0
        self.cy = 400.0
        self.last_emit_x = -1
        self.last_emit_y = -1
        self.last_move_emit = 0.0

        self.open_fds = {}  # fd -> dict(path, vid_pid, kind, is_target, grabbed)
        self.target_present = False
        self.status_initialized = False
        self.perm_warned = set()

    def emit(self, obj):
        line = json.dumps(obj, separators=(",", ":")) + "\n"
        with self.out_lock:
            try:
                sys.stdout.write(line)
                sys.stdout.flush()
            except Exception:
                pass

    def log_err(self, msg):
        try:
            sys.stderr.write(msg + "\n")
            sys.stderr.flush()
        except Exception:
            pass

    @staticmethod
    def _read_text(path):
        try:
            with open(path, "r", encoding="utf-8", errors="ignore") as f:
                return f.read().strip()
        except Exception:
            return ""

    def scan_sysfs_devices(self):
        found = []
        for sys_dir in sorted(glob.glob("/sys/class/input/event*")):
            ev_name = os.path.basename(sys_dir)
            dev_path = f"/dev/input/{ev_name}"
            if not os.path.exists(dev_path):
                continue
            vendor = self._read_text(os.path.join(sys_dir, "device", "id", "vendor"))
            product = self._read_text(os.path.join(sys_dir, "device", "id", "product"))
            if not vendor or not product:
                continue
            vid_pid = f"VID_{vendor.upper().zfill(4)}&PID_{product.upper().zfill(4)}"
            ev_hex = self._read_text(os.path.join(sys_dir, "device", "capabilities", "ev"))
            rel_hex = self._read_text(os.path.join(sys_dir, "device", "capabilities", "rel"))
            try:
                ev_bits = int(ev_hex.split()[-1], 16) if ev_hex else 0
            except Exception:
                ev_bits = 0
            try:
                rel_bits = int(rel_hex.split()[-1], 16) if rel_hex else 0
            except Exception:
                rel_bits = 0

            if (ev_bits & (1 << EV_REL)) and (rel_bits & (1 << REL_X)):
                kind = "mouse"
            elif ev_bits & (1 << EV_KEY):
                kind = "keyboard"
            else:
                kind = "hid"

            found.append({
                "path": dev_path,
                "vidPid": vid_pid,
                "kind": kind,
            })
        return found

    def emit_devices(self, devs=None):
        if devs is None:
            devs = self.scan_sysfs_devices()
        seen = set()
        out = []
        for d in devs:
            if d["kind"] == "hid":
                continue
            key = f"{d['kind']}:{d['vidPid']}"
            if key in seen:
                continue
            seen.add(key)
            out.append({"kind": d["kind"], "vidPid": d["vidPid"], "path": d["path"]})
        self.emit({"type": "devices", "devices": out})

    def _close_fd(self, fd):
        info = self.open_fds.pop(fd, None)
        if not info:
            return
        if info.get("grabbed"):
            try:
                fcntl.ioctl(fd, EVIOCGRAB, 0)
            except Exception:
                pass
        try:
            os.close(fd)
        except Exception:
            pass

    def close_all(self):
        for fd in list(self.open_fds.keys()):
            self._close_fd(fd)

    def sync_devices(self, force_status=False):
        with self.lock:
            target_vp = self.target_vid_pid.upper()
            want_isolate = self.isolate and not self.capture_any
            want_capture_any = self.capture_any

        devs = self.scan_sysfs_devices()
        present = any(d["vidPid"].upper() == target_vp for d in devs)
        if force_status or not self.status_initialized or present != self.target_present:
            self.target_present = present
            self.status_initialized = True
            self.emit({"type": "target_status", "connected": present, "vidPid": target_vp})

        desired = {}
        for d in devs:
            is_target = bool(target_vp) and d["vidPid"].upper() == target_vp
            if is_target or (want_capture_any and d["kind"] != "hid"):
                desired[d["path"]] = {
                    "path": d["path"],
                    "vid_pid": d["vidPid"],
                    "kind": d["kind"],
                    "is_target": is_target,
                    "want_grab": is_target and want_isolate,
                }

        # Close removed / no-longer-desired nodes
        for fd in list(self.open_fds.keys()):
            info = self.open_fds[fd]
            spec = desired.get(info["path"])
            if not spec or spec["vid_pid"] != info["vid_pid"]:
                self._close_fd(fd)
                continue
            # Update grab state on existing target fds
            if info["grabbed"] != spec["want_grab"]:
                try:
                    fcntl.ioctl(fd, EVIOCGRAB, 1 if spec["want_grab"] else 0)
                    info["grabbed"] = spec["want_grab"]
                except Exception:
                    pass
            info["is_target"] = spec["is_target"]

        open_paths = {info["path"] for info in self.open_fds.values()}
        for path, spec in desired.items():
            if path in open_paths:
                continue
            try:
                fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
            except PermissionError:
                if path not in self.perm_warned:
                    self.perm_warned.add(path)
                    self.log_err(
                        f"Permission denied opening {path} — run ./setup-ubuntu.sh (and log out/in) to grant input group access"
                    )
                continue
            except OSError:
                continue

            grabbed = False
            if spec["want_grab"]:
                try:
                    fcntl.ioctl(fd, EVIOCGRAB, 1)
                    grabbed = True
                except OSError as exc:
                    self.log_err(f"Could not grab {path}: {exc}")

            self.open_fds[fd] = {
                "path": path,
                "vid_pid": spec["vid_pid"],
                "kind": spec["kind"],
                "is_target": spec["is_target"],
                "grabbed": grabbed,
            }

        self.emit_devices(devs)

    def _emit_move_if_ready(self, force=False):
        with self.lock:
            ix = int(round(self.cx))
            iy = int(round(self.cy))
        now = time.monotonic()
        if not force and (now - self.last_move_emit) < 0.014:
            return
        if ix == self.last_emit_x and iy == self.last_emit_y:
            return
        self.last_emit_x = ix
        self.last_emit_y = iy
        self.last_move_emit = now
        self.emit({"type": "move", "x": ix, "y": iy})

    def handle_event(self, info, ev_type, code, value):
        is_target = info["is_target"]
        vid_pid = info["vid_pid"]

        if ev_type == EV_REL:
            if not is_target:
                return
            with self.lock:
                sens = self.sensitivity
                w = self.width
                h = self.height
                if code == REL_X:
                    self.cx = max(0.0, min(float(w - 1), self.cx + value * sens))
                    moved = True
                elif code == REL_Y:
                    self.cy = max(0.0, min(float(h - 1), self.cy + value * sens))
                    moved = True
                else:
                    moved = False
                ix = int(round(self.cx))
                iy = int(round(self.cy))
            if moved:
                self._emit_move_if_ready()
            elif code == REL_WHEEL and value != 0:
                self.emit({"type": "wheel", "delta": int(value) * 120, "x": ix, "y": iy})
            elif code == REL_HWHEEL and value != 0:
                self.emit({"type": "hwheel", "delta": int(value) * 120, "x": ix, "y": iy})
            return

        if ev_type == EV_KEY:
            btn = MOUSE_BUTTONS.get(code)
            if btn is not None:
                if value == 2:
                    return
                down = value == 1
                if is_target:
                    self._emit_move_if_ready(force=True)
                    with self.lock:
                        ix = int(round(self.cx))
                        iy = int(round(self.cy))
                    self.emit({"type": "button", "button": btn, "down": down, "x": ix, "y": iy})
                elif self.capture_any and down and btn == "left":
                    self.emit({"type": "device_detected", "kind": "mouse", "vidPid": vid_pid})
                return

            consumer = LINUX_KEY_TO_CONSUMER.get(code)
            if consumer is not None and value == 1 and (is_target or self.capture_any):
                usage, cname = consumer
                self.emit({
                    "type": "consumer",
                    "usage": usage,
                    "name": cname,
                    "rawHex": f"{usage:02X}",
                    "fromAirMouse": is_target,
                    "vidPid": vid_pid,
                })
                return

            vk = LINUX_KEY_TO_VK.get(code)
            if vk is None:
                return
            if value == 2:
                # Ignore auto-repeat so AirMouse wake & double-press behave cleanly
                return
            down = value == 1
            if is_target:
                self.emit({"type": "key", "vkey": vk, "down": down, "fromAirMouse": True, "vidPid": vid_pid})
            elif self.capture_any and down:
                self.emit({"type": "key", "vkey": vk, "down": True, "fromAirMouse": False, "vidPid": vid_pid})
            elif vk in (174, 175):
                self.emit({"type": "key", "vkey": vk, "down": down, "fromAirMouse": False, "vidPid": vid_pid})

    def stdin_loop(self):
        try:
            for raw in sys.stdin:
                line = raw.strip()
                if not line:
                    continue
                try:
                    cmd = json.loads(line)
                except Exception:
                    continue
                name = cmd.get("cmd")
                if name == "quit":
                    self.stop_event.set()
                    return
                if name == "listDevices":
                    with self.lock:
                        self.config_dirty = True
                    continue
                if name == "setPos":
                    with self.lock:
                        if "x" in cmd:
                            self.cx = max(0.0, min(float(self.width - 1), float(cmd["x"])))
                        if "y" in cmd:
                            self.cy = max(0.0, min(float(self.height - 1), float(cmd["y"])))
                    continue
                if name == "config":
                    with self.lock:
                        vp = cmd.get("vidPid")
                        if isinstance(vp, str):
                            self.target_vid_pid = vp.upper()
                        w = cmd.get("width")
                        h = cmd.get("height")
                        sens = cmd.get("sensitivity")
                        if isinstance(w, (int, float)) and w >= 320:
                            self.width = int(w)
                        if isinstance(h, (int, float)) and h >= 240:
                            self.height = int(h)
                        if isinstance(sens, (int, float)) and 0.2 <= sens <= 6.0:
                            self.sensitivity = float(sens)
                        if "isolate" in cmd:
                            self.isolate = bool(cmd["isolate"])
                        if "captureAny" in cmd:
                            self.capture_any = bool(cmd["captureAny"])
                        self.cx = max(0.0, min(float(self.width - 1), self.cx))
                        self.cy = max(0.0, min(float(self.height - 1), self.cy))
                        self.config_dirty = True
                        ack = {
                            "type": "config_ack",
                            "vidPid": self.target_vid_pid,
                            "isolate": self.isolate,
                            "sensitivity": self.sensitivity,
                        }
                    self.emit(ack)
        except Exception:
            pass
        finally:
            self.stop_event.set()

    def run(self):
        t = threading.Thread(target=self.stdin_loop, daemon=True)
        t.start()

        self.sync_devices(force_status=True)
        self.emit({"type": "ready"})
        last_scan = time.monotonic()

        try:
            while not self.stop_event.is_set():
                now = time.monotonic()
                with self.lock:
                    need_scan = self.config_dirty
                    self.config_dirty = False
                if need_scan or (now - last_scan >= 1.5):
                    last_scan = now
                    self.sync_devices(force_status=False)

                fds = list(self.open_fds.keys())
                if not fds:
                    time.sleep(0.08)
                    continue

                try:
                    readable, _, _ = select.select(fds, [], [], 0.1)
                except (OSError, ValueError):
                    last_scan = 0.0
                    continue

                for fd in readable:
                    info = self.open_fds.get(fd)
                    if not info:
                        continue
                    try:
                        data = os.read(fd, INPUT_EVENT_SIZE * 32)
                    except BlockingIOError:
                        continue
                    except OSError:
                        self._close_fd(fd)
                        last_scan = 0.0
                        continue
                    if not data:
                        self._close_fd(fd)
                        last_scan = 0.0
                        continue
                    usable = (len(data) // INPUT_EVENT_SIZE) * INPUT_EVENT_SIZE
                    for off in range(0, usable, INPUT_EVENT_SIZE):
                        _sec, _usec, ev_type, code, value = struct.unpack_from(INPUT_EVENT_FMT, data, off)
                        self.handle_event(info, ev_type, code, value)
        finally:
            self.close_all()


if __name__ == "__main__":
    LinuxAirMouseBridge().run()
