@echo off
setlocal
cd /d "%~dp0.."
chcp 65001 >nul
node.exe ops\play-beta.mjs --open
if errorlevel 1 pause
