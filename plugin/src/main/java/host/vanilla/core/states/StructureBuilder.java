package host.vanilla.core.states;

import host.vanilla.core.VanillaCorePlugin;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.Particle;
import org.bukkit.Sound;
import org.bukkit.Tag;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.data.Ageable;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.type.Farmland;
import org.bukkit.entity.Player;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;

/**
 * Постройки карты в мире: не одинокий блок-ядро, а здание вокруг него —
 * ратуша, сторожевая башня, плавильня, ферма, причал с маяком, ракетная шахта.
 *
 * Здание растёт слоями на глазах у игрока, снизу вверх, за несколько секунд:
 * постройку покупают за казну всего государства, и момент должен ощущаться.
 *
 * Чужое не затирается никогда. Шаблон ставится только поверх воздуха и
 * природных блоков (земля, камень, трава, листва, вода); всё остальное —
 * чья-то постройка — пропускается. А если в месте стройки чужих блоков много,
 * стройка отменяется ещё до запроса к сайту: казна не тратится, игрок ищет
 * место посвободнее. Приватов нет, но и сносить соседа покупкой нельзя.
 *
 * Ориентация одна и та же (вход на юг): тогда руины после ракеты или
 * диверсии восстанавливаются из того же шаблона по одной точке ядра, и
 * хранить на сайте форму здания не нужно.
 */
public final class StructureBuilder {

    /** Сколько чужих блоков в площадке ещё терпим: забор соседа на краю — не повод отказывать. */
    private static final int CROWD_LIMIT = 12;
    private static final int BUILD_TICKS = 120;

    private static final Set<Material> NATURAL = EnumSet.of(
            Material.AIR, Material.CAVE_AIR, Material.WATER, Material.LAVA,
            Material.DIRT, Material.GRASS_BLOCK, Material.COARSE_DIRT, Material.PODZOL, Material.ROOTED_DIRT,
            Material.MYCELIUM, Material.MUD, Material.CLAY, Material.DIRT_PATH,
            Material.STONE, Material.ANDESITE, Material.DIORITE, Material.GRANITE, Material.DEEPSLATE,
            Material.TUFF, Material.CALCITE, Material.GRAVEL, Material.SAND, Material.RED_SAND,
            Material.SANDSTONE, Material.RED_SANDSTONE, Material.TERRACOTTA,
            Material.SNOW, Material.SNOW_BLOCK, Material.POWDER_SNOW, Material.ICE, Material.PACKED_ICE, Material.BLUE_ICE,
            Material.SHORT_GRASS, Material.TALL_GRASS, Material.FERN, Material.LARGE_FERN, Material.DEAD_BUSH,
            Material.SEAGRASS, Material.TALL_SEAGRASS, Material.KELP, Material.KELP_PLANT, Material.SWEET_BERRY_BUSH,
            Material.COAL_ORE, Material.IRON_ORE, Material.COPPER_ORE);

    public record Piece(int dx, int dy, int dz, BlockData data) {}

    private final VanillaCorePlugin plugin;

    public StructureBuilder(VanillaCorePlugin plugin) {
        this.plugin = plugin;
    }

    static boolean natural(Block block) {
        Material type = block.getType();
        return NATURAL.contains(type) || block.isReplaceable() || Tag.LEAVES.isTagged(type)
                || Tag.FLOWERS.isTagged(type) || Tag.SAPLINGS.isTagged(type);
    }

    /** Радиус площадки по типу — чтобы проверить место до оплаты. */
    public static int radius(String kind) {
        return switch (kind) {
            case "CITY", "FARM" -> 5;
            case "PORT" -> 4;
            case "MINE", "SILO" -> 4;
            default -> 3;
        };
    }

    /** null — место годится; иначе — что мешает. */
    public String checkSpace(String kind, Location core) {
        List<Piece> pieces = template(kind);
        int crowd = 0;
        for (Piece piece : pieces) {
            Block block = core.getBlock().getRelative(piece.dx(), piece.dy(), piece.dz());
            if (!natural(block) && !(piece.dx() == 0 && piece.dy() == 0 && piece.dz() == 0)) crowd++;
        }
        if (crowd > CROWD_LIMIT) {
            int size = radius(kind) * 2 + 1;
            return "Тут тесно: постройке нужна площадка " + size + "×" + size + " без чужих построек. Мешает блоков: " + crowd;
        }
        return null;
    }

