#!/usr/bin/env bash
# Восстановление сайта на VPS, у которого стёрта папка проекта, а контейнеры
# продолжают работать. Одна команда вместо десятка ручных шагов:
#
#   curl -fsSL https://raw.githubusercontent.com/grapetestbla-oss/vc/ccr-68873b90-nc3p3d/deploy/recover.sh | bash
#
# Что делает, по порядку, и где останавливается:
#   1. Кладёт код в /opt/vanillacoins (если его нет).
#   2. Считает аккаунты в живой базе — чтобы было видно, что база та самая.
#   3. Собирает deploy/.env из описаний контейнеров (restore-env.py).
#   4. СТОП, если нет тома deploy_pgdata, пароля базы или домена: без них
#      пересборка подняла бы пустую базу или сайт на localhost.
#   5. Обновляет сайт (update.sh), накатывает каталог (seed.sh) и пересобирает
#      Caddy из шаблона.
#   6. Ещё раз считает аккаунты: число должно совпасть с шагом 2.
#
# Вайп мира скрипт НЕ делает: координаты старой карты стираются вместе с
# самим вайпом, когда игровой сервер остановлен (docs/DEPLOY.md, раздел 7).
set -euo pipefail

APP_DIR=/opt/vanillacoins
BRANCH="${BRANCH:-ccr-68873b90-nc3p3d}"
REPO=https://github.com/grapetestbla-oss/vc.git
RESCUE=/root/deploy-rescue

count_users() {
  docker exec deploy-postgres-1 psql -U vanilla -d vanilla -tAc 'select count(*) from "User"' 2>/dev/null || echo "?"
}

echo "==> 1. Код"
if [ -d "$APP_DIR/.git" ]; then
  echo "    уже есть: $APP_DIR"
else
  git clone --branch "$BRANCH" "$REPO" "$APP_DIR"
fi
cd "$APP_DIR/deploy"

BEFORE=$(count_users)
echo "==> 2. Аккаунтов в базе сейчас: $BEFORE"

echo "==> 3. Ключи"
if [ -f .env ]; then
  echo "    .env уже есть — не трогаю"
else
  python3 restore-env.py "$RESCUE"
fi

echo "==> 4. Проверки"
docker volume ls --format '{{.Name}}' | grep -qx deploy_pgdata \
  || { echo "СТОП: нет тома deploy_pgdata — пересборка подняла бы пустую базу. Ничего не менял."; exit 1; }
grep -q '^POSTGRES_PASSWORD=.' .env || { echo "СТОП: в .env нет пароля базы. Ничего не менял."; exit 1; }
grep -q '^SITE_DOMAIN=.' .env || { echo "СТОП: в .env нет SITE_DOMAIN. Ничего не менял."; exit 1; }
grep -q '^MC_SERVER_TOKEN=.' .env || { echo "СТОП: в .env нет MC_SERVER_TOKEN. Ничего не менял."; exit 1; }
echo "    том базы, пароль, домен и токен сервера на месте"

echo "==> 5. Обновление"
cp Caddyfile.domain Caddyfile
BRANCH="$BRANCH" bash update.sh
bash seed.sh
docker compose --env-file .env up -d caddy

AFTER=$(count_users)
echo "==> 6. Аккаунтов в базе после обновления: $AFTER (было $BEFORE)"
if [ "$BEFORE" != "$AFTER" ]; then
  echo "ВНИМАНИЕ: число аккаунтов изменилось — пришлите этот вывод, ничего больше не делайте."
  exit 1
fi

echo
echo "Готово. Сайт обновлён. Осталось: перевести DNS vanillacraft.click на этот сервер,"
echo "залить плагин и сделать вайп мира по docs/DEPLOY.md, разделы 6 и 7."
