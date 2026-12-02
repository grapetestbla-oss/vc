/**
 * Ролик-анонс зимнего обновления: сцены из scene.html, музыка из music.py.
 *
 *   node scripts/winter-video/render.mjs [куда.mp4]
 *   VERTICAL=1 node scripts/winter-video/render.mjs [куда.mp4]   — 1080×1920
 *   VERTICAL=1 CUT=relics node scripts/winter-video/render.mjs   — короткая нарезка (relics, wipe, war)
 *
 * Браузер снимает страницу кадр за кадром: время задаём сами через render(t),
 * поэтому ролик выходит ровным при любой скорости машины, а не дёрганым, как
 * при записи экрана. Кадры уходят в ffmpeg трубой — на диск не ложатся.
 *
 * Иконки — те же пиксельные, что на сайте (RewardIcon.tsx): берём их сетки
 * прямо из исходника, чтобы ролик и сайт не расходились.
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const HERE = import.meta.dirname;
const OUT = process.argv[2] ?? path.join(HERE, "winter-announce.mp4");
const FPS = 30;

/**
 * Короткие нарезки для TikTok: куски общей ленты сцен встык, по 15–18 секунд,
 * каждая открывается своим крючком. Время — в секундах ленты scene.html;
 * края кусков совпадают с краями сцен, где у них и так затемнение.
 */
const CUTS = {
  relics: [[15.5, 21.2], [21, 26.2], [48.5, 52.5]],
  wipe: [[0.3, 5.2], [9.5, 15.2], [48.5, 52.5]],
  war: [[30.8, 36.2], [40.5, 45.2], [45, 48.7], [48.5, 52.5]],
};
/** Текст-крючок первых секунд каждой нарезки. *слово* — золотом. */
const HOOKS = {
  relics: "БУР *3×3*\nВ ВАНИЛЛЕ?!",
  wipe: "НАШ СЕРВЕР\nЗАСЫПАЛО\n*СНЕГОМ* ❄",
  war: "ОСНОВАЛ\nГОСУДАРСТВО —\nОБЪЯВИЛ *ВОЙНУ* ⚔",
};

const CUT = process.env.CUT ? CUTS[process.env.CUT] : null;
if (process.env.CUT && !CUT) throw new Error(`Нет нарезки ${process.env.CUT}: ${Object.keys(CUTS).join(", ")}`);
/** VERTICAL=1 — вертикальный 1080×1920 для TikTok и Reels из тех же сцен. */
const VERTICAL = Boolean(process.env.VERTICAL);
const SIZE = VERTICAL ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
const FULL = 52;
const TMP = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "vc-winter-"));

function icons() {
  const source = fs.readFileSync(path.join(HERE, "../../src/components/RewardIcon.tsx"), "utf8");
  const palette = Object.fromEntries(
    [...source.slice(source.indexOf("const PALETTE"), source.indexOf("const ICONS")).matchAll(/(\w): "(#[0-9a-f]+)"/gi)].map(
      (match) => [match[1], match[2]],
    ),
  );
  const block = source.slice(source.indexOf("const ICONS"), source.indexOf("const RELIC_ICONS"));
  const result = {};
  for (const [, name, body] of block.matchAll(/(\w+): \[\n([\s\S]*?)\n {2}\],/g)) {
    const rows = [...body.matchAll(/"([^"]*)"/g)].map((match) => match[1]);
    let rects = "";
    rows.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        const color = palette[ch] ?? palette[ch.toLowerCase()];
        if (ch !== "." && color) rects += `<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${color}"/>`;
      });
    });
    result[name] = `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">${rects}</svg>`;
  }
  return result;
}

async function main() {
  const music = path.join(TMP, "music.wav");
  // Кадры ленты: целиком или кусками нарезки.
  const times = [];
  for (const [from, to] of CUT ?? [[0, FULL]]) {
    for (let t = from; t < to - 1e-6; t += 1 / FPS) times.push(t);
  }
  const duration = times.length / FPS;
  execFileSync(
    "python3",
    [path.join(HERE, "music.py"), music, String(Math.ceil(duration) + 1), ...(CUT ? ["nointro"] : [])],
    { stdio: "inherit" },
  );

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: 1 });
  await page.goto("file://" + path.join(HERE, "scene.html") + (VERTICAL ? "?vertical" : ""));
  await page.evaluate((map) => {
    window.ICONS = map;
    window.placeIcons();
  }, icons());
  await page.evaluate(() => document.fonts.ready);
  const hook = CUT ? HOOKS[process.env.CUT] : null;
  if (hook) await page.evaluate((text) => window.setHook(text), hook);

  // PREVIEW=1,7,12 — снять отдельные кадры в PNG вместо ролика: проверить
  // вёрстку сцен, не дожидаясь полутора тысяч кадров.
  if (process.env.PREVIEW) {
    for (const t of process.env.PREVIEW.split(",").map(Number)) {
      // В нарезке PREVIEW — секунды от начала ролика, чтобы видеть крючок.
      await page.evaluate(
        ([time, withHook]) => {
          window.render(time);
          if (withHook) window.renderHook(time);
        },
        [CUT ? times[Math.min(times.length - 1, Math.round(t * FPS))] : t, Boolean(hook)],
      );
      if (CUT) await page.evaluate((elapsed) => window.renderHook(elapsed), t);
      await page.screenshot({ path: path.join(path.dirname(OUT), `preview-${t}.png`) });
    }
    await browser.close();
    return;
  }

  const ffmpeg = spawn(
    "ffmpeg",
    [
      "-y", "-loglevel", "error",
      "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
      "-i", music,
      "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart",
      OUT,
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );

  const frames = times.length;
  for (let frame = 0; frame < frames; frame++) {
    await page.evaluate(
      ([t, elapsed, withHook]) => {
        window.render(t);
        if (withHook) window.renderHook(elapsed);
      },
      [times[frame], frame / FPS, Boolean(hook)],
    );
    const shot = await page.screenshot({ type: "jpeg", quality: 92 });
    if (!ffmpeg.stdin.write(shot)) await new Promise((resolve) => ffmpeg.stdin.once("drain", resolve));
    if (frame % (FPS * 5) === 0) console.log(`кадр ${frame}/${frames}`);
  }
  ffmpeg.stdin.end();
  await new Promise((resolve, reject) => ffmpeg.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`)))));
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`Готово: ${OUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
