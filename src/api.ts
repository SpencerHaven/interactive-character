import type { Character, Message } from '../shared/spec';

/** A character as the page gets it: without the dossier, and told only whether the voice is ready. */
export type Shown = Omit<Character, 'persona' | 'voice'> & { voice: { accent: string; description: string; ready: boolean; own: boolean; standard: boolean; trouble?: string } };
export interface Status { claude: boolean; eleven: boolean; models: { chat: string; voice: string | null } }

export class ApiError extends Error {}
async function call(path: string, init: RequestInit = {}): Promise<Response> {
  let r: Response;
  try { r = await fetch(`/api${path}`, init); } catch (e) { if ((e as Error).name === 'AbortError') throw e; throw new ApiError('The app’s server is not answering. Is it still running?'); }
  if (!r.ok) throw new ApiError((await r.json().catch(() => null))?.error ?? `The server answered with an error (${r.status}).`);
  return r;
}
const post = (path: string, body: unknown, signal?: AbortSignal) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
const json = async <T>(r: Promise<Response>) => (await r).json() as Promise<T>;

async function* lines(r: Response): AsyncGenerator<string> {
  let rest = '';
  for await (const piece of r.body!.pipeThrough(new TextDecoderStream()) as any as AsyncIterable<string>) {
    const parts = (rest + piece).split('\n'); rest = parts.pop()!;
    yield* parts;
  }
  if (rest) yield rest;
}
async function* events(r: Response): AsyncGenerator<{ event: string; data: any }> {
  let event = 'message';
  for await (const l of lines(r)) {
    if (l.startsWith('event:')) event = l.slice(6).trim();
    else if (l.startsWith('data:')) { yield { event, data: JSON.parse(l.slice(5)) }; event = 'message'; }
  }
}

export interface Chunk { audio_base64?: string | null; alignment?: Alignment | null }
export interface Alignment { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] }

export const api = {
  status: () => json<Status>(call('/status')),
  characters: () => json<Shown[]>(call('/characters')),
  remove: (id: string) => call(`/characters/${id}`, { method: 'DELETE' }),
  messages: (id: string) => json<Message[]>(call(`/characters/${id}/messages`)),
  forget: (id: string) => call(`/characters/${id}/messages`, { method: 'DELETE' }),
  greet: (who: string, id: string) => post(`/characters/${who}/greet`, { id }),
  prepareVoice: (who: string) => json<Shown['voice']>(post(`/characters/${who}/voice`, {})),
  voicePreviews: (who: string, want: { description: string; accent: string }) => json<{ id: string; audio: string; type: string }[]>(post(`/characters/${who}/voice/previews`, want)),
  keepVoice: (who: string, want: { id: string; description: string; accent: string }) => json<Shown['voice']>(post(`/characters/${who}/voice/keep`, want)),
  useVoice: (who: string, kind: 'standard' | 'own') => json<Shown['voice']>(post(`/characters/${who}/voice/use`, { kind })),
  plan: () => json<{ tier: string; voices: [number, number]; credits: [number, number] } | null>(call('/plan')),
  cut: (who: string, id: string, after: string | undefined, text: string) => post(`/characters/${who}/cut`, { id, after, text }),
  hear: async (wav: ArrayBuffer) => (await json<{ text: string }>(call('/hear', { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav }))).text,
  portrait: (id: string, image: Blob) => call(`/characters/${id}/portrait`, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: image }),

  async *chat(who: string, body: { text: string; id: string; replyId: string }, signal: AbortSignal): AsyncGenerator<string> {
    let done = false;
    for await (const { event, data } of events(await post(`/characters/${who}/chat`, body, signal))) {
      if (event === 'text') yield data as string; else if (event === 'failed') throw new ApiError(data.error); else if (event === 'done') done = true;
    }
    if (!done) throw new ApiError('The connection was lost before the reply was finished.');
  },
  async *say(who: string, text: string, before: string, signal: AbortSignal): AsyncGenerator<Chunk> {
    for await (const l of lines(await post(`/characters/${who}/say`, { text, before }, signal))) if (l.trim()) yield JSON.parse(l) as Chunk;
  },
  async create(name: string, notes: string, progress: (p: { stage: string; state: string; note?: string }) => void): Promise<Shown> {
    for await (const { event, data } of events(await post('/characters', { name, notes: notes || undefined }))) {
      if (event === 'progress') progress(data); else if (event === 'done') return data as Shown; else if (event === 'failed') throw new ApiError(data.error);
    }
    throw new ApiError('The connection was lost. If the work finished anyway, the character will appear in the gallery.');
  },
};
