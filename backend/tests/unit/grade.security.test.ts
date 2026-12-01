import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import type { Pool, PoolClient, QueryResult } from 'pg';
import * as db from '../../src/config/database.js';
import { withUserTransaction } from '../../src/db/transaction.js';
import { capturePartialGrade, getGroupGrades } from '../../src/academic/grade.service.js';
import { gradeRouter } from '../../src/routes/grade.route.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';

const GRP_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_GRP_ID = '99999999-9999-4999-8999-999999999999';
const INS_ID = '22222222-2222-4222-8222-222222222222';
const PROF_USUARIO_ID = '33333333-3333-4333-8333-333333333333';
const PROF_PERSONA_ID = '44444444-4444-4444-8444-444444444444';

function getRouteHandler(method: 'get' | 'post', routePath: string) {
  const layer = (gradeRouter as unknown as {
    stack: Array<{
      route?: {
        path: string;
        methods: Record<string, boolean>;
        stack: Array<{ handle: (req: Request, res: Response, next: NextFunction) => unknown }>;
      };
    }>;
  }).stack.find((l) => l.route?.path === routePath && l.route.methods[method]);

  if (!layer?.route) {
    throw new Error(`Route ${method.toUpperCase()} ${routePath} not found in gradeRouter`);
  }
  const handlers = layer.route.stack;
  return handlers[handlers.length - 1].handle;
}

