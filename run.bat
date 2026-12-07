@echo off
REM Launch AI Video Studio (Windows). Installs everything first if needed.
cd /d "%~dp0"
if not exist ".venv\Scripts\pythonw.exe" (
  call "%~dp0START.bat"
  exit /b
)
start "" ".venv\Scripts\pythonw.exe" -m ai_video_studio %*
