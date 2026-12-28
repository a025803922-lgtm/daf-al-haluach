using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace AirMouseBridge
{
    internal static class Native
    {
        public const int WM_INPUT = 0x00FF;
        public const int WM_INPUT_DEVICE_CHANGE = 0x00FE;
        public const int WM_DESTROY = 0x0002;
        public const int WM_HOTKEY = 0x0312;

        public const int WH_KEYBOARD_LL = 13;
        public const int WH_MOUSE_LL = 14;

        public const int WM_KEYDOWN = 0x0100;
        public const int WM_KEYUP = 0x0101;
        public const int WM_SYSKEYDOWN = 0x0104;
        public const int WM_SYSKEYUP = 0x0105;

        public const int WM_LBUTTONDOWN = 0x0201;
        public const int WM_LBUTTONUP = 0x0202;
        public const int WM_RBUTTONDOWN = 0x0204;
        public const int WM_RBUTTONUP = 0x0205;
        public const int WM_MBUTTONDOWN = 0x0207;
        public const int WM_MBUTTONUP = 0x0208;
        public const int WM_XBUTTONDOWN = 0x020B;
        public const int WM_XBUTTONUP = 0x020C;

        public const uint RID_INPUT = 0x10000003;
        public const uint RIDI_DEVICENAME = 0x20000007;

        public const uint RIM_TYPEMOUSE = 0;
        public const uint RIM_TYPEKEYBOARD = 1;
        public const uint RIM_TYPEHID = 2;

        public const uint RIDEV_INPUTSINK = 0x00000100;
        public const uint RIDEV_DEVNOTIFY = 0x00002000;

        public const ushort RI_MOUSE_LEFT_BUTTON_DOWN = 0x0001;
        public const ushort RI_MOUSE_LEFT_BUTTON_UP = 0x0002;
        public const ushort RI_MOUSE_RIGHT_BUTTON_DOWN = 0x0004;
        public const ushort RI_MOUSE_RIGHT_BUTTON_UP = 0x0008;
        public const ushort RI_MOUSE_MIDDLE_BUTTON_DOWN = 0x0010;
        public const ushort RI_MOUSE_MIDDLE_BUTTON_UP = 0x0020;
        public const ushort RI_MOUSE_BUTTON_4_DOWN = 0x0040;
        public const ushort RI_MOUSE_BUTTON_4_UP = 0x0080;
        public const ushort RI_MOUSE_BUTTON_5_DOWN = 0x0100;
        public const ushort RI_MOUSE_BUTTON_5_UP = 0x0200;
        public const ushort RI_MOUSE_WHEEL = 0x0400;
        public const ushort RI_MOUSE_HWHEEL = 0x0800;
        public const ushort RI_KEY_BREAK = 0x0001;
        public const ushort MOUSE_MOVE_ABSOLUTE = 0x01;

        public const int VK_RETURN = 0x0D;
        public const int VK_ESCAPE = 0x1B;
        public const int VK_PRIOR = 0x21;
        public const int VK_NEXT = 0x22;
        public const int VK_F5 = 0x74;
        public const int VK_BROWSER_BACK = 0xA6;
        public const int VK_BROWSER_FORWARD = 0xA7;
        public const int VK_BROWSER_HOME = 0xAC;
        public const int VK_VOLUME_MUTE = 0xAD;
        public const int VK_VOLUME_DOWN = 0xAE;
        public const int VK_VOLUME_UP = 0xAF;
        public const int VK_MEDIA_NEXT_TRACK = 0xB0;
        public const int VK_MEDIA_PREV_TRACK = 0xB1;
        public const int VK_MEDIA_STOP = 0xB2;
        public const int VK_MEDIA_PLAY_PAUSE = 0xB3;
        public const int VK_LAUNCH_MEDIA_SELECT = 0xB5;
        public const uint KEYEVENTF_KEYUP = 0x0002;

        public delegate IntPtr LowLevelHookProc(int nCode, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        public struct RAWINPUTDEVICE
        {
            public ushort usUsagePage;
            public ushort usUsage;
            public uint dwFlags;
            public IntPtr hwndTarget;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RAWINPUTDEVICELIST
        {
            public IntPtr hDevice;
            public uint dwType;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RAWINPUTHEADER
        {
            public uint dwType;
            public uint dwSize;
            public IntPtr hDevice;
            public IntPtr wParam;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct RAWMOUSE
        {
            [FieldOffset(0)]  public ushort usFlags;
            [FieldOffset(4)]  public ushort usButtonFlags;
            [FieldOffset(6)]  public short usButtonData;
            [FieldOffset(8)]  public uint ulRawButtons;
            [FieldOffset(12)] public int lLastX;
            [FieldOffset(16)] public int lLastY;
            [FieldOffset(20)] public uint ulExtraInformation;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RAWKEYBOARD
        {
            public ushort MakeCode;
            public ushort Flags;
            public ushort Reserved;
            public ushort VKey;
            public uint Message;
            public uint ExtraInformation;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KBDLLHOOKSTRUCT
        {
            public uint vkCode;
            public uint scanCode;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int x;
            public int y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MSLLHOOKSTRUCT
        {
            public POINT pt;
            public uint mouseData;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool RegisterRawInputDevices(RAWINPUTDEVICE[] pRawInputDevices, uint uiNumDevices, uint cbSize);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint GetRawInputData(IntPtr hRawInput, uint uiCommand, IntPtr pData, ref uint pcbSize, uint cbSizeHeader);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint GetRawInputDeviceList([In, Out] RAWINPUTDEVICELIST[] pRawInputDeviceList, ref uint puiNumDevices, uint cbSize);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern uint GetRawInputDeviceInfo(IntPtr hDevice, uint uiCommand, StringBuilder pData, ref uint pcbSize);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr SetWindowsHookEx(int idHook, LowLevelHookProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll")]
        public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
        public static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("kernel32.dll")]
        public static extern uint GetTickCount();

        [DllImport("user32.dll")]
        public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

        [DllImport("winmm.dll")]
        public static extern uint timeBeginPeriod(uint uMilliseconds);

        [DllImport("winmm.dll")]
        public static extern uint timeEndPeriod(uint uMilliseconds);
    }

    internal sealed class BridgeForm : Form
    {
        private readonly object _outLock = new object();
        private readonly Queue<string> _outQueue = new Queue<string>();
        private readonly AutoResetEvent _outSignal = new AutoResetEvent(false);
        private volatile bool _outStop = false;
        private Thread _outThread;
        private readonly Dictionary<IntPtr, string> _deviceNames = new Dictionary<IntPtr, string>();

        private string _targetVidPid = "VID_1919&PID_1919";
        private int _width = 1280;
        private int _height = 800;
        private double _sensitivity = 1.35;
        private volatile bool _isolate = false;
        private volatile bool _captureAny = false;
        private bool _targetPresent = false;
        private bool _targetStatusInitialized = false;
        private System.Windows.Forms.Timer _devChangeTimer;

        private const double EMIT_INTERVAL_MS = 6.0;
        private const double PREC_MIN_GAIN = 0.50;
        private const double PREC_RAMP_COUNTS = 4.5;
        private const double SMOOTH_MIN_ALPHA = 0.88;
        private const double SMOOTH_MAX_ALPHA = 1.0;
        private const double SMOOTH_RAMP_PX = 4.0;
        private const double SMOOTH_SETTLE_EPS = 0.2;
        private const double CLICK_SYNC_RADIUS_PX = 6.0;

        private readonly object _stateLock = new object();
        private double _rawCx = 640.0;
        private double _rawCy = 400.0;
        private double _cx = 640.0;
        private double _cy = 400.0;
        private int _lastEmitX = -1;
        private int _lastEmitY = -1;
        private double _lastMoveEmitMs = -1000.0;
        private double _lastSmoothMs = 0.0;
        private bool _movePending = false;
        private System.Threading.Timer _settleTimer;
        private bool _highResTimerActive = false;

        private long _lastAirMouseTick = 0;
        private long _lastOtherMouseTick = 0;
        private long _lastAirMouseKeyTick = 0;
        private long _lastOtherKeyTick = 0;

        private bool _swallowedLDown = false;
        private bool _swallowedRDown = false;
        private bool _swallowedMDown = false;
        private bool _swallowedXDown = false;
        private readonly HashSet<int> _swallowedKeys = new HashSet<int>();

        private IntPtr _mouseHook = IntPtr.Zero;
        private IntPtr _kbdHook = IntPtr.Zero;
        private Native.LowLevelHookProc _mouseProc;
        private Native.LowLevelHookProc _kbdProc;

        private readonly Stopwatch _clock = Stopwatch.StartNew();

        public BridgeForm()
        {
            ShowInTaskbar = false;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            Size = new System.Drawing.Size(1, 1);
            Location = new System.Drawing.Point(-32000, -32000);
            Opacity = 0;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try { if (Native.timeBeginPeriod(1) == 0) _highResTimerActive = true; } catch { }
            _outStop = false;
            _outThread = new Thread(StdoutWriterLoop);
            _outThread.IsBackground = true;
            _outThread.Start();

            _devChangeTimer = new System.Windows.Forms.Timer();
            _devChangeTimer.Interval = 250;
            _devChangeTimer.Tick += (s, ev) =>
            {
                _devChangeTimer.Stop();
                HandleDeviceChangeDebounced();
            };
            _settleTimer = new System.Threading.Timer(_ => EmitMoveIfReady(false), null, Timeout.Infinite, Timeout.Infinite);
            RefreshDeviceList();
            RegisterInputs();
            InstallHooks();
            EmitDevices();
            CheckTargetPresence(true);
            EmitJson("{\"type\":\"ready\"}");

            Thread stdinThread = new Thread(ReadStdinLoop);
            stdinThread.IsBackground = true;
            stdinThread.Start();
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            if (_devChangeTimer != null)
            {
                _devChangeTimer.Stop();
                _devChangeTimer.Dispose();
                _devChangeTimer = null;
            }
            if (_settleTimer != null)
            {
                try
                {
                    _settleTimer.Change(Timeout.Infinite, Timeout.Infinite);
                    _settleTimer.Dispose();
                }
                catch { }
                _settleTimer = null;
            }
            UninstallHooks();
            if (_highResTimerActive)
            {
                try { Native.timeEndPeriod(1); } catch { }
                _highResTimerActive = false;
            }
            _outStop = true;
            _outSignal.Set();
            if (_outThread != null)
            {
                try { _outThread.Join(500); } catch { }
                _outThread = null;
            }
            try { _outSignal.Dispose(); } catch { }
            base.OnFormClosed(e);
        }

        private void RegisterInputs()
        {
            Native.RAWINPUTDEVICE[] devices = new Native.RAWINPUTDEVICE[4];
            // Mouse
            devices[0].usUsagePage = 0x01;
            devices[0].usUsage = 0x02;
            devices[0].dwFlags = Native.RIDEV_INPUTSINK | Native.RIDEV_DEVNOTIFY;
            devices[0].hwndTarget = Handle;
            // Keyboard
            devices[1].usUsagePage = 0x01;
            devices[1].usUsage = 0x06;
            devices[1].dwFlags = Native.RIDEV_INPUTSINK | Native.RIDEV_DEVNOTIFY;
            devices[1].hwndTarget = Handle;
            // Consumer control (Media / Volume / Power keys)
            devices[2].usUsagePage = 0x0C;
            devices[2].usUsage = 0x01;
            devices[2].dwFlags = Native.RIDEV_INPUTSINK | Native.RIDEV_DEVNOTIFY;
            devices[2].hwndTarget = Handle;
            // System control (Power / Sleep / Wake HID buttons)
            devices[3].usUsagePage = 0x01;
            devices[3].usUsage = 0x80;
            devices[3].dwFlags = Native.RIDEV_INPUTSINK | Native.RIDEV_DEVNOTIFY;
            devices[3].hwndTarget = Handle;

            Native.RegisterRawInputDevices(devices, (uint)devices.Length, (uint)Marshal.SizeOf(typeof(Native.RAWINPUTDEVICE)));
        }

        private void InstallHooks()
        {
            _mouseProc = MouseHookCallback;
            _kbdProc = KeyboardHookCallback;
            IntPtr hMod = Native.GetModuleHandle(null);
            _mouseHook = Native.SetWindowsHookEx(Native.WH_MOUSE_LL, _mouseProc, hMod, 0);
            _kbdHook = Native.SetWindowsHookEx(Native.WH_KEYBOARD_LL, _kbdProc, hMod, 0);
        }

        private void UninstallHooks()
        {
            if (_mouseHook != IntPtr.Zero)
            {
                Native.UnhookWindowsHookEx(_mouseHook);
                _mouseHook = IntPtr.Zero;
            }
            if (_kbdHook != IntPtr.Zero)
            {
                Native.UnhookWindowsHookEx(_kbdHook);
                _kbdHook = IntPtr.Zero;
            }
            ResetSwallowedButtons();
            ReleaseModifiers();
        }

        private void ResetSwallowedButtons()
        {
            _swallowedLDown = false;
            _swallowedRDown = false;
            _swallowedMDown = false;
            _swallowedXDown = false;
            _swallowedKeys.Clear();
        }

        private static void ReleaseModifiers()
        {
            try
            {
                byte[] vks = new byte[] { 0x10, 0x11, 0x12, 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5C };
                foreach (byte vk in vks)
                {
                    Native.keybd_event(vk, 0, Native.KEYEVENTF_KEYUP, UIntPtr.Zero);
                }
            }
            catch { }
        }

        private IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                int msg = wParam.ToInt32();
                // Always balance button UP against whether we swallowed its matching DOWN
                // so Windows never gets stuck thinking a mouse button is held down (which locks up the taskbar).
                if (msg == Native.WM_LBUTTONUP)
                {
                    if (_swallowedLDown) { _swallowedLDown = false; return (IntPtr)1; }
                    return Native.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                }
                if (msg == Native.WM_RBUTTONUP)
                {
                    if (_swallowedRDown) { _swallowedRDown = false; return (IntPtr)1; }
                    return Native.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                }
                if (msg == Native.WM_MBUTTONUP)
                {
                    if (_swallowedMDown) { _swallowedMDown = false; return (IntPtr)1; }
                    return Native.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                }
                if (msg == Native.WM_XBUTTONUP)
                {
                    if (_swallowedXDown) { _swallowedXDown = false; return (IntPtr)1; }
                    return Native.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                }

                if (_isolate)
                {
                    long now = _clock.ElapsedMilliseconds;
                    long airAge = now - Interlocked.Read(ref _lastAirMouseTick);
                    long otherAge = now - Interlocked.Read(ref _lastOtherMouseTick);
                    bool shouldSwallow = airAge < 150 && otherAge > 120;

                    if (msg == Native.WM_LBUTTONDOWN)
                    {
                        if (shouldSwallow) { _swallowedLDown = true; return (IntPtr)1; }
                        _swallowedLDown = false;
                        return Native.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                    }
                    if (msg == Native.WM_RBUTTONDOWN)
                    {
                        if (shouldSwallow) { _swallowedRDown = true; return (IntPtr)1; }
                        _swallowedRDown = false;
                        return Native.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                    }
                    if (msg == Native.WM_MBUTTONDOWN)
                    {
                        if (shouldSwallow) { _swallowedMDown = true; return (IntPtr)1; }
                        _swallowedMDown = false;
                        return Native.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                    }
                    if (msg == Native.WM_XBUTTONDOWN)
                    {
                        if (shouldSwallow) { _swallowedXDown = true; return (IntPtr)1; }
                        _swallowedXDown = false;
                        return Native.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                    }
                    if (shouldSwallow)
                    {
                        return (IntPtr)1;
                    }
                }
            }
            return Native.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
        }

        private IntPtr KeyboardHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && _isolate)
            {
                int msg = wParam.ToInt32();
                bool isUp = msg == Native.WM_KEYUP || msg == Native.WM_SYSKEYUP;
                bool isDown = msg == Native.WM_KEYDOWN || msg == Native.WM_SYSKEYDOWN;
                Native.KBDLLHOOKSTRUCT kb = (Native.KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(Native.KBDLLHOOKSTRUCT));
                int vk = (int)kb.vkCode;

                // Always swallow dedicated media/browser remote keys while isolated so they never trigger PC audio/media players.
                if (vk == Native.VK_VOLUME_MUTE || vk == Native.VK_VOLUME_DOWN || vk == Native.VK_VOLUME_UP ||
                    vk == Native.VK_MEDIA_NEXT_TRACK || vk == Native.VK_MEDIA_PREV_TRACK ||
                    vk == Native.VK_MEDIA_STOP || vk == Native.VK_MEDIA_PLAY_PAUSE ||
                    vk == Native.VK_LAUNCH_MEDIA_SELECT ||
                    vk == Native.VK_BROWSER_BACK || vk == Native.VK_BROWSER_FORWARD || vk == Native.VK_BROWSER_HOME)
                {
                    return (IntPtr)1;
                }

                // Swallow ONLY AirMouse-originated remote navigation keys (never normal PC keyboard typing or modifiers).
                if (vk == Native.VK_RETURN || vk == Native.VK_ESCAPE ||
                    vk == Native.VK_PRIOR || vk == Native.VK_NEXT || vk == Native.VK_F5)
                {
                    if (isUp)
                    {
                        if (_swallowedKeys.Remove(vk)) return (IntPtr)1;
                        return Native.CallNextHookEx(_kbdHook, nCode, wParam, lParam);
                    }
                    if (isDown)
                    {
                        long now = _clock.ElapsedMilliseconds;
                        long airKeyAge = now - Interlocked.Read(ref _lastAirMouseKeyTick);
                        long otherKeyAge = now - Interlocked.Read(ref _lastOtherKeyTick);
                        if (airKeyAge < 80 && otherKeyAge > 250)
                        {
                            _swallowedKeys.Add(vk);
                            return (IntPtr)1;
                        }
                    }
                }
            }
            return Native.CallNextHookEx(_kbdHook, nCode, wParam, lParam);
        }

        private void RefreshDeviceList()
        {
            _deviceNames.Clear();
            uint count = 0;
            uint size = (uint)Marshal.SizeOf(typeof(Native.RAWINPUTDEVICELIST));
            Native.GetRawInputDeviceList(null, ref count, size);
            if (count == 0) return;

            Native.RAWINPUTDEVICELIST[] list = new Native.RAWINPUTDEVICELIST[count];
            if (Native.GetRawInputDeviceList(list, ref count, size) == uint.MaxValue) return;

            for (int i = 0; i < count; i++)
            {
                if (list[i].dwType == Native.RIM_TYPEMOUSE || list[i].dwType == Native.RIM_TYPEKEYBOARD || list[i].dwType == Native.RIM_TYPEHID)
                {
                    string name = GetDeviceName(list[i].hDevice);
                    if (!string.IsNullOrEmpty(name))
                    {
                        _deviceNames[list[i].hDevice] = name;
                    }
                }
            }
        }

        private string GetDeviceName(IntPtr hDevice)
        {
            if (hDevice == IntPtr.Zero) return "";
            uint len = 0;
            Native.GetRawInputDeviceInfo(hDevice, Native.RIDI_DEVICENAME, null, ref len);
            if (len == 0) return "";
            StringBuilder sb = new StringBuilder((int)len + 2);
            Native.GetRawInputDeviceInfo(hDevice, Native.RIDI_DEVICENAME, sb, ref len);
            return sb.ToString();
        }

        private string LookupDeviceName(IntPtr hDevice)
        {
            string name;
            if (_deviceNames.TryGetValue(hDevice, out name)) return name;
            name = GetDeviceName(hDevice);
            if (!string.IsNullOrEmpty(name)) _deviceNames[hDevice] = name;
            return name;
        }

        private static string ExtractVidPid(string deviceName)
        {
            if (string.IsNullOrEmpty(deviceName)) return "";
            Match m = Regex.Match(deviceName, @"VID_[0-9A-Fa-f]{4}&PID_[0-9A-Fa-f]{4}");
            return m.Success ? m.Value.ToUpperInvariant() : "";
        }

        private bool IsTargetDevice(string deviceName)
        {
            if (string.IsNullOrEmpty(_targetVidPid) || string.IsNullOrEmpty(deviceName)) return false;
            return deviceName.IndexOf(_targetVidPid, StringComparison.OrdinalIgnoreCase) >= 0;
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Native.WM_INPUT)
            {
                HandleRawInput(m.LParam);
            }
            else if (m.Msg == Native.WM_INPUT_DEVICE_CHANGE)
            {
                if (_devChangeTimer != null)
                {
                    _devChangeTimer.Stop();
                    _devChangeTimer.Start();
                }
            }
            base.WndProc(ref m);
        }

        private void CheckTargetPresence(bool forceEmit)
        {
            bool present = false;
            foreach (string name in _deviceNames.Values)
            {
                if (IsTargetDevice(name))
                {
                    present = true;
                    break;
                }
            }
            if (forceEmit || !_targetStatusInitialized || present != _targetPresent)
            {
                _targetPresent = present;
                _targetStatusInitialized = true;
                EmitJson(string.Format(
                    "{{\"type\":\"target_status\",\"connected\":{0},\"vidPid\":\"{1}\"}}",
                    present ? "true" : "false", JsonEsc(_targetVidPid)));
            }
        }

        private void HandleDeviceChangeDebounced()
        {
            EmitDevices();
            CheckTargetPresence(false);
        }

        private void HandleRawInput(IntPtr hRawInput)
        {
            uint size = 0;
            uint headerSize = (uint)Marshal.SizeOf(typeof(Native.RAWINPUTHEADER));
            Native.GetRawInputData(hRawInput, Native.RID_INPUT, IntPtr.Zero, ref size, headerSize);
            if (size == 0 || size > 4096) return;

            IntPtr buffer = Marshal.AllocHGlobal((int)size);
            try
            {
                if (Native.GetRawInputData(hRawInput, Native.RID_INPUT, buffer, ref size, headerSize) != size) return;
                Native.RAWINPUTHEADER header = (Native.RAWINPUTHEADER)Marshal.PtrToStructure(buffer, typeof(Native.RAWINPUTHEADER));
                string devName = LookupDeviceName(header.hDevice);
                string vidPid = ExtractVidPid(devName);
                bool isTarget = IsTargetDevice(devName);
                long now = _clock.ElapsedMilliseconds;

                int dataOffset = (int)headerSize;

                if (header.dwType == Native.RIM_TYPEMOUSE)
                {
                    // RAWMOUSE starts right after RAWINPUTHEADER (offset 24 on x64, 16 on x86)
                    Native.RAWMOUSE mouse = (Native.RAWMOUSE)Marshal.PtrToStructure(IntPtr.Add(buffer, dataOffset), typeof(Native.RAWMOUSE));
                    bool hasActivity = mouse.lLastX != 0 || mouse.lLastY != 0 || mouse.usButtonFlags != 0;
                    if (isTarget)
                    {
                        if (hasActivity)
                        {
                            Interlocked.Exchange(ref _lastAirMouseTick, now);
                            ProcessAirMouse(mouse, vidPid);
                        }
                    }
                    else
                    {
                        if (hasActivity)
                        {
                            Interlocked.Exchange(ref _lastOtherMouseTick, now);
                        }
                        if (_captureAny && (mouse.usButtonFlags & Native.RI_MOUSE_LEFT_BUTTON_DOWN) != 0 && !string.IsNullOrEmpty(vidPid))
                        {
                            EmitJson("{\"type\":\"device_detected\",\"kind\":\"mouse\",\"vidPid\":\"" + JsonEsc(vidPid) + "\"}");
                        }
                    }
                }
                else if (header.dwType == Native.RIM_TYPEKEYBOARD)
                {
                    Native.RAWKEYBOARD kbd = (Native.RAWKEYBOARD)Marshal.PtrToStructure(IntPtr.Add(buffer, dataOffset), typeof(Native.RAWKEYBOARD));
                    bool isDown = (kbd.Flags & Native.RI_KEY_BREAK) == 0;
                    int vk = kbd.VKey;
                    if (vk == 255) return;

                    if (isTarget)
                    {
                        Interlocked.Exchange(ref _lastAirMouseKeyTick, now);
                        EmitJson(string.Format(
                            "{{\"type\":\"key\",\"vkey\":{0},\"down\":{1},\"fromAirMouse\":true,\"vidPid\":\"{2}\"}}",
                            vk, isDown ? "true" : "false", JsonEsc(vidPid)));
                    }
                    else
                    {
                        Interlocked.Exchange(ref _lastOtherKeyTick, now);
                        if (_captureAny && isDown && !string.IsNullOrEmpty(vidPid))
                        {
                            EmitJson(string.Format(
                                "{{\"type\":\"key\",\"vkey\":{0},\"down\":true,\"fromAirMouse\":false,\"vidPid\":\"{1}\"}}",
                                vk, JsonEsc(vidPid)));
                        }
                        else if (vk == Native.VK_VOLUME_UP || vk == Native.VK_VOLUME_DOWN)
                        {
                            // Also emit volume keys even if driver maps them through generic keyboard
                            EmitJson(string.Format(
                                "{{\"type\":\"key\",\"vkey\":{0},\"down\":{1},\"fromAirMouse\":false,\"vidPid\":\"{2}\"}}",
                                vk, isDown ? "true" : "false", JsonEsc(vidPid)));
                        }
                    }
                }
                else if (header.dwType == Native.RIM_TYPEHID)
                {
                    // Consumer control HID report: byte offsets after header: dwSizeHid (4), dwCount (4), bRawData...
                    if (size >= (uint)(dataOffset + 9) && (isTarget || _captureAny))
                    {
                        uint dwSizeHid = (uint)Marshal.ReadInt32(buffer, dataOffset);
                        uint dwCount = (uint)Marshal.ReadInt32(buffer, dataOffset + 4);
                        if (dwSizeHid >= 1 && dwCount >= 1 && (uint)(dataOffset + 8 + dwSizeHid) <= size)
                        {
                            byte[] raw = new byte[Math.Min(dwSizeHid, 8)];
                            Marshal.Copy(IntPtr.Add(buffer, dataOffset + 8), raw, 0, raw.Length);
                            bool anyNonZero = false;
                            for (int ri = (raw.Length >= 2 ? 1 : 0); ri < raw.Length; ri++)
                            {
                                if (raw[ri] != 0) { anyNonZero = true; break; }
                            }
                            ushort usage = 0;
                            if (raw.Length >= 3)
                                usage = (ushort)(raw[1] | (raw[2] << 8));
                            else if (raw.Length == 2)
                                usage = (ushort)(raw[0] | (raw[1] << 8));
                            else if (raw.Length == 1)
                                usage = raw[0];

                            if (anyNonZero && (usage == 0xE9 || usage == 0xEA || usage == 0xE2 || usage == 0x9C || usage == 0x9D || usage == 0x223 || usage == 0x224 || usage == 0xB5 || usage == 0xB6 || isTarget))
                            {
                                StringBuilder hex = new StringBuilder(raw.Length * 2);
                                foreach (byte b in raw) hex.Append(b.ToString("X2"));
                                string cname = ConsumerName(usage);
                                EmitJson(string.Format(
                                    "{{\"type\":\"consumer\",\"usage\":{0},\"name\":\"{1}\",\"rawHex\":\"{2}\",\"fromAirMouse\":{3},\"vidPid\":\"{4}\"}}",
                                    usage, cname, hex.ToString(), isTarget ? "true" : "false", JsonEsc(vidPid)));
                            }
                        }
                    }
                }
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
        }

        private static string ConsumerName(ushort usage)
        {
            switch (usage)
            {
                case 0xE9: return "VolumeUp";
                case 0xEA: return "VolumeDown";
                case 0xE2: return "Mute";
                case 0x9C: return "ChannelUp";
                case 0x9D: return "ChannelDown";
                case 0x223: return "Home";
                case 0x224: return "Back";
                case 0xB5: return "NextTrack";
                case 0xB6: return "PrevTrack";
                case 0x30: return "Power";
                default: return "Usage_" + usage.ToString("X");
            }
        }

        private void ScheduleSettleTimer(int delayMs)
        {
            System.Threading.Timer t = _settleTimer;
            if (t != null)
            {
                try { t.Change(delayMs, Timeout.Infinite); } catch { }
            }
        }

        private void EmitMoveIfReady(bool force)
        {
            double nowMs = _clock.Elapsed.TotalMilliseconds;
            int emitX = 0;
            int emitY = 0;
            bool shouldEmit = false;
            bool stillPending = false;

            lock (_stateLock)
            {
                if (!force && !_movePending) return;
                double sinceEmit = nowMs - _lastMoveEmitMs;
                if (!force && sinceEmit < EMIT_INTERVAL_MS)
                {
                    stillPending = _movePending;
                }
                else
                {
                    double ex = _rawCx - _cx;
                    double ey = _rawCy - _cy;
                    double dist = Math.Sqrt(ex * ex + ey * ey);
                    if (dist <= SMOOTH_SETTLE_EPS)
                    {
                        _cx = _rawCx;
                        _cy = _rawCy;
                        _movePending = false;
                    }
                    else
                    {
                        double ramp = Math.Min(1.0, dist / SMOOTH_RAMP_PX);
                        double baseAlpha = SMOOTH_MIN_ALPHA + (SMOOTH_MAX_ALPHA - SMOOTH_MIN_ALPHA) * ramp;
                        double dtMs = (_lastSmoothMs <= 0.0) ? EMIT_INTERVAL_MS : Math.Min(50.0, Math.Max(4.0, nowMs - _lastSmoothMs));
                        double alpha = 1.0 - Math.Pow(1.0 - baseAlpha, dtMs / EMIT_INTERVAL_MS);
                        _cx += ex * alpha;
                        _cy += ey * alpha;
                        double remX = _rawCx - _cx;
                        double remY = _rawCy - _cy;
                        if (Math.Sqrt(remX * remX + remY * remY) <= SMOOTH_SETTLE_EPS)
                        {
                            _cx = _rawCx;
                            _cy = _rawCy;
                            _movePending = false;
                        }
                        else
                        {
                            _movePending = true;
                        }
                    }
                    _lastSmoothMs = nowMs;
                    int ix = (int)Math.Round(_cx);
                    int iy = (int)Math.Round(_cy);
                    _lastMoveEmitMs = nowMs;
                    if (ix != _lastEmitX || iy != _lastEmitY)
                    {
                        _lastEmitX = ix;
                        _lastEmitY = iy;
                        emitX = ix;
                        emitY = iy;
                        shouldEmit = true;
                    }
                    stillPending = _movePending;
                }
            }

            if (shouldEmit)
            {
                EmitJson(string.Format("{{\"type\":\"move\",\"x\":{0},\"y\":{1}}}", emitX, emitY));
            }
            if (stillPending)
            {
                ScheduleSettleTimer(6);
            }
        }

        private void ProcessAirMouse(Native.RAWMOUSE mouse, string vidPid)
        {
            bool moved = false;
            if ((mouse.usFlags & Native.MOUSE_MOVE_ABSOLUTE) == 0)
            {
                if (mouse.lLastX != 0 || mouse.lLastY != 0)
                {
                    double nowMs = _clock.Elapsed.TotalMilliseconds;
                    lock (_stateLock)
                    {
                        double dx = mouse.lLastX;
                        double dy = mouse.lLastY;
                        double mag = Math.Sqrt(dx * dx + dy * dy);
                        double gain = PREC_MIN_GAIN + (1.0 - PREC_MIN_GAIN) * Math.Min(
                            1.0, Math.Max(0.0, (mag - 1.0) / (PREC_RAMP_COUNTS - 1.0)));
                        double scale = _sensitivity * gain;
                        _rawCx += dx * scale;
                        _rawCy += dy * scale;
                        if (_rawCx < 0.0) _rawCx = 0.0;
                        if (_rawCy < 0.0) _rawCy = 0.0;
                        if (_rawCx > _width - 1) _rawCx = _width - 1;
                        if (_rawCy > _height - 1) _rawCy = _height - 1;
                        if (!_movePending && _lastSmoothMs <= 0.0)
                        {
                            _lastSmoothMs = nowMs - EMIT_INTERVAL_MS;
                        }
                        _movePending = true;
                    }
                    moved = true;
                }
            }

            if (moved)
            {
                EmitMoveIfReady(false);
            }

            ushort bf = mouse.usButtonFlags;
            ushort anyBtnMask = (ushort)(
                Native.RI_MOUSE_LEFT_BUTTON_DOWN | Native.RI_MOUSE_LEFT_BUTTON_UP |
                Native.RI_MOUSE_RIGHT_BUTTON_DOWN | Native.RI_MOUSE_RIGHT_BUTTON_UP |
                Native.RI_MOUSE_MIDDLE_BUTTON_DOWN | Native.RI_MOUSE_MIDDLE_BUTTON_UP |
                Native.RI_MOUSE_BUTTON_4_DOWN | Native.RI_MOUSE_BUTTON_4_UP |
                Native.RI_MOUSE_BUTTON_5_DOWN | Native.RI_MOUSE_BUTTON_5_UP);

            int ix = 0;
            int iy = 0;
            if ((bf & anyBtnMask) != 0)
            {
                bool emitSyncMove = false;
                double nowMs = _clock.Elapsed.TotalMilliseconds;
                lock (_stateLock)
                {
                    ix = (int)Math.Round(_cx);
                    iy = (int)Math.Round(_cy);
                    double remX = _rawCx - _cx;
                    double remY = _rawCy - _cy;
                    if (Math.Sqrt(remX * remX + remY * remY) <= CLICK_SYNC_RADIUS_PX)
                    {
                        _rawCx = _cx;
                        _rawCy = _cy;
                        _movePending = false;
                    }
                    if (ix != _lastEmitX || iy != _lastEmitY)
                    {
                        _lastEmitX = ix;
                        _lastEmitY = iy;
                        _lastMoveEmitMs = nowMs;
                        emitSyncMove = true;
                    }
                }
                if (emitSyncMove)
                {
                    EmitJson(string.Format("{{\"type\":\"move\",\"x\":{0},\"y\":{1}}}", ix, iy));
                }

                if ((bf & Native.RI_MOUSE_LEFT_BUTTON_DOWN) != 0) EmitButton("left", true, ix, iy);
                if ((bf & Native.RI_MOUSE_LEFT_BUTTON_UP) != 0) EmitButton("left", false, ix, iy);
                if ((bf & Native.RI_MOUSE_RIGHT_BUTTON_DOWN) != 0) EmitButton("right", true, ix, iy);
                if ((bf & Native.RI_MOUSE_RIGHT_BUTTON_UP) != 0) EmitButton("right", false, ix, iy);
                if ((bf & Native.RI_MOUSE_MIDDLE_BUTTON_DOWN) != 0) EmitButton("middle", true, ix, iy);
                if ((bf & Native.RI_MOUSE_MIDDLE_BUTTON_UP) != 0) EmitButton("middle", false, ix, iy);
                if ((bf & Native.RI_MOUSE_BUTTON_4_DOWN) != 0) EmitButton("x1", true, ix, iy);
                if ((bf & Native.RI_MOUSE_BUTTON_4_UP) != 0) EmitButton("x1", false, ix, iy);
                if ((bf & Native.RI_MOUSE_BUTTON_5_DOWN) != 0) EmitButton("x2", true, ix, iy);
                if ((bf & Native.RI_MOUSE_BUTTON_5_UP) != 0) EmitButton("x2", false, ix, iy);
            }

            if ((bf & (Native.RI_MOUSE_WHEEL | Native.RI_MOUSE_HWHEEL)) != 0)
            {
                lock (_stateLock)
                {
                    ix = (int)Math.Round(_cx);
                    iy = (int)Math.Round(_cy);
                }
                if ((bf & Native.RI_MOUSE_WHEEL) != 0)
                {
                    int delta = mouse.usButtonData;
                    EmitJson(string.Format("{{\"type\":\"wheel\",\"delta\":{0},\"x\":{1},\"y\":{2}}}", delta, ix, iy));
                }
                if ((bf & Native.RI_MOUSE_HWHEEL) != 0)
                {
                    int hdelta = mouse.usButtonData;
                    EmitJson(string.Format("{{\"type\":\"hwheel\",\"delta\":{0},\"x\":{1},\"y\":{2}}}", hdelta, ix, iy));
                }
            }
        }

        private void EmitButton(string button, bool down, int x, int y)
        {
            EmitJson(string.Format("{{\"type\":\"button\",\"button\":\"{0}\",\"down\":{1},\"x\":{2},\"y\":{3}}}",
                button, down ? "true" : "false", x, y));
        }

        private void EmitDevices()
        {
            RefreshDeviceList();
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            StringBuilder sb = new StringBuilder();
            sb.Append("{\"type\":\"devices\",\"devices\":[");
            bool first = true;
            uint count = 0;
            uint size = (uint)Marshal.SizeOf(typeof(Native.RAWINPUTDEVICELIST));
            Native.GetRawInputDeviceList(null, ref count, size);
            if (count > 0)
            {
                Native.RAWINPUTDEVICELIST[] list = new Native.RAWINPUTDEVICELIST[count];
                if (Native.GetRawInputDeviceList(list, ref count, size) != uint.MaxValue)
                {
                    for (int i = 0; i < count; i++)
                    {
                        string kind = list[i].dwType == Native.RIM_TYPEMOUSE ? "mouse"
                            : list[i].dwType == Native.RIM_TYPEKEYBOARD ? "keyboard" : "hid";
                        if (kind == "hid") continue;
                        string name = GetDeviceName(list[i].hDevice);
                        string vp = ExtractVidPid(name);
                        if (string.IsNullOrEmpty(vp)) continue;
                        string key = kind + ":" + vp;
                        if (seen.Contains(key)) continue;
                        seen.Add(key);
                        if (!first) sb.Append(",");
                        first = false;
                        sb.Append("{\"kind\":\"").Append(kind).Append("\",\"vidPid\":\"").Append(JsonEsc(vp))
                          .Append("\",\"path\":\"").Append(JsonEsc(name)).Append("\"}");
                    }
                }
            }
            sb.Append("]}");
            EmitJson(sb.ToString());
        }

        private void ReadStdinLoop()
        {
            try
            {
                string line;
                while ((line = Console.In.ReadLine()) != null)
                {
                    line = line.Trim();
                    if (line.Length == 0) continue;
                    ProcessCommand(line);
                }
            }
            catch { }
            // Stdin closed (parent Electron exited) -> unhook and exit immediately
            try
            {
                BeginInvoke(new Action(() =>
                {
                    UninstallHooks();
                    Application.Exit();
                }));
            }
            catch
            {
                UninstallHooks();
                Environment.Exit(0);
            }
        }

        private void ProcessCommand(string json)
        {
            if (json.Contains("\"listDevices\""))
            {
                try { BeginInvoke(new Action(EmitDevices)); } catch { }
                return;
            }
            if (json.Contains("\"quit\""))
            {
                try { BeginInvoke(new Action(() => { UninstallHooks(); Application.Exit(); })); } catch { }
                return;
            }
            if (json.Contains("\"setPos\""))
            {
                double x, y;
                bool hasX = TryGetNumber(json, "x", out x);
                bool hasY = TryGetNumber(json, "y", out y);
                lock (_stateLock)
                {
                    if (hasX)
                    {
                        double nx = Math.Max(0.0, Math.Min(_width - 1, x));
                        _rawCx = nx;
                        _cx = nx;
                    }
                    if (hasY)
                    {
                        double ny = Math.Max(0.0, Math.Min(_height - 1, y));
                        _rawCy = ny;
                        _cy = ny;
                    }
                    _movePending = false;
                    _lastSmoothMs = 0.0;
                }
                return;
            }
            if (json.Contains("\"config\""))
            {
                string vp;
                bool vidChanged = false;
                if (TryGetString(json, "vidPid", out vp))
                {
                    string nextVp = vp.ToUpperInvariant();
                    if (!string.Equals(nextVp, _targetVidPid, StringComparison.OrdinalIgnoreCase))
                    {
                        _targetVidPid = nextVp;
                        vidChanged = true;
                    }
                }
                double w, h, sens;
                bool hasW = TryGetNumber(json, "width", out w) && w >= 320;
                bool hasH = TryGetNumber(json, "height", out h) && h >= 240;
                bool hasSens = TryGetNumber(json, "sensitivity", out sens) && sens >= 0.2 && sens <= 6.0;
                bool iso, cap;
                if (TryGetBool(json, "isolate", out iso))
                {
                    _isolate = iso;
                    if (!iso) ResetSwallowedButtons();
                }
                if (TryGetBool(json, "captureAny", out cap)) _captureAny = cap;
                double ackSens;
                lock (_stateLock)
                {
                    if (hasW) _width = (int)w;
                    if (hasH) _height = (int)h;
                    if (hasSens) _sensitivity = sens;
                    _rawCx = Math.Max(0.0, Math.Min(_width - 1, _rawCx));
                    _rawCy = Math.Max(0.0, Math.Min(_height - 1, _rawCy));
                    _cx = Math.Max(0.0, Math.Min(_width - 1, _cx));
                    _cy = Math.Max(0.0, Math.Min(_height - 1, _cy));
                    ackSens = _sensitivity;
                }
                EmitJson(string.Format(
                    "{{\"type\":\"config_ack\",\"vidPid\":\"{0}\",\"isolate\":{1},\"sensitivity\":{2}}}",
                    JsonEsc(_targetVidPid), _isolate ? "true" : "false", ackSens.ToString(System.Globalization.CultureInfo.InvariantCulture)));
                if (vidChanged)
                {
                    try { BeginInvoke(new Action(() => { RefreshDeviceList(); CheckTargetPresence(false); })); } catch { }
                }
            }
        }

        private static bool TryGetString(string json, string key, out string val)
        {
            val = "";
            Match m = Regex.Match(json, "\"" + key + "\"\\s*:\\s*\"([^\"]*)\"");
            if (!m.Success) return false;
            val = m.Groups[1].Value;
            return true;
        }

        private static bool TryGetNumber(string json, string key, out double val)
        {
            val = 0;
            Match m = Regex.Match(json, "\"" + key + "\"\\s*:\\s*(-?[0-9]+(?:\\.[0-9]+)?)");
            if (!m.Success) return false;
            return double.TryParse(m.Groups[1].Value, System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out val);
        }

        private static bool TryGetBool(string json, string key, out bool val)
        {
            val = false;
            Match m = Regex.Match(json, "\"" + key + "\"\\s*:\\s*(true|false)");
            if (!m.Success) return false;
            val = m.Groups[1].Value == "true";
            return true;
        }

        private static string JsonEsc(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private void StdoutWriterLoop()
        {
            while (true)
            {
                string next = null;
                lock (_outLock)
                {
                    if (_outQueue.Count > 0)
                    {
                        next = _outQueue.Dequeue();
                    }
                    else if (_outStop)
                    {
                        break;
                    }
                }
                if (next != null)
                {
                    try
                    {
                        Console.Out.WriteLine(next);
                        Console.Out.Flush();
                    }
                    catch { }
                }
                else
                {
                    _outSignal.WaitOne(100);
                }
            }
        }

        private void EmitJson(string json)
        {
            lock (_outLock)
            {
                if (_outQueue.Count > 64 && json.StartsWith("{\"type\":\"move\"", StringComparison.Ordinal))
                {
                    return;
                }
                _outQueue.Enqueue(json);
            }
            try { _outSignal.Set(); } catch { }
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.Run(new BridgeForm());
        }
    }
}
