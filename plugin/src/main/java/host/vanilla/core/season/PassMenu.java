package host.vanilla.core.season;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import host.vanilla.core.VanillaCorePlugin;
import host.vanilla.core.util.Accounts;
import host.vanilla.core.util.Messages;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextColor;
import net.kyori.adventure.text.format.TextDecoration;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Sound;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.InventoryHolder;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.persistence.PersistentDataType;
import org.jetbrains.annotations.NotNull;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Меню зимнего пропуска: девять уровней на странице, сверху бесплатная ветка,
 * снизу премиум, как на сайте.
 *
 * Награды, уровни и цены знает только сайт: меню каждый раз спрашивает срез
 * из девяти уровней и рисует присланное. Своей арифметики здесь нет — иначе
 * игра и сайт однажды показали бы разный уровень.
 *
 * Покупка за VC подтверждается вторым кликом: случайный клик по алмазу в меню
 * не должен списывать тысячу монет.
 */
public final class PassMenu implements Listener {

    private static final int PAGE = 9;
    private static final long CONFIRM_MS = 10_000L;

    private final VanillaCorePlugin plugin;
    private final Messages messages;
    private final NamespacedKey levelTag;
    private final NamespacedKey trackTag;
    private final NamespacedKey actionTag;

    /** Что игрок нажал первым кликом и когда: «tier:N» или «level». */
    private final Map<UUID, Map.Entry<String, Long>> confirm = new HashMap<>();

    public PassMenu(VanillaCorePlugin plugin, Messages messages) {
        this.plugin = plugin;
        this.messages = messages;
        this.levelTag = new NamespacedKey(plugin, "pass_level");
        this.trackTag = new NamespacedKey(plugin, "pass_track");
        this.actionTag = new NamespacedKey(plugin, "pass_action");
    }

    /** Окно меню. Своё, чтобы клики по нему отличались от любого сундука. */
    private static final class Holder implements InventoryHolder {
        private final int from;
        private Inventory inventory;

        private Holder(int from) {
            this.from = from;
        }

        @Override
        public @NotNull Inventory getInventory() {
            return inventory;
        }
    }

    public void open(Player player) {
        open(player, null);
    }

    /** Открывает страницу с уровня `from`; без него — страницу с текущим уровнем. */
    public void open(Player player, Integer from) {
        String query = "/api/mc/pass?login=" + Accounts.name(player) + (from == null ? "" : "&from=" + from);
        plugin.api().onMain(plugin.api().get(query), response -> {
            if (!player.isOnline()) return;
            if (response.get("_status").getAsInt() != 200 || !response.has("levels")) {
                player.sendMessage(messages.get("pass.api-down"));
                return;
            }
            show(player, response);
        });
    }

