//! VanillaCraft: ядро — вход через аккаунт сайта на сервере Horizon.
//!
//! Клиент Horizon не умеет входить через Microsoft, поэтому сервер работает без проверки
//! лицензии, и зайти может кто угодно под любым ником. Ник ничего не доказывает: в игру
//! пускает только пароль аккаунта vanillacraft.click — та же проверка, что у плагина на Paper
//! (`/api/mc/login`, `/api/mc/twofa`), с тем же баном, 2FA с нового IP и лимитом попыток.
//!
//! Пока игрок не вошёл, он стоит там, где появился, в режиме приключения и вслепую: не ходит,
//! не пишет в чат, не открывает блоки и не выполняет команды, кроме `/login` и `/2fa`. Через
//! `TIMEOUT_SECS` без входа его отключает.
//!
//! Без адреса сайта в окружении (`VANILLACRAFT_SITE_URL`) мод ничего не делает: одиночная игра
//! и тестовый сервер без сайта работают как обычно.
mod site;
mod states;

use mod_api::{
    self, Flow, GameMode, Hooks, LevelRandomHost, LivingDeathEvent, LivingIncomingDamageEvent,
    PlayerCommandEvent, PlayerLoggedInEvent, PlayerLoggedOutEvent, RightClickBlockEvent,
    ServerChatEvent, ServerHost, ServerTickEvent, Text,
};
use std::collections::HashMap;
use std::sync::Mutex;

/// Сколько секунд даём на вход.
const TIMEOUT_SECS: u64 = 90;
/// Сколько неверных паролей подряд — и отключаем.
const MAX_ATTEMPTS: u32 = 5;
const SITE: &str = "vanillacraft.click";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Stage {
    /// Ждём пароль.
    Password,
    /// Пароль верный, ждём код из Telegram (новый IP).
    TwoFactor,
}

struct Pending {
    name: String,
    stage: Stage,
    /// Где появился — туда возвращаем, пока не вошёл.
    at: [f64; 3],
    ticks: u64,
    attempts: u32,
    /// Ник без аккаунта на сайте: объясняем, где зарегистрироваться.
    unregistered: bool,
}

static PENDING: Mutex<Option<HashMap<u128, Pending>>> = Mutex::new(None);
static TICKS: Mutex<u64> = Mutex::new(0);
/// Строки о военных убийствах: смерть видит хук, а объявить можно только с тика.
static WAR_LINES: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Ждут ответа сайта: засчитано — объявляем всем. Ответы приходят в порядке запросов.
static KILL_QUEUE: Mutex<std::collections::VecDeque<String>> = Mutex::new(std::collections::VecDeque::new());
/// Раз в минуту — свежий список государств и отношений.
const STATES_TICKS: u64 = 20 * 60;

fn pending<R>(f: impl FnOnce(&mut HashMap<u128, Pending>) -> R) -> R {
    let mut guard = PENDING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    f(guard.get_or_insert_with(HashMap::new))
}

fn waiting(player: u128) -> bool {
    pending(|all| all.contains_key(&player))
}

/// Команды, которые можно до входа. Остальные молча отклоняются с подсказкой.
fn auth_command(command: &str) -> Option<(&'static str, String)> {
    let mut parts = command.trim().splitn(2, ' ');
    let head = parts.next()?.to_lowercase();
    let rest = parts.next().unwrap_or("").trim().to_owned();
    match head.as_str() {
        "login" | "l" | "войти" => Some(("login", rest)),
        "2fa" | "code" | "код" => Some(("2fa", rest)),
        _ => None,
    }
}

/// IP без порта: сайт хранит адреса без него («1.2.3.4:51234» → «1.2.3.4»).
fn ip_of(address: &str) -> String {
    let address = address.trim().trim_start_matches('/');
    if let Some(stripped) = address.strip_prefix('[') {
        return stripped.split(']').next().unwrap_or("").to_owned();
    }
    match address.rsplit_once(':') {
        Some((host, port)) if port.chars().all(|c| c.is_ascii_digit()) && !host.contains(':') => host.to_owned(),
        _ => address.to_owned(),
    }
}

fn tell(host: &mut dyn ServerHost, player: u128, line: &str) {
    if let Some(p) = host.player(player) {
        let _ = p.tell(host, Text::literal(line.to_owned()));
    }
}

