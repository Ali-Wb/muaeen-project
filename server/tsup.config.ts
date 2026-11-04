import { defineConfig } from 'tsup';

// Two entry points built from the same code (CLAUDE.md "Architecture"):
// dist/api.js — web service; dist/worker.js — background jobs.
export default defineConfig({
  entry: { api: 'src/api.ts', worker: 'src/worker.ts' },
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // The shared workspace is TypeScript source, so it is bundled in;
  // everything else in node_modules stays external.
  noExternal: ['@muaeen/shared'],
});
