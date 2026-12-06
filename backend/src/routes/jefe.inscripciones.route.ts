import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles, requirePermissions } from '../auth/auth.middleware.js';
import { resolveJefeCarreraIds } from '../academic/jefe.scope.js';
import {
  listJefeAlumnos,
  getJefeAlumno,
  getJefeInscripcionesGrupo,
  inscribirAlumnoGrupo,
  retirarAlumnoGrupo,
} from '../academic/jefe.inscripciones.service.js';
import { AppClientError } from '../middleware/errorHandler.js';

/**
 * Fase 5 — Alumnos e inscripciones del Jefe de Carrera.
 *
 * Cadena en todas las rutas: requireAuth (sesión + CSRF por Origin en mutaciones)
 * → rol JEFE_CARRERA → permiso específico → ámbito de la sesión (resolveJefeCarreraIds).
 *
 * Permisos (catálogo existente; no hay permiso de lectura de alumnos, se usa el de consulta
 * académica del jefe, igual que /jefe/profesores):
 *   consultar alumnos / inscripciones ... grupos.leer
 *   inscribir alumno en grupo ........... inscripciones.crear
 *   retirar alumno de grupo ............. inscripciones.eliminar  (UPDATE a CANCELADA, no DELETE)
 */
export const jefeInscripcionesRouter = Router();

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

const alumnosQuerySchema = z
  .object({
    // El byte nulo lo rechaza PostgreSQL con 500; se corta aquí con 400 (hallazgo de OWASP ZAP).
    q: z
      .string()
      .trim()
      .max(100, 'La búsqueda no puede exceder 100 caracteres')
      .refine((v) => !v.includes('\u0000'), 'La búsqueda contiene caracteres no válidos')
      .optional(),
    estado: z.enum(['ACTIVO', 'INACTIVO', 'EGRESADO', 'BAJA'], { error: 'Estado de alumno inválido' }).optional(),
  })
  .strict();

const inscribirSchema = z
  .object({
    alumnoId: z.string().uuid('ID de alumno inválido'),
  })
  .strict();

/** GET /api/v1/jefe/alumnos?q=&estado= — alumnos con carrera vigente en su ámbito. */
jefeInscripcionesRouter.get(
  '/jefe/alumnos',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('grupos.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = alumnosQuerySchema.safeParse(req.query ?? {});
      if (!parsed.success) {
        throw new AppClientError(zodMessage(parsed.error.issues, 'Filtros inválidos'), 400);
      }
      const carreraIds = resolveJefeCarreraIds(req.user);
      res.status(200).json(await listJefeAlumnos(carreraIds, parsed.data));
    } catch (error) {
      next(error);
    }
  }
);

/** GET /api/v1/jefe/alumnos/:alumnoId — datos del alumno, inscripciones e historial (404 si no es de su carrera). */
jefeInscripcionesRouter.get(
  '/jefe/alumnos/:alumnoId',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('grupos.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const alumnoId = parseUuidParam(req, 'alumnoId', 'alumno');
      const carreraIds = resolveJefeCarreraIds(req.user);
      res.status(200).json(await getJefeAlumno(carreraIds, alumnoId));
    } catch (error) {
      next(error);
    }
  }
);

/** GET /api/v1/jefe/grupos/:grupoId/inscripciones — lista de inscritos del grupo (403 si es de otra carrera). */
jefeInscripcionesRouter.get(
  '/jefe/grupos/:grupoId/inscripciones',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('grupos.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grupoId = parseUuidParam(req, 'grupoId', 'grupo');
      const carreraIds = resolveJefeCarreraIds(req.user);
      res.status(200).json(await getJefeInscripcionesGrupo(carreraIds, grupoId));
    } catch (error) {
      next(error);
    }
  }
);

/** POST /api/v1/jefe/grupos/:grupoId/inscripciones — inscribe { alumnoId } validando duplicidad, cupo, periodo y choques. */
jefeInscripcionesRouter.post(
  '/jefe/grupos/:grupoId/inscripciones',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('inscripciones.crear'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grupoId = parseUuidParam(req, 'grupoId', 'grupo');
      const parsed = inscribirSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppClientError(zodMessage(parsed.error.issues, 'Datos de inscripción inválidos'), 400);
      }
      const carreraIds = resolveJefeCarreraIds(req.user);
      const usuarioId = requireUsuarioId(req);
      res.status(201).json(
        await inscribirAlumnoGrupo({ usuarioId, carreraIds, grupoId, alumnoId: parsed.data.alumnoId })
      );
    } catch (error) {
      next(error);
    }
  }
);

/** DELETE /api/v1/jefe/grupos/:grupoId/inscripciones/:inscripcionId — retira (pasa a CANCELADA; queda historial). */
jefeInscripcionesRouter.delete(
  '/jefe/grupos/:grupoId/inscripciones/:inscripcionId',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('inscripciones.eliminar'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grupoId = parseUuidParam(req, 'grupoId', 'grupo');
      const inscripcionId = parseUuidParam(req, 'inscripcionId', 'inscripción');
      const carreraIds = resolveJefeCarreraIds(req.user);
      const usuarioId = requireUsuarioId(req);
      res.status(200).json(await retirarAlumnoGrupo({ usuarioId, carreraIds, grupoId, inscripcionId }));
    } catch (error) {
      next(error);
    }
  }
);
