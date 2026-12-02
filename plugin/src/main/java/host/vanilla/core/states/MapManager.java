package host.vanilla.core.states;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import host.vanilla.core.VanillaCorePlugin;
import host.vanilla.core.util.Accounts;
import host.vanilla.core.util.LocationCodec;
import host.vanilla.core.util.Messages;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextColor;
import net.kyori.adventure.text.format.TextDecoration;
import org.bukkit.Color;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.Particle;
import org.bukkit.Sound;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.entity.Display;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Player;
import org.bukkit.entity.TextDisplay;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.block.BlockPistonExtendEvent;
import org.bukkit.event.block.BlockPistonRetractEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.player.PlayerMoveEvent;
import org.bukkit.util.Transformation;
import org.joml.AxisAngle4f;
import org.joml.Vector3f;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Карта провинций в игре.
 *
 * Сайт считает влияние, владельцев и постройки; плагин делает то, что видно
 * только в мире: раз в минуту сообщает, кто из активных граждан где стоит,
 * пишет игроку, в чью провинцию он вошёл, держит голограммы над ядрами
 * построек и не даёт сломать ядро никому, кроме врага на войне.
 *
 * Постройку на карте представляет один настоящий блок — ядро. Всё остальное
 * игроки строят вокруг сами, как хотят: никаких шаблонов и вставок схем,
 * ванилла остаётся ваниллой.
 */
public final class MapManager implements Listener {

    private static final long TICK = 20L * 60;
    private static final int PROVINCE = 256;

    public record Building(String id, String stateId, String kind, String title, String name, String location, Material core) {}

    /** Тип постройки из каталога сайта — для меню: цена, описание, слово для команды. */
    public record Kind(String kind, String title, String alias, int price, Material core, String about) {}

    public record Regime(String key, String title, String alias, String about) {}

    private final VanillaCorePlugin plugin;
    private final Messages messages;

    /** «мир;x;y;z» ядра → постройка. */
    private Map<String, Building> cores = new HashMap<>();
    private List<Kind> catalog = new ArrayList<>();
    private List<Regime> regimes = new ArrayList<>();
    /** «px:pz» → id государства-владельца. */
    private Map<String, String> owners = new HashMap<>();
    /** id постройки → голограмма над ней. */
    private final Map<String, UUID> holograms = new HashMap<>();
    /** Последняя провинция игрока — чтобы писать «вы вошли» один раз, а не на каждом шаге. */
    private final Map<UUID, String> lastProvince = new HashMap<>();

    public MapManager(VanillaCorePlugin plugin, Messages messages) {
        this.plugin = plugin;
        this.messages = messages;
    }

    public void start() {
        refresh();
        plugin.getServer().getScheduler().runTaskTimer(plugin, () -> {
            reportPresence();
            refresh();
        }, TICK, TICK);
    }

    /** Верхний мир — первый мир сервера: провинции есть только там. */
    public World overworld() {
        return plugin.getServer().getWorlds().getFirst();
    }

    public static String key(Location location) {
        return location.getWorld().getName() + ";" + location.getBlockX() + ";" + location.getBlockY() + ";" + location.getBlockZ();
    }

    /** Точка ядра для сайта: целые координаты блока, тот же формат, что у столицы. */
    public static String encodeCore(Block block) {
        return LocationCodec.encode(new Location(block.getWorld(), block.getX(), block.getY(), block.getZ()));
    }

    public static String provinceKey(double x, double z) {
        return Math.floorDiv((int) Math.floor(x), PROVINCE) + ":" + Math.floorDiv((int) Math.floor(z), PROVINCE);
    }

    public List<Kind> catalog() {
        return catalog;
    }

    public List<Regime> regimes() {
        return regimes;
    }

    /** Владелец провинции под точкой: id государства или null. */
    public String ownerAt(Location location) {
        return owners.get(provinceKey(location.getX(), location.getZ()));
    }

    public List<Building> buildingsOf(String stateId, String kind) {
        List<Building> list = new ArrayList<>();
        for (Building building : cores.values()) {
            if (building.stateId().equals(stateId) && building.kind().equals(kind)) list.add(building);
        }
        return list;
    }

    // ─────────────────────────────── обмен с сайтом ───────────────────────────────

    public void refresh() {
        refresh(null);
    }

