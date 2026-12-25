/** Stand-ins for Claude and ElevenLabs that speak the same protocol, so the whole app can be tried without keys. */
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

const body = async (r: IncomingMessage) => { const b: Buffer[] = []; for await (const c of r) b.push(c as Buffer); return Buffer.concat(b); };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export interface Fake { url: string; requests: { path: string; method: string; body: any }[]; close(): void }

export async function fakeClaude(answer: (body: any) => string, o: { delay?: number; stop?: (body: any) => string } = {}): Promise<Fake> {
  const requests: Fake['requests'] = [];
  const s = createServer(async (q, r) => {
    const b = JSON.parse((await body(q)).toString() || '{}'); requests.push({ path: q.url!, method: q.method!, body: b });
    const send = (type: string, data: object) => r.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    r.writeHead(200, { 'content-type': 'text/event-stream' });
    send('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: b.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    for (const w of answer(b).match(/\s*\S+\s*/g) ?? []) { if (r.destroyed) return; send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: w } }); if (o.delay) await wait(o.delay); }
    send('content_block_stop', { index: 0 });
    send('message_delta', { delta: { stop_reason: o.stop?.(b) ?? 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } }); send('message_stop', {}); r.end();
  });
  return listen(s, requests);
}

/** Two seconds of one note, as a .wav file. */
const tone = (hz: number) => {
  const n = 16000, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(3000 * Math.sin(i / 8000 * 6.283 * hz)), 44 + i * 2);
  return b.toString('base64');
};
export async function fakeEleven(o: { hear?: () => string; designFails?: boolean; sayFails?: boolean; full?: boolean; plan?: 'free' | 'starter' | 'unknown'; mine?: { voice_id: string; name: string; category: string; labels?: Record<string, string> }[] } = {}): Promise<Fake> {
  const requests: Fake['requests'] = []; let made = 0;
  const s = createServer(async (q, r) => {
    const raw = await body(q), path = q.url!.split('?')[0]; let b: any; try { b = JSON.parse(raw.toString()); } catch { b = raw.length; }
    requests.push({ path, method: q.method!, body: b });
    const json = (x: unknown, code = 200) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(x)); };
    if (path === '/v1/text-to-voice/design') return o.designFails ? json({ detail: { message: 'voice limit reached' } }, 400) : json({ previews: [1, 2, 3].map((n) => ({ generated_voice_id: `gen${n}`, audio_base_64: tone(200 + 90 * n), media_type: 'audio/wav' })) });
    if (path === '/v1/text-to-voice') return o.plan === 'free' || o.plan === 'unknown' ? json({ detail: { message: 'Creating a voice through the API is only available on a paid plan.' } }, 403) : json({ voice_id: `designed${++made}` });
    if (path === '/v1/user/subscription') return o.plan === 'unknown' ? json({ detail: { message: 'The key is missing the permission user_read.' } }, 401) : json({ tier: o.plan ?? 'starter', voice_slots_used: o.full ? 10 : 1, voice_limit: 10, character_count: 1200, character_limit: 30000 });
    if (path === '/v1/voices') return json({ voices: [...(o.mine ?? []), { voice_id: 'f1', category: 'premade', labels: { gender: 'female', accent: 'italian' } }, { voice_id: 'm1', category: 'premade', labels: { gender: 'male', accent: 'british', age: 'middle_aged' } }] });
    if (path.startsWith('/v1/voices/')) return json({ status: 'ok' });
    if (path === '/v1/speech-to-text') return json({ text: o.hear?.() ?? '' });
    if (path.endsWith('/stream/with-timestamps')) {
      if (o.sayFails) return json({ detail: { message: 'quota exceeded' } }, 401);
      const text: string = b.text, per = 0.06; r.writeHead(200, { 'content-type': 'application/json' });
      for (let i = 0; i < text.length; i += 24) {
        const part = [...text.slice(i, i + 24)], n = Math.round(part.length * per * 24000), pcm = Buffer.alloc(n * 2);
        for (let k = 0; k < n; k++) pcm.writeInt16LE(Math.round(2600 * Math.sin((k + i * per * 24000) * 0.035) * (0.6 + 0.4 * Math.sin(k * 0.0016))), k * 2);
        r.write(JSON.stringify({ audio_base64: pcm.toString('base64'), alignment: { characters: part, character_start_times_seconds: part.map((_, k) => (i + k) * per), character_end_times_seconds: part.map((_, k) => (i + k + 1) * per) } }) + '\n'); await wait(15);
      }
      return r.end();
    }
    json({ detail: 'unknown' }, 404);
  });
  return listen(s, requests);
}
async function listen(s: ReturnType<typeof createServer>, requests: Fake['requests']): Promise<Fake> {
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, requests, close: () => { s.closeAllConnections(); s.close(); } };
}

/** What a good answer to each step of making a character looks like. */
export const creation = (b: any): string => {
  if (/portrait artist/.test(b.system)) return 'Here it is:\n{"sex":"female","age":34,"height":0.45,"weight":0.4,"ancestry":{"caucasian":1},"skinTone":"#e2b9a0","features":{"head-oval":0.6,"nose-scale-depth":0.2,"no-such-thing":1},"eyes":"darkbrown","hair":{"style":"bun","color":"#33231a"},"beard":{"style":"none"},"headwear":{"type":"none"},"outfit":[{"type":"gown","color":"#5a2f4a","fabric":"silk","sleeves":0.4,"fullness":0.8},{"type":"spacesuit"},{"type":"necklace","color":"#d8b45a"}],"mood":"curious"}';
  if (/You are a set builder/.test(b.system)) return '```json\n{"kind":"room","size":{"width":6,"depth":6,"height":3.4},"walls":{"material":"wallpaper","color":"#7a8a78","wainscot":true},"floor":{"material":"parquet","color":"#7a5434"},"ceiling":"flat","windows":{"style":"tall","count":2,"wall":"right"},"time":"morning","weather":"cloudy","view":"city","ambience":"fire","props":[{"type":"fireplace","at":[-1.2,0,-2.9]},{"type":"piano","at":[1.4,0,-2],"turn":-20},{"type":"candelabra","at":[1.3,1.2,-2]},{"type":"painting","at":[0.7,1.9,-3]},{"type":"armchair","at":[-1.6,0,-1.6],"turn":40}],"shapes":[]}\n```';
  if (/Taylor Swift/.test(JSON.stringify(b.messages))) return '<refuse>She is alive, so she can speak for herself. Try someone from the past.</refuse>';
  return '<name>Ada Lovelace</name><epithet>Mathematician and writer</epithet><dates>1815–1852</dates><place>St James’s Square, London</place><year>1843</year><setting>You are twenty-seven.</setting><summary>She wrote about the Analytical Engine.</summary><persona># Your life\nYou are Ada.</persona><greeting>Good morning. Do come in.</greeting><likeness>Dark hair.</likeness><surroundings>A drawing room.</surroundings><uncertain>The voice is a guess.</uncertain><voice>A young English woman, quick and bright.</voice><accent>upper-class English</accent><voice_sample>Short.</voice_sample>';
};
