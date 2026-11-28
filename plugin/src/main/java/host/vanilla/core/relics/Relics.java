package host.vanilla.core.relics;

import host.vanilla.core.VanillaCorePlugin;
import host.vanilla.core.util.Messages;
import io.papermc.paper.datacomponent.DataComponentTypes;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import org.bukkit.Color;
import org.bukkit.EntityEffect;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Particle;
import org.bukkit.Registry;
import org.bukkit.Sound;
import org.bukkit.Tag;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.Container;
import org.bukkit.enchantments.Enchantment;
import org.bukkit.entity.Item;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockDropItemEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.inventory.meta.LeatherArmorMeta;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.potion.PotionEffect;
import org.bukkit.potion.PotionEffectType;
import org.bukkit.scheduler.BukkitTask;
import org.bukkit.util.RayTraceResult;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Реликвии — предметы с механикой, которой нет в ванилле. Выдаются только
 * пропуском: сайт присылает ключ, всё остальное (вид, зачарования, поведение)
 * живёт здесь, рядом с механикой.
 *
 * Предмет узнаём по метке в его данных, а не по имени: имя переименовывается
 * на наковальне, а метку игрок подделать не может.
 *
 * Сила подобрана так, чтобы экономить время, а не ломать выживание: бур и топор
 * копают быстрее, но тратят прочность за каждый блок и уважают все запреты
 * (деморган, ловушки, задания) — каждый лишний блок проходит через то же
 * событие, что и обычный. Тотем спасает раз в шесть часов, а не каждую смерть.
 */
public final class Relics implements Listener {

    public static final String SKATES = "skates";
    public static final String LUMBER = "lumber";
    public static final String DRILL = "drill";
    public static final String MAGNET = "magnet";
    public static final String SCROLL = "scroll";
    public static final String LANTERN = "lantern";
    public static final String HEART = "heart";
    public static final String TOTEM = "totem";
    public static final String WINGS = "wings";

    private static final long TOTEM_COOLDOWN_MS = 6L * 3600 * 1000;
    private static final int LUMBER_LIMIT = 96;
    private static final double MAGNET_RADIUS = 7.0;

    private final VanillaCorePlugin plugin;
    private final Messages messages;
    private final NamespacedKey relicTag;
    private final NamespacedKey readyTag;

    /** Игроки, у которых сейчас ломается пачка блоков: свои же события не множим. */
    private final Set<UUID> breaking = new HashSet<>();
    /** Где стоит свет вечного фонаря у каждого игрока. */
    private final Map<UUID, Location> lights = new HashMap<>();
    /** Свиток читается пять секунд: задача и место, откуда начали. */
    private final Map<UUID, BukkitTask> scrolls = new HashMap<>();

    public Relics(VanillaCorePlugin plugin, Messages messages) {
        this.plugin = plugin;
        this.messages = messages;
        this.relicTag = new NamespacedKey(plugin, "relic");
        this.readyTag = new NamespacedKey(plugin, "relic_ready_at");
    }

    public void start() {
        // Коньки, магнит и фонарь проверяем раз в полсекунды по всем игрокам:
        // событие движения приходит десятки раз в секунду, и делать в нём поиск
        // предметов вокруг было бы расточительно.
        plugin.getServer().getScheduler().runTaskTimer(plugin, this::tick, 10L, 10L);
    }

    // ─────────────────────────────── создание ───────────────────────────────