    private void show(Player player, JsonObject state) {
        int from = state.get("from").getAsInt();
        int level = state.get("level").getAsInt();
        int premiumCap = state.has("premiumCap") ? state.get("premiumCap").getAsInt() : 0;
        boolean running = state.getAsJsonObject("window").get("enabled").getAsBoolean();

        Holder holder = new Holder(from);
        Inventory inventory = plugin.getServer().createInventory(holder, 54,
                messages.plain("pass.menu-title", Map.of("level", String.valueOf(level))));
        holder.inventory = inventory;

        inventory.setItem(0, info(state));
        inventory.setItem(1, challenges(state));
        inventory.setItem(2, claimAll(state.get("claimable").getAsInt()));
        if (running && state.has("tiers")) {
            JsonArray tiers = state.getAsJsonArray("tiers");
            Material[] icons = {Material.COPPER_INGOT, Material.IRON_INGOT, Material.GOLD_INGOT};
            for (int i = 0; i < tiers.size() && i < 3; i++) {
                JsonObject tier = tiers.get(i).getAsJsonObject();
                int number = tier.get("tier").getAsInt();
                String title = tier.get("title").getAsString() + " пропуск";
                int first = i == 0 ? 1 : tiers.get(i - 1).getAsJsonObject().get("cap").getAsInt() + 1;
                String levels = "Платная ветка, уровни " + first + "–" + tier.get("cap").getAsInt();
                if (tier.get("owned").getAsBoolean()) {
                    inventory.setItem(4 + i, item(icons[i], title, NamedTextColor.GREEN,
                            List.of(levels, "", "✓ Куплен"), true));
                } else {
                    inventory.setItem(4 + i, button(icons[i], "tier:" + number, title, NamedTextColor.AQUA,
                            List.of(levels, "", "Цена: " + tier.get("priceVc").getAsInt() + " VC",
                                    "Клик и ещё клик — купить")));
                }
            }
        }
        if (running && level < state.get("maxLevel").getAsInt()) {
            inventory.setItem(8, button(Material.EXPERIENCE_BOTTLE, "level", "Купить уровень",
                    NamedTextColor.GREEN, List.of(
                            "Ровно уровень опыта: начатый",
                            "уровень не сгорает.",
                            "",
                            "Цена: " + state.getAsJsonObject("prices").get("levelVc").getAsInt() + " VC")));
        }

        // Второй ряд — снежная полоса: отделяет кнопки от шкалы.
        for (int slot = 9; slot < 18; slot++) {
            inventory.setItem(slot, filler(Material.LIGHT_BLUE_STAINED_GLASS_PANE));
        }

        JsonArray levels = state.getAsJsonArray("levels");
        for (int i = 0; i < levels.size() && i < PAGE; i++) {
            JsonObject row = levels.get(i).getAsJsonObject();
            int at = row.get("level").getAsInt();
            boolean reached = at <= level;
            inventory.setItem(18 + i, marker(at, reached, row.get("milestone").getAsBoolean()));
            inventory.setItem(27 + i, reward(row.getAsJsonArray("free"), at, "FREE",
                    reached, row.get("freeClaimed").getAsBoolean(), false));
            inventory.setItem(36 + i, reward(row.getAsJsonArray("premium"), at, "PREMIUM",
                    reached, row.get("premiumClaimed").getAsBoolean(), at > premiumCap));
        }

        int max = state.get("maxLevel").getAsInt();
        if (from > 1) inventory.setItem(45, page(Material.ARROW, "← Уровни " + Math.max(1, from - PAGE) + "–" + (from - 1), Math.max(1, from - PAGE)));
        inventory.setItem(49, filler(Material.PAPER, "Уровни " + from + "–" + Math.min(max, from + PAGE - 1) + " из " + max));
        if (from + PAGE <= max) inventory.setItem(53, page(Material.ARROW, "Уровни " + (from + PAGE) + "–" + Math.min(max, from + 2 * PAGE - 1) + " →", from + PAGE));

        player.openInventory(inventory);
        player.playSound(player.getLocation(), Sound.BLOCK_AMETHYST_BLOCK_CHIME, 0.6f, 1.4f);
    }

    // ─────────────────────────────── предметы ───────────────────────────────

    private ItemStack info(JsonObject state) {
        int level = state.get("level").getAsInt();
        int xp = state.get("xp").getAsInt();
        int per = state.get("xpPerLevel").getAsInt();
        int max = state.get("maxLevel").getAsInt();
        JsonObject window = state.getAsJsonObject("window");

        List<String> lore = new ArrayList<>();
        lore.add("Уровень " + level + " из " + max);
        if (level < max) lore.add(bar(xp % per, per) + "  " + (xp % per) + " / " + per);
        int cap = state.has("premiumCap") ? state.get("premiumCap").getAsInt() : 0;
        lore.add(cap > 0 ? "❄ Платная ветка до " + cap + " уровня" : "Только бесплатная ветка");
        lore.add("");
        if (window.get("enabled").getAsBoolean()) {
            lore.add("День " + window.get("day").getAsInt() + " сезона.");
        } else {
            lore.add("Сезон сейчас не идёт — награды");
            lore.add("можно посмотреть заранее.");
        }
        lore.add("Опыт: игра, задания, голос.");
        lore.add("Всё то же самое — на сайте, /pass.");
        return item(Material.SNOWBALL, "Зимний пропуск", NamedTextColor.AQUA, lore, false);
    }

