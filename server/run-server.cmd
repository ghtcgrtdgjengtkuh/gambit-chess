@echo off
chcp 65001 >nul
title GAMBIT server
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-server.ps1"
pause
