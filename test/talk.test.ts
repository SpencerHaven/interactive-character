import { expect, test } from 'vitest';
import { nextCut } from '../src/talk/utterance';
import { mouthAt, shapes } from '../src/talk/visemes';

const cut = (s: string, first = true) => s.slice(0, nextCut(s, first));
test('speech starts at the first full sentence', () => {
  expect(cut('Peace be with you. Come in')).toBe('Peace be with you.');
  expect(cut('Peace be with')).toBe('');
  expect(cut('Yes. I think that is right. And')).toBe('Yes. I think that is right.');
});
test('abbreviations and initials do not end a sentence', () => { expect(cut('I met St. Bonaventure and J. Pecham there. He was')).toBe('I met St. Bonaventure and J. Pecham there.'); });
test('a long first sentence is begun at a comma', () => { expect(cut('Now, if you ask me whether the world had a beginning in time, I must say that reason alone cannot settle it either way')).toBe('Now, if you ask me whether the world had a beginning in time,'); });
test('later pieces are longer', () => { expect(cut('Yes. I do. It is so. And yet the builder must first see the house in his mind. Then', false)).toBe('Yes. I do. It is so. And yet the builder must first see the house in his mind.'); });

const at = (s: string) => shapes(s, [...s].map((_, i) => i * 0.1), s.length * 0.1).map((x) => x.name.slice(7));
test('letters become mouth shapes', () => {
  expect(at('the')).toEqual(['TH', 'E']); expect(at('make')).toEqual(['PP', 'aa', 'kk']); expect(at('ship')).toEqual(['CH', 'I', 'PP']); expect(at('é')).toEqual(['E']);
});
test('lips close for b, p and m, and the mouth rests in silence', () => {
  const s = shapes('amа', [0, 0.1, 0.2], 0.3);
  expect(mouthAt(s, 0.15).viseme_PP).toBeGreaterThan(0.85); expect(mouthAt(s, 5)).toEqual({});
});