    /** Строит здание слоями. Ядро уже стоит — шаблон его не трогает. */
    public void build(String kind, Location core, Player builder) {
        World world = core.getWorld();
        List<Piece> pieces = new ArrayList<>(template(kind));
        pieces.addAll(foundation(kind, core));
        pieces.removeIf(piece -> piece.dx() == 0 && piece.dy() == 0 && piece.dz() == 0);
        // Снизу вверх, внутри слоя — от центра к краям: здание «вырастает».
        pieces.sort(Comparator.comparingInt(Piece::dy).thenComparingInt(p -> p.dx() * p.dx() + p.dz() * p.dz()));

        // Игрок стоит в центре будущего здания — выводим его к входу.
        if (builder != null && builder.isOnline()) {
            builder.teleport(core.clone().add(0.5, 0, radius(kind) + 2.5).setDirection(core.toVector().subtract(core.clone().add(0, 0, radius(kind) + 2).toVector())));
        }

        int perTick = Math.max(1, (int) Math.ceil(pieces.size() / (double) BUILD_TICKS));
        for (int tick = 0; tick * perTick < pieces.size(); tick++) {
            final int from = tick * perTick;
            plugin.getServer().getScheduler().runTaskLater(plugin, () -> {
                if (!core.isChunkLoaded()) return;
                int to = Math.min(pieces.size(), from + perTick);
                for (int i = from; i < to; i++) {
                    Piece piece = pieces.get(i);
                    Block block = core.getBlock().getRelative(piece.dx(), piece.dy(), piece.dz());
                    if (!natural(block)) continue;
                    block.setBlockData(piece.data(), false);
                    if (i == from) {
                        world.spawnParticle(Particle.CLOUD, block.getLocation().add(0.5, 0.5, 0.5), 3, 0.2, 0.2, 0.2, 0.01);
                        world.playSound(block.getLocation(), piece.data().getSoundGroup().getPlaceSound(), 0.7f, 1f);
                    }
                }
                if (to == pieces.size()) {
                    world.spawnParticle(Particle.TOTEM_OF_UNDYING, core.clone().add(0.5, 3, 0.5), 120, 3, 3, 3, 0.3);
                    world.playSound(core, Sound.UI_TOAST_CHALLENGE_COMPLETE, 1f, 1f);
                }
            }, 10L + tick);
        }
    }

    /**
     * Руины: половина блоков здания исчезает, кое-где огонь. Только те блоки,
     * что до сих пор совпадают с шаблоном, — достроенное игроками не трогаем.
     */
    public void ruin(String kind, Location core) {
        if (!core.isChunkLoaded()) return;
        Random random = new Random(core.getBlockX() * 31L + core.getBlockZ());
        for (Piece piece : template(kind)) {
            Block block = core.getBlock().getRelative(piece.dx(), piece.dy(), piece.dz());
            if (block.getType() != piece.data().getMaterial() || block.getType().isAir()) continue;
            double roll = random.nextDouble();
            if (roll < 0.5) block.setType(Material.AIR, false);
            else if (roll < 0.6 && block.getRelative(0, 1, 0).getType().isAir() && block.getType().isSolid()) {
                block.getRelative(0, 1, 0).setType(Material.FIRE);
            }
        }
        core.getWorld().spawnParticle(Particle.LARGE_SMOKE, core.clone().add(0.5, 2, 0.5), 200, 3, 2, 3, 0.02);
    }

    // ─────────────────────────────── шаблоны ───────────────────────────────

    /** Фундамент: столбы под площадкой до земли, чтобы здание на склоне не висело. */
    private List<Piece> foundation(String kind, Location core) {
        int r = radius(kind);
        BlockData stone = Material.COBBLESTONE.createBlockData();
        List<Piece> list = new ArrayList<>();
        for (int dx = -r; dx <= r; dx++) {
            for (int dz = -r; dz <= r; dz++) {
                for (int dy = -2; dy >= -7; dy--) {
                    Block block = core.getBlock().getRelative(dx, dy, dz);
                    if (block.getType().isSolid() && !block.isLiquid()) break;
                    list.add(new Piece(dx, dy, dz, stone));
                }
            }
        }
        return list;
    }

