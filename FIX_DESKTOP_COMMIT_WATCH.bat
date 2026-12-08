@echo off
REM Keeps repairing git hooks while Cursor agents run (they rewrite hooksPath every turn).
echo Starting Desktop hooks watcher — leave this window open while using Cursor agents.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\fix-desktop-git-hooks.ps1" -Watch
pause
