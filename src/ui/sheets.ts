import { api, type Shown, type Status } from '../api';
import { change, onChange, settings } from '../settings';
import type { Quality } from '../stage';
import { h, sheet } from './dom';

function toggle(label: string, hint: string, key: 'aloud' | 'bubble' | 'ambience') {
  const i = h('input', { type: 'checkbox', role: 'switch', checked: settings[key], onchange: () => change({ [key]: i.checked }) });
  const off = onChange(() => { if (!i.isConnected) return off(); i.checked = settings[key]; });
  return h('label', { class: 'row' }, h('span', {}, label, h('small', {}, hint)), i);
}

export async function settingsSheet(o: { who?: Shown; onNew(): void; onRestart?(): void }) {
  const keys = h('div', { class: 'keys' });
  const pick = h('select', { onchange: () => change({ quality: pick.value as Quality }) }, ...(['high', 'medium', 'low'] as const).map((q) => h('option', { value: q, selected: settings.quality === q }, { high: 'High', medium: 'Medium', low: 'Low, for older computers' }[q])));
  const d = sheet('Settings', h('div', { class: 'body' },
    h('h3', {}, 'How they answer'), toggle('Speak aloud', 'Through your speakers or headphones', 'aloud'), toggle('Speech bubble', 'Their words, beside them, as they say them', 'bubble'),
    h('h3', {}, 'The scene'), toggle('Background sound', 'Wind, fire, bells, whatever suits the place', 'ambience'), h('label', { class: 'row' }, h('span', {}, 'Picture quality', h('small', {}, 'Sharpness drops by itself if the computer falls behind')), pick),
    h('h3', {}, 'Characters'), h('div', { class: 'actions' }, h('button', { class: 'plain', onclick: () => { d.close(); o.onNew(); } }, 'Create a character'),
      o.who && o.onRestart && h('button', { class: 'plain', onclick: () => { d.close(); o.onRestart!(); } }, 'Start this conversation over')),
    h('h3', {}, 'Connections'), keys));
  const line = (ok: boolean, name: string, text: string) => h('p', { class: ok ? 'ok' : 'missing' }, h('b', {}, name), ' ', text);
  const s = await api.status().catch(() => undefined);
  keys.replaceChildren(...(s ? [
    line(s.claude, 'Claude', s.claude ? 'is connected and writes the replies.' : 'is not connected, so nobody can answer. Add ANTHROPIC_API_KEY to the .env file and restart the app.'),
    line(s.eleven, 'ElevenLabs', s.eleven ? 'is connected, for the voices and the microphone.' : 'is not connected. Characters use this browser’s own voice, without an accent, until you add ELEVENLABS_API_KEY to the .env file and restart.'),
  ] : [h('p', { class: 'missing' }, 'The app’s server is not answering.')]));
  const p = s?.eleven ? await api.plan().catch(() => null) : null, n = (x: number) => x.toLocaleString('en');
  if (p) keys.append(h('p', { class: 'plan' }, `Your ElevenLabs plan (${p.tier.replaceAll('_', ' ')}): ${n(p.voices[0])} of ${n(p.voices[1])} saved voices and ${n(p.credits[0])} of ${n(p.credits[1])} credits used.`));
}

const STAGES: [string, string][] = [['research', 'Reading about them'], ['likeness', 'Working out what they looked like'], ['place', 'Building the place'], ['voice', 'Finding the voice']];
let working = false;

