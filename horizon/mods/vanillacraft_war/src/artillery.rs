//! Артиллерия VanillaCraft: пушка и ракеты.
//!
//! **Пушка** (`vanillacraft_war:cannon`) — блок. ПКМ по ней со снарядом в руке выпускает ядро
//! туда, куда смотрит игрок. Ядро — заряженный TNT с весом в несколько TNT: летит по дуге, а
//! на земле (или ударившись в стену) рвётся сразу. Взрыв идёт обычным путём мода — с огненным
//! шаром, ударной волной и воронкой, — потому что ядро записано в `lit_worth` со своим весом.
//!
//! **Ракета** (`vanillacraft_war:missile`) запускается из ракетной шахты командой
//! `/missile <x> <z>`: игрок стоит у шахты с ракетой в руке. Полёт считает сервер сам — по
//! дуге, со следом огня и дыма там, где рядом есть игроки, — а не гонит сущность через
//! выгруженные чанки: до цели может быть пара тысяч блоков. У цели чанк держится загруженным,
//! пока ракета не взорвётся.
use mod_api::{
    Command, CommandArgumentValue, CommandSource, Flow, Hand, Host, InteractionResult, LevelRef,
    RegisterCommandsEvent, RunModCommandEvent, ServerHost, SoundSource, Text, UseItemOnEvent,
};
use std::collections::HashMap;
use std::sync::Mutex;

pub(crate) const CANNON_ID: &str = "vanillacraft_war:cannon";
pub(crate) const SHELL_ID: &str = "vanillacraft_war:shell";
pub(crate) const SILO_ID: &str = "vanillacraft_war:missile_silo";
pub(crate) const MISSILE_ID: &str = "vanillacraft_war:missile";

/// Вес ядра в TNT: воронка в пару блоков, заметная ударная волна, но не гриб.
const SHELL_WORTH: u64 = 6;
/// Скорость ядра на вылете, блоков за тик: около 60 блоков полёта при выстреле под 45°.
const SHELL_SPEED: f64 = 2.4;
/// Сколько тиков пушка остывает после выстрела.
const CANNON_COOLDOWN: u32 = 50;
/// Сколько тиков ядро может лететь, прежде чем мод взорвёт его сам (улетело в небо или в воду).
const SHELL_MAX_TICKS: u32 = 300;

/// Вес ракеты в TNT: гриб и ударная волна на сотню блоков.
const MISSILE_WORTH: u64 = 2_000;
/// Как далеко от шахты может стоять игрок, запускающий ракету.
const SILO_REACH: i32 = 6;
/// Ракета летит не дальше и не ближе этого.
const MISSILE_MIN: f64 = 64.0;
const MISSILE_MAX: f64 = 4_000.0;
/// Скорость ракеты по земле, блоков за тик (60 м/с): ракета на 2000 блоков летит ~33 секунды —
/// у цели успевают её услышать и увидеть.
const MISSILE_SPEED: f64 = 3.0;
/// Как высоко поднимается дуга: доля дальности, но не выше потолка мира.
const ARC: f64 = 0.22;
const ARC_MAX: f64 = 250.0;

struct Shell {
    id: u32,
    dimension: String,
    ticks: u32,
}

struct Missile {
    /// Номер пуска: по нему сбитую ракету убирают из списка.
    id: u64,
    dimension: String,
    from: [f64; 3],
    to: [f64; 2],
    ticks: u32,
    flight: u32,
    by: String,
}

static SHELLS: Mutex<Vec<Shell>> = Mutex::new(Vec::new());
static MISSILES: Mutex<Vec<Missile>> = Mutex::new(Vec::new());
/// Пушка → тик, до которого она остывает. Ключ — измерение и позиция блока.
static COOLDOWNS: Mutex<Option<HashMap<(String, [i32; 3]), u64>>> = Mutex::new(None);
static TICK: Mutex<u64> = Mutex::new(0);
static NEXT_MISSILE: Mutex<u64> = Mutex::new(0);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

// ─────────────────────────────────── пушка ───────────────────────────────────

pub(crate) struct Cannon;

