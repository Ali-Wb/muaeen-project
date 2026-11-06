import { z } from 'zod';

/**
 * Environment schema. Every process (api and worker) validates the whole
 * environment at start-up and refuses to run if anything is missing, so a
 * misconfiguration is found immediately rather than on the first request.
 * Variable names and meanings are documented in .env.example and SETUP.md.
 */
const required = (hint: string) => z.string({ error: `is missing (${hint})` }).trim().min(1, `is empty (${hint})`);

const url = (hint: string) =>
  required(hint).refine((v) => URL.canParse(v), `is not a valid URL (${hint})`);

const modelId = (agent: string) => required(`OpenRouter model ID for ${agent}, see DECISIONS.md D4`);

const perMinute = (fallback: number) => z.coerce.number({ error: 'must be a number' }).int().positive().default(fallback);

const envSchema = z.object({
  PORT: z.coerce.number({ error: 'must be a number' }).int().positive().default(3000),

  SUPABASE_URL: url('Supabase Project URL, SETUP.md §1.2'),
  SUPABASE_ANON_KEY: required('Supabase publishable key, SETUP.md §1.2'),
  SUPABASE_SERVICE_ROLE_KEY: required('Supabase secret key, SETUP.md §1.2'),
  DATABASE_URL: required('Supabase Session pooler connection string, SETUP.md §1.3').refine(
    (v) => /^postgres(ql)?:\/\//.test(v),
    'must start with postgresql:// (SETUP.md §1.3)',
  ),

  OPENROUTER_API_KEY: required('OpenRouter key, SETUP.md §3.1'),
  // Optional; only tests point it at a local stand-in. Leave unset.
  OPENROUTER_BASE_URL: z.string().url({ error: 'is not a valid URL' }).default('https://openrouter.ai/api/v1'),
  // Arch §14: adapters apply rate limits — requests started per minute at most, per process (DECISIONS.md D35).
  OPENROUTER_REQUESTS_PER_MINUTE: perMinute(120),
  YOUTUBE_REQUESTS_PER_MINUTE: perMinute(30),
  TAVILY_REQUESTS_PER_MINUTE: perMinute(30),
  DEEPGRAM_REQUESTS_PER_MINUTE: perMinute(30),
  // Arch §5.1: per-student limits on costly actions, per minute (DECISIONS.md D35).
  STUDENT_AI_PER_MINUTE: perMinute(20),
  STUDENT_UPLOADS_PER_MINUTE: perMinute(30),
  STUDENT_BUILDS_PER_MINUTE: perMinute(10),
  YOUTUBE_API_KEY: required('YouTube Data API v3 key, SETUP.md §2'),
  TAVILY_API_KEY: required('Tavily key, SETUP.md §3.2'),
  // Only for local testing against stand-in servers; the defaults are the real services.
  YOUTUBE_BASE_URL: z.string().url({ error: 'is not a valid URL' }).default('https://www.googleapis.com/youtube/v3'),
  TAVILY_BASE_URL: z.string().url({ error: 'is not a valid URL' }).default('https://api.tavily.com'),
  // Development only: run the batch agents on fixed stub data instead of the models (no API cost).
  USE_STUB_AGENTS: z.enum(['true', 'false']).default('false'),
  // G19 / FR-68: below this similarity a chunk is not relevant to a tutor question (DECISIONS.md D29).
  RETRIEVAL_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.3),

  STT_PROVIDER: z.enum(['deepgram'], { error: 'must be "deepgram" (DECISIONS.md D1)' }),
  DEEPGRAM_API_KEY: required('Deepgram key, SETUP.md §3.3'),
  DEEPGRAM_MODEL: required('Deepgram model, e.g. nova-3'),
  // Only for local testing against a stand-in server; the default is the real service.
  DEEPGRAM_BASE_URL: z.string().url({ error: 'is not a valid URL' }).default('https://api.deepgram.com'),
  // ffmpeg converts all audio for the speech-to-text provider (G14); a path when it is not on PATH.
  FFMPEG_PATH: z.string().default('ffmpeg'),
  STT_LANGUAGE: required('transcription language code, e.g. ar'),

  // NFR-6 measurement only: run the agents one after another instead of in parallel.
  AGENTS_SEQUENTIAL: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  // Testing only, until the real agents exist (Phase 4): stub agents that always fail, comma-separated.
  STUB_AGENTS_FAIL: z.string().default(''),

  // CLAUDE.md G10
  MAX_UPLOAD_MB: z.coerce.number({ error: 'must be a number' }).positive().default(50),

  // NFR-32: one model per agent, from configuration.
  MODEL_STRUCTURE_EXTRACTOR: modelId('Structure Extractor'),
  MODEL_SUMMARISER: modelId('Summariser'),
  MODEL_TERMINOLOGY: modelId('Terminology'),
  MODEL_STUDY_PLANNER: modelId('Study Planner'),
  MODEL_RESOURCE_FINDER: modelId('Resource Finder'),
  MODEL_QUIZ_GENERATOR: modelId('Quiz Generator'),
  MODEL_WRITING_COACH: modelId('Writing Coach'),
  MODEL_SIMPLIFIER: modelId('Simplifier'),
  MODEL_TUTOR: modelId('Tutor'),
  MODEL_RULING_CLASSIFIER: modelId('ruling classifier'),
  MODEL_OCR: modelId('OCR'),
  EMBEDDING_MODEL: required('embedding model, DECISIONS.md D5'),
});

