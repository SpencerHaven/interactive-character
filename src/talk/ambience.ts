/** Quiet background sound for the place, made from filtered noise and a few tones rather than recordings. */
import type { Scene } from '../../shared/spec';

export function ambience(ctx: AudioContext, out: AudioNode, kind: Scene['ambience'], inside: boolean): () => void {
  if (kind === 'none') return () => {};
  const master = ctx.createGain(); master.gain.setValueAtTime(0, ctx.currentTime); master.gain.linearRampToValueAtTime(inside ? 0.5 : 0.8, ctx.currentTime + 3);
  const far = ctx.createBiquadFilter(); far.type = 'lowpass'; far.frequency.value = inside && kind !== 'fire' ? 1400 : 9000;
  far.connect(master); master.connect(out);
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), d = buffer.getChannelData(0);
  let brown = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; brown = (brown + 0.03 * w) / 1.03; d[i] = w * 0.25 + brown * 3; }
  let alive = true; const timers = new Set<number>(), nodes: AudioScheduledSourceNode[] = [];
  const hiss = (type: BiquadFilterType, freq: number, gain: number, sway: number, rate: number) => {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), l = ctx.createOscillator(), lg = ctx.createGain();
    s.buffer = buffer; s.loop = true; f.type = type; f.frequency.value = freq; g.gain.value = gain; l.frequency.value = rate; lg.gain.value = gain * sway;
    s.connect(f); f.connect(g); g.connect(far); l.connect(lg); lg.connect(g.gain); s.start(0, Math.random() * 3); l.start(); nodes.push(s, l);
  };
  const tone = (freq: number, to: number, at: number, length: number, gain: number, type: OscillatorType = 'sine') => {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(freq, at); o.frequency.exponentialRampToValueAtTime(to, at + length);
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(gain, at + Math.min(0.02, length / 4)); g.gain.exponentialRampToValueAtTime(0.0001, at + length); o.connect(g); g.connect(far); o.start(at); o.stop(at + length + 0.05);
  };
  const often = (least: number, most: number, f: (t: number) => void) => { const go = () => { if (!alive) return; if (ctx.state === 'running') f(ctx.currentTime + 0.05); const id = window.setTimeout(() => { timers.delete(id); go(); }, (least + Math.random() * (most - least)) * 1000); timers.add(id); }; const id = window.setTimeout(go, Math.random() * most * 700); timers.add(id); };
  const crack = (t: number) => { const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = buffer; f.type = 'bandpass'; f.frequency.value = 900 + Math.random() * 3200; f.Q.value = 2; g.gain.setValueAtTime(0.05 + Math.random() * 0.12, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03 + Math.random() * 0.05); s.connect(f); f.connect(g); g.connect(far); s.start(t, Math.random() * 3, 0.1); };
  switch (kind) {
    case 'fire': hiss('lowpass', 320, 0.05, 0.4, 0.3); often(0.05, 0.6, crack); break;
    case 'wind': hiss('lowpass', 420, 0.1, 0.6, 0.07); hiss('bandpass', 700, 0.02, 0.9, 0.11); break;
    case 'sea': hiss('lowpass', 620, 0.12, 0.8, 0.09); hiss('highpass', 1800, 0.008, 0.95, 0.09); break;
    case 'rain': hiss('highpass', 1300, 0.035, 0.15, 0.1); hiss('lowpass', 500, 0.03, 0.2, 0.05); break;
    case 'city': hiss('lowpass', 260, 0.08, 0.4, 0.05); often(3, 11, (t) => { for (let i = 0; i < 4; i++) tone(190 + Math.random() * 20, 120, t + i * 0.36, 0.06, 0.02, 'triangle'); }); break;
    case 'birds': hiss('lowpass', 380, 0.03, 0.5, 0.06); often(1.4, 6, (t) => { const f = 2400 + Math.random() * 2200, n = 2 + Math.floor(Math.random() * 5); for (let i = 0; i < n; i++) tone(f * (1 + Math.random() * 0.2), f * (0.8 + Math.random() * 0.5), t + i * 0.13, 0.09, 0.012); }); break;
    case 'crickets': hiss('lowpass', 300, 0.02, 0.3, 0.05); often(0.7, 1.5, (t) => { for (let i = 0; i < 3; i++) tone(4300, 4250, t + i * 0.05, 0.035, 0.008); }); break;
    case 'bells': hiss('lowpass', 300, 0.03, 0.5, 0.06); often(24, 70, (t) => { for (let i = 0; i < 3; i++) for (const [r, g] of [[0.5, 0.5], [1, 1], [1.19, 0.6], [1.5, 0.4], [2, 0.5], [2.74, 0.25]]) tone(262 * r, 261 * r, t + i * 2.1, 3.6, 0.022 * g); }); break;
  }
  return () => { alive = false; timers.forEach(clearTimeout); try { master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setTargetAtTime(0, ctx.currentTime, 0.2); } catch { /* The sound is already closed. */ } setTimeout(() => { for (const n of nodes) try { n.stop(); } catch { /* Closed. */ } }, 900); };
}
