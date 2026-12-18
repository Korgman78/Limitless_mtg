@echo off
cd /d "%~dp0overlay"
if not exist "node_modules" (
  echo [Limitless Overlay] Installation des dependances...
  call npm install
)
echo [Limitless Overlay] Build & lancement...
call npm start
