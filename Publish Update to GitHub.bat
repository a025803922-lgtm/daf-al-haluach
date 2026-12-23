@echo off
pushd "%~dp0"
echo === Publishing update to GitHub ===
set /p MSG="Update message (press Enter for timestamp): "
if "%MSG%"=="" set MSG=Update %date% %time%
git add -A
git status --short
git commit -m "%MSG%"
if errorlevel 1 (
  echo No new changes to commit - pushing any pending commits...
)
echo.
git push origin main
if errorlevel 1 (
  echo.
  echo Push FAILED. Check your internet connection / GitHub access and try again.
) else (
  echo.
  echo Push SUCCEEDED! Your update is now live on GitHub.
)
pause
popd
