import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  base: './',
  build: {
    // Orion's CSS as written: older targets add :-webkit-any() copies of its :is() rules, which land after them and win (Orion 2.3's nav highlight)
    cssTarget: ['chrome125', 'edge125', 'safari18', 'firefox128'], target: 'es2020', chunkSizeWarningLimit: 4000, cssCodeSplit: false },
});
