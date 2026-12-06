import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles, requirePermissions } from '../auth/auth.middleware.js';
import { resolveJefeCarreraIds } from '../academic/jefe.scope.js';
import {
  getJefeGrupoDetalle,
  asignarProfesorGrupo,
  revocarAsignacionProfesor,
  agregarSesionGrupo,
  editarSesionGrupo,
  crearMateriaPlan,
} from '../academic/jefe.gestion.service.js';
import { AppClientError } from '../middleware/errorHandler.js';

/**
 * Fase 4 — Gestión académica del Jefe de Carrera.
 *
 * Cadena en todas las rutas: requireAuth (sesión + CSRF por Origin en mutaciones)
 * → rol JEFE_CARRERA → permiso específico → ámbito de la sesión (resolveJefeCarreraIds).
 *
 * Permisos (catálogo existente):
 *   GET detalle de grupo ............ grupos.leer
 *   asignar / revocar profesor ...... grupos.actualizar
 *   agregar / editar sesión ......... horarios.administrar
 *   alta de materia del plan ........ materias.crear
 *
 * Crear/editar grupos (cupo, parciales, estado) sigue en POST/PATCH /grupos.
 *
 * No hay rutas DELETE de sesiones: la BD revoca DELETE a la aplicación en todas las tablas
 * (política del proyecto: nada se borra). Las sesiones se corrigen con PATCH y las asignaciones
 * se revocan (UPDATE de revocado_en), conservando el historial.
 */
export const jefeGestionRouter = Router();

const uuid = z.string().uuid();

function parseUuidParam(req: Request, name: string, label: string): string {
  const raw = req.params?.[name];
  const parsed = uuid.safeParse(Array.isArray(raw) ? raw[0] : raw);
  if (!parsed.success) {
    throw new AppClientError(`ID de ${label} inválido`, 400);
  }
  return parsed.data;
}

function requireUsuarioId(req: Request): string {
  const usuarioId = req.user?.usuarioId;
  if (!usuarioId) {
    throw new AppClientError('No se encontró identidad autenticada completa en la sesión', 400);
  }
  return usuarioId;
}

function zodMessage(issues: Array<{ code?: string; message?: string }> | undefined, fallback: string): string {
  const issue = issues?.[0];
  if (issue?.code === 'unrecognized_keys') return 'La solicitud contiene campos no permitidos';
  return issue?.message || fallback;
}

const HORA_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Ventana institucional de clases: 07:00 a 22:00. */
const HORA_MIN = '07:00';
const HORA_MAX = '22:00';

const asignarSchema = z
  .object({
    profesorId: z.string().uuid('ID de profesor inválido'),
  })
  .strict();

const sesionSchema = z
  .object({
    diaSemana: z
      .number({ error: 'El día es obligatorio' })
      .int('Día inválido')
      .min(1, 'El día debe estar entre 1 (lunes) y 6 (sábado)')
      .max(6, 'El día debe estar entre 1 (lunes) y 6 (sábado)'),
    horaInicio: z.string().regex(HORA_REGEX, 'Hora de inicio inválida (formato HH:MM)'),
    horaFin: z.string().regex(HORA_REGEX, 'Hora de fin inválida (formato HH:MM)'),
    aula: z
      .string()
      .trim()
      .max(50, 'El aula no puede exceder 50 caracteres')
      .regex(/^[\p{L}\p{N} .\-#/]*$/u, 'El aula contiene caracteres no válidos')
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.horaFin <= d.horaInicio) {
      ctx.addIssue({ code: 'custom', path: ['horaFin'], message: 'La hora de fin debe ser posterior a la de inicio' });
    }
    if (d.horaInicio < HORA_MIN || d.horaFin > HORA_MAX) {
      ctx.addIssue({
        code: 'custom',
        path: ['horaInicio'],
        message: `El horario debe estar dentro de ${HORA_MIN} a ${HORA_MAX}`,
      });
    }
  });

const materiaSchema = z
  .object({
    codigo: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9-]{1,29}$/, 'Código inválido: use de 2 a 30 letras, números o guiones (ej. GE-502)'),
    nombre: z
      .string()
      .trim()
      .min(3, 'El nombre debe tener al menos 3 caracteres')
      .max(200)
      .refine((v) => !v.includes('\u0000'), 'El nombre contiene caracteres no válidos'),
    descripcion: z
      .string()
      .trim()
      .max(1000)
      .refine((v) => !v.includes('\u0000'), 'La descripción contiene caracteres no válidos')
      .optional(),
    creditos: z.number().int('Créditos inválidos').min(1, 'Mínimo 1 crédito').max(20, 'Máximo 20 créditos'),
    semestre: z.number().int('Semestre inválido').min(1, 'Semestre entre 1 y 12').max(12, 'Semestre entre 1 y 12').nullable().optional(),
    esObligatoria: z.boolean().optional(),
    /** Solo se acepta si pertenece al ámbito de la sesión (se valida en el servicio). */
    carreraId: z.string().uuid('ID de carrera inválido').optional(),
  })
  .strict();