#[mod_api::horizon_part]
impl mod_api::BlockPart for Cannon {
    fn use_item_on(&self, host: &mut dyn ServerHost, event: &mut UseItemOnEvent<'_>) -> Option<InteractionResult> {
        let stack = event.click.stack?;
        if stack.item().id(&*host) != SHELL_ID {
            return None;
        }
        let player = host.player(event.click.player)?;
        let level = player.level(&*host)?;
        let dimension = super::level_name(&*host, level);
        let pos = event.click.pos;
        let now = *lock(&TICK);
        {
            let mut guard = lock(&COOLDOWNS);
            let cooldowns = guard.get_or_insert_with(HashMap::new);
            if cooldowns.get(&(dimension.clone(), pos)).is_some_and(|&until| until > now) {
                let _ = player.action_bar(host, Text::literal("Пушка остывает…"));
                return Some(InteractionResult::Fail);
            }
            cooldowns.insert((dimension.clone(), pos), now + u64::from(CANNON_COOLDOWN));
        }
        let aim = player.entity().view_vector(&*host).unwrap_or([0.0, 0.5, 1.0]);
        let len = (aim[0] * aim[0] + aim[1] * aim[1] + aim[2] * aim[2]).sqrt().max(1e-6);
        let dir = [aim[0] / len, aim[1] / len, aim[2] / len];
        // Ядро вылетает из ствола над блоком, а не из самого блока: иначе рвётся сразу.
        let muzzle = [
            f64::from(pos[0]) + 0.5 + dir[0] * 1.3,
            f64::from(pos[1]) + 1.2 + dir[1] * 1.3,
            f64::from(pos[2]) + 0.5 + dir[2] * 1.3,
        ];
        let Some(id) = super::summon_charge(host, &dimension, muzzle, SHELL_WORTH, SHELL_MAX_TICKS as i32 + 20, "minecraft:coal_block") else {
            let _ = player.action_bar(host, Text::literal("Выстрел не удался"));
            return Some(InteractionResult::Fail);
        };
        if let Some(entity) = host.entity(id) {
            let velocity = [dir[0] * SHELL_SPEED, dir[1] * SHELL_SPEED, dir[2] * SHELL_SPEED];
            let _ = entity.set_velocity(host, velocity);
        }
        lock(&SHELLS).push(Shell { id, dimension: dimension.clone(), ticks: 0 });

        // Вспышка и дым у ствола, отдача по звуку.
        super::muzzle_flash(host, level, muzzle);
        let _ = player.play_sound(host, "minecraft:entity.generic.explode", SoundSource::Blocks, 1.4, 1.7);

        if !player.has_infinite_materials(&*host).unwrap_or(false)
            && let Some(living) = host.living(player.entity())
        {
            let _ = living.set_hand_item(host, event.click.hand, stack.clone().shrink(1));
        }
        Some(InteractionResult::Success)
    }
}

// ─────────────────────────────────── ракеты ───────────────────────────────────

pub(crate) fn register(event: &mut RegisterCommandsEvent<'_>) {
    event.commands.push(Command::new("missile <x:integer> <z:integer>"));
}

pub(crate) fn run(host: &mut dyn ServerHost, event: &mut RunModCommandEvent<'_>) -> Flow {
    if event.command.literals != ["missile"] {
        return Flow::Continue;
    }
    let reply = match launch(host, event) {
        Ok(text) | Err(text) => text,
    };
    let _ = host.commands().feedback(Text::literal(reply));
    Flow::Cancel
}

fn launch(host: &mut dyn ServerHost, event: &RunModCommandEvent<'_>) -> Result<String, String> {
    let CommandSource::Player { player, .. } = event.source else {
        return Err("Ракету запускает игрок у ракетной шахты.".into());
    };
    let (Some(CommandArgumentValue::Integer(x)), Some(CommandArgumentValue::Integer(z))) =
        (event.command.argument("x"), event.command.argument("z"))
    else {
        return Err("Цель: /missile <x> <z>".into());
    };
    let (x, z) = (*x, *z);
    // Сначала то, что видно только в мире: шахта рядом, ракета в руке, дальность.
    let ready = ready_to_fire(host, *player, x, z)?;
    if super::site::enabled() {
        // Правила войны — на сайте: та же проверка, что у игроков на Paper. Ракета взлетит,
        // когда сайт ответит «да» (`on_site_reply`).
        let login = player.name(&*host).unwrap_or_default();
        let body = serde_json::json!({ "login": login, "action": "missile", "args": { "x": x, "z": z } });
        let purpose = super::site::Purpose::Missile { player: login, dimension: ready.dimension, x, z };
        if super::site::post("/api/mc/states/action", body, purpose) {
            return Ok("Запрос в штаб отправлен…".into());
        }
        return Err("Связи со штабом нет — попробуйте позже.".into());
    }
    fire(host, *player, ready)
}

