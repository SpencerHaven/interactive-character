import Anthropic from '@anthropic-ai/sdk';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { createApp } from './app';
import { claudeReady, config } from './config';
import { Eleven } from './eleven';
import { FileStore } from './store';

let client: Anthropic | undefined;
const app = createApp({ store: new FileStore(config.dataDir, 'seeds'), cfg: config, eleven: new Eleven(config), claude: () => (client ??= new Anthropic()), claudeReady });
if (existsSync('dist')) {
  app.use('/assets/*', async (c, next) => { await next(); c.header('cache-control', 'public, max-age=3600'); });
  // The page itself is always checked for a newer version, so an update shows at the next reload.
  app.use('*', async (c, next) => { await next(); if (!c.req.path.startsWith('/assets/') && !c.req.path.startsWith('/api/')) c.header('cache-control', 'no-cache'); });
  app.use('*', serveStatic({ root: './dist' }));
} else app.get('/', (c) => c.text('Run "npm run build" first, or use "npm run dev".', 503));

const api = Number(process.env.API_PORT) || config.port;
const server = serve({ fetch: app.fetch, hostname: config.host, port: api }, () => { if (!process.env.API_PORT) console.log(`\n  Open http://localhost:${api}\n`); });
server.on('error', (e: NodeJS.ErrnoException) => { console.error(e.code === 'EADDRINUSE' ? `Port ${api} is in use. Set PORT to another number.` : e); process.exit(1); });
