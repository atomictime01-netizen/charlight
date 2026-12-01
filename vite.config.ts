import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 900, rolldownOptions: { input: { main: 'index.html', embed: 'embed.html' } } },
});
