# VanillaCraft на Horizon — установка для игрока (Windows, PowerShell).
#
#   powershell -ExecutionPolicy Bypass -File install.ps1
#
# Нужен лаунчер Horizon (playhorizon.dev/download) и свой Minecraft: Java Edition 26.3 — Horizon
# собирает текстуры и звуки из купленной игры, своих файлов Mojang в нём нет.
$ErrorActionPreference = "Stop"

$Version  = if ($env:HORIZON_VERSION) { $env:HORIZON_VERSION } else { "nightly-2026-11-22-f1bb66f" }
$Instance = if ($env:VANILLACRAFT_INSTANCE) { $env:VANILLACRAFT_INSTANCE } else { "VanillaCraft" }
$Server   = if ($env:VANILLACRAFT_SERVER) { $env:VANILLACRAFT_SERVER } else { "horizon.vanillacraft.click" }
$Source   = if ($env:VANILLACRAFT_SOURCE) { $env:VANILLACRAFT_SOURCE } else { "https://github.com/grapetestbla-oss/vc/tree/ccr-68873b90-nc3p3d" }

$Launcher = Get-Command horizon-launcher -ErrorAction SilentlyContinue
if (-not $Launcher) {
  Write-Host "Не найден horizon-launcher. Скачайте лаунчер Horizon: https://playhorizon.dev/download"
  exit 1
}

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Yellow }

Step "Сборка Horizon $Version"
horizon-launcher install $Version

Step "Файлы игры из вашего Minecraft 26.3"
horizon-launcher prepare --version $Version

Step "Экземпляр «$Instance»"
if (-not (horizon-launcher instance list | Select-String -SimpleMatch $Instance)) {
  horizon-launcher instance create $Instance
}
horizon-launcher instance version $Instance $Version

Step "Мод «VanillaCraft: война» (взрывы, пушки, ракеты)"
Write-Host "Нативный мод — это код на Rust, он работает с вашими правами. Исходники: $Source"
horizon-launcher mods add-github $Source --mod vanillacraft_war --instance $Instance --trust-native-code
horizon-launcher native-build --instance $Instance --trust-native-code

Step "Сервер в списке «Сетевая игра»"
horizon-launcher multiplayer add $Server --name "VanillaCraft" --instance $Instance

Step "Готово"
Write-Host "Запуск: horizon-launcher play --instance `"$Instance`""
Write-Host "В игре: /login <пароль от vanillacraft.click>"
Write-Host "Обновить мод — запустить этот скрипт ещё раз. Не «mods update-github»: он уводит мод"
Write-Host "на основную ветку репозитория, где модов Horizon нет."
