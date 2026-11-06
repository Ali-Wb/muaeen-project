import { defineConfig } from 'vitest/config';

// One test run for the whole repository; each workspace is a project.
export default defineConfig({
  test: {
    projects: ['server', 'client'],
  },
});
