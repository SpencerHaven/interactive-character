/**
 * The description of a character: who they are, how they talk, what they look like and where they are.
 * Claude writes these for new characters, so every field is forgiving: anything missing or out of range falls
 * back to something sensible rather than failing.
 */
import { z } from 'zod';

const num = (min: number, max: number, dflt: number) =>
  z.coerce.number().catch(dflt).default(dflt).transform((x) => Math.min(max, Math.max(min, Number.isFinite(x) ? x : dflt)));
const oneOf = <const T extends readonly [string, ...string[]]>(values: T, dflt: T[number]) =>
  z.enum(values).catch(dflt as never).default(dflt as never);
const text = (dflt = '') => z.string().catch(dflt).default(dflt);
const color = (dflt: string) => z.string().regex(/^#[0-9a-fA-F]{6}$/).catch(dflt).default(dflt);
const bool = (dflt: boolean) => z.boolean().catch(dflt).default(dflt);
/** A list that drops the entries it cannot read instead of rejecting them all. */
const list = <T extends z.ZodType>(item: T, max: number) =>
  z.array(z.unknown()).catch([]).default([]).transform((xs) =>
    xs.flatMap((x) => { const r = item.safeParse(x); return r.success ? [r.data as z.output<T>] : []; }).slice(0, max));

// ---- Appearance ---------------------------------------------------------------------------------

/** Facial and body sliders, -1 to 1. The comment is what the positive direction does. */
export const FEATURES: Record<string, string> = {
  'head-fat': 'fuller, fleshier face', 'head-age': 'older bone structure', 'head-oval': 'oval face (0..1)',
  'head-round': 'round face (0..1)', 'head-rectangular': 'long rectangular face (0..1)', 'head-square': 'square face (0..1)',
  'head-triangular': 'jaw wider than brow (0..1)', 'head-invertedtriangular': 'brow wider than jaw (0..1)',
  'head-diamond': 'wide cheekbones, narrow brow and jaw (0..1)', 'head-scale-vert': 'taller head',
  'head-scale-horiz': 'wider head', 'head-scale-depth': 'deeper head',
  'forehead-scale-vert': 'higher forehead', 'forehead-nubian': 'more domed forehead', 'forehead-temple': 'fuller temples',
  'eyebrows-trans': 'higher brows', 'eyebrows-angle': 'outer brows angled up',
  'eye-scale': 'larger eyes', 'eye-trans': 'eyes further apart', 'eye-bag': 'heavier bags under the eyes',
  'eye-height2': 'eyes more open', 'eye-push1': 'more prominent eyes', 'eye-corner2': 'outer eye corners higher',
  'eye-epicanthus': 'less epicanthic fold (negative gives a fold)', 'eye-eyefold': 'heavier upper lid',
  'nose-scale-vert': 'longer nose', 'nose-scale-horiz': 'wider nose', 'nose-scale-depth': 'nose projects further',
  'nose-hump': 'bump on the bridge', 'nose-curve': 'convex, aquiline profile (negative is concave)', 'nose-greek': 'straight Greek profile',
  'nose-point': 'upturned tip (negative droops)', 'nose-point-width': 'wider tip', 'nose-nostrils-width': 'wider nostrils',
  'nose-width1': 'wider upper bridge', 'nose-width2': 'wider middle bridge', 'nose-volume': 'fleshier nose',
  'mouth-scale-horiz': 'wider mouth', 'mouth-upperlip-volume': 'fuller upper lip', 'mouth-lowerlip-volume': 'fuller lower lip',
  'mouth-angles': 'mouth corners up', 'mouth-laugh-lines': 'softer smile lines (negative deepens them)', 'mouth-trans': 'mouth higher',
  'chin-prominent': 'stronger chin', 'chin-width': 'wider chin', 'chin-height': 'taller chin', 'chin-cleft': 'cleft chin',
  'chin-bones': 'broader jaw corners', 'chin-jaw-drop': 'lower, heavier jaw', 'chin-prognathism': 'jaw juts forward',
  'cheek-bones': 'stronger cheekbones', 'cheek-volume': 'fuller cheeks (negative is gaunt)', 'cheek-inner': 'fuller inner cheeks',
  'ear-scale': 'larger ears', 'ear-wing': 'ears stick out', 'ear-lobe': 'longer lobes',
  'neck-double': 'double chin', 'neck-scale-horiz': 'thicker neck', 'neck-scale-vert': 'longer neck',
  'torso-scale-horiz': 'broader torso', 'torso-scale-depth': 'deeper chest', 'stomach-tone': 'flatter stomach (negative is a paunch)',
};

export const HAIR_STYLES = ['bald', 'shaved', 'tonsure', 'fringe_of_hair', 'receding', 'cropped', 'short', 'caesar', 'side_part',
  'swept_back', 'medium', 'shoulder_length', 'long', 'wild', 'short_curls', 'long_curls', 'bun', 'braid', 'ponytail', 'bob', 'afro',
  'powdered_wig', 'long_wig', 'topknot'] as const;
export const BEARD_STYLES = ['none', 'stubble', 'moustache', 'walrus_moustache', 'handlebar', 'goatee', 'van_dyke', 'short', 'full',
  'long', 'chin_curtain', 'mutton_chops'] as const;
export const GARMENTS = ['robe', 'tunic', 'habit', 'scapular', 'cowl', 'cloak', 'toga', 'himation', 'doublet', 'gown', 'coat', 'waistcoat',
  'shirt', 'breastplate', 'mail', 'kimono', 'suit', 'double_breasted_suit', 'dinner_jacket', 'bow_tie_suit', 'womens_suit', 'flapper_dress', 'ruffled_dress',
  'mycenaean_tunic', 'shawl', 'stole', 'sash', 'belt', 'ruff', 'cravat', 'collar', 'fur_collar', 'necklace', 'chain', 'cross', 'rosary',
  'medals', 'epaulettes'] as const;
export const HEADWEAR = ['none', 'hood_up', 'skullcap', 'crown', 'laurel', 'diadem', 'turban', 'veil', 'wimple', 'headscarf', 'coif', 'beret',
  'flat_cap', 'top_hat', 'bowler', 'fedora', 'tricorn', 'bicorne', 'wide_brim', 'fur_hat', 'helmet', 'nemes', 'phrygian', 'mitre',
  'pillbox', 'feather_headdress', 'scholar_hat', 'bandana'] as const;
export const FABRICS = ['wool', 'linen', 'silk', 'velvet', 'leather', 'cotton', 'brocade', 'metal', 'fur'] as const;
export const PATTERNS = ['plain', 'stripes', 'checks', 'damask', 'trim', 'embroidered'] as const;
export const EYE_COLORS = ['blackbrown', 'darkbrown', 'brown', 'brownlight', 'green', 'grey', 'blue', 'lightblue', 'deepblue', 'bluegreen'] as const;
export const MOODS = ['neutral', 'serene', 'warm', 'amused', 'stern', 'melancholy', 'fierce', 'curious', 'weary', 'proud'] as const;

export const GarmentSchema = z.object({
  type: z.enum(GARMENTS),
  color: color('#6b5a48'), color2: color('#d8c9a8'),
  fabric: oneOf(FABRICS, 'wool'), pattern: oneOf(PATTERNS, 'plain'),
  /** Robes, gowns and coats: 0 narrow .. 1 very wide sleeves. */
  sleeves: num(0, 1, 0.35),
  /** 0 close-fitting .. 1 voluminous. */
  fullness: num(0, 1, 0.4),
});
export type Garment = z.output<typeof GarmentSchema>;

export const LookSchema = z.object({
  sex: oneOf(['male', 'female'], 'male'),
  age: num(12, 95, 45), height: num(0, 1, 0.5), weight: num(0, 1, 0.5), muscle: num(0, 1, 0.5),
  ancestry: z.object({ african: num(0, 1, 0), asian: num(0, 1, 0), caucasian: num(0, 1, 0) }).catch({ african: 0, asian: 0, caucasian: 1 })
    .default({ african: 0, asian: 0, caucasian: 1 }),
  skinTone: color('#d9ab8b'),
  features: z.record(z.string(), z.unknown()).catch({}).default({}).transform((f) =>
    Object.fromEntries(Object.entries(f).filter(([k]) => k in FEATURES).map(([k, v]) => [k, Math.max(-1, Math.min(1, Number(v) || 0))]))),
  eyes: oneOf(EYE_COLORS, 'brown'),
  hair: z.object({ style: oneOf(HAIR_STYLES, 'short'), color: color('#3a2a1e'), grey: num(0, 1, 0) })
    .catch({ style: 'short', color: '#3a2a1e', grey: 0 }).default({ style: 'short', color: '#3a2a1e', grey: 0 }),
  beard: z.object({ style: oneOf(BEARD_STYLES, 'none'), color: color('#3a2a1e'), grey: num(0, 1, 0) })
    .catch({ style: 'none', color: '#3a2a1e', grey: 0 }).default({ style: 'none', color: '#3a2a1e', grey: 0 }),
  brows: num(0, 1, 0.5),
  headwear: z.object({ type: oneOf(HEADWEAR, 'none'), color: color('#3b3027'), color2: color('#b8963e') })
    .catch({ type: 'none', color: '#3b3027', color2: '#b8963e' }).default({ type: 'none', color: '#3b3027', color2: '#b8963e' }),
  glasses: oneOf(['none', 'round', 'pince_nez', 'oval', 'square'], 'none'),
  outfit: list(GarmentSchema, 8),
  mood: oneOf(MOODS, 'neutral'),
});
export type Look = z.output<typeof LookSchema>;

// ---- Setting -------------------------------------------------------------------------------------

export const MATERIALS = ['stone_block', 'rough_stone', 'marble', 'brick', 'plaster', 'whitewash', 'wood_plank', 'wood_panel', 'mud_brick',
  'flagstone', 'tile', 'checker', 'parquet', 'earth', 'sand', 'grass', 'snow', 'carpet', 'wallpaper', 'canvas', 'metal', 'gold', 'water', 'thatch', 'paper'] as const;
export const PROPS = ['desk', 'table', 'writing_slope', 'lectern', 'chair', 'armchair', 'throne', 'bench', 'stool', 'bed', 'bookshelf', 'cabinet', 'chest',
  'books', 'open_book', 'papers', 'scrolls', 'inkwell', 'candle', 'candelabra', 'oil_lamp', 'lantern', 'chandelier', 'electric_lamp', 'brazier', 'fireplace',
  'crucifix', 'icon', 'altar', 'statue', 'bust', 'painting', 'mirror', 'tapestry', 'banner', 'rug', 'curtain', 'map', 'clock', 'hourglass', 'globe',
  'armillary_sphere', 'telescope', 'microscope', 'lab_glassware', 'easel', 'blackboard', 'typewriter', 'piano', 'harpsichord', 'violin', 'column', 'arch', 'stairs',
  'balustrade', 'amphora', 'vase', 'bowl', 'jug', 'goblet', 'barrel', 'crate', 'sack', 'basket', 'cannon', 'sword_rack', 'shield', 'spears', 'tent', 'wagon',
  'ship_mast', 'ship_wheel', 'rope_coil', 'anchor', 'loom', 'spinning_wheel', 'machine', 'coil', 'radio', 'microphone', 'tree', 'cypress', 'palm', 'pine', 'bush',
  'potted_plant', 'rock', 'hill', 'mountain', 'house', 'tower', 'temple', 'church', 'pyramid', 'city_wall', 'fence', 'well', 'fountain', 'campfire', 'flag'] as const;

export const AMBIENCES = ['none', 'fire', 'birds', 'wind', 'sea', 'rain', 'crickets', 'bells', 'city'] as const;
export const AMBIENCE_HINT = AMBIENCES.map((a) => `"${a}"`).join(' | ');

const vec3 = (d: [number, number, number]) => z.array(z.coerce.number()).length(3).catch(d).default(d).transform((v) => v as [number, number, number]);
export const PropSchema = z.object({
  type: z.enum(PROPS),
  /** Metres: x right, y up, z towards the viewer. The character stands at the origin facing +z. */
  at: vec3([0, 0, -2]),
  turn: num(-360, 360, 0), size: num(0.1, 20, 1),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().catch(undefined),
});
export type Prop = z.output<typeof PropSchema>;

export const ShapeSchema = z.object({
  shape: z.enum(['box', 'cylinder', 'sphere', 'cone', 'torus']),
  at: vec3([0, 0.5, -2]), scale: vec3([0.2, 0.2, 0.2]), rotate: vec3([0, 0, 0]),
  color: color('#8a7a66'), material: oneOf(MATERIALS, 'plaster'), glow: num(0, 5, 0),
});

export const SceneSchema = z.object({
  kind: oneOf(['room', 'hall', 'courtyard', 'outdoors', 'tent', 'ship'], 'room'),
  size: z.object({ width: num(3, 40, 7), depth: num(3, 40, 7), height: num(2.2, 20, 3.4) }).catch({ width: 7, depth: 7, height: 3.4 })
    .default({ width: 7, depth: 7, height: 3.4 }),
  walls: z.object({ material: oneOf(MATERIALS, 'plaster'), color: color('#cbbfa8'), wainscot: bool(false) })
    .catch({ material: 'plaster', color: '#cbbfa8', wainscot: false }).default({ material: 'plaster', color: '#cbbfa8', wainscot: false }),
  floor: z.object({ material: oneOf(MATERIALS, 'wood_plank'), color: color('#7a5c40') })
    .catch({ material: 'wood_plank', color: '#7a5c40' }).default({ material: 'wood_plank', color: '#7a5c40' }),
  ceiling: oneOf(['flat', 'beams', 'barrel_vault', 'ribbed_vault', 'coffered', 'none'], 'flat'),
  windows: z.object({ style: oneOf(['none', 'square', 'tall', 'arched', 'gothic', 'round', 'lattice', 'columns'], 'square'), count: num(0, 6, 1),
    wall: oneOf(['left', 'right', 'back', 'both_sides'], 'left') }).catch({ style: 'square', count: 1, wall: 'left' }).default({ style: 'square', count: 1, wall: 'left' }),
  time: oneOf(['dawn', 'morning', 'midday', 'afternoon', 'golden_hour', 'dusk', 'night'], 'afternoon'),
  weather: oneOf(['clear', 'cloudy', 'overcast', 'fog', 'rain', 'snow'], 'clear'),
  /** What lies beyond the windows, or around an outdoor scene. */
  view: oneOf(['sky', 'hills', 'mountains', 'sea', 'city', 'desert', 'forest', 'fields'], 'hills'),
  ambience: oneOf(AMBIENCES, 'none'),
  props: list(PropSchema, 40),
  shapes: list(ShapeSchema, 60),
});
export type Scene = z.output<typeof SceneSchema>;

// ---- The whole character ----------------------------------------------------------------------------

export const VoiceSchema = z.object({
  /** What the voice sounds like, for voice design. */
  description: text('A mature speaking voice, warm and measured.'),
  /** Something they might say, read aloud while the voice is designed. */
  sample: text(),
  accent: text(), speed: num(0.7, 1.2, 0.95), stability: num(0, 1, 0.45),
  /** The ElevenLabs voice in use, once there is one. */
  voiceId: z.string().optional().catch(undefined),
  /** True when the app made this voice, so it may delete it too. */
  designed: bool(false),
  /** True when the voice was made for this character, by the app or by the visitor on the ElevenLabs site. */
  own: bool(false),
  /** True when the visitor prefers a ready-made voice. `spare` is then the voice the app had made, kept in case they change their mind. */
  standard: bool(false), spare: z.string().optional().catch(undefined),
});

export const CharacterSchema = z.object({
  id: z.string().min(1), name: z.string().min(1),
  epithet: text(), dates: text(),
  /** The moment we meet them. */
  setting: z.object({ place: text(), year: text(), description: text() }).catch({ place: '', year: '', description: '' })
    .default({ place: '', year: '', description: '' }),
  summary: text(), greeting: text(),
  /** The dossier that goes in front of the model: life, views, manner of speaking, what they know. */
  persona: text(),
  /** What is guessed rather than recorded, shown to the user. */
  uncertain: text(),
  likeness: text(),
  look: LookSchema, scene: SceneSchema, voice: VoiceSchema,
  createdAt: text(),
});
export type Character = z.output<typeof CharacterSchema>;

export interface Message {
  id: string; role: 'user' | 'assistant'; text: string; at: string;
  /** For a reply that was cut off: only `text` was heard. */
  interrupted?: boolean;
}
