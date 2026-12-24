import '@fontsource/alegreya/latin-500.css';
import '@fontsource/alegreya/latin-700.css';
import '@fontsource/alegreya/latin-ext-500.css';
import '@fontsource/alegreya-sans/latin-400.css';
import '@fontsource/alegreya-sans/latin-500.css';
import '@fontsource/alegreya-sans/latin-700.css';
import '@fontsource/alegreya-sans/latin-ext-400.css';
import './style.css';
import { api } from './api';
import { Stage } from './stage';
import { h, notice } from './ui/dom';
import { gallery } from './ui/gallery';
import { talk } from './ui/talk';

const view = document.querySelector<HTMLElement>('#stage')!, root = document.querySelector<HTMLElement>('#app')!;
let stage: Stage | undefined, leave = () => {}, turn = 0;
const home = () => { location.hash = ''; }, open = (id: string) => { location.hash = `#/${id}`; };

async function go() {
  const now = ++turn; leave(); leave = () => {};
  document.querySelectorAll('dialog').forEach((d) => d.close());
  const id = location.hash.match(/^#\/([\w-]+)$/)?.[1];
  document.body.classList.toggle('talking', !!id);
  if (!id) { document.title = 'Interactive Character'; leave = gallery(root, open); return; }
  let who;
  try { who = (await api.characters()).find((c) => c.id === id); } catch (e) { notice((e as Error).message); }
  if (now !== turn) return;
  if (!who) { home(); return; }
  document.title = who.name;
  if (!stage) try { stage = new Stage(view); } catch (e) { console.error(e); view.append(h('p', { class: 'nogl' }, 'This browser cannot show 3D pictures (WebGL is off).')); }
  leave = talk(root, stage, who, { home, open });
}
addEventListener('hashchange', () => void go());
void go();
