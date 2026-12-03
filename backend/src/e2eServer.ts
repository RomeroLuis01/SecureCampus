import type { Server } from 'node:http';
import { config } from './config/env.js';
import { validateTestDatabaseUrl } from './config/testDbGuard.js';
import { pool, closePool } from './config/database.js';
import { createApp } from './app.js';

/**
 * Isolated E2E backend bootstrap.
 * Strictly requires NODE_ENV=test, SECURECAMPUS_E2E_ISOLATED=true, and a valid TEST_DATABASE_URL
 * pointing exclusively to 'securecampus_test'. Aborts startup if any invariant fails.
 */
async function startIsolatedE2EServer(): Promise<void> {
  if (process.env.NODE_ENV !== 'test' || config.NODE_ENV !== 'test') {
    throw new Error(
      `[E2E Isolation Error] Refusing to start E2E backend outside NODE_ENV=test (received '${config.NODE_ENV}').`
    );
  }

  if (process.env.SECURECAMPUS_E2E_ISOLATED !== 'true') {
    throw new Error(
      '[E2E Isolation Error] SECURECAMPUS_E2E_ISOLATED must be explicitly set to "true".'
    );
  }

  const validated = validateTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  if (validated.databaseName !== 'securecampus_test') {
    throw new Error(
      `[E2E Isolation Error] E2E backend must target 'securecampus_test', received '${validated.databaseName}'.`
    );
  }

  // Verify live PostgreSQL 16 connection and target database before opening HTTP port
  const dbCheck = await pool.query<{ db: string; usr: string; ver: string }>(
    'SELECT current_database() AS db, current_user AS usr, version() AS ver'
  );
  const row = dbCheck.rows[0];
  if (!row || row.db !== 'securecampus_test') {
    await closePool();
    throw new Error(
      `[E2E Isolation Error] Connected database verification failed. Expected 'securecampus_test', got '${row?.db ?? 'unknown'}'.`
    );
  }
  if (!row.ver.includes('PostgreSQL 16')) {
    await closePool();
    throw new Error(
      `[E2E Isolation Error] Expected PostgreSQL 16, got '${row.ver}'.`
    );
  }

  const e2ePort = Number(process.env.E2E_PORT || 4100);
  if (!Number.isInteger(e2ePort) || e2ePort <= 0 || e2ePort > 65535) {
    await closePool();
    throw new Error(`[E2E Config Error] Invalid E2E_PORT: '${process.env.E2E_PORT}'.`);
  }

  const app = createApp(config);
  const server: Server = app.listen(e2ePort, '127.0.0.1', () => {
    console.log(
      `[SecureCampus E2E Backend] Listening on http://127.0.0.1:${e2ePort} (NODE_ENV=${config.NODE_ENV}, db=${row.db}, user=${row.usr})`
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[SecureCampus E2E Backend] Received ${signal}. Closing HTTP server and pool...`);
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
    server.closeIdleConnections?.();
    setTimeout(async () => {
      server.closeAllConnections?.();
      await closePool();
      process.exit(1);
    }, 5000).unref();
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

startIsolatedE2EServer().catch(async (err) => {
  console.error(
    '[SecureCampus E2E Backend] Startup aborted:',
    err instanceof Error ? err.message : err
  );
  try {
    await closePool();
  } catch {
    // Ignore close errors during abort
  }
  process.exit(1);
});
