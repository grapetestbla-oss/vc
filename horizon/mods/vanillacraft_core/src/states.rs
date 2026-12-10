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
    /// id государства → тег.
    tags: HashMap<String, String>,
    /// Пара id (по алфавиту) → ALLY или WAR.
    relations: HashMap<(String, String), String>,
    /// id сущности игрока → ник: удар приходит с номерами сущностей, а не с именами.
    names: HashMap<u32, String>,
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
    let mut tags = HashMap::new();
    for state in states {
        let Some(id) = state.get("id").and_then(|v| v.as_str()) else {
            continue;
        };
        if let Some(tag) = state.get("tag").and_then(|v| v.as_str()) {
            tags.insert(id.to_owned(), tag.to_owned());
        }
        for person in state.get("members").and_then(|v| v.as_array()).into_iter().flatten() {
            if let Some(login) = person.get("login").and_then(|v| v.as_str()) {
                member.insert(login.to_lowercase(), id.to_owned());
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
        c.tags = tags;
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

pub(crate) fn tag_of(name: &str) -> Option<String> {
    cache(|c| c.member.get(&name.to_lowercase()).and_then(|id| c.tags.get(id)).cloned())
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
        assert_eq!(tag_of("PETYA").as_deref(), Some("СЕВ"));
    }
}
