/** Listening to the visitor. Both kinds tell when speech begins, so the character can stop at once. */
import { api } from '../api';

export interface EarEvents {
  /** Someone has begun to speak. */
  onSpeech(): void;
  /** It was only a noise, or nothing that could be understood. */
  onNothing(): void;
  onWords(text: string): void;
  /** What has been understood so far, where the browser tells. */
  onPartial?(text: string): void;
  onLevel?(level: number): void;
  onError(e: Error): void;
}
export interface Ears { start(): Promise<void>; stop(): void }

/** Notices speech on this computer, then has it written down by ElevenLabs. */
export class CloudEars implements Ears {
  private vad?: import('@ricky0123/vad-web').MicVAD;
  private on = false;
  private talking = false;
  private waiting = 0;
  private words: string[] = [];
  constructor(private e: EarEvents) {}

  async start() {
    this.on = true;
    const { MicVAD, utils } = await import('@ricky0123/vad-web');
    const mic = () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    this.vad = await MicVAD.new({
      model: 'v5', baseAssetPath: '/vad/', onnxWASMBasePath: '/vad/', startOnLoad: false, getStream: mic, resumeStream: mic,
      ortConfig: (ort) => { ort.env.logLevel = 'error'; ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = { wasm: '/vad/ort-wasm-simd-threaded.wasm' }; },
      positiveSpeechThreshold: 0.6, negativeSpeechThreshold: 0.4, minSpeechMs: 200, preSpeechPadMs: 400, redemptionMs: 850,
      onFrameProcessed: (p) => this.e.onLevel?.(p.isSpeech),
      onSpeechStart: () => { this.talking = true; this.e.onSpeech(); },
      onVADMisfire: () => { this.talking = false; this.settle(); },
      onSpeechEnd: (audio) => {
        this.talking = false; this.waiting++;
        api.hear(utils.encodeWAV(audio)).then((t) => { if (/[\p{L}\p{N}]/u.test(t)) this.words.push(t); }, (x) => this.on && this.e.onError(x)).finally(() => { this.waiting--; this.settle(); });
      },
    });
    if (this.on) await this.vad.start(); else await this.vad.destroy();
  }
  /** Once they have stopped and everything is written down, passes it on in one go. */
  private settle() {
    if (!this.on || this.talking || this.waiting) return;
    const t = this.words.join(' '); this.words = [];
    if (t) this.e.onWords(t); else this.e.onNothing();
  }
  stop() { this.on = false; const v = this.vad; this.vad = undefined; void v?.destroy(); }
}

/** The browser's own speech recognition, for use without ElevenLabs. Chrome, Edge and Safari have it. */
export class BrowserEars implements Ears {
  static get available() { return 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window; }
  private rec: any;
  private on = false;
  private said = '';
  private timer?: number;
  private active = false;
  constructor(private e: EarEvents) {}

  async start() {
    this.on = true;
    const R = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition, r = (this.rec = new R());
    r.continuous = true; r.interimResults = true; r.lang = navigator.language.startsWith('en') ? navigator.language : 'en-US';
    r.onresult = (ev: any) => {
      let soFar = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) { const x = ev.results[i]; if (x.isFinal) this.said += x[0].transcript + ' '; else soFar += x[0].transcript; }
      if (!this.active && (this.said + soFar).trim()) { this.active = true; this.e.onSpeech(); }
      this.e.onPartial?.((this.said + soFar).trim());
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => { const t = (this.said + soFar).trim(); this.said = ''; this.active = false; if (t) this.e.onWords(t); else this.e.onNothing(); }, soFar ? 1800 : 900);
    };
    await new Promise<void>((ok, no) => {
      let begun = false;
      r.onstart = () => { begun = true; ok(); };
      r.onerror = (ev: any) => {
        if (['no-speech', 'aborted'].includes(ev.error)) return;
        const e = new Error(ev.error === 'not-allowed' ? 'The browser is not allowed to use the microphone.' : ev.error === 'network' ? 'The browser’s speech recognition could not be reached.' : 'The browser’s speech recognition stopped working.');
        this.on = false; if (begun) this.e.onError(e); else no(e);
      };
      // It switches itself off after a silence.
      r.onend = () => { if (this.on) setTimeout(() => { if (this.on) try { r.start(); } catch { /* Already running. */ } }, 150); };
      r.start();
    });
  }
  stop() { this.on = false; clearTimeout(this.timer); this.rec?.abort(); }
}
