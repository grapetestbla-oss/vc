#!/usr/bin/env bash
# Переезд на другой VPS, шаг 2 из 2: поднять сайт на НОВОМ сервере из архива move-export.sh.
#
#   curl -fsSL https://raw.githubusercontent.com/grapetestbla-oss/vc/ccr-68873b90-nc3p3d/deploy/move-import.sh -o move-import.sh
#   bash move-import.sh /root/vanillacraft-move-XXXXXXXX-XXXX.tar.gz
#
# Порядок: код → .env → база из дампа → сборка сайта → Caddy. Каталог (seed) НЕ
# прогоняется: в дампе уже лежат и каталог, и правки из панели, а seed вернул бы
# значения из репозитория поверх них.
#
# Домен скрипт включает, только когда vanillacraft.click уже указывает сюда: иначе Caddy
# не получит сертификат. До переключения DNS сайт поднимается по IP (Caddyfile.ip) —
# так можно проверить его до того, как туда придут игроки. После смены записи:
#   bash /opt/vanillacoins/deploy/move-import.sh --domain
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/vanillacoins}"
REPO_URL="${REPO_URL:-https://github.com/grapetestbla-oss/vc.git}"

compose_cmd() {
  if docker compose version >/dev/null 2>&1; then echo "docker compose"; else echo "docker-compose"; fi
}

caddy_domain() {
  cd "$APP_DIR/deploy"
  # Не source: ключи касс со знаком & внутри рвут строку (docs/DEPLOY.md, раздел 4).
  local domain
  domain=$(grep -m1 '^SITE_DOMAIN=' .env | cut -d= -f2- || true)
  domain="${domain:-vanillacraft.click}"
  # Вывод check-dns советует install.sh — при переезде это неверно (тот прогоняет каталог),
  # поэтому глушим его и говорим своё.
  if [ "${FORCE_DOMAIN:-0}" != "1" ] && ! bash check-dns.sh "$domain" >/dev/null 2>&1; then
    echo "    $domain ещё не указывает сюда — сайт пока доступен только по IP, без HTTPS."
    echo "    Игрокам адрес по IP не давать: пароли пошли бы открытым текстом."
    echo "    Смените A-записи (@, tech, horizon) на IP этого сервера и запустите:"
    echo "      bash $APP_DIR/deploy/move-import.sh --domain"
    cp Caddyfile.ip Caddyfile
  else
    cp Caddyfile.domain Caddyfile
    if bash check-dns.sh "www.$domain" >/dev/null 2>&1; then cat Caddyfile.www >> Caddyfile; fi
    echo "    домен $domain указывает сюда — Caddy получит сертификат"
  fi
  # Caddyfile примонтирован файлом: без пересоздания контейнер видел бы старую версию.
  $(compose_cmd) --env-file .env up -d --force-recreate caddy
}

if [ "${1:-}" = "--domain" ]; then
  echo "==> Caddy с доменом"
  caddy_domain
  exit 0
fi

ARCHIVE="${1:?Укажите архив: bash move-import.sh /root/vanillacraft-move-....tar.gz}"
[ -f "$ARCHIVE" ] || { echo "Нет файла $ARCHIVE"; exit 1; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"
tar -xzf "$ARCHIVE" -C "$WORK"
BRANCH="${BRANCH:-$(cat "$WORK/branch" 2>/dev/null || echo claude/minecraft-server-demorgan-16y10o)}"

echo "==> Пакеты и Docker"
apt-get update -qq
apt-get install -y -qq ca-certificates curl git openssl >/dev/null
command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh
COMPOSE=$(compose_cmd)

echo "==> Код: ветка $BRANCH"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch origin "$BRANCH"
  git -C "$APP_DIR" checkout "$BRANCH"
  git -C "$APP_DIR" pull origin "$BRANCH"
else
  git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR/deploy"

echo "==> Секреты"
cp "$WORK/env" .env
chmod 600 .env

echo "==> База"
$COMPOSE --env-file .env up -d postgres
PG=$($COMPOSE --env-file .env ps -q postgres | head -1)
for _ in $(seq 1 60); do
  docker exec "$PG" pg_isready -U vanilla >/dev/null 2>&1 && break
  sleep 2
done
HAVE=$(docker exec "$PG" psql -U vanilla -d vanilla -tAc 'select count(*) from "User"' 2>/dev/null || echo 0)
if [ "${HAVE:-0}" != "0" ] && [ "${FORCE_RESTORE:-0}" != "1" ]; then
  # Повторный запуск не должен затирать базу, в которой игроки уже успели поиграть.
  echo "    в базе уже $HAVE аккаунтов — дамп не загружаю (FORCE_RESTORE=1, чтобы загрузить поверх)."
else
  # Предупреждения pg_restore не останавливают скрипт: судьёй служит сверка числа аккаунтов ниже.
  docker exec -i "$PG" pg_restore -U vanilla -d vanilla --clean --if-exists --no-owner < "$WORK/vanilla.dump" \
    || echo "    pg_restore сообщил об ошибках — смотрим на сверку аккаунтов"
fi
if [ -f "$WORK/vanilla_tech.dump" ]; then
  docker exec "$PG" psql -U vanilla -d vanilla -tAc "select 1 from pg_database where datname='vanilla_tech'" | grep -q 1 \
    || docker exec "$PG" createdb -U vanilla vanilla_tech
  docker exec -i "$PG" pg_restore -U vanilla -d vanilla_tech --clean --if-exists --no-owner < "$WORK/vanilla_tech.dump" || true
fi
NOW=$(docker exec "$PG" psql -U vanilla -d vanilla -tAc 'select count(*) from "User"')
WAS=$(cat "$WORK/users.txt" 2>/dev/null || echo "?")
echo "    аккаунтов: было $WAS, стало $NOW"
if [ "$WAS" != "?" ] && [ "$NOW" != "$WAS" ]; then
  echo "    Число аккаунтов не совпало — остановка. Проверьте дамп, прежде чем пускать игроков."
  exit 1
fi

echo "==> Сайт"
BRANCH="$BRANCH" bash "$APP_DIR/deploy/update.sh"

echo "==> Caddy"
caddy_domain

if [ -f "$WORK/vanilla_tech.dump" ] && [ -f "$APP_DIR/deploy/tech.sh" ]; then
  echo "==> Стенд tech"
  BRANCH="$BRANCH" bash "$APP_DIR/deploy/tech.sh" || echo "    стенд не поднялся — боевой сайт это не задевает"
fi

if [ -s "$WORK/crontab" ] && ! crontab -l >/dev/null 2>&1; then
  echo "==> Расписание (агент выкатки)"
  crontab "$WORK/crontab"
fi

echo
echo "Готово. Проверка: curl -sI http://127.0.0.1:3000 | head -1"
