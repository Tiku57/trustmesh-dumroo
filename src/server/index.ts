import { getConfig } from './config.js';
import { runMigrations } from './db/migrate.js';
import { closePool } from './db/pool.js';
import { recoverInterruptedRuns } from './runner/orchestrator.js';
import { createApp } from './app.js';

async function main() {
  const config = getConfig();

  // Apply idempotent migrations safely on boot (never resets production data)
  const applied = await runMigrations();
  if (applied.length > 0) {
    console.log(`[boot] applied migrations: ${applied.join(', ')}`);
  }

  // Mark any runs left running/paused before a crash/restart as interrupted
  const recovered = await recoverInterruptedRuns();
  if (recovered > 0) {
    console.log(`[boot] marked ${recovered} interrupted run(s) cleanly`);
  }

  const app = createApp();
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`[boot] TrustMesh listening on http://0.0.0.0:${config.port} (${config.nodeEnv})`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[shutdown] received ${signal}`);
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch(async (err) => {
  console.error('[boot] fatal error:', err);
  await closePool().catch(() => undefined);
  process.exit(1);
});
