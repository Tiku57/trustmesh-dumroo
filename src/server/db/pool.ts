import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { getConfig } from '../config.js';

let poolInstance: Pool | null = null;

function shouldUseSsl(connectionString: string): boolean {
  if (
    connectionString.includes('sslmode=disable') ||
    connectionString.includes('ssl=false')
  ) {
    return false;
  }
  if (
    connectionString.includes('sslmode=require') ||
    connectionString.includes('sslmode=verify-full') ||
    connectionString.includes('sslmode=verify-ca') ||
    connectionString.includes('ssl=true')
  ) {
    return true;
  }
  if (connectionString.includes('neon.tech') || connectionString.includes('render.com')) {
    return true;
  }
  return false;
}

export function getPool(): Pool {
  if (poolInstance) return poolInstance;
  const { databaseUrl } = getConfig();
  const useSsl = shouldUseSsl(databaseUrl);

  poolInstance = new Pool({
    connectionString: databaseUrl,
    max: 12,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
    // Verified TLS using system trust store (compatible with Neon / Render PostgreSQL)
    ssl: useSsl ? { rejectUnauthorized: true } : undefined,
  });

  poolInstance.on('error', (err) => {
    console.error('[db] unexpected idle client error:', err.message);
  });

  return poolInstance;
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    const p = poolInstance;
    poolInstance = null;
    await p.end();
  }
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDatabaseHealth(timeoutMs = 2500): Promise<{
  ok: boolean;
  latencyMs: number;
  error?: string;
}> {
  const start = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Database readiness timeout')), timeoutMs);
    });
    await Promise.race([getPool().query('SELECT 1 AS ready'), timeoutPromise]);
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Unknown database error',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
