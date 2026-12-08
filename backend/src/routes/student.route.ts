import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles, requirePermissions } from '../auth/auth.middleware.js';
import {
  getStudentDashboardByPersonaId,
  getStudentGradesByPersonaId,
  getStudentProfile,
  updateStudentProfile,
} from '../academic/student.service.js';
import { AppClientError } from '../middleware/errorHandler.js';

export const studentRouter = Router();

const updateStudentProfileSchema = z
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
 * GET /api/v1/estudiante/perfil
 * Perfil personal y académico del estudiante autenticado.
 */
studentRouter.get(
  '/estudiante/perfil',
  requireAuth,
  requireRoles('ALUMNO'),
  requirePermissions('perfil.leer.propio'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const personaId = req.user?.personaId;
      if (!personaId) {
        throw new AppClientError('No se encontró identidad de persona asociada a la sesión', 400);
      }

      const profile = await getStudentProfile(personaId);
      res.status(200).json(profile);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /api/v1/estudiante/perfil
 * Actualiza únicamente el teléfono de contacto del estudiante autenticado.
 */
studentRouter.patch(
  '/estudiante/perfil',
  requireAuth,
  requireRoles('ALUMNO'),
  requirePermissions('perfil.actualizar.propio'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const usuarioId = req.user?.usuarioId;
      const personaId = req.user?.personaId;
      if (!usuarioId || !personaId) {
        throw new AppClientError('No se encontró identidad de estudiante en la sesión', 400);
      }

      const parsed = updateStudentProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        const msg = parsed.error.issues?.[0]?.message || 'Datos de perfil inválidos o campos no permitidos';
        throw new AppClientError(msg, 400);
      }

      const updatedProfile = await updateStudentProfile(usuarioId, personaId, parsed.data);
      res.status(200).json(updatedProfile);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/estudiante/dashboard
 * Resumen del periodo activo, materias inscritas, horarios y datos académicos reales.
 */
studentRouter.get(
  '/estudiante/dashboard',
  requireAuth,
  requireRoles('ALUMNO'),
  requirePermissions('perfil.leer.propio'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const personaId = req.user?.personaId;
      if (!personaId) {
        throw new AppClientError('No se encontró identidad de persona asociada a la sesión', 400);
      }

      const dashboard = await getStudentDashboardByPersonaId(personaId);
      res.status(200).json(dashboard);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/estudiante/calificaciones
 * Calificaciones por periodo y parcial del estudiante autenticado.
 */
studentRouter.get(
  '/estudiante/calificaciones',
  requireAuth,
  requireRoles('ALUMNO'),
  requirePermissions('calificaciones.leer.propias'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const personaId = req.user?.personaId;
      if (!personaId) {
        throw new AppClientError('No se encontró identidad de persona asociada a la sesión', 400);
      }

      const gradesData = await getStudentGradesByPersonaId(personaId);
      res.status(200).json(gradesData);
    } catch (error) {
      next(error);
    }
  }
);