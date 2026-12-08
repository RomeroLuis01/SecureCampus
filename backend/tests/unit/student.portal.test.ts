import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import type { QueryResult } from 'pg';
import * as db from '../../src/config/database.js';
import {
  getStudentDashboardByPersonaId,
  getStudentProfile,
  updateStudentProfile,
} from '../../src/academic/student.service.js';
import { studentRouter } from '../../src/routes/student.route.js';
import { requireAuth, requireRoles, requirePermissions } from '../../src/auth/auth.middleware.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';

const STUDENT_PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const STUDENT_USUARIO_ID = '22222222-2222-4222-8222-222222222222';
const ALUMNO_ID = '33333333-3333-4333-8333-333333333333';
const CARRERA_ID = '44444444-4444-4444-8444-444444444444';
const PERIODO_ID = '55555555-5555-4555-8555-555555555555';
const GRUPO_ID = '66666666-6666-4666-8666-666666666666';
const INSCRIPCION_ID = '77777777-7777-4777-8777-777777777777';

type RouteLayer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response, next: NextFunction) => unknown }>;
  };
};

function mockQueryResult<T extends Record<string, unknown>>(rows: T[], rowCount = rows.length): QueryResult<T> {
  return {
    rows,
    command: 'SELECT',
    rowCount,
    oid: 0,
    fields: [],
  };
}

function getStudentRouteStack(routePath: string, method: 'get' | 'patch') {
  const layer = (studentRouter as unknown as { stack: RouteLayer[] }).stack.find(
    (l) => l.route?.path === routePath && l.route.methods[method]
  );
  if (!layer?.route) {
    throw new Error(`Route ${method.toUpperCase()} ${routePath} not found`);
  }
  return layer.route.stack;
}

function createMockResponse() {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return res as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
}