    public void refresh(Runnable after) {
        plugin.api().onMain(plugin.api().get("/api/mc/map"), response -> {
            if (response.get("_status").getAsInt() != 200 || !response.has("buildings")) return;

            Map<String, Building> next = new HashMap<>();
            JsonArray list = response.getAsJsonArray("buildings");
            for (int i = 0; i < list.size(); i++) {
                JsonObject entry = list.get(i).getAsJsonObject();
                Location at = LocationCodec.decode(entry.get("location").getAsString());
                if (at == null) continue;
                Material core = Material.matchMaterial(entry.get("core").getAsString());
                next.put(key(at), new Building(
                        entry.get("id").getAsString(),
                        entry.get("stateId").getAsString(),
                        entry.get("kind").getAsString(),
                        entry.get("title").getAsString(),
                        entry.get("name").getAsString(),
                        entry.get("location").getAsString(),
                        core == null ? Material.LODESTONE : core));
            }

            // Постройки, которых на сайте больше нет (ракета, диверсия, роспуск
            // государства), исчезают и в мире — вместе с ядром.
            for (Map.Entry<String, Building> old : cores.entrySet()) {
                if (next.containsKey(old.getKey())) continue;
                removeHologram(old.getValue().id());
                Location at = LocationCodec.decode(old.getValue().location());
                if (at != null && at.isChunkLoaded() && at.getBlock().getType() == old.getValue().core()) {
                    at.getBlock().setType(Material.AIR);
                }
                if (at != null) plugin.structures().ruin(old.getValue().kind(), at);
            }

            Map<String, String> nextOwners = new HashMap<>();
            JsonArray provinces = response.getAsJsonArray("provinces");
            for (int i = 0; i < provinces.size(); i++) {
                JsonObject province = provinces.get(i).getAsJsonObject();
                if (province.get("ownerId").isJsonNull()) continue;
                nextOwners.put(province.get("px").getAsInt() + ":" + province.get("pz").getAsInt(),
                        province.get("ownerId").getAsString());
            }

            if (response.has("catalog")) {
                List<Kind> kinds = new ArrayList<>();
                for (var element : response.getAsJsonArray("catalog")) {
                    JsonObject entry = element.getAsJsonObject();
                    Material core = Material.matchMaterial(entry.get("core").getAsString());
                    kinds.add(new Kind(entry.get("kind").getAsString(), entry.get("title").getAsString(),
                            entry.get("alias").getAsString(), entry.get("price").getAsInt(),
                            core == null ? Material.LODESTONE : core, entry.get("about").getAsString()));
                }
                catalog = kinds;
            }
            if (response.has("regimes")) {
                List<Regime> parsed = new ArrayList<>();
                for (var element : response.getAsJsonArray("regimes")) {
                    JsonObject entry = element.getAsJsonObject();
                    parsed.add(new Regime(entry.get("key").getAsString(), entry.get("title").getAsString(),
                            entry.get("alias").getAsString(), entry.get("about").getAsString()));
                }
                regimes = parsed;
            }

            cores = next;
            owners = nextOwners;
            for (Building building : cores.values()) ensureHologram(building);
            if (after != null) after.run();
        });
    }

    /**
     * Минутный тик влияния. Только активные (не AFK) граждане в верхнем мире:
     * аккаунт, оставленный у фермы на ночь, землю держать не должен.
     */
    private void reportPresence() {
        World world = overworld();
        List<Map<String, Object>> entries = new ArrayList<>();
        for (Player player : world.getPlayers()) {
            if (!plugin.auth().authenticated(player) || !plugin.activity().active(player)) continue;
            if (plugin.states().memberOf(player) == null || plugin.jail().isJailed(player)) continue;
            Location at = player.getLocation();
            entries.add(Map.of("login", Accounts.name(player), "x", at.getBlockX(), "z", at.getBlockZ()));
        }
        if (entries.isEmpty()) return;
        plugin.api().onMain(plugin.api().post("/api/mc/map/presence", Map.of("entries", entries)), response -> {
            if (response.get("_status").getAsInt() != 200 || !response.has("changes")) return;
            JsonArray changes = response.getAsJsonArray("changes");
            for (int i = 0; i < changes.size(); i++) {
                JsonObject change = changes.get(i).getAsJsonObject();
                String where = change.get("px").getAsInt() + ":" + change.get("pz").getAsInt();
                StateManager.State to = change.get("to").isJsonNull() ? null : plugin.states().byId(change.get("to").getAsString());
                StateManager.State from = change.get("from").isJsonNull() ? null : plugin.states().byId(change.get("from").getAsString());
                Component line = to == null
                        ? messages.get("map.province-lost", Map.of("province", where, "from", from == null ? "?" : from.name()))
                        : messages.get(from == null ? "map.province-taken" : "map.province-captured", Map.of(
                                "province", where,
                                "to", to.name(),
                                "from", from == null ? "" : from.name()));
                // О смене владельца узнают те, кого она касается, — а не весь сервер каждую минуту.
                for (StateManager.State state : new StateManager.State[]{to, from}) {
                    if (state == null) continue;
                    for (Player player : plugin.states().onlineMembers(state)) {
                        player.sendMessage(line);
                        player.playSound(player.getLocation(), Sound.UI_TOAST_CHALLENGE_COMPLETE, 0.5f, state == to ? 1.2f : 0.6f);
                    }
                }
            }
        });
    }

