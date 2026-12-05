@echo off
setlocal
pushd "%~dp0" || exit /b 1
if exist ".runtime\python.exe" goto portable
if exist ".venv\Scripts\python.exe" goto run_venv

rem A registered Python launcher may exist without a matching interpreter.
py -3.12 -c "import sys; assert sys.version_info >= (3,12)" >nul 2>nul
if not errorlevel 1 goto make_registered
python -c "import sys; assert sys.version_info >= (3,12)" >nul 2>nul
if errorlevel 1 goto missing
python -m venv .venv
if errorlevel 1 goto failed
goto run_venv

:make_registered
py -3.12 -m venv .venv
if errorlevel 1 goto failed

:run_venv
".venv\Scripts\python.exe" -c "import fastapi, uvicorn" >nul 2>nul
if not errorlevel 1 goto launch_venv
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto failed

:launch_venv
".venv\Scripts\python.exe" -m carshare.local
if errorlevel 1 goto failed
goto done

:portable
".runtime\python.exe" -B "carshare\local.py"
if errorlevel 1 goto failed
goto done

:missing
echo Python 3.12+ was not found. Extract the complete Windows x64 archive, including its .runtime folder.
goto failed

:failed
echo Park could not start. Check the message above.
popd
pause
exit /b 1

:done
popd
exit /b 0
