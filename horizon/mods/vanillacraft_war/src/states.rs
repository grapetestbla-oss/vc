//! Постройки государств: игрок строит сам, ядро ставит в готовое здание.
//!
//! На Paper плагин сам выстраивал здание по шаблону. Здесь — наоборот: город, шахту, порт игроки
//! строят своими руками, как хотят, а в готовое здание ставят **ядро** — блок постройки. Сайт
//! регистрирует постройку в провинции (`stateAction` → `build`: своя провинция, казна, строй),
//! и с этого момента она даёт то же, что на Paper: влияние, урожай, телепорт, ракеты.
//!
//! Ядро ломает только враг владельца во время войны: удар отменяется, сайт решает
//! (`/api/mc/map/core`), блок исчезает после «да». Без сайта (одиночная игра) ядра — просто
//! блоки.
use mod_api::{EntityPlaceEvent, Flow, OnDestroyedByPlayerEvent, ServerHost, Text};

/// Ядро → тип постройки на сайте. Ракетная шахта — та же, из которой летят ракеты.
pub(crate) const CORES: [(&str, &str); 6] = [
    ("vanillacraft_war:city_core", "CITY"),
    ("vanillacraft_war:outpost_core", "OUTPOST"),
    ("vanillacraft_war:mine_core", "MINE"),
    ("vanillacraft_war:farm_core", "FARM"),
    ("vanillacraft_war:port_core", "PORT"),
    (super::artillery::SILO_ID, "SILO"),
];

pub(crate) fn kind_of(block: &str) -> Option<&'static str> {
    CORES.iter().find(|(id, _)| *id == block).map(|(_, kind)| *kind)
}

/// Точка ядра в формате сайта (`LocationCodec` плагина): `мир;x;y;z;yaw;pitch`. Верхний мир на
/// сайте зовётся `world`, как у Paper, — иначе карта провинций его не узнает.
pub(crate) fn location(dimension: &str, pos: [i32; 3]) -> String {
    let world = match dimension {
        "minecraft:overworld" => "world",
        "minecraft:the_nether" => "world_nether",
        "minecraft:the_end" => "world_the_end",
        other => other,
    };
    format!("{world};{}.0;{}.0;{}.0;0.0;0.0", pos[0], pos[1], pos[2])
}

/// Игрок поставил ядро — спрашиваем сайт. Блок уже стоит; при отказе его уберём и вернём ядро.
pub(crate) fn placed(host: &mut dyn ServerHost, event: &mut EntityPlaceEvent) -> Flow {
    if !super::site::enabled() {
        return Flow::Continue;
    }
    let block = event.state.block().id(&*host);
    let Some(kind) = kind_of(&block) else {
        return Flow::Continue;
    };
    let Some(placer) = event.placer else {
        return Flow::Continue;
    };
    let Some(name) = placer.name(&*host) else {
        return Flow::Continue;
    };
    let Some(level) = placer.level(&*host) else {
        return Flow::Continue;
    };
    let dimension = super::level_name(&*host, level);
    if dimension != "minecraft:overworld" {
        // Провинции есть только в верхнем мире: в аду ядро не ставится вовсе.
        tell_named(host, &name, "Постройки государства ставят только в верхнем мире.");
        return Flow::Cancel;
    }
    let pos = [event.pos.x, event.pos.y, event.pos.z];
    let body = serde_json::json!({
        "login": name,
        "action": "build",
        "args": { "kind": kind, "location": location(&dimension, pos), "name": "" },
    });
    let purpose = super::site::Purpose::Build { player: name, dimension, pos, block };
    super::site::post("/api/mc/states/action", body, purpose);
    Flow::Continue
}

