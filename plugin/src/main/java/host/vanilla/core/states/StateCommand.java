package host.vanilla.core.states;

import host.vanilla.core.VanillaCorePlugin;
import host.vanilla.core.util.Accounts;
import host.vanilla.core.util.LocationCodec;
import host.vanilla.core.util.Messages;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import org.bukkit.Location;
import org.bukkit.Sound;
import org.bukkit.block.Block;
import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.jetbrains.annotations.NotNull;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * `/state` (`/гос`) — всё про государства одной командой, и `/sc` — чат
 * государства.
 *
 * Правила здесь не живут: команда переводит слова игрока в действие, сайт
 * решает и отвечает текстом, команда его печатает. Сама команда решает только
 * то, что видно лишь в игре: чат, телепорт в столицу и города, где поставить
 * ядро постройки и как выглядит ракета.
 */
public final class StateCommand implements CommandExecutor {

    /** Телепорт в столицу — не чаще раза в десять минут: это удобство, а не побег из боя. */
    private static final long CAPITAL_COOLDOWN_MS = 10 * 60 * 1000L;

    /** Слово игрока → действие на сайте. */
    private static final Map<String, String> ACTIONS = new HashMap<>();

    static {
        put("create", "создать", "основать");
        put("invite", "пригласить");
        put("accept", "принять");
        put("decline", "отказ", "отказаться");
        put("apply", "заявка", "вступить");
        put("approve", "одобрить");
        put("reject", "отклонить");
        put("leave", "выйти", "покинуть");
        put("kick", "изгнать", "выгнать");
        put("promote", "министр");
        put("demote", "разжаловать");
        put("transfer", "передать");
        put("disband", "распустить");
        put("donate", "внести", "казна");
        put("pay", "выплатить");
        put("war", "война");
        put("peace", "мир");
        put("ally", "союз");
        put("break", "разрыв");
        put("motto", "девиз");
        put("harvest", "сбор", "урожай");
        put("regime", "режим", "строй");
    }

    private static void put(String action, String... words) {
        ACTIONS.put(action, action);
        for (String word : words) ACTIONS.put(word, action);
    }

    private final VanillaCorePlugin plugin;
    private final Messages messages;
    private final Map<UUID, Long> capitalUsed = new HashMap<>();

    public StateCommand(VanillaCorePlugin plugin, Messages messages) {
        this.plugin = plugin;
        this.messages = messages;
    }

    @Override
    public boolean onCommand(@NotNull CommandSender sender, @NotNull Command command,
                             @NotNull String label, String[] args) {
        if (!(sender instanceof Player player)) {
            sender.sendMessage("Команда доступна только в игре");
            return true;
        }
        if (!plugin.auth().authenticated(player)) {
            player.sendMessage(messages.get("auth.prompt"));
            return true;
        }

        if (command.getName().equalsIgnoreCase("sc")) {
            chat(player, String.join(" ", args));
            return true;
        }

        if (args.length == 0 || args[0].equalsIgnoreCase("меню") || args[0].equalsIgnoreCase("menu")) {
            plugin.stateMenu().open(player);
            return true;
        }
        if (args[0].equalsIgnoreCase("инфо") || args[0].equalsIgnoreCase("info")) {
            info(player);
            return true;
        }

        String word = args[0].toLowerCase(Locale.ROOT);
        if (word.equals("помощь") || word.equals("help")) {
            player.sendMessage(messages.get("state.help"));
            player.sendMessage(messages.get("map.help"));
            return true;
        }
        if (word.equals("чат") || word.equals("chat")) {
            chat(player, String.join(" ", Arrays.copyOfRange(args, 1, args.length)));
            return true;
        }
        if (word.equals("столица") || word.equals("capital")) {
            if (args.length > 1 && (args[1].equalsIgnoreCase("назначить") || args[1].equalsIgnoreCase("set"))) {
                send(player, "capital", Map.of("location", LocationCodec.encode(player.getLocation())));
            } else {
                capital(player);
            }
            return true;
        }

        if (word.equals("построить") || word.equals("build")) {
            build(player, args);
            return true;
        }
        if (word.equals("ракета") || word.equals("missile")) {
            missile(player, args);
            return true;
        }
        if (word.equals("город") || word.equals("city")) {
            city(player, args.length > 1 ? String.join(" ", Arrays.copyOfRange(args, 1, args.length)) : "");
            return true;
        }

        String action = ACTIONS.get(word);
        if (action == null) {
            player.sendMessage(messages.get("state.help"));
            return true;
        }

        String first = args.length > 1 ? args[1] : "";
        String rest = args.length > 2 ? String.join(" ", Arrays.copyOfRange(args, 2, args.length)) : "";
        Map<String, Object> body = new HashMap<>();
        switch (action) {
            case "create" -> {
                body.put("tag", first);
                body.put("name", rest);
            }
            case "invite", "approve", "reject", "kick", "promote", "demote", "transfer" -> body.put("login", first);
            case "accept", "decline", "apply", "war", "peace", "ally", "break" -> body.put("tag", first);
            case "donate" -> body.put("amount", parse(first));
            case "pay" -> {
                body.put("login", first);
                body.put("amount", parse(rest));
            }
            case "motto" -> body.put("motto", String.join(" ", Arrays.copyOfRange(args, 1, args.length)));
            case "regime" -> body.put("regime", first);
            case "disband" -> {
                // Роспуск необратим: просим подтвердить словом, а не кликом.
                if (!first.equalsIgnoreCase("подтверждаю") && !first.equalsIgnoreCase("confirm")) {
                    player.sendMessage(messages.get("state.disband-confirm"));
                    return true;
                }
            }
            default -> { }
        }
        send(player, action, body);
        return true;
    }

