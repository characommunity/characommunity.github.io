import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages publishes the root of main (we can't change the Pages source),
// so the build lands at the repo root: index.html, 404.html, favicon.png, assets/.
// The app's source lives in app/ so its index.html doesn't collide with the built one.
// emptyOutDir must stay false — the out dir is the whole repo. `npm run build`
// clears the previous output itself. Vite warns that outDir is a parent of root
// and of publicDir; that's expected here and harmless.
const repoRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: 'app',
  base: '/',
  envDir: repoRoot,
  plugins: [react()],
  build: { outDir: repoRoot, emptyOutDir: false },
});
