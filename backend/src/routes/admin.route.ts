import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles, requirePermissions } from '../auth/auth.middleware.js';
import {
  assignRoleToUser,
  createAdminUser,
  getAdminCatalogs,
  getAdminUserDetail,
  listAdminAuditLogs,
  listAdminUsers,
  revokeRoleFromUser,
  updateAdminUserStatus,
  type SystemRoleCode,
  type UserAccountStatus,
} from '../admin/admin.service.js';
import { AppClientError } from '../middleware/errorHandler.js';

export const adminRouter = Router();

const uuidSchema = z.string().uuid('Identificador UUID inválido');
const roleCodeEnum = z.enum(['ALUMNO', 'PROFESOR', 'JEFE_CARRERA', 'ADMINISTRADOR']);
const accountStatusEnum = z.enum(['ACTIVO', 'SUSPENDIDO', 'DESHABILITADO']);

const createAdminUserSchema = z
  .object({
    nombres: z.string().trim().min(1, 'El nombre es obligatorio').max(200),
    apellidoPaterno: z.string().trim().min(1, 'El apellido paterno es obligatorio').max(100),
    apellidoMaterno: z.string().trim().max(100).optional().nullable(),
    correo: z.string().trim().email('Correo institucional inválido').max(320),
    telefono: z
      .string()
      .trim()
      .min(7, 'El teléfono debe tener al menos 7 caracteres')
      .max(30, 'El teléfono no puede exceder 30 caracteres')
      .regex(/^[0-9+\-()\s.]+$/, 'El teléfono contiene caracteres no válidos')
      .optional()
      .nullable()
      .or(z.literal('')),
    password: z
      .string()
      .min(10, 'La contraseña debe tener al menos 10 caracteres')
      .max(128, 'La contraseña no puede exceder 128 caracteres'),
    rolCodigo: roleCodeEnum,
    carreraId: z.string().uuid('ID de carrera inválido').optional().nullable().or(z.literal('')),
    matricula: z.string().trim().max(50).optional().nullable().or(z.literal('')),
    numeroEmpleado: z.string().trim().max(50).optional().nullable().or(z.literal('')),
  })
  .strict();

const updateUserStatusSchema = z
  .object({
    estado: accountStatusEnum,
    motivo: z.string().trim().max(300, 'El motivo no puede exceder 300 caracteres').optional().nullable(),
  })
  .strict();

const assignRoleSchema = z
  .object({
    rolCodigo: roleCodeEnum,
    carreraId: z.string().uuid('ID de carrera inválido').optional().nullable().or(z.literal('')),
    matricula: z.string().trim().max(50).optional().nullable().or(z.literal('')),
    numeroEmpleado: z.string().trim().max(50).optional().nullable().or(z.literal('')),
  })
  .strict();

function getSingleParam(value: unknown, label: string): string {
  if (Array.isArray(value)) {
    throw new AppClientError(`Parámetro ${label} duplicado`, 400);
  }
  if (typeof value !== 'string') {
    throw new AppClientError(`Parámetro ${label} inválido`, 400);
  }
  return value;
}

function getOptionalQueryString(value: unknown, label: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (Array.isArray(value) || typeof value !== 'string') {
    throw new AppClientError(`Filtro ${label} inválido`, 400);
  }
  return value.trim() || undefined;
}

function getAuditContext(req: Request) {
  return {
    ip: req.ip || req.socket?.remoteAddress || null,
    userAgent: req.get('user-agent') || null,
  };
}

/**
 * GET /api/v1/admin/catalogos
 */
