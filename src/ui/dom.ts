type Kid = Node | string | null | undefined | false;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false || v === null) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') e.className = v as string; else if (k in e && !k.includes('-')) (e as any)[k] = v; else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...kids.filter((x): x is Node | string => !!x));
  return e;
}
const ICONS = {
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
  send: '<path d="M5 12h13M12.5 6l6 6-6 6"/>', back: '<path d="M19 12H6M11.5 6l-6 6 6 6"/>',
  voice: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>', mute: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"/>',
  bubble: '<path d="M4 5h16v11h-8.5L7 20v-4H4z"/>', log: '<path d="M5 6h14M5 12h14M5 18h9"/>',
  gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>', stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>', bin: '<path d="M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7"/>',
};
export type Icon = keyof typeof ICONS;
export function icon(name: Icon): HTMLElement { const s = h('span', { class: 'icon', 'aria-hidden': 'true' }); s.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`; return s; }
export function setIcon(b: HTMLElement, name: Icon) { b.querySelector('.icon')?.replaceWith(icon(name)); }

/** Short messages that go away by themselves. */
export function notice(text: string) {
  let box = document.querySelector('.notices'); if (!box) document.body.append((box = h('div', { class: 'notices', role: 'status' })));
  if ([...box.children].some((c) => c.textContent === text)) return;
  const n = h('p', {}, text); box.append(n); setTimeout(() => n.remove(), 4000 + text.length * 45);
}

/** A sheet over the page. Closes with Escape, a click outside, or its own button. */
export function sheet(title: string, body: HTMLElement, cls = ''): HTMLDialogElement {
  const d = h('dialog', { class: `sheet ${cls}`, 'aria-label': title });
  d.append(h('header', {}, h('h2', {}, title), h('button', { class: 'round', 'aria-label': 'Close', onclick: () => d.close() }, icon('close'))), body);
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  d.addEventListener('close', () => d.remove());
  document.body.append(d); d.showModal(); return d;
}