export interface Config {
  port: number;
  maxUploadBytes: number;
  agentsSequential: boolean;
  stubAgentsFail: string[];
  /** Development only: batch agents answer with stub data (agents/stubs.ts). */
  useStubAgents: boolean;
  /** G19: the tutor's relevance threshold (cosine similarity). */
  retrievalMinSimilarity: number;
  studentLimits: { ai: number; upload: number; build: number };
  supabase: { url: string; anonKey: string; serviceRoleKey: string };
  databaseUrl: string;
  openRouter: { apiKey: string; baseUrl: string; requestsPerMinute: number };
  youtube: { apiKey: string; baseUrl: string; requestsPerMinute: number };
  tavily: { apiKey: string; baseUrl: string; requestsPerMinute: number };
  stt: { provider: 'deepgram'; language: string; deepgram: { apiKey: string; model: string; baseUrl: string; requestsPerMinute: number }; ffmpegPath: string };
  models: {
    structureExtractor: string;
    summariser: string;
    terminology: string;
    studyPlanner: string;
    resourceFinder: string;
    quizGenerator: string;
    writingCoach: string;
    simplifier: string;
    tutor: string;
    rulingClassifier: string;
    ocr: string;
    embedding: string;
  };
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(
      [
        'Configuration is invalid. Fix these in .env (see .env.example and SETUP.md):',
        ...problems.map((p) => `  - ${p}`),
      ].join('\n'),
    );
    this.name = 'ConfigError';
  }
}

/** Server secrets that must never be exposed under a VITE_ name (NFR-17). */
const SECRET_KEYS = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'DATABASE_URL',
  'OPENROUTER_API_KEY',
  'YOUTUBE_API_KEY',
  'TAVILY_API_KEY',
  'DEEPGRAM_API_KEY',
] as const;

/** Validates the environment and returns a typed configuration, or throws ConfigError listing every problem. */
export function parseConfig(source: Record<string, string | undefined>): Config {
  const problems: string[] = [];

  // NFR-17: Vite copies every VITE_* variable into the browser bundle.
  for (const [name, value] of Object.entries(source)) {
    if (!name.startsWith('VITE_') || !value) continue;
    if (SECRET_KEYS.some((secret) => source[secret] && source[secret] === value)) {
      problems.push(`${name} contains a server secret; VITE_ variables are public (NFR-17)`);
    }
  }

  const result = envSchema.safeParse(source);
  if (!result.success) {
    for (const issue of result.error.issues) {
      problems.push(`${issue.path.join('.') || '(environment)'} ${issue.message}`);
    }
  }
  if (problems.length > 0 || !result.success) throw new ConfigError(problems);

  const e = result.data;
  return {
    port: e.PORT,
    maxUploadBytes: Math.round(e.MAX_UPLOAD_MB * 1024 * 1024),
    agentsSequential: e.AGENTS_SEQUENTIAL,
    stubAgentsFail: e.STUB_AGENTS_FAIL.split(',').map((s) => s.trim()).filter(Boolean),
    supabase: { url: e.SUPABASE_URL, anonKey: e.SUPABASE_ANON_KEY, serviceRoleKey: e.SUPABASE_SERVICE_ROLE_KEY },
    databaseUrl: e.DATABASE_URL,
    openRouter: { apiKey: e.OPENROUTER_API_KEY, baseUrl: e.OPENROUTER_BASE_URL.replace(/\/$/, ''), requestsPerMinute: e.OPENROUTER_REQUESTS_PER_MINUTE },
    youtube: { apiKey: e.YOUTUBE_API_KEY, baseUrl: e.YOUTUBE_BASE_URL.replace(/\/$/, ''), requestsPerMinute: e.YOUTUBE_REQUESTS_PER_MINUTE },
    tavily: { apiKey: e.TAVILY_API_KEY, baseUrl: e.TAVILY_BASE_URL.replace(/\/$/, ''), requestsPerMinute: e.TAVILY_REQUESTS_PER_MINUTE },
    useStubAgents: e.USE_STUB_AGENTS === 'true',
    retrievalMinSimilarity: e.RETRIEVAL_MIN_SIMILARITY,
    studentLimits: { ai: e.STUDENT_AI_PER_MINUTE, upload: e.STUDENT_UPLOADS_PER_MINUTE, build: e.STUDENT_BUILDS_PER_MINUTE },
    stt: {
      provider: e.STT_PROVIDER,
      language: e.STT_LANGUAGE,
      deepgram: { apiKey: e.DEEPGRAM_API_KEY, model: e.DEEPGRAM_MODEL, baseUrl: e.DEEPGRAM_BASE_URL.replace(/\/$/, ''), requestsPerMinute: e.DEEPGRAM_REQUESTS_PER_MINUTE },
      ffmpegPath: e.FFMPEG_PATH,
    },
    models: {
      structureExtractor: e.MODEL_STRUCTURE_EXTRACTOR,
      summariser: e.MODEL_SUMMARISER,
      terminology: e.MODEL_TERMINOLOGY,
      studyPlanner: e.MODEL_STUDY_PLANNER,
      resourceFinder: e.MODEL_RESOURCE_FINDER,
      quizGenerator: e.MODEL_QUIZ_GENERATOR,
      writingCoach: e.MODEL_WRITING_COACH,
      simplifier: e.MODEL_SIMPLIFIER,
      tutor: e.MODEL_TUTOR,
      rulingClassifier: e.MODEL_RULING_CLASSIFIER,
      ocr: e.MODEL_OCR,
      embedding: e.EMBEDDING_MODEL,
    },
  };
}
