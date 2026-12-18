@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title Autokakao - Windows
cd /d "%~dp0" || exit /b 1
where.exe node.exe >nul 2>&1
if errorlevel 1 goto nodeMissing
node.exe -e "const [v,m]=process.versions.node.split('.').map(Number);process.exit(process.arch==='x64' && (v===22 && m>=23 || v>=24) ? 0 : 1)"
if errorlevel 1 goto nodeMissing
node.exe scripts/pc-agent.mjs
if errorlevel 1 (
  echo 연결 안내는 WINDOWS.md 파일을 확인하세요.
  pause
  exit /b 1
)
exit /b 0
:nodeMissing
echo Windows x64용 Node.js 22.23 이상 LTS를 설치한 후 다시 실행하세요.
echo https://nodejs.org/
pause
exit /b 1
