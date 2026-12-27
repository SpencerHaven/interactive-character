/** Making a new character from a name: research, then a likeness, a place and a voice. */
import type Anthropic from '@anthropic-ai/sdk';
import { randomBytes } from 'node:crypto';
import { AMBIENCE_HINT, BEARD_STYLES, CharacterSchema, EYE_COLORS, FABRICS, FEATURES, GARMENTS, HAIR_STYLES, HEADWEAR, LookSchema, MATERIALS, MOODS, PATTERNS, PROPS, SceneSchema, type Character } from '../shared/spec';
import type { Config } from './config';

export type Stage = 'research' | 'likeness' | 'place' | 'voice';
export type Progress = (stage: Stage, state: 'start' | 'note' | 'done', note?: string) => void;
/** The request was understood and turned down, with a reason to show. */
export class Refused extends Error {}

const RESEARCH = `You prepare historical figures for an app in which people talk with them: a 3D likeness, in their own surroundings, speaking in their own manner. Your dossier is all that the actor playing them will be given.

Search the web to check the facts that matter most: dates, what they looked like and who says so, where they lived and worked, how they spoke and wrote, what they cared about, and the disputes they were in. Prefer primary sources and scholarship. A few searches are enough. Then write the dossier.

If the person is alive, or you cannot tell who is meant, or is not a figure of history (a private person, or a character from modern fiction), do not write a dossier. Answer only with <refuse>one friendly sentence saying why, and what to type instead if that would help</refuse>. Legendary or semi-legendary figures, such as Homer or King Arthur, are fine; say what is legend.

Answer with exactly these tags, and nothing outside them:

<name>The name they are best known by</name>
<epithet>What they were, in two to five words</epithet>
<dates>Birth and death, such as 1225–1274, with "c." where uncertain</dates>
<place>The room or spot where we meet them, and the town: a real place they knew well, at a telling moment of their life</place>
<year>That year</year>
<setting>Two or three sentences, addressed to them as "you": where they are, what they are in the middle of, how old they are, what weighs on them now</setting>
<summary>Two sentences for a visitor who has never heard of them</summary>
<persona>900 to 1400 words, addressed to them as "you", in plain prose under short headings. Cover: their life up to this moment (nothing later: they do not know their own future); what they care about most and are working on; their convictions and the reasons they gave for them, including the uncomfortable ones; friends, rivals and what they think of them; temperament, humour, habits, sore points; how they talk: sentence length, favourite images and examples, how they argue, how they treat strangers, whether they are talkative or terse, with a few short examples of phrasing in English; what they have read and what people of their time and place know and do not know about the world. Name the works and events precisely, so that nothing needs inventing.</persona>
<greeting>What they say when a stranger comes in: one to three short sentences, in their manner, spoken aloud, no stage directions</greeting>
<likeness>Everything known about their body, face, hair, dress and bearing at that age, who recorded it, and which portraits are trustworthy. Where nothing is known, make a careful guess from their origins, age, rank, work and time, and say it is a guess. Then their usual clothing layer by layer, with colours.</likeness>
<surroundings>The room or spot in detail for a set builder: walls, floor, windows, furniture, objects, light, season, what is seen outside. True to the year and place.</surroundings>
<uncertain>One to three sentences telling the visitor what is guesswork here: the looks, the voice, anything else</uncertain>
<voice>One or two sentences for a voice designer: age, sex, pitch, texture, pace and manner. Follow the sources if any describe the voice.</voice>
<accent>The accent they would have in English, named so that a modern voice designer knows it, such as "southern Italian (Neapolitan)"</accent>
<voice_sample>200 to 400 characters they might say in conversation, showing their manner</voice_sample>`;

const JSON_ONLY = 'Answer with one JSON object and nothing else. Leave out fields you are happy to leave at their usual value.';
const list = (x: readonly string[]) => x.join(', ');

