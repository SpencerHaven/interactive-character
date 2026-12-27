import type { Quality } from './stage';
export interface Settings { aloud: boolean; bubble: boolean; ambience: boolean; quality: Quality }
const KEY = 'interactive-character';
const load = (): Settings => { const d: Settings = { aloud: true, bubble: true, ambience: true, quality: 'high' }; try { return { ...d, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return d; } };
export const settings = load();
const listeners = new Set<() => void>();
export function change(patch: Partial<Settings>) {
  Object.assign(settings, patch);
  // Their words have to come across somehow: switching one way off switches the other on.
  if (!settings.aloud && !settings.bubble) { if ('aloud' in patch) settings.bubble = true; else settings.aloud = true; }
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* Kept for this visit only. */ }
  listeners.forEach((f) => f());
}
export function onChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }
