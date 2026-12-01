import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import type { Pool, PoolClient, QueryResult } from 'pg';
import * as db from '../../src/config/database.js';
import { withUserTransaction } from '../../src/db/transaction.js';
import { getTeacherProfile, updateTeacherProfile } from '../../src/academic/teacher.service.js';
import { teacherRouter } from '../../src/routes/teacher.route.js';
import { requireRoles, requirePermissions } from '../../src/auth/auth.middleware.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';

const PROF_PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const PROF_USUARIO_ID = '22222222-2222-4222-8222-222222222222';
const PROF_ID = '33333333-3333-4333-8333-333333333333';
const CARRERA_1_ID = '44444444-4444-4444-8444-444444444444';
const CARRERA_2_ID = '55555555-5555-4555-8555-555555555555';

function getProfileRouteHandler(method: 'get' | 'patch') {
  const layer = (teacherRouter as unknown as {
    stack: Array<{
      route?: {
        path: string;
        methods: Record<string, boolean>;
        stack: Array<{ handle: (req: Request, res: Response, next: NextFunction) => unknown }>;
      };
    }>;
  }).stack.find((l) => l.route?.path === '/profesor/perfil' && l.route.methods[method]);

  if (!layer?.route) {
    throw new Error(`Route ${method.toUpperCase()} /profesor/perfil not found`);
  }
  const handlers = layer.route.stack;
  return handlers[handlers.length - 1].handle;
}

describe('Teacher Profile Backend Endpoints & Service (Etapa 6 - Unit Tests)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. CONSULTA GET /api/v1/profesor/perfil
  // =========================================================================
  describe('GET /profesor/perfil & getTeacherProfile', () => {
    it('1. Profesor activo con perfil completo y múltiples carreras devuelve datos sin duplicar perfil', async () => {
      vi.spyOn(db, 'query')
        .mockResolvedValueOnce({
          rows: [
            {
              profesor_id: PROF_ID,
              numero_empleado: 'DOC-8821',
              estado: 'ACTIVO',
              nombre_completo: 'Antonio Méndez',
              correo: 'a.mendez@securecampus.edu',
              telefono: '+52 55 5729 6000',
            },
          ],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              carrera_id: CARRERA_1_ID,
              codigo: 'ISC',
              nombre: 'Ingeniería en Sistemas Computacionales',
              fecha_inicio: '2020-01-01',
            },
            {
              carrera_id: CARRERA_2_ID,
              codigo: 'ICIB',
              nombre: 'Ingeniería en Ciberseguridad',
              fecha_inicio: '2024-01-15',
            },
          ],
          command: 'SELECT',
          rowCount: 2,
          oid: 0,
          fields: [],
        });

      const profile = await getTeacherProfile(PROF_PERSONA_ID);

      expect(profile).toEqual({
        nombreCompleto: 'Antonio Méndez',
        correo: 'a.mendez@securecampus.edu',
        telefono: '+52 55 5729 6000',
        numeroEmpleado: 'DOC-8821',
        estado: 'ACTIVO',
        carreras: [
          {
            carreraId: CARRERA_1_ID,
            codigo: 'ISC',
            nombre: 'Ingeniería en Sistemas Computacionales',
            fechaInicio: '2020-01-01',
          },
          {
            carreraId: CARRERA_2_ID,
            codigo: 'ICIB',
            nombre: 'Ingeniería en Ciberseguridad',
            fechaInicio: '2024-01-15',
          },
        ],
      });
    });

    it('2. Profesor activo sin teléfono registrado devuelve telefono: null', async () => {
      vi.spyOn(db, 'query')
        .mockResolvedValueOnce({
          rows: [
            {
              profesor_id: PROF_ID,
              numero_empleado: 'DOC-8821',
              estado: 'ACTIVO',
              nombre_completo: 'Antonio Méndez',
              correo: 'a.mendez@securecampus.edu',
              telefono: null,
            },
          ],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        })
        .mockResolvedValueOnce({
          rows: [],
          command: 'SELECT',
          rowCount: 0,
          oid: 0,
          fields: [],
        });

      const profile = await getTeacherProfile(PROF_PERSONA_ID);
      expect(profile.telefono).toBeNull();
      expect(profile.carreras).toEqual([]);
    });

    it('3. Profesor sin expediente docente devuelve HTTP 404', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce({
        rows: [],
        command: 'SELECT',
        rowCount: 0,
        oid: 0,
        fields: [],
      });

      await expect(getTeacherProfile(PROF_PERSONA_ID)).rejects.toMatchObject({
        statusCode: 404,
        message: expect.stringContaining('No se encontró expediente de profesor'),
      });
    });

    it('4. Profesor inactivo es rechazado con HTTP 403', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce({
        rows: [
          {
            profesor_id: PROF_ID,
            numero_empleado: 'DOC-8821',
            estado: 'INACTIVO',
            nombre_completo: 'Antonio Méndez',
            correo: 'a.mendez@securecampus.edu',
            telefono: null,
          },
        ],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      });

      await expect(getTeacherProfile(PROF_PERSONA_ID)).rejects.toMatchObject({
        statusCode: 403,
        message: expect.stringContaining('inactivo'),
      });
    });

    it('5. Usuario sin rol PROFESOR o sin permiso perfil.leer.propio es rechazado con 403', () => {
      const roleMw = requireRoles('PROFESOR');
      const nextRole = vi.fn();
      roleMw(
        {
          user: {
            usuarioId: PROF_USUARIO_ID,
            personaId: PROF_PERSONA_ID,
            roles: [{ rolId: 'r-alu', codigo: 'ALUMNO', carreraId: null }],
            permisos: ['perfil.leer.propio'],
          },
        } as unknown as Request,
        {} as Response,
        nextRole
      );
      expect((nextRole.mock.calls[0][0] as AppClientError).statusCode).toBe(403);

      const permMw = requirePermissions('perfil.leer.propio');
      const nextPerm = vi.fn();
      permMw(
        {
          user: {
            usuarioId: PROF_USUARIO_ID,
            personaId: PROF_PERSONA_ID,
            roles: [{ rolId: 'r-prof', codigo: 'PROFESOR', carreraId: null }],
            permisos: [],
          },
        } as unknown as Request,
        {} as Response,
        nextPerm
      );
      expect((nextPerm.mock.calls[0][0] as AppClientError).statusCode).toBe(403);
    });

    it('6. La identidad se obtiene exclusivamente de req.user.personaId ignorando query/params/body', async () => {
      const querySpy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce({
          rows: [
            {
              profesor_id: PROF_ID,
              numero_empleado: 'DOC-8821',
              estado: 'ACTIVO',
              nombre_completo: 'Antonio Méndez',
              correo: 'a.mendez@securecampus.edu',
              telefono: '5512345678',
            },
          ],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        })
        .mockResolvedValueOnce({ rows: [], command: 'SELECT', rowCount: 0, oid: 0, fields: [] });

      const handler = getProfileRouteHandler('get');
      const req = {
        query: { personaId: '99999999-9999-4999-8999-999999999999', profesorId: 'otro' },
        user: { personaId: PROF_PERSONA_ID, usuarioId: PROF_USUARIO_ID },
      } as unknown as Request;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;
      const next = vi.fn();

      await handler(req, res, next);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(querySpy.mock.calls[0][1]).toEqual([PROF_PERSONA_ID]);
    });

    it('7. No expone CURP, hashes ni datos sensibles en consulta SQL ni en respuesta JSON', async () => {
      const querySpy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce({
          rows: [
            {
              profesor_id: PROF_ID,
              numero_empleado: 'DOC-8821',
              estado: 'ACTIVO',
              nombre_completo: 'Antonio Méndez',
              correo: 'a.mendez@securecampus.edu',
              telefono: '5512345678',
            },
          ],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        })
        .mockResolvedValueOnce({ rows: [], command: 'SELECT', rowCount: 0, oid: 0, fields: [] });

      const profile = await getTeacherProfile(PROF_PERSONA_ID);
      const sql = (querySpy.mock.calls[0][0] as string).toLowerCase();

      expect(sql).not.toContain('curp');
      expect(sql).not.toContain('password_hash');
      expect(sql).not.toContain('fecha_nacimiento');
      expect(Object.keys(profile).sort()).toEqual([
        'carreras',
        'correo',
        'estado',
        'nombreCompleto',
        'numeroEmpleado',
        'telefono',
      ]);
    });

    it('8. Propaga errores de PostgreSQL al manejador centralizado (next(error))', async () => {
      vi.spyOn(db, 'query').mockRejectedValueOnce(new Error('DB connection failure'));
      const handler = getProfileRouteHandler('get');

      const req = {
        user: { personaId: PROF_PERSONA_ID, usuarioId: PROF_USUARIO_ID },
      } as unknown as Request;
      const res = {} as Response;
      const next = vi.fn();

      await handler(req, res, next);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect((next.mock.calls[0][0] as Error).message).toBe('DB connection failure');
    });
  });

  // =========================================================================
  // 2. ACTUALIZACIÓN PATCH /api/v1/profesor/perfil
  // =========================================================================
  describe('PATCH /profesor/perfil & updateTeacherProfile', () => {
    it('9. Actualiza correctamente el teléfono dentro de transacción y devuelve el perfil actualizado', async () => {
      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: db.query })
      );
      const querySpy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce({
          rows: [
            {
              profesor_id: PROF_ID,
              numero_empleado: 'DOC-8821',
              estado: 'ACTIVO',
              nombre_completo: 'Antonio Méndez',
              correo: 'a.mendez@securecampus.edu',
            },
          ],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        })
        .mockResolvedValueOnce({
          rows: [{ telefono: '+52 55 9999 0000' }],
          command: 'UPDATE',
          rowCount: 1,
          oid: 0,
          fields: [],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              carrera_id: CARRERA_1_ID,
              codigo: 'ISC',
              nombre: 'Ingeniería en Sistemas Computacionales',
              fecha_inicio: '2020-01-01',
            },
          ],
          command: 'SELECT',
          rowCount: 1,
          oid: 0,
          fields: [],
        });

      const handler = getProfileRouteHandler('patch');
      const req = {
        body: { telefono: '  +52 55 9999 0000  ' },
        user: { personaId: PROF_PERSONA_ID, usuarioId: PROF_USUARIO_ID },
      } as unknown as Request;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;
      const next = vi.fn();

      await handler(req, res, next);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        nombreCompleto: 'Antonio Méndez',
        correo: 'a.mendez@securecampus.edu',
        telefono: '+52 55 9999 0000',
        numeroEmpleado: 'DOC-8821',
        estado: 'ACTIVO',
        carreras: [
          {
            carreraId: CARRERA_1_ID,
            codigo: 'ISC',
            nombre: 'Ingeniería en Sistemas Computacionales',
            fechaInicio: '2020-01-01',
          },
        ],
      });
      // Verifica que el UPDATE apunta exclusivamente al persona_id autenticado
      expect(querySpy.mock.calls[1][1]).toEqual(['+52 55 9999 0000', PROF_PERSONA_ID]);
    });

    it.each(['', '   ', '123', '551234567890123456789012345678901', 'abc-telefono!'])(
      '10. Rechaza teléfono vacío o inválido ("%s") con HTTP 400 sin tocar BD',
      async (invalidPhone) => {
        const querySpy = vi.spyOn(db, 'query');
        const handler = getProfileRouteHandler('patch');

        const req = {
          body: { telefono: invalidPhone },
          user: { personaId: PROF_PERSONA_ID, usuarioId: PROF_USUARIO_ID },
        } as unknown as Request;
        const res = {} as Response;
        const next = vi.fn();

        await handler(req, res, next);

        expect(next).toHaveBeenCalledWith(expect.any(AppClientError));
        expect((next.mock.calls[0][0] as AppClientError).statusCode).toBe(400);
        expect(querySpy).not.toHaveBeenCalled();
      }
    );

    it.each([
      { telefono: '5512345678', correo: 'nuevo@securecampus.edu' },
      { telefono: '5512345678', nombreCompleto: 'Otro Nombre' },
      { telefono: '5512345678', numeroEmpleado: 'DOC-0001' },
      { telefono: '5512345678', estado: 'INACTIVO' },
      { telefono: '5512345678', curp: 'AAAA000000HDFAAA00' },
      { telefono: '5512345678', personaId: '99999999-9999-4999-8999-999999999999' },
      { telefono: '5512345678', profesorId: '99999999-9999-4999-8999-999999999999' },
    ])(
      '11. Rechaza propiedades no permitidas o personaId/profesorId en PATCH con HTTP 400',
      async (maliciousBody) => {
        const querySpy = vi.spyOn(db, 'query');
        const handler = getProfileRouteHandler('patch');

        const req = {
          body: maliciousBody,
          user: { personaId: PROF_PERSONA_ID, usuarioId: PROF_USUARIO_ID },
        } as unknown as Request;
        const res = {} as Response;
        const next = vi.fn();

        await handler(req, res, next);

        expect(next).toHaveBeenCalledWith(expect.any(AppClientError));
        expect((next.mock.calls[0][0] as AppClientError).statusCode).toBe(400);
        expect(querySpy).not.toHaveBeenCalled();
      }
    );

    it('12. Profesor inexistente (404) o inactivo (403) es rechazado en PATCH sin ejecutar UPDATE', async () => {
      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: db.query })
      );

      // Caso A: Inexistente -> 404
      const spyMissing = vi.spyOn(db, 'query').mockResolvedValueOnce({
        rows: [],
        command: 'SELECT',
        rowCount: 0,
        oid: 0,
        fields: [],
      });

      await expect(
        updateTeacherProfile(PROF_USUARIO_ID, PROF_PERSONA_ID, { telefono: '5512345678' })
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(spyMissing).toHaveBeenCalledTimes(1);

      vi.restoreAllMocks();
      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: db.query })
      );

      // Caso B: Inactivo -> 403
      const spyInactive = vi.spyOn(db, 'query').mockResolvedValueOnce({
        rows: [
          {
            profesor_id: PROF_ID,
            numero_empleado: 'DOC-8821',
            estado: 'INACTIVO',
            nombre_completo: 'Antonio Méndez',
            correo: 'a.mendez@securecampus.edu',
          },
        ],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      });

      await expect(
        updateTeacherProfile(PROF_USUARIO_ID, PROF_PERSONA_ID, { telefono: '5512345678' })
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(spyInactive).toHaveBeenCalledTimes(1);
    });

    it('13. Ejecuta UPDATE en transacción atómica con app.usuario_id y realiza ROLLBACK ante error', async () => {
      const executedSql: string[] = [];

      const mockClient = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          executedSql.push(sql);
          if (sql.includes('FROM academico.profesores')) {
            return {
              rows: [
                {
                  profesor_id: PROF_ID,
                  numero_empleado: 'DOC-8821',
                  estado: 'ACTIVO',
                  nombre_completo: 'Antonio Méndez',
                  correo: 'a.mendez@securecampus.edu',
                },
              ],
              rowCount: 1,
            } as unknown as QueryResult;
          }
          if (sql.includes('UPDATE nucleo.personas')) {
            throw new Error('Simulated DB update failure');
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
        updateTeacherProfile(PROF_USUARIO_ID, PROF_PERSONA_ID, { telefono: '5512345678' })
      ).rejects.toThrow('Simulated DB update failure');

      expect(executedSql[0]).toBe('BEGIN');
      expect(executedSql[1]).toBe("SELECT set_config('app.usuario_id', $1, true)");
      expect(mockClient.query).toHaveBeenNthCalledWith(
        2,
        "SELECT set_config('app.usuario_id', $1, true)",
        [PROF_USUARIO_ID]
      );
      expect(executedSql).toContain('ROLLBACK');
      expect(executedSql).not.toContain('COMMIT');
      expect(mockClient.release).toHaveBeenCalledWith();
    });
  });
});