    public List<Piece> template(String kind) {
        Shape shape = new Shape();
        switch (kind) {
            case "CITY" -> city(shape);
            case "OUTPOST" -> outpost(shape);
            case "MINE" -> mine(shape);
            case "FARM" -> farm(shape);
            case "PORT" -> port(shape);
            case "SILO" -> silo(shape);
            default -> { }
        }
        return shape.pieces();
    }

    /** Ратуша на площади: каменный пол, дом 7×7 с окнами, крыша ступенями и башенка с фонарём. */
    private static void city(Shape s) {
        s.floor(5, -1, Material.STONE_BRICKS, Material.POLISHED_ANDESITE);
        s.clear(5, 0, 12);
        for (int y = 0; y < 5; y++) {
            for (int dx = -3; dx <= 3; dx++) {
                for (int dz = -3; dz <= 3; dz++) {
                    boolean edge = Math.abs(dx) == 3 || Math.abs(dz) == 3;
                    if (!edge) continue;
                    boolean corner = Math.abs(dx) == 3 && Math.abs(dz) == 3;
                    boolean window = !corner && (y == 2 || y == 3) && (dx == 0 || dz == 0 || Math.abs(dx) == 2 || Math.abs(dz) == 2) && (dx + dz) % 2 == 0;
                    boolean door = dz == 3 && dx == 0 && y < 2;
                    if (door) continue;
                    s.set(dx, y, dz, corner ? Material.STRIPPED_SPRUCE_LOG : window ? Material.GLASS_PANE : Material.SPRUCE_PLANKS);
                }
            }
        }
        for (int dx = -2; dx <= 2; dx++) for (int dz = -2; dz <= 2; dz++) s.set(dx, -1, dz, Material.DARK_OAK_PLANKS);
        // Крыша — сужающимися ярусами.
        for (int layer = 0; layer < 4; layer++) {
            int r = 4 - layer;
            for (int dx = -r; dx <= r; dx++) for (int dz = -r; dz <= r; dz++) {
                if (Math.abs(dx) == r || Math.abs(dz) == r || layer == 3) s.set(dx, 5 + layer, dz, Material.DEEPSLATE_TILES);
            }
        }
        for (int y = 9; y <= 11; y++) s.set(0, y, 0, Material.STONE_BRICKS);
        s.set(0, 12, 0, Material.LANTERN);
        s.set(0, 4, 0, Material.LANTERN);
        // Фонари на углах площади.
        for (int[] c : new int[][]{{-5, -5}, {5, -5}, {-5, 5}, {5, 5}}) {
            s.set(c[0], 0, c[1], Material.SPRUCE_FENCE);
            s.set(c[0], 1, c[1], Material.SPRUCE_FENCE);
            s.set(c[0], 2, c[1], Material.LANTERN);
        }
        s.set(0, 0, 4, Material.AIR);
        s.set(0, 1, 4, Material.AIR);
    }

    /** Сторожевая башня 5×5 высотой в шесть блоков, наверху площадка с перилами. */
    private static void outpost(Shape s) {
        s.floor(3, -1, Material.COBBLESTONE, Material.MOSSY_COBBLESTONE);
        s.clear(2, 0, 9);
        for (int y = 0; y < 6; y++) {
            for (int dx = -2; dx <= 2; dx++) for (int dz = -2; dz <= 2; dz++) {
                boolean edge = Math.abs(dx) == 2 || Math.abs(dz) == 2;
                if (!edge) continue;
                if (dz == 2 && dx == 0 && y < 2) continue; // вход
                boolean loop = y == 4 && (dx == 0 || dz == 0);
                s.set(dx, y, dz, loop ? Material.AIR : (Math.abs(dx) == 2 && Math.abs(dz) == 2) ? Material.STRIPPED_OAK_LOG : Material.COBBLESTONE);
            }
        }
        for (int y = 1; y < 6; y++) s.set(0, y, -1, Material.LADDER);
        for (int dx = -3; dx <= 3; dx++) for (int dz = -3; dz <= 3; dz++) {
            s.set(dx, 6, dz, Material.SPRUCE_PLANKS);
            if (Math.abs(dx) == 3 || Math.abs(dz) == 3) s.set(dx, 7, dz, Material.SPRUCE_FENCE);
        }
        s.set(0, 6, -1, Material.AIR);
        s.set(0, 7, 0, Material.CAMPFIRE);
        for (int y = 7; y <= 9; y++) s.set(3, y, 3, Material.SPRUCE_FENCE);
        s.set(3, 10, 3, Material.RED_WOOL);
    }

