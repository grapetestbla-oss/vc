package host.vanilla.core.admin;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import host.vanilla.core.VanillaCorePlugin;
import host.vanilla.core.util.Accounts;
import host.vanilla.core.util.Messages;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import org.bukkit.Color;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Registry;
import org.bukkit.enchantments.Enchantment;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.EnchantmentStorageMeta;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.inventory.meta.LeatherArmorMeta;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Поручения с сайта: очистка инвентаря после обнуления аккаунта, слепок
 * инвентаря для панели, покупка в магазине, скин из кабинета, спасибо за
 * голос в мониторинге и посылки из зимнего пропуска.
 * Выполняем только для игроков в сети, остальные поручения остаются в очереди
 * и подтверждаются, лишь когда действительно исполнены.
 */
public final class ActionRunner {

    private final VanillaCorePlugin plugin;
    private final Messages messages;

    public ActionRunner(VanillaCorePlugin plugin, Messages messages) {
        this.plugin = plugin;
        this.messages = messages;
    }

    public void poll() {
        if (plugin.getServer().getOnlinePlayers().isEmpty()) return;

        // Называем, кто в сети: поручения офлайн-игроков (посылки из пропуска,
        // забранные на сайте) иначе занимали бы всю выдачу и задерживали чужие.
        List<String> online = new ArrayList<>();
        for (Player player : plugin.getServer().getOnlinePlayers()) online.add(Accounts.name(player));
        String query = "/api/mc/actions?online="
                + java.net.URLEncoder.encode(String.join(",", online), java.nio.charset.StandardCharsets.UTF_8);

        plugin.api().onMain(plugin.api().get(query), response -> {
            if (response.get("_status").getAsInt() != 200 || !response.has("actions")) return;

            JsonArray items = response.getAsJsonArray("actions");
            List<String> done = new ArrayList<>();

            for (int i = 0; i < items.size(); i++) {
                JsonObject item = items.get(i).getAsJsonObject();
                String kind = item.get("kind").getAsString();
                String login = item.get("login").getAsString();

                // Объявление о редкой находке адресовано всему серверу, поэтому
                // его не ждём в сети: подтверждаем сразу после показа.
                if ("BROADCAST_DROP".equals(kind)) {
                    broadcastDrop(login, item);
                    done.add(item.get("id").getAsString());
                    continue;
                }

                Player player = Accounts.findOnline(login);
                if (player == null || !plugin.auth().authenticated(player)) continue;

                if ("WIPE_INVENTORY".equals(kind) && wipe(player)) {
                    done.add(item.get("id").getAsString());
                }

                // Панель открыла инвентарь и просит свежий слепок вне очереди.
                if ("SNAPSHOT_INVENTORY".equals(kind)) {
                    plugin.inventories().report(player);
                    done.add(item.get("id").getAsString());
                }

                // Голос в мониторинге: VC уже начислены сайтом, в игре — спасибо.
                if ("VOTE_REWARD".equals(kind)) {
                    thanksForVote(player, item);
                    done.add(item.get("id").getAsString());
                }

                if ("APPLY_SKIN".equals(kind) && applySkin(player, item)) {
                    done.add(item.get("id").getAsString());
                }

                // Посылка из пропуска: предмет живёт в игре, сайт его только
                // обещает. Подтверждаем после выдачи — рестарт не потеряет вещь
                // и не выдаст её дважды.
                if ("GIVE_ITEM".equals(kind) && giveItems(player, item)) {
                    done.add(item.get("id").getAsString());
                }

                // Покупка на сайте: включаем её в игре, не дожидаясь перезахода.
                if ("REFRESH_SHOP".equals(kind)) {
                    plugin.shop().refresh(player, () -> {
                        if (player.isOnline()) player.sendMessage(messages.get("shop.activated"));
                    });
                    done.add(item.get("id").getAsString());
                }
            }

            if (!done.isEmpty()) {
                plugin.api().post("/api/mc/actions", Map.of("ids", done));
            }
        });
    }

