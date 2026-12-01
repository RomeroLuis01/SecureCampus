import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles, requirePermissions } from '../auth/auth.middleware.js';
import {
  getTeacherAssignedGroups,
  getTeacherGroupStudents,
  getTeacherProfile,
  updateTeacherProfile,
} from '../academic/teacher.service.js';
import { AppClientError } from '../middleware/errorHandler.js';

export const teacherRouter = Router();

const uuidParamSchema = z.string().uuid('ID de grupo inválido');

const updateTeacherProfileSchema = z
  .object({
    telefono: z
      .string({ error: 'El teléfono de contacto es obligatorio' })
      .trim()
      .min(7, 'El teléfono debe tener al menos 7 caracteres')
      .max(30, 'El teléfono no puede exceder 30 caracteres')
      .regex(/^[0-9+\-()\s.]+$/, 'El teléfono contiene caracteres no válidos'),
  })
  .strict();

/**
 * GET /api/v1/profesor/grupos
 * Returns academic groups, subjects, schedules, and occupancy assigned to the authenticated professor.
 * Protected by requireAuth, PROFESOR role, and grupos.leer permission.
 * Professor identity is derived exclusively from req.user.personaId.
 */
teacherRouter.get(
  '/profesor/grupos',
  requireAuth,
  requireRoles('PROFESOR'),
  requirePermissions('grupos.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const personaId = req.user?.personaId;
      if (!personaId) {
        throw new AppClientError('No se encontró identidad de profesor en la sesión', 400);
      }

      const groups = await getTeacherAssignedGroups(personaId);
      res.status(200).json(groups);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/profesor/grupos/:grupoId/alumnos
 * Returns enrolled students for an academic group assigned to the authenticated professor.
 * Protected by requireAuth, PROFESOR role, and listas.leer.asignadas permission.
 */
teacherRouter.get(
  '/profesor/grupos/:grupoId/alumnos',
  requireAuth,
  requireRoles('PROFESOR'),
  requirePermissions('listas.leer.asignadas'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawGrupoId = Array.isArray(req.params.grupoId) ? req.params.grupoId[0] : req.params.grupoId;
      const parsedGrupoId = uuidParamSchema.safeParse(rawGrupoId);
      if (!parsedGrupoId.success) {
        throw new AppClientError('ID de grupo inválido', 400);
      }

      const personaId = req.user?.personaId;
      if (!personaId) {
        throw new AppClientError('No se encontró identidad de profesor en la sesión', 400);
      }

      const roster = await getTeacherGroupStudents(parsedGrupoId.data, personaId);
      res.status(200).json(roster);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/profesor/perfil
 * Returns the authenticated professor's institutional profile and active career affiliations.
 * Protected by requireAuth, PROFESOR role, and perfil.leer.propio permission.
 */
teacherRouter.get(
  '/profesor/perfil',
  requireAuth,
  requireRoles('PROFESOR'),
  requirePermissions('perfil.leer.propio'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const personaId = req.user?.personaId;
      if (!personaId) {
        throw new AppClientError('No se encontró identidad de profesor en la sesión', 400);
      }

      const profile = await getTeacherProfile(personaId);
      res.status(200).json(profile);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /api/v1/profesor/perfil
 * Updates allowed contact details (exclusively telefono) for the authenticated professor.
 * Protected by requireAuth (including CSRF), PROFESOR role, and perfil.actualizar.propio permission.
 */
teacherRouter.patch(
  '/profesor/perfil',
  requireAuth,
  requireRoles('PROFESOR'),
  requirePermissions('perfil.actualizar.propio'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const usuarioId = req.user?.usuarioId;
      const personaId = req.user?.personaId;
      if (!usuarioId || !personaId) {
        throw new AppClientError('No se encontró identidad de profesor en la sesión', 400);
      }

      const parsed = updateTeacherProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        const msg = parsed.error.issues?.[0]?.message || 'Datos de perfil inválidos o campos no permitidos';
        throw new AppClientError(msg, 400);
      }

      const updatedProfile = await updateTeacherProfile(usuarioId, personaId, parsed.data);
      res.status(200).json(updatedProfile);
    } catch (error) {
      next(error);
    }
  }
);