    /** Собирает реликвию по ключу. Неизвестный ключ — null: сайт новее плагина. */
    public ItemStack create(String key, int amount) {
        ItemStack stack;
        switch (key) {
            case SKATES -> {
                stack = base(Material.LEATHER_BOOTS, "Ледяные коньки",
                        "На льду и снегу — скорость II.");
                enchant(stack, "unbreaking", 3);
                enchant(stack, "feather_falling", 2);
                ItemMeta meta = stack.getItemMeta();
                if (meta instanceof LeatherArmorMeta leather) leather.setColor(Color.fromRGB(0xBFE8FF));
                stack.setItemMeta(meta);
            }
            case LUMBER -> {
                stack = base(Material.DIAMOND_AXE, "Топор лесоруба",
                        "Рубит дерево целиком. С шифтом — как обычный топор.");
                enchant(stack, "efficiency", 4);
                enchant(stack, "unbreaking", 3);
            }
            case DRILL -> {
                stack = base(Material.DIAMOND_PICKAXE, "Ледяной бур",
                        "Копает квадрат 3×3. С шифтом — по одному блоку.");
                enchant(stack, "efficiency", 4);
                enchant(stack, "unbreaking", 3);
            }
            case HEART -> {
                stack = base(Material.NETHERITE_PICKAXE, "Сердце зимы",
                        "Бур 3×3: руда сразу плавится в слитки.", "С шифтом — по одному блоку.");
                enchant(stack, "efficiency", 5);
                enchant(stack, "unbreaking", 3);
                enchant(stack, "fortune", 3);
            }
            case MAGNET -> stack = glowing(base(Material.LODESTONE, "Магнит",
                    "В левой руке притягивает предметы", "в радиусе семи блоков."));
            case SCROLL -> stack = glowing(base(Material.PAPER, "Свиток возврата",
                    "ПКМ и пять секунд не двигаться —", "и вы на точке возрождения."));
            case LANTERN -> stack = glowing(base(Material.LANTERN, "Вечный фонарь",
                    "В левой руке освещает всё вокруг."));
            case TOTEM -> {
                stack = glowing(base(Material.TOTEM_OF_UNDYING, "Тотем стужи",
                        "В руке спасает от смерти и не тратится.", "Отдыхает шесть часов после спасения."));
                // Ванильное спасение снимаем: иначе тотем сработал бы как обычный
                // и исчез. Спасает наш обработчик урона, с кулдауном.
                stack.unsetData(DataComponentTypes.DEATH_PROTECTION);
            }
            case WINGS -> {
                stack = base(Material.ELYTRA, "Вечные крылья", "Не ломаются. Совсем.");
                ItemMeta meta = stack.getItemMeta();
                meta.setUnbreakable(true);
                stack.setItemMeta(meta);
            }
            default -> {
                return null;
            }
        }
        ItemMeta meta = stack.getItemMeta();
        meta.getPersistentDataContainer().set(relicTag, PersistentDataType.STRING, key);
        stack.setItemMeta(meta);
        stack.setAmount(Math.max(1, Math.min(amount, stack.getMaxStackSize())));
        return stack;
    }

    private static ItemStack base(Material material, String name, String... about) {
        ItemStack stack = new ItemStack(material);
        ItemMeta meta = stack.getItemMeta();
        meta.displayName(Component.text(name, NamedTextColor.GOLD)
                .decoration(TextDecoration.ITALIC, false)
                .decoration(TextDecoration.BOLD, true));
        List<Component> lore = new ArrayList<>();
        for (String line : about) {
            lore.add(Component.text(line, NamedTextColor.GRAY).decoration(TextDecoration.ITALIC, false));
        }
        lore.add(Component.text("❖ Реликвия · Зимний пропуск", NamedTextColor.AQUA)
                .decoration(TextDecoration.ITALIC, false));
        meta.lore(lore);
        stack.setItemMeta(meta);
        return stack;
    }

    private static ItemStack glowing(ItemStack stack) {
        ItemMeta meta = stack.getItemMeta();
        meta.setEnchantmentGlintOverride(true);
        stack.setItemMeta(meta);
        return stack;
    }

    private static void enchant(ItemStack stack, String key, int level) {
        Enchantment enchantment = Registry.ENCHANTMENT.get(NamespacedKey.minecraft(key));
        if (enchantment == null) return;
        ItemMeta meta = stack.getItemMeta();
        meta.addEnchant(enchantment, level, true);
        stack.setItemMeta(meta);
    }

    /** Ключ реликвии у предмета или null. */
    public String keyOf(ItemStack stack) {
        if (stack == null || !stack.hasItemMeta()) return null;
        return stack.getItemMeta().getPersistentDataContainer().get(relicTag, PersistentDataType.STRING);
    }

