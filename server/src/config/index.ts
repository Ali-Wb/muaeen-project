import { existsSync } from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ConfigError, parseConfig, type Config } from './env';

export type { Config } from './env';
export { ConfigError, parseConfig } from './env';

/**
 * Finds the repository's .env. Scripts run from the repository root or from
 * server/, so both are checked. Variables already set in the real environment
 * (Railway, the cloud session) win over the file.
 */
export function loadEnvFile(): void {
  for (const dir of [process.cwd(), path.resolve(process.cwd(), '..')]) {
    const file = path.join(dir, '.env');
    if (existsSync(file)) {
      dotenv.config({ path: file, quiet: true });
      return;
    }
  }
}

/**
 * Loads and validates configuration for a process. On failure it prints every
 * problem and exits, so the process never runs half-configured.
 */
export function loadConfigOrExit(processName: string): Config {
  loadEnvFile();
  try {
    return parseConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`[${processName}] ${err.message}`);
      process.exit(1);
    }
    throw err;
  }
}
