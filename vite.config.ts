import { cpSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The microphone's speech detector loads these at run time, so they are served as they are.
mkdirSync('public/vad', { recursive: true });
for (const [from, file] of [['@ricky0123/vad-web', 'silero_vad_v5.onnx'], ['@ricky0123/vad-web', 'vad.worklet.bundle.min.js'], ['onnxruntime-web', 'ort-wasm-simd-threaded.wasm']]) {
  const src = `node_modules/${from}/dist/${file}`, to = `public/vad/${file}`;
  if (!existsSync(to) || statSync(to).size !== statSync(src).size) cpSync(src, to);
}

const api = `http://127.0.0.1:${process.env.API_PORT || 5174}`;
export default defineConfig({
  server: { host: '127.0.0.1', port: Number(process.env.PORT) || 5173, strictPort: true, proxy: { '/api': { target: api, changeOrigin: false } }, watch: { ignored: ['**/data/**'] } },
  // This build carries its own loader, so only the .wasm file above has to be fetched.
  resolve: { alias: { 'onnxruntime-web/wasm': fileURLToPath(new URL('node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs', import.meta.url)) } },
  optimizeDeps: { include: ['@ricky0123/vad-web'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { include: ['test/**/*.test.ts'] },
} as import('vite').UserConfig);