    // ──────────────────────────── бур и топор ────────────────────────────

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBreak(BlockBreakEvent event) {
        Player player = event.getPlayer();
        if (breaking.contains(player.getUniqueId())) return;
        if (player.isSneaking() || player.getGameMode() == GameMode.CREATIVE) return;

        ItemStack tool = player.getInventory().getItemInMainHand();
        String key = keyOf(tool);
        if (key == null) return;

        Block origin = event.getBlock();
        if ((DRILL.equals(key) || HEART.equals(key)) && Tag.MINEABLE_PICKAXE.isTagged(origin.getType())) {
            BlockFace face = facing(player);
            breakAll(player, tool, plane(origin, face), HEART.equals(key));
        } else if (LUMBER.equals(key) && Tag.LOGS.isTagged(origin.getType())) {
            breakAll(player, tool, tree(origin), false);
        }
    }

    /** Грань, по которой бьёт игрок: от неё зависит, в какой плоскости квадрат. */
    private static BlockFace facing(Player player) {
        RayTraceResult hit = player.rayTraceBlocks(6.0);
        if (hit != null && hit.getHitBlockFace() != null) return hit.getHitBlockFace();
        return BlockFace.UP;
    }

    private static List<Block> plane(Block origin, BlockFace face) {
        List<Block> blocks = new ArrayList<>();
        for (int a = -1; a <= 1; a++) {
            for (int b = -1; b <= 1; b++) {
                if (a == 0 && b == 0) continue;
                Block block = switch (face) {
                    case UP, DOWN -> origin.getRelative(a, 0, b);
                    case NORTH, SOUTH -> origin.getRelative(a, b, 0);
                    default -> origin.getRelative(0, a, b);
                };
                if (Tag.MINEABLE_PICKAXE.isTagged(block.getType())) blocks.add(block);
            }
        }
        return blocks;
    }

    /** Связанные брёвна того же дерева, снизу вверх, не больше сотни. */
    private static List<Block> tree(Block origin) {
        Material type = origin.getType();
        List<Block> found = new ArrayList<>();
        Set<Block> seen = new HashSet<>();
        Deque<Block> queue = new ArrayDeque<>();
        queue.add(origin);
        seen.add(origin);
        while (!queue.isEmpty() && found.size() < LUMBER_LIMIT) {
            Block block = queue.poll();
            for (int x = -1; x <= 1; x++) {
                for (int y = 0; y <= 1; y++) {
                    for (int z = -1; z <= 1; z++) {
                        Block next = block.getRelative(x, y, z);
                        if (next.getType() != type || !seen.add(next)) continue;
                        found.add(next);
                        queue.add(next);
                    }
                }
            }
        }
        found.sort(Comparator.comparingInt(Block::getY));
        return found;
    }

    /**
     * Ломает пачку блоков как будто по одному. Каждый проходит через событие
     * поломки: деморган, ловушки X-Ray и счётчики заданий видят его так же, как
     * блок, сломанный руками. Прочность тратится за каждый блок; инструмент на
     * последнем издыхании останавливается, а не ломается посреди дерева.
     */
    private void breakAll(Player player, ItemStack tool, List<Block> blocks, boolean smelt) {
        breaking.add(player.getUniqueId());
        try {
            for (Block block : blocks) {
                if (block.getType().isAir() || block.getType().getHardness() < 0) continue;
                // Сундуки и печи буром не трогаем: содержимое разлетелось бы по шахте.
                if (block.getState() instanceof Container) continue;
                if (almostBroken(tool)) break;

                BlockBreakEvent fake = new BlockBreakEvent(block, player);
                if (!fake.callEvent()) continue;

                Collection<ItemStack> drops = block.getDrops(tool, player);
                block.setType(Material.AIR);
                for (ItemStack drop : drops) {
                    block.getWorld().dropItemNaturally(block.getLocation().add(0.5, 0.5, 0.5),
                            smelt ? smelted(drop) : drop);
                }
                player.damageItemStack(EquipmentSlot.HAND, 1);
            }
        } finally {
            breaking.remove(player.getUniqueId());
        }
    }

    private static boolean almostBroken(ItemStack tool) {
        if (!(tool.getItemMeta() instanceof org.bukkit.inventory.meta.Damageable damageable)) return false;
        return tool.getType().getMaxDurability() - damageable.getDamage() <= 2;
    }