/** GET /api/v1/jefe/grupos/:grupoId — detalle: materia, periodo, sesiones, profesor titular e historial. */
jefeGestionRouter.get(
  '/jefe/grupos/:grupoId',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('grupos.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grupoId = parseUuidParam(req, 'grupoId', 'grupo');
      const carreraIds = resolveJefeCarreraIds(req.user);
      res.status(200).json(await getJefeGrupoDetalle(carreraIds, grupoId));
    } catch (error) {
      next(error);
    }
  }
);

/** POST /api/v1/jefe/grupos/:grupoId/profesor — asigna el profesor titular { profesorId }. */
jefeGestionRouter.post(
  '/jefe/grupos/:grupoId/profesor',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('grupos.actualizar'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grupoId = parseUuidParam(req, 'grupoId', 'grupo');
      const parsed = asignarSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppClientError(zodMessage(parsed.error.issues, 'Datos de asignación inválidos'), 400);
      }
      const carreraIds = resolveJefeCarreraIds(req.user);
      const usuarioId = requireUsuarioId(req);
      res.status(201).json(
        await asignarProfesorGrupo({ usuarioId, carreraIds, grupoId, profesorId: parsed.data.profesorId })
      );
    } catch (error) {
      next(error);
    }
  }
);

/** DELETE /api/v1/jefe/grupos/:grupoId/profesor/:asignacionId — revoca (no borra: queda historial). */
jefeGestionRouter.delete(
  '/jefe/grupos/:grupoId/profesor/:asignacionId',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('grupos.actualizar'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grupoId = parseUuidParam(req, 'grupoId', 'grupo');
      const asignacionId = parseUuidParam(req, 'asignacionId', 'asignación');
      const carreraIds = resolveJefeCarreraIds(req.user);
      const usuarioId = requireUsuarioId(req);
      res.status(200).json(await revocarAsignacionProfesor({ usuarioId, carreraIds, grupoId, asignacionId }));
    } catch (error) {
      next(error);
    }
  }
);

/** POST /api/v1/jefe/grupos/:grupoId/sesiones — agrega una sesión semanal { diaSemana, horaInicio, horaFin, aula? }. */
jefeGestionRouter.post(
  '/jefe/grupos/:grupoId/sesiones',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('horarios.administrar'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grupoId = parseUuidParam(req, 'grupoId', 'grupo');
      const parsed = sesionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppClientError(zodMessage(parsed.error.issues, 'Datos de horario inválidos'), 400);
      }
      const carreraIds = resolveJefeCarreraIds(req.user);
      const usuarioId = requireUsuarioId(req);
      res.status(201).json(
        await agregarSesionGrupo({
          usuarioId,
          carreraIds,
          grupoId,
          diaSemana: parsed.data.diaSemana,
          horaInicio: parsed.data.horaInicio,
          horaFin: parsed.data.horaFin,
          aula: parsed.data.aula ?? null,
        })
      );
    } catch (error) {
      next(error);
    }
  }
);

/** PATCH /api/v1/jefe/grupos/:grupoId/sesiones/:sesionId — corrige día, horas y aula de una sesión. */
jefeGestionRouter.patch(
  '/jefe/grupos/:grupoId/sesiones/:sesionId',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('horarios.administrar'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grupoId = parseUuidParam(req, 'grupoId', 'grupo');
      const sesionId = parseUuidParam(req, 'sesionId', 'sesión');
      const parsed = sesionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppClientError(zodMessage(parsed.error.issues, 'Datos de horario inválidos'), 400);
      }
      const carreraIds = resolveJefeCarreraIds(req.user);
      const usuarioId = requireUsuarioId(req);
      res.status(200).json(
        await editarSesionGrupo({
          usuarioId,
          carreraIds,
          grupoId,
          sesionId,
          diaSemana: parsed.data.diaSemana,
          horaInicio: parsed.data.horaInicio,
          horaFin: parsed.data.horaFin,
          aula: parsed.data.aula ?? null,
        })
      );
    } catch (error) {
      next(error);
    }
  }
);

/** POST /api/v1/jefe/materias — alta de materia en el plan de estudios de su carrera. */
jefeGestionRouter.post(
  '/jefe/materias',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('materias.crear'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = materiaSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppClientError(zodMessage(parsed.error.issues, 'Datos de materia inválidos'), 400);
      }
      const carreraIds = resolveJefeCarreraIds(req.user);
      const usuarioId = requireUsuarioId(req);
      const d = parsed.data;
      res.status(201).json(
        await crearMateriaPlan({
          usuarioId,
          carreraIds,
          carreraId: d.carreraId,
          codigo: d.codigo,
          nombre: d.nombre,
          descripcion: d.descripcion ? d.descripcion : null,
          creditos: d.creditos,
          semestre: d.semestre ?? null,
          esObligatoria: d.esObligatoria ?? true,
        })
      );
    } catch (error) {
      next(error);
    }
  }
);
