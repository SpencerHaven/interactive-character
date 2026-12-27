/** Turns spelling into mouth shapes. English spelling is only a rough guide to sound, but the timing is exact. */
export interface Shape { name: string; at: number; weight: number }

const PAIRS: Record<string, string[]> = { th: ['TH'], sh: ['CH'], ch: ['CH'], ph: ['FF'], wh: ['U'], ck: ['kk'], ng: ['nn'], qu: ['kk', 'U'], oo: ['U'], ee: ['I'], ea: ['I'], ou: ['aa', 'U'], ow: ['O', 'U'],
  ai: ['E', 'I'], ay: ['E', 'I'], ei: ['E', 'I'], ey: ['E', 'I'], oi: ['O', 'I'], oy: ['O', 'I'], au: ['O'], aw: ['O'], oa: ['O'], ie: ['I'], ew: ['U'], ue: ['U'], ui: ['U'], gh: [], kn: ['nn'], wr: ['RR'] };
const ONE: Record<string, string> = { p: 'PP', b: 'PP', m: 'PP', f: 'FF', v: 'FF', t: 'DD', d: 'DD', n: 'nn', l: 'nn', k: 'kk', c: 'kk', g: 'kk', q: 'kk', x: 'SS', s: 'SS', z: 'SS', j: 'CH', r: 'RR', a: 'aa', e: 'E', i: 'I', y: 'I', o: 'O', u: 'aa', w: 'U' };
const WEIGHT: Record<string, number> = { aa: 0.75, E: 0.65, I: 0.6, O: 0.8, U: 0.75, PP: 1, FF: 0.95, TH: 0.75, DD: 0.55, kk: 0.4, CH: 0.8, SS: 0.7, nn: 0.5, RR: 0.6 };

/** `times[i]` is when character i begins; `end` is when the last one is over. */
export function shapes(text: string, times: ArrayLike<number>, end: number): Shape[] {
  const s = text.normalize('NFD').length === text.length ? text.toLowerCase() : [...text.toLowerCase()].map((c) => c.normalize('NFD')[0]).join(''), out: Shape[] = [];
  const letter = (c: string | undefined) => !!c && c >= 'a' && c <= 'z';
  for (let i = 0; i < s.length;) {
    if (!letter(s[i])) { i++; continue; }
    const pair = PAIRS[s.slice(i, i + 2)], n = pair ? 2 : 1;
    let names = pair ?? [ONE[s[i]]];
    if (!pair) {
      const last = !letter(s[i + 1]), start = !letter(s[i - 1]);
      if (s[i] === 'e' && last && letter(s[i - 2]) && !start && /[aeiouy]/.test(s.slice(0, i).match(/[a-z]*$/)![0])) names = []; // silent e
      if (s[i] === s[i + 1]) names = [];                                                      // double letters sound once
      if (s[i] === 'h') names = [];                                                           // takes the shape of what follows
      if ((s[i] === 'c') && 'eiy'.includes(s[i + 1] ?? ' ')) names = ['SS'];
    }
    const a = times[i] ?? end, b = i + n < s.length ? times[i + n] ?? end : end;
    names.forEach((name, k) => out.push({ name: `viseme_${name}`, at: a + ((b - a) * (k + 0.5)) / names.length, weight: WEIGHT[name] ?? 0.6 }));
    i += n;
  }
  return out;
}

const REACH = 0.085;
/** The mouth at one moment: each shape swells and fades around its own time, and lips always meet for p, b and m. */
export function mouthAt(list: Shape[], t: number): Record<string, number> {
  const m: Record<string, number> = {};
  let lo = 0, hi = list.length;
  while (lo < hi) { const k = (lo + hi) >> 1; if (list[k].at < t - REACH) lo = k + 1; else hi = k; }
  let closed = 0;
  for (let i = lo; i < list.length && list[i].at <= t + REACH; i++) {
    const s = list[i], w = Math.cos(((s.at - t) / REACH) * Math.PI / 2) ** 2 * s.weight;
    m[s.name] = Math.max(m[s.name] ?? 0, w);
    if (s.name === 'viseme_PP' || s.name === 'viseme_FF') closed = Math.max(closed, w);
  }
  const total = Object.values(m).reduce((a, b) => a + b, 0), k = total > 1 ? 1 / total : 1;
  for (const n in m) m[n] *= k * (n === 'viseme_PP' || n === 'viseme_FF' ? 1 : 1 - closed * 0.85);
  return m;
}
