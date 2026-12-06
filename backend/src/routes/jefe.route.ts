import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles, requirePermissions } from '../auth/auth.middleware.js';
import { resolveJefeCarreraIds } from '../academic/jefe.scope.js';
import {
  getJefePerfil,
  updateJefeTelefono,
  getJefeResumen,
  getJefeGrupos,
  getJefeProfesores,
  getJefeCatalogos,
  listJefeSolicitudes,
  getJefeSolicitud,
  resolverJefeSolicitud,
} from '../academic/jefe.service.js';
import { AppClientError } from '../middleware/errorHandler.js';

/**
 * Portal Jefe de Carrera (/api/v1/jefe/*).
 *
 * Todas las rutas: requireAuth (sesión + CSRF por Origin en mutaciones) → rol JEFE_CARRERA
 * → permiso específico → ámbito derivado de la sesión (resolveJefeCarreraIds).
 * El cliente nunca envía IDs de carrera, persona ni usuario: se toman de req.user.
 *
 * Nota de permisos: el catálogo no define `profesores.leer`; la consulta de profesores
 * adscritos se protege con `grupos.leer` porque su propósito es planear grupos.
 */
export const jefeRouter = Router();

const PHONE_REGEX = /^[0-9+\-()\s.]+$/;

const updatePerfilSchema = z
  .object({
    telefono: z
      .string({ error: 'El teléfono de contacto es obligatorio' })
      .trim()
      .min(7, 'El teléfono debe tener entre 7 y 30 caracteres')
      .max(30, 'El teléfono debe tener entre 7 y 30 caracteres')
      .regex(PHONE_REGEX, 'El teléfono contiene caracteres no válidos'),
  })
  .strict();

const gruposQuerySchema = z.object({
  periodoId: z.string().uuid().optional(),
});

function requireSessionIdentity(req: Request): { usuarioId: string; personaId: string } {
  const usuarioId = req.user?.usuarioId;
  const personaId = req.user?.personaId;
  if (!usuarioId || !personaId) {
    throw new AppClientError('No se encontró identidad autenticada completa en la sesión', 400);
  }
  return { usuarioId, personaId };
}

/** GET /api/v1/jefe/perfil — datos del jefe autenticado, sus carreras y el periodo activo. */
jefeRouter.get(
  '/jefe/perfil',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('perfil.leer.propio'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const carreraIds = resolveJefeCarreraIds(req.user);
      const { personaId } = requireSessionIdentity(req);
      res.status(200).json(await getJefePerfil(personaId, carreraIds));
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /api/v1/jefe/perfil — actualiza SOLO el teléfono de contacto.
 * `.strict()` rechaza cualquier otro campo (correo, nombre, carreraId...) con 400.
 */
jefeRouter.patch(
  '/jefe/perfil',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('perfil.actualizar.propio'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = updatePerfilSchema.safeParse(req.body);
      if (!parsed.success) {
        const issue = parsed.error.issues?.[0];
        const msg =
          issue?.code === 'unrecognized_keys'
            ? 'Solo se permite actualizar el teléfono de contacto'
            : issue?.message || 'Datos de perfil inválidos';
        throw new AppClientError(msg, 400);
      }

      const carreraIds = resolveJefeCarreraIds(req.user);
      const { usuarioId, personaId } = requireSessionIdentity(req);
      res.status(200).json(await updateJefeTelefono(usuarioId, personaId, parsed.data.telefono, carreraIds));
    } catch (error) {
      next(error);
    }
  }
);

/** GET /api/v1/jefe/resumen — métricas reales del dashboard dentro de su carrera. */
jefeRouter.get(
  '/jefe/resumen',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('grupos.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const carreraIds = resolveJefeCarreraIds(req.user);
      res.status(200).json(await getJefeResumen(carreraIds));
    } catch (error) {
      next(error);
    }
  }
);

/** GET /api/v1/jefe/grupos?periodoId=<uuid> — grupos de su carrera (por defecto, periodo activo). */
jefeRouter.get(
  '/jefe/grupos',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('grupos.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = gruposQuerySchema.safeParse({
        periodoId: typeof req.query?.periodoId === 'string' ? req.query.periodoId : undefined,
      });
      if (!parsed.success || (req.query?.periodoId !== undefined && typeof req.query.periodoId !== 'string')) {
        throw new AppClientError('ID de periodo inválido', 400);
      }

      const carreraIds = resolveJefeCarreraIds(req.user);
      res.status(200).json(await getJefeGrupos(carreraIds, parsed.data.periodoId));
    } catch (error) {
      next(error);
    }
  }
);

/** GET /api/v1/jefe/profesores — profesores adscritos a su carrera. */
jefeRouter.get(
  '/jefe/profesores',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('grupos.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const carreraIds = resolveJefeCarreraIds(req.user);
      res.status(200).json(await getJefeProfesores(carreraIds));
    } catch (error) {
      next(error);
    }
  }
);