export async function createSheet(status: Status | undefined, onDone: (c: Shown) => void) {
  const name = h('input', { id: 'who', maxLength: 120, required: true, autocomplete: 'off', placeholder: 'Ada Lovelace' }), notes = h('textarea', { id: 'notes', rows: 3, maxLength: 1000, placeholder: 'In London in 1843, while she is writing the Notes' });
  const problem = h('p', { class: 'problem', role: 'alert' }), go = h('button', { class: 'main' }, 'Create'), steps = h('ol', { class: 'steps', hidden: true });
  const form = h('form', { class: 'body', onsubmit: async (e: Event) => {
    e.preventDefault(); if (!name.value.trim() || working) return;
    working = true; problem.textContent = ''; fields.disabled = true; steps.hidden = false; go.textContent = 'Creating…';
    const rows = new Map(STAGES.filter(([k]) => k !== 'voice' || status?.eleven).map(([k, t]) => [k, h('li', {}, h('span', {}, t), h('small', {}))])); steps.replaceChildren(...rows.values());
    try {
      const c = await api.create(name.value.trim(), notes.value.trim(), ({ stage, state, note }) => { const li = rows.get(stage); if (!li) return; li.className = state === 'done' ? 'done' : 'now'; if (note) li.lastElementChild!.textContent = state === 'note' ? `Searching: ${note}` : note; });
      const open = d.open; d.close(); if (open) onDone(c); else document.dispatchEvent(new CustomEvent('characters-changed'));
    } catch (x) { problem.textContent = (x as Error).message; steps.hidden = true; } finally { working = false; fields.disabled = false; go.textContent = 'Create'; }
  } });
  const fields = h('fieldset', {}, h('label', { for: 'who' }, 'Who would you like to meet?'), name, h('label', { for: 'notes' }, 'A time, a place, or anything else that matters ', h('small', {}, '(optional)')), notes, go);
  form.append(h('p', { class: 'lead' }, 'Give the name of anyone from history. They are researched on the web first, then given a likeness, a place and a voice. It takes a few minutes.'), fields, steps, problem);
  if (status && !status.claude) problem.textContent = 'Creating a character needs Claude. Add ANTHROPIC_API_KEY to the .env file and restart the app.';
  const d = sheet('New character', form); name.focus();
}
/** Which voice they have, and ways to change it: hear a few new ones and pick, or use a ready-made one. `hush` quiets the room for listening. */
function voicePart(c: Shown, hush: () => void) {
  const part = h('div', { class: 'voice' }), sound = new Audio();
  let playing: HTMLButtonElement | undefined;
  const still = () => { sound.pause(); if (playing) playing.textContent = 'Play'; playing = undefined; };
  const button = (cls: string, text: string, busy: string, work: () => Promise<void>) => {
    const b = h('button', { type: 'button', class: cls, onclick: async () => {
      still(); part.inert = true; b.textContent = busy; problem.textContent = '';
      try { await work(); } catch (e) { problem.textContent = (e as Error).message; } finally { part.inert = false; b.textContent = text; }
    } }, text);
    return b;
  };
  const problem = h('p', { class: 'problem', role: 'alert' });
  const use = (kind: 'own' | 'standard') => async () => { c.voice = await api.useVoice(c.id, kind); draw(); };
  const chooser = () => {
    const description = h('textarea', { id: 'v-words', rows: 5, maxLength: 700, value: c.voice.description }), accent = h('input', { id: 'v-accent', maxLength: 200, value: c.voice.accent }), list = h('ul', { class: 'choices' });
    const wanted = () => ({ description: description.value.trim(), accent: accent.value.trim() });
    const make = button('main', 'Make a few to choose from', 'Making them…', async () => {
      const want = wanted(), found = await api.voicePreviews(c.id, want);
      list.replaceChildren(...found.map((v, i) => {
        const play = h('button', { type: 'button', class: 'plain', onclick: () => {
          const same = playing === play; still(); if (same) return;
          hush(); playing = play; play.textContent = 'Stop'; sound.src = `data:${v.type};base64,${v.audio}`; void sound.play().catch(() => { still(); problem.textContent = 'This voice could not be played.'; });
        } }, 'Play');
        return h('li', {}, h('span', {}, `Voice ${i + 1}`), play, button('plain', 'Use this voice', 'Saving…', async () => { c.voice = await api.keepVoice(c.id, { id: v.id, ...want }); draw('They will use it from their next words.'); }));
      }));
      list.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    return [h('fieldset', {}, h('label', { for: 'v-words' }, 'How they should sound'), description, h('label', { for: 'v-accent' }, 'Accent'), accent,
      h('p', { class: 'hint' }, 'Each round uses some ElevenLabs credits. If the app made them a voice before, the one you pick replaces it, and the old one is deleted from your account.'), make), list];
  };
  const draw = (news = '', choosing = false) => {
    still(); problem.textContent = c.voice.trouble ?? '';
    part.replaceChildren(h('h3', {}, 'Their voice'),
      h('p', {}, c.voice.own ? 'Made for them, from what is known and guessed about how they spoke.' : c.voice.standard ? 'The nearest ready-made voice, as you chose. The accent is not theirs.' : 'This is a ready-made voice, so the accent is not theirs.', news && ` ${news}`), problem,
      h('div', { class: 'actions' }, !choosing && h('button', { type: 'button', class: 'plain', onclick: () => draw('', true) }, 'Try other voices'),
        c.voice.own ? button('plain', 'Use a ready-made voice', 'Changing…', use('standard')) : button('plain', c.voice.standard ? 'Use their own voice' : 'Make their own voice', 'Changing…', use('own'))),
      ...(choosing ? chooser() : []),
      ...(c.voice.trouble && !choosing ? [h('p', { class: 'hint' }, `You can also design a voice on elevenlabs.io and save it under the name “${c.name}”. They will use it the next time you come in.`)] : []));
  };
  sound.onended = still; draw(); return { part, still };
}
export function aboutSheet(c: Shown, status: Status | undefined, hush: () => void): HTMLDialogElement {
  const voice = status?.eleven && c.voice.ready ? voicePart(c, hush) : undefined;
  const d = sheet(c.name, h('div', { class: 'body about' }, h('p', { class: 'lead' }, [c.epithet, c.dates].filter(Boolean).join(', ')), h('p', {}, c.summary),
    h('h3', {}, 'What is known of their looks'), h('p', {}, c.likeness), c.uncertain && h('h3', {}, 'What is guesswork'), c.uncertain && h('p', {}, c.uncertain),
    voice?.part,
    h('p', { class: 'small' }, 'The replies are written by an AI from what is recorded about this person. It can be wrong, so check anything that matters.')));
  d.addEventListener('close', () => voice?.still()); return d;
}
