/** Reads the binary packs that tools/build-assets.mjs writes. */
type Arr = Float32Array | Uint32Array | Uint16Array | Int16Array | Uint8Array;
const TYPES = { Float32Array, Uint32Array, Uint16Array, Int16Array, Uint8Array } as const;

export interface Pack<M = any> { meta: M; a: Record<string, any> }

export const ASSETS = '/assets/human/';
const cache = new Map<string, Promise<Pack>>();

export function loadPack<M = any>(file: string): Promise<Pack<M>> {
  let p = cache.get(file);
  if (!p) {
    p = read(file);
    p.catch(() => cache.delete(file));
    cache.set(file, p);
  }
  return p as Promise<Pack<M>>;
}

async function read(file: string): Promise<Pack> {
  const res = await fetch(ASSETS + file);
  if (!res.ok) throw new Error(`Could not load ${file} (${res.status})`);
  let buf = await res.arrayBuffer();
  const magic = new Uint8Array(buf, 0, 2);
  // Some servers decompress .bin files on the way; only unzip what is still zipped.
  if (magic[0] === 0x1f && magic[1] === 0x8b)
    buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const n = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const a: Record<string, Arr> = {};
  for (const x of head.arrays) a[x.name] = new TYPES[x.type as keyof typeof TYPES](buf, 4 + n + x.offset, x.length);
  return { meta: head.meta, a };
}

export interface AssetIndex {
  skins: Record<string, string>;
  eyes: Record<string, string>;
  fit: Record<string, { map?: string; normal?: string; natural?: string; alpha?: boolean; roughness?: number }>;
}
let index: Promise<AssetIndex> | undefined;
export const loadIndex = () => (index ??= fetch(ASSETS + 'index.json').then((r) => r.json()));
