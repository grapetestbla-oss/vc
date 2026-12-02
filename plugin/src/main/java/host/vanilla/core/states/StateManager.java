package host.vanilla.core.states;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import host.vanilla.core.VanillaCorePlugin;
import host.vanilla.core.util.Accounts;
import host.vanilla.core.util.Messages;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextColor;
import org.bukkit.entity.Player;
import org.bukkit.entity.Projectile;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.PlayerDeathEvent;

import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Государства в игре: метка в чате, защита своих от урона, военный счёт.
 *
 * Кто в каком государстве и кто с кем воюет, плагин держит в памяти и
 * обновляет раз в минуту и после каждой команды /state: удар по союзнику надо
 * отменить в том же тике, спрашивать сайт на каждый удар немыслимо. Решения —
 * основать, принять, объявить войну — принимает сайт.
 */
public final class StateManager implements Listener {

    private static final long REFRESH_TICKS = 20L * 60;

    public record State(String id, String tag, String name, TextColor color, String capital) {}

    public record Member(State state, String role) {}

    private final VanillaCorePlugin plugin;
    private final Messages messages;

    /** Ник в нижнем регистре → членство. */
    private Map<String, Member> members = new HashMap<>();
    private Map<String, State> states = new HashMap<>();
    /** «idA|idB» (по алфавиту) → ALLY или WAR. */
    private Map<String, String> relations = new HashMap<>();
    /** Чтобы не засыпать игрока «это ваш союзник» на каждом взмахе меча. */
    private final Map<UUID, Long> warned = new HashMap<>();

    public StateManager(VanillaCorePlugin plugin, Messages messages) {
        this.plugin = plugin;
        this.messages = messages;
    }

    public void start() {
        refresh();
        plugin.getServer().getScheduler().runTaskTimer(plugin, this::refresh, REFRESH_TICKS, REFRESH_TICKS);
    }

    public void refresh() {
        plugin.api().onMain(plugin.api().get("/api/mc/states"), response -> {
            if (response.get("_status").getAsInt() != 200 || !response.has("states")) return;

            Map<String, State> nextStates = new HashMap<>();
            Map<String, Member> nextMembers = new HashMap<>();
            JsonArray list = response.getAsJsonArray("states");
            for (int i = 0; i < list.size(); i++) {
                JsonObject entry = list.get(i).getAsJsonObject();
                TextColor color = TextColor.fromHexString(entry.get("color").getAsString());
                State state = new State(
                        entry.get("id").getAsString(),
                        entry.get("tag").getAsString(),
                        entry.get("name").getAsString(),
                        color == null ? NamedTextColor.AQUA : color,
                        entry.get("capital").isJsonNull() ? null : entry.get("capital").getAsString());
                nextStates.put(state.id(), state);
                JsonArray people = entry.getAsJsonArray("members");
                for (int m = 0; m < people.size(); m++) {
                    JsonObject person = people.get(m).getAsJsonObject();
                    nextMembers.put(person.get("login").getAsString().toLowerCase(Locale.ROOT),
                            new Member(state, person.get("role").getAsString()));
                }
            }

            Map<String, String> nextRelations = new HashMap<>();
            JsonArray links = response.getAsJsonArray("relations");
            for (int i = 0; i < links.size(); i++) {
                JsonObject link = links.get(i).getAsJsonObject();
                nextRelations.put(key(link.get("a").getAsString(), link.get("b").getAsString()),
                        link.get("kind").getAsString());
            }

            states = nextStates;
            members = nextMembers;
            relations = nextRelations;
            // Метка в чате могла смениться: вступил, изгнан, новый цвет.
            for (Player player : plugin.getServer().getOnlinePlayers()) {
                if (plugin.auth().authenticated(player)) plugin.refreshDisplayName(player);
            }
        });
    }

    private static String key(String a, String b) {
        return a.compareTo(b) < 0 ? a + "|" + b : b + "|" + a;
    }

    public Member memberOf(Player player) {
        return members.get(Accounts.name(player).toLowerCase(Locale.ROOT));
    }

