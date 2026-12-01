@echo off
rem Starts AFIS on this computer. The first run also installs the dependencies and creates the
rem demo database. See START_HERE.md and docs\SETUP_WINDOWS.md.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-afis.ps1" %*
pause