/// Удар по ядру: только через сайт.
pub(crate) fn broken(host: &mut dyn ServerHost, event: &mut OnDestroyedByPlayerEvent<'_>) -> Option<bool> {
    if !super::site::enabled() {
        return None;
    }
    let player = host.player(event.player)?;
    let name = player.name(&*host)?;
    let level = player.level(&*host)?;
    let dimension = super::level_name(&*host, level);
    let block = event.state.block().id(&*host);
    kind_of(&block)?;
    let body = serde_json::json!({ "login": name, "location": location(&dimension, event.pos) });
    let purpose = super::site::Purpose::Core { player: name, dimension, pos: event.pos, block };
    super::site::post("/api/mc/map/core", body, purpose);
    // Блок остаётся, пока сайт не скажет «можно»: подделать запрос проще, чем удар киркой.
    Some(false)
}

/// Ответ сайта на постройку.
pub(crate) fn on_build_reply(host: &mut dyn ServerHost, player: &str, dimension: &str, pos: [i32; 3], block: &str, ok: bool, message: &str) {
    if ok {
        let text = if message.is_empty() { "Постройка зарегистрирована.".to_owned() } else { message.to_owned() };
        tell_named(host, player, &format!("🏛 {text}"));
        return;
    }
    // Отказ: ядро убираем и возвращаем в инвентарь, чтобы оно не стояло «мёртвым» блоком.
    if let (Some(level), Some(air)) = (host.level(dimension), super::state_of(&*host, "minecraft:air"))
        && super::block_at(&*host, level, pos) == block
    {
        super::set_block_pub(host, level, pos, air);
        let _ = host.commands().run_command(&format!("give {player} {block} 1"));
    }
    let text = if message.is_empty() { "Сайт не разрешил постройку." } else { message };
    tell_named(host, player, text);
}

/// Ответ сайта на удар по ядру.
pub(crate) fn on_core_reply(host: &mut dyn ServerHost, player: &str, dimension: &str, pos: [i32; 3], block: &str, ok: bool, reason: &str) {
    if !ok {
        let text = match reason {
            "not_at_war" => "Ядро ломают только во время войны с его владельцем.",
            "not_enemy" => "Это ядро не вражеское — сломать его нельзя.",
            "not_found" => "Сайт не знает этой постройки.",
            _ => "Ядро сломать не вышло.",
        };
        tell_named(host, player, text);
        return;
    }
    let Some(level) = host.level(dimension) else {
        return;
    };
    if let Some(air) = super::state_of(&*host, "minecraft:air")
        && super::block_at(&*host, level, pos) == block
    {
        super::set_block_pub(host, level, pos, air);
    }
    let at = [f64::from(pos[0]) + 0.5, f64::from(pos[1]) + 0.5, f64::from(pos[2]) + 0.5];
    super::muzzle_flash(host, level, at);
    let line = format!("💥 {player} разрушил вражескую постройку");
    let _ = host
        .commands()
        .run_command(&format!("tellraw @a {{\"text\":\"{}\",\"color\":\"red\"}}", line.replace('"', "'")));
}

fn tell_named(host: &mut dyn ServerHost, name: &str, line: &str) {
    for level_name in ["minecraft:overworld", "minecraft:the_nether", "minecraft:the_end"] {
        let Some(level) = host.level(level_name) else {
            continue;
        };
        for player in level.online_players(&*host).unwrap_or_default() {
            if player.name(&*host).as_deref() == Some(name) {
                let _ = player.tell(host, Text::literal(line.to_owned()));
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn location_matches_the_plugin_format() {
        assert_eq!(location("minecraft:overworld", [100, 64, -20]), "world;100.0;64.0;-20.0;0.0;0.0");
    }

    #[test]
    fn every_core_has_a_site_kind() {
        let kinds: Vec<&str> = CORES.iter().map(|(_, k)| *k).collect();
        assert_eq!(kinds, ["CITY", "OUTPOST", "MINE", "FARM", "PORT", "SILO"]);
        assert_eq!(kind_of(super::super::artillery::SILO_ID), Some("SILO"));
        assert_eq!(kind_of("minecraft:stone"), None);
    }
}
