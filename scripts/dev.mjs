// Runs the server and the page together, both reloading as files change.
import { spawn } from 'node:child_process';
try { process.loadEnvFile('.env'); } catch { /* Optional. */ }
const port = process.env.PORT || '5173', apiPort = process.env.API_PORT || String(Number(port) + 1), env = { ...process.env, PORT: port, API_PORT: apiPort };
const kids = [spawn(process.execPath, ['--import', 'tsx', '--watch', '--watch-preserve-output', 'server/index.ts'], { stdio: 'inherit', env }), spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit', env })];
const end = () => { kids.forEach((k) => k.kill()); process.exit(); };
kids.forEach((k) => k.on('exit', end)); process.on('SIGINT', end); process.on('SIGTERM', end);