adminRouter.get(
  '/admin/catalogos',
  requireAuth,
  requireRoles('ADMINISTRADOR'),
  requirePermissions('roles.leer'),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const catalogs = await getAdminCatalogs();
      res.status(200).json(catalogs);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/usuarios
 */
adminRouter.get(
  '/admin/usuarios',
  requireAuth,
  requireRoles('ADMINISTRADOR'),
  requirePermissions('usuarios.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = getOptionalQueryString(req.query.q, 'q');
      if (q && q.length > 120) {
        throw new AppClientError('La búsqueda no puede exceder 120 caracteres', 400);
      }

      const rawRol = getOptionalQueryString(req.query.rol, 'rol');
      let rol: SystemRoleCode | undefined;
      if (rawRol) {
        const parsedRol = roleCodeEnum.safeParse(rawRol);
        if (!parsedRol.success) {
          throw new AppClientError('Filtro de rol inválido', 400);
        }
        rol = parsedRol.data;
      }

      const rawEstado = getOptionalQueryString(req.query.estado, 'estado');
      let estado: UserAccountStatus | undefined;
      if (rawEstado) {
        const parsedEstado = accountStatusEnum.safeParse(rawEstado);
        if (!parsedEstado.success) {
          throw new AppClientError('Filtro de estado inválido', 400);
        }
        estado = parsedEstado.data;
      }

      const rawPage = getOptionalQueryString(req.query.page, 'page');
      const rawLimit = getOptionalQueryString(req.query.limit, 'limit');

      const page = rawPage ? Number(rawPage) : 1;
      const limit = rawLimit ? Number(rawLimit) : 20;

      if (!Number.isInteger(page) || page < 1) {
        throw new AppClientError('El número de página debe ser un entero positivo', 400);
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new AppClientError('El límite por página debe estar entre 1 y 100', 400);
      }

      const result = await listAdminUsers({ q, rol, estado, page, limit });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/usuarios/:usuarioId
 */
adminRouter.get(
  '/admin/usuarios/:usuarioId',
  requireAuth,
  requireRoles('ADMINISTRADOR'),
  requirePermissions('usuarios.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawId = getSingleParam(req.params.usuarioId, 'usuarioId');
      const parsedId = uuidSchema.safeParse(rawId);
      if (!parsedId.success) {
        throw new AppClientError('ID de usuario inválido', 400);
      }

      const detail = await getAdminUserDetail(parsedId.data);
      res.status(200).json(detail);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/usuarios
 */
adminRouter.post(
  '/admin/usuarios',
  requireAuth,
  requireRoles('ADMINISTRADOR'),
  requirePermissions('usuarios.crear'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorUsuarioId = req.user?.usuarioId;
      if (!actorUsuarioId) {
        throw new AppClientError('No se encontró identidad del administrador en la sesión', 400);
      }

      const parsed = createAdminUserSchema.safeParse(req.body);
      if (!parsed.success) {
        const msg = parsed.error.issues?.[0]?.message || 'Datos de usuario inválidos';
        throw new AppClientError(msg, 400);
      }

      const created = await createAdminUser(
        actorUsuarioId,
        {
          ...parsed.data,
          telefono: parsed.data.telefono || null,
          carreraId: parsed.data.carreraId || null,
          matricula: parsed.data.matricula || null,
          numeroEmpleado: parsed.data.numeroEmpleado || null,
        },
        getAuditContext(req)
      );

      res.status(201).json(created);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /api/v1/admin/usuarios/:usuarioId/estado
 */
adminRouter.patch(
  '/admin/usuarios/:usuarioId/estado',
  requireAuth,
  requireRoles('ADMINISTRADOR'),
  requirePermissions('usuarios.deshabilitar'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorUsuarioId = req.user?.usuarioId;
      if (!actorUsuarioId) {
        throw new AppClientError('No se encontró identidad del administrador en la sesión', 400);
      }

      const rawId = getSingleParam(req.params.usuarioId, 'usuarioId');
      const parsedId = uuidSchema.safeParse(rawId);
      if (!parsedId.success) {
        throw new AppClientError('ID de usuario inválido', 400);
      }

      const parsedBody = updateUserStatusSchema.safeParse(req.body);
      if (!parsedBody.success) {
        const msg = parsedBody.error.issues?.[0]?.message || 'Estado de cuenta inválido';
        throw new AppClientError(msg, 400);
      }

      const updated = await updateAdminUserStatus(
        actorUsuarioId,
        parsedId.data,
        parsedBody.data,
        getAuditContext(req)
      );

      res.status(200).json(updated);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/admin/usuarios/:usuarioId/roles
 */
adminRouter.post(
  '/admin/usuarios/:usuarioId/roles',
  requireAuth,
  requireRoles('ADMINISTRADOR'),
  requirePermissions('roles.asignar'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorUsuarioId = req.user?.usuarioId;
      if (!actorUsuarioId) {
        throw new AppClientError('No se encontró identidad del administrador en la sesión', 400);
      }

      const rawId = getSingleParam(req.params.usuarioId, 'usuarioId');
      const parsedId = uuidSchema.safeParse(rawId);
      if (!parsedId.success) {
        throw new AppClientError('ID de usuario inválido', 400);
      }

      const parsedBody = assignRoleSchema.safeParse(req.body);
      if (!parsedBody.success) {
        const msg = parsedBody.error.issues?.[0]?.message || 'Datos de asignación de rol inválidos';
        throw new AppClientError(msg, 400);
      }

      const updated = await assignRoleToUser(
        actorUsuarioId,
        parsedId.data,
        {
          rolCodigo: parsedBody.data.rolCodigo,
          carreraId: parsedBody.data.carreraId || null,
          matricula: parsedBody.data.matricula || null,
          numeroEmpleado: parsedBody.data.numeroEmpleado || null,
        },
        getAuditContext(req)
      );

      res.status(201).json(updated);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * DELETE /api/v1/admin/usuarios/:usuarioId/roles/:usuarioRolId
 */
adminRouter.delete(
  '/admin/usuarios/:usuarioId/roles/:usuarioRolId',
  requireAuth,
  requireRoles('ADMINISTRADOR'),
  requirePermissions('roles.asignar'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorUsuarioId = req.user?.usuarioId;
      if (!actorUsuarioId) {
        throw new AppClientError('No se encontró identidad del administrador en la sesión', 400);
      }

      const rawUserId = getSingleParam(req.params.usuarioId, 'usuarioId');
      const parsedUserId = uuidSchema.safeParse(rawUserId);
      if (!parsedUserId.success) {
        throw new AppClientError('ID de usuario inválido', 400);
      }

      const rawRoleAssignId = getSingleParam(req.params.usuarioRolId, 'usuarioRolId');
      const parsedRoleAssignId = uuidSchema.safeParse(rawRoleAssignId);
      if (!parsedRoleAssignId.success) {
        throw new AppClientError('ID de asignación de rol inválido', 400);
      }

      const updated = await revokeRoleFromUser(
        actorUsuarioId,
        parsedUserId.data,
        parsedRoleAssignId.data,
        getAuditContext(req)
      );

      res.status(200).json(updated);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/admin/auditoria
 */
adminRouter.get(
  '/admin/auditoria',
  requireAuth,
  requireRoles('ADMINISTRADOR'),
  requirePermissions('auditoria.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawLimit = getOptionalQueryString(req.query.limit, 'limit');
      const limit = rawLimit ? Number(rawLimit) : 30;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new AppClientError('El límite de auditoría debe estar entre 1 y 100', 400);
      }

      const logs = await listAdminAuditLogs(limit);
      res.status(200).json({ eventos: logs });
    } catch (error) {
      next(error);
    }
  }
);