fn kick(host: &mut dyn ServerHost, player: u128, reason: &str) {
    pending(|all| all.remove(&player));
    if let Some(p) = host.player(player) {
        let _ = p.disconnect(host, Text::literal(reason.to_owned()));
    }
}

/// Заморозка до входа: режим приключения и слепота, чтобы до пароля не было видно, где база.
fn restrain(host: &mut dyn ServerHost, player: u128, name: &str) {
    if let Some(p) = host.player(player) {
        let _ = p.set_game_mode(host, GameMode::Adventure);
    }
    let _ = host
        .commands()
        .run_command(&format!("effect give {name} minecraft:blindness infinite 0 true"));
}

fn release(host: &mut dyn ServerHost, player: u128, name: &str) {
    if let Some(p) = host.player(player) {
        let _ = p.set_game_mode(host, GameMode::Survival);
    }
    let _ = host
        .commands()
        .run_command(&format!("effect clear {name} minecraft:blindness"));
}

fn register_text() -> String {
    format!("Аккаунта с этим ником нет. Зарегистрируйтесь на {SITE} — ник на сайте и в игре один.")
}

/// Ответ сайта на вход или код: тот же разбор, что у плагина (`AuthManager.handleLogin`).
fn on_login_reply(host: &mut dyn ServerHost, player: u128, json: Option<serde_json::Value>) {
    let Some(name) = pending(|all| all.get(&player).map(|p| p.name.clone())) else {
        return;
    };
    let Some(json) = json else {
        tell(host, player, "Сайт не отвечает — попробуйте ещё раз через минуту.");
        return;
    };
    let status = json.get("status").and_then(|v| v.as_str()).unwrap_or("error");
    match status {
        "ok" => {
            pending(|all| all.remove(&player));
            release(host, player, &name);
            tell(host, player, &format!("С возвращением, {name}!"));
        }
        "2fa_required" => {
            pending(|all| {
                if let Some(p) = all.get_mut(&player) {
                    p.stage = Stage::TwoFactor;
                }
            });
            tell(host, player, "Вход с нового адреса: бот VanillaCraft прислал код в Telegram. Введите /2fa <код>.");
        }
        "no_account" => kick(host, player, &register_text()),
        "banned" => {
            let reason = json.get("reason").and_then(|v| v.as_str()).unwrap_or("—");
            kick(host, player, &format!("Вы забанены. Причина: {reason}"));
        }
        "bad_password" | "bad_code" => {
            let attempts = pending(|all| {
                all.get_mut(&player).map_or(0, |p| {
                    p.attempts += 1;
                    p.attempts
                })
            });
            if attempts >= MAX_ATTEMPTS {
                kick(host, player, "Слишком много неверных попыток.");
            } else {
                let what = if status == "bad_code" { "Неверный код" } else { "Неверный пароль" };
                tell(host, player, &format!("{what}. Осталось попыток: {}", MAX_ATTEMPTS - attempts));
            }
        }
        "rate_limited" => kick(host, player, "Слишком много входов с этого адреса. Попробуйте через час."),
        "expired" | "no_code" => tell(host, player, "Код устарел. Войдите заново: /login <пароль>."),
        _ => tell(host, player, "Сайт не смог проверить вход — попробуйте ещё раз."),
    }
}

#[derive(Default)]
struct Mod;

#[mod_api::horizon_mod]
impl Hooks for Mod {
    fn player_logged_in(&self, host: &mut dyn ServerHost, event: &mut PlayerLoggedInEvent<'_>) {
        if !site::enabled() {
            return;
        }
        let player = event.player;
        let name = event.name.to_owned();
        let at = host
            .player(player)
            .and_then(|p| p.entity().position(&*host))
            .unwrap_or([0.0, 100.0, 0.0]);
        pending(|all| {
            all.insert(player, Pending { name: name.clone(), stage: Stage::Password, at, ticks: 0, attempts: 0, unregistered: false });
        });
        restrain(host, player, &name);
        tell(host, player, &format!("Войдите паролем от {SITE}: /login <пароль>"));
        // Новичку сразу говорим про регистрацию, а не ждём, пока он наугад переберёт пароли.
        site::get(&format!("/api/mc/exists?login={name}"), site::Purpose::Exists { player });
    }