const LIKENESS = `You are a portrait artist working from a dossier. You set the controls of a 3D human model so that the result is the best likeness that can be made of the person. ${JSON_ONLY}

{
 "sex": "male" | "female",
 "age": 12-95 (the model looks about ten years younger than the number between 40 and 70, so add that),
 "height": 0-1 (0.5 is average), "weight": 0-1 (0.5 average, 0.8 stout, 1 very fat), "muscle": 0-1,
 "ancestry": {"african": 0-1, "asian": 0-1, "caucasian": 0-1} (relative shares: they shape the bones of the face. Use "caucasian" also for the Near East, North Africa and South Asia, mixing where it fits),
 "skinTone": "#rrggbb" (a photograph's mid-tone of the lit face, not a painting's),
 "features": {control: -1 to 1, ...},
 "eyes": one of ${list(EYE_COLORS)},
 "hair": {"style": one of ${list(HAIR_STYLES)}, "color": "#rrggbb", "grey": 0-1},
 "beard": {"style": one of ${list(BEARD_STYLES)}, "color": "#rrggbb", "grey": 0-1},
 "brows": 0-1 (thickness),
 "headwear": {"type": one of ${list(HEADWEAR)}, "color": "#rrggbb", "color2": "#rrggbb" (trim)},
 "glasses": "none" | "round" | "pince_nez" | "oval" | "square",
 "outfit": [{"type": one of ${list(GARMENTS)}, "color": "#rrggbb", "color2": "#rrggbb", "fabric": one of ${list(FABRICS)}, "pattern": one of ${list(PATTERNS)}, "sleeves": 0-1 (width, for robes and gowns), "fullness": 0-1}, ...] (innermost first, up to 8, starting with something that covers the whole body: a robe, tunic, habit, gown, doublet, suit or dress, or a shirt with a waistcoat and coat. Then outer layers, then belts, collars and jewellery),
 "mood": one of ${list(MOODS)} (the face at rest)
}

The controls for "features", with what 1 does (-1 does the opposite):
${Object.entries(FEATURES).map(([k, v]) => `${k}: ${v}`).join('\n')}

Use ten to twenty of them, mostly between 0.2 and 0.7, and be bold where the sources or portraits show something marked. Think about the shape of the head first, then the nose, eyes, mouth and chin. Colours are of cloth in daylight: avoid pure black (use #26221f) and pure white (use #ddd5c4).`;

const PLACE = `You are a set builder working from a dossier. You describe the place where we meet a historical figure, for a 3D engine. ${JSON_ONLY}

{
 "kind": "room" | "hall" | "courtyard" | "outdoors" | "tent" | "ship",
 "size": {"width": 3-40, "depth": 3-40, "height": 2.2-20} (metres; most rooms are 4 to 7 wide, deep and 2.6 to 4 high),
 "walls": {"material": one of ${list(MATERIALS)}, "color": "#rrggbb", "wainscot": true | false},
 "floor": {"material": one of the same, "color": "#rrggbb"},
 "ceiling": "flat" | "beams" | "barrel_vault" | "ribbed_vault" | "coffered" | "none",
 "windows": {"style": "none" | "square" | "tall" | "arched" | "gothic" | "round" | "lattice" | "columns", "count": 0-6, "wall": "left" | "right" | "back" | "both_sides"},
 "time": "dawn" | "morning" | "midday" | "afternoon" | "golden_hour" | "dusk" | "night", "weather": "clear" | "cloudy" | "overcast" | "fog" | "rain" | "snow",
 "view": "sky" | "hills" | "mountains" | "sea" | "city" | "desert" | "forest" | "fields" (outside),
 "ambience": ${AMBIENCE_HINT},
 "props": [{"type": one of ${list(PROPS)}, "at": [x, y, z], "turn": degrees, "size": 1, "color": "#rrggbb"}, ...],
 "shapes": [{"shape": "box" | "cylinder" | "sphere" | "cone" | "torus", "at": [x, y, z], "scale": [w, h, d], "rotate": [degrees x, y, z], "color": "#rrggbb", "material": one of the materials, "glow": 0}, ...]
}

Where things go. Metres; x to the viewer's right, y up from the floor, z towards the viewer. The person stands at the origin, seen from the waist up by a viewer at z = 2, and hides what is straight behind them. What the viewer sees well lies in two bands beside the person: x from -1.7 to -0.6 and from 0.6 to 1.7 at z = -1 to -2.5, and in the distance outdoors x from -6 to 6 at z = -6 to -20. Indoors the back wall is at about z = -depth/2. Nothing goes closer to the person than 0.7, nor between them and the viewer.
- A prop turned 0 has its front towards the viewer. Things at their natural size have size 1; buildings, trees and hills are life-size, so stand them 8 to 40 metres off.
- Small things (candle, books, inkwell, vase and so on) that share the spot of a desk, table, chest or altar and have y above 0.3 are set on top of it.
- Pictures, maps, crucifixes, tapestries and mirrors near a wall are hung on it, with y their middle, about 1.7 to 2.1 to be seen above the shoulders.
- Choose 8 to 16 props that tell who this is, most of them in the two bands and between 0.7 and 2.2 metres high. At night, or without windows, include a lit candle, lamp, brazier or fireplace.
- Use shapes for a telling object that is not on the list, made of up to 20 parts. Leave them out if nothing calls for them.
Everything must fit the year and place: no object that did not yet exist. Prefer natural, slightly worn colours.`;

