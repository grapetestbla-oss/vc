//! Государства в бою — как `StateManager` плагина на Paper.
//!
//! Кто в каком государстве и кто с кем воюет, мод держит в памяти и обновляет раз в минуту
//! (`GET /api/mc/states`): удар по союзнику надо отменить в том же тике, спрашивать сайт на
//! каждый взмах меча немыслимо. Сограждане и союзники друг друга не ранят — ни мечом, ни
//! стрелой. Убийство врага на войне уходит на сайт (`/api/mc/states/kill`), и, если оно
//! засчитано, его видит весь сервер.
use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Default)]
struct Cache {
    /// Ник в нижнем регистре → id государства.
    member: HashMap<String, String>,
    /// id государства → тег, цвет и столица.
    badges: HashMap<String, Badge>,
    /// Ник в нижнем регистре → роль (RULER, MINISTER, CITIZEN).
    roles: HashMap<String, String>,
    /// Пара id (по алфавиту) → ALLY или WAR.
    relations: HashMap<(String, String), String>,
    /// id сущности игрока → ник: удар приходит с номерами сущностей, а не с именами.
    names: HashMap<u32, String>,
}

/// Что о государстве нужно в игре: тег в чате, его цвет и точка столицы.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Badge {
    pub tag: String,
    pub name: String,
    /// `#RRGGBB`, как его хранит сайт.
    pub color: String,
    /// Столица в формате плагина: `world;x;y;z;yaw;pitch`.
    pub capital: Option<String>,
}

static CACHE: Mutex<Option<Cache>> = Mutex::new(None);

fn cache<R>(f: impl FnOnce(&mut Cache) -> R) -> R {
    let mut guard = CACHE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    f(guard.get_or_insert_with(Cache::default))
}

fn pair(a: &str, b: &str) -> (String, String) {
    if a < b { (a.to_owned(), b.to_owned()) } else { (b.to_owned(), a.to_owned()) }
}

/// Разбор ответа `/api/mc/states` (тот же, что у плагина).
pub(crate) fn apply(json: &serde_json::Value) {
    let Some(states) = json.get("states").and_then(|v| v.as_array()) else {
        return;
    };
    let mut member = HashMap::new();
    let mut badges = HashMap::new();
    let mut roles = HashMap::new();
    for state in states {
        let Some(id) = state.get("id").and_then(|v| v.as_str()) else {
            continue;
        };
        if let Some(tag) = state.get("tag").and_then(|v| v.as_str()) {
            let color = state
                .get("color")
                .and_then(|v| v.as_str())
                .filter(|c| c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit()))
                // Как у плагина: без цвета государство в чате голубое.
                .unwrap_or("#55FFFF")
                .to_owned();
            let capital = state.get("capital").and_then(|v| v.as_str()).filter(|c| !c.is_empty()).map(str::to_owned);
            let name = state.get("name").and_then(|v| v.as_str()).unwrap_or(tag).to_owned();
            badges.insert(id.to_owned(), Badge { tag: tag.to_owned(), name, color, capital });
        }
        for person in state.get("members").and_then(|v| v.as_array()).into_iter().flatten() {
            if let Some(login) = person.get("login").and_then(|v| v.as_str()) {
                member.insert(login.to_lowercase(), id.to_owned());
                let role = person.get("role").and_then(|v| v.as_str()).unwrap_or("CITIZEN");
                roles.insert(login.to_lowercase(), role.to_owned());
            }
        }
    }
    let mut relations = HashMap::new();
    for link in json.get("relations").and_then(|v| v.as_array()).into_iter().flatten() {
        let (Some(a), Some(b), Some(kind)) = (
            link.get("a").and_then(|v| v.as_str()),
            link.get("b").and_then(|v| v.as_str()),
            link.get("kind").and_then(|v| v.as_str()),
        ) else {
            continue;
        };
        relations.insert(pair(a, b), kind.to_owned());
    }
    cache(|c| {
        c.member = member;
        c.badges = badges;
        c.roles = roles;
        c.relations = relations;
    });
}

pub(crate) fn remember_names(names: HashMap<u32, String>) {
    cache(|c| c.names = names);
}

/// Отношение двух игроков: Some("SAME"), Some("ALLY"), Some("WAR") или None.
pub(crate) fn relation(a: &str, b: &str) -> Option<String> {
    cache(|c| {
        let sa = c.member.get(&a.to_lowercase())?;
        let sb = c.member.get(&b.to_lowercase())?;
        if sa == sb {
            return Some("SAME".to_owned());
        }
        c.relations.get(&pair(sa, sb)).cloned()
    })
}