    fn player_logged_out(&self, _host: &mut dyn ServerHost, event: &mut PlayerLoggedOutEvent<'_>) {
        pending(|all| all.remove(&event.player));
    }

    fn player_command(&self, host: &mut dyn ServerHost, event: &mut PlayerCommandEvent<'_>) -> Flow {
        let player = event.player;
        let auth = auth_command(event.command);
        let Some(stage) = pending(|all| all.get(&player).map(|p| p.stage)) else {
            if auth.is_some() && site::enabled() {
                event.replies.push(Text::literal("Вы уже вошли.".to_owned()));
                return Flow::Cancel;
            }
            return Flow::Continue;
        };
        let address = host.player(player).and_then(|p| p.address(&*host)).unwrap_or_default();
        let ip = ip_of(&address);
        match auth {
            Some(("login", password)) if !password.is_empty() => {
                site::post(
                    "/api/mc/login",
                    serde_json::json!({ "login": event.name, "password": password, "ip": ip }),
                    site::Purpose::Login { player },
                );
                event.replies.push(Text::literal("Проверяю пароль…".to_owned()));
            }
            Some(("2fa", code)) if !code.is_empty() && stage == Stage::TwoFactor => {
                site::post(
                    "/api/mc/twofa",
                    serde_json::json!({ "login": event.name, "code": code, "ip": ip }),
                    site::Purpose::TwoFactor { player },
                );
                event.replies.push(Text::literal("Проверяю код…".to_owned()));
            }
            Some(("2fa", _)) => event.replies.push(Text::literal("Сначала пароль: /login <пароль>".to_owned())),
            _ => event.replies.push(Text::literal("Сначала войдите: /login <пароль>".to_owned())),
        }
        // Пароль не должен попасть ни в лог сервера, ни в чужие обработчики команд.
        Flow::Cancel
    }

    fn server_chat(&self, _host: &mut dyn ServerHost, event: &mut ServerChatEvent<'_>) -> Flow {
        if !waiting(event.player) {
            return Flow::Continue;
        }
        // Пароль, набранный без /login, не уходит в общий чат.
        event.replies.push(Text::literal("Сначала войдите: /login <пароль>".to_owned()));
        Flow::Cancel
    }

    fn right_click_block(&self, _host: mod_api::HostSide, event: &mut RightClickBlockEvent<'_>) -> Flow {
        if waiting(event.click.player) { Flow::Cancel } else { Flow::Continue }
    }

    fn living_incoming_damage(&self, _level: &mut dyn LevelRandomHost, event: &mut LivingIncomingDamageEvent<'_>) -> Flow {
        // Свои и союзники друг друга не ранят — и стрелой тоже: `causing` у стрелы — стрелок.
        if event.kind != "minecraft:player" || event.source.causing < 0 {
            return Flow::Continue;
        }
        let (Some(victim), Some(attacker)) = (states::name_of(event.entity as u32), states::name_of(event.source.causing as u32)) else {
            return Flow::Continue;
        };
        if victim != attacker && states::friendly(&attacker, &victim) { Flow::Cancel } else { Flow::Continue }
    }

    fn living_death(&self, _host: &mut dyn ServerHost, event: &mut LivingDeathEvent<'_>) -> Flow {
        if event.kind != "minecraft:player" || event.source.causing < 0 {
            return Flow::Continue;
        }
        let (Some(victim), Some(killer)) = (states::name_of(event.entity), states::name_of(event.source.causing as u32)) else {
            return Flow::Continue;
        };
        if killer != victim && states::relation(&killer, &victim).as_deref() == Some("WAR") {
            // Считает сайт: военный счёт живёт там же, где у игроков на Paper.
            site::post("/api/mc/states/kill", serde_json::json!({ "killer": killer, "victim": victim }), site::Purpose::Kill);
            let line = format!(
                "⚔ {killer} [{}] убил {victim} [{}]",
                states::tag_of(&killer).unwrap_or_default(),
                states::tag_of(&victim).unwrap_or_default()
            );
            WAR_LINES.lock().unwrap_or_else(|p| p.into_inner()).push(line);
        }
        Flow::Continue
    }

