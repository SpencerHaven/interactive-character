import Anthropic from '@anthropic-ai/sdk';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createApp } from '../server/app';
import { toTurns } from '../server/chat';
import { config } from '../server/config';
import { slug } from '../server/create';
import { Eleven } from '../server/eleven';
import { FileStore } from '../server/store';
import { creation, fakeClaude, fakeEleven, type Fake } from './fakes';

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); });

async function setup(answer: (b: any) => string = () => 'Good day to you.', o: { delay?: number; stop?: (b: any) => string; eleven?: Parameters<typeof fakeEleven>[0]; noVoice?: boolean } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'character-')), claude = await fakeClaude(answer, o), voices = await fakeEleven(o.eleven);
  cleanup.push(() => rm(dir, { recursive: true, force: true }), claude.close, voices.close);
  const store = new FileStore(dir, 'seeds'), cfg = { ...config, elevenKey: o.noVoice ? '' : 'k', elevenBase: voices.url, allowedHosts: [] };
  const app = createApp({ store, cfg, eleven: new Eleven(cfg), claude: () => new Anthropic({ apiKey: 'test', baseURL: claude.url, maxRetries: 0 }), claudeReady: () => true });
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) => app.request(`http://localhost${path}`, { method, headers: { host: 'localhost', 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal });
  return { store, claude, voices, req, dir };
}
const A = '/api/characters/thomas-aquinas';
const chat = (id: string, text = 'Hello') => ({ id, text, replyId: `r-${id}` });
const turns = (f: Fake) => f.requests.at(-1)!.body.messages.map((m: any) => [m.role, m.content]);

test('the app comes with Thomas Aquinas, and keeps his dossier to itself', async () => {
  const { req } = await setup(), list = await (await req('GET', '/api/characters')).json() as any[];
  expect(list.map((c) => c.name)).toEqual(['Thomas Aquinas']);
  expect(list[0].persona).toBeUndefined(); expect(list[0].voice.ready).toBe(false);
});

test('a conversation is sent, streamed and remembered', async () => {
  const { req, claude, store } = await setup();
  await req('POST', `${A}/greet`, { id: 'g' });
  const out = await (await req('POST', `${A}/chat`, chat('1'))).text();
  expect(out).toContain('event: done');
  expect((await store.messages('thomas-aquinas')).map((m) => [m.id, m.role])).toEqual([['g', 'assistant'], ['1', 'user'], ['r-1', 'assistant']]);
  const sent = claude.requests[0].body;
  expect(sent.system).toContain('You are Thomas Aquinas'); expect(sent.system).toContain('Reginald');
  expect(sent).not.toHaveProperty('temperature'); expect(sent.stream).toBe(true);
  expect(turns(claude)[0][0]).toBe('user'); expect(turns(claude).at(-1)).toEqual(['user', 'Hello']);
});

test('after an interruption he remembers only what was heard, and knows he was cut off', async () => {
  const { req, claude, store } = await setup(() => 'One two three four five six.');
  await (await req('POST', `${A}/chat`, chat('1'))).text();
  await req('POST', `${A}/cut`, { id: 'r-1', after: '1', text: 'One two' });
  await (await req('POST', `${A}/chat`, chat('2', 'Wait'))).text();
  expect(turns(claude)).toEqual([['user', 'Hello'], ['assistant', 'One two…'], ['user', 'Wait'], ['system', expect.stringContaining('last words they heard')]]);
  expect((await store.messages('thomas-aquinas')).find((m) => m.id === 'r-1')).toMatchObject({ text: 'One two', interrupted: true });
});

test('what was heard wins, even when the cut arrives before the reply is saved', async () => {
  const { req, store } = await setup(() => 'one two three four five six seven eight nine ten', { delay: 25 });
  const running = req('POST', `${A}/chat`, chat('1')).then((r) => r.text());
  await new Promise((r) => setTimeout(r, 90));
  await req('POST', `${A}/cut`, { id: 'r-1', after: '1', text: 'one' });
  await running;
  expect((await store.messages('thomas-aquinas')).map((m) => m.text)).toEqual(['Hello', 'one']);
});

test('a reply nobody heard leaves no trace', async () => {
  const { req, store } = await setup();
  await (await req('POST', `${A}/chat`, chat('1'))).text();
  await req('POST', `${A}/cut`, { id: 'r-1', after: '1', text: '' });
  expect((await store.messages('thomas-aquinas')).map((m) => m.id)).toEqual(['1']);
});

test('earlier turns are laid out the same way as the conversation grows', () => {
  const at = '', m = [{ id: 'a', role: 'user', text: 'Hi', at }, { id: 'b', role: 'assistant', text: 'Well', at, interrupted: true }, { id: 'c', role: 'user', text: 'Go on', at }, { id: 'd', role: 'assistant', text: 'Yes.', at }, { id: 'e', role: 'user', text: 'Why?', at }] as const;
  const short = toTurns([...m.slice(0, 3)]), long = toTurns([...m]);
  expect(long.slice(0, short.length)).toEqual(short);
});