    private static int parse(String value) {
        try {
            return Integer.parseInt(value.trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private void send(Player player, String action, Map<String, Object> args) {
        send(player, action, args, null);
    }

    /** onSuccess — то, что делается в мире только после «да» от сайта: ядро, ракета. */
    private void send(Player player, String action, Map<String, Object> args, Runnable onSuccess) {
        plugin.api().onMain(plugin.api().post("/api/mc/states/action", Map.of(
                "login", Accounts.name(player),
                "action", action,
                "args", args)), response -> {
            if (!player.isOnline()) return;
            if (response.get("_status").getAsInt() != 200 || !response.has("message")) {
                player.sendMessage(messages.get("pass.api-down"));
                return;
            }
            boolean ok = response.has("ok") && response.get("ok").getAsBoolean();
            player.sendMessage(Component.text(response.get("message").getAsString(),
                    ok ? NamedTextColor.AQUA : NamedTextColor.RED));
            if (ok) {
                player.playSound(player.getLocation(), Sound.BLOCK_NOTE_BLOCK_BELL, 0.6f, 1.2f);
                // Состав и отношения поменялись — метки и защита должны знать сразу.
                plugin.states().refresh();
                if (onSuccess != null) onSuccess.run();
            }
        });
    }

    /** Ядро встаёт в блок, где стоят ноги игрока: место должно быть пустым. */
    private void build(Player player, String[] args) {
        if (args.length < 2) {
            player.sendMessage(messages.get("map.build-usage"));
            return;
        }
        if (!player.getWorld().equals(plugin.map().overworld())) {
            player.sendMessage(messages.get("map.overworld-only"));
            return;
        }
        Block block = player.getLocation().getBlock();
        if (!block.isEmpty() && !block.isReplaceable()) {
            player.sendMessage(messages.get("map.build-blocked"));
            return;
        }
        // Место проверяем до оплаты: отказ после списания из казны был бы
        // самым обидным ответом в игре.
        String kind = null;
        for (MapManager.Kind entry : plugin.map().catalog()) {
            if (entry.alias().equalsIgnoreCase(args[1]) || entry.kind().equalsIgnoreCase(args[1])) kind = entry.kind();
        }
        if (kind != null) {
            String crowded = plugin.structures().checkSpace(kind, block.getLocation());
            if (crowded != null) {
                player.sendMessage(Component.text(crowded, NamedTextColor.RED));
                return;
            }
        }
        final String structure = kind;
        String name = args.length > 2 ? String.join(" ", Arrays.copyOfRange(args, 2, args.length)) : "";
        Map<String, Object> body = new HashMap<>();
        body.put("kind", args[1]);
        body.put("name", name);
        body.put("location", MapManager.encodeCore(block));
        // Какой блок у ядра, знает сайт: плагин берёт его из свежей карты.
        send(player, "build", body, () -> {
            plugin.map().placeCore(block);
            if (structure != null) plugin.structures().build(structure, block.getLocation(), player);
        });
    }

    private void missile(Player player, String[] args) {
        if (args.length < 3) {
            player.sendMessage(messages.get("map.missile-usage"));
            return;
        }
        int x;
        int z;
        try {
            x = Integer.parseInt(args[1].trim());
            z = Integer.parseInt(args[2].trim());
        } catch (NumberFormatException e) {
            player.sendMessage(messages.get("map.missile-usage"));
            return;
        }
        send(player, "missile", Map.of("x", x, "z", z), () -> plugin.map().missileStrike(x, z));
    }

    /**
     * Телепорт в свой город. С портом — ещё и в города союзников: порт и
     * нужен, чтобы держать союз не на словах.
     */
    private void city(Player player, String wanted) {
        StateManager.Member member = plugin.states().memberOf(player);
        if (member == null) {
            player.sendMessage(messages.get("state.none"));
            return;
        }
        List<MapManager.Building> cities = new ArrayList<>(plugin.map().buildingsOf(member.state().id(), "CITY"));
        if (!plugin.map().buildingsOf(member.state().id(), "PORT").isEmpty()) {
            for (var relation : plugin.states().relationsOf(member.state())) {
                if ("ALLY".equals(relation.getValue())) cities.addAll(plugin.map().buildingsOf(relation.getKey().id(), "CITY"));
            }
        }
        if (cities.isEmpty()) {
            player.sendMessage(messages.get("map.no-cities"));
            return;
        }
        MapManager.Building target = null;
        for (MapManager.Building city : cities) {
            if (wanted.isBlank() ? cities.size() == 1 : city.name().equalsIgnoreCase(wanted.trim())) target = city;
        }
        if (target == null) {
            StringBuilder list = new StringBuilder();
            for (MapManager.Building city : cities) {
                StateManager.State owner = plugin.states().byId(city.stateId());
                if (!list.isEmpty()) list.append(", ");
                list.append(city.name().isBlank() ? "(без названия)" : city.name());
                if (owner != null && !owner.id().equals(member.state().id())) list.append(" [").append(owner.tag()).append("]");
            }
            player.sendMessage(messages.get("map.city-list", Map.of("cities", list.toString())));
            return;
        }
        Location at = LocationCodec.decode(target.location());
        if (at == null) return;
        teleport(player, at.add(0.5, 1, 0.5));
    }

    private void info(Player player) {
        StateManager.Member member = plugin.states().memberOf(player);
        if (member == null) {
            player.sendMessage(messages.get("state.none"));
            return;
        }
        StateManager.State state = member.state();
        player.sendMessage(Component.text("[" + state.tag() + "] " + state.name(), state.color()));
        String role = switch (member.role()) {
            case "RULER" -> "правитель";
            case "MINISTER" -> "министр";
            default -> "гражданин";
        };
        player.sendMessage(Component.text("Вы — " + role + ". В сети: " + String.join(", ",
                plugin.states().onlineMembers(state).stream().map(Player::getName).toList()), NamedTextColor.GRAY));
        for (var relation : plugin.states().relationsOf(state)) {
            boolean war = "WAR".equals(relation.getValue());
            player.sendMessage(Component.text((war ? "⚔ война с " : "🤝 союз с ") + "[" + relation.getKey().tag() + "] "
                    + relation.getKey().name(), war ? NamedTextColor.RED : NamedTextColor.AQUA));
        }
        player.sendMessage(messages.get("state.more"));
    }

    private void chat(Player player, String text) {
        StateManager.Member member = plugin.states().memberOf(player);
        if (member == null) {
            player.sendMessage(messages.get("state.none"));
            return;
        }
        if (text.isBlank()) {
            player.sendMessage(messages.get("state.chat-usage"));
            return;
        }
        Component line = Component.text("[" + member.state().tag() + " · чат] ", member.state().color())
                .append(Component.text(player.getName() + ": ", NamedTextColor.WHITE))
                .append(Component.text(text, NamedTextColor.GRAY));
        for (Player listener : plugin.states().onlineMembers(member.state())) listener.sendMessage(line);
    }

    private void capital(Player player) {
        StateManager.Member member = plugin.states().memberOf(player);
        if (member == null) {
            player.sendMessage(messages.get("state.none"));
            return;
        }
        Location target = LocationCodec.decode(member.state().capital());
        if (target == null) {
            player.sendMessage(messages.get("state.capital-none"));
            return;
        }
        teleport(player, target);
    }

    /** Столица и города — один кулдаун: иначе прыгали бы между ними по кругу. */
    private void teleport(Player player, Location target) {
        if (plugin.jail().isJailed(player)) {
            player.sendMessage(messages.get("state.capital-jail"));
            return;
        }
        long now = System.currentTimeMillis();
        Long last = capitalUsed.get(player.getUniqueId());
        if (last != null && now - last < CAPITAL_COOLDOWN_MS) {
            long minutes = Math.max(1, (CAPITAL_COOLDOWN_MS - (now - last)) / 60_000);
            player.sendMessage(messages.get("state.capital-cooldown", Map.of("minutes", String.valueOf(minutes))));
            return;
        }
        capitalUsed.put(player.getUniqueId(), now);
        player.teleport(target);
        player.playSound(target, Sound.ENTITY_ENDERMAN_TELEPORT, 0.7f, 1.1f);
    }
}