    /** Плавильня: каменный дом с открытым фасадом, кирпичная труба с дымом, рельсы к входу. */
    private static void mine(Shape s) {
        s.floor(4, -1, Material.COBBLESTONE, Material.GRAVEL);
        s.clear(4, 0, 9);
        for (int y = 0; y < 4; y++) {
            for (int dx = -3; dx <= 3; dx++) for (int dz = -3; dz <= 3; dz++) {
                boolean edge = Math.abs(dx) == 3 || Math.abs(dz) == 3;
                if (!edge || (dz == 3 && Math.abs(dx) <= 1 && y < 3)) continue;
                s.set(dx, y, dz, Math.abs(dx) == 3 && Math.abs(dz) == 3 ? Material.OAK_LOG : Material.STONE_BRICKS);
            }
        }
        for (int dx = -3; dx <= 3; dx++) for (int dz = -3; dz <= 3; dz++) s.set(dx, 4, dz, Material.STONE_BRICK_SLAB);
        for (int y = 0; y <= 7; y++) s.set(2, y, -2, Material.BRICKS);
        s.set(2, 8, -2, Material.CAMPFIRE);
        s.set(-2, 0, -2, Material.FURNACE);
        s.set(-1, 0, -2, Material.SMITHING_TABLE);
        s.set(1, 0, -2, Material.ANVIL);
        s.set(0, 3, 0, Material.LANTERN);
        for (int dz = 1; dz <= 4; dz++) s.set(0, 0, dz, Material.RAIL);
        s.set(-4, 0, 4, Material.COAL_BLOCK);
        s.set(4, 0, 4, Material.IRON_BLOCK);
    }

    /** Ферма: изгородь, грядки вокруг канала с водой, стога сена и пугало. */
    private static void farm(Shape s) {
        s.clear(5, 0, 4);
        for (int dx = -5; dx <= 5; dx++) for (int dz = -5; dz <= 5; dz++) {
            boolean edge = Math.abs(dx) == 5 || Math.abs(dz) == 5;
            if (edge) {
                s.set(dx, -1, dz, Material.GRASS_BLOCK);
                if (!(dz == 5 && dx == 0)) s.set(dx, 0, dz, Material.OAK_FENCE);
                continue;
            }
            if (dx == 0) {
                s.set(dx, -1, dz, Material.WATER);
                continue;
            }
            if (Math.abs(dx) == 4) {
                s.set(dx, -1, dz, Material.DIRT_PATH);
                continue;
            }
            s.set(dx, -1, dz, Material.FARMLAND);
            Material crop = Math.abs(dx) == 1 ? Material.WHEAT : Math.abs(dx) == 2 ? Material.CARROTS : Material.POTATOES;
            s.set(dx, 0, dz, crop);
        }
        s.set(0, 0, 5, Material.OAK_FENCE_GATE);
        s.set(0, -1, 0, Material.OAK_PLANKS); // под ядром — не вода
        for (int[] c : new int[][]{{-4, -4}, {4, -4}}) {
            s.set(c[0], 0, c[1], Material.HAY_BLOCK);
            s.set(c[0], 1, c[1], Material.HAY_BLOCK);
        }
        s.set(4, 0, 4, Material.OAK_FENCE);
        s.set(4, 1, 4, Material.HAY_BLOCK);
        s.set(4, 2, 4, Material.CARVED_PUMPKIN);
    }

    /** Причал: настил, пирс на юг и маяк на углу. */
    private static void port(Shape s) {
        s.clear(4, 0, 6);
        for (int dx = -4; dx <= 4; dx++) for (int dz = -4; dz <= 4; dz++) {
            s.set(dx, -1, dz, (dx + dz) % 2 == 0 ? Material.SPRUCE_PLANKS : Material.STRIPPED_SPRUCE_WOOD);
        }
        for (int dz = 5; dz <= 12; dz++) {
            for (int dx = -1; dx <= 1; dx++) s.set(dx, -1, dz, Material.SPRUCE_PLANKS);
            if (dz % 3 == 0) {
                s.set(-2, -1, dz, Material.SPRUCE_LOG);
                s.set(2, -1, dz, Material.SPRUCE_LOG);
                s.set(-2, 0, dz, Material.SPRUCE_FENCE);
                s.set(2, 0, dz, Material.SPRUCE_FENCE);
                s.set(2, 1, dz, Material.LANTERN);
            }
        }
        for (int y = 0; y <= 7; y++) {
            Material ring = y % 2 == 0 ? Material.WHITE_CONCRETE : Material.RED_CONCRETE;
            s.set(-4, y, -4, ring);
        }
        s.set(-4, 8, -4, Material.SEA_LANTERN);
        s.set(-4, 9, -4, Material.RED_CONCRETE);
        s.set(3, 0, -3, Material.BARREL);
        s.set(3, 1, -3, Material.BARREL);
        s.set(2, 0, -3, Material.BARREL);
    }

