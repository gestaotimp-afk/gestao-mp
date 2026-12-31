@echo off
setlocal
cd /d "%~dp0"

set "ONLY_BIN=0"
if /i "%~1"=="--only-bin" set "ONLY_BIN=1"

if not exist "bin" mkdir "bin"
if not exist "output" mkdir "output"
if exist "erro_compilacao.log" del /f /q "erro_compilacao.log" >nul 2>&1
if exist "bin\MeriPoboTI.exe" del /f /q "bin\MeriPoboTI.exe" >nul 2>&1
if exist "output\Instalador_MeriPoboTI.exe" del /f /q "output\Instalador_MeriPoboTI.exe" >nul 2>&1
if exist "output\Atualizador_MeriPoboTI.exe" del /f /q "output\Atualizador_MeriPoboTI.exe" >nul 2>&1

taskkill /f /im MeriPoboTI.exe >nul 2>&1

set "CSC_EXE=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC_EXE%" set "CSC_EXE=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe"

if not exist "%CSC_EXE%" (
  echo [ERRO] Compilador csc.exe do .NET Framework 4 nao encontrado neste Windows.
  if "%ONLY_BIN%"=="0" pause
  exit /b 1
)

echo [1/3] Compilando bin\MeriPoboTI.exe...
set "PAK_RES_ARG="
if exist "app_payload.pak" set "PAK_RES_ARG=/resource:app_payload.pak,app_payload.pak"

"%CSC_EXE%" /nologo /codepage:65001 /target:winexe /optimize+ /win32icon:icone.ico /out:bin\MeriPoboTI.exe /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /reference:System.Security.dll %PAK_RES_ARG% MeriPoboTI.cs >erro_compilacao.log 2>&1
if errorlevel 1 (
  echo [ERRO] Falha ao compilar MeriPoboTI.exe.
  type erro_compilacao.log
  if "%ONLY_BIN%"=="0" pause
  exit /b 1
)

copy /y "url_sistema.txt" "bin\url_sistema.txt" >nul
copy /y "icone.ico" "bin\icone.ico" >nul
copy /y "logo.png" "bin\logo.png" >nul
if exist "web\index.html" (
  if not exist "bin\web" mkdir "bin\web"
  xcopy /e /i /y /q "web\*" "bin\web\" >nul
)

if "%ONLY_BIN%"=="1" (
  if exist "erro_compilacao.log" del /f /q "erro_compilacao.log" >nul 2>&1
  exit /b 0
)

echo [2/3] Gerando instalador Windows (output\Instalador_MeriPoboTI.exe)...
set "INST_OK=0"
set "ISCC_EXE="

for /f "delims=" %%I in ('where ISCC.exe 2^>nul') do if not defined ISCC_EXE set "ISCC_EXE=%%I"
if not defined ISCC_EXE if exist "%ProgramFiles(x86)%\Inno Setup 7\ISCC.exe" set "ISCC_EXE=%ProgramFiles(x86)%\Inno Setup 7\ISCC.exe"
if not defined ISCC_EXE if exist "%ProgramFiles%\Inno Setup 7\ISCC.exe" set "ISCC_EXE=%ProgramFiles%\Inno Setup 7\ISCC.exe"
if not defined ISCC_EXE if exist "%LocalAppData%\Programs\Inno Setup 7\ISCC.exe" set "ISCC_EXE=%LocalAppData%\Programs\Inno Setup 7\ISCC.exe"
if not defined ISCC_EXE if exist "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe" set "ISCC_EXE=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
if not defined ISCC_EXE if exist "%ProgramFiles%\Inno Setup 6\ISCC.exe" set "ISCC_EXE=%ProgramFiles%\Inno Setup 6\ISCC.exe"
if not defined ISCC_EXE if exist "%LocalAppData%\Programs\Inno Setup 6\ISCC.exe" set "ISCC_EXE=%LocalAppData%\Programs\Inno Setup 6\ISCC.exe"
if not defined ISCC_EXE if exist "%ProgramFiles(x86)%\Inno Setup 5\ISCC.exe" set "ISCC_EXE=%ProgramFiles(x86)%\Inno Setup 5\ISCC.exe"
if not defined ISCC_EXE if exist "%ProgramFiles%\Inno Setup 5\ISCC.exe" set "ISCC_EXE=%ProgramFiles%\Inno Setup 5\ISCC.exe"

