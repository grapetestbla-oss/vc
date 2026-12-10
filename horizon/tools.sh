#!/usr/bin/env bash
# Инструменты для модов VanillaCraft на Horizon.
#
#   bash horizon/tools.sh            # клон Horizon на закреплённой сборке и cargo-horizon-mod
#   bash horizon/tools.sh check      # проверить все моды против SDK их сборки
#
# Код Horizon в vc не хранится: он большой и меняется каждый день. Клон кладём рядом, в
# horizon/.src (в .gitignore), на коммите HORIZON_COMMIT — той сборке, под которую написаны моды.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
HORIZON_COMMIT="${HORIZON_COMMIT:-f1bb66f353cf67f2aa4665293fc75c8d91186fc7}"
SRC="$HERE/.src"
TOOL="$SRC/target/release/cargo-horizon-mod"

if [ ! -x "$TOOL" ]; then
  if [ ! -d "$SRC/.git" ]; then
    git init -q "$SRC"
    git -C "$SRC" remote add origin https://github.com/horizon-rust/horizon.git
  fi
  git -C "$SRC" fetch -q --depth 1 origin "$HORIZON_COMMIT"
  git -C "$SRC" checkout -q FETCH_HEAD
  (cd "$SRC" && cargo build --release -p cargo-horizon-mod)
fi

# Проверка зовёт и wasm-цель: без неё cargo падает на первом же крейте.
rustup target list --installed 2>/dev/null | grep -q wasm32-unknown-unknown || rustup target add wasm32-unknown-unknown

if [ "${1:-}" = "check" ]; then
  for mod in "$HERE"/mods/*/; do
    echo "==> $(basename "$mod")"
    # Cargo.lock мода — замок лаунчера (native-lock). Локальный cargo с полной SDK в .horizon/
    # дописывает в него лишние крейты; возвращаем замок как был, даже если проверка упала.
    saved="$(mktemp)"
    cp "$mod/Cargo.lock" "$saved"
    status=0
    (cd "$mod" && "$TOOL" horizon-mod check && cargo test --quiet) || status=$?
    cp "$saved" "$mod/Cargo.lock"
    rm -f "$saved"
    [ "$status" -eq 0 ] || exit "$status"
  done
fi
