package host.vanilla.core.states;

import host.vanilla.core.VanillaCorePlugin;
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
import org.bukkit.event.inventory.ClickType;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.InventoryHolder;
import org.bukkit.inventory.ItemFlag;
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
 * Меню `/state` — те же действия, что и подкоманды, только кнопками.
 *
 * Кнопка не решает ничего сама: она выполняет ту же подкоманду от имени
 * игрока (`performCommand`). Так у меню и чата один путь до сайта, одни
 * проверки и одни тексты ответов — меню нельзя «обойти», а починка команды
 * чинит и кнопку.
 *
 * Необратимое (выход, война, смена строя) — вторым кликом в течение десяти
 * секунд: случайный клик по мечу не должен начинать войну.
 */
public final class StateMenu implements Listener {

    private static final long CONFIRM_MS = 10_000L;

    private final VanillaCorePlugin plugin;
    private final NamespacedKey actionTag;
    private final Map<UUID, Map.Entry<String, Long>> confirm = new HashMap<>();

    public StateMenu(VanillaCorePlugin plugin) {
        this.plugin = plugin;
        this.actionTag = new NamespacedKey(plugin, "state_action");
    }

    private static final class Holder implements InventoryHolder {
        private Inventory inventory;

        @Override
        public @NotNull Inventory getInventory() {
            return inventory;
        }
    }

    private Inventory create(int rows, String title) {
        Holder holder = new Holder();
        Inventory inventory = plugin.getServer().createInventory(holder, rows * 9,
                Component.text(title, NamedTextColor.DARK_GRAY));
        holder.inventory = inventory;
        // Рамка из стекла: меню читается как окно, а не как сундук с хламом.
        ItemStack pane = item(Material.GRAY_STAINED_GLASS_PANE, " ", NamedTextColor.GRAY, List.of(), null);
        for (int i = 0; i < inventory.getSize(); i++) {
            if (i < 9 || i >= inventory.getSize() - 9 || i % 9 == 0 || i % 9 == 8) inventory.setItem(i, pane);
        }
        return inventory;
    }

    // ─────────────────────────────── страницы ───────────────────────────────

    public void open(Player player) {
        StateManager.Member member = plugin.states().memberOf(player);
        if (member == null) {
            openStranger(player);
            return;
        }
        StateManager.State state = member.state();
        boolean officer = !"CITIZEN".equals(member.role());
        Inventory menu = create(5, "[" + state.tag() + "] " + state.name());

        String role = switch (member.role()) {
            case "RULER" -> "правитель";
            case "MINISTER" -> "министр";
            default -> "гражданин";
        };
        List<String> lore = new ArrayList<>();
        lore.add("Вы — " + role);
        lore.add("В сети: " + plugin.states().onlineMembers(state).size());
        for (var relation : plugin.states().relationsOf(state)) {
            lore.add(("WAR".equals(relation.getValue()) ? "⚔ война с [" : "🤝 союз с [") + relation.getKey().tag() + "]");
        }
        lore.add("");
        lore.add("Казна, летопись и герб — на сайте");
        menu.setItem(4, item(Material.WHITE_BANNER, state.name(), state.color(), lore, null));

        menu.setItem(19, item(Material.BRICKS, "Построить", NamedTextColor.GOLD,
                List.of("Город, застава, шахта, ферма,", "порт или ракетная шахта —", "там, где вы стоите"), "page:build"));
        menu.setItem(20, item(Material.ENDER_PEARL, "Города", NamedTextColor.AQUA,
                List.of("Телепорт в свои города,", "с портом — и к союзникам"), "page:cities"));
        menu.setItem(21, item(Material.RED_BED, "В столицу", NamedTextColor.AQUA,
                List.of("Раз в 10 минут"), "cmd:state столица"));
        menu.setItem(22, item(Material.WHEAT, "Собрать урожай", NamedTextColor.GREEN,
                List.of("Шахты и фермы раз в сутки", "присылают посылку"), "cmd:state сбор"));
        menu.setItem(23, item(Material.GOLD_INGOT, "Внести в казну", NamedTextColor.YELLOW,
                List.of("Из ваших VC"), "page:donate"));
        menu.setItem(24, item(Material.FILLED_MAP, "Где я?", NamedTextColor.WHITE,
                List.of("Чья провинция под ногами", "и ссылка на карту"), "where"));
        menu.setItem(25, item(Material.WRITABLE_BOOK, "Чат государства", NamedTextColor.WHITE,
                List.of("/sc «сообщение»"), "hint:sc"));

        menu.setItem(29, item(Material.IRON_SWORD, "Дипломатия", NamedTextColor.RED,
                List.of("Война, мир и союзы", officer ? "" : "(решает правитель)"), "page:diplomacy"));
        menu.setItem(30, item(Material.GOLDEN_HELMET, "Строй", NamedTextColor.GOLD,
                List.of("Монархия, республика,", "диктатура или коммуна"), "page:regime"));
        menu.setItem(31, item(Material.FIREWORK_ROCKET, "Ракета", NamedTextColor.RED,
                List.of("Нужны ракетная шахта и война.", "Клик — подсказка с командой"), "hint:missile"));
        menu.setItem(33, item(Material.OAK_DOOR, "Покинуть государство", NamedTextColor.DARK_RED,
                List.of("Клик и ещё клик"), "confirm:state выйти"));
        player.openInventory(menu);
    }

