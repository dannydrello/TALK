@echo off
REM Builds dist\ for Hostinger. Needs Node.js (https://nodejs.org).
cd /d "%~dp0"
node _tools\build-dist.mjs
pause
