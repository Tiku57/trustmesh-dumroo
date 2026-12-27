import crypto from 'node:crypto';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://localhost:5432/trustmesh'),
  SESSION_SECRET: z.string().optional(),
  KEY_ENCRYPTION_SECRET: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  sessionSecret: string;
  keyEncryptionKey: Buffer;
  geminiApiKey: string | null;
  geminiModel: string;
  openaiApiKey: string | null;
  openaiModel: string;
  llmAvailable: boolean;
}

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (cachedConfig) return cachedConfig;

  const parsed = envSchema.parse(process.env);
  const isProd = parsed.NODE_ENV === 'production';

  const rawSessionSecret =
    parsed.SESSION_SECRET && parsed.SESSION_SECRET.trim().length >= 16
      ? parsed.SESSION_SECRET.trim()
      : isProd
        ? crypto.randomBytes(32).toString('hex')
        : 'trustmesh-dev-session-secret-not-for-prod';

  const rawKeySecret =
    parsed.KEY_ENCRYPTION_SECRET && parsed.KEY_ENCRYPTION_SECRET.trim().length >= 16
      ? parsed.KEY_ENCRYPTION_SECRET.trim()
      : isProd
        ? crypto.randomBytes(32).toString('hex')
        : 'trustmesh-dev-key-encryption-secret-not-for-prod';

  const keyEncryptionKey = crypto.createHash('sha256').update(rawKeySecret).digest();

  const geminiApiKey = parsed.GEMINI_API_KEY?.trim() || null;
  const openaiApiKey = parsed.OPENAI_API_KEY?.trim() || null;

  cachedConfig = {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    databaseUrl: parsed.DATABASE_URL,
    sessionSecret: rawSessionSecret,
    keyEncryptionKey,
    geminiApiKey,
    geminiModel: parsed.GEMINI_MODEL,
    openaiApiKey,
    openaiModel: parsed.OPENAI_MODEL,
    llmAvailable: Boolean(geminiApiKey || openaiApiKey),
  };

  return cachedConfig;
}

export function resetConfigForTests(): void {
  cachedConfig = null;
}
