/** Characters and conversations, kept as files. Anything with the same methods (a database, say) can stand in. */
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CharacterSchema, type Character, type Message } from '../shared/spec';

export interface Store {
  list(): Promise<Character[]>;
  get(id: string): Promise<Character | undefined>;
  put(c: Character): Promise<void>;
  remove(id: string): Promise<void>;
  portrait(id: string): Promise<Uint8Array<ArrayBuffer> | undefined>;
  setPortrait(id: string, jpeg: Uint8Array): Promise<void>;
  messages(id: string): Promise<Message[]>;
  /** Reads, changes and writes a conversation with nothing else able to come between. */
  edit(id: string, change: (m: Message[]) => Message[]): Promise<Message[]>;
}
const SAFE = /^[a-z0-9][a-z0-9-]{0,80}$/;

export class FileStore implements Store {
  private turn = new Map<string, Promise<unknown>>();
  private ready?: Promise<void>;
  constructor(private dir: string, private seeds?: string) {}

  private file(kind: 'characters' | 'conversations', id: string) {
    if (!SAFE.test(id)) throw new Error('Bad character id');
    return join(this.dir, kind, `${id}.json`);
  }
  private async read<T>(file: string): Promise<T | undefined> {
    try { return JSON.parse(await readFile(file, 'utf8')) as T; } catch (e: any) { if (e.code === 'ENOENT') return undefined; throw e; }
  }
  private async write(file: string, value: unknown) {
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(tmp, JSON.stringify(value, null, 1)); await rename(tmp, file);
  }
  private one<T>(key: string, job: () => Promise<T>): Promise<T> {
    const next = (this.turn.get(key) ?? Promise.resolve()).then(job, job);
    this.turn.set(key, next.catch(() => {}));
    return next;
  }
  /** Makes the folders, and puts in the characters that come with the app the first time each is seen. */
  private init() {
    return this.ready ??= (async () => {
      for (const d of ['characters', 'conversations']) await mkdir(join(this.dir, d), { recursive: true });
      if (!this.seeds) return;
      const seenFile = join(this.dir, 'seeded.json'), seen = await this.read<string[]>(seenFile) ?? [], before = seen.length;
      for (const f of (await readdir(this.seeds)).filter((x) => x.endsWith('.json'))) {
        const c = CharacterSchema.parse(JSON.parse(await readFile(join(this.seeds, f), 'utf8')));
        if (seen.includes(c.id)) continue;
        await this.write(this.file('characters', c.id), c); await copyFile(join(this.seeds, f.replace(/json$/, 'jpg')), this.picture(c.id)).catch(() => {}); seen.push(c.id);
      }
      if (seen.length !== before) await this.write(seenFile, seen);
    })();
  }

  async list() {
    await this.init();
    const names = (await readdir(join(this.dir, 'characters'))).filter((f) => f.endsWith('.json'));
    const all = await Promise.all(names.map((f) => this.get(f.slice(0, -5)).catch(() => undefined)));
    return all.filter((c) => !!c).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async get(id: string) {
    await this.init();
    const c = await this.read<unknown>(this.file('characters', id));
    return c === undefined ? undefined : CharacterSchema.parse(c);
  }
  async put(c: Character) { await this.init(); await this.one(c.id, () => this.write(this.file('characters', c.id), c)); }
  async remove(id: string) {
    await this.init();
    await this.one(id, async () => { await rm(this.file('characters', id), { force: true }); await rm(this.file('conversations', id), { force: true }); await rm(this.picture(id), { force: true }); });
  }
  private picture(id: string) { return this.file('characters', id).replace(/json$/, 'jpg'); }
  async portrait(id: string) { try { return new Uint8Array(await readFile(this.picture(id))); } catch { return undefined; } }
  async setPortrait(id: string, jpeg: Uint8Array) { const f = this.picture(id); await this.one(id, () => writeFile(f, jpeg)); }
  async messages(id: string) { await this.init(); return await this.read<Message[]>(this.file('conversations', id)) ?? []; }
  async edit(id: string, change: (m: Message[]) => Message[]) {
    await this.init();
    return this.one(id, async () => {
      const next = change(await this.read<Message[]>(this.file('conversations', id)) ?? []);
      await this.write(this.file('conversations', id), next); return next;
    });
  }
}
