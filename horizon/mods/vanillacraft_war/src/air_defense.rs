//! ПВО: блок, который сбивает чужую ракету на снижении.
//!
//! Ракета на Horizon по-настоящему рвёт землю (2000 TNT), и защищаться от неё одной войной на
//! сайте нечем: удар уже оплачен и одобрен, остаётся только встретить его в небе. Установка
//! ПВО (`vanillacraft_war:air_defense`) накрывает круг `RADIUS` блоков: ракета, которая
//! снижается над ним, взрывается в воздухе, и воронки на земле нет. Одна установка — один
//! перехват за `RELOAD_TICKS`: две ракеты подряд пробивают одиночную ПВО, поэтому её ставят
//! в несколько слоёв.
//!
//! Перехват спасает только блоки. Влияние в провинции и постройки на карте сайт уже срезал,
//! когда разрешил пуск: сайт — источник правды, мод его решение не отменяет.
//!
//! Где стоят установки, мод помнит сам и хранит в файле рядом с сервером: искать блок ПВО
//! перебором вокруг каждой цели — миллионы чтений блоков. Сломанную установку список узнаёт
//! при поломке игроком, а снесённую взрывом — при первой проверке: на её месте другой блок.
use mod_api::{EntityPlaceEvent, LevelRef, OnDestroyedByPlayerEvent, ServerHost};
use std::sync::Mutex;

pub(crate) const AIR_DEFENSE_ID: &str = "vanillacraft_war:air_defense";
/// Радиус прикрытия по горизонтали.
const RADIUS: f64 = 96.0;
/// Ракета должна быть выше установки хотя бы на столько: в упор, у самой земли, не сбить.
const MIN_HEIGHT: f64 = 12.0;
/// Перезарядка одной установки — 2 минуты.
const RELOAD_TICKS: u64 = 20 * 60 * 2;
/// Файл со списком установок, в рабочей папке сервера.
const STORE: &str = "vanillacraft_war_air_defense.json";

#[derive(Clone, Debug, PartialEq)]
struct Site {
    dimension: String,
    pos: [i32; 3],
    /// Тик, с которого установка снова готова. В файл не пишется: после перезапуска все готовы.
    ready_at: u64,
}

/// `None` — файл ещё не читали.
static SITES: Mutex<Option<Vec<Site>>> = Mutex::new(None);

fn with_sites<R>(f: impl FnOnce(&mut Vec<Site>) -> R) -> R {
    let mut guard = SITES.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    f(guard.get_or_insert_with(load))
}

fn load() -> Vec<Site> {
    let Ok(text) = std::fs::read_to_string(STORE) else {
        return Vec::new();
    };
    parse(&text)
}

fn parse(text: &str) -> Vec<Site> {
    let Ok(serde_json::Value::Array(items)) = serde_json::from_str::<serde_json::Value>(text) else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| {
            let dimension = item.get("dimension")?.as_str()?.to_owned();
            let coord = |k: &str| item.get(k).and_then(|v| v.as_i64()).map(|v| v as i32);
            Some(Site { dimension, pos: [coord("x")?, coord("y")?, coord("z")?], ready_at: 0 })
        })
        .collect()
}

fn render(sites: &[Site]) -> String {
    let items: Vec<serde_json::Value> = sites
        .iter()
        .map(|s| serde_json::json!({ "dimension": s.dimension, "x": s.pos[0], "y": s.pos[1], "z": s.pos[2] }))
        .collect();
    serde_json::Value::Array(items).to_string()
}

fn save(sites: &[Site]) {
    // Не записалось (папка только для чтения) — установки работают до перезапуска, этого хватит.
    let _ = std::fs::write(STORE, render(sites));
}

/// Игрок поставил блок: если это ПВО — запоминаем.
pub(crate) fn placed(host: &mut dyn ServerHost, event: &EntityPlaceEvent) {
    if event.state.block().id(&*host) != AIR_DEFENSE_ID {
        return;
    }
    let Some(level) = event.placer.and_then(|placer| placer.level(&*host)) else {
        return;
    };
    let dimension = super::level_name(&*host, level);
    let pos = [event.pos.x, event.pos.y, event.pos.z];
    with_sites(|sites| {
        if !sites.iter().any(|s| s.dimension == dimension && s.pos == pos) {
            sites.push(Site { dimension, pos, ready_at: 0 });
            save(sites);
        }
    });
}

/// Игрок сломал установку.
pub(crate) fn broken(host: &mut dyn ServerHost, event: &OnDestroyedByPlayerEvent<'_>) {
    let Some(level) = host.player(event.player).and_then(|p| p.level(&*host)) else {
        return;
    };
    let dimension = super::level_name(&*host, level);
    forget(&dimension, event.pos);
}

fn forget(dimension: &str, pos: [i32; 3]) {
    with_sites(|sites| {
        let before = sites.len();
        sites.retain(|s| !(s.dimension == dimension && s.pos == pos));
        if sites.len() != before {
            save(sites);
        }
    });
}

