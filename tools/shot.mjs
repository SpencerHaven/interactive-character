// Renders studio.html with each of the given settings: node tools/shot.mjs out.png '{"look":{...},"a":30}' ['{"..."}' ...]
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const [out, ...specs] = process.argv.slice(2);
const server = await createServer({ server: { port: 0, hmr: false }, logLevel: 'error', optimizeDeps: { entries: ['studio.html'] } });
await server.listen();
const url = `http://localhost:${server.httpServer.address().port}/studio.html`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await Promise.all(specs.map(async (s, i) => {
  const q = JSON.parse(s), [width, height] = q.size ?? (q.scene ? [1280, 720] : [900, 900]);
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: q.dpr ?? 1 });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(`[${i}]`, m.text().slice(0, 1500)));
  page.on('pageerror', (e) => { console.log(`[${i}]`, e.message); page.evaluate((m) => { window.failed = m; }, e.message).catch(() => {}); });
  await page.addInitScript((q) => { window.__studio = q; }, JSON.parse(s));
  await page.goto(url);
  await page.waitForFunction(() => window.ready || window.failed, null, { timeout: 90000 }).catch((e) => console.log(e.message));
  const failed = await page.evaluate(() => window.failed);
  if (failed) console.log(`[${i}]`, failed);
  console.log(i, 'build ms', await page.evaluate(() => Math.round(window.buildMs)));
  await page.locator('canvas').screenshot({ path: out.replace('.png', `-${i}.png`) });
}));
await browser.close(); await server.close();
