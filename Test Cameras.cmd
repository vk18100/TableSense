@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    echo Open docs\cameras.md and set up the project environment first.
    pause
    exit /b 1
)
".venv\Scripts\python.exe" -m camera_agent.local_demo %1
pause