    // ─────────────────────────────── голограммы ───────────────────────────────

    private void ensureHologram(Building building) {
        UUID existing = holograms.get(building.id());
        if (existing != null) {
            Entity entity = plugin.getServer().getEntity(existing);
            if (entity != null && entity.isValid()) return;
        }
        Location at = LocationCodec.decode(building.location());
        // Голограммы непостоянные: выгрузился чанк — исчезла, загрузится —
        // поставим заново на следующем обновлении. Так они не копятся в мире
        // после рестартов и вайпов.
        if (at == null || !at.isChunkLoaded()) return;
        StateManager.State state = plugin.states().byId(building.stateId());
        TextColor color = state == null ? NamedTextColor.WHITE : state.color();
        Component text = Component.text(building.title() + (building.name().isBlank() ? "" : " «" + building.name() + "»"), color)
                .decorate(TextDecoration.BOLD)
                .append(Component.newline())
                .append(Component.text(state == null ? "" : "[" + state.tag() + "] " + state.name(), NamedTextColor.GRAY)
                        .decoration(TextDecoration.BOLD, false));
        TextDisplay display = at.getWorld().spawn(at.clone().add(0.5, 1.6, 0.5), TextDisplay.class, entity -> {
            entity.text(text);
            entity.setBillboard(Display.Billboard.CENTER);
            entity.setPersistent(false);
            entity.setShadowed(true);
            entity.setTransformation(new Transformation(new Vector3f(), new AxisAngle4f(),
                    new Vector3f(1.1f, 1.1f, 1.1f), new AxisAngle4f()));
        });
        holograms.put(building.id(), display.getUniqueId());
    }

    private void removeHologram(String buildingId) {
        UUID id = holograms.remove(buildingId);
        if (id == null) return;
        Entity entity = plugin.getServer().getEntity(id);
        if (entity != null) entity.remove();
    }

    public void shutdown() {
        for (String id : new ArrayList<>(holograms.keySet())) removeHologram(id);
    }

    // ─────────────────────────────── действия ───────────────────────────────

    /**
     * Ядро ставится там, где стоял игрок, — после ответа сайта и по свежей
     * карте: какой блок у какой постройки, решает сайт.
     */
    public void placeCore(Block block) {
        refresh(() -> {
            Building building = cores.get(key(block.getLocation()));
            if (building == null) return;
            block.setType(building.core());
            block.getWorld().spawnParticle(Particle.HAPPY_VILLAGER, block.getLocation().add(0.5, 1, 0.5), 30, 0.6, 0.6, 0.6);
            block.getWorld().playSound(block.getLocation(), Sound.BLOCK_ANVIL_USE, 0.8f, 1.1f);
        });
    }

    /**
     * Ракета в игре — зрелище, а не взрыв: блоки не ломаются, урона нет. След
     * падает с неба несколько секунд, чтобы враг успел увидеть и услышать.
     */
    public void missileStrike(int x, int z) {
        World world = overworld();
        int ground = world.getHighestBlockYAt(x, z) + 1;
        Location target = new Location(world, x + 0.5, ground, z + 0.5);
        for (Player player : world.getPlayers()) {
            if (player.getLocation().distanceSquared(target) < 200 * 200) {
                player.playSound(target, Sound.ENTITY_WITHER_SPAWN, 1.5f, 1.6f);
            }
        }
        for (int step = 0; step <= 40; step++) {
            final int tick = step;
            plugin.getServer().getScheduler().runTaskLater(plugin, () -> {
                if (!target.isChunkLoaded()) return;
                double height = 60 - tick * 1.5;
                Location head = target.clone().add(0, height, 0);
                world.spawnParticle(Particle.FLAME, head, 12, 0.15, 0.4, 0.15, 0.01);
                world.spawnParticle(Particle.LARGE_SMOKE, head.clone().add(0, 1.5, 0), 8, 0.2, 0.6, 0.2, 0.01);
                if (tick == 40) {
                    world.spawnParticle(Particle.EXPLOSION_EMITTER, target, 6, 3, 1, 3);
                    world.spawnParticle(Particle.DUST, target, 200, 6, 2, 6, new Particle.DustOptions(Color.fromRGB(255, 90, 40), 2.5f));
                    world.playSound(target, Sound.ENTITY_GENERIC_EXPLODE, 4f, 0.6f);
                    world.playSound(target, Sound.ENTITY_LIGHTNING_BOLT_THUNDER, 3f, 0.8f);
                    refresh();
                }
            }, step);
        }
    }