    /**
     * Выдаёт предметы посылки. Что не влезло в рюкзак, падает к ногам: держать
     * посылку в очереди до освобождения места значило бы, что игрок с полным
     * инвентарём не получит её никогда и даже не узнает почему.
     */
    private boolean giveItems(Player player, JsonObject item) {
        JsonObject payload = item.has("payload") && item.get("payload").isJsonObject()
                ? item.getAsJsonObject("payload")
                : new JsonObject();
        JsonArray stacks = payload.has("items") && payload.get("items").isJsonArray()
                ? payload.getAsJsonArray("items")
                : new JsonArray();

        boolean dropped = false;
        for (int i = 0; i < stacks.size(); i++) {
            for (ItemStack stack : build(stacks.get(i).getAsJsonObject())) {
                Map<Integer, ItemStack> left = player.getInventory().addItem(stack);
                for (ItemStack rest : left.values()) {
                    player.getWorld().dropItemNaturally(player.getLocation(), rest);
                    dropped = true;
                }
            }
        }

        String title = payload.has("title") ? payload.get("title").getAsString() : "посылка";
        player.sendMessage(messages.get("pass.gift", Map.of("title", title)));
        if (dropped) player.sendMessage(messages.get("pass.gift-dropped"));
        player.playSound(player.getLocation(), org.bukkit.Sound.ENTITY_ITEM_PICKUP, 0.8f, 0.8f);
        return true;
    }

    /** Собирает предмет по описанию с сайта; большие количества режет на стаки. */
    public List<ItemStack> build(JsonObject spec) {
        List<ItemStack> result = new ArrayList<>();
        // Реликвию собирает её механика: вид и свойства живут там же, где поведение.
        if (spec.has("custom") && !spec.get("custom").isJsonNull()) {
            int count = spec.has("amount") ? Math.max(1, spec.get("amount").getAsInt()) : 1;
            for (int i = 0; i < count; i++) {
                ItemStack relic = plugin.relics().create(spec.get("custom").getAsString(), 1);
                if (relic == null) {
                    plugin.getLogger().warning("Посылка: неизвестная реликвия " + spec.get("custom").getAsString());
                    break;
                }
                result.add(relic);
            }
            return result;
        }
        Material material = Material.matchMaterial(spec.get("material").getAsString());
        if (material == null || !material.isItem()) {
            plugin.getLogger().warning("Посылка: неизвестный предмет " + spec.get("material").getAsString());
            return result;
        }

        int amount = spec.has("amount") ? Math.max(1, spec.get("amount").getAsInt()) : 1;
        ItemStack template = new ItemStack(material);
        ItemMeta meta = template.getItemMeta();
        if (meta != null) {
            if (spec.has("name")) {
                meta.displayName(Component.text(spec.get("name").getAsString(), NamedTextColor.AQUA)
                        .decoration(TextDecoration.ITALIC, false));
            }
            if (spec.has("lore") && spec.get("lore").isJsonArray()) {
                List<Component> lore = new ArrayList<>();
                for (var line : spec.getAsJsonArray("lore")) {
                    lore.add(Component.text(line.getAsString(), NamedTextColor.GRAY)
                            .decoration(TextDecoration.ITALIC, false));
                }
                meta.lore(lore);
            }
            if (spec.has("enchants") && spec.get("enchants").isJsonObject()) {
                for (var entry : spec.getAsJsonObject("enchants").entrySet()) {
                    Enchantment enchantment = Registry.ENCHANTMENT.get(NamespacedKey.minecraft(entry.getKey()));
                    if (enchantment == null) {
                        plugin.getLogger().warning("Посылка: неизвестное зачарование " + entry.getKey());
                        continue;
                    }
                    int level = entry.getValue().getAsInt();
                    // Книга хранит зачарование «в себе», а не носит его: обычное
                    // addEnchant сделало бы зачарованную, но бесполезную книгу.
                    if (meta instanceof EnchantmentStorageMeta book) {
                        book.addStoredEnchant(enchantment, level, true);
                    } else {
                        meta.addEnchant(enchantment, level, true);
                    }
                }
            }
            if (spec.has("color") && meta instanceof LeatherArmorMeta leather) {
                String hex = spec.get("color").getAsString().replace("#", "");
                leather.setColor(Color.fromRGB(Integer.parseInt(hex, 16)));
            }
            template.setItemMeta(meta);
        }

        int max = Math.max(1, material.getMaxStackSize());
        while (amount > 0) {
            ItemStack stack = template.clone();
            stack.setAmount(Math.min(max, amount));
            amount -= stack.getAmount();
            result.add(stack);
        }
        return result;
    }

