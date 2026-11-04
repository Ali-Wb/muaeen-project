import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from './env';

const valid: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_test',
  SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test',
  DATABASE_URL: 'postgresql://user:pw@localhost:5432/postgres',
  OPENROUTER_API_KEY: 'or-test',
  YOUTUBE_API_KEY: 'yt-test',
  TAVILY_API_KEY: 'tv-test',
  STT_PROVIDER: 'deepgram',
  DEEPGRAM_API_KEY: 'dg-test',
  DEEPGRAM_MODEL: 'nova-3',
  STT_LANGUAGE: 'ar',
  MAX_UPLOAD_MB: '50',
  MODEL_STRUCTURE_EXTRACTOR: 'm',
  MODEL_SUMMARISER: 'm',
  MODEL_TERMINOLOGY: 'm',
  MODEL_STUDY_PLANNER: 'm',
  MODEL_RESOURCE_FINDER: 'm',
  MODEL_QUIZ_GENERATOR: 'm',
  MODEL_WRITING_COACH: 'm',
  MODEL_SIMPLIFIER: 'm',
  MODEL_TUTOR: 'm',
  MODEL_RULING_CLASSIFIER: 'm',
  MODEL_OCR: 'm',
  EMBEDDING_MODEL: 'openai/text-embedding-3-small',
};

function problemsOf(env: Record<string, string | undefined>): string[] {
  try {
    parseConfig(env);
  } catch (err) {
    if (err instanceof ConfigError) return err.problems;
    throw err;
  }
  return [];
}

describe('parseConfig', () => {
  it('accepts a complete environment and applies defaults', () => {
    const config = parseConfig(valid);
    expect(config.port).toBe(3000);
    expect(config.maxUploadBytes).toBe(50 * 1024 * 1024);
    expect(config.models.embedding).toBe('openai/text-embedding-3-small');
  });

  it('lists every missing variable by name', () => {
    const { OPENROUTER_API_KEY: _a, DATABASE_URL: _b, ...rest } = valid;
    const problems = problemsOf(rest);
    expect(problems.some((p) => p.startsWith('OPENROUTER_API_KEY is missing'))).toBe(true);
    expect(problems.some((p) => p.startsWith('DATABASE_URL is missing'))).toBe(true);
  });

  it('rejects a server secret exposed under a VITE_ name (NFR-17)', () => {
    const problems = problemsOf({ ...valid, VITE_LEAK: valid.OPENROUTER_API_KEY });
    expect(problems).toContain('VITE_LEAK contains a server secret; VITE_ variables are public (NFR-17)');
  });
});
