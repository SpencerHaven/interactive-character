/** Voices, speech and listening through ElevenLabs. */
import type { Character } from '../shared/spec';
import type { Config } from './config';

export class VoiceError extends Error { constructor(message: string, readonly status = 502) { super(message); } }

/** Ends the name of every voice the app makes itself. */
const TAG = '(Interactive Character)';

export class Eleven {
  constructor(private cfg: Config, private fetcher: typeof fetch = fetch) {}
  get ready() { return !!this.cfg.elevenKey; }

  private async call(path: string, init: RequestInit = {}) {
    if (!this.ready) throw new VoiceError('No ElevenLabs key is set.', 503);
    const json = typeof init.body === 'string';
    const r = await this.fetcher(this.cfg.elevenBase + path, { ...init, headers: { 'xi-api-key': this.cfg.elevenKey, ...(json ? { 'content-type': 'application/json' } : {}) } });
    if (!r.ok) throw new VoiceError(explain(r.status, await r.text().catch(() => '')), r.status === 429 ? 429 : 502);
    return r;
  }

  /** Makes a new voice from its description. */
  async design(c: Character): Promise<string> {
    const v = c.voice, described = [v.description, v.accent && `Accent: ${v.accent}.`, 'Natural, conversational speech, recorded cleanly in a quiet room.'].filter(Boolean).join(' ').slice(0, 990);
    const sample = v.sample.trim().slice(0, 990);
    const made = await (await this.call('/v1/text-to-voice/design', { method: 'POST', body: JSON.stringify({ voice_description: described, ...(sample.length >= 100 ? { text: sample } : { auto_generate_text: true }) }) })).json() as { previews?: { generated_voice_id: string }[] };
    const pick = made.previews?.[0]?.generated_voice_id;
    if (!pick) throw new VoiceError('ElevenLabs made no voice from the description.');
    const kept = await (await this.call('/v1/text-to-voice', { method: 'POST', body: JSON.stringify({ voice_name: `${c.name.slice(0, 70)} ${TAG}`, voice_description: described, generated_voice_id: pick }) })).json() as { voice_id: string };
    return kept.voice_id;
  }

  /** Whether the plan lets the app make a voice now, and if not, why. Undefined if the key may not look that up. */
  async plan(): Promise<{ free: boolean; no?: string } | undefined> {
    try {
      const p = await (await this.call('/v1/user/subscription')).json() as { tier?: string; voice_slots_used?: number; voice_limit?: number };
      if (!p.tier) return undefined;
      if (p.tier === 'free') return { free: true, no: 'ElevenLabs says the account of this API key is on the free plan, which does not let the app make voices.' };
      return { free: false, no: (p.voice_slots_used ?? 0) >= (p.voice_limit ?? Infinity) ? `All ${p.voice_limit} voice slots of this ElevenLabs plan are in use.` : undefined };
    } catch { return undefined; }
  }

  async voices(): Promise<Voice[]> { return (await (await this.call('/v1/voices')).json() as { voices?: Voice[] }).voices ?? []; }

  /** The nearest ready-made voice, for when a new one cannot be made. Voices added from the public library do not work through the API on the free plan. */
  nearest(c: Character, all: Voice[], free: boolean): string {
    const voices = free ? all.filter((v) => v.category === 'premade') : all;
    if (!voices.length) throw new VoiceError('There are no voices in this ElevenLabs account.');
    const wants = `${c.voice.accent} ${c.voice.description}`.toLowerCase(), age = c.look.age < 32 ? 'young' : c.look.age < 58 ? 'middle' : 'old';
    const score = (v: Voice) => {
      const l = v.labels ?? {};
      return (l.gender === c.look.sex ? 10 : 0) + (l.accent && wants.includes(l.accent.toLowerCase()) ? 5 : l.accent === 'british' ? 1 : 0) + ((l.age ?? '').startsWith(age) ? 2 : 0) + (v.category === 'premade' ? 0.5 : 0);
    };
    return voices.toSorted((a, b) => score(b) - score(a))[0].voice_id;
  }

  async forget(voiceId: string) { await this.call(`/v1/voices/${encodeURIComponent(voiceId)}`, { method: 'DELETE' }); }

  /** Speech as it is made: lines of JSON holding sound and the time of every letter in it. */
  async say(voiceId: string, c: Character, text: string, before: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const r = await this.call(`/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream/with-timestamps?output_format=pcm_24000`, {
      method: 'POST', signal, body: JSON.stringify({ text, model_id: this.cfg.ttsModel, ...(before ? { previous_text: before.slice(-300) } : {}), voice_settings: { stability: c.voice.stability, similarity_boost: 0.8, speed: c.voice.speed } }) });
    return r.body!;
  }

  async hear(wav: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<string> {
    const form = new FormData();
    form.set('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav'); form.set('model_id', this.cfg.sttModel); form.set('tag_audio_events', 'false');
    if (this.cfg.sttLanguage) form.set('language_code', this.cfg.sttLanguage);
    return ((await (await this.call('/v1/speech-to-text', { method: 'POST', body: form, signal })).json()) as { text?: string }).text?.trim() ?? '';
  }
}

export interface Voice { voice_id: string; name?: string; labels?: Record<string, string>; category?: string }
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** A voice the visitor made for this character on the ElevenLabs site: one that carries their name. */
export const namedFor = (c: Character, voices: Voice[]) => {
  const who = ` ${plain(c.name)} `;
  return voices.find((v) => v.category !== 'premade' && !v.name?.endsWith(TAG) && ` ${plain(v.name ?? '')} `.includes(who))?.voice_id;
};

function explain(status: number, body: string): string {
  let detail = '';
  try { const d = JSON.parse(body).detail; detail = typeof d === 'string' ? d : d?.message ?? ''; } catch { /* Not JSON. */ }
  if (status === 401) return `ElevenLabs did not accept the key. ${detail}`.trim();
  if (status === 429) return `ElevenLabs is busy or the plan's limit is reached. ${detail}`.trim();
  return `ElevenLabs answered with an error (${status}). ${detail}`.trim();
}