async function ask(client: Anthropic, cfg: Config, system: string, content: string, o: { search?: (q: string) => void; effort: 'low' | 'medium' | 'high'; signal?: AbortSignal; max: number }): Promise<string> {
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content }];
  for (let turn = 0; turn < 6; turn++) {
    const stream = client.beta.messages.stream({
      model: cfg.creatorModel, max_tokens: o.max, system, messages, output_config: { effort: o.effort },
      ...(o.search ? { tools: [{ type: 'web_search_20260318' as const, name: 'web_search' as const, max_uses: 5 }] } : {}),
      fallbacks: 'default', betas: ['server-side-fallback-2026-07-01'],
    }, { signal: o.signal });
    if (o.search) stream.on('contentBlock', (b) => { if (b.type === 'server_tool_use' && b.name === 'web_search') o.search!(String((b.input as { query?: string }).query ?? '')); });
    const m = await stream.finalMessage();
    if (m.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: m.content as Anthropic.Beta.BetaContentBlockParam[] }); continue; }
    if (m.stop_reason === 'refusal') throw new Refused('Claude declined to prepare this character.');
    if (m.stop_reason === 'max_tokens') throw new Error('The answer was cut off before it was finished. Please try again.');
    return m.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  }
  throw new Error('The research did not finish. Please try again.');
}

export const tag = (s: string, name: string) => s.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1].trim().replace(/<\/?cite[^>]*>/g, '') ?? '';
export function jsonIn(s: string): unknown {
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('No JSON in the answer');
  return JSON.parse(s.slice(a, b + 1));
}

export function slug(name: string) {
  const s = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');
  return `${s || 'character'}-${randomBytes(3).toString('hex')}`;
}

export async function createCharacter(client: Anthropic, cfg: Config, request: { name: string; notes?: string }, progress: Progress, signal?: AbortSignal): Promise<Character> {
  progress('research', 'start');
  const d = await ask(client, cfg, RESEARCH, `The person: ${request.name}${request.notes ? `\n\nWhat the visitor asked for as well (follow it where it is compatible with the facts): ${request.notes}` : ''}`,
    { search: (q) => progress('research', 'note', q), effort: 'medium', max: 24000, signal });
  const refuse = tag(d, 'refuse');
  if (refuse) throw new Refused(refuse);
  const name = tag(d, 'name'), persona = tag(d, 'persona');
  if (!name || !persona) throw new Error('The research came back incomplete. Please try again.');
  progress('research', 'done', name);

  const brief = ['name', 'epithet', 'dates', 'place', 'year', 'setting', 'summary', 'likeness', 'surroundings'].map((t) => `<${t}>\n${tag(d, t)}\n</${t}>`).join('\n');
  const build = async <T>(stage: Stage, system: string, parse: (x: unknown) => T): Promise<T> => {
    progress(stage, 'start');
    for (let i = 0; ; i++) {
      const answer = await ask(client, cfg, system, brief, { effort: 'medium', max: 16000, signal });
      try { const v = parse(jsonIn(answer)); progress(stage, 'done'); return v; } catch (e) { if (i) throw e; }
    }
  };
  const [look, scene] = await Promise.all([build('likeness', LIKENESS, (x) => LookSchema.parse(x)), build('place', PLACE, (x) => SceneSchema.parse(x))]);
  return CharacterSchema.parse({
    id: slug(name), name, epithet: tag(d, 'epithet'), dates: tag(d, 'dates'), setting: { place: tag(d, 'place'), year: tag(d, 'year'), description: tag(d, 'setting') },
    summary: tag(d, 'summary'), greeting: tag(d, 'greeting'), persona, uncertain: tag(d, 'uncertain'), likeness: tag(d, 'likeness'), look, scene,
    voice: { description: tag(d, 'voice'), accent: tag(d, 'accent'), sample: tag(d, 'voice_sample') }, createdAt: new Date().toISOString(),
  });
}