    /** Автоплавка «Сердца зимы» для главного блока: остальные плавит breakAll. */
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onDrop(BlockDropItemEvent event) {
        if (!HEART.equals(keyOf(event.getPlayer().getInventory().getItemInMainHand()))) return;
        for (Item item : event.getItems()) {
            item.setItemStack(smelted(item.getItemStack()));
        }
    }

    private static ItemStack smelted(ItemStack drop) {
        Material result = switch (drop.getType()) {
            case RAW_IRON -> Material.IRON_INGOT;
            case RAW_GOLD -> Material.GOLD_INGOT;
            case RAW_COPPER -> Material.COPPER_INGOT;
            case ANCIENT_DEBRIS -> Material.NETHERITE_SCRAP;
            default -> null;
        };
        if (result == null) return drop;
        return new ItemStack(result, drop.getAmount());
    }

    /** Магнит и фонарь — не строительные блоки. */
    @EventHandler(ignoreCancelled = true)
    public void onPlace(BlockPlaceEvent event) {
        if (keyOf(event.getItemInHand()) != null) event.setCancelled(true);
    }

    // ──────────────────────── коньки, магнит, фонарь ────────────────────────

    private void tick() {
        for (Player player : plugin.getServer().getOnlinePlayers()) {
            if (!plugin.auth().authenticated(player)) continue;
            skates(player);
            String offhand = keyOf(player.getInventory().getItemInOffHand());
            if (MAGNET.equals(offhand)) magnet(player);
            if (LANTERN.equals(offhand)) light(player);
            else clearLight(player);
        }
    }

    private void skates(Player player) {
        if (!SKATES.equals(keyOf(player.getInventory().getBoots()))) return;
        Block feet = player.getLocation().getBlock();
        Material below = feet.getRelative(BlockFace.DOWN).getType();
        boolean icy = below == Material.ICE || below == Material.PACKED_ICE || below == Material.BLUE_ICE
                || below == Material.SNOW_BLOCK || feet.getType() == Material.SNOW;
        if (!icy) return;
        player.addPotionEffect(new PotionEffect(PotionEffectType.SPEED, 30, 1, true, false, true));
    }

    private void magnet(Player player) {
        if (player.getGameMode() == GameMode.SPECTATOR) return;
        Location target = player.getLocation();
        for (var entity : player.getNearbyEntities(MAGNET_RADIUS, MAGNET_RADIUS, MAGNET_RADIUS)) {
            if (!(entity instanceof Item item) || item.getPickupDelay() > 0 || item.isDead()) continue;
            item.teleport(target);
        }
    }

    /**
     * Свет — невидимый блок света над игроком. Ставим только в воздух и убираем
     * за собой при каждом шаге, поэтому в мире после фонаря ничего не остаётся.
     */
    private void light(Player player) {
        Location at = player.getEyeLocation().getBlock().getLocation();
        Location old = lights.get(player.getUniqueId());
        if (old != null && old.equals(at)) return;
        clearLight(player);
        Block block = at.getBlock();
        if (!block.getType().isAir()) return;
        block.setType(Material.LIGHT, false);
        lights.put(player.getUniqueId(), at);
    }

    private void clearLight(Player player) {
        Location old = lights.remove(player.getUniqueId());
        if (old != null && old.getBlock().getType() == Material.LIGHT) {
            old.getBlock().setType(Material.AIR, false);
        }
    }

    // ─────────────────────────────── свиток ───────────────────────────────

