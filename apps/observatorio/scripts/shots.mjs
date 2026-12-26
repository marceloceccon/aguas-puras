// Take screenshots of the built site with a Chromium that is already on this
// machine. For the builder's own checking: nothing here is committed, and the
// machine has no GPU, so 3D frames are rendered in software.
//
//   node scripts/shots.mjs /                 one page, desktop size
//   node scripts/shots.mjs --mobile /tabela/ phone size
//   SHOT_WAIT=6000 node scripts/shots.mjs "/?intro=0&q=low"
//
// Chromium is found through PLAYWRIGHT_CHROMIUM or the Playwright cache. This
// script never downloads a browser.

import { createReadStream, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(APP, "out");
const SHOTS = join(APP, "shots");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".txt": "text/plain", ".bin": "application/octet-stream", ".woff2": "font/woff2" };

function findChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM) return process.env.PLAYWRIGHT_CHROMIUM;
  const cache = join(homedir(), ".cache", "ms-playwright");
  const dirs = existsSync(cache) ? readdirSync(cache).sort().reverse() : [];
  // The headless shell needs fewer system libraries than the full browser.
  for (const [pattern, exe] of [[/^chromium_headless_shell-\d+$/, "chrome-headless-shell"], [/^chromium-\d+$/, "chrome"]]) {
    for (const d of dirs.filter((x) => pattern.test(x))) {
      for (const sub of readdirSync(join(cache, d))) {
        const file = join(cache, d, sub, exe);
        if (existsSync(file)) return file;
      }
    }
  }
  throw new Error("no Chromium found; set PLAYWRIGHT_CHROMIUM to an executable");
}

function serve() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
      if (path.includes("..")) return res.writeHead(400).end();
      let file = join(OUT, path);
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      if (!existsSync(file)) return res.writeHead(404).end("not found");
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
      createReadStream(file).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

const args = process.argv.slice(2);
const mobile = args.includes("--mobile");
const full = args.includes("--full");
const paths = args.filter((a) => !a.startsWith("--"));
if (!paths.length) paths.push("/");
mkdirSync(SHOTS, { recursive: true });

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: findChromium(), args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const context = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
let failed = false;
for (const path of paths) {
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + path, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForTimeout(Number(process.env.SHOT_WAIT ?? 1500));
  if (process.env.SHOT_CLICK) await page.click(process.env.SHOT_CLICK).catch((e) => errors.push(`click: ${e.message}`));
  if (process.env.SHOT_CLICK) await page.waitForTimeout(Number(process.env.SHOT_WAIT2 ?? 1500));
  const name = (path.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "home") + (mobile ? "_m" : "") + ".png";
  await page.screenshot({ path: join(SHOTS, name), fullPage: full });
  console.log(`${name}${errors.length ? "  ERRORS: " + errors.slice(0, 5).join(" | ") : ""}`);
  if (errors.length) failed = true;
  await page.close();
}
await browser.close();
server.close();
process.exit(failed ? 1 : 0);
