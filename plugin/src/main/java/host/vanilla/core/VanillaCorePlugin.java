package host.vanilla.core;

import com.google.gson.JsonObject;
import host.vanilla.core.admin.ActionRunner;
import host.vanilla.core.admin.CheatBridge;
import host.vanilla.core.admin.CheckManager;
import host.vanilla.core.admin.MaintenanceWatcher;
import host.vanilla.core.admin.EspManager;
import host.vanilla.core.admin.InventoryReporter;
import host.vanilla.core.admin.StaffCommands;
import host.vanilla.core.admin.StaffListener;
import host.vanilla.core.admin.VanishManager;
import host.vanilla.core.admin.XrayTraps;
import host.vanilla.core.api.ApiClient;
import host.vanilla.core.auth.AuthCommands;
import host.vanilla.core.auth.AuthListener;
import host.vanilla.core.auth.AuthManager;
import host.vanilla.core.auth.Profile;
import host.vanilla.core.chat.ChatListener;
import host.vanilla.core.chat.ChatRelay;
import host.vanilla.core.config.PluginConfig;
import host.vanilla.core.cosmetics.CosmeticCommand;
import host.vanilla.core.cosmetics.CosmeticEngine;
import host.vanilla.core.cosmetics.CosmeticListener;
import host.vanilla.core.economy.PlayerCommands;
import host.vanilla.core.games.CaseCommands;
import host.vanilla.core.games.CaseListener;
import host.vanilla.core.games.CaseMenu;
import host.vanilla.core.games.CaseShop;
import host.vanilla.core.games.DiceGame;
import host.vanilla.core.punish.JailJobs;
import host.vanilla.core.punish.JailListener;
import host.vanilla.core.punish.JailManager;
import host.vanilla.core.punish.JailZone;
import host.vanilla.core.news.NewsBroadcaster;
import host.vanilla.core.report.ReportManager;
import host.vanilla.core.season.GiveawayNotifier;
import host.vanilla.core.season.ActivityTracker;
import host.vanilla.core.season.DailyRestart;
import host.vanilla.core.relics.Relics;
import host.vanilla.core.states.MapManager;
import host.vanilla.core.states.StateCommand;
import host.vanilla.core.states.StateMenu;
import host.vanilla.core.states.StructureBuilder;
import host.vanilla.core.states.StateManager;
import host.vanilla.core.season.PassCommand;
import host.vanilla.core.shop.KitCommand;
import host.vanilla.core.season.PassMenu;
import host.vanilla.core.season.QuestCommand;
import host.vanilla.core.season.QuestTracker;
import host.vanilla.core.season.PurgeNight;
import host.vanilla.core.season.Sidebar;
import host.vanilla.core.season.SparkManager;
import host.vanilla.core.season.TabList;
import host.vanilla.core.shop.HomesManager;
import host.vanilla.core.shop.ShopCommands;
import host.vanilla.core.shop.ShopListener;
import host.vanilla.core.shop.ShopManager;
import host.vanilla.core.report.ReportMenuListener;
import host.vanilla.core.util.Accounts;
import host.vanilla.core.util.Messages;
import net.kyori.adventure.text.Component;
import org.bukkit.GameMode;
import org.bukkit.NamespacedKey;
import org.bukkit.command.CommandExecutor;
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Ядро сервера: авторизация, наказания, админка, репорты, экономика. */
public final class VanillaCorePlugin extends JavaPlugin {

