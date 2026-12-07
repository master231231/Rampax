@echo off
REM ============================================================================
REM  AI Video Studio - one-click install and launch for Windows.
REM  Double-click this file. It will:
REM    1. find Python 3.10-3.13, or install Python 3.12 for this user (no admin)
REM    2. copy the app to %USERPROFILE%\AIVideoStudio (short path, avoids Windows
REM       260-character path errors while installing PyTorch)
REM    3. install PyTorch for your GPU and all dependencies (first time only)
REM    4. put an "AI Video Studio" shortcut on the desktop
REM    5. open the studio (a Hebrew setup wizard downloads the model the first time)
REM  Options:  START.bat --no-launch   install only
REM ============================================================================
setlocal EnableExtensions EnableDelayedExpansion
title AI Video Studio - setup
cd /d "%~dp0"

set "SRC=%~dp0"
if "%SRC:~-1%"=="\" set "SRC=%SRC:~0,-1%"
set "APP=%USERPROFILE%\AIVideoStudio"
set "LAUNCH=1"
if /i "%~1"=="--no-launch" set "LAUNCH=0"

echo.
echo  ==================================================
echo    AI Video Studio  -  setup
echo    Everything runs on this computer. No cloud.
echo  ==================================================
echo.

REM ---------------------------------------------------------------- 1. Python
set "PY="
call :find_python
if not defined PY (
  echo  [1/5] Python 3.10-3.13 not found. Installing Python 3.12 for this user...
  where winget >nul 2>nul
  if not errorlevel 1 (
    winget install --id Python.Python.3.12 -e --scope user --silent --accept-package-agreements --accept-source-agreements
  )
  call :find_python
)
if not defined PY (
  echo        winget not available or failed - downloading the installer from python.org...
  set "PYINST=%TEMP%\python-3.12-installer.exe"
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol='Tls12'; $a=if([Environment]::Is64BitOperatingSystem){'amd64'}else{''}; $u='https://www.python.org/ftp/python/3.12.10/python-3.12.10'+$(if($a){'-'+$a}else{''})+'.exe'; Invoke-WebRequest -Uri $u -OutFile '!PYINST!'"
  if exist "!PYINST!" (
    "!PYINST!" /quiet InstallAllUsers=0 PrependPath=1 Include_launcher=1 Include_test=0
  )
  call :find_python
)
if not defined PY (
  echo.
  echo  ERROR: could not install Python automatically.
  echo  Install Python 3.12 from https://www.python.org/downloads/
  echo  ^(tick "Add python.exe to PATH"^), then double-click START.bat again.
  echo.
  pause
  exit /b 1
)
echo  [1/5] Python: !PY!

REM ---------------------------------------------------------------- 2. copy app
if /i not "%SRC%"=="%APP%" (
  echo  [2/5] Copying the app to !APP! ...
  robocopy "%SRC%" "%APP%" /E /NFL /NDL /NJH /NJS /NP /XD .venv .git __pycache__ >nul
  if errorlevel 8 (
    echo  ERROR: copying files to !APP! failed.
    pause
    exit /b 1
  )
) else (
  echo  [2/5] App folder: !APP!
)
cd /d "%APP%"

REM ---------------------------------------------------------------- 3. install
if not exist ".venv\Scripts\pythonw.exe" (
  echo  [3/5] Installing PyTorch and dependencies. This downloads about 3 GB
  echo        and takes 5-20 minutes. Please keep this window open...
  echo.
  "!PY!" install.py
  if errorlevel 1 (
    echo.
    echo  ERROR: installation failed. See the messages above.
    echo  Send a screenshot of this window if you need help.
    pause
    exit /b 1
  )
) else (
  echo  [3/5] Already installed - updating packages if needed...
  "%APP%\.venv\Scripts\python.exe" install.py --deps-only
)

REM ---------------------------------------------------------------- 4. shortcut
echo  [4/5] Creating the desktop shortcut "AI Video Studio"...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'AI Video Studio.lnk')); $s.TargetPath='%APP%\.venv\Scripts\pythonw.exe'; $s.Arguments='-m ai_video_studio'; $s.WorkingDirectory='%APP%'; $s.Description='AI Video Studio'; $s.Save()" >nul 2>nul

REM ---------------------------------------------------------------- 5. launch
if "%LAUNCH%"=="1" (
  echo  [5/5] Opening AI Video Studio...
  start "" "%APP%\.venv\Scripts\pythonw.exe" -m ai_video_studio
)
echo.
echo  Done. Next time open "AI Video Studio" from the desktop.
echo.
timeout /t 8 >nul
exit /b 0

REM ============================================================================
:find_python
REM Looks for a usable Python (3.10-3.13) and stores its path in PY.
set "PY="
for %%V in (3.12 3.13 3.11 3.10) do (
  if not defined PY (
    for /f "usebackq delims=" %%P in (`py -%%V -c "import sys;print(sys.executable)" 2^>nul ^<nul`) do set "PY=%%P"
  )
)
if defined PY goto :eof
for %%D in (Python312 Python313 Python311 Python310) do (
  if not defined PY if exist "%LOCALAPPDATA%\Programs\Python\%%D\python.exe" set "PY=%LOCALAPPDATA%\Programs\Python\%%D\python.exe"
  if not defined PY if exist "%ProgramFiles%\Python\%%D\python.exe" set "PY=%ProgramFiles%\Python\%%D\python.exe"
  if not defined PY if exist "%ProgramFiles%\%%D\python.exe" set "PY=%ProgramFiles%\%%D\python.exe"
)
if defined PY goto :eof
for /f "usebackq delims=" %%P in (`python -c "import sys;print(sys.executable if (3,10)<=sys.version_info[:2]<=(3,13) else '')" 2^>nul ^<nul`) do set "PY=%%P"
goto :eof