for %%K in (
  "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 7_is1"
  "HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 7_is1"
  "HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 7_is1"
  "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1"
  "HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1"
  "HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1"
) do (
  if not defined ISCC_EXE (
    for /f "tokens=2*" %%A in ('reg query %%K /v "InstallLocation" 2^>nul ^| find /i "InstallLocation"') do (
      if exist "%%B\ISCC.exe" set "ISCC_EXE=%%B\ISCC.exe"
      if exist "%%BISCC.exe" set "ISCC_EXE=%%BISCC.exe"
    )
  )
)

if exist "%ISCC_EXE%" (
  echo Compilando com Inno Setup: "%ISCC_EXE%"
  "%ISCC_EXE%" /DSKIP_PRECOMPILE "instalador.iss"
  if not errorlevel 1 (
    if exist "output\Instalador_MeriPoboTI.exe" set "INST_OK=1"
  ) else (
    echo [AVISO] Inno Setup falhou. Usando instalador nativo proprio do Windows...
  )
)

if "%INST_OK%"=="0" (
  echo Compilando instalador nativo proprio do Windows...
  if not exist "InstaladorNativo.cs" (
    echo [ERRO] Arquivo InstaladorNativo.cs nao encontrado na pasta.
    pause
    exit /b 1
  )
  "%CSC_EXE%" /nologo /codepage:65001 /target:winexe /optimize+ /win32icon:icone.ico /out:output\Instalador_MeriPoboTI.exe /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /resource:bin\MeriPoboTI.exe,MeriPoboTI.exe /resource:icone.ico,icone.ico /resource:logo.png,logo.png /resource:url_sistema.txt,url_sistema.txt %PAK_RES_ARG% InstaladorNativo.cs >erro_compilacao.log 2>&1
  if errorlevel 1 (
    echo [ERRO] Falha ao compilar o instalador nativo output\Instalador_MeriPoboTI.exe.
    type erro_compilacao.log
    pause
    exit /b 1
  )
  set "INST_OK=1"
)

if exist "AtualizadorNativo.cs" (
  echo [3/3] Gerando atualizador rapido ^(output\Atualizador_MeriPoboTI.exe^)...
  "%CSC_EXE%" /nologo /codepage:65001 /target:winexe /optimize+ /win32icon:icone.ico /out:output\Atualizador_MeriPoboTI.exe /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /resource:bin\MeriPoboTI.exe,MeriPoboTI.exe /resource:icone.ico,icone.ico /resource:logo.png,logo.png /resource:url_sistema.txt,url_sistema.txt %PAK_RES_ARG% AtualizadorNativo.cs >erro_compilacao.log 2>&1
  if errorlevel 1 (
    echo [AVISO] Nao foi possivel gerar o Atualizador_MeriPoboTI.exe:
    type erro_compilacao.log
  )
)

if exist "erro_compilacao.log" del /f /q "erro_compilacao.log" >nul 2>&1

if not exist "PRONTO_PARA_ENVIAR" mkdir "PRONTO_PARA_ENVIAR"
if exist "output\Instalador_MeriPoboTI.exe" copy /y "output\Instalador_MeriPoboTI.exe" "PRONTO_PARA_ENVIAR\Instalador_MeriPoboTI.exe" >nul
if exist "output\Atualizador_MeriPoboTI.exe" copy /y "output\Atualizador_MeriPoboTI.exe" "PRONTO_PARA_ENVIAR\Atualizador_MeriPoboTI.exe" >nul

rem Limpa pastas temporarias de compilacao
if exist "bin" rmdir /s /q "bin" >nul 2>&1
if exist "web" rmdir /s /q "web" >nul 2>&1

echo.
echo ============================================================
echo SUCESSO! 2 ARQUIVOS UNICOS PRONTOS PARA COMPARTILHAR:
echo.
echo   Pasta: %~dp0PRONTO_PARA_ENVIAR\
echo     1) Instalador_MeriPoboTI.exe   (1 arquivo unico - instala tudo)
echo     2) Atualizador_MeriPoboTI.exe  (1 arquivo unico - atualiza sem perder login)
echo.
echo   Voce NAO precisa enviar os outros arquivos da pasta de compilacao!
echo   Basta enviar apenas o Instalador_MeriPoboTI.exe (ou o Atualizador_MeriPoboTI.exe).
echo ============================================================
echo.

if exist "%~dp0PRONTO_PARA_ENVIAR" (
  start "" explorer.exe "%~dp0PRONTO_PARA_ENVIAR"
)

pause
exit /b 0
