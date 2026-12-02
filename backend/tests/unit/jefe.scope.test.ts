import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as db from '../../src/config/database.js';
import {
  resolveCarreraScope,
  isCarreraInScope,
  assertGrupoInScope,
  assertCarreraMateriaInScope,
} from '../../src/academic/jefe.scope.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';
import type { AuthUserProfile } from '../../src/auth/auth.service.js';

const CAR_ISC = '66666666-6666-4666-8666-666666666666';
const CAR_IGE = '99999999-9999-4999-8999-999999999999';
const GRP_ID = '33333333-3333-4333-8333-333333333333';
const CM_ID = '55555555-5555-4555-8555-555555555555';

function user(roles: AuthUserProfile['roles']): AuthUserProfile {
  return {
    usuarioId: 'u-1',
    personaId: 'p-1',
    nombreCompleto: 'Usuario Prueba',
    correo: 'prueba@securecampus.edu',
    estado: 'ACTIVO',
    roles,
    permisos: [],
  };
}

function rows(r: Array<Record<string, unknown>>) {
  return { rows: r, command: 'SELECT', rowCount: r.length, oid: 0, fields: [] };
}

async function expectStatus(promise: Promise<unknown>, status: number) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(AppClientError);
  expect((err as AppClientError).statusCode).toBe(status);
}

describe('Jefe de Carrera — ámbito por carrera (jefe.scope)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('resolveCarreraScope', () => {
    it('1. ADMINISTRADOR obtiene ámbito global', () => {
      const scope = resolveCarreraScope(user([{ rolId: 'r', codigo: 'ADMINISTRADOR', carreraId: null }]));
      expect(scope).toEqual({ kind: 'global' });
    });

    it('2. JEFE_CARRERA obtiene solo la carrera de su asignación de rol', () => {
      const scope = resolveCarreraScope(user([{ rolId: 'r', codigo: 'JEFE_CARRERA', carreraId: CAR_ISC }]));
      expect(scope).toEqual({ kind: 'carreras', carreraIds: [CAR_ISC] });
    });

    it('3. Elimina carreras duplicadas si el rol aparece repetido', () => {
      const scope = resolveCarreraScope(
        user([
          { rolId: 'r', codigo: 'JEFE_CARRERA', carreraId: CAR_ISC },
          { rolId: 'r', codigo: 'JEFE_CARRERA', carreraId: CAR_ISC },
        ])
      );
      expect(scope).toEqual({ kind: 'carreras', carreraIds: [CAR_ISC] });
    });

    it('4. Sin sesión responde 401', () => {
      expect(() => resolveCarreraScope(undefined)).toThrow(AppClientError);
      try {
        resolveCarreraScope(undefined);
      } catch (e) {
        expect((e as AppClientError).statusCode).toBe(401);
      }
    });

    it('5. PROFESOR, ALUMNO o JEFE sin carrera asignada responden 403', () => {
      for (const roles of [
        [{ rolId: 'r', codigo: 'PROFESOR', carreraId: null }],
        [{ rolId: 'r', codigo: 'ALUMNO', carreraId: null }],
        [{ rolId: 'r', codigo: 'JEFE_CARRERA', carreraId: null }],
        [],
      ]) {
        try {
          resolveCarreraScope(user(roles));
          throw new Error('debió rechazar');
        } catch (e) {
          expect(e).toBeInstanceOf(AppClientError);
          expect((e as AppClientError).statusCode).toBe(403);
        }
      }
    });

    it('6. isCarreraInScope respeta el ámbito', () => {
      expect(isCarreraInScope({ kind: 'global' }, CAR_IGE)).toBe(true);
      expect(isCarreraInScope({ kind: 'carreras', carreraIds: [CAR_ISC] }, CAR_ISC)).toBe(true);
      expect(isCarreraInScope({ kind: 'carreras', carreraIds: [CAR_ISC] }, CAR_IGE)).toBe(false);
    });
  });

  describe('assertGrupoInScope', () => {
    const jefeIsc = { kind: 'carreras', carreraIds: [CAR_ISC] } as const;

    it('7. Grupo de su carrera: permitido', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(rows([{ carrera_id: CAR_ISC }]));
      await expect(assertGrupoInScope(jefeIsc, GRP_ID)).resolves.toBeUndefined();
      expect(spy.mock.calls[0][1]).toEqual([GRP_ID]);
    });

    it('8. Grupo de otra carrera: 403 (IDOR/BOLA bloqueado)', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([{ carrera_id: CAR_IGE }]));
      await expectStatus(assertGrupoInScope(jefeIsc, GRP_ID), 403);
    });

    it('9. Grupo inexistente: 404', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      await expectStatus(assertGrupoInScope(jefeIsc, GRP_ID), 404);
    });

    it('10. ADMINISTRADOR (global) puede operar sobre cualquier carrera', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([{ carrera_id: CAR_IGE }]));
      await expect(assertGrupoInScope({ kind: 'global' }, GRP_ID)).resolves.toBeUndefined();
    });
  });

  describe('assertCarreraMateriaInScope', () => {
    const jefeIsc = { kind: 'carreras', carreraIds: [CAR_ISC] } as const;

    it('11. Materia del plan de su carrera: permitida', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([{ carrera_id: CAR_ISC }]));
      await expect(assertCarreraMateriaInScope(jefeIsc, CM_ID)).resolves.toBeUndefined();
    });

    it('12. Materia del plan de otra carrera: 403', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([{ carrera_id: CAR_IGE }]));
      await expectStatus(assertCarreraMateriaInScope(jefeIsc, CM_ID), 403);
    });

    it('13. Materia del plan inexistente: 404', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      await expectStatus(assertCarreraMateriaInScope(jefeIsc, CM_ID), 404);
    });
  });
});