    private ItemStack challenges(JsonObject state) {
        List<String> lore = new ArrayList<>();
        JsonArray list = state.getAsJsonArray("challenges");
        if (list == null || list.isEmpty()) {
            lore.add("Заданий сейчас нет.");
        }
        String period = "";
        for (int i = 0; list != null && i < list.size(); i++) {
            JsonObject challenge = list.get(i).getAsJsonObject();
            String next = challenge.get("period").getAsString();
            if (!next.equals(period)) {
                if (!period.isEmpty()) lore.add("");
                lore.add(switch (next) {
                    case "EASY" -> "— Лёгкие —";
                    case "MEDIUM" -> "— Средние —";
                    case "HARD" -> "— Тяжёлые —";
                    default -> "— Задания —";
                });
                period = next;
            }
            boolean done = challenge.get("done").getAsBoolean();
            lore.add((done ? "✓ " : "• ") + challenge.get("title").getAsString() + "  "
                    + challenge.get("amount").getAsInt() + "/" + challenge.get("target").getAsInt()
                    + "  +" + challenge.get("xp").getAsInt() + " оп.");
        }
        lore.add("");
        lore.add("Сдать еду и снежки: /pass сдать");
        return item(Material.WRITABLE_BOOK, "Задания", NamedTextColor.GOLD, lore, false);
    }

    private ItemStack claimAll(int claimable) {
        if (claimable <= 0) {
            return item(Material.GRAY_DYE, "Забирать нечего", NamedTextColor.DARK_GRAY,
                    List.of("Новые награды — с новыми уровнями."), false);
        }
        ItemStack stack = item(Material.CHEST, "Забрать всё (" + claimable + ")", NamedTextColor.GREEN,
                List.of("Все открытые награды разом.", "Предметы лягут в рюкзак."), true);
        tag(stack, actionTag, "claim-all");
        return stack;
    }

    private ItemStack button(Material material, String action, String title, TextColor color, List<String> lore) {
        ItemStack stack = item(material, title, color, lore, false);
        tag(stack, actionTag, action);
        return stack;
    }

    private ItemStack page(Material material, String title, int from) {
        ItemStack stack = item(material, title, NamedTextColor.WHITE, List.of(), false);
        tag(stack, actionTag, "page:" + from);
        return stack;
    }

    private ItemStack marker(int level, boolean reached, boolean milestone) {
        Material material = reached ? Material.LIME_STAINED_GLASS_PANE
                : milestone ? Material.YELLOW_STAINED_GLASS_PANE : Material.GRAY_STAINED_GLASS_PANE;
        return item(material, "Уровень " + level,
                reached ? NamedTextColor.GREEN : milestone ? NamedTextColor.YELLOW : NamedTextColor.GRAY,
                List.of(milestone ? "Особый уровень" : ""), false);
    }

    private ItemStack reward(JsonArray rewards, int level, String track, boolean reached, boolean claimed, boolean locked) {
        JsonObject main = rewards.isEmpty() ? null : rewards.get(0).getAsJsonObject();
        Material material = main == null ? Material.BARRIER : iconOf(main);

        List<String> lore = new ArrayList<>();
        lore.add("PREMIUM".equals(track) ? "Платная ветка" : "Бесплатная ветка");
        lore.add("");
        for (int i = 0; i < rewards.size(); i++) {
            lore.add("+ " + rewards.get(i).getAsJsonObject().get("title").getAsString());
        }
        lore.add("");
        boolean ready = reached && !claimed && !locked;
        if (claimed) lore.add("✓ Забрано");
        else if (locked) lore.add("🔒 Нужен " + (level <= 50 ? "бронзовый" : level <= 100 ? "серебряный" : "золотой") + " пропуск");
        else if (ready) lore.add("Нажмите, чтобы забрать");
        else lore.add("Откроется на " + level + " уровне");

        String title = main == null ? "—" : main.get("title").getAsString();
        TextColor color = claimed ? NamedTextColor.DARK_GRAY
                : locked ? NamedTextColor.GRAY
                : "PREMIUM".equals(track) ? NamedTextColor.AQUA : NamedTextColor.WHITE;
        ItemStack stack = item(material, title, color, lore, ready);
        if (ready) {
            tag(stack, levelTag, String.valueOf(level));
            tag(stack, trackTag, track);
        }
        return stack;
    }

