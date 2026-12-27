/** The back and forth: whose turn it is, cutting in, and what was really heard. */
import type { Message } from '../../shared/spec';
import { api, type Shown } from '../api';
import { BrowserEars, CloudEars, type Ears } from './ears';
import { Utterance, type VoiceKind } from './utterance';

export type State = 'idle' | 'listening' | 'writing-down' | 'thinking' | 'speaking';
export interface ConversationEvents {
  onState(s: State): void;
  onMessages(m: Message[]): void;
  onError(text: string): void;
  onPartial(text: string): void;
  onMic(on: boolean): void;
}
interface Reply { id: string; after?: string; stop: AbortController; voice: Utterance; at: string; greeting?: boolean }
export interface Voicing { aloud: boolean; eleven: boolean }

const uid = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export class Conversation {
  messages: Message[] = [];
  state: State = 'idle';
  reply?: Reply;
  readonly ctx = new AudioContext({ latencyHint: 'interactive' });
  readonly out = this.ctx.createGain();
  private ears?: Ears;
  private hearing = false;
  private closed = false;
  /** Writing down a cut has to reach the server before the next question does. */
  private order: Promise<unknown> = Promise.resolve();

  constructor(readonly who: Shown, private voicing: Voicing, private on: ConversationEvents) { this.out.connect(this.ctx.destination); }

  async open() { this.messages = await api.messages(this.who.id); this.on.onMessages(this.messages); }
  close() { this.closed = true; this.listen(false); this.interrupt(); void this.ctx.close().catch(() => {}); }

  setAloud(aloud: boolean) { this.voicing.aloud = aloud; if (!aloud) this.reply?.voice.mute(); this.out.gain.setTargetAtTime(aloud ? 1 : 0, this.ctx.currentTime, 0.03); }
  private get kind(): VoiceKind { return !this.voicing.aloud ? 'silent' : this.voicing.eleven ? 'eleven' : 'speechSynthesis' in window && speechSynthesis.getVoices().length ? 'browser' : 'silent'; }
  private set(s: State) { if (this.state !== s) { this.state = s; this.on.onState(s); } }

  private speaker(end: () => void) {
    const kind = this.kind;
    this.out.gain.value = this.voicing.aloud ? 1 : 0;
    return new Utterance({ ctx: this.ctx, out: this.out, kind, who: this.who.id, speed: 1, ...(kind === 'browser' ? browserVoice(this.who) : {}),
      onStart: () => { if (!this.hearing) this.set('speaking'); }, onEnd: end, onError: (e) => this.on.onError(`${e.message} The words are shown instead.`) });
  }

  /** What the character says when the visitor first comes in. */
  greet() {
    if (!this.who.greeting || this.messages.length || this.reply) return;
    const r: Reply = { id: uid(), stop: new AbortController(), at: new Date().toISOString(), greeting: true, voice: this.speaker(() => this.done(r)) };
    this.reply = r; void this.ctx.resume();
    this.order = this.order.then(() => api.greet(this.who.id, r.id)).catch(() => {});
    this.messages = [{ id: r.id, role: 'assistant', text: this.who.greeting, at: r.at }]; this.on.onMessages(this.messages);
    this.set('thinking'); r.voice.write(this.who.greeting); r.voice.finish();
  }

  send(text: string) {
    text = text.trim(); if (!text || this.closed) return;
    this.interrupt();
    void this.ctx.resume();
    const user: Message = { id: uid(), role: 'user', text, at: new Date().toISOString() };
    this.messages = [...this.messages, user]; this.on.onMessages(this.messages);
    const r: Reply = { id: uid(), after: user.id, stop: new AbortController(), at: user.at, voice: this.speaker(() => this.done(r)) };
    this.reply = r; this.set('thinking');
    void (async () => {
      try {
        await this.order;
        if (this.reply !== r) return this.unheard(user);
        for await (const piece of api.chat(this.who.id, { text, id: user.id, replyId: r.id }, r.stop.signal)) {
          if (this.reply !== r) return;
          r.voice.write(piece); this.show(r, r.voice.text);
        }
        r.voice.finish();
      } catch (e) {
        if (this.reply !== r) return;
        this.on.onError((e as Error).message);
        if (r.voice.text.trim()) r.voice.finish(); else { r.voice.stop(); this.reply = undefined; this.set(this.hearing ? 'listening' : 'idle'); }
      }
    })();
  }
  /** Cut in on before it was even sent: it is still part of the conversation. */
  private unheard(m: Message) { const i = this.messages.indexOf(m), next = this.messages[i + 1]; if (next?.role === 'user') { this.messages = this.messages.filter((x) => x !== m); this.on.onMessages(this.messages); } }

  private show(r: Reply, text: string, interrupted?: boolean) {
    const rest = this.messages.filter((m) => m.id !== r.id), i = r.after ? rest.findIndex((m) => m.id === r.after) + 1 : 0;
    if (text.trim()) rest.splice(i, 0, { id: r.id, role: 'assistant', text: text.trim(), at: r.at, ...(interrupted ? { interrupted } : {}) });
    this.messages = rest; this.on.onMessages(rest);
  }
  private done(r: Reply) { if (this.reply !== r) return; this.reply = undefined; if (!this.hearing) this.set('idle'); }

  /** Stops the character at once. They remember saying only what was heard. */
  interrupt() {
    const r = this.reply; if (!r) return;
    this.reply = undefined;
    const heard = r.voice.heard(), all = r.voice.text.trim();
    r.voice.stop(); r.stop.abort();
    if (heard !== all || !r.greeting) {
      this.show(r, heard, true);
      this.order = this.order.then(() => api.cut(this.who.id, r.id, r.after, heard)).catch(() => {});
    }
    if (!this.hearing) this.set('idle');
  }

  /** Whether words the microphone caught are only the character's own, coming back from the speakers. */
  private echo(text: string) {
    const v = this.reply?.voice; if (!v || !this.voicing.aloud) return false;
    const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [], mine = new Set(words(v.heard().slice(-260))), got = words(text);
    return got.length >= 3 && got.filter((w) => mine.has(w)).length / got.length > 0.85;
  }

  async listen(on: boolean) {
    this.ears?.stop(); this.ears = undefined; this.hearing = false; this.on.onPartial('');
    if (!on) { this.reply?.voice.resume(); this.on.onMic(false); this.set(this.reply ? (this.reply.voice.speaking ? 'speaking' : 'thinking') : 'idle'); return; }
    if (!navigator.mediaDevices?.getUserMedia) { this.on.onError('This browser cannot use a microphone here. Open the app at http://localhost, or over https.'); return; }
    if (!this.voicing.eleven && !BrowserEars.available) { this.on.onError('This browser has no speech recognition. Add an ElevenLabs key, or use Chrome, Edge or Safari.'); return; }
    const resume = () => { this.hearing = false; this.on.onPartial(''); this.reply?.voice.resume(); this.set(this.reply ? (this.reply.voice.speaking ? 'speaking' : 'thinking') : 'idle'); };
    const ears = new (this.voicing.eleven ? CloudEars : BrowserEars)({
      // Fall silent straight away. If it turns out to be a cough, carry on from the same place.
      onSpeech: () => { this.hearing = true; this.reply?.voice.pause(); this.set('listening'); },
      onNothing: resume,
      onPartial: (t) => this.on.onPartial(t),
      onWords: (t) => { if (this.echo(t)) return resume(); this.hearing = false; this.on.onPartial(''); this.send(t); },
      onError: (e) => { this.on.onError(e.message); if (this.voicing.eleven) return; void this.listen(false); },
    });
    this.ears = ears; this.on.onMic(true);
    try { await ears.start(); } catch (e) {
      if (this.ears !== ears) return;
      const name = (e as Error).name;
      this.on.onError(name === 'NotAllowedError' ? 'The browser is not allowed to use the microphone. Allow it in the address bar and try again.' : name === 'NotFoundError' ? 'No microphone was found.' : `The microphone could not be started. ${(e as Error).message}`);
      void this.listen(false);
    }
  }
  get micOn() { return !!this.ears; }

  async restart() { this.interrupt(); await this.order; await api.forget(this.who.id); this.messages = []; this.on.onMessages([]); this.greet(); }
}

