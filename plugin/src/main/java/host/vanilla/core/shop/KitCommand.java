package host.vanilla.core.shop;

import com.google.gson.JsonArray;
import host.vanilla.core.VanillaCorePlugin;
import host.vanilla.core.util.Accounts;
import host.vanilla.core.util.Messages;
import org.bukkit.Sound;
import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;
import org.jetbrains.annotations.NotNull;

import java.util.Map;

/**
 * `/kit` — недельный набор привилегии. Срок и состав решает сайт: плагин
 * только кладёт присланное в рюкзак, остаток — к ногам.
 */
public final class KitCommand implements CommandExecutor {

    private final VanillaCorePlugin plugin;
    private final Messages messages;

    public KitCommand(VanillaCorePlugin plugin, Messages messages) {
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
        if (plugin.jail().isJailed(player)) {
            player.sendMessage(messages.get("kit.jail"));
            return true;
        }

        plugin.api().onMain(plugin.api().post("/api/mc/kit", Map.of("login", Accounts.name(player))), response -> {
            if (!player.isOnline()) return;
            if (response.get("_status").getAsInt() != 200) {
                player.sendMessage(messages.get("pass.api-down"));
                return;
            }
            String status = response.has("status") ? response.get("status").getAsString() : "";
            switch (status) {
                case "ok" -> {
                    JsonArray items = response.getAsJsonArray("items");
                    boolean dropped = false;
                    for (int i = 0; i < items.size(); i++) {
                        for (ItemStack stack : plugin.actions().build(items.get(i).getAsJsonObject())) {
                            for (ItemStack rest : player.getInventory().addItem(stack).values()) {
                                player.getWorld().dropItemNaturally(player.getLocation(), rest);
                                dropped = true;
                            }
                        }
                    }
                    player.sendMessage(messages.get("kit.done", Map.of("title", response.get("title").getAsString())));
                    if (dropped) player.sendMessage(messages.get("pass.gift-dropped"));
                    player.playSound(player.getLocation(), Sound.ENTITY_PLAYER_LEVELUP, 0.7f, 1.2f);
                }
                case "cooldown" -> {
                    int left = response.get("leftSec").getAsInt();
                    String when = left >= 86_400 ? (left / 86_400) + " д " + (left % 86_400 / 3600) + " ч"
                            : left >= 3600 ? (left / 3600) + " ч " + (left % 3600 / 60) + " мин"
                            : Math.max(1, left / 60) + " мин";
                    player.sendMessage(messages.get("kit.cooldown", Map.of("left", when)));
                }
                default -> player.sendMessage(messages.get("kit.no-privilege"));
            }
        });
        return true;
    }
}