    /** Значок награды. Для предмета — сам предмет: игроку так понятнее всего. */
    private static Material iconOf(JsonObject reward) {
        String kind = reward.get("kind").getAsString();
        switch (kind) {
            case "VC":
                return Material.GOLD_NUGGET;
            case "CASE":
                return Material.CHEST;
            case "CHARGES":
                return Material.ENDER_PEARL;
            case "ITEM": {
                JsonArray items = reward.getAsJsonArray("items");
                if (items != null && !items.isEmpty()) {
                    Material material = Material.matchMaterial(
                            items.get(0).getAsJsonObject().get("material").getAsString());
                    if (material != null && material.isItem()) return material;
                }
                return Material.BUNDLE;
            }
            default:
                break;
        }
        String cosmetic = reward.has("cosmeticKind") ? reward.get("cosmeticKind").getAsString() : "";
        return switch (cosmetic) {
            case "TRAIL" -> Material.SNOWBALL;
            case "AURA" -> Material.AMETHYST_SHARD;
            case "PET" -> Material.LEAD;
            case "HAT" -> Material.LEATHER_HELMET;
            case "JOIN_EFFECT" -> Material.FIREWORK_ROCKET;
            case "NAME_COLOR" -> Material.NAME_TAG;
            case "TITLE" -> Material.OAK_SIGN;
            case "WORLD_MARK" -> Material.BEACON;
            default -> Material.PAPER;
        };
    }

    private ItemStack filler(Material material) {
        return filler(material, " ");
    }

    private ItemStack filler(Material material, String title) {
        return item(material, title, NamedTextColor.GRAY, List.of(), false);
    }

    private static ItemStack item(Material material, String title, TextColor color, List<String> lore, boolean glow) {
        ItemStack stack = new ItemStack(material);
        ItemMeta meta = stack.getItemMeta();
        meta.displayName(Component.text(title, color).decoration(TextDecoration.ITALIC, false));
        List<Component> lines = new ArrayList<>();
        for (String line : lore) {
            lines.add(Component.text(line, NamedTextColor.GRAY).decoration(TextDecoration.ITALIC, false));
        }
        meta.lore(lines);
        if (glow) meta.setEnchantmentGlintOverride(true);
        stack.setItemMeta(meta);
        return stack;
    }

    private static void tag(ItemStack stack, NamespacedKey key, String value) {
        ItemMeta meta = stack.getItemMeta();
        meta.getPersistentDataContainer().set(key, PersistentDataType.STRING, value);
        stack.setItemMeta(meta);
    }

    private static String bar(int amount, int target) {
        int filled = target <= 0 ? 0 : Math.min(20, amount * 20 / target);
        return "▌".repeat(filled) + "░".repeat(20 - filled);
    }

    // ──────────────────────────────── клики ────────────────────────────────

    @EventHandler
    public void onClick(InventoryClickEvent event) {
        if (!(event.getInventory().getHolder() instanceof Holder holder)) return;
        // Своё окно: перекладывать из него нечего, и нижний инвентарь тоже
        // запираем — иначе награду можно было бы «положить» обратно в меню.
        event.setCancelled(true);
        if (!(event.getWhoClicked() instanceof Player player)) return;
        if (event.getClickedInventory() != event.getInventory()) return;

        ItemStack clicked = event.getCurrentItem();
        if (clicked == null || !clicked.hasItemMeta()) return;
        var tags = clicked.getItemMeta().getPersistentDataContainer();

        String level = tags.get(levelTag, PersistentDataType.STRING);
        if (level != null) {
            claim(player, Integer.parseInt(level), tags.get(trackTag, PersistentDataType.STRING), holder.from);
            return;
        }

        String action = tags.get(actionTag, PersistentDataType.STRING);
        if (action == null) return;
        if (action.startsWith("page:")) {
            open(player, Integer.parseInt(action.substring(5)));
            return;
        }
        switch (action) {
            case "claim-all" -> claim(player, null, null, holder.from);
            case "level" -> buy(player, action, holder.from);
            default -> {
                if (action.startsWith("tier:")) buy(player, action, holder.from);
            }
        }
    }

