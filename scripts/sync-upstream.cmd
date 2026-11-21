@echo off
rem Run the upstream report with a process-scoped execution-policy bypass,
rem because Windows PowerShell defaults to Restricted on many machines.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0sync-upstream.ps1" %*
exit /b %ERRORLEVEL%
