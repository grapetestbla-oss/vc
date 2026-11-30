/**
 * Ролик-анонс зимнего обновления: сцены из scene.html, музыка из music.py.
 *
 *   node scripts/winter-video/render.mjs [куда.mp4]
 *   VERTICAL=1 node scripts/winter-video/render.mjs [куда.mp4]   — 1080×1920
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
/** VERTICAL=1 — вертикальный 1080×1920 для TikTok и Reels из тех же сцен. */
const VERTICAL = Boolean(process.env.VERTICAL);
const SIZE = VERTICAL ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
const DURATION = 52;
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
  execFileSync("python3", [path.join(HERE, "music.py"), music, String(DURATION)], { stdio: "inherit" });

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: 1 });
  await page.goto("file://" + path.join(HERE, "scene.html") + (VERTICAL ? "?vertical" : ""));
  await page.evaluate((map) => {
    window.ICONS = map;
    window.placeIcons();
  }, icons());
  await page.evaluate(() => document.fonts.ready);

  // PREVIEW=1,7,12 — снять отдельные кадры в PNG вместо ролика: проверить
  // вёрстку сцен, не дожидаясь полутора тысяч кадров.
  if (process.env.PREVIEW) {
    for (const t of process.env.PREVIEW.split(",").map(Number)) {
      await page.evaluate((time) => window.render(time), t);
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

  const frames = DURATION * FPS;
  for (let frame = 0; frame < frames; frame++) {
    await page.evaluate((t) => window.render(t), frame / FPS);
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
