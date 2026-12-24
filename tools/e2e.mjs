// Plays through the whole app in a browser with stand-ins for Claude and ElevenLabs. Run "npm run build" first, then:
// node --import tsx tools/e2e.mjs talk|mic|create OUT_DIR [speech.wav]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creation, fakeClaude, fakeEleven } from '../test/fakes.ts';
const { chromium } = createRequire(import.meta.url)('playwright');
const [part, out, wav] = process.argv.slice(2), data = mkdtempSync(join(tmpdir(), 'character-e2e-')), PORT = String(5391 + ['talk', 'mic', 'create'].indexOf(part));
const LONG = 'That is a good question, and it can be meant in two ways. If you ask whether a man can know that God exists, I say yes, for we see that things are moved, and whatever is moved is moved by another. But if you ask whether he can know what God is, I say no, not in this life. We know rather what he is not. And that is already a great deal to know.' + (part === 'mic' ? ' I could say more, and you must stop me if I grow tedious.'.repeat(12) : '');
let heard = 'Wait, Thomas, what about evil?';
const claude = await fakeClaude((b) => (typeof b.system === 'string' && b.system.startsWith('You are Thomas') ? (/evil/.test(JSON.stringify(b.messages.slice(-2))) ? 'Ah. Evil is not a thing, but a good that is missing.' : LONG) : creation(b)), { delay: 12 });
const eleven = await fakeEleven({ hear: () => heard });
const app = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...process.env, PORT, DATA_DIR: data, ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: claude.url, ELEVENLABS_API_KEY: 'test', ELEVENLABS_BASE_URL: eleven.url }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => app.stdout.once('data', r));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(wav ? [`--use-file-for-fake-audio-capture=${wav}%noloop`] : [])] });
const page = await browser.newPage({ viewport: part === 'create' ? { width: 1100, height: 640 } : { width: 640, height: 380 }, permissions: ['microphone'] }), t0 = Date.now(), problems = [];
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GL Driver|GPU stall/.test(m.text()) && problems.push(m.text().slice(0, 300)));
page.on('pageerror', (e) => problems.push(e.message));
const log = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s`, s), shot = (n) => page.screenshot({ path: join(out, `${part}-${n}.png`) });
const check = (ok, what) => { log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) process.exitCode = 1; };
const messages = () => page.evaluate(() => fetch('/api/characters/thomas-aquinas/messages').then((r) => r.json()));
try {
  await page.addInitScript(() => localStorage.setItem('interactive-character', JSON.stringify({ quality: 'low', ambience: true })));
  await page.goto(`http://localhost:${PORT}/`); await page.getByRole('button', { name: /Thomas Aquinas/ }).first().waitFor(); await shot('gallery');
  if (part !== 'create') {
  await page.getByRole('button', { name: /^.*Thomas Aquinas.*friar/ }).click();
  await page.locator('.cover.gone').waitFor({ state: 'attached', timeout: 60000 }); log('entered');
  await page.locator('.bubble:not([hidden]):not(.dots)').waitFor({ timeout: 20000 }); check(/^Peace/.test(await page.locator('.bubble').innerText()), 'he greets the visitor');
  const box = page.getByRole('textbox');
  await box.fill('Can we know that God exists?'); await box.press('Enter');
  await page.waitForFunction(() => /good question.*\bif you ask/i.test(document.querySelector('.bubble')?.textContent ?? ''), null, { timeout: 30000 }); await shot('speaking');
  if (part === 'mic') {
    await page.getByRole('button', { name: 'Microphone' }).click();
    await page.waitForFunction(() => document.querySelector('.state')?.textContent === 'Listening', null, { timeout: 30000 }); check(true, 'speech is noticed'); await shot('listening');
  } else { await box.fill('Wait, Thomas, what about evil?'); await box.press('Enter'); }
  await page.waitForFunction(() => /^Ah\. Evil is not a thing/.test(document.querySelector('.bubble')?.textContent ?? ''), null, { timeout: 30000 });
  let m = await messages(); const cut = m.find((x) => x.text.startsWith('That is a good'));
  check(cut?.interrupted && LONG.startsWith(cut.text) && cut.text.length < LONG.length, `he was cut off after "…${cut?.text.slice(-30)}"`);
  check(claude.requests.at(-1).body.messages.at(-1)?.role === 'system', 'he is told he was cut off');
  await page.waitForFunction(() => /missing\.$/.test(document.querySelector('.bubble')?.textContent ?? ''), null, { timeout: 20000 }); check(true, 'he finishes his answer');
  if (part === 'talk') {
  await page.getByRole('button', { name: 'Speaking aloud' }).click(); const before = eleven.requests.length;
  await box.fill('And in silence?'); await box.press('Enter'); await page.waitForFunction(() => /^That is a good question/.test(document.querySelector('.bubble')?.textContent ?? ''), null, { timeout: 20000 });
  check(eleven.requests.slice(before).every((r) => !r.path.includes('text-to-speech')), 'with the sound off no speech is made, and the bubble still follows');
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Speech bubble' }).click();
  check(await page.getByRole('button', { name: 'Speaking aloud' }).getAttribute('aria-pressed') === 'true', 'one way of answering always stays on');
  await page.getByRole('button', { name: 'Speech bubble' }).click();
  }
  } else {
  await page.getByRole('button', { name: 'Settings' }).click(); await page.locator('.keys .ok').first().waitFor(); await shot('settings');
  await page.getByRole('button', { name: 'Create a character' }).click(); await page.getByLabel('Who would you like').fill('Ada Lovelace'); await shot('create'); await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.waitForFunction(() => document.title === 'Ada Lovelace', null, { timeout: 20000 }); await page.locator('.cover.gone').waitFor({ state: 'attached', timeout: 60000 });
  await page.waitForFunction(() => /Do come in/.test(document.querySelector('.bubble')?.textContent ?? ''), null, { timeout: 20000 }); check(true, 'a new character is made and speaks'); await shot('ada');
  await page.getByRole('button', { name: 'All characters' }).click(); await page.waitForFunction(() => [...document.querySelectorAll('.wall img')].filter((i) => i.naturalWidth).length === 2, null, { timeout: 10000 }); await shot('gallery2'); check(true, 'both have portraits in the gallery');
  }
} catch (e) { console.log('FAIL', e.message); process.exitCode = 1; await shot('failed'); }
console.log(problems.length ? `Browser messages:\n${[...new Set(problems)].join('\n')}` : 'No browser errors');
await browser.close(); app.kill(); claude.close(); eleven.close(); rmSync(data, { recursive: true, force: true });