/// Что проверено в мире перед пуском.
struct Ready {
    dimension: String,
    from: [f64; 3],
    to: [f64; 2],
    distance: f64,
}

fn ready_to_fire(host: &mut dyn ServerHost, player: mod_api::PlayerRef, x: i32, z: i32) -> Result<Ready, String> {
    let (x, z) = (f64::from(x) + 0.5, f64::from(z) + 0.5);
    let level = player.level(&*host).ok_or("Мир игрока недоступен.")?;
    let dimension = super::level_name(&*host, level);
    let at = player.entity().position(&*host).ok_or("Нет позиции игрока.")?;
    let silo = find_silo(&*host, level, at).ok_or("Нужно стоять у ракетной шахты (6 блоков).")?;
    let living = host.living(player.entity()).ok_or("Игрок недоступен.")?;
    living
        .hand_item(&*host, Hand::Main)
        .filter(|s| s.item().id(&*host) == MISSILE_ID)
        .ok_or("Возьмите ракету в правую руку.")?;
    let from = [f64::from(silo[0]) + 0.5, f64::from(silo[1]) + 1.5, f64::from(silo[2]) + 0.5];
    let distance = ((x - from[0]).powi(2) + (z - from[2]).powi(2)).sqrt();
    if distance < MISSILE_MIN {
        return Err(format!("Слишком близко: ракета летит от {} блоков.", MISSILE_MIN as i32));
    }
    if distance > MISSILE_MAX {
        return Err(format!("Слишком далеко: не дальше {} блоков.", MISSILE_MAX as i32));
    }
    Ok(Ready { dimension, from, to: [x, z], distance })
}

/// Пуск: ракета уходит из руки, в небо, и об этом знает весь сервер.
fn fire(host: &mut dyn ServerHost, player: mod_api::PlayerRef, ready: Ready) -> Result<String, String> {
    let Ready { dimension, from, to: [x, z], distance } = ready;
    let level = host.level(&dimension).ok_or("Мир недоступен.")?;
    let living = host.living(player.entity()).ok_or("Игрок недоступен.")?;
    let stack = living
        .hand_item(&*host, Hand::Main)
        .filter(|s| s.item().id(&*host) == MISSILE_ID)
        .ok_or("Возьмите ракету в правую руку.")?;
    if !player.has_infinite_materials(&*host).unwrap_or(false) {
        let _ = living.set_hand_item(host, Hand::Main, stack.shrink(1));
    }
    let flight = (distance / MISSILE_SPEED).ceil().max(40.0) as u32;
    let by = player.name(&*host).unwrap_or_default();
    // Чанк цели держим загруженным до взрыва: иначе ракета «прилетит» в пустоту.
    let (cx, cz) = ((x.floor() as i32) >> 4, (z.floor() as i32) >> 4);
    let _ = host
        .commands()
        .run_command(&format!("execute in {dimension} run forceload add {} {}", cx * 16, cz * 16));
    let id = {
        let mut next = lock(&NEXT_MISSILE);
        *next += 1;
        *next
    };
    lock(&MISSILES).push(Missile { id, dimension: dimension.clone(), from, to: [x, z], ticks: 0, flight, by: by.clone() });

    super::muzzle_flash(host, level, from);
    let [fx, fy, fz] = from;
    let _ = host.commands().run_command(&format!(
        "execute in {dimension} run playsound minecraft:entity.wither.shoot block @a {fx} {fy} {fz} 4 0.5"
    ));
    let line = format!("🚀 {by} запустил ракету на {} {} — подлёт {} с", x as i64, z as i64, flight / 20);
    let _ = host.commands().run_command(&format!("tellraw @a {{\"text\":\"{}\",\"color\":\"red\"}}", line.replace('"', "'")));
    Ok(format!("Ракета запущена. До цели {} блоков.", distance as i64))
}