/** GET /api/v1/jefe/catalogos — materias del plan de su carrera y periodos académicos. */
jefeRouter.get(
  '/jefe/catalogos',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('grupos.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const carreraIds = resolveJefeCarreraIds(req.user);
      res.status(200).json(await getJefeCatalogos(carreraIds));
    } catch (error) {
      next(error);
    }
  }
);

// ---------------------------------------------------------------------------
// Fase 3 — Solicitudes académicas (permiso solicitudes.resolver)
// ---------------------------------------------------------------------------
// El catálogo no define un permiso de lectura de solicitudes ajenas; leerlas es parte de
// resolverlas, por eso listar/ver/resolver exigen `solicitudes.resolver`.

const SOLICITUD_ESTADOS = ['PENDIENTE', 'EN_REVISION', 'APROBADA', 'RECHAZADA', 'CANCELADA'] as const;

const solicitudesQuerySchema = z.object({
  estado: z.enum(SOLICITUD_ESTADOS).optional(),
  tipo: z
    .string()
    .regex(/^[A-Z_]{2,50}$/)
    .optional(),
});

const solicitudIdSchema = z.string().uuid();

/**
 * Cuerpo del PATCH. `.strict()` evita asignación masiva: el cliente NO puede mandar
 * resueltaPorUsuarioId, resueltaEn, solicitanteUsuarioId, carreraId, etc.
 * CANCELADA y PENDIENTE no son destinos válidos para el jefe.
 */
const resolverSolicitudSchema = z
  .object({
    estado: z.enum(['EN_REVISION', 'APROBADA', 'RECHAZADA'], { error: 'Estado destino no permitido' }),
    notas: z
      .string()
      .trim()
      .max(1000, 'La nota no puede exceder 1000 caracteres')
      .refine((v) => !v.includes('\u0000'), 'La nota contiene caracteres no válidos')
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.estado === 'RECHAZADA' && (!data.notas || data.notas.length < 10)) {
      ctx.addIssue({
        code: 'custom',
        path: ['notas'],
        message: 'Para rechazar una solicitud indique el motivo (mínimo 10 caracteres)',
      });
    }
  });

function parseSolicitudId(raw: unknown): string {
  const parsed = solicitudIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppClientError('ID de solicitud inválido', 400);
  }
  return parsed.data;
}

/** GET /api/v1/jefe/solicitudes?estado=&tipo= — solicitudes de alumnos de su carrera. */
jefeRouter.get(
  '/jefe/solicitudes',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('solicitudes.resolver'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { estado, tipo } = req.query ?? {};
      // Un parámetro repetido (?estado=A&estado=B) llega como arreglo: se rechaza.
      if ((estado !== undefined && typeof estado !== 'string') || (tipo !== undefined && typeof tipo !== 'string')) {
        throw new AppClientError('Filtros de solicitudes inválidos', 400);
      }
      const parsed = solicitudesQuerySchema.safeParse({
        estado: estado || undefined,
        tipo: tipo || undefined,
      });
      if (!parsed.success) {
        throw new AppClientError('Filtros de solicitudes inválidos', 400);
      }

      const carreraIds = resolveJefeCarreraIds(req.user);
      res.status(200).json(await listJefeSolicitudes(carreraIds, parsed.data));
    } catch (error) {
      next(error);
    }
  }
);

/** GET /api/v1/jefe/solicitudes/:solicitudId — detalle + historial (403 si es de otra carrera). */
jefeRouter.get(
  '/jefe/solicitudes/:solicitudId',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('solicitudes.resolver'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const solicitudId = parseSolicitudId(req.params.solicitudId);
      const carreraIds = resolveJefeCarreraIds(req.user);
      res.status(200).json(await getJefeSolicitud(carreraIds, solicitudId));
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /api/v1/jefe/solicitudes/:solicitudId — { estado, notas? }.
 * Quién resuelve se toma de la sesión, nunca del cuerpo.
 */
jefeRouter.patch(
  '/jefe/solicitudes/:solicitudId',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('solicitudes.resolver'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const solicitudId = parseSolicitudId(req.params.solicitudId);

      const parsed = resolverSolicitudSchema.safeParse(req.body);
      if (!parsed.success) {
        const issue = parsed.error.issues?.[0];
        const msg =
          issue?.code === 'unrecognized_keys'
            ? 'Solo se permite enviar estado y notas'
            : issue?.message || 'Datos de resolución inválidos';
        throw new AppClientError(msg, 400);
      }

      const carreraIds = resolveJefeCarreraIds(req.user);
      const { usuarioId } = requireSessionIdentity(req);
      res.status(200).json(
        await resolverJefeSolicitud({
          usuarioId,
          carreraIds,
          solicitudId,
          estado: parsed.data.estado,
          notas: parsed.data.notas ? parsed.data.notas : null,
        })
      );
    } catch (error) {
      next(error);
    }
  }
);
