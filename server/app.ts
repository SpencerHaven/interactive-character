/** The app's web interface. Keys stay here: the page never sees them. */
import Anthropic from '@anthropic-ai/sdk';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import type { Character, Message } from '../shared/spec';
import { Declined, speak } from './chat';
import type { Config } from './config';
import { createCharacter, Refused } from './create';
import { Eleven, namedFor, VoiceError } from './eleven';
import type { Store } from './store';

export interface Deps { store: Store; cfg: Config; eleven: Eleven; claude: () => Anthropic; claudeReady: () => boolean }
const Id = z.string().regex(/^[\w-]{1,64}$/);
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function friendly(e: unknown): string {
  if (e instanceof Refused || e instanceof VoiceError) return e.message;
  if (e instanceof Declined) return 'Claude declined to answer that. Try putting it another way.';
  if (e instanceof Anthropic.AuthenticationError) return 'Claude did not accept the API key. Check ANTHROPIC_API_KEY in the .env file.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'This API key is not allowed to use the chosen Claude model.';
  if (e instanceof Anthropic.RateLimitError) return 'Claude is limiting requests at the moment. Wait a little and try again.';
  if (e instanceof Anthropic.APIConnectionError) return 'Claude could not be reached. Check the internet connection.';
  if (e instanceof Anthropic.APIError) return e.status && e.status >= 500 ? 'Claude is having trouble at the moment. Try again shortly.' : `Claude returned an error: ${(e.error as any)?.error?.message ?? e.message}`;
  if (e instanceof Error && /credential|api ?key|authentication/i.test(e.message)) return 'No Claude API key is set. Add ANTHROPIC_API_KEY to the .env file and restart.';
  return e instanceof Error ? e.message : 'Something went wrong.';
}
/** What the page needs to know; the dossier stays on the server. */
const shown = ({ persona, ...c }: Character) => ({ ...c, voice: { accent: c.voice.accent, description: c.voice.description, ready: !!c.voice.voiceId, own: c.voice.designed || c.voice.own, standard: c.voice.standard } });