test('a refusal is reported and does not become part of the conversation as an answer', async () => {
  const { req, store } = await setup(() => '', { stop: () => 'refusal' });
  expect(await (await req('POST', `${A}/chat`, chat('1'))).text()).toContain('declined');
  expect((await store.messages('thomas-aquinas')).length).toBe(1);
});

test('a voice is designed once, on first use, and speech comes back with timings', async () => {
  const { req, voices, store } = await setup();
  const [a, b] = await Promise.all([req('POST', `${A}/say`, { text: 'Peace.' }), req('POST', `${A}/voice`, {})]);
  expect(b.status).toBe(200);
  expect(JSON.parse((await a.text()).split('\n')[0]).alignment.characters.join('')).toBe('Peace.');
  expect(voices.requests.filter((r) => r.path.endsWith('/design')).length).toBe(1);
  const design = voices.requests.find((r) => r.path.endsWith('/design'))!.body;
  expect(design.voice_description).toContain('Neapolitan');
  expect(design.model_id).toBe('eleven_ttv_v4'); // Left out, ElevenLabs uses a model that gives every character much the same voice.
  expect((await store.get('thomas-aquinas'))!.voice).toMatchObject({ voiceId: 'designed1', designed: true });
});

test('if no voice can be made, the nearest ready-made one is used and never deleted', async () => {
  const { req, voices, store } = await setup(undefined, { eleven: { designFails: true } });
  await req('POST', `${A}/voice`, {});
  expect((await store.get('thomas-aquinas'))!.voice).toMatchObject({ voiceId: 'm1', designed: false });
  await req('DELETE', A);
  expect(voices.requests.some((r) => r.method === 'DELETE')).toBe(false);
});

test('on the free plan no voice is attempted, and a voice named after the character is used once there is one', async () => {
  const eleven: Parameters<typeof fakeEleven>[0] = { plan: 'free', mine: [{ voice_id: 'library', name: 'Marco', category: 'professional', labels: { gender: 'male', accent: 'italian' } }] };
  const { req, voices } = await setup(undefined, { eleven }), prepare = async () => (await req('POST', `${A}/voice`, {})).json(), spoken = async () => { await (await req('POST', `${A}/say`, { text: 'Peace.' })).text(); return voices.requests.at(-1)!.path; };
  expect(await prepare()).toMatchObject({ ready: true, own: false });
  expect(voices.requests.some((r) => r.path.startsWith('/v1/text-to-voice'))).toBe(false);
  expect(await spoken()).toContain('/m1/'); // Not the library voice, which the free plan cannot use here.
  eleven!.mine!.push({ voice_id: 'mine', name: 'St. Thomas Áquinas, take 2', category: 'generated' });
  const mine = await prepare(); expect(mine).toMatchObject({ own: true }); expect(mine).not.toHaveProperty('trouble'); expect(await spoken()).toContain('/mine/');
  eleven!.mine!.pop();
  expect(await prepare()).toMatchObject({ own: false }); expect(await spoken()).toContain('/m1/');
  await req('DELETE', A); expect(voices.requests.some((r) => r.method === 'DELETE')).toBe(false);
});

test('a stopgap voice gives way to a new one after an upgrade, even if the page does not ask', async () => {
  const before = await setup(undefined, { eleven: { plan: 'free' } }), why = await (await before.req('POST', `${A}/voice`, {})).json() as any;
  expect(why.trouble).toContain('free plan');
  const { req, store, voices } = await setup(undefined, { eleven: { plan: 'starter' } });
  await store.put((await before.store.get('thomas-aquinas'))!);
  await (await req('POST', `${A}/say`, { text: 'Peace.' })).text();
  expect(voices.requests.at(-1)!.path).toContain('/designed1/');
  expect((await store.get('thomas-aquinas'))!.voice).toMatchObject({ voiceId: 'designed1', designed: true, own: true });
});

test('a failed voice says why, and is tried again only when asked, since a try costs credits', async () => {
  const eleven: Parameters<typeof fakeEleven>[0] = { plan: 'unknown' }, { req, voices } = await setup(undefined, { eleven });
  const prepare = async () => (await req('POST', `${A}/voice`, {})).json(), tries = () => voices.requests.filter((r) => r.path.endsWith('/design')).length;
  await prepare(); expect(await prepare()).toMatchObject({ own: false, trouble: expect.stringContaining('paid plan') }); expect(tries()).toBe(1);
  eleven!.plan = 'starter';
  expect(await (await req('POST', `${A}/voice/use`, { kind: 'own' })).json()).toMatchObject({ own: true }); expect(tries()).toBe(2);
});

