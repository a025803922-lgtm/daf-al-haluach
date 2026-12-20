@echo off
pushd "%~dp0"
set ELECTRON_RUN_AS_NODE=
if exist "DafAlHaLuach.exe" (
  start "" "DafAlHaLuach.exe"
) else (
  start "" "node_modules\electron\dist\electron.exe" "."
)
popd
