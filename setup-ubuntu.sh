#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$APP_DIR"

echo "=== דף על הלוח (Daf Al HaLuach) — Ubuntu Setup ==="

# 1. Install basic dependencies if missing
NEED_APT=()
command -v node >/dev/null 2>&1 || NEED_APT+=(nodejs npm)
command -v npm >/dev/null 2>&1 || NEED_APT+=(npm)
command -v python3 >/dev/null 2>&1 || NEED_APT+=(python3)
command -v git >/dev/null 2>&1 || NEED_APT+=(git)
command -v libreoffice >/dev/null 2>&1 || NEED_APT+=(libreoffice-writer)

if [ "${#NEED_APT[@]}" -gt 0 ]; then
  echo "Installing packages: ${NEED_APT[*]}"
  sudo apt-get update
  sudo apt-get install -y "${NEED_APT[@]}"
fi

# 2. Install Node/Electron dependencies
echo "Installing app packages (npm install)..."
npm install

# 3. Make scripts executable
chmod +x "$APP_DIR/launch-ubuntu.sh" "$APP_DIR/setup-ubuntu.sh" "$APP_DIR/airmouse-bridge/linux-airmouse-bridge.py"

# 4. Grant non-sudo access to AirMouse /dev/input/event* for kernel EVIOCGRAB isolation
echo "Configuring AirMouse USB permissions (input group + udev rule)..."
sudo usermod -aG input "$USER" || true
echo 'SUBSYSTEM=="input", GROUP="input", MODE="0660"' | sudo tee /etc/udev/rules.d/99-daf-airmouse.rules >/dev/null
sudo udevadm control --reload-rules || true
sudo udevadm trigger --subsystem-match=input || true

# 5. Create Ubuntu Application Menu & Desktop launchers
DESKTOP_ENTRY="[Desktop Entry]
Type=Application
Name=דף על הלוח (Daf Al HaLuach)
Comment=Classroom Gemara Projector Whiteboard
Exec=\"$APP_DIR/launch-ubuntu.sh\"
Path=$APP_DIR
Icon=$APP_DIR/assets/icon.png
Terminal=false
Categories=Education;Office;
"

mkdir -p "$HOME/.local/share/applications"
printf "%s" "$DESKTOP_ENTRY" > "$HOME/.local/share/applications/daf-al-haluach.desktop"
chmod +x "$HOME/.local/share/applications/daf-al-haluach.desktop"

if [ -d "$HOME/Desktop" ]; then
  printf "%s" "$DESKTOP_ENTRY" > "$HOME/Desktop/DafAlHaLuach.desktop"
  chmod +x "$HOME/Desktop/DafAlHaLuach.desktop"
  if command -v gio >/dev/null 2>&1; then
    gio set "$HOME/Desktop/DafAlHaLuach.desktop" metadata::trusted true 2>/dev/null || true
  fi
fi

# 6. Enable autostart on Ubuntu login
mkdir -p "$HOME/.config/autostart"
cat > "$HOME/.config/autostart/daf-al-haluach.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=דף על הלוח (Daf Al HaLuach)
Exec=$APP_DIR/launch-ubuntu.sh
Path=$APP_DIR
Icon=$APP_DIR/assets/icon.png
Terminal=false
StartupNotify=false
X-GNOME-Autostart-enabled=true
X-GNOME-Autostart-Delay=3
EOF

echo ""
echo "=== Setup complete! ==="
echo "IMPORTANT: Log out and log back in (or reboot) ONCE so AirMouse permissions take effect."
echo "Then double-click 'דף על הלוח' on your Desktop, or run: $APP_DIR/launch-ubuntu.sh"
