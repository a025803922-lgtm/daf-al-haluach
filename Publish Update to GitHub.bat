@echo off
pushd "%~dp0"
echo === Publishing update to GitHub ===
set /p MSG="Update message (press Enter for timestamp): "
if "%MSG%"=="" set MSG=Update %date% %time%
git add -A
git status --short
git commit -m "%MSG%"
if errorlevel 1 (
  echo No new changes to commit.
) else (
  git push -u origin experimental
)
pause
popd
