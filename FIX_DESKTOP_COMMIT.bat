@echo off
REM Cursor Cloud Agent rewrites git hooks every turn and breaks GitHub Desktop.
REM This restores Desktop-safe hooks. Use FIX_DESKTOP_COMMIT_WATCH.bat to keep them fixed.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\fix-desktop-git-hooks.ps1"
pause