    @EventHandler
    public void onUse(PlayerInteractEvent event) {
        if (event.getAction() != Action.RIGHT_CLICK_AIR && event.getAction() != Action.RIGHT_CLICK_BLOCK) return;
        if (event.getHand() != EquipmentSlot.HAND) return;
        Player player = event.getPlayer();
        ItemStack stack = player.getInventory().getItemInMainHand();
        if (!SCROLL.equals(keyOf(stack))) return;
        event.setCancelled(true);
        if (scrolls.containsKey(player.getUniqueId())) return;
        if (plugin.jail().isJailed(player)) {
            player.sendMessage(messages.get("relic.scroll-jail"));
            return;
        }

        Location start = player.getLocation();
        player.sendMessage(messages.get("relic.scroll-start"));
        int[] left = {5};
        BukkitTask task = plugin.getServer().getScheduler().runTaskTimer(plugin, () -> {
            if (!player.isOnline() || player.getLocation().getWorld() != start.getWorld()
                    || player.getLocation().distanceSquared(start) > 0.5) {
                cancelScroll(player);
                if (player.isOnline()) player.sendMessage(messages.get("relic.scroll-moved"));
                return;
            }
            player.getWorld().spawnParticle(Particle.SNOWFLAKE, player.getLocation().add(0, 1, 0), 20, 0.4, 0.8, 0.4, 0.01);
            if (--left[0] > 0) return;
            cancelScroll(player);

            ItemStack hand = player.getInventory().getItemInMainHand();
            if (!SCROLL.equals(keyOf(hand))) return;
            hand.setAmount(hand.getAmount() - 1);
            Location home = player.getRespawnLocation();
            if (home == null) home = plugin.getServer().getWorlds().getFirst().getSpawnLocation();
            player.teleport(home);
            player.playSound(home, Sound.ENTITY_ENDERMAN_TELEPORT, 0.8f, 1.3f);
        }, 20L, 20L);
        scrolls.put(player.getUniqueId(), task);
    }

    private void cancelScroll(Player player) {
        BukkitTask task = scrolls.remove(player.getUniqueId());
        if (task != null) task.cancel();
    }

    // ─────────────────────────────── тотем ───────────────────────────────

    /**
     * Спасение тотемом стужи. Смотрим на урон до того, как он убьёт: событие
     * воскрешения ванилла зовёт только для настоящего тотема, а у нашего
     * ванильное спасение снято, чтобы он не тратился.
     */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onDamage(EntityDamageEvent event) {
        if (!(event.getEntity() instanceof Player player)) return;
        if (player.getHealth() - event.getFinalDamage() > 0) return;
        EntityDamageEvent.DamageCause cause = event.getCause();
        if (cause == EntityDamageEvent.DamageCause.VOID || cause == EntityDamageEvent.DamageCause.KILL
                || cause == EntityDamageEvent.DamageCause.SUICIDE) {
            return;
        }

        ItemStack totem = null;
        for (ItemStack hand : List.of(player.getInventory().getItemInMainHand(),
                player.getInventory().getItemInOffHand())) {
            if (TOTEM.equals(keyOf(hand))) {
                totem = hand;
                break;
            }
        }
        if (totem == null) return;

        ItemMeta meta = totem.getItemMeta();
        Long readyAt = meta.getPersistentDataContainer().get(readyTag, PersistentDataType.LONG);
        long now = System.currentTimeMillis();
        if (readyAt != null && readyAt > now) {
            long minutes = Math.max(1, (readyAt - now) / 60_000);
            player.sendMessage(messages.get("relic.totem-resting", Map.of("minutes", String.valueOf(minutes))));
            return;
        }

        event.setCancelled(true);
        player.setHealth(1.0);
        player.setFireTicks(0);
        player.addPotionEffect(new PotionEffect(PotionEffectType.REGENERATION, 45 * 20, 1));
        player.addPotionEffect(new PotionEffect(PotionEffectType.ABSORPTION, 5 * 20, 1));
        player.addPotionEffect(new PotionEffect(PotionEffectType.FIRE_RESISTANCE, 40 * 20, 0));
        player.playEffect(EntityEffect.PROTECTED_FROM_DEATH);
        World world = player.getWorld();
        world.spawnParticle(Particle.SNOWFLAKE, player.getLocation().add(0, 1, 0), 120, 0.6, 1, 0.6, 0.15);

        meta.getPersistentDataContainer().set(readyTag, PersistentDataType.LONG, now + TOTEM_COOLDOWN_MS);
        totem.setItemMeta(meta);
        player.sendMessage(messages.get("relic.totem-saved"));
    }

    // ─────────────────────────────── уборка ───────────────────────────────

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        clearLight(event.getPlayer());
        cancelScroll(event.getPlayer());
    }

    public void shutdown() {
        for (Player player : plugin.getServer().getOnlinePlayers()) clearLight(player);
        scrolls.values().forEach(BukkitTask::cancel);
        scrolls.clear();
    }
}
