#!/usr/bin/env bash
# Переезд на другой VPS, шаг 1 из 2: снять всё нужное со СТАРОГО сервера в один архив.
#
#   curl -fsSL https://raw.githubusercontent.com/grapetestbla-oss/vc/ccr-68873b90-nc3p3d/deploy/move-export.sh | bash
#
# Что попадает в архив и почему только это:
#   - дамп боевой базы (аккаунты, балансы, покупки, история кейсов, государства);
#   - дамп базы стенда vanilla_tech, если она есть;
#   - deploy/.env — пароль базы, токен сервера, ключи касс, бота и панели. Без него новый
#     сервер получил бы новые секреты, и плагин с кассами перестали бы его узнавать;
#   - crontab root — там агент выкатки из панели.
# Код в архив не кладём: он в git. Сертификаты Caddy тоже: на новом сервере Caddy получит
# их сам, как только домен будет указывать туда.
#
# Сайт при этом продолжает работать: pg_dump читает базу, не останавливая её. Всё, что
# игроки сделают после снятия дампа, в архив не попадёт — поэтому дамп снимают последним
# делом перед переключением DNS (docs/DEPLOY.md, «Переезд на другой VPS»).
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/vanillacoins}"
OUT="${OUT:-/root/vanillacraft-move-$(date +%Y%m%d-%H%M).tar.gz}"

COMPOSE="docker compose"
docker compose version >/dev/null 2>&1 || COMPOSE="docker-compose"
cd "$APP_DIR/deploy"

PG=$($COMPOSE --env-file .env ps -q postgres 2>/dev/null | head -1)
PG="${PG:-deploy-postgres-1}"
if ! docker exec "$PG" pg_isready -U vanilla >/dev/null 2>&1; then
  echo "База не отвечает (контейнер $PG). Без дампа переезжать нечего — остановка."
  exit 1
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"

echo "==> Дамп боевой базы"
# -Fc: сжатый формат pg_restore — он сам расставит порядок таблиц и ключей при загрузке.
docker exec "$PG" pg_dump -U vanilla -d vanilla -Fc > "$WORK/vanilla.dump"
USERS=$(docker exec "$PG" psql -U vanilla -d vanilla -tAc 'select count(*) from "User"')
echo "$USERS" > "$WORK/users.txt"
echo "    аккаунтов: $USERS, размер дампа: $(du -h "$WORK/vanilla.dump" | cut -f1)"

if docker exec "$PG" psql -U vanilla -d vanilla -tAc "select 1 from pg_database where datname='vanilla_tech'" | grep -q 1; then
  echo "==> Дамп базы стенда"
  docker exec "$PG" pg_dump -U vanilla -d vanilla_tech -Fc > "$WORK/vanilla_tech.dump"
fi

echo "==> Секреты и расписание"
cp .env "$WORK/env"
crontab -l > "$WORK/crontab" 2>/dev/null || true
git -C "$APP_DIR" rev-parse --abbrev-ref HEAD > "$WORK/branch"

tar -czf "$OUT" -C "$WORK" .
chmod 600 "$OUT"
echo
echo "Готово: $OUT ($(du -h "$OUT" | cut -f1))"
echo "В архиве ключи касс и бота — не выкладывайте его в чаты и облака."
echo "Перенесите на новый сервер, например так (с нового сервера):"
echo "  scp root@$(hostname -I 2>/dev/null | awk '{print $1}'):$OUT /root/"