/// Ответ сайта на запрос ракеты: «да» — пуск, «нет» — его текст игроку.
pub(crate) fn on_site_reply(host: &mut dyn ServerHost, player_name: &str, dimension: &str, x: i32, z: i32, ok: bool, message: &str) {
    let Some(level) = host.level(dimension) else {
        return;
    };
    let player = level
        .online_players(&*host)
        .unwrap_or_default()
        .into_iter()
        .find(|p| p.name(&*host).as_deref() == Some(player_name));
    let Some(player) = player else {
        return;
    };
    let outcome = if ok {
        // Пока шёл ответ, игрок мог отойти от шахты или убрать ракету — проверяем заново.
        ready_to_fire(host, player, x, z).and_then(|ready| fire(host, player, ready))
    } else {
        Err(if message.is_empty() { "Штаб отказал.".into() } else { message.to_owned() })
    };
    let text = match outcome {
        Ok(text) | Err(text) => text,
    };
    let _ = player.tell(host, Text::literal(text));
}

/// Ближайшая ракетная шахта в кубе `SILO_REACH` вокруг игрока.
fn find_silo(host: &dyn Host, level: LevelRef, at: [f64; 3]) -> Option<[i32; 3]> {
    let base = [at[0].floor() as i32, at[1].floor() as i32, at[2].floor() as i32];
    let mut best: Option<([i32; 3], i32)> = None;
    for dx in -SILO_REACH..=SILO_REACH {
        for dy in -3..=3 {
            for dz in -SILO_REACH..=SILO_REACH {
                let pos = [base[0] + dx, base[1] + dy, base[2] + dz];
                if super::block_at(host, level, pos) == SILO_ID {
                    let d = dx * dx + dy * dy + dz * dz;
                    if best.is_none_or(|(_, b)| d < b) {
                        best = Some((pos, d));
                    }
                }
            }
        }
    }
    best.map(|(pos, _)| pos)
}

/// За сколько до удара поднимается тревога и на сколько блоков от цели её слышно.
const ALARM_TICKS: u32 = 20 * 10;
const ALARM_RADIUS: f64 = 160.0;

/// Тревога — один раз за полёт: за `ALARM_TICKS` до удара, а у короткого полёта — сразу на старте.
fn warn_now(ticks: u32, flight: u32) -> bool {
    if flight <= ALARM_TICKS { ticks == 1 } else { ticks == flight - ALARM_TICKS }
}

/// Ракетная тревога: крупная надпись и рог у тех, кто стоит рядом с целью. Десяти секунд
/// хватает, чтобы добежать до подвала или отбежать от воронки, — в этом смысл тревоги.
fn alarm(host: &mut dyn ServerHost, level: LevelRef, to: [f64; 2], seconds: u32) {
    let near: Vec<String> = level
        .online_players(&*host)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|p| {
            let at = p.entity().position(&*host)?;
            let d = ((at[0] - to[0]).powi(2) + (at[2] - to[1]).powi(2)).sqrt();
            if d <= ALARM_RADIUS { p.name(&*host) } else { None }
        })
        .collect();
    for name in near {
        let commands = [
            "title {name} times 5 60 15".to_owned(),
            "title {name} title {\"text\":\"⚠ РАКЕТНАЯ ТРЕВОГА\",\"color\":\"red\",\"bold\":true}".to_owned(),
            format!("title {{name}} subtitle {{\"text\":\"Удар через {seconds} с — в укрытие\",\"color\":\"gold\"}}"),
            "execute as {name} at @s run playsound minecraft:item.goat_horn.sound.7 master @s ~ ~ ~ 1 0.8".to_owned(),
        ];
        for line in commands {
            let _ = host.commands().run_command(&line.replace("{name}", &name));
        }
    }
}

