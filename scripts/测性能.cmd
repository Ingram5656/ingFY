@echo off
rem ingfy performance test: open ingfy and play a song first, then double-click this file
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0perf-scenes.ps1"
pause
