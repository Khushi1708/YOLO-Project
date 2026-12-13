#!/usr/bin/env node
/**
 * Records a short demo video of the running app, for the README / portfolio.
 * Dev-only tool; the site itself needs none of this.
 *
 *   npm i -D playwright && npx playwright install chromium     (one time)
 *   python serve.py &                                           (or any static server)
 *   node scripts/record-demo.mjs path/to/people.mp4 [seconds]   (a clip with people walking works best)
 *
 * Writes demo/demo.webm. Convert to a GIF with ffmpeg:
 *   ffmpeg -i demo/demo.webm -vf "fps=12,scale=800:-1:flags=lanczos" -loop 0 demo/demo.gif
 *
 * The clip is fed to the page through Chromium's fake webcam, so the app is used exactly as with a real camera.
 * Use footage you have the right to publish. Faces are visible unless you switch on "Blur people" in the app first.
 */
import { chromium } from "playwright";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const clip = process.argv[2];
const seconds = Number(process.argv[3]) || 15;
const url = process.env.DEMO_URL || "http://localhost:8000/";
if (!clip || !existsSync(clip)) {
  console.error("Usage: node scripts/record-demo.mjs <video.mp4|.y4m|.mjpeg> [seconds]");
  process.exit(1);
}
mkdirSync("demo", { recursive: true });

const browser = await chromium.launch({
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-video-capture=${resolve(clip)}`,
    "--enable-unsafe-webgpu", "--enable-features=Vulkan",
  ],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 }, permissions: ["camera"], recordVideo: { dir: "demo", size: { width: 1280, height: 760 } } });
const page = await ctx.newPage();
await page.goto(url);
await page.waitForFunction(() => /ready/i.test(document.getElementById("modelPillText")?.textContent || ""), null, { timeout: 120000 });
await page.getByRole("link", { name: /workspace/i }).click();
await page.getByRole("button", { name: /^start/i }).first().click();
await page.waitForTimeout(seconds * 1000);
await ctx.close();   // finalises the .webm
await browser.close();
console.log("Saved the recording in ./demo (rename the newest .webm to demo.webm).");
