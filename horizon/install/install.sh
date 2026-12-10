#!/usr/bin/env bash
# VanillaCraft на Horizon — установка для игрока (Linux и macOS).
#
#   bash install.sh
#
# Нужен лаунчер Horizon (playhorizon.dev/download) и свой Minecraft: Java Edition 26.3 — Horizon
# собирает текстуры и звуки из купленной игры, своих файлов Mojang в нём нет.
#
# Что делает: ставит сборку Horizon, под которую написаны наши моды, готовит её из вашего
# Minecraft, заводит экземпляр «VanillaCraft», ставит мод войны с GitHub, собирает его и
# добавляет сервер в список «Сетевая игра». Ваши обычные миры и экземпляры не трогает.
# Повторный запуск обновляет мод до свежей версии с той же ветки.
set -euo pipefail

VERSION="${HORIZON_VERSION:-nightly-2026-11-22-f1bb66f}"
INSTANCE="${VANILLACRAFT_INSTANCE:-VanillaCraft}"
SERVER="${VANILLACRAFT_SERVER:-horizon.vanillacraft.click}"
SOURCE="${VANILLACRAFT_SOURCE:-https://github.com/grapetestbla-oss/vc/tree/ccr-68873b90-nc3p3d}"

if ! command -v horizon-launcher >/dev/null 2>&1; then
  echo "Не найден horizon-launcher. Скачайте лаунчер Horizon: https://playhorizon.dev/download"
  echo "и запустите этот скрипт снова."
  exit 1
fi

step() { printf '\n==> %s\n' "$1"; }

step "Сборка Horizon $VERSION"
horizon-launcher install "$VERSION"

step "Файлы игры из вашего Minecraft 26.3"
horizon-launcher prepare --version "$VERSION"

step "Экземпляр «$INSTANCE»"
if ! horizon-launcher instance list | grep -q "$INSTANCE"; then
  horizon-launcher instance create "$INSTANCE"
fi
horizon-launcher instance version "$INSTANCE" "$VERSION" || true

step "Мод «VanillaCraft: война» (взрывы, пушки, ракеты)"
echo "Нативный мод — это код на Rust, он работает с вашими правами. Исходники: $SOURCE"
horizon-launcher mods add-github "$SOURCE" --mod vanillacraft_war --instance "$INSTANCE" --trust-native-code
horizon-launcher native-build --instance "$INSTANCE" --trust-native-code

step "Сервер в списке «Сетевая игра»"
horizon-launcher multiplayer add "$SERVER" --name "VanillaCraft" --instance "$INSTANCE" || true

step "Готово"
echo "Запуск: horizon-launcher play --instance \"$INSTANCE\""
echo "В игре: /login <пароль от vanillacraft.click>"
echo "Обновить мод — запустить этот скрипт ещё раз. Не «mods update-github»: он уводит мод"
echo "на основную ветку репозитория, где модов Horizon нет."
