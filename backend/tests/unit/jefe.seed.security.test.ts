import { describe, it, expect, vi, beforeEach } from 'vitest';
import { seedJefeDev } from '../../../scripts/seed-jefe-dev.js';
import { SeedSecurityError } from '../../../scripts/seed-dev-users.js';

describe('Semilla del módulo Jefe de Carrera (SEC-05 reutilizado)', () => {
  const validDevEnv = {
    NODE_ENV: 'development',
    ALLOW_DEV_SEEDS: 'true',
    DATABASE_URL: 'postgres://securecampus_app:dev_app@localhost:5432/securecampus',
  };

  const probeOk = {
    rows: [{ db_name: 'securecampus', db_user: 'securecampus_app', server_ip: '127.0.0.1' }],
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('1. Rechaza NODE_ENV=production sin ejecutar ninguna consulta', async () => {
    const client = { query: vi.fn(), release: vi.fn() };
    await expect(
      seedJefeDev({ client, env: { ...validDevEnv, NODE_ENV: 'production' }, skipClosePool: true })
    ).rejects.toBeInstanceOf(SeedSecurityError);
    expect(client.query).not.toHaveBeenCalled();
  });

  it('2. Rechaza la ejecución sin ALLOW_DEV_SEEDS=true sin ejecutar ninguna consulta', async () => {
    const client = { query: vi.fn(), release: vi.fn() };
    await expect(
      seedJefeDev({ client, env: { ...validDevEnv, ALLOW_DEV_SEEDS: undefined }, skipClosePool: true })
    ).rejects.toBeInstanceOf(SeedSecurityError);
    expect(client.query).not.toHaveBeenCalled();
  });

  it('3. Rechaza un host remoto sin ejecutar ninguna consulta', async () => {
    const client = { query: vi.fn(), release: vi.fn() };
    await expect(
      seedJefeDev({
        client,
        env: { ...validDevEnv, DATABASE_URL: 'postgres://securecampus_app:x@db.ejemplo.com:5432/securecampus' },
        skipClosePool: true,
      })
    ).rejects.toBeInstanceOf(SeedSecurityError);
    expect(client.query).not.toHaveBeenCalled();
  });

  it('4. Si falta la semilla base (periodo 2026-B), hace ROLLBACK y no escribe nada', async () => {
    const client = {
      query: vi
        .fn()
        .mockResolvedValueOnce(probeOk) // sonda de destino
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // periodo no encontrado
        .mockResolvedValue({ rows: [] }), // ROLLBACK
      release: vi.fn(),
    };

    await expect(seedJefeDev({ client, env: validDevEnv, skipClosePool: true })).rejects.toThrow(/2026-B/);

    const sqls = client.query.mock.calls.map((c) => String(c[0]));
    expect(sqls).toContain('BEGIN');
    expect(sqls).toContain('ROLLBACK');
    expect(sqls.some((s) => s.includes('INSERT'))).toBe(false);
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
