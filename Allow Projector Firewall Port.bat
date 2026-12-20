@echo off
chcp 65001 >nul
echo Adding Windows Firewall rule for Classroom Projector Studio (TCP 28797)...
netsh advfirewall firewall delete rule name="Classroom Projector Studio (TCP 28797)" >nul 2>&1
netsh advfirewall firewall add rule name="Classroom Projector Studio (TCP 28797)" dir=in action=allow protocol=TCP localport=28797 profile=any
if %errorlevel%==0 (
  echo Rule added successfully!
) else (
  echo Failed! Please right-click this file and choose "Run as administrator".
)
pause
