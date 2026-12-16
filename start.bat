@echo off
title Affiliate Video Studio
echo Starting Affiliate Video Studio (Backend + Frontend)...
if exist ".venv\Scripts\python.exe" (
  .venv\Scripts\python.exe scripts\dev.py
) else (
  python scripts\dev.py
)
pause