pub(crate) fn name_of(entity: u32) -> Option<String> {
    cache(|c| c.names.get(&entity).cloned())
}

pub(crate) fn badge_of(name: &str) -> Option<Badge> {
    cache(|c| c.member.get(&name.to_lowercase()).and_then(|id| c.badges.get(id)).cloned())
}

/// Сводка для `/state`: роль игрока и отношения его государства — (война?, государство).
pub(crate) fn summary(name: &str) -> Option<(String, Vec<(bool, Badge)>)> {
    cache(|c| {
        let key = name.to_lowercase();
        let mine = c.member.get(&key)?;
        let role = c.roles.get(&key).cloned().unwrap_or_else(|| "CITIZEN".to_owned());
        let mut relations: Vec<(bool, Badge)> = c
            .relations
            .iter()
            .filter_map(|((a, b), kind)| {
                let other = if a == mine { b } else if b == mine { a } else { return None };
                Some((kind == "WAR", c.badges.get(other)?.clone()))
            })
            .collect();
        // Войны первыми — это то, ради чего смотрят сводку.
        relations.sort_by(|x, y| y.0.cmp(&x.0).then_with(|| x.1.tag.cmp(&y.1.tag)));
        Some((role, relations))
    })
}

/// Столица из строки плагина `world;x;y;z;yaw;pitch` → измерение и точка.
/// Мир плагина `world` у Horizon называется `minecraft:overworld`.
pub(crate) fn capital_point(location: &str) -> Option<(String, [f64; 3])> {
    let mut parts = location.split(';');
    let world = parts.next()?;
    let mut xyz = [0.0; 3];
    for v in &mut xyz {
        *v = parts.next()?.trim().parse().ok()?;
    }
    let dimension = match world {
        "world" => "minecraft:overworld",
        "world_nether" => "minecraft:the_nether",
        "world_the_end" => "minecraft:the_end",
        other if other.contains(':') => other,
        _ => return None,
    };
    Some((dimension.to_owned(), xyz))
}

/// Удар игрока по игроку: отменять ли.
pub(crate) fn friendly(attacker: &str, victim: &str) -> bool {
    matches!(relation(attacker, victim).as_deref(), Some("SAME") | Some("ALLY"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allies_and_citizens_are_friendly_enemies_are_not() {
        apply(&serde_json::json!({
            "states": [
                { "id": "n", "tag": "СЕВ", "members": [{ "login": "Vlad" }, { "login": "Petya" }] },
                { "id": "s", "tag": "ЮГ", "members": [{ "login": "Oleg" }] },
                { "id": "e", "tag": "ВОС", "members": [{ "login": "Katya" }] }
            ],
            "relations": [ { "a": "n", "b": "s", "kind": "ALLY" }, { "a": "e", "b": "n", "kind": "WAR" } ]
        }));
        assert!(friendly("vlad", "Petya"));
        assert!(friendly("Oleg", "Vlad"));
        assert!(!friendly("Katya", "Vlad"));
        assert_eq!(relation("Katya", "Petya").as_deref(), Some("WAR"));
        assert!(!friendly("Stranger", "Vlad"));
        assert_eq!(badge_of("PETYA").map(|b| b.tag).as_deref(), Some("СЕВ"));
        let (role, relations) = summary("Vlad").unwrap();
        assert_eq!(role, "CITIZEN");
        let tags: Vec<(bool, String)> = relations.into_iter().map(|(war, b)| (war, b.tag)).collect();
        assert_eq!(tags, vec![(true, "ВОС".to_owned()), (false, "ЮГ".to_owned())]);
        assert!(summary("Stranger").is_none());
        // Цвета нет в ответе — голубой по умолчанию, как у плагина.
        assert_eq!(badge_of("Oleg").map(|b| b.color).as_deref(), Some("#55FFFF"));
    }

    #[test]
    fn capital_is_read_from_plugin_location() {
        assert_eq!(
            capital_point("world;10.5;64.0;-20.5;90.0;0.0"),
            Some(("minecraft:overworld".to_owned(), [10.5, 64.0, -20.5]))
        );
        assert_eq!(capital_point("world_nether;1;2;3;0;0").map(|c| c.0).as_deref(), Some("minecraft:the_nether"));
        assert_eq!(capital_point("world;oops"), None);
        assert_eq!(capital_point("mars;1;2;3"), None);
    }
}
