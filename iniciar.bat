@echo off

cd /d "%~dp0"

echo =========================================
echo       SISTEMA DE RASTREAMENTO
echo =========================================
echo.
echo Pasta: %CD%
echo.

if not exist "node\node.exe" (
    echo ERRO: Node portatil nao encontrado.
    echo Esperado: %CD%\node\node.exe
    pause
    exit /b 1
)

if not exist "server.js" (
    echo ERRO: server.js nao encontrado.
    pause
    exit /b 1
)

echo Node portatil:
node\node.exe -v

echo.
echo Iniciando servidor...
echo.

node\node.exe server.js

echo.
echo =========================================
echo O servidor foi encerrado.
echo =========================================

pause