    fn server_tick(&self, host: &mut dyn ServerHost, _event: &mut ServerTickEvent<'_>) {
        let now = {
            let mut ticks = TICKS.lock().unwrap_or_else(|p| p.into_inner());
            *ticks += 1;
            *ticks
        };
        if site::enabled() && (now == 1 || now % STATES_TICKS == 0) {
            site::get("/api/mc/states", site::Purpose::States);
        }
        if now % 20 == 0 {
            let mut names = HashMap::new();
            for dimension in ["minecraft:overworld", "minecraft:the_nether", "minecraft:the_end"] {
                let Some(level) = host.level(dimension) else {
                    continue;
                };
                for player in level.online_players(&*host).unwrap_or_default() {
                    if let Some(name) = player.name(&*host) {
                        names.insert(player.entity().id(), name);
                    }
                }
            }
            states::remember_names(names);
        }
        let lines: Vec<String> = std::mem::take(&mut *WAR_LINES.lock().unwrap_or_else(|p| p.into_inner()));
        KILL_QUEUE.lock().unwrap_or_else(|p| p.into_inner()).extend(lines);
        for reply in site::drain() {
            match reply.purpose {
                site::Purpose::States => {
                    if let Some(json) = &reply.json {
                        states::apply(json);
                    }
                }
                site::Purpose::Kill => {
                    let counted = reply.json.as_ref().and_then(|j| j.get("counted")).and_then(|v| v.as_bool()) == Some(true);
                    if counted && let Some(line) = KILL_QUEUE.lock().unwrap_or_else(|p| p.into_inner()).pop_front() {
                        let _ = host.commands().run_command(&format!("tellraw @a {{\"text\":\"{}\",\"color\":\"red\"}}", line.replace('"', "'")));
                    } else if !counted {
                        KILL_QUEUE.lock().unwrap_or_else(|p| p.into_inner()).pop_front();
                    }
                }
                site::Purpose::Exists { player } => {
                    let registered = reply.json.as_ref().and_then(|j| j.get("registered")).and_then(|v| v.as_bool());
                    if registered == Some(false) {
                        pending(|all| {
                            if let Some(p) = all.get_mut(&player) {
                                p.unregistered = true;
                            }
                        });
                        tell(host, player, &register_text());
                    }
                }
                site::Purpose::Login { player } | site::Purpose::TwoFactor { player } => {
                    on_login_reply(host, player, reply.json);
                }
            }
        }

        // Ждущие стоят на месте; по истечении срока — отключение.
        let snapshot: Vec<(u128, [f64; 3], u64, bool)> = pending(|all| {
            for p in all.values_mut() {
                p.ticks += 1;
            }
            all.iter().map(|(&id, p)| (id, p.at, p.ticks, p.unregistered)).collect()
        });
        for (player, at, ticks, unregistered) in snapshot {
            if ticks >= TIMEOUT_SECS * 20 {
                let reason = if unregistered { register_text() } else { "Время на вход истекло.".to_owned() };
                kick(host, player, &reason);
                continue;
            }
            if ticks % 10 != 0 {
                continue;
            }
            let Some(p) = host.player(player) else {
                continue;
            };
            let entity = p.entity();
            if let Some(now) = entity.position(&*host) {
                let moved = (now[0] - at[0]).powi(2) + (now[2] - at[2]).powi(2) > 0.25 || (now[1] - at[1]).abs() > 1.0;
                if moved {
                    let _ = entity.teleport_to(host, at, None);
                }
            }
            if ticks % 200 == 0 {
                let _ = p.action_bar(host, Text::literal(format!("Войдите: /login <пароль> · осталось {} с", TIMEOUT_SECS - ticks / 20)));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ip_without_port() {
        assert_eq!(ip_of("1.2.3.4:51234"), "1.2.3.4");
        assert_eq!(ip_of("/1.2.3.4:51234"), "1.2.3.4");
        assert_eq!(ip_of("[2001:db8::1]:25565"), "2001:db8::1");
        assert_eq!(ip_of("1.2.3.4"), "1.2.3.4");
    }

    #[test]
    fn only_login_and_code_pass() {
        assert_eq!(auth_command("login secret pass"), Some(("login", "secret pass".to_owned())));
        assert_eq!(auth_command("L abc"), Some(("login", "abc".to_owned())));
        assert_eq!(auth_command("2fa 123456"), Some(("2fa", "123456".to_owned())));
        assert_eq!(auth_command("tp 0 0 0"), None);
    }
}