/// Точка ракеты на тике `t` полёта: прямая по земле и парабола по высоте.
fn missile_at(m: &Missile, t: f64) -> [f64; 3] {
    let k = (t / f64::from(m.flight)).clamp(0.0, 1.0);
    let x = m.from[0] + (m.to[0] - m.from[0]) * k;
    let z = m.from[2] + (m.to[1] - m.from[2]) * k;
    let distance = ((m.to[0] - m.from[0]).powi(2) + (m.to[1] - m.from[2]).powi(2)).sqrt();
    let peak = (distance * ARC).min(ARC_MAX);
    let y = m.from[1] + 4.0 * peak * k * (1.0 - k);
    [x, y, z]
}

// ─────────────────────────────── тик уровня ───────────────────────────────────

/// Каждый тик уровня: ядра, долетевшие до земли, рвутся; ракеты летят и падают.
pub(crate) fn tick(host: &mut dyn ServerHost, level: LevelRef, dimension: &str) {
    if dimension == "minecraft:overworld" {
        let now = {
            let mut tick = lock(&TICK);
            *tick += 1;
            *tick
        };
        site_tick(host, level, now);
    }
    tick_shells(host, dimension);
    tick_missiles(host, level, dimension);
}

/// Раз в минуту — кто где стоит, для влияния на карте провинций; каждый тик — ответы сайта.
const PRESENCE_TICKS: u64 = 20 * 60;
/// Как часто сверяем позиции игроков и через сколько без движения игрок считается AFK.
const ACTIVITY_TICKS: u64 = 100;
const AFK_TICKS: u64 = 20 * 60 * 5;

/// Ник → последняя позиция и тик, когда игрок в последний раз сдвинулся.
static ACTIVITY: Mutex<Option<HashMap<String, ([f64; 3], u64)>>> = Mutex::new(None);

/// Сдвинулся на блок и больше — активен. Поворот головы и шаг на месте не в счёт.
fn note_position(map: &mut HashMap<String, ([f64; 3], u64)>, name: &str, at: [f64; 3], now: u64) {
    match map.get_mut(name) {
        Some((last, moved)) => {
            let shift = (at[0] - last[0]).powi(2) + (at[1] - last[1]).powi(2) + (at[2] - last[2]).powi(2);
            if shift >= 1.0 {
                *last = at;
                *moved = now;
            }
        }
        None => {
            map.insert(name.to_owned(), (at, now));
        }
    }
}

fn site_tick(host: &mut dyn ServerHost, overworld: LevelRef, now: u64) {
    for reply in super::site::drain() {
        match reply.purpose {
            super::site::Purpose::Missile { player, dimension, x, z } => {
                on_site_reply(host, &player, &dimension, x, z, reply.ok, &reply.message);
            }
            super::site::Purpose::Presence => {}
            super::site::Purpose::Build { player, dimension, pos, block } => {
                super::states::on_build_reply(host, &player, &dimension, pos, &block, reply.ok, &reply.message);
            }
            super::site::Purpose::Core { player, dimension, pos, block } => {
                super::states::on_core_reply(host, &player, &dimension, pos, &block, reply.ok, &reply.message);
            }
        }
    }
    if !super::site::enabled() {
        return;
    }
    // Кто двигался: раз в 5 секунд сверяем позицию. Стоящий у фермы аккаунт землю не держит —
    // как у ActivityTracker плагина на Paper, где AFK тоже не считается.
    if now % ACTIVITY_TICKS == 0 {
        let seen: Vec<(String, [f64; 3])> = overworld
            .online_players(&*host)
            .unwrap_or_default()
            .into_iter()
            .filter_map(|p| Some((p.name(&*host)?, p.entity().position(&*host)?)))
            .collect();
        let mut activity = lock(&ACTIVITY);
        let map = activity.get_or_insert_with(HashMap::new);
        for (name, at) in seen {
            note_position(map, &name, at, now);
        }
    }
    if now % PRESENCE_TICKS != 0 {
        return;
    }
    let active: Vec<(String, [f64; 3])> = {
        let mut activity = lock(&ACTIVITY);
        let map = activity.get_or_insert_with(HashMap::new);
        // Ушедшие из игры за это время — из памяти вон, чтобы она не росла.
        map.retain(|_, (_, moved)| now.saturating_sub(*moved) < AFK_TICKS * 4);
        map.iter()
            .filter(|(_, (_, moved))| now.saturating_sub(*moved) < AFK_TICKS)
            .map(|(name, (at, _))| (name.clone(), *at))
            .collect()
    };
    let entries: Vec<serde_json::Value> = active
        .into_iter()
        .map(|(name, at)| serde_json::json!({ "login": name, "x": at[0].floor() as i64, "z": at[2].floor() as i64 }))
        .collect();
    if !entries.is_empty() {
        super::site::post("/api/mc/map/presence", serde_json::json!({ "entries": entries }), super::site::Purpose::Presence);
    }
}