    private void thanksForVote(Player player, JsonObject item) {
        JsonObject payload = item.has("payload") && item.get("payload").isJsonObject()
                ? item.getAsJsonObject("payload")
                : new JsonObject();
        int amount = payload.has("amountVc") ? payload.get("amountVc").getAsInt() : 0;
        int streak = payload.has("streak") ? payload.get("streak").getAsInt() : 0;

        player.sendMessage(messages.get(streak > 1 ? "vote.thanks-streak" : "vote.thanks", Map.of(
                "amount", String.valueOf(amount),
                "streak", String.valueOf(streak))));
    }

    /**
     * Скин из личного кабинета. Своей реализации у нас нет — скины на
     * offline-сервере раздаёт SkinsRestorer, и мы просто отдаём ему команды от
     * консоли. Картинку он забирает по ссылке с нашего сайта: имя скина несёт
     * время правки, иначе SkinsRestorer отдал бы прошлую картинку из кэша.
     */
    private boolean applySkin(Player player, JsonObject item) {
        if (plugin.getServer().getPluginManager().getPlugin("SkinsRestorer") == null) {
            plugin.getLogger().warning("Скин не применён: SkinsRestorer не установлен");
            return true;
        }
        if (!item.has("payload") || !item.get("payload").isJsonObject()) return true;
        JsonObject payload = item.getAsJsonObject("payload");
        String mode = payload.has("mode") ? payload.get("mode").getAsString() : "";
        String name = player.getName();

        List<String> commands = switch (mode) {
            case "clear" -> List.of("skin clear " + name);
            // Для чужого ника модель не навязываем: она приедет вместе со скином.
            case "nick" -> List.of("skin set " + payload.get("nick").getAsString() + " " + name);
            case "url" -> List.of(
                    "sr createcustom " + payload.get("name").getAsString() + " "
                            + payload.get("url").getAsString() + " " + variant(payload),
                    "skin set " + payload.get("name").getAsString() + " " + name);
            default -> List.of();
        };
        if (commands.isEmpty()) return true;

        for (String command : commands) {
            plugin.getServer().dispatchCommand(plugin.getServer().getConsoleSender(), command);
        }
        player.sendMessage(messages.get(mode.equals("clear") ? "skin.cleared" : "skin.applied"));
        return true;
    }

    /** SkinsRestorer ждёт classic или slim; чужое значение он бы не понял. */
    private String variant(JsonObject payload) {
        String value = payload.has("variant") ? payload.get("variant").getAsString() : "classic";
        return "slim".equals(value) ? "slim" : "classic";
    }

    /** Редкая находка: объявляем всем, чтобы кейсы было видно со стороны. */
    private void broadcastDrop(String login, JsonObject item) {
        if (!item.has("payload") || item.get("payload").isJsonNull()) return;
        JsonObject payload = item.getAsJsonObject("payload");
        String rarity = payload.has("rarity") ? payload.get("rarity").getAsString() : "epic";

        Component message = messages.get("cases.broadcast", java.util.Map.of(
                "player", login,
                "item", payload.has("cosmetic") ? payload.get("cosmetic").getAsString() : "предмет",
                "rarity", host.vanilla.core.games.CaseListener.rarityName(rarity),
                "case", payload.has("case") ? payload.get("case").getAsString() : ""));

        for (Player online : plugin.getServer().getOnlinePlayers()) {
            online.sendMessage(message);
            online.playSound(online.getLocation(),
                    org.bukkit.Sound.ENTITY_EXPERIENCE_ORB_PICKUP, 0.6f,
                    "legendary".equals(rarity) ? 1.6f : 1.2f);
        }
    }

    /** Полная очистка: инвентарь, эндер-сундук, опыт и эффекты. */
    private boolean wipe(Player player) {
        player.getInventory().clear();
        player.getInventory().setArmorContents(null);
        player.getInventory().setItemInOffHand(null);
        player.getEnderChest().clear();
        player.setLevel(0);
        player.setExp(0f);
        player.setTotalExperience(0);
        player.getActivePotionEffects().forEach(effect -> player.removePotionEffect(effect.getType()));
        player.sendMessage(messages.get("admin.wiped"));
        plugin.getLogger().info("Инвентарь игрока " + player.getName() + " очищен по поручению сайта");
        return true;
    }
}
