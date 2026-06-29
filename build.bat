@echo off
echo ============================================
echo   Otter Desktop - Build Script
echo ============================================
echo.

REM Check Node.js
where node >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo ERROR: Node.js not found. Please install from https://nodejs.org
    pause
    exit /b 1
)

echo [1/4] Installing dependencies...
call npm install

if %ERRORLEVEL% neq 0 (
    echo ERROR: npm install failed
    pause
    exit /b 1
)

echo [2/4] Checking Git installation...
where git >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo WARNING: Git not found in PATH. Please install Git from https://git-scm.com
)

echo [3/4] Building Windows installer...
call npm run build

if %ERRORLEVEL% neq 0 (
    echo ERROR: Build failed
    pause
    exit /b 1
)

echo.
echo [4/4] Done!
echo.
echo Your .exe is in the dist\ folder.
echo Look for: dist\Otter Desktop Setup*.exe
echo.
pause
