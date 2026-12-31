// Builds the 1200x630 social preview from a real headless capture of the galaxy.
// Usage: PLAYWRIGHT_CORE=/path/to/playwright-core node scripts/make-og.mjs [baseUrl]
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const base = process.argv[2] || "http://localhost:4317/solana-quantum-map/";
const root = new URL("../", import.meta.url);
const data = JSON.parse(readFileSync(new URL("public/data/galaxy.json", root), "utf8"));
const total = data.counts?.total ?? data.proposals.length;
const font = (name) => readFileSync(new URL("public/fonts/" + name, root)).toString("base64");

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto(base + "?clean=1&still=1", { waitUntil: "load" });
await page.waitForTimeout(5000);
await page.addStyleTag({ content: ".clean-date, .foot, .demo-open { display: none !important; }" });
const shot = (await page.screenshot({ type: "png" })).toString("base64");

const html = `<!doctype html><html><head><style>
@font-face { font-family: Fraunces; src: url(data:font/woff2;base64,${font("fraunces-latin.woff2")}); }
@font-face { font-family: "Source Sans 3"; src: url(data:font/woff2;base64,${font("source-sans-latin.woff2")}); }
html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #07080d; }
img { position: absolute; inset: 0; width: 1200px; height: 630px; }
.shade { position: absolute; inset: 0; background: linear-gradient(to top, rgba(7,8,13,0.94) 0%, rgba(7,8,13,0.72) 22%, rgba(7,8,13,0) 46%); }
.text { position: absolute; left: 64px; right: 64px; bottom: 46px; color: #f4efe6; }
.eyebrow { margin: 0 0 8px; font: 600 18px "Source Sans 3", sans-serif; letter-spacing: 0.18em; text-transform: uppercase; color: #c4a574; }
h1 { margin: 0; font: 520 76px/1 Fraunces, serif; letter-spacing: -0.02em; }
.sub { margin: 12px 0 0; font: 400 30px "Source Sans 3", sans-serif; color: #e6dccb; }
</style></head><body>
<img src="data:image/png;base64,${shot}" alt="">
<div class="shade"></div>
<div class="text"><p class="eyebrow">Independent community project</p><h1>Solana Quantum Map</h1><p class="sub">${total} Solana proposals as stars</p></div>
</body></html>`;
const out = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await out.setContent(html, { waitUntil: "load" });
await out.evaluate(() => document.fonts.ready);
const png = await out.screenshot({ type: "png" });
writeFileSync(new URL("public/og.png", root), png);
// JPEG keeps the preview small for link unfurlers.
const jpg = await out.screenshot({ type: "jpeg", quality: 88 });
writeFileSync(new URL("public/og.jpg", root), jpg);
await browser.close();
console.log("wrote public/og.jpg and public/og.png with", total, "proposals");