    @EventHandler
    public void onDrag(InventoryDragEvent event) {
        if (event.getInventory().getHolder() instanceof Holder) event.setCancelled(true);
    }

    private void claim(Player player, Integer level, String track, int from) {
        Map<String, Object> body = new HashMap<>();
        body.put("login", Accounts.name(player));
        if (level != null) {
            body.put("level", level);
            body.put("track", track);
        }
        plugin.api().onMain(plugin.api().post("/api/mc/pass/claim", body), response -> {
            if (!player.isOnline()) return;
            if (response.get("_status").getAsInt() != 200) {
                player.sendMessage(messages.get("pass.api-down"));
                return;
            }
            if (!"ok".equals(response.has("status") ? response.get("status").getAsString() : "")) {
                player.sendMessage(messages.get("pass.error", Map.of(
                        "message", response.has("message") ? response.get("message").getAsString() : "ошибка")));
                return;
            }
            JsonArray claimed = response.getAsJsonArray("claimed");
            if (claimed == null || claimed.isEmpty()) {
                player.sendMessage(messages.get("pass.nothing"));
            } else {
                List<String> titles = new ArrayList<>();
                for (int i = 0; i < claimed.size() && i < 6; i++) {
                    titles.add(claimed.get(i).getAsJsonObject().get("title").getAsString());
                }
                String more = claimed.size() > 6 ? " и ещё " + (claimed.size() - 6) : "";
                player.sendMessage(messages.get("pass.claimed", Map.of("items", String.join(", ", titles) + more)));
                player.playSound(player.getLocation(), Sound.ENTITY_PLAYER_LEVELUP, 0.7f, 1.6f);
                // Купленные заряды сайт уже записал — перечитываем, чтобы /tpa
                // заработал сразу, а не после перезахода.
                plugin.shop().refresh(player);
            }
            open(player, from);
        });
    }

    private void buy(Player player, String action, int from) {
        Map.Entry<String, Long> first = confirm.get(player.getUniqueId());
        long now = System.currentTimeMillis();
        if (first == null || !first.getKey().equals(action) || now - first.getValue() > CONFIRM_MS) {
            confirm.put(player.getUniqueId(), Map.entry(action, now));
            player.sendMessage(messages.get("pass.confirm"));
            player.playSound(player.getLocation(), Sound.UI_BUTTON_CLICK, 0.6f, 1f);
            return;
        }
        confirm.remove(player.getUniqueId());

        Map<String, Object> body = new HashMap<>();
        body.put("login", Accounts.name(player));
        if ("level".equals(action)) {
            body.put("what", "levels");
            body.put("count", 1);
        } else {
            body.put("what", "tier");
            body.put("tier", Integer.parseInt(action.substring(5)));
        }
        plugin.api().onMain(plugin.api().post("/api/mc/pass/buy", body), response -> {
            if (!player.isOnline()) return;
            if (response.get("_status").getAsInt() != 200) {
                player.sendMessage(messages.get("pass.api-down"));
                return;
            }
            if (!"ok".equals(response.has("status") ? response.get("status").getAsString() : "")) {
                player.sendMessage(messages.get("pass.error", Map.of(
                        "message", response.has("message") ? response.get("message").getAsString() : "ошибка")));
                return;
            }
            if (response.has("balanceVc")) {
                plugin.auth().profile(player).setBalanceVc(response.get("balanceVc").getAsInt());
            }
            player.sendMessage(messages.get("pass.bought", Map.of(
                    "level", response.get("level").getAsString())));
            player.playSound(player.getLocation(), Sound.UI_TOAST_CHALLENGE_COMPLETE, 0.8f, 1.3f);
            open(player, "level".equals(action) ? from : null);
        });
    }

    public void forget(Player player) {
        confirm.remove(player.getUniqueId());
    }
}
