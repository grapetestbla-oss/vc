package host.vanilla.core.states;

import host.vanilla.core.VanillaCorePlugin;
import host.vanilla.core.util.Accounts;
import host.vanilla.core.util.LocationCodec;
import host.vanilla.core.util.Messages;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import org.bukkit.Location;
import org.bukkit.Sound;
import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.jetbrains.annotations.NotNull;

import java.util.Arrays;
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
 * то, что видно лишь в игре: чат, телепорт в столицу и её координаты.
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

        if (args.length == 0 || args[0].equalsIgnoreCase("инфо") || args[0].equalsIgnoreCase("info")) {
            info(player);
            return true;
        }

        String word = args[0].toLowerCase(Locale.ROOT);
        if (word.equals("помощь") || word.equals("help")) {
            player.sendMessage(messages.get("state.help"));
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
            }
        });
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
        if (plugin.jail().isJailed(player)) {
            player.sendMessage(messages.get("state.capital-jail"));
            return;
        }
        Location target = LocationCodec.decode(member.state().capital());
        if (target == null) {
            player.sendMessage(messages.get("state.capital-none"));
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
