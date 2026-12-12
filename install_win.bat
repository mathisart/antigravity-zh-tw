@echo off
chcp 65001 >nul
title Antigravity 臺灣繁體中文化安裝工具

node "%~dp0localization_engine.js" --interactive %*

if %errorlevel% neq 0 (
    echo.
    echo [錯誤] 套用失敗！請確認上方錯誤訊息，並確認已安裝 Node.js 18 LTS 以上版本。
    pause
    exit /b 1
)

timeout /t 5 2>nul || exit /b 0