    private PluginConfig config;
    private Messages messages;
    private ApiClient api;
    private AuthManager auth;
    private JailZone jailZone;
    private JailManager jail;
    private JailJobs jailJobs;
    private EspManager esp;
    private VanishManager vanish;
    private InventoryReporter inventories;
    private ChatRelay chatRelay;
    private CheckManager checks;
    private ReportManager reports;
    private NewsBroadcaster news;
    private CosmeticEngine cosmetics;
    private ActionRunner actions;
    private MaintenanceWatcher maintenance;
    private PurgeNight purge;
    private DailyRestart restart;
    private XrayTraps xray;
    private TabList tabList;
    private Sidebar sidebar;
    private ActivityTracker activity;
    private SparkManager sparks;
    private GiveawayNotifier giveaways;
    private CaseShop caseShop;
    private CaseMenu caseMenu;
    private QuestTracker quests;
    private PassMenu passMenu;
    private Relics relics;
    private StateManager states;
    private MapManager map;
    private StateMenu stateMenu;
    private StructureBuilder structures;
    private DiceGame dice;
    private ShopManager shop;
    private HomesManager homes;
    private ShopCommands shopCommands;
    private CaseListener caseListener;
    private NamespacedKey hatKey;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        mergeNewConfigKeys();
        config = new PluginConfig(getConfig());
        config.validate().forEach(problem -> getLogger().warning(problem));
        Accounts.setPrefix(config.bedrockPrefix);

        messages = new Messages(this);
        api = new ApiClient(this, config.apiUrl, config.apiToken);
        auth = new AuthManager(this, messages);

        jailZone = new JailZone(this, config);
        jailZone.prepare();
        jail = new JailManager(this, jailZone, messages);
        jailJobs = new JailJobs(this, messages);
        jail.setJobs(jailJobs);

        esp = new EspManager(this);
        vanish = new VanishManager(this, messages);
        inventories = new InventoryReporter(this);
        chatRelay = new ChatRelay(this);
        checks = new CheckManager(this, messages);
        reports = new ReportManager(this, messages);
        news = new NewsBroadcaster(this, messages);
        hatKey = new NamespacedKey(this, "cosmetic_hat");
        cosmetics = new CosmeticEngine(this);
        actions = new ActionRunner(this, messages);
        maintenance = new MaintenanceWatcher(this, messages);
        purge = new PurgeNight(this, messages);
        restart = new DailyRestart(this, messages);
        xray = new XrayTraps(this);
        xray.load();
        tabList = new TabList(this);
        sidebar = new Sidebar(this);
        activity = new ActivityTracker(this);
        sparks = new SparkManager(this, messages);
        giveaways = new GiveawayNotifier(this, messages);
        caseShop = new CaseShop(this, messages);
        caseMenu = new CaseMenu(this, messages);
        quests = new QuestTracker(this, messages);
        passMenu = new PassMenu(this, messages);
        relics = new Relics(this, messages);
        states = new StateManager(this, messages);
        map = new MapManager(this, messages);
        stateMenu = new StateMenu(this);
        structures = new StructureBuilder(this);
        dice = new DiceGame(this, messages);
        shop = new ShopManager(this);
        homes = new HomesManager(this);
        shopCommands = new ShopCommands(this, messages);