describe('Student Portal Backend & Frontend Suite (Perfil y Dashboard)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. CONTROLES DE SEGURIDAD EN RUTAS
  // =========================================================================
  describe('Seguridad y middlewares de studentRouter', () => {
    it('1. Todas las rutas de estudiante ejecutan requireAuth como primer middleware', () => {
      const routes: Array<[string, 'get' | 'patch']> = [
        ['/estudiante/perfil', 'get'],
        ['/estudiante/perfil', 'patch'],
        ['/estudiante/dashboard', 'get'],
        ['/estudiante/calificaciones', 'get'],
      ];

      for (const [routePath, method] of routes) {
        const stack = getStudentRouteStack(routePath, method);
        expect(stack[0].handle).toBe(requireAuth);
        expect(stack.length).toBeGreaterThanOrEqual(4);
      }
    });

    it('2. Usuarios con otro rol (PROFESOR/ADMINISTRADOR) o sin permiso son rechazados con 403', () => {
      const roleMw = requireRoles('ALUMNO');
      const permMw = requirePermissions('perfil.actualizar.propio');

      const nextRole = vi.fn();
      roleMw(
        { user: { roles: ['PROFESOR'], permisos: ['perfil.leer.propio'] } } as unknown as Request,
        createMockResponse(),
        nextRole
      );
      expect(nextRole).toHaveBeenCalledWith(expect.any(AppClientError));
      expect((nextRole.mock.calls[0][0] as AppClientError).statusCode).toBe(403);

      const nextPerm = vi.fn();
      permMw(
        { user: { roles: ['ALUMNO'], permisos: ['perfil.leer.propio'] } } as unknown as Request,
        createMockResponse(),
        nextPerm
      );
      expect(nextPerm).toHaveBeenCalledWith(expect.any(AppClientError));
      expect((nextPerm.mock.calls[0][0] as AppClientError).statusCode).toBe(403);
    });
  });

  // =========================================================================
  // 2. GET /api/v1/estudiante/perfil
  // =========================================================================
  describe('GET /estudiante/perfil & getStudentProfile', () => {
    it('3. Devuelve perfil completo con carrera vigente y periodo activo sin exponer CURP', async () => {
      const querySpy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              alumno_id: ALUMNO_ID,
              matricula: '202301042',
              fecha_ingreso: '2023-08-15',
              estado: 'ACTIVO',
              nombre_completo: 'Valentina Morales',
              correo: 'v.morales@securecampus.edu',
              telefono: '722-555-0199',
              carrera_id: CARRERA_ID,
              carrera_codigo: 'ISC',
              carrera_nombre: 'Ingeniería en Sistemas Computacionales',
              carrera_fecha_inicio: '2023-08-15',
            },
          ])
        )
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              periodo_academico_id: PERIODO_ID,
              codigo: '2026-B',
              nombre: 'Semestre Agosto - Diciembre 2026',
              fecha_inicio: '2026-08-10',
              fecha_fin: '2026-12-18',
              estado: 'ACTIVO',
            },
          ])
        );

      const profile = await getStudentProfile(STUDENT_PERSONA_ID);

      expect(profile.matricula).toBe('202301042');
      expect(profile.carreraActual?.codigo).toBe('ISC');
      expect(profile.periodoActual?.codigo).toBe('2026-B');
      expect(profile).not.toHaveProperty('curp');
      expect(profile).not.toHaveProperty('passwordHash');

      const sqlText = String(querySpy.mock.calls[0][0]).toLowerCase();
      expect(sqlText).not.toContain('curp');
      expect(sqlText).not.toContain('password_hash');
    });

    it('4. Lanza 404 si el usuario no cuenta con expediente de estudiante', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(mockQueryResult([]));

      await expect(getStudentProfile(STUDENT_PERSONA_ID)).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    it('5. GET /estudiante/perfil usa exclusivamente req.user.personaId e ignora query/params (anti-IDOR)', async () => {
      const querySpy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              alumno_id: ALUMNO_ID,
              matricula: '202301042',
              fecha_ingreso: '2023-08-15',
              estado: 'ACTIVO',
              nombre_completo: 'Valentina Morales',
              correo: 'v.morales@securecampus.edu',
              telefono: null,
              carrera_id: null,
              carrera_codigo: null,
              carrera_nombre: null,
              carrera_fecha_inicio: null,
            },
          ])
        )
        .mockResolvedValueOnce(mockQueryResult([]));

      const stack = getStudentRouteStack('/estudiante/perfil', 'get');
      const handler = stack[stack.length - 1].handle;
      const req = {
        user: { personaId: STUDENT_PERSONA_ID, usuarioId: STUDENT_USUARIO_ID },
        query: { personaId: '99999999-9999-4999-8999-999999999999', matricula: 'OTRA' },
        params: { alumnoId: '88888888-8888-4888-8888-888888888888' },
      } as unknown as Request;
      const res = createMockResponse();
      const next = vi.fn();

      await handler(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(querySpy.mock.calls[0][1]).toEqual([STUDENT_PERSONA_ID]);
    });
  });

  // =========================================================================
  // 3. PATCH /api/v1/estudiante/perfil
  // =========================================================================
  describe('PATCH /estudiante/perfil & updateStudentProfile', () => {
    it('6. Actualiza únicamente el teléfono dentro de withUserTransaction y devuelve perfil actualizado', async () => {
      const clientQuery = vi
        .fn()
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              alumno_id: ALUMNO_ID,
              matricula: '202301042',
              fecha_ingreso: '2023-08-15',
              estado: 'ACTIVO',
              nombre_completo: 'Valentina Morales',
              correo: 'v.morales@securecampus.edu',
            },
          ])
        )
        .mockResolvedValueOnce(mockQueryResult([{ telefono: '722-999-8877' }]))
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              carrera_id: CARRERA_ID,
              codigo: 'ISC',
              nombre: 'Ingeniería en Sistemas Computacionales',
              fecha_inicio: '2023-08-15',
            },
          ])
        );

      const txSpy = vi
        .spyOn(db, 'withUserTransaction')
        .mockImplementation(async (_uid, callback) => callback({ query: clientQuery } as never));
      vi.spyOn(db, 'query').mockResolvedValueOnce(mockQueryResult([]));

      const updated = await updateStudentProfile(STUDENT_USUARIO_ID, STUDENT_PERSONA_ID, {
        telefono: '  722-999-8877  ',
      });

      expect(txSpy).toHaveBeenCalledWith(STUDENT_USUARIO_ID, expect.any(Function));
      expect(clientQuery.mock.calls[1][1]).toEqual(['722-999-8877', STUDENT_PERSONA_ID]);
      expect(updated.telefono).toBe('722-999-8877');
    });

    it('7. Rechaza campos no permitidos (correo, matricula, personaId) en PATCH con 400 sin tocar BD', async () => {
      const txSpy = vi.spyOn(db, 'withUserTransaction');
      const stack = getStudentRouteStack('/estudiante/perfil', 'patch');
      const handler = stack[stack.length - 1].handle;

      const req = {
        user: { personaId: STUDENT_PERSONA_ID, usuarioId: STUDENT_USUARIO_ID },
        body: { telefono: '722-123-4567', correo: 'hack@evil.com' },
      } as unknown as Request;
      const res = createMockResponse();
      const next = vi.fn();

      await handler(req, res, next);

      expect(txSpy).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(AppClientError));
      expect((next.mock.calls[0][0] as AppClientError).statusCode).toBe(400);
    });

    it('8. Rechaza teléfono inválido o alumno INACTIVO (403) sin ejecutar UPDATE', async () => {
      await expect(
        updateStudentProfile(STUDENT_USUARIO_ID, STUDENT_PERSONA_ID, { telefono: '123' })
      ).rejects.toMatchObject({ statusCode: 400 });

      const clientQuery = vi.fn().mockResolvedValueOnce(
        mockQueryResult([
          {
            alumno_id: ALUMNO_ID,
            matricula: '202301042',
            fecha_ingreso: '2023-08-15',
            estado: 'BAJA',
            nombre_completo: 'Valentina Morales',
            correo: 'v.morales@securecampus.edu',
          },
        ])
      );

      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, callback) =>
        callback({ query: clientQuery } as never)
      );

      await expect(
        updateStudentProfile(STUDENT_USUARIO_ID, STUDENT_PERSONA_ID, { telefono: '722-123-4567' })
      ).rejects.toMatchObject({ statusCode: 403 });

      expect(clientQuery).toHaveBeenCalledTimes(1);
    });
  });

  // =========================================================================
  // 4. GET /api/v1/estudiante/dashboard
  // =========================================================================
  describe('GET /estudiante/dashboard & getStudentDashboardByPersonaId', () => {
    it('9. Devuelve materias del periodo activo con horarios y aprueba solo con >= 70', async () => {
      vi.spyOn(db, 'query')
        // 1. getStudentProfile -> alumno
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              alumno_id: ALUMNO_ID,
              matricula: '202301042',
              fecha_ingreso: '2023-08-15',
              estado: 'ACTIVO',
              nombre_completo: 'Valentina Morales',
              correo: 'v.morales@securecampus.edu',
              telefono: '722-555-0199',
              carrera_id: CARRERA_ID,
              carrera_codigo: 'ISC',
              carrera_nombre: 'Ingeniería en Sistemas Computacionales',
              carrera_fecha_inicio: '2023-08-15',
            },
          ])
        )
        // 2. getStudentProfile -> active period
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              periodo_academico_id: PERIODO_ID,
              codigo: '2026-B',
              nombre: 'Semestre 2026-B',
              fecha_inicio: '2026-08-10',
              fecha_fin: '2026-12-18',
              estado: 'ACTIVO',
            },
          ])
        )
        // 3. getStudentGradesByPersonaId -> grades rows (empty)
        .mockResolvedValueOnce(mockQueryResult([]))
        // 4. getStudentGradesByPersonaId -> fallback student info
        .mockResolvedValueOnce(
          mockQueryResult([{ matricula: '202301042', nombre_completo: 'Valentina Morales' }])
        )
        // 5. enrolled courses in active period
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              inscripcion_id: INSCRIPCION_ID,
              grupo_id: GRUPO_ID,
              clave_grupo: 'ISC-6A',
              materia_codigo: 'SC-601',
              materia_nombre: 'Seguridad Informática',
              materia_creditos: 5,
              semestre: 6,
              numero_parciales: 3,
              inscripcion_estado: 'INSCRITO',
              valor_calificacion: '68',
              calificacion_estado: 'CAPTURADA',
              profesor_nombre: 'Antonio Méndez',
            },
          ])
        )
        // 6. schedules from v_horario_grupo
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              grupo_id: GRUPO_ID,
              dia_semana: 1,
              nombre_dia: 'Lunes',
              hora_inicio: '08:00:00',
              hora_fin: '10:00:00',
              aula: 'A-204',
            },
          ])
        );

      const dashboard = await getStudentDashboardByPersonaId(STUDENT_PERSONA_ID);

      expect(dashboard.estudiante.matricula).toBe('202301042');
      expect(dashboard.resumen.totalMateriasActivas).toBe(1);
      expect(dashboard.resumen.creditosInscritos).toBe(5);
      expect(dashboard.materiasActuales[0].estadoAprobacion).toBe('REPROBADA');
      expect(dashboard.materiasActuales[0].horarios[0].aula).toBe('A-204');
    });
  });

  // =========================================================================
  // 5. INVARIANTES DE FRONTEND (CERO MOCKS)
  // =========================================================================
  describe('Invariantes de vistas de estudiante sin mocks', () => {
    it('10. Perfil.tsx y Dashboard.tsx no importan mockData ni contienen firmas falsas', () => {
      const perfilSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/estudiante/Perfil.tsx'),
        'utf-8'
      );
      const dashboardSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/estudiante/Dashboard.tsx'),
        'utf-8'
      );

      expect(perfilSrc).not.toContain('mockData');
      expect(perfilSrc).not.toContain('mockStudentProfile');
      expect(perfilSrc).not.toContain('SHA256:7f4a');
      expect(perfilSrc).toContain('getStudentProfile');
      expect(perfilSrc).toContain('updateStudentProfile');

      expect(dashboardSrc).not.toContain('mockData');
      expect(dashboardSrc).not.toContain('mockCurrentSubjects');
      expect(dashboardSrc).toContain('getStudentDashboard');
    });
  });
});