/// Готовые установки, накрывающие точку `at`, — ближние первыми.
fn covering(sites: &[Site], dimension: &str, at: [f64; 3], now: u64) -> Vec<[i32; 3]> {
    let mut found: Vec<(f64, [i32; 3])> = sites
        .iter()
        .filter(|s| s.dimension == dimension && s.ready_at <= now)
        .filter_map(|s| {
            let dx = at[0] - (f64::from(s.pos[0]) + 0.5);
            let dz = at[2] - (f64::from(s.pos[2]) + 0.5);
            let d = (dx * dx + dz * dz).sqrt();
            (d <= RADIUS && at[1] - f64::from(s.pos[1]) >= MIN_HEIGHT).then_some((d, s.pos))
        })
        .collect();
    found.sort_by(|a, b| a.0.total_cmp(&b.0));
    found.into_iter().map(|(_, pos)| pos).collect()
}

/// Ракета снижается в точке `at`: есть ли кому её сбить. Если есть — сбивает и рисует перехват.
pub(crate) fn intercept(host: &mut dyn ServerHost, level: LevelRef, dimension: &str, at: [f64; 3], now: u64) -> bool {
    let candidates = with_sites(|sites| covering(sites, dimension, at, now));
    for pos in candidates {
        match super::block_at(&*host, level, pos).as_str() {
            // Чанк установки не загружен — расчёт не на месте, пробуем следующую.
            "" => continue,
            AIR_DEFENSE_ID => {
                with_sites(|sites| {
                    if let Some(site) = sites.iter_mut().find(|s| s.dimension == dimension && s.pos == pos) {
                        site.ready_at = now + RELOAD_TICKS;
                    }
                });
                show(host, level, dimension, pos, at);
                return true;
            }
            // На месте установки другой блок — её снесло взрывом.
            _ => forget(dimension, pos),
        }
    }
    false
}

/// След ракеты-перехватчика от установки до цели и вспышка в небе. Блоков не ломает:
/// `ExplosionInteraction::None` только толкает и ранит тех, кто рядом в воздухе.
fn show(host: &mut dyn ServerHost, level: LevelRef, dimension: &str, from: [i32; 3], at: [f64; 3]) {
    let start = [f64::from(from[0]) + 0.5, f64::from(from[1]) + 1.2, f64::from(from[2]) + 0.5];
    super::muzzle_flash(host, level, start);
    let length = ((at[0] - start[0]).powi(2) + (at[1] - start[1]).powi(2) + (at[2] - start[2]).powi(2)).sqrt();
    let steps = (length / 2.0).ceil().clamp(1.0, 96.0) as u32;
    for step in 0..=steps {
        let k = f64::from(step) / f64::from(steps);
        let p = [start[0] + (at[0] - start[0]) * k, start[1] + (at[1] - start[1]) * k, start[2] + (at[2] - start[2]) * k];
        super::rocket_trail(host, level, p);
    }
    super::muzzle_flash(host, level, at);
    let _ = level.explode(
        host,
        None,
        at,
        4.0,
        false,
        mod_api::ExplosionInteraction::None,
        mod_api::ExplosionSettings::default(),
    );
    let [x, y, z] = at;
    let _ = host.commands().run_command(&format!(
        "execute in {dimension} run playsound minecraft:entity.generic.explode block @a {x} {y} {z} 16 0.6"
    ));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn site(pos: [i32; 3], ready_at: u64) -> Site {
        Site { dimension: "minecraft:overworld".to_owned(), pos, ready_at }
    }

    #[test]
    fn nearest_ready_site_covers_a_falling_missile() {
        let sites = vec![site([80, 64, 0], 0), site([10, 64, 0], 0), site([5, 64, 0], 500), site([500, 64, 0], 0)];
        let at = [0.0, 140.0, 0.0];
        // Перезаряжающаяся и дальняя не в счёт, ближняя — первой.
        assert_eq!(covering(&sites, "minecraft:overworld", at, 100), vec![[10, 64, 0], [80, 64, 0]]);
        assert!(covering(&sites, "minecraft:the_nether", at, 100).is_empty());
    }

    #[test]
    fn too_low_to_intercept() {
        let sites = vec![site([0, 64, 0], 0)];
        assert!(covering(&sites, "minecraft:overworld", [0.0, 70.0, 0.0], 0).is_empty());
        assert_eq!(covering(&sites, "minecraft:overworld", [0.0, 90.0, 0.0], 0).len(), 1);
    }

    #[test]
    fn store_roundtrip_drops_reload() {
        let sites = vec![site([1, -2, 3], 999)];
        let back = parse(&render(&sites));
        assert_eq!(back, vec![site([1, -2, 3], 0)]);
        assert!(parse("не json").is_empty());
    }
}
