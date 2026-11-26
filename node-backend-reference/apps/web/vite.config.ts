import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // Dev: /v1/* is proxied to the API so the browser sees one origin (no CORS issues).
  server: { port: 5173, proxy: { '/v1': 'http://localhost:3000' } },
  test: { environment: 'jsdom', setupFiles: ['./src/test-setup.ts'] },
});
