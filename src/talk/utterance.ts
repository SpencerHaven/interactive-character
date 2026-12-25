/**
 * One reply as it is spoken. Text arrives in pieces; each piece becomes sound (or just takes its time, when the sound
 * is off), and at any moment this knows exactly which words have been heard and what the mouth is doing.
 */
import { api } from '../api';
import { mouthAt, shapes, type Shape } from './visemes';

export type VoiceKind = 'eleven' | 'browser' | 'silent';
interface Piece {
  text: string; offset: number; kind: VoiceKind;
  /** When it began, on the audio clock, and when each character comes, from that beginning. */
  start?: number; times: number[]; length: number; complete: boolean; over: boolean; shapes: Shape[]; seen: number;
  queue: { sound?: Float32Array<ArrayBuffer>; times?: number[] }[]; wake?: () => void; failed?: boolean;
}
export interface UtteranceOptions {
  ctx: AudioContext; out: AudioNode; kind: VoiceKind; who: string; speed: number; browserVoice?: SpeechSynthesisVoice; pitch?: number;
  onStart?(): void; onEnd?(): void; onError?(e: Error): void;
}
const RATE = 24000, PER_CHAR = 0.062;

export class Utterance {
  text = '';
  private pieces: Piece[] = [];
  private cursor = 0;
  private sent = 0;
  private closed = false;
  private running = false;
  private halted = false;
  private started = false;
  private stopper = new AbortController();
  private sources = new Set<AudioBufferSourceNode>();
  paused = false;
  /** What had been heard when it ended or was stopped. */
  private final?: string;

  constructor(private o: UtteranceOptions) {}

  /** Adds words as they are written. Whole sentences are passed on to be spoken as soon as they are there. */
  write(more: string) { this.text += more; this.split(false); }
  finish() { this.closed = true; this.split(true); this.pump(); }

  private split(all: boolean) {
    for (;;) {
      const rest = this.text.slice(this.sent), cut = nextCut(rest, this.pieces.length === 0);
      const n = cut || (all ? rest.length : 0);
      if (!n) return;
      const piece = rest.slice(0, n), lead = piece.length - piece.trimStart().length, body = piece.trim();
      if (/[\p{L}\p{N}]/u.test(body)) this.add(body, this.sent + lead);
      this.sent += n;
    }
  }
  private add(text: string, offset: number) {
    const p: Piece = { text, offset, kind: this.o.kind, times: [], length: 0, complete: false, over: false, shapes: [], seen: -1, queue: [] };
    this.pieces.push(p); void this.pump();
  }

  /** Speaks the pieces in order, and fetches the sound of the next one while the current one plays. */
  private async pump() {
    if (this.running) return;
    this.running = true;
    for (let i = 0; !this.halted; i++) {
      const p = this.pieces[i];
      if (!p) { if (this.closed && this.sent >= this.text.length) break; await wait(25); i--; continue; }
      if (p.over) continue;
      this.fetch(p, i); this.look(i + 1);
      if (p.kind === 'browser') await this.browser(p); else await this.schedule(p, i);
    }
    this.running = false;
    if (!this.halted) { this.final = this.text.trim(); this.halted = true; this.o.onEnd?.(); }
  }
  /** Asks for the sound of the piece after this one as soon as it exists. */
  private async look(i: number) { for (let k = 0; k < 400 && !this.halted; k++) { if (this.pieces[i]) { this.fetch(this.pieces[i], i); return; } if (this.closed) return; await wait(50); } }

  private fetching = new Set<Piece>();
  private fetch(p: Piece, i: number) {
    if (p.kind !== 'eleven' || this.fetching.has(p)) return;
    this.fetching.add(p);
    const before = this.pieces.slice(0, i).map((x) => x.text).join(' ').slice(-300);
    (async () => {
      let seconds = 0, last = 0, chars = 0;
      try {
        for await (const c of api.say(this.o.who, p.text, before, this.stopper.signal)) {
          const sound = c.audio_base64 ? decode(c.audio_base64) : undefined;
          let times: number[] | undefined;
          if (c.alignment?.characters.length) {
            const t = c.alignment.character_start_times_seconds;
            // Times may count from the start of the piece or from the start of this bit of sound.
            const base = chars && t[0] < last - 0.05 ? seconds : 0;
            times = c.alignment.characters.flatMap((ch, k) => Array.from({ length: ch.length }, () => t[k] + base));
            last = base + (c.alignment.character_end_times_seconds.at(-1) ?? 0); chars += times.length;
          }
          if (sound) seconds += sound.length / RATE;
          p.queue.push({ sound, times }); p.wake?.();
        }
        if (!seconds) throw new Error('No sound came back.');
      } catch (e) {
        if (this.halted) return;
        p.failed = true; this.o.onError?.(e as Error);
      } finally { p.complete = true; p.wake?.(); }
    })();
  }