    private void openStranger(Player player) {
        Inventory menu = create(3, "Государства");
        menu.setItem(11, item(Material.WHITE_BANNER, "Основать своё", NamedTextColor.GOLD,
                List.of("На сайте можно сразу нарисовать герб:", "vanillacraft.click/states", "",
                        "Или здесь: /state создать «тег» «название»"), "hint:create"));
        menu.setItem(13, item(Material.PAPER, "Принять приглашение", NamedTextColor.GREEN,
                List.of("Если вас позвали в государство"), "cmd:state принять"));
        menu.setItem(15, item(Material.WRITABLE_BOOK, "Подать заявку", NamedTextColor.AQUA,
                List.of("Выберите государство из списка"), "page:apply"));
        player.openInventory(menu);
    }

    private void openBuild(Player player) {
        Inventory menu = create(4, "Постройки");
        int slot = 10;
        for (MapManager.Kind kind : plugin.map().catalog()) {
            if (slot % 9 == 8) slot += 2;
            menu.setItem(slot++, item(kind.core(), kind.title() + " — " + kind.price() + " VC", NamedTextColor.GOLD,
                    List.of(kind.about(), "", "Встаёт там, где вы стоите,", "и строится у вас на глазах.",
                            "Строй может дать скидку.", "", "Клик — построить"), "cmd:state построить " + kind.alias()));
        }
        menu.setItem(31, back());
        player.openInventory(menu);
    }

    private void openCities(Player player) {
        StateManager.Member member = plugin.states().memberOf(player);
        if (member == null) return;
        Inventory menu = create(4, "Города");
        List<MapManager.Building> cities = new ArrayList<>(plugin.map().buildingsOf(member.state().id(), "CITY"));
        if (!plugin.map().buildingsOf(member.state().id(), "PORT").isEmpty()) {
            for (var relation : plugin.states().relationsOf(member.state())) {
                if ("ALLY".equals(relation.getValue())) cities.addAll(plugin.map().buildingsOf(relation.getKey().id(), "CITY"));
            }
        }
        int slot = 10;
        for (MapManager.Building city : cities) {
            if (slot % 9 == 8) slot += 2;
            if (slot > 25) break;
            StateManager.State owner = plugin.states().byId(city.stateId());
            String name = city.name().isBlank() ? "Город без названия" : city.name();
            menu.setItem(slot++, item(Material.BELL, name, owner == null ? NamedTextColor.WHITE : owner.color(),
                    List.of(owner == null ? "" : "[" + owner.tag() + "] " + owner.name(), "Клик — телепорт"),
                    city.name().isBlank() ? "cmd:state город" : "cmd:state город " + city.name()));
        }
        if (cities.isEmpty()) {
            menu.setItem(13, item(Material.BARRIER, "Городов пока нет", NamedTextColor.GRAY,
                    List.of("Правитель ставит город", "в меню «Построить»"), null));
        }
        menu.setItem(31, back());
        player.openInventory(menu);
    }

    private void openDonate(Player player) {
        Inventory menu = create(3, "Внести в казну");
        int[] amounts = {100, 500, 1000, 5000};
        Material[] icons = {Material.GOLD_NUGGET, Material.GOLD_INGOT, Material.GOLD_BLOCK, Material.RAW_GOLD_BLOCK};
        for (int i = 0; i < amounts.length; i++) {
            menu.setItem(10 + i * 2, item(icons[i], amounts[i] + " VC", NamedTextColor.YELLOW,
                    List.of("Клик — внести"), "cmd:state внести " + amounts[i]));
        }
        menu.setItem(22, back());
        player.openInventory(menu);
    }

