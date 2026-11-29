@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Песок — объяснения из песка
echo Запускаю сервер. Страница откроется сама: http://localhost:4820
echo Чтобы остановить — закройте это окно.
echo.
start "" /min cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:4820"
node server.mjs
pause