export function createApp({ store, cfg, eleven, claude, claudeReady }: Deps) {
  const app = new Hono();
  /** Replies cut off before they were saved: whatever was really heard has already been written down. */
  const cut = new Set<string>();
  const voices = new Map<string, Promise<string>>();

  // Other web pages open in the same browser must not be able to use the app, or spend on its keys.
  app.use('/api/*', async (c, next) => {
    const host = c.req.header('host') ?? '', name = host.replace(/:\d+$/, ''), origin = c.req.header('origin');
    if (!LOCAL.has(name) && !cfg.allowedHosts.includes(name) && !cfg.allowedHosts.includes(host)) return c.json({ error: 'This address is not allowed. Add it to ALLOWED_HOSTS.' }, 403);
    if (origin && URL.parse(origin)?.host !== host) return c.json({ error: 'Requests from other sites are not allowed.' }, 403);
    await next();
  });
  app.use('/api/*', bodyLimit({ maxSize: 25 * 1024 * 1024 }));
  app.onError((e, c) => {
    if (e instanceof z.ZodError) return c.json({ error: 'The request was not understood.' }, 400);
    if (!(e instanceof VoiceError)) console.error(e);
    return c.json({ error: friendly(e) }, e instanceof VoiceError ? (e.status as 502) : 500);
  });

  const found = async (id: string) => { const c = Id.safeParse(id).success ? await store.get(id) : undefined; if (!c) throw new Missing(); return c; };
  class Missing extends VoiceError { constructor() { super('That character does not exist.', 404); } }

  /**
   * Finds the character a voice: one the visitor made for them, or else a new one, or else the nearest ready-made one.
   * A ready-made voice is only a stopgap, so this looks again each time the character is met.
   */
  const settleVoice = (c: Character, again = false): Promise<string> => {
    let p = voices.get(c.id);
    if (!p) {
      p = (async () => {
        const [all, plan] = await Promise.all([eleven.voices(), eleven.plan()]), kept = all.find((v) => v.voice_id === c.voice.voiceId)?.voice_id;
        let voiceId = c.voice.standard ? kept ?? eleven.nearest(c, all, !!plan?.free) : namedFor(c, all), designed = false, own = !!voiceId && !c.voice.standard, free = !!plan?.free, why = voiceId ? '' : plan?.no ?? '';
        // A try costs credits, so one that failed is not repeated until the app restarts or the visitor asks.
        if (!voiceId && !why && !again) why = failed.get(c.id) ?? '';
        if (!voiceId && !why) {
          try { voiceId = await eleven.design(c); designed = own = true; failed.delete(c.id); console.log(`${c.name} has a voice of their own now.`); }
          catch (e) { why = friendly(e); failed.set(c.id, why); free ||= /paid plan/i.test(why); }
        }
        if (why && trouble.get(c.id) !== why) console.warn(`${c.name} speaks with a ready-made voice for now. ${why}`);
        if (!why) trouble.delete(c.id); else trouble.set(c.id, why);
        voiceId ??= kept ?? eleven.nearest(c, all, free);
        const now = await store.get(c.id);
        if (now) await store.put({ ...now, voice: { ...now.voice, voiceId, designed, own } });
        else if (designed && !creating.has(c.id)) await eleven.forget(voiceId).catch(() => {});
        checked.add(c.id);
        return voiceId;
      })().finally(() => voices.delete(c.id));
      voices.set(c.id, p);
    }
    return p;
  };
  const failed = new Map<string, string>(), trouble = new Map<string, string>(), checked = new Set<string>();
  /** The voice to speak with now. If one is being found, that is worth the wait: a voice should not change mid-speech. */
  const voiceOf = async (c: Character) => voices.get(c.id) ?? (c.voice.voiceId && (c.voice.designed || checked.has(c.id)) ? c.voice.voiceId : settleVoice(c));
  const creating = new Set<string>();

  app.get('/api/status', (c) => c.json({ claude: claudeReady(), eleven: eleven.ready, models: { chat: cfg.chatModel, voice: eleven.ready ? cfg.ttsModel : null } }));
  app.get('/api/characters', async (c) => c.json((await store.list()).map(shown)));
  app.get('/api/characters/:id', async (c) => c.json(shown(await found(c.req.param('id')))));
  app.delete('/api/characters/:id', async (c) => {
    const who = await found(c.req.param('id'));
    await store.remove(who.id);
    const made = who.voice.designed ? who.voice.voiceId : who.voice.spare;
    if (made && eleven.ready) await eleven.forget(made).catch((e) => console.warn('Could not delete the voice:', friendly(e)));
    return c.json({ ok: true });
  });

  app.get('/api/characters/:id/portrait', async (c) => {
    const p = await store.portrait((await found(c.req.param('id'))).id);
    return p ? new Response(p, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-cache' } }) : c.json({ error: 'No portrait yet.' }, 404);
  });
  app.put('/api/characters/:id/portrait', async (c) => {
    const who = await found(c.req.param('id')), jpeg = new Uint8Array(await c.req.arrayBuffer());
    if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg.length > 1e6) return c.json({ error: 'That is not a picture the gallery can use.' }, 400);
    await store.setPortrait(who.id, jpeg); return c.json({ ok: true });
  });

  app.post('/api/characters', async (c) => {
    const req = z.object({ name: z.string().trim().min(1).max(120), notes: z.string().trim().max(1000).optional() }).parse(await c.req.json());
    return streamSSE(c, async (s) => {
      // The work goes on if the page is closed: the character then turns up in the gallery.
      let open = true; s.onAbort(() => { open = false; });
      const send = async (event: string, data: unknown) => { if (open) await s.writeSSE({ event, data: JSON.stringify(data) }).catch(() => { open = false; }); };
      const beat = setInterval(() => void send('beat', 0), 15000);
      let id = '';
      try {
        const made = await createCharacter(claude(), cfg, req, (stage, state, note) => void send('progress', { stage, state, note }));
        id = made.id; creating.add(id);
        await store.put(made);
        if (eleven.ready) { void send('progress', { stage: 'voice', state: 'start' }); await voiceOf(made).catch((e) => console.warn('No voice yet:', friendly(e))); void send('progress', { stage: 'voice', state: 'done' }); }
        await send('done', shown(await store.get(id) ?? made));
      } catch (e) { if (!(e instanceof Refused)) console.error(e); await send('failed', { error: friendly(e), refused: e instanceof Refused }); } finally { creating.delete(id); clearInterval(beat); }
    });
  });

  app.get('/api/characters/:id/messages', async (c) => c.json(await store.messages((await found(c.req.param('id'))).id)));
  app.delete('/api/characters/:id/messages', async (c) => { await store.edit((await found(c.req.param('id'))).id, () => []); return c.json({ ok: true }); });
  /** Writes down the greeting, once it has been given. */
  app.post('/api/characters/:id/greet', async (c) => {
    const who = await found(c.req.param('id')), { id } = z.object({ id: Id }).parse(await c.req.json());
    return c.json(await store.edit(who.id, (m) => (m.length || !who.greeting ? m : [{ id, role: 'assistant', text: who.greeting, at: new Date().toISOString() }])));
  });

  app.post('/api/characters/:id/chat', async (c) => {
    const who = await found(c.req.param('id'));
    const { text, id, replyId } = z.object({ text: z.string().trim().min(1).max(8000), id: Id, replyId: Id }).parse(await c.req.json());
    const at = () => new Date().toISOString();
    const history = await store.edit(who.id, (m) => (m.some((x) => x.id === id) ? m : [...m, { id, role: 'user', text, at: at() }]));
    return streamSSE(c, async (s) => {
      const stop = new AbortController(); s.onAbort(() => stop.abort());
      let said = '';
      const save = (interrupted: boolean) => store.edit(who.id, (m) => (!said.trim() || cut.has(replyId) || m.some((x) => x.id === replyId) || !m.some((x) => x.id === id) ? m
        : insertAfter(m, id, { id: replyId, role: 'assistant', text: said.trim(), at: at(), ...(interrupted ? { interrupted } : {}) })));
      try {
        for await (const piece of speak(claude(), cfg, who, history, stop.signal)) { said += piece; await s.writeSSE({ event: 'text', data: JSON.stringify(piece) }); }
        await save(false);
        await s.writeSSE({ event: 'done', data: JSON.stringify({ id: replyId }) });
      } catch (e) {
        await save(true);
        if (!stop.signal.aborted) { if (!(e instanceof Declined)) console.error(e); await s.writeSSE({ event: 'failed', data: JSON.stringify({ error: friendly(e) }) }); }
      } finally { setTimeout(() => cut.delete(replyId), 60000).unref(); }
    });
  });
  /** The visitor broke in: keep only the part of the reply they heard. */
  app.post('/api/characters/:id/cut', async (c) => {
    const who = await found(c.req.param('id')), { id, after, text } = z.object({ id: Id, after: Id.optional(), text: z.string().max(20000) }).parse(await c.req.json());
    cut.add(id); setTimeout(() => cut.delete(id), 600000).unref();
    const heard = text.trim();
    await store.edit(who.id, (m) => {
      const old = m.find((x) => x.id === id);
      if (!heard) return m.filter((x) => x.id !== id);
      if (old) return m.map((x) => (x.id === id ? { ...x, text: heard, interrupted: true } : x));
      return after && m.some((x) => x.id === after) ? insertAfter(m, after, { id, role: 'assistant', text: heard, at: new Date().toISOString(), interrupted: true }) : m;
    });
    return c.json({ ok: true });
  });

  /** Gets the voice ready ahead of time, so the first words do not have to wait for it. */
  const voiceNow = async (id: string) => ({ ...shown(await found(id)).voice, trouble: trouble.get(id) });
  app.post('/api/characters/:id/voice', async (c) => { const who = await found(c.req.param('id')); if (!who.voice.designed) await settleVoice(who); return c.json(await voiceNow(who.id)); });

  /** One change at a time to a character's voice. Speech waits for it. */
  const changeVoice = async (id: string, work: (c: Character) => Promise<Partial<Character['voice']>>) => {
    while (voices.has(id)) await voices.get(id)!.catch(() => {});
    const p = (async () => {
      const voice = await work(await found(id)), now = await found(id), next = { ...now.voice, ...voice };
      await store.put({ ...now, voice: next }); checked.add(id); trouble.delete(id); failed.delete(id);
      return next.voiceId!;
    })().finally(() => voices.delete(id));
    voices.set(id, p); await p;
  };
  const Wanted = z.object({ description: z.string().trim().min(10).max(700), accent: z.string().trim().max(200) });
  /** The voice the app made for them, whether it is in use or set aside. */
  const madeFor = ({ voice: v }: Character) => (v.designed ? v.voiceId : v.spare);
  app.post('/api/characters/:id/voice/previews', async (c) => {
    const who = await found(c.req.param('id')), want = Wanted.parse(await c.req.json()), plan = await eleven.plan();
    // A full account is no obstacle if this voice replaces one the app made.
    if (plan?.no && (plan.free || !madeFor(who))) throw new VoiceError(plan.no);
    return c.json(await eleven.previews({ ...who, voice: { ...who.voice, ...want } }));
  });
  app.post('/api/characters/:id/voice/keep', async (c) => {
    const { id: preview, ...want } = Wanted.extend({ id: z.string().min(1).max(200) }).parse(await c.req.json()), id = (await found(c.req.param('id'))).id;
    await changeVoice(id, async (who) => {
      const old = madeFor(who), drop = () => old && eleven.forget(old).catch((e) => console.warn('Could not delete the old voice:', friendly(e))), full = !!old && !!(await eleven.plan())?.full;
      if (full) await drop();
      let voiceId: string;
      try { voiceId = await eleven.keep({ ...who, voice: { ...who.voice, ...want } }, preview); } catch (e) {
        if (full) await store.put({ ...who, voice: { ...who.voice, voiceId: undefined, spare: undefined, designed: false, own: false } });
        throw e;
      }
      if (!full) await drop();
      return { ...want, voiceId, designed: true, own: true, standard: false, spare: undefined };
    });
    return c.json(await voiceNow(id));
  });
  app.post('/api/characters/:id/voice/use', async (c) => {
    const { kind } = z.object({ kind: z.enum(['standard', 'own']) }).parse(await c.req.json()), id = (await found(c.req.param('id'))).id;
    let look = false;
    await changeVoice(id, async (who) => {
      if (kind === 'standard') {
        const [all, plan] = await Promise.all([eleven.voices(), eleven.plan()]);
        return { voiceId: eleven.nearest(who, all.filter((v) => v.category === 'premade'), !!plan?.free), designed: false, own: false, standard: true, spare: madeFor(who) };
      }
      if (who.voice.spare) return { voiceId: who.voice.spare, designed: true, own: true, standard: false, spare: undefined };
      look = !who.voice.designed; return { standard: false };
    });
    if (look) await settleVoice(await found(id), true);
    return c.json(await voiceNow(id));
  });
  app.get('/api/plan', async (c) => c.json((eleven.ready && (await eleven.plan())) || null));
  app.post('/api/characters/:id/say', async (c) => {
    const who = await found(c.req.param('id')), { text, before } = z.object({ text: z.string().trim().min(1).max(3000), before: z.string().max(3000).default('') }).parse(await c.req.json());
    const body = await eleven.say(await voiceOf(who), who, text, before, c.req.raw.signal);
    return new Response(untilLeft(body, c.req.raw.signal), { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' } });
  });
  app.post('/api/hear', async (c) => {
    const wav = new Uint8Array(await c.req.arrayBuffer());
    if (wav.length < 1000) return c.json({ text: '' });
    return c.json({ text: await eleven.hear(wav, c.req.raw.signal) });
  });
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));
  return app;
}

/** Passes sound on, and simply ends if the visitor breaks in, which is no error. */
function untilLeft(body: ReadableStream<Uint8Array>, left: AbortSignal) {
  const r = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(c) { try { const { done, value } = await r.read(); if (done) c.close(); else c.enqueue(value); } catch (e) { if (left.aborted) c.close(); else c.error(e); } },
    cancel: (why) => r.cancel(why).catch(() => {}),
  });
}
function insertAfter(m: Message[], id: string, x: Message) { const i = m.findIndex((y) => y.id === id); return [...m.slice(0, i + 1), x, ...m.slice(i + 1)]; }
