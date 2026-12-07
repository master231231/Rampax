@echo off
REM Launch AI Video Studio (Windows)
cd /d "%~dp0"
if not exist ".venv\Scripts\pythonw.exe" (
  echo First run: installing, this takes a few minutes...
  py -3 install.py || python install.py || (pause & exit /b 1)
)
start "" ".venv\Scripts\pythonw.exe" -m ai_video_studio %*
