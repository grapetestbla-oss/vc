#!/usr/bin/env python3
"""
Собирает deploy/.env заново из описаний работающих контейнеров.

    python3 /opt/vanillacoins/deploy/restore-env.py /root/deploy-rescue

Нужен, когда папку проекта на VPS стёрли, а контейнеры сайта продолжают
работать. Ключи касс, бота и панели при этом не потеряны: docker хранит
переменные окружения каждого контейнера, и `docker inspect` их отдаёт. Скрипт
берёт файлы `*.inspect.json` (или сам вызывает `docker inspect`, если файлов
нет) и по docker-compose.yml понимает, какая переменная .env в какую
переменную контейнера превращается.

Значения ключей на экран не выводятся — только имена: вывод скрипта может уйти в
переписку и скриншоты.

Ещё скрипт проверяет том базы. Docker Compose называет тома по имени папки
проекта, и если новая папка даст другое имя, `update.sh` поднимет рядом пустую
базу, а игроки увидят сайт без своих аккаунтов. Без тома `deploy_pgdata` скрипт
предупреждает и останавливается.
"""
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
COMPOSE = os.path.join(HERE, "docker-compose.yml")
TARGET = os.path.join(HERE, ".env")
CONTAINERS = ["deploy-web-1", "deploy-postgres-1", "deploy-caddy-1"]
VOLUME = "deploy_pgdata"


def load_env(rescue_dir):
    """Переменные всех трёх контейнеров одним словарём."""
    env = {}
    for name in CONTAINERS:
        path = os.path.join(rescue_dir, f"{name}.inspect.json") if rescue_dir else ""
        if path and os.path.exists(path):
            with open(path, encoding="utf-8") as handle:
                data = json.load(handle)
        else:
            try:
                raw = subprocess.run(["docker", "inspect", name], capture_output=True, text=True, check=True).stdout
            except (subprocess.CalledProcessError, FileNotFoundError):
                print(f"  нет описания {name} — пропускаю")
                continue
            data = json.loads(raw)
        entry = data[0] if isinstance(data, list) else data
        for line in (entry.get("Config", {}).get("Env") or []):
            key, _, value = line.partition("=")
            env.setdefault(key, value)
    return env


def compose_mapping():
    """
    Переменная .env → переменная контейнера. Берём только строки вида
    «KEY: ${VAR}» или «KEY: ${VAR:-по умолчанию}»: там значение переходит как
    есть. Строки, где переменная вклеена в текст (DATABASE_URL), не годятся —
    из них значение не достать.
    """
    pattern = re.compile(r'^\s+(\w+):\s*"?\$\{(\w+)(?::?[-?][^}]*)?\}"?\s*$')
    mapping = {}
    with open(COMPOSE, encoding="utf-8") as handle:
        for line in handle:
            match = pattern.match(line)
            if match:
                key, var = match.groups()
                mapping.setdefault(var, []).append(key)
    return mapping


def volume_exists():
    try:
        out = subprocess.run(["docker", "volume", "ls", "--format", "{{.Name}}"],
                             capture_output=True, text=True, check=True).stdout.split()
    except (subprocess.CalledProcessError, FileNotFoundError):
        return None
    return VOLUME in out


def main():
    rescue_dir = sys.argv[1] if len(sys.argv) > 1 else ""
    if os.path.exists(TARGET):
        print(f"{TARGET} уже есть — ничего не трогаю. Удалите его вручную, если хотите собрать заново.")
        return 1

    volume = volume_exists()
    if volume is False:
        print(f"СТОП: тома {VOLUME} нет. С этой папкой compose создал бы пустую базу.")
        print("Посмотрите `docker volume ls` и напишите, как называется том с базой.")
        return 2

    env = load_env(rescue_dir)
    if not env:
        print("Не нашёл ни одного контейнера — собирать не из чего.")
        return 3

    found, missing = {}, []
    for var, keys in sorted(compose_mapping().items()):
        value = next((env[key] for key in [var, *keys] if key in env and env[key] != ""), None)
        if value is None:
            missing.append(var)
        else:
            found[var] = value

    with open(TARGET, "w", encoding="utf-8") as handle:
        handle.write("# Собрано restore-env.py из работающих контейнеров.\n")
        for var, value in found.items():
            handle.write(f"{var}={value}\n")
    os.chmod(TARGET, 0o600)

    print(f"Записан {TARGET} (права 600).")
    print(f"Найдено переменных: {len(found)}: {', '.join(found)}")
    if missing:
        print(f"Не найдено (возьмутся значения по умолчанию): {', '.join(missing)}")
    if "POSTGRES_PASSWORD" not in found:
        print("ВНИМАНИЕ: нет POSTGRES_PASSWORD — без него сайт к базе не подключится.")
    if volume is None:
        print("Не смог проверить тома docker — проверьте `docker volume ls` сами: нужен deploy_pgdata.")
    else:
        print(f"Том базы {VOLUME} на месте.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