  private begin(p: Piece, at: number) { p.start = at; if (!this.started) { this.started = true; this.o.onStart?.(); } }

  private async schedule(p: Piece, i: number) {
    const { ctx } = this.o;
    if (p.kind === 'silent') this.pace(p, i);
    else {
      let n = 0;
      while (!this.halted) {
        const q = p.queue.shift();
        if (!q) { if (p.complete) break; await new Promise<void>((r) => { p.wake = r; setTimeout(r, 200); }); continue; }
        if (q.times) { p.times.push(...q.times); p.shapes = []; p.seen = -1; }
        if (!q.sound) continue;
        const b = ctx.createBuffer(1, q.sound.length, RATE); b.copyToChannel(q.sound, 0);
        const s = ctx.createBufferSource(); s.buffer = b; s.connect(this.o.out);
        // A short lead at the start, so a late packet does not make a gap.
        const at = Math.max(this.cursor, ctx.currentTime + (n++ ? 0.02 : 0.08));
        if (p.start === undefined) this.begin(p, at); else if (at > this.cursor + 0.01) p.start! += at - this.cursor;
        s.start(at); this.sources.add(s); s.onended = () => this.sources.delete(s);
        this.cursor = at + b.duration; p.length = this.cursor - p.start!;
      }
      if (p.start === undefined && !this.halted) this.pace(p, i);
      while (p.times.length < p.text.length) p.times.push(p.length);
    }
    // Hold the next piece until this one is nearly over, so an interruption leaves little to undo.
    while (!this.halted && ctx.currentTime < this.cursor - 0.35) await wait(30);
    if (i === this.pieces.length - 1) while (!this.halted && ctx.currentTime < this.cursor) await wait(20);
    p.over = true;
  }

  /** With no sound, the words still come at the speed of speech, with a breath after each sentence. */
  private pace(p: Piece, i: number) {
    let t = 0; p.times = [...p.text].flatMap((ch, k) => { const at = t; t += (PER_CHAR / this.o.speed) * (/[.!?…]/.test(ch) ? 5 : /[,;:—]/.test(ch) ? 3.4 : ch === ' ' ? 0.6 : 1); return Array.from({ length: ch.length }, () => (void k, at)); });
    p.length = t; const at = Math.max(this.cursor, this.o.ctx.currentTime + (i ? 0.02 : 0.15)); this.begin(p, at); this.cursor = at + t;
  }

  private browser(p: Piece) {
    return new Promise<void>((done) => {
      const u = new SpeechSynthesisUtterance(p.text); u.voice = this.o.browserVoice ?? null; u.lang = u.voice?.lang ?? 'en-GB'; u.rate = this.o.speed; u.pitch = this.o.pitch ?? 0.9;
      const { ctx } = this.o; let rate = PER_CHAR / this.o.speed, from = 0, base = 0;
      const lay = () => { for (let k = from; k < p.text.length; k++) p.times[k] = base + (k - from) * rate; p.length = base + (p.text.length - from) * rate; p.shapes = []; p.seen = -1; };
      const end = () => { clearInterval(alive); p.over = true; p.length = Math.max(0, ctx.currentTime - (p.start ?? ctx.currentTime)); p.times = p.times.map((t) => Math.min(t, p.length)); done(); };
      u.onstart = () => { this.begin(p, ctx.currentTime); lay(); };
      // The browser says when each word begins; the letters in between are spread evenly.
      u.onboundary = (e) => { if (p.start === undefined) return; const t = ctx.currentTime - p.start; if (e.charIndex > 8) rate = lerp(rate, t / e.charIndex, 0.5); from = e.charIndex; base = t; lay(); };
      u.onend = end; u.onerror = (e) => { if (!this.halted && !['canceled', 'interrupted'].includes(e.error)) this.o.onError?.(new Error('The browser’s own voice did not work.')); end(); };
      const alive = setInterval(() => { if (this.halted) end(); }, 100);
      speechSynthesis.speak(u);
    });
  }