    /** Ракетная шахта: бункер из глубинного сланца и ракета над ядром со стапелем. */
    private static void silo(Shape s) {
        s.floor(4, -1, Material.POLISHED_BLACKSTONE, Material.POLISHED_BLACKSTONE_BRICKS);
        s.clear(4, 0, 12);
        for (int dx = -4; dx <= 4; dx++) for (int dz = -4; dz <= 4; dz++) {
            boolean edge = Math.abs(dx) == 4 || Math.abs(dz) == 4;
            if (!edge) continue;
            for (int y = 0; y < 2; y++) {
                if (dz == 4 && Math.abs(dx) <= 1) continue;
                s.set(dx, y, dz, y == 1 && (dx + dz) % 2 == 0 ? Material.IRON_BARS : Material.DEEPSLATE_BRICKS);
            }
        }
        // Ракета: корпус, полоса, нос и стабилизаторы.
        for (int y = 1; y <= 7; y++) s.set(0, y, 0, y == 4 ? Material.RED_CONCRETE : Material.WHITE_CONCRETE);
        s.set(0, 8, 0, Material.RED_CONCRETE);
        s.set(0, 9, 0, Material.LIGHTNING_ROD);
        for (int[] f : new int[][]{{1, 0}, {-1, 0}, {0, 1}, {0, -1}}) {
            s.set(f[0], 1, f[1], Material.RED_CONCRETE);
            s.set(f[0], 2, f[1], Material.RED_CONCRETE);
        }
        // Стапель рядом.
        for (int y = 0; y <= 8; y++) s.set(2, y, 0, Material.IRON_BARS);
        s.set(2, 9, 0, Material.REDSTONE_LAMP);
        s.set(1, 6, 0, Material.IRON_CHAIN);
        s.set(-3, 0, -3, Material.TNT);
        s.set(3, 0, -3, Material.TNT);
    }

    /** Набор деталей с перезаписью по координате: последняя поставленная деталь главнее. */
    private static final class Shape {
        private final Map<Long, Piece> pieces = new LinkedHashMap<>();

        void set(int dx, int dy, int dz, Material material) {
            BlockData data = material.createBlockData();
            if (data instanceof Ageable crop) crop.setAge(Math.min(1, crop.getMaximumAge()));
            if (data instanceof org.bukkit.block.data.Directional facing && material == Material.LADDER) facing.setFacing(org.bukkit.block.BlockFace.SOUTH);
            if (data instanceof Farmland land) land.setMoisture(land.getMaximumMoisture());
            if (data instanceof org.bukkit.block.data.type.Campfire fire) fire.setSignalFire(true);
            pieces.put(key(dx, dy, dz), new Piece(dx, dy, dz, data));
        }

        void floor(int r, int dy, Material main, Material accent) {
            for (int dx = -r; dx <= r; dx++) for (int dz = -r; dz <= r; dz++) {
                set(dx, dy, dz, (dx * 7 + dz * 13) % 5 == 0 ? accent : main);
            }
        }

        /** Расчистка над площадкой: трава и сугробы не должны торчать сквозь пол здания. */
        void clear(int r, int from, int to) {
            for (int dy = from; dy <= to; dy++) for (int dx = -r; dx <= r; dx++) for (int dz = -r; dz <= r; dz++) {
                pieces.putIfAbsent(key(dx, dy, dz), new Piece(dx, dy, dz, Material.AIR.createBlockData()));
            }
        }

        private static long key(int dx, int dy, int dz) {
            return ((long) (dx + 512) << 20) | ((long) (dy + 512) << 10) | (dz + 512);
        }

        List<Piece> pieces() {
            return new ArrayList<>(pieces.values());
        }
    }
}