test('the visitor can hear other voices, pick one, and go back and forth to a ready-made one', async () => {
  const { req, voices, store } = await setup(), post = async (path: string, body: object = {}) => (await req('POST', `${A}/voice${path}`, body)).json() as any, now = async () => (await store.get('thomas-aquinas'))!.voice;
  const gone = () => voices.requests.filter((r) => r.method === 'DELETE').map((r) => r.path.split('/').at(-1));
  await post(''); expect((await now()).voiceId).toBe('designed1');
  const want = { description: 'An old man, very hoarse and slow.', accent: 'Sicilian' }, heard = await post('/previews', want);
  expect(heard).toHaveLength(3); expect(voices.requests.at(-1)!.body.voice_description).toMatch(/hoarse.*Sicilian/); expect((await now()).voiceId).toBe('designed1');
  expect(await post('/keep', { id: heard[1].id, ...want })).toMatchObject({ own: true, accent: 'Sicilian' });
  expect(voices.requests.find((r) => r.body?.generated_voice_id === 'gen2')).toBeTruthy(); expect((await now()).voiceId).toBe('designed2'); expect(gone()).toEqual(['designed1']);
  expect(await post('/use', { kind: 'standard' })).toMatchObject({ own: false, standard: true });
  expect(await post('')).toMatchObject({ standard: true }); expect(await now()).toMatchObject({ voiceId: 'm1', spare: 'designed2' }); // The choice lasts.
  expect(await post('/use', { kind: 'own' })).toMatchObject({ own: true, standard: false }); expect((await now()).voiceId).toBe('designed2'); expect(gone()).toEqual(['designed1']);
  await post('/use', { kind: 'standard' }); await req('DELETE', A); expect(gone()).toEqual(['designed1', 'designed2']);
});

test('with every voice slot taken, a new voice can still replace the old one, but not be added', async () => {
  const eleven: Parameters<typeof fakeEleven>[0] = {}, { req, voices } = await setup(undefined, { eleven }), want = { description: 'An old man, very hoarse and slow.', accent: '' };
  eleven!.full = true;
  const no = await req('POST', `${A}/voice/previews`, want); expect(no.status).toBe(502); expect(((await no.json()) as any).error).toContain('10 voice slots');
  eleven!.full = false; await req('POST', `${A}/voice`, {}); eleven!.full = true;
  expect((await req('POST', `${A}/voice/previews`, want)).status).toBe(200);
  expect((await req('POST', `${A}/voice/keep`, { id: 'gen3', ...want })).status).toBe(200);
  const order = voices.requests.map((r) => `${r.method} ${r.path}`); expect(order.lastIndexOf('DELETE /v1/voices/designed1')).toBeLessThan(order.lastIndexOf('POST /v1/text-to-voice'));
});

test('a new character is researched, built, given a voice and saved, and can be deleted for good', async () => {
  const { req, store, claude, voices } = await setup(creation);
  const out = await (await req('POST', '/api/characters', { name: 'Ada Lovelace' })).text();
  const done = JSON.parse(out.match(/event: done\ndata: (.*)/)![1]), saved = (await store.get(done.id))!;
  expect(claude.requests.length).toBe(3); expect(claude.requests[0].body.tools[0].name).toBe('web_search');
  expect(saved.name).toBe('Ada Lovelace'); expect(saved.look.outfit.map((g) => g.type)).toEqual(['gown', 'necklace']);
  expect(saved.look.features).not.toHaveProperty('no-such-thing'); expect(saved.scene.props.length).toBe(5); expect(saved.voice.voiceId).toBe('designed1');
  await req('DELETE', `/api/characters/${done.id}`);
  expect(await store.get(done.id)).toBeUndefined(); expect(voices.requests.at(-1)).toMatchObject({ method: 'DELETE', path: '/v1/voices/designed1' });
});

test('living people are turned down with a reason', async () => {
  const { req, store } = await setup(creation), out = await (await req('POST', '/api/characters', { name: 'Taylor Swift' })).text();
  expect(out).toContain('event: failed'); expect(out).toContain('alive'); expect((await store.list()).length).toBe(1);
});

test('a deleted built-in character does not come back', async () => {
  const { req, dir } = await setup(); await req('DELETE', A);
  expect(await new FileStore(dir, 'seeds').list()).toEqual([]);
});

test('other sites and unknown addresses are kept out', async () => {
  const { req } = await setup();
  expect((await req('GET', '/api/characters', undefined, { origin: 'https://evil.example' })).status).toBe(403);
  expect((await req('GET', '/api/characters', undefined, { host: 'evil.example' })).status).toBe(403);
  expect((await req('GET', '/api/characters/..%2f..%2fetc', undefined)).status).toBe(404);
  expect((await req('POST', `${A}/chat`, { text: 'x' })).status).toBe(400);
});

test('without an ElevenLabs key the voice says so plainly', async () => {
  const { req } = await setup(undefined, { noVoice: true }), r = await req('POST', `${A}/say`, { text: 'Peace.' });
  expect(r.status).toBe(503); expect(((await r.json()) as any).error).toContain('ElevenLabs');
});

test('names become safe ids', () => { expect(slug('Hildegard von Bingen')).toMatch(/^hildegard-von-bingen-[0-9a-f]{6}$/); expect(slug('孔子')).toMatch(/^character-/); });