    public java.util.Collection<State> all() {
        return states.values();
    }

    public State byId(String id) {
        return states.get(id);
    }

    public State byTag(String tag) {
        for (State state : states.values()) {
            if (state.tag().equalsIgnoreCase(tag)) return state;
        }
        return null;
    }

    /** «[ТЕГ] » цветом государства — перед меткой ранга и ником. */
    public Component tagFor(Player player) {
        Member member = memberOf(player);
        if (member == null) return Component.empty();
        return Component.text("[" + member.state().tag() + "] ", member.state().color());
    }

    /** Отношение двух государств: ALLY, WAR или null. */
    public String relation(State a, State b) {
        return relations.get(key(a.id(), b.id()));
    }

    /** Список отношений своего государства для /state. */
    public List<Map.Entry<State, String>> relationsOf(State state) {
        return relations.entrySet().stream()
                .filter(entry -> entry.getKey().startsWith(state.id() + "|") || entry.getKey().endsWith("|" + state.id()))
                .map(entry -> {
                    String[] ids = entry.getKey().split("\\|");
                    State other = states.get(ids[0].equals(state.id()) ? ids[1] : ids[0]);
                    return Map.entry(other, entry.getValue());
                })
                .filter(entry -> entry.getKey() != null)
                .toList();
    }

    public List<Player> onlineMembers(State state) {
        return plugin.getServer().getOnlinePlayers().stream()
                .filter(player -> {
                    Member member = memberOf(player);
                    return member != null && member.state().id().equals(state.id());
                })
                .map(player -> (Player) player)
                .toList();
    }

    // ─────────────────────────────── события ───────────────────────────────

    /**
     * Свои и союзники друг друга не ранят. Это не приват — землю это не
     * защищает, — а то, ради чего вступают в государство: рядом с тобой те, кто
     * не ударит в спину.
     */
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onDamage(EntityDamageByEntityEvent event) {
        if (!(event.getEntity() instanceof Player victim)) return;
        Player attacker = null;
        if (event.getDamager() instanceof Player player) attacker = player;
        else if (event.getDamager() instanceof Projectile projectile && projectile.getShooter() instanceof Player shooter) {
            attacker = shooter;
        }
        if (attacker == null || attacker.equals(victim)) return;

        Member a = memberOf(attacker);
        Member b = memberOf(victim);
        if (a == null || b == null) return;
        boolean same = a.state().id().equals(b.state().id());
        if (!same && !"ALLY".equals(relation(a.state(), b.state()))) return;

        event.setCancelled(true);
        long now = System.currentTimeMillis();
        Long last = warned.get(attacker.getUniqueId());
        if (last == null || now - last > 5000) {
            warned.put(attacker.getUniqueId(), now);
            attacker.sendMessage(messages.get(same ? "state.friendly-own" : "state.friendly-ally",
                    Map.of("player", victim.getName())));
        }
    }

    /** Убийство на войне — в военный счёт. Считает сайт, мы только объявляем. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onDeath(PlayerDeathEvent event) {
        Player victim = event.getEntity();
        Player killer = victim.getKiller();
        if (killer == null || killer.equals(victim)) return;
        Member a = memberOf(killer);
        Member b = memberOf(victim);
        if (a == null || b == null || !"WAR".equals(relation(a.state(), b.state()))) return;

        plugin.api().onMain(plugin.api().post("/api/mc/states/kill", Map.of(
                "killer", Accounts.name(killer),
                "victim", Accounts.name(victim))), response -> {
            if (response.get("_status").getAsInt() != 200) return;
            if (!response.has("counted") || !response.get("counted").getAsBoolean()) return;
            Component line = messages.get("state.war-kill", Map.of(
                    "killer", killer.getName(),
                    "victim", victim.getName(),
                    "a", a.state().tag(),
                    "b", b.state().tag()));
            for (Player player : plugin.getServer().getOnlinePlayers()) player.sendMessage(line);
        });
    }

    public void forget(Player player) {
        warned.remove(player.getUniqueId());
    }
}
