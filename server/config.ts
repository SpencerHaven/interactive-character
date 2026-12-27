import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

try { process.loadEnvFile('.env'); } catch { /* No .env: the variables may be set another way. */ }
const env = (k: string, dflt = '') => process.env[k]?.trim() || dflt;

export const config = {
  /** Only this computer can reach the app unless HOST is changed. */
  host: env('HOST', '127.0.0.1'),
  port: Number(env('PORT', '5173')),
  /** Extra host names the app may be opened under, such as a site it is later put on. */
  allowedHosts: env('ALLOWED_HOSTS').split(',').map((s) => s.trim()).filter(Boolean),
  dataDir: env('DATA_DIR', 'data'),
  chatModel: env('CHAT_MODEL', 'claude-opus-5-6'),
  creatorModel: env('CREATOR_MODEL', 'claude-opus-5-6'),
  effort: env('CHAT_EFFORT', 'low') as 'low' | 'medium' | 'high',
  elevenKey: env('ELEVENLABS_API_KEY'),
  elevenBase: env('ELEVENLABS_BASE_URL', 'https://api.elevenlabs.io'),
  /** Every sentence is a request of its own, so the model has to give a designed voice the same sound each time. Flash v2.5 costs the same but lets it drift. */
  ttsModel: env('ELEVENLABS_TTS_MODEL', 'eleven_v4_turbo'),
  /** Always named, because ElevenLabs' own default is an old model that makes nearly the same voice for every description. */
  designModel: env('ELEVENLABS_DESIGN_MODEL', 'eleven_ttv_v4'),
  sttModel: env('ELEVENLABS_STT_MODEL', 'scribe_v2'),
  sttLanguage: env('STT_LANGUAGE', 'en'),
};
export type Config = typeof config;

/** Whether the Anthropic SDK has something to sign in with: a key, or a sign-in made with the ant tool. */
export const claudeReady = () => !!(env('ANTHROPIC_API_KEY') || env('ANTHROPIC_AUTH_TOKEN') || env('ANTHROPIC_PROFILE') || existsSync(join(homedir(), '.config', 'anthropic')));
