@echo off
rem Run from ai-server so Spring can read the local .env.
setlocal
pushd "%~dp0" || exit /b 1
where java.exe >nul 2>&1
if errorlevel 1 (
    >&2 echo Java was not found on PATH. Install Java 17 or later and add it to PATH.
    popd
    exit /b 1
)
if not exist "target\ai-server.jar" (
    >&2 echo Missing target\ai-server.jar. Run mvn package in ai-server first.
    popd
    exit /b 1
)
java -jar target\ai-server.jar %*
set "BACKEND_EXIT_CODE=%ERRORLEVEL%"
popd
exit /b %BACKEND_EXIT_CODE%
