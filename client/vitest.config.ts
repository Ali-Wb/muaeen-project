import { defineProject } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Component tests run in jsdom; Supabase is given a placeholder address (it is mocked in each test that signs in).
export default defineProject({
  plugins: [react()],
  test: {
    name: 'client',
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
    env: { VITE_SUPABASE_URL: 'http://localhost:54321', VITE_SUPABASE_ANON_KEY: 'test-key' },
  },
});