    // ─────────────────────────────── события ───────────────────────────────

    /** Вошёл в другую провинцию — строка над хотбаром: чья земля, как в стратегии. */
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onMove(PlayerMoveEvent event) {
        if (event.getFrom().getBlockX() >> 4 == event.getTo().getBlockX() >> 4
                && event.getFrom().getBlockZ() >> 4 == event.getTo().getBlockZ() >> 4) {
            return; // провинция меняется только на границе чанка — дешёвая отсечка
        }
        Player player = event.getPlayer();
        if (!event.getTo().getWorld().equals(overworld())) return;
        String province = provinceKey(event.getTo().getX(), event.getTo().getZ());
        String ownerId = owners.get(province);
        String marker = province + "|" + ownerId;
        String previous = lastProvince.put(player.getUniqueId(), marker);
        if (previous == null || previous.endsWith("|" + ownerId)) return; // хозяин тот же — молчим
        StateManager.State owner = ownerId == null ? null : plugin.states().byId(ownerId);
        player.sendActionBar(owner == null
                ? Component.text("Ничья земля · " + province, NamedTextColor.GRAY)
                : Component.text("[" + owner.tag() + "] " + owner.name(), owner.color())
                        .append(Component.text(" · провинция " + province, NamedTextColor.GRAY)));
    }

    /**
     * Ядро ломает только враг на войне — это диверсия, и она идёт через сайт:
     * блок исчезает лишь после того, как сайт засчитал разрушение. Свои и
     * нейтралы ядро не сломают, хотя всё вокруг него — обычные блоки без
     * привата.
     */
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onBreak(BlockBreakEvent event) {
        Building building = cores.get(key(event.getBlock().getLocation()));
        if (building == null) return;
        event.setCancelled(true);
        Player player = event.getPlayer();
        StateManager.Member member = plugin.states().memberOf(player);
        StateManager.State owner = plugin.states().byId(building.stateId());
        boolean war = member != null && owner != null && "WAR".equals(plugin.states().relation(member.state(), owner));
        if (!war) {
            player.sendMessage(messages.get("map.core-protected", Map.of("title", building.title().toLowerCase())));
            return;
        }
        Block block = event.getBlock();
        plugin.api().onMain(plugin.api().post("/api/mc/map/core", Map.of(
                "login", Accounts.name(player),
                "location", building.location())), response -> {
            if (response.get("_status").getAsInt() != 200 || !response.has("ok") || !response.get("ok").getAsBoolean()) {
                if (player.isOnline()) player.sendMessage(messages.get("map.core-protected", Map.of("title", building.title().toLowerCase())));
                return;
            }
            block.setType(Material.AIR);
            block.getWorld().spawnParticle(Particle.EXPLOSION, block.getLocation().add(0.5, 0.5, 0.5), 3);
            block.getWorld().playSound(block.getLocation(), Sound.ENTITY_GENERIC_EXPLODE, 1f, 1.2f);
            Component line = messages.get("map.sabotage", Map.of(
                    "player", player.getName(),
                    "title", building.title().toLowerCase(),
                    "state", owner.name()));
            for (Player online : plugin.getServer().getOnlinePlayers()) online.sendMessage(line);
            refresh();
        });
    }

    /** Взрывы и поршни ядро не трогают: диверсия — только руками и только на войне. */
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onEntityExplode(EntityExplodeEvent event) {
        event.blockList().removeIf(block -> cores.containsKey(key(block.getLocation())));
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onBlockExplode(BlockExplodeEvent event) {
        event.blockList().removeIf(block -> cores.containsKey(key(block.getLocation())));
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onPistonExtend(BlockPistonExtendEvent event) {
        if (event.getBlocks().stream().anyMatch(block -> cores.containsKey(key(block.getLocation())))) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onPistonRetract(BlockPistonRetractEvent event) {
        if (event.getBlocks().stream().anyMatch(block -> cores.containsKey(key(block.getLocation())))) event.setCancelled(true);
    }

    public void forget(Player player) {
        lastProvince.remove(player.getUniqueId());
    }
}
