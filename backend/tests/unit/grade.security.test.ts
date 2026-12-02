import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import type { Pool, PoolClient, QueryResult } from 'pg';
import * as db from '../../src/config/database.js';
import { withUserTransaction } from '../../src/db/transaction.js';
import { capturePartialGrade, getGroupGrades, hasAtMostTwoDecimals } from '../../src/academic/grade.service.js';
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

  // =========================================================================
  // 5. REGRESIÓN ETAPA 8: FILTRO DE INSCRIPCIONES EN getGroupGrades
  // =========================================================================
  describe('Regresión Etapa 8: Exclusión de inscripciones CANCELADA en getGroupGrades', () => {
    it('15. getGroupGrades incluye INSCRITO y COMPLETADA y excluye CANCELADA en la consulta SQL', async () => {
      const dbRecords = [
        {
          inscripcion_id: 'aaaa1111-1111-4111-8111-111111111111',
          alumno_id: 'bbbb1111-1111-4111-8111-111111111111',
          matricula: '202300001',
          nombre_completo: 'Alumno Inscrito',
          estado: 'INSCRITO',
          calificacion_final: null,
          calificacion_estado: null,
        },
        {
          inscripcion_id: 'aaaa2222-2222-4222-8222-222222222222',
          alumno_id: 'bbbb2222-2222-4222-8222-222222222222',
          matricula: '202300002',
          nombre_completo: 'Alumna Completada',
          estado: 'COMPLETADA',
          calificacion_final: 90,
          calificacion_estado: 'CAPTURADA',
        },
        {
          inscripcion_id: 'aaaa3333-3333-4333-8333-333333333333',
          alumno_id: 'bbbb3333-3333-4333-8333-333333333333',
          matricula: '202300003',
          nombre_completo: 'Alumno Cancelado',
          estado: 'CANCELADA',
          calificacion_final: null,
          calificacion_estado: null,
        },
      ];

      const querySpy = vi.spyOn(db, 'query').mockImplementation(async (sql: string) => {
        if (sql.includes('FROM academico.grupos g')) {
          return {
            rows: [{ grupo_id: GRP_ID, clave_grupo: '6CV1', numero_parciales: 2, esta_autorizado: true }],
            command: 'SELECT',
            rowCount: 1,
            oid: 0,
            fields: [],
          };
        }
        if (sql.includes('FROM academico.inscripciones i')) {
          // Simula evaluación real del filtro WHERE en PostgreSQL únicamente si está presente
          const filtersCancelled = /i\.estado\s+IN\s*\(\s*'INSCRITO'\s*,\s*'COMPLETADA'\s*\)/i.test(sql);
          const filteredRows = filtersCancelled
            ? dbRecords.filter((r) => r.estado === 'INSCRITO' || r.estado === 'COMPLETADA')
            : dbRecords;
          return {
            rows: filteredRows,
            command: 'SELECT',
            rowCount: filteredRows.length,
            oid: 0,
            fields: [],
          };
        }
        return {
          rows: [
            {
              inscripcion_id: 'aaaa2222-2222-4222-8222-222222222222',
              numero_parcial: 1,
              valor_calificacion: '90.00',
              estado: 'CAPTURADA',
            },
            {
              inscripcion_id: 'aaaa2222-2222-4222-8222-222222222222',
              numero_parcial: 2,
              valor_calificacion: '90.00',
              estado: 'CAPTURADA',
            },
          ],
          command: 'SELECT',
          rowCount: 2,
          oid: 0,
          fields: [],
        };
      });

      const result = await getGroupGrades(GRP_ID, PROF_PERSONA_ID);

      const studentsQuerySql = String(querySpy.mock.calls[1]?.[0] || '');
      expect(studentsQuerySql).toMatch(/i\.estado\s+IN\s*\(\s*'INSCRITO'\s*,\s*'COMPLETADA'\s*\)/i);
      expect(result.estudiantes.map((e) => e.matricula)).toEqual(['202300001', '202300002']);
      expect(result.estudiantes.find((e) => e.matricula === '202300003')).toBeUndefined();
      expect(result.estudiantes[0].parciales).toEqual([
        { numeroParcial: 1, valor: null, estado: 'PENDIENTE' },
        { numeroParcial: 2, valor: null, estado: 'PENDIENTE' },
      ]);
      expect(result.estudiantes[1].calificacionFinal).toBe(90);
      expect(result.estudiantes[1].estadoAprobacion).toBe('APROBADA');
    });
  });

  // =========================================================================
  // 6. REGRESIÓN ETAPA 9: BLOQUEOS FOR SHARE, TRAZABILIDAD PENDIENTE Y 2 DECIMALES
  // =========================================================================
  describe('Regresión Etapa 9: Consistencia transaccional y precisión decimal', () => {
    it('16. capturePartialGrade aplica bloqueos FOR SHARE sobre filas académicas y asignación docente dentro de la transacción', async () => {
      const executedSql: string[] = [];

      const mockClient = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          executedSql.push(sql);
          if (sql.includes('FROM academico.inscripciones i')) {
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
          if (sql.includes('FROM academico.calificaciones_parciales')) {
            return {
              rows: [{ numero_parcial: 1, valor_calificacion: '85.50', estado: 'CAPTURADA' }],
              rowCount: 1,
            } as unknown as QueryResult;
          }
          return { rows: [], rowCount: 1 } as unknown as QueryResult;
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

      const res = await capturePartialGrade({
        inscripcionId: INS_ID,
        grupoId: GRP_ID,
        numeroParcial: 1,
        valorCalificacion: 85.5,
        profesorUsuarioId: PROF_USUARIO_ID,
        profesorPersonaId: PROF_PERSONA_ID,
      });

      const lockQuery = executedSql.find((s) => s.includes('FROM academico.inscripciones i')) || '';
      expect(lockQuery).toContain('FOR SHARE OF pa, g, i');
      expect(lockQuery).toContain('FOR SHARE OF apg, p');
      expect(res.estadoFinal).toBe('PENDIENTE');
      expect(res.calificacionFinal).toBeNull();
    });

    it('17. Cuando la calificación final queda PENDIENTE, ON CONFLICT limpia capturada_por_usuario_id, capturada_en y actualizada_por_usuario_id', async () => {
      const capturedSql: string[] = [];

      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: db.query })
      );
      vi.spyOn(db, 'query').mockImplementation(async (sql: string) => {
        capturedSql.push(sql);
        if (sql.includes('FROM academico.inscripciones i')) {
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
            command: 'SELECT',
            rowCount: 1,
            oid: 0,
            fields: [],
          };
        }
        if (sql.includes('FROM academico.calificaciones_parciales')) {
          return {
            rows: [{ numero_parcial: 1, valor_calificacion: '90.00', estado: 'CAPTURADA' }],
            command: 'SELECT',
            rowCount: 1,
            oid: 0,
            fields: [],
          };
        }
        return { rows: [], command: 'INSERT', rowCount: 1, oid: 0, fields: [] };
      });

      const result = await capturePartialGrade({
        inscripcionId: INS_ID,
        grupoId: GRP_ID,
        numeroParcial: 1,
        valorCalificacion: 90,
        profesorUsuarioId: PROF_USUARIO_ID,
        profesorPersonaId: PROF_PERSONA_ID,
      });

      expect(result.estadoFinal).toBe('PENDIENTE');
      expect(result.calificacionFinal).toBeNull();

      const pendingUpsertSql = capturedSql.find((s) =>
        s.includes('INSERT INTO academico.calificaciones (')
      );
      expect(pendingUpsertSql).toBeDefined();
      expect(pendingUpsertSql).toContain("VALUES ($1, NULL, 'PENDIENTE', NULL, NULL, NULL)");
      expect(pendingUpsertSql).toContain('capturada_por_usuario_id = NULL');
      expect(pendingUpsertSql).toContain('capturada_en = NULL');
      expect(pendingUpsertSql).toContain('actualizada_por_usuario_id = NULL');
    });

    it.each([0, 0.01, 19.99, 87.75, 99.99, 100])(
      '18. Acepta calificación %s con hasta dos decimales dentro del rango [0, 100]',
      async (validScore) => {
        expect(hasAtMostTwoDecimals(validScore)).toBe(true);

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
            rows: [{ numero_parcial: 1, valor_calificacion: String(validScore), estado: 'CAPTURADA' }],
            command: 'SELECT',
            rowCount: 1,
            oid: 0,
            fields: [],
          })
          .mockResolvedValueOnce({ rows: [], command: 'INSERT', rowCount: 1, oid: 0, fields: [] });

        const res = await capturePartialGrade({
          inscripcionId: INS_ID,
          grupoId: GRP_ID,
          numeroParcial: 1,
          valorCalificacion: validScore,
          profesorUsuarioId: PROF_USUARIO_ID,
          profesorPersonaId: PROF_PERSONA_ID,
        });
        expect(res.valorCalificacion).toBe(validScore);
      }
    );

    it.each([85.555, 90.123, 1.005, 99.999, -0.01, 100.01])(
      '19. Rechaza calificación inválida o con >2 decimales (%s) en servicio y ruta Zod sin tocar BD',
      async (invalidScore) => {
        const txSpy = vi.spyOn(db, 'withUserTransaction');
        const handler = getRouteHandler('post', '/profesor/grupos/:grupoId/calificaciones/parcial');

        const req = {
          params: { grupoId: GRP_ID },
          body: { inscripcionId: INS_ID, numeroParcial: 1, valorCalificacion: invalidScore },
          user: { personaId: PROF_PERSONA_ID, usuarioId: PROF_USUARIO_ID },
        } as unknown as Request;
        const res = {} as Response;
        const next = vi.fn();

        await handler(req, res, next);

        expect(next).toHaveBeenCalledWith(expect.any(AppClientError));
        expect((next.mock.calls[0][0] as AppClientError).statusCode).toBe(400);
        expect(txSpy).not.toHaveBeenCalled();

        await expect(
          capturePartialGrade({
            inscripcionId: INS_ID,
            grupoId: GRP_ID,
            numeroParcial: 1,
            valorCalificacion: invalidScore,
            profesorUsuarioId: PROF_USUARIO_ID,
            profesorPersonaId: PROF_PERSONA_ID,
          })
        ).rejects.toMatchObject({ statusCode: 400 });
        expect(txSpy).not.toHaveBeenCalled();
      }
    );
  });
});