const ACCENT: [RegExp, string][] = [[/ital|neapol|roman|latin|florent/i, 'it'], [/french|paris/i, 'fr'], [/german|austri|prussi/i, 'de'], [/spani|castil/i, 'es'], [/russia/i, 'ru'], [/greek|athen/i, 'el'], [/indian|hindi/i, 'en-IN'], [/irish/i, 'en-IE'], [/scot/i, 'en-GB'], [/america/i, 'en-US']];
/** The likest of the voices the browser has: one that speaks English, of the right sex if its name tells. */
function browserVoice(who: Shown) {
  const lang = ACCENT.find(([r]) => r.test(who.voice.accent))?.[1] ?? 'en-GB', female = /female|samantha|victoria|karen|moira|tessa|zira|susan|hazel|libby|sonia|aria|jenny|fiona/i, male = /\bmale|daniel|alex|fred|george|david|mark|ryan|guy|oliver|arthur|rishi/i;
  const score = (v: SpeechSynthesisVoice) => (v.lang.startsWith('en') ? 10 : 0) + (v.lang === lang ? 3 : 0) + ((who.look.sex === 'female' ? female : male).test(v.name) && !(who.look.sex === 'male' && /female/i.test(v.name)) ? 6 : 0) + (/natural|premium|enhanced|online/i.test(v.name) ? 2 : 0) + (v.lang === 'en-GB' ? 1 : 0);
  return { browserVoice: speechSynthesis.getVoices().toSorted((a, b) => score(b) - score(a))[0], pitch: who.look.sex === 'male' ? 0.85 : 1 };
}