    private void openRegime(Player player) {
        Inventory menu = create(3, "Строй");
        Material[] icons = {Material.GOLDEN_HELMET, Material.WRITABLE_BOOK, Material.NETHERITE_SWORD, Material.WHEAT};
        int i = 0;
        for (MapManager.Regime regime : plugin.map().regimes()) {
            menu.setItem(10 + i * 2, item(icons[Math.min(i, icons.length - 1)], regime.title(), NamedTextColor.GOLD,
                    List.of(regime.about(), "", "Меняет правитель, раз в две недели.", "Клик и ещё клик"),
                    "confirm:state режим " + regime.alias()));
            i++;
        }
        menu.setItem(22, back());
        player.openInventory(menu);
    }

    /** Все государства: левый клик — война или мир, правый — союз или разрыв. */
    private void openDiplomacy(Player player) {
        StateManager.Member member = plugin.states().memberOf(player);
        if (member == null) return;
        Inventory menu = create(6, "Дипломатия");
        int slot = 10;
        for (StateManager.State other : plugin.states().all()) {
            if (other.id().equals(member.state().id())) continue;
            if (slot % 9 == 8) slot += 2;
            if (slot > 43) break;
            String relation = plugin.states().relation(member.state(), other);
            Material icon = "WAR".equals(relation) ? Material.RED_BANNER : "ALLY".equals(relation) ? Material.LIGHT_BLUE_BANNER : Material.WHITE_BANNER;
            String status = "WAR".equals(relation) ? "⚔ Война" : "ALLY".equals(relation) ? "🤝 Союз" : "Мир";
            String left = "WAR".equals(relation) ? "ЛКМ — предложить мир" : "ALLY".equals(relation) ? "" : "ЛКМ — объявить войну (2 клика)";
            String right = "ALLY".equals(relation) ? "ПКМ — разорвать союз (2 клика)" : "WAR".equals(relation) ? "" : "ПКМ — предложить союз";
            ItemStack stack = item(icon, "[" + other.tag() + "] " + other.name(), other.color(),
                    List.of(status, "", left, right), "diplo:" + other.tag() + ":" + (relation == null ? "NONE" : relation));
            menu.setItem(slot++, stack);
        }
        menu.setItem(49, back());
        player.openInventory(menu);
    }

    private void openApply(Player player) {
        Inventory menu = create(6, "Подать заявку");
        int slot = 10;
        for (StateManager.State other : plugin.states().all()) {
            if (slot % 9 == 8) slot += 2;
            if (slot > 43) break;
            menu.setItem(slot++, item(Material.WHITE_BANNER, "[" + other.tag() + "] " + other.name(), other.color(),
                    List.of("Клик — подать заявку"), "cmd:state заявка " + other.tag()));
        }
        player.openInventory(menu);
    }

    // ─────────────────────────────── клики ───────────────────────────────

