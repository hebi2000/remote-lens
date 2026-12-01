import { defineConfig } from 'vite';
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/tools/**', '**/artifacts/**'] } },
  build: { target: 'es2022' },
  worker: { format: 'es' },
});
