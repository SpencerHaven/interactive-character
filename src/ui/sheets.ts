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
    h('h3', {}, 'The scene'), toggle('Background sound', 'Wind, fire, bells, whatever suits the place', 'ambience'), h('label', { class: 'row' }, h('span', {}, 'Picture quality', h('small', {}, 'Lower it if movement is not smooth')), pick),
    h('h3', {}, 'Characters'), h('div', { class: 'actions' }, h('button', { class: 'plain', onclick: () => { d.close(); o.onNew(); } }, 'Create a character'),
      o.who && o.onRestart && h('button', { class: 'plain', onclick: () => { d.close(); o.onRestart!(); } }, 'Start this conversation over')),
    h('h3', {}, 'Connections'), keys));
  const line = (ok: boolean, name: string, text: string) => h('p', { class: ok ? 'ok' : 'missing' }, h('b', {}, name), ' ', text);
  const s = await api.status().catch(() => undefined);
  keys.replaceChildren(...(s ? [
    line(s.claude, 'Claude', s.claude ? 'is connected and writes the replies.' : 'is not connected, so nobody can answer. Add ANTHROPIC_API_KEY to the .env file and restart the app.'),
    line(s.eleven, 'ElevenLabs', s.eleven ? 'is connected, for the voices and the microphone.' : 'is not connected. Characters use this browser’s own voice, without an accent, until you add ELEVENLABS_API_KEY to the .env file and restart.'),
  ] : [h('p', { class: 'missing' }, 'The app’s server is not answering.')]));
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
/** Whether they speak with a voice of their own, why not, and what to do about it. */
function voicePart(c: Shown) {
  const words = [c.voice.description, c.voice.accent && `Accent: ${c.voice.accent}.`].filter(Boolean).join(' '), part = h('div', {});
  const draw = () => {
    if (c.voice.own) return part.replaceChildren(h('h3', {}, 'Their voice'), h('p', {}, 'Made for them, from what is known and guessed about how they spoke.'));
    const again = h('button', { class: 'main', onclick: async () => {
      again.disabled = true; again.textContent = 'Making the voice…';
      try { c.voice = await api.prepareVoice(c.id, true); draw(); } catch (e) { c.voice.trouble = (e as Error).message; draw(); }
    } }, 'Make their own voice');
    const copy = h('button', { class: 'plain', onclick: () => void navigator.clipboard.writeText(words).then(() => { copy.textContent = 'Copied'; }).catch(() => { copy.textContent = 'Select the text above to copy it'; }) }, 'Copy the description');
    part.replaceChildren(h('h3', {}, 'Their voice'), h('p', {}, 'This is a ready-made voice, so the accent is not theirs.'), ...(c.voice.trouble ? [h('p', { class: 'problem' }, c.voice.trouble)] : []), again,
      h('p', {}, `Or make one yourself: on elevenlabs.io, design a voice from this description and save it under the name “${c.name}”. Then leave and come back in.`), h('blockquote', {}, words), copy);
  };
  draw(); return part;
}
export function aboutSheet(c: Shown, status?: Status) {
  sheet(c.name, h('div', { class: 'body about' }, h('p', { class: 'lead' }, [c.epithet, c.dates].filter(Boolean).join(', ')), h('p', {}, c.summary),
    h('h3', {}, 'What is known of their looks'), h('p', {}, c.likeness), c.uncertain && h('h3', {}, 'What is guesswork'), c.uncertain && h('p', {}, c.uncertain),
    status?.eleven && c.voice.ready && voicePart(c),
    h('p', { class: 'small' }, 'The replies are written by an AI from what is recorded about this person. It can be wrong, so check anything that matters.')));
}
