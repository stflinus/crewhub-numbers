import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_BASE lets the app live in a sub-folder, e.g. /crewhub/ on GitHub Pages.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rollupOptions: { output: { manualChunks: { vendor: ['react', 'react-dom', 'react-router-dom', '@supabase/supabase-js', 'date-fns'] } } },
  },
});