        registerListeners();
        registerCommands();
        scheduleTasks();
    }

    /**
     * Досыпает в config.yml ключи, появившиеся в новых версиях плагина.
     *
     * Bukkit пишет файл только если его нет, и новые разделы в уже созданный не
     * добавляет. За лето конфиг на сервере отстал на десяток разделов — чата,
     * боковой панели, судной ночи, магазина там просто не было, и поменять их
     * было нечем: работали значения из кода, а правка файла ничего не давала.
     *
     * Файл трогаем, только если чего-то действительно не хватает: у
     * работающего сервера конфиг не должен переписываться на ровном месте.
     */
    private void mergeNewConfigKeys() {
        var defaults = getConfig().getDefaults();
        if (defaults == null) return;

        var missing = defaults.getKeys(true).stream()
                .filter(key -> !getConfig().isSet(key))
                // Ветки без значения (просто заголовки разделов) сами по себе
                // ничего не решают — считаем только настоящие настройки.
                .filter(key -> !defaults.isConfigurationSection(key))
                .toList();
        if (missing.isEmpty()) return;

        getConfig().options().copyDefaults(true);
        saveConfig();
        getLogger().info("В config.yml добавлены новые настройки: " + missing.size()
                + " шт., например " + missing.get(0));
    }

    private void registerListeners() {
        var manager = getServer().getPluginManager();
        manager.registerEvents(new AuthListener(this, auth, messages), this);
        manager.registerEvents(new JailListener(this, jail, messages), this);
        manager.registerEvents(jailJobs, this);
        manager.registerEvents(new StaffListener(this, checks), this);
        manager.registerEvents(vanish, this);
        manager.registerEvents(activity, this);
        manager.registerEvents(purge, this);
        manager.registerEvents(xray, this);
        manager.registerEvents(caseMenu, this);
        manager.registerEvents(quests, this);
        manager.registerEvents(passMenu, this);
        manager.registerEvents(relics, this);
        manager.registerEvents(states, this);
        manager.registerEvents(map, this);
        manager.registerEvents(stateMenu, this);
        manager.registerEvents(new ReportMenuListener(this, reports), this);
        manager.registerEvents(new CosmeticListener(this, cosmetics), this);
        manager.registerEvents(new ShopListener(this, shopCommands, messages), this);
        manager.registerEvents(new ChatListener(this, messages), this);
        caseListener = new CaseListener(this, messages);
        manager.registerEvents(caseListener, this);
    }

    private void registerCommands() {
        AuthCommands authCommands = new AuthCommands(auth, messages);
        bind("login", authCommands);
        bind("2fa", authCommands);

        StaffCommands staff = new StaffCommands(this, messages);
        for (String name : List.of("spec", "esp", "ajail", "unjail", "warn", "ban", "check", "asms",
                "news", "reports", "tp", "tphere", "spark", "a", "chide")) {
            bind(name, staff);
        }

        bind("cosmetics", new CosmeticCommand(this, cosmetics));
        bind("vcflag", new CheatBridge(this, messages));
        bind("event", new QuestCommand(this, messages));
        bind("pass", new PassCommand(this, messages));
        bind("kit", new KitCommand(this, messages));
        StateCommand stateCommand = new StateCommand(this, messages);
        bind("state", stateCommand);
        bind("sc", stateCommand);

        for (String name : List.of("shop", "tpa", "tpaccept", "tpdeny", "sethome", "home", "homes",
                "delhome", "back", "ec", "craft")) {
            bind(name, shopCommands);
        }

        CaseCommands caseCommands = new CaseCommands(this, messages);
        bind("cases", caseCommands);
        bind("cubes", caseCommands);

        PlayerCommands player = new PlayerCommands(this, messages);
        for (String name : List.of("balance", "promo", "bonus", "report", "giveaway", "tg")) {
            bind(name, player);
        }
    }

    private void bind(String name, CommandExecutor executor) {
        var command = getCommand(name);
        if (command == null) {
            getLogger().severe("Команда '" + name + "' не объявлена в plugin.yml");
            return;
        }
        command.setExecutor(executor);
        if (executor instanceof org.bukkit.command.TabCompleter completer) {
            command.setTabCompleter(completer);
        }
    }

    private void scheduleTasks() {
        getServer().getScheduler().runTaskTimer(this, jail::tick, 20L, 20L);
        if (config.jailJobsEnabled) {
            // Прораб мог пропасть после рестарта или чистки мира — проверяем.
            getServer().getScheduler().runTaskTimer(this, () -> {
                jailJobs.ensureForeman();
                jailJobs.cleanupLitter();
            }, 100L, 600L);
        }
        getServer().getScheduler().runTaskTimer(this, esp::refresh,
                config.espRefreshSeconds * 20L, config.espRefreshSeconds * 20L);
        getServer().getScheduler().runTaskTimer(this, vanish::tick, 40L, 40L);
        if (config.chatRelayEnabled) {
            getServer().getScheduler().runTaskTimer(this, chatRelay::flush,
                    100L, config.chatRelaySeconds * 20L);
        }
        // Мониторинг опрашиваем мы: обратного вызова у него нет, а таймер на
        // сервере уже есть — заводить ради этого cron на VPS незачем.
        if (config.votePollSeconds > 0) {
            getServer().getScheduler().runTaskTimer(this, this::pollVotes,
                    300L, config.votePollSeconds * 20L);
        }
        getServer().getScheduler().runTaskTimer(this, this::refreshShops,
                400L, config.shopRefreshSeconds * 20L);
        getServer().getScheduler().runTaskTimer(this, inventories::reportAll,
                600L, Math.max(15, config.inventoryReportSeconds) * 20L);
        getServer().getScheduler().runTaskTimer(this, this::reportPlaytime, 1200L, 1200L);
        getServer().getScheduler().runTaskTimer(this, news::poll,
                config.newsPollSeconds * 20L, config.newsPollSeconds * 20L);
        // Техработы проверяем чаще новостей: закрытие сервера не должно ждать минуту.
        getServer().getScheduler().runTaskTimer(this, maintenance::poll, 100L,
                config.maintenancePollSeconds * 20L);
        // Судную ночь спрашиваем в том же ритме: включили в панели — режим у
        // игроков поменялся, не дожидаясь перезахода.
        getServer().getScheduler().runTaskTimer(this, purge::poll, 120L,
                config.purgePollSeconds * 20L);
        // Ловушки X-Ray пишем на диск редко: файл маленький, а терять его при
        // падении сервера нельзя — забытая руда потом подставит честного игрока.
        getServer().getScheduler().runTaskTimer(this, xray::save, 1200L, 1200L);
        // Ночной перезапуск проверяем раз в секунду: предупреждения идут по
        // отметкам вплоть до последней секунды.
        if (config.restartEnabled) {
            getServer().getScheduler().runTaskTimer(this, restart::tick, 20L, 20L);
        }
        // Задания ивента: список забирается с сайта, счётчики уходят пачками.
        quests.start();
        relics.start();
        states.start();
        map.start();
        // Поручения с сайта (очистка инвентаря) забираем в том же ритме, что и новости.
        getServer().getScheduler().runTaskTimer(this, actions::poll,
                config.newsPollSeconds * 20L + 40L, config.newsPollSeconds * 20L);
        // Частицы рисуем четыре раза в секунду: чаще — лишняя нагрузка, реже — рвано.
        getServer().getScheduler().runTaskTimer(this, cosmetics::tick, 20L, 5L);

        // Косметику перечитываем на ходу: игрок надевает её на сайте и ждёт,
        // что она появится в игре, а не после перезахода.
        if (config.cosmeticRefreshSeconds > 0) {
            getServer().getScheduler().runTaskTimer(this, this::refreshCosmetics, 200L,
                    config.cosmeticRefreshSeconds * 20L);
        }

        if (config.sidebarEnabled) {
            getServer().getScheduler().runTaskTimer(this, sidebar::refresh, 60L,
                    config.sidebarRefreshSeconds * 20L);
        }

        if (config.tabEnabled) {
            getServer().getScheduler().runTaskTimer(this, tabList::refresh, 40L,
                    config.tabRefreshSeconds * 20L);
        }
        if (config.giveawayNotifySeconds > 0) {
            getServer().getScheduler().runTaskTimer(this, giveaways::broadcast,
                    config.giveawayNotifySeconds * 20L, config.giveawayNotifySeconds * 20L);
        }
        if (config.sparkEnabled) {
            getServer().getScheduler().runTaskTimer(this, sparks::tick, 60L, 4L);
            getServer().getScheduler().runTaskTimer(this, sparks::spawn,
                    config.sparkIntervalSeconds * 20L, config.sparkIntervalSeconds * 20L);
        }
    }

    /** Раз в минуту отправляем наигранное время — из него считается уровень аккаунта. */
    /**
     * Раз в минуту отдаём наигранное время и признак активности, а в ответ
     * получаем всё для боковой панели. Отдельного запроса за уровнем и балансом
     * не делаем: они и так приходят здесь.
     */
    private void reportPlaytime() {
        List<Map<String, Object>> entries = new ArrayList<>();
        for (Player player : getServer().getOnlinePlayers()) {
            if (!auth.authenticated(player)) continue;
            entries.add(Map.of(
                    "login", Accounts.name(player),
                    "seconds", 60,
                    "active", activity.active(player),
                    // Часы невидимке считаем как всем, а в онлайн на сайте не
                    // показываем: он пришёл смотреть, а не числиться.
                    "hidden", vanish.vanished(player)));
        }
        if (entries.isEmpty()) return;

        api.onMain(api.post("/api/mc/playtime", Map.of("entries", entries)), response -> {
            if (response.get("_status").getAsInt() != 200) return;
            if (!response.has("players") || !response.get("players").isJsonObject()) return;
            JsonObject players = response.getAsJsonObject("players");

            for (Player player : getServer().getOnlinePlayers()) {
                String login = Accounts.name(player);
                if (!players.has(login)) continue;
                JsonObject data = players.getAsJsonObject(login);

                Profile profile = auth.profile(player);
                profile.setLevel(data.get("level").getAsInt());
                profile.setBalanceVc(data.get("balanceVc").getAsInt());
                sidebar.setDaily(player, new Sidebar.Daily(
                        data.get("activeSec").getAsInt(),
                        data.get("goalSec").getAsInt(),
                        data.get("rewarded").getAsBoolean()));

                if (data.has("justRewarded") && data.get("justRewarded").getAsBoolean()) {
                    player.sendMessage(messages.get("daily.done", Map.of(
                            "amount", data.get("rewardVc").getAsString())));
                }

                // Новый уровень пропуска сайт тоже видит первым: опыт за игру
                // начисляется в этом же тике.
                if (data.has("passLevelUp")) {
                    player.sendMessage(messages.get("pass.levelup", Map.of(
                            "level", data.get("passLevelUp").getAsString())));
                    player.playSound(player.getLocation(), org.bukkit.Sound.BLOCK_AMETHYST_BLOCK_CHIME, 0.9f, 1.2f);
                }

                // Награда за уровень приходит здесь же: сайт видит повышение
                // раньше плагина — уровень считается из наигранного времени.
                if (data.has("levelPayout") && data.get("levelPayout").isJsonObject()) {
                    JsonObject payout = data.getAsJsonObject("levelPayout");
                    player.sendMessage(messages.get("level.reward", Map.of(
                            "level", payout.get("toLevel").getAsString(),
                            "amount", payout.get("vc").getAsString())));
                }
            }
        });
    }

    /** Игрок ввёл пароль: подтягиваем профиль и применяем всё, что из него следует. */
    public void onPlayerAuthenticated(Player player) {
        api.onMain(api.get("/api/mc/profile?login=" + Accounts.name(player)), response -> {
            if (!player.isOnline() || response.get("_status").getAsInt() != 200) return;

            // Вернуться по недавней сессии можно без пароля, поэтому бан
            // проверяем здесь: иначе выданный после выхода бан не сработал бы.
            if (response.has("ban") && response.get("ban").isJsonObject()) {
                String reason = response.getAsJsonObject("ban").get("reason").getAsString();
                player.kick(messages.plain("auth.banned", Map.of("reason", reason)));
                return;
            }

            Profile profile = auth.profile(player);
            profile.setAdminLevel(response.get("adminLevel").getAsInt());
            if (response.has("rank") && response.get("rank").isJsonObject()) {
                JsonObject rank = response.getAsJsonObject("rank");
                profile.setRank(
                        rank.get("prefix").isJsonNull() ? null : rank.get("prefix").getAsString(),
                        rank.get("color").isJsonNull() ? null : rank.get("color").getAsString());
            }
            profile.setLevel(response.get("level").getAsInt());
            profile.setBalanceVc(response.get("balanceVc").getAsInt());

            applyRole(player, profile.adminLevel());
            // Проверяем сразу после входа: уровень админки известен только теперь.
            if (maintenance.kickIfNeeded(player)) return;
            // Режим ставим после applyRole: он же решает, кому положен
            // наблюдатель, и судная ночь не должна вытаскивать оттуда админов.
            purge.apply(player);
            // Объявление о входе и автоневидимость админов — здесь: до
            // авторизации уровень админки неизвестен.
            vanish.onAuthenticated(player);
            tabList.welcome(player);
            // Плашку о розыгрыше показываем с задержкой: сразу после входа
            // игрок читает приветствие и подсказки по авторизации.
            getServer().getScheduler().runTaskLater(this, () -> {
                if (player.isOnline()) giveaways.show(player, false);
            }, 100L);

            if (response.has("cosmetics") && response.get("cosmetics").isJsonArray()) {
                cosmetics.apply(player, response.getAsJsonArray("cosmetics"));
                cosmetics.playJoinEffect(player);
            }

            shop.refresh(player);
            homes.refresh(player, null);

            if (response.has("jail") && !response.get("jail").isJsonNull()) {
                JsonObject jailData = response.getAsJsonObject("jail");
                jail.restore(player, jailData);
            }
        });
    }

    private void applyRole(Player player, int adminLevel) {
        esp.applyRole(player, adminLevel);
        refreshDisplayName(player);

        // Администрация всегда в наблюдателе: так проверки не превращаются в игру
        // за одну из сторон, а сам админ не может ничего сломать в мире.
        if (adminLevel >= 2 && config.staffAlwaysSpectator && !jail.isJailed(player)) {
            player.setGameMode(GameMode.SPECTATOR);
        }
    }

    /** Имя в чате и в списке: метка ранга плюс купленный цвет ника. */
    public void refreshDisplayName(Player player) {
        // Метку и её цвет задают в панели, поэтому берём их из профиля. Если
        // сайт ничего не прислал (старый ответ, ранг без метки) — падаем на
        // встроенные названия уровней.
        Profile profile = auth.profile(player);
        String prefix;
        if (profile.rankPrefix() != null && !profile.rankPrefix().isBlank()) {
            String color = profile.rankColor() == null || profile.rankColor().isBlank()
                    ? defaultRankColor(auth.adminLevel(player))
                    : profile.rankColor();
            prefix = "<color:" + color + ">[" + profile.rankPrefix() + "]</color> ";
        } else {
            prefix = switch (auth.adminLevel(player)) {
                case 2 -> "<yellow>[HELPER]</yellow> ";
                case 3 -> "<red>[ADMIN]</red> ";
                case 4 -> "<light_purple>[PR]</light_purple> ";
                case 5 -> "<dark_red>[Chief Admin]</dark_red> ";
                default -> "";
            };
        }

        Component nick = Component.text(player.getName());
        net.kyori.adventure.text.format.TextColor color = cosmetics.nameColor(player);
        nick = color != null ? nick.color(color) : nick.color(net.kyori.adventure.text.format.NamedTextColor.WHITE);

        Component name = prefix.isEmpty() ? nick : Messages.mm(prefix).append(nick);
        // Метка государства — первой: по ней в чате сразу видно, кто чей.
        if (states != null) name = states.tagFor(player).append(name);
        player.displayName(name);
        player.playerListName(name);
    }

    /** Цвет метки, если в панели его не задали. */
    private static String defaultRankColor(int adminLevel) {
        return switch (adminLevel) {
            case 2 -> "#ffe873";
            case 3 -> "#ff6b6b";
            case 4 -> "#d98cff";
            case 5 -> "#a01414";
            default -> "#9aa3b2";
        };
    }

    /**
     * Будит сайт по таймеру: забрать голоса из мониторинга и досверить счета
     * касс. Ни у мониторинга, ни у кассы нельзя полагаться только на их
     * уведомления, а расписание на сервере уже есть.
     */
    private void pollVotes() {
        api.onMain(api.post("/api/mc/votes", Map.of()), response -> {
            if (response.get("_status").getAsInt() == 200) return;
            getLogger().warning("Опрос голосов не прошёл: " + response);
        });
        api.onMain(api.post("/api/mc/payments", Map.of()), response -> {
            if (response.get("_status").getAsInt() == 200) return;
            getLogger().warning("Досверка платежей не прошла: " + response);
        });
    }

    /**
     * Держим кэш покупок свежим. Поручение о покупке приходит и так, но решение
     * о страховке инвентаря принимается в момент смерти, где ждать ответа сайта
     * уже поздно — значит, кэш не должен успевать устареть.
     */
    private void refreshShops() {
        for (Player player : getServer().getOnlinePlayers()) {
            if (auth.authenticated(player)) shop.refresh(player);
        }
    }

    /** Перечитывает косметику всем, кто в сети: набор мог поменяться на сайте. */
    private void refreshCosmetics() {
        for (Player player : getServer().getOnlinePlayers()) {
            if (auth.authenticated(player)) reloadCosmetics(player);
        }
    }

    public void reloadCosmetics(Player player) {
        api.onMain(api.get("/api/mc/profile?login=" + Accounts.name(player)), response -> {
            if (!player.isOnline() || response.get("_status").getAsInt() != 200) return;
            if (response.has("cosmetics") && response.get("cosmetics").isJsonArray()) {
                cosmetics.apply(player, response.getAsJsonArray("cosmetics"));
            }
        });
    }

    public void onPlayerQuit(Player player) {
        sidebar.forget(player);
        activity.forget(player);
        if (auth.authenticated(player)) inventories.report(player);
        jail.syncOnQuit(player);
        cosmetics.forget(player);
        shop.forget(player);
        xray.forget(player);
        caseMenu.forget(player);
        quests.forget(player);
        passMenu.forget(player);
        states.forget(player);
        map.forget(player);
        stateMenu.forget(player);
        homes.forget(player);
        checks.onQuit(player);
        esp.disable(player);
    }

    /** Пишет действие администрации в журнал сайта. */
    public void logAdminAction(Player admin, String action, String targetLogin, Map<String, ?> meta) {
        Map<String, Object> body = new HashMap<>();
        if (admin != null) body.put("actorLogin", Accounts.name(admin));
        body.put("action", action);
        if (targetLogin != null) body.put("targetLogin", targetLogin);
        body.put("meta", meta);
        api.post("/api/mc/audit", body);
    }

    @Override
    public void onDisable() {
        for (Player player : getServer().getOnlinePlayers()) {
            jail.syncOnQuit(player);
        }
        if (cosmetics != null) cosmetics.shutdown();
        if (relics != null) relics.shutdown();
        if (map != null) map.shutdown();
        if (xray != null) xray.save();
    }

    public PluginConfig config() { return config; }
    public ApiClient api() { return api; }
    public AuthManager auth() { return auth; }
    public JailManager jail() { return jail; }
    public EspManager esp() { return esp; }
    public VanishManager vanish() { return vanish; }
    public Sidebar sidebar() { return sidebar; }
    public ActivityTracker activity() { return activity; }
    public InventoryReporter inventories() { return inventories; }
    public ChatRelay chatRelay() { return chatRelay; }
    public CheckManager checks() { return checks; }
    public ReportManager reports() { return reports; }
    public NewsBroadcaster news() { return news; }
    public CosmeticEngine cosmetics() { return cosmetics; }
    public ShopManager shop() { return shop; }

    public HomesManager homes() { return homes; }
    public ActionRunner actions() { return actions; }
    public MaintenanceWatcher maintenance() { return maintenance; }

    public PurgeNight purge() { return purge; }

    public DailyRestart restart() { return restart; }

    public XrayTraps xray() { return xray; }

    public CaseMenu caseMenu() { return caseMenu; }

    public QuestTracker quests() { return quests; }
    public PassMenu passMenu() { return passMenu; }
    public Relics relics() { return relics; }
    public StateManager states() { return states; }
    public MapManager map() { return map; }
    public StateMenu stateMenu() { return stateMenu; }
    public StructureBuilder structures() { return structures; }
    public SparkManager sparks() { return sparks; }
    public GiveawayNotifier giveaways() { return giveaways; }
    public JailJobs jailJobs() { return jailJobs; }
    public CaseShop cases() { return caseShop; }
    public CaseListener caseOpening() { return caseListener; }
    public DiceGame dice() { return dice; }
    public TabList tabList() { return tabList; }
    public NamespacedKey hatKey() { return hatKey; }
    public Messages messages() { return messages; }
}
