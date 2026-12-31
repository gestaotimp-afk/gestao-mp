@echo off
setlocal
cd /d "%~dp0"

if not exist "bin" mkdir "bin"
if not exist "output" mkdir "output"
if exist "erro_compilacao.log" del /f /q "erro_compilacao.log" >nul 2>&1
if exist "bin\MeriPoboTI.exe" del /f /q "bin\MeriPoboTI.exe" >nul 2>&1
if exist "output\Atualizador_MeriPoboTI.exe" del /f /q "output\Atualizador_MeriPoboTI.exe" >nul 2>&1

taskkill /f /im MeriPoboTI.exe >nul 2>&1

set "CSC_EXE=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC_EXE%" set "CSC_EXE=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe"

if not exist "%CSC_EXE%" (
  echo [ERRO] Compilador csc.exe do .NET Framework 4 nao encontrado neste Windows.
  pause
  exit /b 1
)

echo [1/3] Compilando novo bin\MeriPoboTI.exe...
set "PAK_RES_ARG="
if exist "app_payload.pak" set "PAK_RES_ARG=/resource:app_payload.pak,app_payload.pak"

"%CSC_EXE%" /nologo /codepage:65001 /target:winexe /optimize+ /win32icon:icone.ico /out:bin\MeriPoboTI.exe /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /reference:System.Security.dll %PAK_RES_ARG% MeriPoboTI.cs >erro_compilacao.log 2>&1
if errorlevel 1 (
  echo [ERRO] Falha ao compilar MeriPoboTI.exe.
  type erro_compilacao.log
  pause
  exit /b 1
)

echo [2/3] Gerando output\Atualizador_MeriPoboTI.exe...
"%CSC_EXE%" /nologo /codepage:65001 /target:winexe /optimize+ /win32icon:icone.ico /out:output\Atualizador_MeriPoboTI.exe /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /resource:bin\MeriPoboTI.exe,MeriPoboTI.exe /resource:icone.ico,icone.ico /resource:logo.png,logo.png /resource:url_sistema.txt,url_sistema.txt %PAK_RES_ARG% AtualizadorNativo.cs >erro_compilacao.log 2>&1
if errorlevel 1 (
  echo [ERRO] Falha ao compilar output\Atualizador_MeriPoboTI.exe.
  type erro_compilacao.log
  pause
  exit /b 1
)

if exist "erro_compilacao.log" del /f /q "erro_compilacao.log" >nul 2>&1

if not exist "PRONTO_PARA_ENVIAR" mkdir "PRONTO_PARA_ENVIAR"
if exist "output\Atualizador_MeriPoboTI.exe" copy /y "output\Atualizador_MeriPoboTI.exe" "PRONTO_PARA_ENVIAR\Atualizador_MeriPoboTI.exe" >nul
if exist "bin" rmdir /s /q "bin" >nul 2>&1

echo [3/3] Abrindo Atualizador_MeriPoboTI.exe para aplicar a atualizacao...
start "" "%~dp0PRONTO_PARA_ENVIAR\Atualizador_MeriPoboTI.exe"

echo.
echo ============================================================
echo ARQUIVO UNICO DO ATUALIZADOR PRONTO PARA COMPARTILHAR:
echo   %~dp0PRONTO_PARA_ENVIAR\Atualizador_MeriPoboTI.exe
echo Envie apenas esse arquivo unico (sem precisar dos outros arquivos)!
echo ============================================================
timeout /t 3 >nul
exit /b 0
