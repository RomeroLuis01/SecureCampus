import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import type { QueryResult } from 'pg';
import * as db from '../../src/config/database.js';
import * as argon2Service from '../../src/auth/argon2.service.js';
import {
  assignRoleToUser,
  createAdminUser,
  getAdminUserDetail,
  listAdminAuditLogs,
  listAdminUsers,
  revokeRoleFromUser,
  updateAdminUserStatus,
} from '../../src/admin/admin.service.js';
import { adminRouter } from '../../src/routes/admin.route.js';
import { requireAuth, requireRoles, requirePermissions } from '../../src/auth/auth.middleware.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';

const ADMIN_USUARIO_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_USUARIO_ID = '22222222-2222-4222-8222-222222222222';
const TARGET_PERSONA_ID = '33333333-3333-4333-8333-333333333333';
const ROL_ID = '44444444-4444-4444-8444-444444444444';
const USUARIO_ROL_ID = '55555555-5555-4555-8555-555555555555';
const CARRERA_ID = '66666666-6666-4666-8666-666666666666';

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

function getAdminRouteStack(routePath: string, method: 'get' | 'post' | 'patch' | 'delete') {
  const layer = (adminRouter as unknown as { stack: RouteLayer[] }).stack.find(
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

function mockDetailQueries(estado: 'ACTIVO' | 'SUSPENDIDO' | 'DESHABILITADO' = 'ACTIVO') {
  return vi
    .spyOn(db, 'query')
    .mockResolvedValueOnce(
      mockQueryResult([
        {
          usuario_id: TARGET_USUARIO_ID,
          persona_id: TARGET_PERSONA_ID,
          nombres: 'Valeria',
          apellido_paterno: 'Morales',
          apellido_materno: null,
          nombre_completo: 'Valeria Morales',
          correo: 'v.morales@securecampus.edu',
          telefono: '722-100-2000',
          estado,
          creado_en: '2026-10-01T12:00:00Z',
          actualizado_en: '2026-10-01T12:00:00Z',
          cred_estado: 'ACTIVO',
          cred_intentos_fallidos: 0,
          cred_bloqueado_hasta: null,
          cred_password_actualizado_en: '2026-10-01T12:00:00Z',
          sesiones_activas: '0',
        },
      ])
    )
    .mockResolvedValueOnce(mockQueryResult([]))
    .mockResolvedValueOnce(mockQueryResult([]))
    .mockResolvedValueOnce(mockQueryResult([]));
}

describe('Admin Users, Roles & Audit Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. AUTORIZACIÓN Y CONTROLES COMUNES
  // =========================================================================
  describe('Controles de autorización en adminRouter', () => {
    it('1. Todas las rutas de /admin/* ejecutan requireAuth como primer middleware', () => {
      const routes: Array<[string, 'get' | 'post' | 'patch' | 'delete']> = [
        ['/admin/catalogos', 'get'],
        ['/admin/usuarios', 'get'],
        ['/admin/usuarios/:usuarioId', 'get'],
        ['/admin/usuarios', 'post'],
        ['/admin/usuarios/:usuarioId/estado', 'patch'],
        ['/admin/usuarios/:usuarioId/roles', 'post'],
        ['/admin/usuarios/:usuarioId/roles/:usuarioRolId', 'delete'],
        ['/admin/auditoria', 'get'],
      ];

      for (const [routePath, method] of routes) {
        const stack = getAdminRouteStack(routePath, method);
        expect(stack[0].handle).toBe(requireAuth);
        expect(stack.length).toBeGreaterThanOrEqual(4);
      }
    });

    it('2. Rechaza a ALUMNO, PROFESOR y JEFE_CARRERA con 403 aunque tengan permisos', () => {
      const roleMw = requireRoles('ADMINISTRADOR');

      for (const role of ['ALUMNO', 'PROFESOR', 'JEFE_CARRERA']) {
        const next = vi.fn();
        roleMw(
          { user: { roles: [role], permisos: ['usuarios.leer', 'usuarios.crear'] } } as unknown as Request,
          createMockResponse(),
          next
        );
        expect(next).toHaveBeenCalledWith(expect.any(AppClientError));
        expect((next.mock.calls[0][0] as AppClientError).statusCode).toBe(403);
      }
    });

    it('3. Rechaza a un ADMINISTRADOR sin el permiso específico requerido (403)', () => {
      const permMw = requirePermissions('roles.asignar');
      const next = vi.fn();
      permMw(
        { user: { roles: ['ADMINISTRADOR'], permisos: ['usuarios.leer'] } } as unknown as Request,
        createMockResponse(),
        next
      );
      expect(next).toHaveBeenCalledWith(expect.any(AppClientError));
      expect((next.mock.calls[0][0] as AppClientError).statusCode).toBe(403);
    });

    it('4. UUID inválido en ruta GET /admin/usuarios/:usuarioId devuelve 400 sin tocar BD', async () => {
      const querySpy = vi.spyOn(db, 'query');
      const stack = getAdminRouteStack('/admin/usuarios/:usuarioId', 'get');
      const handler = stack[stack.length - 1].handle;
      const next = vi.fn();

      await handler(
        { params: { usuarioId: 'no-es-uuid' } } as unknown as Request,
        createMockResponse(),
        next
      );

      expect(querySpy).not.toHaveBeenCalled();
      expect((next.mock.calls[0][0] as AppClientError).statusCode).toBe(400);
    });
  });

  // =========================================================================
  // 2. CONSULTA Y DETALLE SIN EXPOSICIÓN SENSIBLE
  // =========================================================================
  describe('Listado y detalle de usuarios', () => {
    it('5. listAdminUsers escapa comodines de LIKE y aplica paginación y filtros', async () => {
      const querySpy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(mockQueryResult([{ total: '1' }]))
        .mockResolvedValueOnce(
          mockQueryResult([{ total: '5', activos: '4', suspendidos: '1', deshabilitados: '0' }])
        )
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              usuario_id: TARGET_USUARIO_ID,
              persona_id: TARGET_PERSONA_ID,
              nombre_completo: 'Valeria Morales',
              correo: 'v.morales@securecampus.edu',
              telefono: null,
              estado: 'ACTIVO',
              estado_credencial: 'ACTIVO',
              matricula: '202301042',
              numero_empleado: null,
              creado_en: '2026-10-01T12:00:00Z',
              actualizado_en: '2026-10-01T12:00:00Z',
            },
          ])
        )
        .mockResolvedValueOnce(mockQueryResult([]));

      const result = await listAdminUsers({ q: '100%_test', rol: 'ALUMNO', estado: 'ACTIVO', page: 1, limit: 10 });

      expect(result.usuarios).toHaveLength(1);
      expect(result.resumen.activos).toBe(4);
      expect(querySpy.mock.calls[0][1]?.[0]).toBe('%100\\%\\_test%');
    });

    it('6. getAdminUserDetail no consulta ni expone password_hash, curp ni token_hash', async () => {
      const querySpy = mockDetailQueries('ACTIVO');

      const detail = await getAdminUserDetail(TARGET_USUARIO_ID);

      expect(detail.usuarioId).toBe(TARGET_USUARIO_ID);
      expect(detail).not.toHaveProperty('passwordHash');
      expect(detail).not.toHaveProperty('curp');

      const allSql = querySpy.mock.calls.map((c) => String(c[0]).toLowerCase()).join('\n');
      expect(allSql).not.toContain('password_hash');
      expect(allSql).not.toContain('curp');
      expect(allSql).not.toContain('token_hash');
    });
  });

  // =========================================================================
  // 3. ALTA DE USUARIOS (POST /admin/usuarios)
  // =========================================================================
  describe('createAdminUser', () => {
    it('7. Rechaza contraseñas cortas, correo inválido o falta de campos de rol sin tocar BD', async () => {
      const txSpy = vi.spyOn(db, 'withUserTransaction');

      await expect(
        createAdminUser(ADMIN_USUARIO_ID, {
          nombres: 'Ana',
          apellidoPaterno: 'Ruiz',
          correo: 'ana@securecampus.edu',
          password: 'corta',
          rolCodigo: 'ADMINISTRADOR',
        })
      ).rejects.toMatchObject({ statusCode: 400 });

      await expect(
        createAdminUser(ADMIN_USUARIO_ID, {
          nombres: 'Ana',
          apellidoPaterno: 'Ruiz',
          correo: 'ana@securecampus.edu',
          password: 'PasswordSegura2026!',
          rolCodigo: 'JEFE_CARRERA',
          carreraId: null,
        })
      ).rejects.toMatchObject({ statusCode: 400 });

      await expect(
        createAdminUser(ADMIN_USUARIO_ID, {
          nombres: 'Ana',
          apellidoPaterno: 'Ruiz',
          correo: 'ana@securecampus.edu',
          password: 'PasswordSegura2026!',
          rolCodigo: 'ALUMNO',
          matricula: null,
        })
      ).rejects.toMatchObject({ statusCode: 400 });

      expect(txSpy).not.toHaveBeenCalled();
    });

    it('8. Rechaza correo duplicado con 409 antes de insertar persona', async () => {
      vi.spyOn(argon2Service, 'hashPassword').mockResolvedValue('$argon2id$mockhash');
      const clientQuery = vi
        .fn()
        .mockResolvedValueOnce(mockQueryResult([{ persona_id: TARGET_PERSONA_ID }]));

      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: clientQuery } as never)
      );

      await expect(
        createAdminUser(ADMIN_USUARIO_ID, {
          nombres: 'Ana',
          apellidoPaterno: 'Ruiz',
          correo: 'duplicado@securecampus.edu',
          password: 'PasswordSegura2026!',
          rolCodigo: 'ADMINISTRADOR',
        })
      ).rejects.toMatchObject({ statusCode: 409 });

      expect(clientQuery).toHaveBeenCalledTimes(1);
    });

    it('9. Crea usuario con Argon2id, rol inicial y registra bitácora sin guardar la contraseña', async () => {
      const hashSpy = vi
        .spyOn(argon2Service, 'hashPassword')
        .mockResolvedValue('$argon2id$v=19$mocked_hash');

      const clientQuery = vi
        .fn()
        // 1. check email
        .mockResolvedValueOnce(mockQueryResult([]))
        // 2. check matricula
        .mockResolvedValueOnce(mockQueryResult([]))
        // 3. select rol
        .mockResolvedValueOnce(mockQueryResult([{ rol_id: ROL_ID, codigo: 'ALUMNO' }]))
        // 4. insert persona
        .mockResolvedValueOnce(mockQueryResult([{ persona_id: TARGET_PERSONA_ID }]))
        // 5. insert usuario
        .mockResolvedValueOnce(mockQueryResult([{ usuario_id: TARGET_USUARIO_ID }]))
        // 6. insert credenciales
        .mockResolvedValueOnce(mockQueryResult([]))
        // 7. insert usuarios_roles
        .mockResolvedValueOnce(mockQueryResult([]))
        // 8. insert alumnos
        .mockResolvedValueOnce(mockQueryResult([{ alumno_id: '77777777-7777-4777-8777-777777777777' }]))
        // 9. insert auditoria.bitacora
        .mockResolvedValueOnce(mockQueryResult([]));

      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: clientQuery } as never)
      );
      mockDetailQueries('ACTIVO');

      const created = await createAdminUser(
        ADMIN_USUARIO_ID,
        {
          nombres: '  Valeria   Sofia ',
          apellidoPaterno: 'Morales',
          correo: 'V.Morales@SecureCampus.edu',
          password: 'PasswordSuperSegura2026!',
          rolCodigo: 'ALUMNO',
          matricula: '20260999',
        },
        { ip: '127.0.0.1', userAgent: 'Vitest' }
      );

      expect(hashSpy).toHaveBeenCalledWith('PasswordSuperSegura2026!');
      expect(created.usuarioId).toBe(TARGET_USUARIO_ID);

      // Verifica normalización de espacios en nombres
      expect(clientQuery.mock.calls[3][1]?.[0]).toBe('Valeria Sofia');
      // Verifica que la bitácora nunca contiene contraseña ni hash
      const auditMetadata = String(clientQuery.mock.calls[8][1]?.[4] || '');
      expect(auditMetadata).not.toContain('PasswordSuperSegura2026!');
      expect(auditMetadata).not.toContain('mocked_hash');
    });
  });

  // =========================================================================
  // 4. CAMBIO DE ESTADO (PATCH /admin/usuarios/:usuarioId/estado)
  // =========================================================================
  describe('updateAdminUserStatus', () => {
    it('10. Bloquea auto-suspensión o auto-deshabilitación del propio administrador (403)', async () => {
      const txSpy = vi.spyOn(db, 'withUserTransaction');

      await expect(
        updateAdminUserStatus(ADMIN_USUARIO_ID, ADMIN_USUARIO_ID, { estado: 'SUSPENDIDO' })
      ).rejects.toMatchObject({ statusCode: 403 });

      expect(txSpy).not.toHaveBeenCalled();
    });

    it('11. Bloquea transición inválida DESHABILITADO -> SUSPENDIDO con 409', async () => {
      const clientQuery = vi
        .fn()
        .mockResolvedValueOnce(
          mockQueryResult([{ usuario_id: TARGET_USUARIO_ID, estado: 'DESHABILITADO' }])
        );

      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: clientQuery } as never)
      );

      await expect(
        updateAdminUserStatus(ADMIN_USUARIO_ID, TARGET_USUARIO_ID, { estado: 'SUSPENDIDO' })
      ).rejects.toMatchObject({ statusCode: 409 });

      expect(clientQuery).toHaveBeenCalledTimes(1);
    });

    it('12. Protege al último ADMINISTRADOR activo del sistema contra suspensión/deshabilitación (409)', async () => {
      const clientQuery = vi
        .fn()
        // 1. usuario actual ACTIVO
        .mockResolvedValueOnce(
          mockQueryResult([{ usuario_id: TARGET_USUARIO_ID, estado: 'ACTIVO' }])
        )
        // 2. tiene rol ADMINISTRADOR
        .mockResolvedValueOnce(mockQueryResult([{ es_admin: true }]))
        // 3. no hay otros admins activos
        .mockResolvedValueOnce(mockQueryResult([]));

      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: clientQuery } as never)
      );

      await expect(
        updateAdminUserStatus(ADMIN_USUARIO_ID, TARGET_USUARIO_ID, { estado: 'DESHABILITADO' })
      ).rejects.toMatchObject({ statusCode: 409 });

      expect(clientQuery).toHaveBeenCalledTimes(3);
    });

    it('13. Al suspender una cuenta revoca sesiones activas y escribe en auditoria.bitacora', async () => {
      const clientQuery = vi
        .fn()
        // 1. usuario actual ACTIVO
        .mockResolvedValueOnce(
          mockQueryResult([{ usuario_id: TARGET_USUARIO_ID, estado: 'ACTIVO' }])
        )
        // 2. es_admin = false
        .mockResolvedValueOnce(mockQueryResult([{ es_admin: false }]))
        // 3. UPDATE seguridad.usuarios
        .mockResolvedValueOnce(mockQueryResult([], 1))
        // 4. UPDATE seguridad.sesiones (revoca sesiones)
        .mockResolvedValueOnce(mockQueryResult([], 2))
        // 5. INSERT auditoria.bitacora
        .mockResolvedValueOnce(mockQueryResult([], 1));

      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_uid, cb) =>
        cb({ query: clientQuery } as never)
      );
      mockDetailQueries('SUSPENDIDO');

      const updated = await updateAdminUserStatus(ADMIN_USUARIO_ID, TARGET_USUARIO_ID, {
        estado: 'SUSPENDIDO',
        motivo: 'Revisión de cuenta',
      });

      expect(updated.estado).toBe('SUSPENDIDO');
      expect(String(clientQuery.mock.calls[3][0])).toContain('UPDATE seguridad.sesiones');
      expect(String(clientQuery.mock.calls[4][0])).toContain('INSERT INTO auditoria.bitacora');
    });
  });

  // =========================================================================
  // 5. GESTIÓN DE ROLES Y AUDITORÍA
  // =========================================================================
  describe('Asignación/revocación de roles y consulta de auditoría', () => {
    it('14. Bloquea auto-asignación y auto-revocación de roles por separación de funciones (403)', async () => {
      const txSpy = vi.spyOn(db, 'withUserTransaction');

      await expect(
        assignRoleToUser(ADMIN_USUARIO_ID, ADMIN_USUARIO_ID, {
          rolCodigo: 'JEFE_CARRERA',
          carreraId: CARRERA_ID,
        })
      ).rejects.toMatchObject({ statusCode: 403 });

      await expect(
        revokeRoleFromUser(ADMIN_USUARIO_ID, ADMIN_USUARIO_ID, USUARIO_ROL_ID)
      ).rejects.toMatchObject({ statusCode: 403 });

      expect(txSpy).not.toHaveBeenCalled();
    });

    it('15. revokeRoleFromUser protege el último admin activo (409) y usa UPDATE (nunca DELETE)', async () => {
      // Caso A: último admin activo -> 409
      const clientBlocked = vi
        .fn()
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              usuario_rol_id: USUARIO_ROL_ID,
              usuario_id: TARGET_USUARIO_ID,
              rol_codigo: 'ADMINISTRADOR',
              carrera_id: null,
              usuario_estado: 'ACTIVO',
            },
          ])
        )
        .mockResolvedValueOnce(mockQueryResult([]));

      vi.spyOn(db, 'withUserTransaction').mockImplementationOnce(async (_uid, cb) =>
        cb({ query: clientBlocked } as never)
      );

      await expect(
        revokeRoleFromUser(ADMIN_USUARIO_ID, TARGET_USUARIO_ID, USUARIO_ROL_ID)
      ).rejects.toMatchObject({ statusCode: 409 });

      // Caso B: revocación válida de rol no-crítico -> UPDATE + auditoría
      const clientSuccess = vi
        .fn()
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              usuario_rol_id: USUARIO_ROL_ID,
              usuario_id: TARGET_USUARIO_ID,
              rol_codigo: 'PROFESOR',
              carrera_id: null,
              usuario_estado: 'ACTIVO',
            },
          ])
        )
        .mockResolvedValueOnce(mockQueryResult([], 1))
        .mockResolvedValueOnce(mockQueryResult([], 1));

      vi.spyOn(db, 'withUserTransaction').mockImplementationOnce(async (_uid, cb) =>
        cb({ query: clientSuccess } as never)
      );
      mockDetailQueries('ACTIVO');

      await revokeRoleFromUser(ADMIN_USUARIO_ID, TARGET_USUARIO_ID, USUARIO_ROL_ID);

      const updateSql = String(clientSuccess.mock.calls[1][0]);
      expect(updateSql).toContain('UPDATE seguridad.usuarios_roles');
      expect(updateSql).not.toContain('DELETE FROM');
      expect(String(clientSuccess.mock.calls[2][0])).toContain('ADMIN_ROL_REVOCAR');
    });

    it('16. listAdminAuditLogs devuelve los eventos mapeados desde auditoria.bitacora', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(
        mockQueryResult([
          {
            bitacora_id: '88888888-8888-4888-8888-888888888888',
            actor_usuario_id: ADMIN_USUARIO_ID,
            actor_nombre: 'Administrador Principal',
            actor_correo: 'admin@securecampus.edu',
            codigo_accion: 'ADMIN_USUARIO_CREAR',
            tipo_recurso: 'USUARIO',
            recurso_id: TARGET_USUARIO_ID,
            resultado: 'EXITO',
            ocurrido_en: '2026-12-06T12:00:00Z',
            metadatos: { rolInicial: 'ALUMNO' },
          },
        ])
      );

      const logs = await listAdminAuditLogs(20);
      expect(logs).toHaveLength(1);
      expect(logs[0].codigoAccion).toBe('ADMIN_USUARIO_CREAR');
      expect(logs[0].resultado).toBe('EXITO');
    });

    it('17. Frontend de admin no usa mocks, alert() ni badge fijo (badge: 6)', () => {
      const adminDashboardSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/admin/Dashboard.tsx'),
        'utf-8'
      );
      const layoutSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/layouts/DashboardLayout.tsx'),
        'utf-8'
      );

      expect(adminDashboardSrc).not.toContain('mockAdminUsers');
      expect(adminDashboardSrc).not.toContain('mockAuditLogs');
      expect(adminDashboardSrc).not.toContain('alert(');
      expect(adminDashboardSrc).toContain('listAdminUsers');
      expect(layoutSrc).not.toContain('badge: 6');
    });
  });
});