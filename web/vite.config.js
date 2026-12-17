import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  plugins: [preact()],
  // The app imports ../shared (recurrence rules shared with the Worker).
  server: { fs: { allow: ['..'] } },
});