  pause() { if (this.paused || this.halted) return; this.paused = true; if (this.o.kind === 'browser') speechSynthesis.pause(); void this.o.ctx.suspend(); }
  resume() { if (!this.paused) return; this.paused = false; void this.o.ctx.resume(); if (this.o.kind === 'browser') speechSynthesis.resume(); }

  /** How many characters of the reply have been spoken. */
  spoken(): number {
    const now = this.o.ctx.currentTime; let n = 0;
    for (const p of this.pieces) {
      if (p.start === undefined) break;
      const t = now - p.start; if (t < 0) break;
      if (p.over || t >= p.length && p.complete) { n = p.offset + p.text.length; continue; }
      let lo = 0, hi = p.times.length; while (lo < hi) { const k = (lo + hi) >> 1; if (p.times[k] <= t) lo = k + 1; else hi = k; }
      n = p.offset + lo; break;
    }
    return n;
  }
  /** The part of the reply that was heard, up to the end of the word it stopped in. */
  heard(): string {
    if (this.final !== undefined) return this.final;
    let n = this.spoken(); if (!n) return '';
    if (/[\p{L}\p{N}'’]/u.test(this.text[n - 1] ?? '')) while (/[\p{L}\p{N}'’]/u.test(this.text[n] ?? '')) n++;
    return this.text.slice(0, n).trim();
  }
  mouth(): Record<string, number> {
    if (this.paused || this.halted) return {};
    const now = this.o.ctx.currentTime;
    for (const p of this.pieces) {
      if (p.start === undefined) break;
      if (now > p.start + p.length + 0.1) continue;
      if (p.seen !== p.times.length) { p.shapes = shapes(p.text.slice(0, p.times.length), p.times, p.length); p.seen = p.times.length; }
      return mouthAt(p.shapes, now - p.start);
    }
    return {};
  }
  get speaking() { return this.started && !this.halted; }

  /** Goes on without sound. */
  mute() { if (this.o.kind === 'browser') { this.o.kind = 'silent'; for (const p of this.pieces) if (p.start === undefined) p.kind = 'silent'; speechSynthesis.cancel(); } }

  /** Silence at once, and for good. */
  stop() {
    if (this.halted) return;
    this.final = this.heard(); this.halted = true; this.stopper.abort();
    for (const s of this.sources) { s.onended = null; try { s.stop(); } catch { /* It had not begun. */ } }
    this.sources.clear();
    if (this.o.kind === 'browser') speechSynthesis.cancel();
    if (this.paused) { this.paused = false; void this.o.ctx.resume(); }
  }
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function decode(b64: string): Float32Array<ArrayBuffer> {
  const s = atob(b64), n = s.length >> 1, f = new Float32Array(n);
  for (let i = 0; i < n; i++) { const v = s.charCodeAt(i * 2) | (s.charCodeAt(i * 2 + 1) << 8); f[i] = (v > 32767 ? v - 65536 : v) / 32768; }
  return f;
}

const ABBREVIATION = /(?:\b(?:St|Mr|Mrs|Ms|Dr|Fr|Sr|Jr|Prof|Gen|Capt|Lt|vs|etc|cf|e\.g|i\.e|c)|\b[A-Z])\.$/;
/**
 * How much of the text to speak next, or 0 to wait for more. The first piece is kept short, so the reply begins
 * quickly; later ones are longer, which sounds more natural.
 */
export function nextCut(s: string, first: boolean): number {
  const least = first ? 12 : 70, most = 320;
  const ends = /[.!?…]+["'”’)]*(?=\s)|\n+/g;
  for (let m = ends.exec(s); m; m = ends.exec(s)) {
    const n = m.index + m[0].length;
    if (n < least || ABBREVIATION.test(s.slice(0, m.index + 1))) continue;
    return n;
  }
  if (first && s.length > 90) { const k = [...s.matchAll(/[,;:—]\s/g)].map((m) => m.index + 1).find((n) => n > 40); if (k) return k; }
  if (s.length > most) { const k = Math.max(...[...s.slice(0, most).matchAll(/[,;:—]\s|\s/g)].map((m) => m.index + (m[0].length > 1 ? 1 : 0)), 0); return k || most; }
  return 0;
}