    @EventHandler
    public void onClick(InventoryClickEvent event) {
        if (!(event.getInventory().getHolder() instanceof Holder)) return;
        event.setCancelled(true);
        if (!(event.getWhoClicked() instanceof Player player)) return;
        if (event.getClickedInventory() != event.getInventory()) return;
        ItemStack clicked = event.getCurrentItem();
        if (clicked == null || !clicked.hasItemMeta()) return;
        String action = clicked.getItemMeta().getPersistentDataContainer().get(actionTag, PersistentDataType.STRING);
        if (action == null) return;
        player.playSound(player.getLocation(), Sound.UI_BUTTON_CLICK, 0.5f, 1.2f);

        if (action.startsWith("page:")) {
            switch (action.substring(5)) {
                case "build" -> openBuild(player);
                case "cities" -> openCities(player);
                case "donate" -> openDonate(player);
                case "regime" -> openRegime(player);
                case "diplomacy" -> openDiplomacy(player);
                case "apply" -> openApply(player);
                default -> open(player);
            }
            return;
        }
        if (action.startsWith("cmd:")) {
            player.closeInventory();
            player.performCommand(action.substring(4));
            return;
        }
        if (action.startsWith("confirm:")) {
            if (confirmed(player, action)) {
                player.closeInventory();
                player.performCommand(action.substring(8));
            }
            return;
        }
        if (action.startsWith("diplo:")) {
            String[] parts = action.split(":");
            String tag = parts[1];
            String relation = parts[2];
            boolean right = event.getClick() == ClickType.RIGHT || event.getClick() == ClickType.SHIFT_RIGHT;
            if (right) {
                if ("ALLY".equals(relation)) {
                    if (confirmed(player, "break:" + tag)) run(player, "state разрыв " + tag);
                } else if (!"WAR".equals(relation)) {
                    run(player, "state союз " + tag);
                }
            } else if ("WAR".equals(relation)) {
                run(player, "state мир " + tag);
            } else if (!"ALLY".equals(relation)) {
                if (confirmed(player, "war:" + tag)) run(player, "state война " + tag);
            }
            return;
        }
        switch (action) {
            case "where" -> {
                player.closeInventory();
                String ownerId = plugin.map().ownerAt(player.getLocation());
                StateManager.State owner = ownerId == null ? null : plugin.states().byId(ownerId);
                player.sendMessage(Component.text("Провинция " + MapManager.provinceKey(player.getLocation().getX(), player.getLocation().getZ())
                        + ": " + (owner == null ? "ничья земля" : "[" + owner.tag() + "] " + owner.name()), owner == null ? NamedTextColor.GRAY : owner.color()));
                player.sendMessage(Component.text("Карта: vanillacraft.click/map", NamedTextColor.GRAY));
            }
            case "hint:sc" -> {
                player.closeInventory();
                player.sendMessage(Component.text("Чат государства: /sc «сообщение»", NamedTextColor.GRAY));
            }
            case "hint:missile" -> {
                player.closeInventory();
                player.sendMessage(Component.text("Ракета по провинции врага: /state ракета «x» «z» — координаты цели. "
                        + "Нужны ракетная шахта и война с владельцем провинции.", NamedTextColor.GRAY));
            }
            case "hint:create" -> {
                player.closeInventory();
                player.sendMessage(Component.text("Основать: /state создать «тег» «название» или на vanillacraft.click/states", NamedTextColor.GRAY));
            }
            default -> { }
        }
    }

    private void run(Player player, String command) {
        player.closeInventory();
        player.performCommand(command);
    }

    /** Первый клик — предупреждение, второй в течение 10 секунд — действие. */
    private boolean confirmed(Player player, String key) {
        long now = System.currentTimeMillis();
        Map.Entry<String, Long> last = confirm.get(player.getUniqueId());
        if (last != null && last.getKey().equals(key) && now - last.getValue() < CONFIRM_MS) {
            confirm.remove(player.getUniqueId());
            return true;
        }
        confirm.put(player.getUniqueId(), Map.entry(key, now));
        player.sendMessage(Component.text("Нажмите ещё раз, чтобы подтвердить", NamedTextColor.YELLOW));
        player.playSound(player.getLocation(), Sound.BLOCK_NOTE_BLOCK_BASS, 0.6f, 0.8f);
        return false;
    }

    @EventHandler
    public void onDrag(InventoryDragEvent event) {
        if (event.getInventory().getHolder() instanceof Holder) event.setCancelled(true);
    }

    public void forget(Player player) {
        confirm.remove(player.getUniqueId());
    }

    // ─────────────────────────────── предметы ───────────────────────────────

    private ItemStack back() {
        return item(Material.ARROW, "Назад", NamedTextColor.GRAY, List.of(), "page:main");
    }

    private ItemStack item(Material material, String name, TextColor color, List<String> lore, String action) {
        ItemStack stack = new ItemStack(material);
        ItemMeta meta = stack.getItemMeta();
        meta.displayName(Component.text(name, color).decoration(TextDecoration.ITALIC, false));
        List<Component> lines = new ArrayList<>();
        for (String line : lore) {
            if (line == null) continue;
            lines.add(Component.text(line, NamedTextColor.GRAY).decoration(TextDecoration.ITALIC, false));
        }
        meta.lore(lines);
        meta.addItemFlags(ItemFlag.values());
        if (action != null) meta.getPersistentDataContainer().set(actionTag, PersistentDataType.STRING, action);
        stack.setItemMeta(meta);
        return stack;
    }
}
