/**
 * Вертикальный ролик-анонс розыгрыша ножа для TikTok и Reels.
 *
 *   node scripts/giveaway-video/render.mjs [куда.mp4]
 *   PREVIEW=0.5,2,6 node scripts/giveaway-video/render.mjs   — отдельные кадры в PNG
 *
 * Устроен как зимний (scripts/winter-video): браузер снимает scene.html кадр
 * за кадром со своим временем, кадры уходят в ffmpeg трубой, музыка — свой
 * синтез из music.py, чтобы площадки не глушили звук по правообладателю.
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const HERE = import.meta.dirname;
const OUT = process.argv[2] ?? path.join(HERE, "giveaway-announce.mp4");
const FPS = 30;
const DURATION = 16;

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  await page.goto("file://" + path.join(HERE, "scene.html"));
  await page.evaluate(() => document.fonts.ready);

  if (process.env.PREVIEW) {
    for (const t of process.env.PREVIEW.split(",").map(Number)) {
      await page.evaluate((time) => window.render(time), t);
      await page.screenshot({ path: path.join(path.dirname(OUT), `preview-${t}.png`) });
    }
    await browser.close();
    return;
  }

  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "vc-giveaway-"));
  const music = path.join(tmp, "music.wav");
  execFileSync("python3", [path.join(HERE, "music.py"), music, String(DURATION)], { stdio: "inherit" });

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
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`Готово: ${OUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
