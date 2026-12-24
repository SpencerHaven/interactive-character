import { api, type Shown, type Status } from '../api';
import { h, icon, notice, sheet } from './dom';
import { createSheet, settingsSheet } from './sheets';

export function gallery(root: HTMLElement, open: (id: string) => void): () => void {
  const wall = h('ul', { class: 'wall' }); let status: Status | undefined;
  const create = () => void createSheet(status, (c) => open(c.id));
  const add = h('li', { class: 'add' }, h('button', { onclick: create }, h('span', { class: 'frame' }, icon('plus')), h('span', { class: 'who' }, 'Someone new'), h('span', { class: 'when' }, 'Anyone from history')));
  const warn = h('p', { class: 'warn', hidden: true });
  root.replaceChildren(h('main', { class: 'gallery' }, h('header', {}, h('h1', {}, 'Who would you like to talk with?'), h('button', { class: 'round', 'aria-label': 'Settings', title: 'Settings', onclick: () => void settingsSheet({ onNew: create }) }, icon('gear'))), warn, wall));

  const card = (c: Shown) => {
    const img = h('img', { alt: '', src: `/api/characters/${c.id}/portrait`, onerror: () => img.replaceWith(h('span', { class: 'initial', 'aria-hidden': 'true' }, c.name[0])) });
    return h('li', {}, h('button', { onclick: () => open(c.id) }, h('span', { class: 'frame' }, img), h('span', { class: 'who' }, c.name), h('span', { class: 'when' }, [c.epithet, c.dates].filter(Boolean).join(', '))),
      h('button', { class: 'round remove', 'aria-label': `Delete ${c.name}`, title: 'Delete', onclick: () => ask(c) }, icon('bin')));
  };
  const ask = (c: Shown) => { const d = sheet(`Delete ${c.name}?`, h('div', { class: 'body' }, h('p', {}, 'This also deletes your conversation with them. It cannot be undone.'), h('div', { class: 'actions' },
    h('button', { class: 'main', onclick: async () => { d.close(); try { await api.remove(c.id); } catch (e) { notice((e as Error).message); } void load(); } }, 'Delete'), h('button', { class: 'plain', onclick: () => d.close() }, 'Keep'))), 'small'); };
  const load = async () => {
    try { wall.replaceChildren(...(await api.characters()).map(card), add); } catch (e) { warn.textContent = (e as Error).message; warn.hidden = false; }
  };
  const again = () => void load();
  document.addEventListener('characters-changed', again);
  void load();
  void api.status().then((s) => { status = s; if (!s.claude) { warn.textContent = 'You can look around, but nobody can answer yet: add your ANTHROPIC_API_KEY to the .env file and restart the app.'; warn.hidden = false; } }).catch(() => {});
  return () => document.removeEventListener('characters-changed', again);
}
