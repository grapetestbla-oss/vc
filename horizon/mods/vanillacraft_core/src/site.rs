//! Связь с сайтом vanillacraft.click: запросы из фонового потока, ответы забирает тик сервера.
//!
//! HTTP-ответ может ждать секунды, а тик сервера — 50 мс: тик кладёт запрос в очередь и на
//! следующих тиках разбирает готовые ответы. Адрес и токен — из окружения процесса сервера:
//! `VANILLACRAFT_SITE_URL` и `VANILLACRAFT_SERVER_TOKEN` (тот же `MC_SERVER_TOKEN`, что у плагина
//! на Paper). Без них мост выключен.
#![cfg_attr(target_arch = "wasm32", allow(dead_code, unused_imports))]

use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Mutex, OnceLock};

/// Чей это ответ и что с ним делать.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Purpose {
    /// Есть ли у ника аккаунт — до первого ввода пароля.
    Exists { player: u128 },
    Login { player: u128 },
    TwoFactor { player: u128 },
    /// Кто в каком государстве и кто с кем воюет.
    States,
    /// Убийство на войне: засчитано ли.
    Kill,
}

struct Request {
    get: bool,
    path: String,
    body: serde_json::Value,
    purpose: Purpose,
}

/// Ответ сайта: тело JSON или `None`, если сайт не ответил.
pub(crate) struct Reply {
    pub purpose: Purpose,
    pub json: Option<serde_json::Value>,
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

pub(crate) fn enabled() -> bool {
    bridge().is_some()
}

pub(crate) fn post(path: &str, body: serde_json::Value, purpose: Purpose) -> bool {
    send(false, path, body, purpose)
}

pub(crate) fn get(path: &str, purpose: Purpose) -> bool {
    send(true, path, serde_json::Value::Null, purpose)
}

fn send(get: bool, path: &str, body: serde_json::Value, purpose: Purpose) -> bool {
    let Some(bridge) = bridge() else {
        return false;
    };
    bridge.to_worker.send(Request { get, path: path.to_owned(), body, purpose }).is_ok()
}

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
        let call = if request.get {
            agent.get(&url).set("X-Server-Token", &token).call()
        } else {
            agent.post(&url).set("X-Server-Token", &token).send_json(request.body)
        };
        // Ответ с кодом ошибки тоже бывает JSON (`{"status":"error"}`): читаем и его.
        let json = match call {
            Ok(response) | Err(ureq::Error::Status(_, response)) => response.into_json::<serde_json::Value>().ok(),
            Err(_) => None,
        };
        if replies.send(Reply { purpose: request.purpose, json }).is_err() {
            return;
        }
    }
}