fn tick_shells(host: &mut dyn ServerHost, dimension: &str) {
    let mine: Vec<(u32, u32)> = {
        let mut all = lock(&SHELLS);
        for shell in all.iter_mut().filter(|s| s.dimension == dimension) {
            shell.ticks += 1;
        }
        all.iter().filter(|s| s.dimension == dimension).map(|s| (s.id, s.ticks)).collect()
    };
    let mut done = Vec::new();
    for (id, ticks) in mine {
        let Some(entity) = host.entity(id) else {
            done.push(id);
            continue;
        };
        let landed = entity.on_ground(&*host).unwrap_or(false);
        let speed = entity.velocity(&*host).map_or(1.0, |v| (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt());
        // На земле, упёрлось в стену (скорость упала) или летит слишком долго — рвётся сразу.
        if ticks > 2 && (landed || speed < 0.15) || ticks >= SHELL_MAX_TICKS {
            let _ = entity.set_fuse(host, 1);
            done.push(id);
        } else if let Some(pos) = entity.position(&*host) {
            super::trail(host, dimension, pos);
        }
    }
    lock(&SHELLS).retain(|s| !done.contains(&s.id));
}

fn tick_missiles(host: &mut dyn ServerHost, level: LevelRef, dimension: &str) {
    let mut arrived = Vec::new();
    // Снижающиеся ракеты: (номер, точка, цель, кто запустил) — их может встретить ПВО.
    let mut falling = Vec::new();
    // Ракеты, о которых пора предупредить тех, кто у цели: (цель, секунд до удара).
    let mut alarms = Vec::new();
    let flying: Vec<([f64; 3], [f64; 3])> = {
        let mut all = lock(&MISSILES);
        let mut points = Vec::new();
        for m in all.iter_mut().filter(|m| m.dimension == dimension) {
            m.ticks += 1;
            let now = missile_at(m, f64::from(m.ticks));
            let before = missile_at(m, f64::from(m.ticks.saturating_sub(1)));
            points.push((before, now));
            if warn_now(m.ticks, m.flight) {
                alarms.push((m.to, (m.flight - m.ticks).div_ceil(20)));
            }
            if m.ticks >= m.flight {
                arrived.push((m.to, m.by.clone()));
            } else if m.ticks * 2 >= m.flight {
                // Только вторая половина полёта: на взлёте над своей же ПВО ракету не сбить.
                falling.push((m.id, now, m.to, m.by.clone()));
            }
        }
        all.retain(|m| !(m.dimension == dimension && m.ticks >= m.flight));
        points
    };
    for (to, seconds) in alarms {
        alarm(host, level, to, seconds);
    }
    let now = *lock(&TICK);
    for (id, at, to, by) in falling {
        if !super::air_defense::intercept(host, level, dimension, at, now) {
            continue;
        }
        lock(&MISSILES).retain(|m| m.id != id);
        let _ = host.commands().run_command(&format!(
            "execute in {dimension} run forceload remove {} {}",
            ((to[0].floor() as i32) >> 4) * 16,
            ((to[1].floor() as i32) >> 4) * 16
        ));
        let line = format!("🛡 ПВО сбило ракету {by} над {} {}", at[0] as i64, at[2] as i64);
        let _ = host.commands().run_command(&format!("tellraw @a {{\"text\":\"{}\",\"color\":\"aqua\"}}", line.replace('"', "'")));
    }
    // След: огонь и дым по отрезку пути за этот тик. Частицы уходят только игрокам рядом —
    // `send_particles` сам режет по дальности, так что дальний полёт ничего не стоит.
    for (a, b) in flying {
        for step in 0..4 {
            let k = f64::from(step) / 4.0;
            let p = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
            super::rocket_trail(host, level, p);
        }
    }
    for (to, by) in arrived {
        let x = to[0];
        let z = to[1];
        let column = (x.floor() as i32, z.floor() as i32);
        let ground = host
            .surface_heights(dimension, &[column], mod_api::Heightmap::MotionBlocking)
            .ok()
            .and_then(|heights| heights.first().copied().flatten())
            .map_or(64.0, f64::from);
        let at = [x, ground + 0.5, z];
        if super::summon_charge(host, dimension, at, MISSILE_WORTH, 1, "minecraft:tnt").is_none() {
            // Чанк так и не загрузился — рвём обычным взрывом мира, чтобы ракета не пропала молча.
            let _ = level.explode(
                host,
                None,
                at,
                24.0,
                true,
                mod_api::ExplosionInteraction::Tnt,
                mod_api::ExplosionSettings::default(),
            );
        }
        let _ = host.commands().run_command(&format!(
            "execute in {dimension} run forceload remove {} {}",
            ((x.floor() as i32) >> 4) * 16,
            ((z.floor() as i32) >> 4) * 16
        ));
        let line = format!("💥 Ракета {by} упала на {} {}", x as i64, z as i64);
        let _ = host.commands().run_command(&format!("tellraw @a {{\"text\":\"{}\",\"color\":\"gold\"}}", line.replace('"', "'")));
    }
}

/// Плагину и другим модулям: есть ли у игрока что-то в полёте (для будущих правил войны).
#[allow(dead_code)]
pub(crate) fn missiles_in_flight() -> usize {
    lock(&MISSILES).len()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flight(to: [f64; 2]) -> Missile {
        let from = [0.5, 70.0, 0.5];
        let distance = ((to[0] - from[0]).powi(2) + (to[1] - from[2]).powi(2)).sqrt();
        Missile { id: 0, dimension: String::new(), from, to, ticks: 0, flight: (distance / MISSILE_SPEED).ceil() as u32, by: String::new() }
    }

    #[test]
    fn missile_starts_at_silo_and_lands_on_target() {
        let m = flight([1000.5, 0.5]);
        assert_eq!(missile_at(&m, 0.0), m.from);
        let end = missile_at(&m, f64::from(m.flight));
        assert!((end[0] - 1000.5).abs() < 1e-9 && (end[2] - 0.5).abs() < 1e-9);
        assert!((end[1] - m.from[1]).abs() < 1e-9);
    }

    #[test]
    fn arc_peaks_midway_and_respects_ceiling() {
        let near = flight([300.5, 0.5]);
        let mid = missile_at(&near, f64::from(near.flight) / 2.0);
        assert!((mid[1] - (70.0 + 300.0 * ARC)).abs() < 1.0, "{mid:?}");
        let far = flight([3900.5, 0.5]);
        let top = missile_at(&far, f64::from(far.flight) / 2.0);
        assert!(top[1] <= 70.0 + ARC_MAX + 1e-9, "{top:?}");
    }

    #[test]
    fn alarm_sounds_once_ten_seconds_before_impact() {
        let flight = 600;
        let rang: Vec<u32> = (1..=flight).filter(|&t| warn_now(t, flight)).collect();
        assert_eq!(rang, vec![flight - ALARM_TICKS]);
        // Короткий полёт — тревога сразу, на первом тике.
        let rang: Vec<u32> = (1..=60).filter(|&t| warn_now(t, 60)).collect();
        assert_eq!(rang, vec![1]);
    }

    #[test]
    fn standing_still_becomes_afk() {
        let mut map = HashMap::new();
        note_position(&mut map, "Vlad", [0.0, 64.0, 0.0], 0);
        note_position(&mut map, "Vlad", [0.3, 64.0, 0.2], AFK_TICKS);
        // Шаг на месте не сбрасывает таймер.
        assert_eq!(map["Vlad"].1, 0);
        note_position(&mut map, "Vlad", [5.0, 64.0, 0.0], AFK_TICKS + 100);
        assert_eq!(map["Vlad"].1, AFK_TICKS + 100);
    }

    #[test]
    fn long_flight_takes_tens_of_seconds() {
        // 2000 блоков — около полуминуты: у цели успевают увидеть след и услышать.
        let m = flight([2000.5, 0.5]);
        assert!((600..=700).contains(&m.flight), "{}", m.flight);
    }
}
