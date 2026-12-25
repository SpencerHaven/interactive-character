/** Face to face with one character. */
import type { Message } from '../../shared/spec';
import { api, type Shown, type Status } from '../api';
import { change, onChange, settings } from '../settings';
import type { Stage } from '../stage';
import { ambience } from '../talk/ambience';
import { Conversation, type State } from '../talk/conversation';
import { h, icon, notice, setIcon } from './dom';
import { aboutSheet, createSheet, settingsSheet } from './sheets';

const STATE: Record<State, string> = { idle: '', listening: 'Listening', 'writing-down': 'Listening', thinking: 'Thinking', speaking: '' };

export function talk(root: HTMLElement, stage: Stage | undefined, who: Shown, nav: { home(): void; open(id: string): void }): () => void {
  let gone = false, status: Status | undefined, talker: Conversation | undefined, quiet = () => {}, off = () => {};
  const input = h('textarea', { rows: 1, placeholder: `Say something to ${who.name}`, 'aria-label': `Say something to ${who.name}`, maxLength: 8000 });
  const mic = h('button', { type: 'button', class: 'round mic', title: 'Talk with the microphone', 'aria-pressed': 'false', 'aria-label': 'Microphone', disabled: true, onclick: () => void talker?.listen(!talker.micOn) }, icon('mic'));
  const send = h('button', { class: 'round send', 'aria-label': 'Send', title: 'Send', disabled: true }, icon('send'));
  const form = h('form', { class: 'composer', onsubmit: (e: Event) => { e.preventDefault(); submit(); } }, mic, input, send);
  const caption = h('p', { class: 'caption', 'aria-live': 'polite' }), state = h('p', { class: 'state', role: 'status' });
  const words = h('p', {}), bubble = h('div', { class: 'bubble', hidden: true }, h('div', { class: 'scroll' }, words));
  const aloud = h('button', { class: 'round', onclick: () => change({ aloud: !settings.aloud }) }, icon('voice')), shown = h('button', { class: 'round', onclick: () => change({ bubble: !settings.bubble }) }, icon('bubble'));
  const log = h('ol'), drawer = h('aside', { class: 'log', hidden: true, 'aria-label': 'Conversation so far' }, h('header', {}, h('h2', {}, 'Conversation'), h('button', { class: 'round', 'aria-label': 'Close', onclick: () => (drawer.hidden = true) }, icon('close'))), log);
  const cover = h('div', { class: 'cover' }, h('div', {}, h('p', { class: 'where' }, [who.setting.place, who.setting.year].filter(Boolean).join(', ')), h('h1', {}, who.name), h('p', { class: 'wait' }, 'Setting the scene')));
  cover.style.setProperty('--portrait', `url(/api/characters/${who.id}/portrait)`);
  const about = () => {
    let again = false; // Listening to voices should not be taken for the visitor talking.
    const d = aboutSheet(who, status, () => { talker?.interrupt(); if (talker?.micOn) { again = true; void talker.listen(false); } });
    d.addEventListener('close', () => { if (again && !gone) void talker?.listen(true); });
  };
  const create = () => void createSheet(status, (c) => nav.open(c.id));
  root.replaceChildren(h('main', { class: 'talk' },
    h('header', {}, h('button', { class: 'round', 'aria-label': 'All characters', title: 'All characters', onclick: nav.home }, icon('back')),
      h('button', { class: 'title', title: 'About them', onclick: about }, h('strong', {}, who.name), h('span', {}, [who.setting.place, who.setting.year].filter(Boolean).join(', '))),
      h('div', { class: 'tools' }, aloud, shown, h('button', { class: 'round', 'aria-label': 'Conversation so far', title: 'Conversation so far', onclick: () => { drawer.hidden = !drawer.hidden; log.scrollTop = 1e6; } }, icon('log')),
        h('button', { class: 'round', 'aria-label': 'Settings', title: 'Settings', onclick: () => void settingsSheet({ who, onNew: create, onRestart: () => void talker?.restart() }) }, icon('gear')))),
    bubble, h('footer', {}, caption, form, state), drawer, cover));

  const submit = () => {
    const t = input.value.trim();
    if (t) { input.value = ''; size(); talker?.send(t); } else talker?.interrupt();
  };
  const size = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 140)}px`; buttons(); };
  const buttons = () => { const busy = !!talker?.reply && !input.value.trim(); setIcon(send, busy ? 'stop' : 'send'); send.title = busy ? 'Stop them' : 'Send'; send.setAttribute('aria-label', send.title); send.disabled = !talker || !busy && !input.value.trim(); };
  input.addEventListener('input', size);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
  const keys = (e: KeyboardEvent) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') { if (!drawer.hidden) drawer.hidden = true; else talker?.interrupt(); return; }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !(e.target as HTMLElement).closest('input,textarea,select,button')) input.focus();
  };
  document.addEventListener('keydown', keys);

  const sync = () => {
    for (const [b, on, a, z] of [[aloud, settings.aloud, 'Speaking aloud: on', 'Speaking aloud: off'], [shown, settings.bubble, 'Speech bubble: on', 'Speech bubble: off']] as const) { b.setAttribute('aria-pressed', String(on)); b.title = on ? a : z; b.setAttribute('aria-label', a.split(':')[0]); }
    setIcon(aloud, settings.aloud ? 'voice' : 'mute');
    talker?.setAloud(settings.aloud); stage?.setQuality(settings.quality);
    if (stage) stage.offset = settings.bubble && innerWidth > innerHeight * 1.15 ? -0.1 : 0;
    if (!settings.bubble) bubble.hidden = true;
    quiet(); quiet = () => {}; if (talker && settings.ambience) quiet = ambience(talker.ctx, talker.ctx.destination, who.scene.ambience, ['room', 'hall', 'tent'].includes(who.scene.kind));
  };
  const lines = (m: Message[]) => {
    log.replaceChildren(...m.map((x) => h('li', { class: x.role }, h('b', {}, x.role === 'user' ? 'You' : who.name), h('p', {}, x.interrupted ? `${x.text}…` : x.text))));
    if (!drawer.hidden) log.scrollTop = 1e6;
  };

  let last = '';
  let shownReply: Conversation['reply'];
  const frame = () => {
    const r = (shownReply = talker?.reply ?? shownReply);
    if (r) {
      const t = r.voice.heard(), dots = !t && r === talker!.reply && talker!.state === 'thinking';
      bubble.classList.toggle('dots', dots);
      if (t !== last) { last = t; words.textContent = t; const s = words.parentElement!; s.scrollTop = s.scrollHeight; }
      bubble.hidden = !settings.bubble || (!t && !dots);
    }
    if (!bubble.hidden && stage) {
      const p = stage.mouthPoint(), wide = innerWidth > innerHeight * 1.15;
      bubble.classList.toggle('beside', wide);
      if (wide) { bubble.style.left = `${Math.min(p.x + p.head * 0.72, innerWidth - 300)}px`; bubble.style.top = `${p.y}px`; } else bubble.style.left = bubble.style.top = '';
    }
  };

  void (async () => {
    status = await api.status().catch(() => undefined);
    if (gone) return;
    const c = talker = new Conversation(who, { aloud: settings.aloud, eleven: !!status?.eleven }, {
      onState: (s) => {
        state.textContent = STATE[s]; buttons(); mic.classList.toggle('hearing', s === 'listening');
        if (stage?.performer) stage.performer.activity = s === 'writing-down' ? 'listening' : s === 'idle' ? (c.micOn ? 'listening' : 'idle') : s;
        if (s === 'speaking') caption.textContent = '';
        if (s === 'thinking') { const m = c.messages.at(-1); last = ''; words.textContent = ''; caption.textContent = m?.role === 'user' ? m.text : ''; }
      },
      onMessages: lines, onError: notice, onPartial: (t) => { caption.textContent = t; },
      onMic: (on) => { mic.setAttribute('aria-pressed', String(on)); mic.title = on ? 'Turn the microphone off' : 'Talk with the microphone'; input.placeholder = on ? 'Just start talking, or type' : `Say something to ${who.name}`; },
    });
    if (status?.eleven) void api.prepareVoice(who.id).then((v) => { who.voice = v; }).catch((e) => notice(`${e.message}`));
    const [, seen] = await Promise.all([c.open().catch((e) => notice(e.message)), stage?.show(who.look, who.scene).catch((e) => { console.error(e); notice('The 3D picture could not be made. You can still talk.'); return true; })]);
    if (gone || seen === false) return;
    if (stage) { stage.onFrame = frame; if (stage.performer) stage.performer.mouth = () => c.reply?.voice.mouth() ?? {}; stage.start(); void stage.portrait().then((b) => b && api.portrait(who.id, b)).catch(() => {}); }
    else { const t = setInterval(() => (gone ? clearInterval(t) : frame()), 60); }
    mic.disabled = false; buttons(); sync(); off = onChange(sync);
    const enter = () => { cover.classList.add('gone'); setTimeout(() => cover.remove(), 900); void c.ctx.resume(); c.greet(); if (!('ontouchstart' in window)) input.focus(); };
    // A browser lets a page make sound only after a click. Coming from the gallery there has been one.
    if (c.ctx.state === 'running' || navigator.userActivation?.hasBeenActive !== false) enter();
    else { cover.querySelector('.wait')!.replaceWith(h('button', { class: 'main', onclick: enter }, 'Go in')); cover.querySelector('button')!.focus(); }
  })();
  sync();

  return () => { gone = true; document.removeEventListener('keydown', keys); off(); quiet(); talker?.close(); if (stage) { stage.onFrame = undefined; stage.stop(); } };
}