describe('Grade Module Security, Validation, States & Transactions (Unit Tests)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. AUTORIZACIÓN POR ASIGNACIÓN DOCENTE (IDOR / BOLA)
  // =========================================================================
  describe('Autorización por asignación docente', () => {
    it('1. Profesor asignado puede consultar las calificaciones de su grupo', async () => {
      vi.spyOn(db, 'query')
        .mockResolvedValueOnce({
          rows: [{ grupo_id: GRP_ID, clave_grupo: '6CV1', numero_parciales: 3, esta_autorizado: true }],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              inscripcion_id: INS_ID,
              alumno_id: '55555555-5555-4555-8555-555555555555',
              matricula: '202301042',
              nombre_completo: 'Valentina Morales',
              calificacion_final: 90,
              calificacion_estado: 'CAPTURADA',
            },
          ],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        })
        .mockResolvedValueOnce({
          rows: [
            { inscripcion_id: INS_ID, numero_parcial: 1, valor_calificacion: '90.00', estado: 'CAPTURADA' },
            { inscripcion_id: INS_ID, numero_parcial: 2, valor_calificacion: '90.00', estado: 'CAPTURADA' },
            { inscripcion_id: INS_ID, numero_parcial: 3, valor_calificacion: '90.00', estado: 'CAPTURADA' },
          ],
          command: 'SELECT',
          rowCount: 3,
          oid: 0,
          fields: [],
        });

      const result = await getGroupGrades(GRP_ID, PROF_PERSONA_ID);
      expect(result.grupoId).toBe(GRP_ID);
      expect(result.estudiantes).toHaveLength(1);
      expect(result.estudiantes[0].matricula).toBe('202301042');
    });

    it('2. Profesor no asignado no puede consultar calificaciones (403)', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce({
        rows: [{ grupo_id: GRP_ID, clave_grupo: '6CV1', numero_parciales: 3, esta_autorizado: false }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      });

      await expect(getGroupGrades(GRP_ID, PROF_PERSONA_ID)).rejects.toMatchObject({
        statusCode: 403,
        message: expect.stringContaining('no tiene asignación vigente'),
      });
    });

    it('3. Profesor no asignado no puede capturar calificaciones (403)', async () => {
      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: db.query })
      );
      vi.spyOn(db, 'query').mockResolvedValueOnce({
        rows: [
          {
            inscripcion_id: INS_ID,
            grupo_id: GRP_ID,
            numero_parciales: 3,
            inscripcion_estado: 'INSCRITO',
            grupo_estado: 'ABIERTO',
            periodo_estado: 'ACTIVO',
            esta_autorizado: false,
          },
        ],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      });

      await expect(
        capturePartialGrade({
          inscripcionId: INS_ID,
          grupoId: GRP_ID,
          numeroParcial: 1,
          valorCalificacion: 95,
          profesorUsuarioId: PROF_USUARIO_ID,
          profesorPersonaId: PROF_PERSONA_ID,
        })
      ).rejects.toMatchObject({
        statusCode: 403,
        message: expect.stringContaining('no tiene asignación vigente'),
      });
    });

    it('4. Asignación revocada (esta_autorizado=false en v_grupos_autorizados_profesor) no permite acceder al grupo', async () => {
      const querySpy = vi.spyOn(db, 'query').mockResolvedValueOnce({
        rows: [{ grupo_id: GRP_ID, clave_grupo: '6CV1', numero_parciales: 3, esta_autorizado: false }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      });

      await expect(getGroupGrades(GRP_ID, PROF_PERSONA_ID)).rejects.toMatchObject({
        statusCode: 403,
      });

      // Verifica que la consulta utiliza la vista institucional de asignaciones vigentes (revocado_en IS NULL)
      expect(querySpy.mock.calls[0][0]).toContain('v_grupos_autorizados_profesor');
      expect(querySpy.mock.calls[0][1]).toEqual([GRP_ID, PROF_PERSONA_ID]);
    });
  });

  // =========================================================================
  // 2. VALIDACIÓN DE PARÁMETROS, UUID Y PERTENENCIA DE INSCRIPCIÓN
  // =========================================================================
  describe('Validación de UUID, inscripción y rangos', () => {
    it('5. UUID inválido en GET /profesor/grupos/:grupoId/calificaciones devuelve HTTP 400 sin consultar BD', async () => {
      const querySpy = vi.spyOn(db, 'query');
      const handler = getRouteHandler('get', '/profesor/grupos/:grupoId/calificaciones');

      const req = {
        params: { grupoId: 'no-es-un-uuid' },
        user: { personaId: PROF_PERSONA_ID, usuarioId: PROF_USUARIO_ID },
      } as unknown as Request;
      const res = {} as Response;
      const next = vi.fn();

      await handler(req, res, next);

      expect(next).toHaveBeenCalledWith(expect.any(AppClientError));
      expect((next.mock.calls[0][0] as AppClientError).statusCode).toBe(400);
      expect(querySpy).not.toHaveBeenCalled();
    });

    it('6. UUID inválido en POST /profesor/grupos/:grupoId/calificaciones/parcial devuelve HTTP 400 sin consultar BD', async () => {
      const querySpy = vi.spyOn(db, 'query');
      const handler = getRouteHandler('post', '/profesor/grupos/:grupoId/calificaciones/parcial');

      const req = {
        params: { grupoId: '123-invalido' },
        body: { inscripcionId: INS_ID, numeroParcial: 1, valorCalificacion: 85 },
        user: { personaId: PROF_PERSONA_ID, usuarioId: PROF_USUARIO_ID },
      } as unknown as Request;
      const res = {} as Response;
      const next = vi.fn();

      await handler(req, res, next);

      expect(next).toHaveBeenCalledWith(expect.any(AppClientError));
      expect((next.mock.calls[0][0] as AppClientError).statusCode).toBe(400);
      expect(querySpy).not.toHaveBeenCalled();
    });

    it('7. Inscripción inexistente es rechazada con 404', async () => {
      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: db.query })
      );
      vi.spyOn(db, 'query').mockResolvedValueOnce({
        rows: [],
        command: 'SELECT',
        rowCount: 0,
        oid: 0,
        fields: [],
      });

      await expect(
        capturePartialGrade({
          inscripcionId: INS_ID,
          grupoId: GRP_ID,
          numeroParcial: 1,
          valorCalificacion: 90,
          profesorUsuarioId: PROF_USUARIO_ID,
          profesorPersonaId: PROF_PERSONA_ID,
        })
      ).rejects.toMatchObject({
        statusCode: 404,
        message: 'Inscripción no encontrada',
      });
    });

    it('8. Inscripción perteneciente a otro grupo es rechazada con 403', async () => {
      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: db.query })
      );
      vi.spyOn(db, 'query').mockResolvedValueOnce({
        rows: [
          {
            inscripcion_id: INS_ID,
            grupo_id: OTHER_GRP_ID, // Pertenece a otro grupo distinto al de la URL
            numero_parciales: 3,
            inscripcion_estado: 'INSCRITO',
            grupo_estado: 'ABIERTO',
            periodo_estado: 'ACTIVO',
            esta_autorizado: true,
          },
        ],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      });

      await expect(
        capturePartialGrade({
          inscripcionId: INS_ID,
          grupoId: GRP_ID,
          numeroParcial: 1,
          valorCalificacion: 90,
          profesorUsuarioId: PROF_USUARIO_ID,
          profesorPersonaId: PROF_PERSONA_ID,
        })
      ).rejects.toMatchObject({
        statusCode: 403,
        message: 'La inscripción no pertenece al grupo especificado',
      });
    });

    it('9. Parcial fuera de rango (0, 7, o mayor a numero_parciales) y calificación fuera de 0-100 son rechazados', async () => {
      await expect(
        capturePartialGrade({
          inscripcionId: INS_ID,
          grupoId: GRP_ID,
          numeroParcial: 0,
          valorCalificacion: 80,
          profesorUsuarioId: PROF_USUARIO_ID,
          profesorPersonaId: PROF_PERSONA_ID,
        })
      ).rejects.toMatchObject({ statusCode: 400 });

      await expect(
        capturePartialGrade({
          inscripcionId: INS_ID,
          grupoId: GRP_ID,
          numeroParcial: 7,
          valorCalificacion: 80,
          profesorUsuarioId: PROF_USUARIO_ID,
          profesorPersonaId: PROF_PERSONA_ID,
        })
      ).rejects.toMatchObject({ statusCode: 400 });

      await expect(
        capturePartialGrade({
          inscripcionId: INS_ID,
          grupoId: GRP_ID,
          numeroParcial: 1,
          valorCalificacion: -1,
          profesorUsuarioId: PROF_USUARIO_ID,
          profesorPersonaId: PROF_PERSONA_ID,
        })
      ).rejects.toMatchObject({ statusCode: 400 });

      await expect(
        capturePartialGrade({
          inscripcionId: INS_ID,
          grupoId: GRP_ID,
          numeroParcial: 1,
          valorCalificacion: 101,
          profesorUsuarioId: PROF_USUARIO_ID,
          profesorPersonaId: PROF_PERSONA_ID,
        })
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  // =========================================================================
  // 3. VALIDACIÓN DE ESTADOS ACADÉMICOS (GRUPO Y PERIODO)
  // =========================================================================
  describe('Validación de estados académicos', () => {
    it.each(['CERRADO', 'CANCELADO', 'PLANEADO'])(
      '10. Grupo en estado %s no permite capturar calificaciones',
      async (grupoEstado) => {
        vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
          cb({ query: db.query })
        );
        vi.spyOn(db, 'query').mockResolvedValueOnce({
          rows: [
            {
              inscripcion_id: INS_ID,
              grupo_id: GRP_ID,
              numero_parciales: 3,
              inscripcion_estado: 'INSCRITO',
              grupo_estado: grupoEstado,
              periodo_estado: 'ACTIVO',
              esta_autorizado: true,
            },
          ],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        });

        await expect(
          capturePartialGrade({
            inscripcionId: INS_ID,
            grupoId: GRP_ID,
            numeroParcial: 1,
            valorCalificacion: 85,
            profesorUsuarioId: PROF_USUARIO_ID,
            profesorPersonaId: PROF_PERSONA_ID,
          })
        ).rejects.toMatchObject({
          statusCode: 400,
          message: expect.stringContaining(`el grupo se encuentra en estado ${grupoEstado}`),
        });
      }
    );

    it.each(['CERRADO', 'CANCELADO', 'PLANEADO'])(
      '11. Periodo académico en estado %s no permite capturar calificaciones',
      async (periodoEstado) => {
        vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
          cb({ query: db.query })
        );
        vi.spyOn(db, 'query').mockResolvedValueOnce({
          rows: [
            {
              inscripcion_id: INS_ID,
              grupo_id: GRP_ID,
              numero_parciales: 3,
              inscripcion_estado: 'INSCRITO',
              grupo_estado: 'ABIERTO',
              periodo_estado: periodoEstado,
              esta_autorizado: true,
            },
          ],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        });

        await expect(
          capturePartialGrade({
            inscripcionId: INS_ID,
            grupoId: GRP_ID,
            numeroParcial: 1,
            valorCalificacion: 85,
            profesorUsuarioId: PROF_USUARIO_ID,
            profesorPersonaId: PROF_PERSONA_ID,
          })
        ).rejects.toMatchObject({
          statusCode: 400,
          message: expect.stringContaining(`el periodo académico se encuentra en estado ${periodoEstado}`),
        });
      }
    );

    it('12. Estados permitidos (ABIERTO + ACTIVO + INSCRITO) permiten capturar correctamente', async () => {
      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: db.query })
      );
      vi.spyOn(db, 'query')
        .mockResolvedValueOnce({
          rows: [
            {
              inscripcion_id: INS_ID,
              grupo_id: GRP_ID,
              numero_parciales: 2,
              inscripcion_estado: 'INSCRITO',
              grupo_estado: 'ABIERTO',
              periodo_estado: 'ACTIVO',
              esta_autorizado: true,
            },
          ],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        })
        .mockResolvedValueOnce({ rows: [], command: 'INSERT', rowCount: 1, oid: 0, fields: [] })
        .mockResolvedValueOnce({
          rows: [
            { numero_parcial: 1, valor_calificacion: '80.00', estado: 'CAPTURADA' },
            { numero_parcial: 2, valor_calificacion: '85.00', estado: 'CAPTURADA' },
          ],
          command: 'SELECT',
          rowCount: 2,
          oid: 0,
          fields: [],
        })
        .mockResolvedValueOnce({ rows: [], command: 'INSERT', rowCount: 1, oid: 0, fields: [] });

      const result = await capturePartialGrade({
        inscripcionId: INS_ID,
        grupoId: GRP_ID,
        numeroParcial: 2,
        valorCalificacion: 85,
        profesorUsuarioId: PROF_USUARIO_ID,
        profesorPersonaId: PROF_PERSONA_ID,
      });

      expect(result.calificacionFinal).toBe(83);
      expect(result.estadoFinal).toBe('CAPTURADA');
    });
  });

  // =========================================================================
  // 4. TRANSACCIONES Y TRAZABILIDAD (withUserTransaction)
  // =========================================================================
  describe('Transacciones, contexto app.usuario_id y rollback', () => {
    it('13. Una operación exitosa usa una sola conexión, establece app.usuario_id y confirma con COMMIT', async () => {
      const executedSql: string[] = [];
      let queryStep = 0;

      const mockClient = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          executedSql.push(sql);
          if (sql === 'BEGIN' || sql.includes('set_config') || sql === 'COMMIT' || sql === 'ROLLBACK') {
            return { rows: [], rowCount: 0 } as unknown as QueryResult;
          }
          queryStep++;
          if (queryStep === 1) {
            return {
              rows: [
                {
                  inscripcion_id: INS_ID,
                  grupo_id: GRP_ID,
                  numero_parciales: 2,
                  inscripcion_estado: 'INSCRITO',
                  grupo_estado: 'ABIERTO',
                  periodo_estado: 'ACTIVO',
                  esta_autorizado: true,
                },
              ],
              rowCount: 1,
            } as unknown as QueryResult;
          }
          if (queryStep === 3) {
            return {
              rows: [{ numero_parcial: 1, valor_calificacion: '90.00', estado: 'CAPTURADA' }],
              rowCount: 1,
            } as unknown as QueryResult;
          }
          return { rows: [], rowCount: 1 } as unknown as QueryResult;
        }),
        release: vi.fn(),
      };

      const mockPool = {
        connect: vi.fn().mockResolvedValue(mockClient as unknown as PoolClient),
        query: vi.fn().mockRejectedValue(new Error('No debe usarse pool.query fuera de la transacción')),
      };

      const dbQuerySpy = vi.spyOn(db, 'query').mockRejectedValue(new Error('No debe llamarse db.query directamente'));
      vi.spyOn(db, 'withUserTransaction').mockImplementation((userId, cb) =>
        withUserTransaction(userId, cb, { pool: mockPool as unknown as Pool })
      );

      const res = await capturePartialGrade({
        inscripcionId: INS_ID,
        grupoId: GRP_ID,
        numeroParcial: 1,
        valorCalificacion: 90,
        profesorUsuarioId: PROF_USUARIO_ID,
        profesorPersonaId: PROF_PERSONA_ID,
      });

      expect(res.valorCalificacion).toBe(90);
      expect(mockPool.connect).toHaveBeenCalledTimes(1);
      expect(mockPool.query).not.toHaveBeenCalled();
      expect(dbQuerySpy).not.toHaveBeenCalled();
      expect(executedSql[0]).toBe('BEGIN');
      expect(executedSql[1]).toBe("SELECT set_config('app.usuario_id', $1, true)");
      expect(mockClient.query).toHaveBeenNthCalledWith(
        2,
        "SELECT set_config('app.usuario_id', $1, true)",
        [PROF_USUARIO_ID]
      );
      expect(executedSql[executedSql.length - 1]).toBe('COMMIT');
      expect(executedSql).not.toContain('ROLLBACK');
      expect(mockClient.release).toHaveBeenCalledWith();
    });

    it('14. Un error durante la captura provoca ROLLBACK y libera la conexión', async () => {
      const executedSql: string[] = [];

      const mockClient = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          executedSql.push(sql);
          if (sql.includes('FROM academico.inscripciones')) {
            return {
              rows: [
                {
                  inscripcion_id: INS_ID,
                  grupo_id: GRP_ID,
                  numero_parciales: 3,
                  inscripcion_estado: 'INSCRITO',
                  grupo_estado: 'ABIERTO',
                  periodo_estado: 'ACTIVO',
                  esta_autorizado: true,
                },
              ],
              rowCount: 1,
            } as unknown as QueryResult;
          }
          if (sql.includes('INSERT INTO academico.calificaciones_parciales')) {
            throw new Error('Simulated DB write failure');
          }
          return { rows: [], rowCount: 0 } as unknown as QueryResult;
        }),
        release: vi.fn(),
      };

      const mockPool = {
        connect: vi.fn().mockResolvedValue(mockClient as unknown as PoolClient),
        query: vi.fn(),
      };

      vi.spyOn(db, 'withUserTransaction').mockImplementation((userId, cb) =>
        withUserTransaction(userId, cb, { pool: mockPool as unknown as Pool })
      );

      await expect(
        capturePartialGrade({
          inscripcionId: INS_ID,
          grupoId: GRP_ID,
          numeroParcial: 1,
          valorCalificacion: 90,
          profesorUsuarioId: PROF_USUARIO_ID,
          profesorPersonaId: PROF_PERSONA_ID,
        })
      ).rejects.toThrow('Simulated DB write failure');

      expect(executedSql).toContain('BEGIN');
      expect(executedSql).toContain('ROLLBACK');
      expect(executedSql).not.toContain('COMMIT');
      expect(mockClient.release).toHaveBeenCalledWith();
    });
  });
});
