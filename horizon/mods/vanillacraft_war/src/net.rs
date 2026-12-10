//! Взрывы по сети: сервер → клиенты.
//!
//! В Realistic TNT серверная и клиентская части делили один список взрывов в памяти процесса.
//! Это работает в одиночной игре и у хоста LAN, а у игроков на выделенном сервере клиент не
//! видел ни огненного шара, ни гриба, ни ударной волны. Здесь сервер шлёт каждый взрыв всем
//! игрокам его измерения по каналу `vanillacraft_war:blast`, а клиент держит свой список
//! (`shown`) и рисует, трясёт камеру и играет звук только по нему.
//!
//! В одиночной игре взрыв приходит тем же каналом через встроенное соединение, так что путь один
//! для всех режимов и дублей нет: серверный список клиент не читает вовсе.
use mod_api::{IPayloadContext, PayloadCodec, PayloadId, Registrar, ServerHost, ToClient};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

/// Взрыв, как его видит клиент. Тот же id приходит снова, когда к взрыву присоединяется соседний:
/// клиент обновляет размер, а не заводит второй.
#[derive(Clone, Debug, PartialEq, PayloadCodec)]
pub(crate) struct BlastMsg {
    pub id: i64,
    pub dimension: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    /// Высота земли под ним, если он у земли.
    pub ground: Option<f64>,
    pub size: f32,
    pub yield_tnt: f32,
    pub seed: f32,
}

/// Взрыв в клиентском списке.
pub(crate) struct ShownBlast {
    pub id: i64,
    pub dimension: String,
    pub center: [f64; 3],
    pub ground: Option<f64>,
    pub born: Instant,
    pub size: f32,
    pub yield_tnt: f32,
    pub seed: f32,
    /// Звук уже поставлен в очередь.
    pub heard: bool,
    /// Ударная волна уже толкнула игрока этого окна.
    pub pushed: bool,
}

impl ShownBlast {
    /// Откуда шейдер рисует его: земля под ним или точка под огненным шаром в воздухе.
    pub fn origin(&self) -> [f64; 3] {
        let y = self.ground.unwrap_or(self.center[1] - f64::from(self.size) * 0.45);
        [self.center[0], y, self.center[2]]
    }
}

/// Сколько взрывов клиент помнит; старший уходит первым.
const MAX_SHOWN: usize = 24;
/// Сколько живёт запись о взрыве у клиента, секунд: дольше всё равно ничего не рисуется.
const SHOWN_SECS: f32 = 120.0;

static SHOWN: Mutex<Vec<ShownBlast>> = Mutex::new(Vec::new());
static TO_CLIENT: OnceLock<ToClient<BlastMsg>> = OnceLock::new();

pub(crate) fn shown() -> std::sync::MutexGuard<'static, Vec<ShownBlast>> {
    SHOWN.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Объявление канала. Вызывается из `Hooks::register`.
pub(crate) fn register(registrar: &mut dyn Registrar) {
    let mut payloads = registrar.payload_handlers();
    let mut view = payloads.registrar("1");
    let token = view.play_to_client_typed::<BlastMsg>(
        PayloadId("vanillacraft_war:blast".into()),
        |message, _cx: &mut dyn IPayloadContext| {
            receive(message);
            Ok(())
        },
    );
    let _ = TO_CLIENT.set(token);
}

fn receive(message: BlastMsg) {
    let mut all = shown();
    // Старые записи уходят сами: клиент мог пропустить конец взрыва (сменил измерение, вышел).
    all.retain(|b| b.born.elapsed().as_secs_f32() < SHOWN_SECS);
    if let Some(known) = all.iter_mut().find(|b| b.id == message.id && b.dimension == message.dimension) {
        known.size = message.size;
        known.yield_tnt = message.yield_tnt;
        return;
    }
    if all.len() >= MAX_SHOWN {
        all.remove(0);
    }
    all.push(ShownBlast {
        id: message.id,
        dimension: message.dimension,
        center: [message.x, message.y, message.z],
        ground: message.ground,
        born: Instant::now(),
        size: message.size,
        yield_tnt: message.yield_tnt,
        seed: message.seed,
        heard: false,
        pushed: false,
    });
}

/// Разослать взрыв всем игрокам его измерения. Дальность не режем: гриб большого взрыва виден
/// за сотни блоков, а игроков в измерении десятки, не тысячи.
pub(crate) fn broadcast(host: &mut dyn ServerHost, message: &BlastMsg) {
    let Some(token) = TO_CLIENT.get() else {
        return;
    };
    let Some(level) = host.level(&message.dimension) else {
        return;
    };
    let Some(players) = level.online_players(&*host) else {
        return;
    };
    for player in players {
        // Отказ одному игроку (старый клиент, закрытое соединение) не мешает остальным.
        let _ = token.send(host, player, message);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blast_message_survives_the_wire() {
        let message = BlastMsg {
            id: 42,
            dimension: "minecraft:overworld".into(),
            x: 10.5,
            y: 64.0,
            z: -3.25,
            ground: Some(63.0),
            size: 12.0,
            yield_tnt: 2000.0,
            seed: 0.37,
        };
        let body = mod_api::encode_payload(&message, mod_api::PAYLOAD_DECODE_BUDGET).unwrap();
        assert_eq!(mod_api::decode_payload::<BlastMsg>(&body), Ok(message));
    }

    #[test]
    fn same_blast_grows_instead_of_doubling() {
        shown().clear();
        let mut message = BlastMsg {
            id: 7,
            dimension: "minecraft:overworld".into(),
            x: 0.0,
            y: 64.0,
            z: 0.0,
            ground: None,
            size: 5.0,
            yield_tnt: 1.0,
            seed: 0.5,
        };
        receive(message.clone());
        message.size = 20.0;
        message.yield_tnt = 100.0;
        receive(message);
        let all = shown();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].size, 20.0);
    }
}
