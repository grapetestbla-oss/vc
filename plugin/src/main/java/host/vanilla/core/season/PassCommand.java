package host.vanilla.core.season;

import host.vanilla.core.VanillaCorePlugin;
import host.vanilla.core.util.Messages;
import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.jetbrains.annotations.NotNull;

/**
 * `/pass` — меню зимнего пропуска, `/pass сдать` — сдать предметы по заданиям.
 *
 * Сдача та же, что у `/event сдать`: одна команда на ивент и пропуск, потому
 * что для игрока это одно действие — «отдать из рюкзака то, что просят».
 */
public final class PassCommand implements CommandExecutor {

    private final VanillaCorePlugin plugin;
    private final Messages messages;

    public PassCommand(VanillaCorePlugin plugin, Messages messages) {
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

        if (args.length > 0 && (args[0].equalsIgnoreCase("сдать") || args[0].equalsIgnoreCase("deliver"))) {
            plugin.quests().deliver(player);
            return true;
        }

        plugin.passMenu().open(player);
        return true;
    }
}
