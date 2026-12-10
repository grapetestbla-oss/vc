//! Связь с сайтом vanillacraft.click — как у плагина на Paper: сайт считает, мод показывает.
//!
//! Запросы идут из фонового потока: HTTP-ответ сайта может ждать секунды, а тик сервера —
//! 50 мс. Тик кладёт запрос в очередь и на следующих тиках забирает готовые ответы.
//!
//! Адрес и токен — из переменных окружения процесса сервера:
//! `VANILLACRAFT_SITE_URL` (например `https://vanillacraft.click`) и `VANILLACRAFT_SERVER_TOKEN`
//! (тот же `MC_SERVER_TOKEN`, что у плагина). Без них мост выключен: одиночная игра и LAN
//! работают как раньше, ракеты летят без правил сайта.
//!
//! Что ходит на сайт:
//! - `/missile x z` — сначала `POST /api/mc/states/action` с действием `missile`: война,
//!   ракетная шахта государства, казна и перезарядка решаются там же, где для игроков на Paper.
//!   Ракета взлетает только после «да».
//! - раз в минуту — `POST /api/mc/map/presence`: кто из игроков где стоит, для влияния на карте
//!   провинций.
#![cfg_attr(target_arch = "wasm32", allow(dead_code, unused_imports))]

use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Mutex, OnceLock};

/// Что ждёт ответа: по метке тик понимает, что делать с ответом.
#[derive(Clone, Debug)]
pub(crate) enum Purpose {
    /// Сайт разрешил или запретил ракету игрока.
    Missile { player: String, dimension: String, x: i32, z: i32 },
    /// Тик влияния: ответ только в лог.
    Presence,
    /// Игрок поставил ядро постройки — регистрируем на сайте.
    Build { player: String, dimension: String, pos: [i32; 3], block: String },
    /// Игрок бьёт ядро — сайт решает, засчитать ли диверсию.
    Core { player: String, dimension: String, pos: [i32; 3], block: String },
}

struct Request {
    path: String,
    body: serde_json::Value,
    purpose: Purpose,
}

/// Ответ сайта: `ok` и текст, как у `stateAction`, или ошибка связи.
#[derive(Debug)]
pub(crate) struct Reply {
    pub purpose: Purpose,
    pub ok: bool,
    pub message: String,
}

struct Bridge {
    to_worker: Sender<Request>,
    from_worker: Mutex<Receiver<Reply>>,
}

static BRIDGE: OnceLock<Option<Bridge>> = OnceLock::new();

#[cfg(target_arch = "wasm32")]
fn bridge() -> Option<&'static Bridge> {
    None
}

#[cfg(not(target_arch = "wasm32"))]
fn bridge() -> Option<&'static Bridge> {
    BRIDGE
        .get_or_init(|| {
            let base = std::env::var("VANILLACRAFT_SITE_URL").ok().filter(|v| !v.trim().is_empty())?;
            let token = std::env::var("VANILLACRAFT_SERVER_TOKEN").ok().filter(|v| !v.trim().is_empty())?;
            let (to_worker, requests) = channel::<Request>();
            let (replies, from_worker) = channel::<Reply>();
            let base = base.trim_end_matches('/').to_owned();
            std::thread::Builder::new()
                .name("vanillacraft-site".into())
                .spawn(move || worker(base, token, requests, replies))
                .ok()?;
            Some(Bridge { to_worker, from_worker: Mutex::new(from_worker) })
        })
        .as_ref()
}

/// Включён ли мост (заданы адрес и токен).
pub(crate) fn enabled() -> bool {
    bridge().is_some()
}

/// Поставить запрос в очередь. false — моста нет, и вызывающий решает сам.
pub(crate) fn post(path: &str, body: serde_json::Value, purpose: Purpose) -> bool {
    let Some(bridge) = bridge() else {
        return false;
    };
    bridge.to_worker.send(Request { path: path.to_owned(), body, purpose }).is_ok()
}

/// Готовые ответы — забирает тик сервера.
pub(crate) fn drain() -> Vec<Reply> {
    let Some(bridge) = bridge() else {
        return Vec::new();
    };
    let receiver = bridge.from_worker.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    receiver.try_iter().collect()
}

#[cfg(not(target_arch = "wasm32"))]
fn worker(base: String, token: String, requests: Receiver<Request>, replies: Sender<Reply>) {
    let agent = ureq::AgentBuilder::new()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("VanillaCraft-Horizon/0.1")
        .build();
    for request in requests {
        let url = format!("{base}{}", request.path);
        let result = agent
            .post(&url)
            .set("X-Server-Token", &token)
            .send_json(request.body);
        let reply = match result {
            Ok(response) => match response.into_json::<serde_json::Value>() {
                Ok(json) => Reply {
                    purpose: request.purpose,
                    ok: json.get("ok").and_then(|v| v.as_bool()).unwrap_or(true),
                    // Действия государства отвечают `message`, разрушение ядра — `reason`.
                    message: json
                        .get("message")
                        .or_else(|| json.get("reason"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_owned(),
                },
                Err(_) => Reply { purpose: request.purpose, ok: false, message: "Сайт ответил непонятно".into() },
            },
            Err(ureq::Error::Status(code, _)) => Reply {
                purpose: request.purpose,
                ok: false,
                message: format!("Сайт отказал ({code})"),
            },
            Err(_) => Reply { purpose: request.purpose, ok: false, message: "Сайт не отвечает".into() },
        };
        if replies.send(reply).is_err() {
            return;
        }
    }
}
