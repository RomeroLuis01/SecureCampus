import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles, requirePermissions } from '../auth/auth.middleware.js';
import {
  createAcademicGroup,
  updateAcademicGroup,
  getAcademicGroupById,
} from '../academic/group.service.js';
import {
  resolveCarreraScope,
  assertCarreraMateriaInScope,
  assertGrupoInScope,
} from '../academic/jefe.scope.js';
import { AppClientError } from '../middleware/errorHandler.js';

export const groupRouter = Router();

const createGroupSchema = z.object({
  carreraMateriaId: z.string().uuid('ID de plan de materia inválido'),
  periodoAcademicoId: z.string().uuid('ID de periodo académico inválido'),
  claveGrupo: z.string().trim().min(1, 'La clave de grupo es obligatoria').max(30),
  cupoMaximo: z.number().int().positive('El cupo debe ser positivo').optional().nullable(),
  numeroParciales: z
    .number()
    .int('El número de parciales debe ser un entero')
    .min(1, 'El mínimo institucional es 1 parcial')
    .max(6, 'El máximo institucional es 6 parciales'),
})
  // .strict(): un campo no previsto (carreraId, estado, profesorId…) se rechaza con 400 en vez de
  // ignorarse en silencio. La carrera siempre sale del plan de estudios y de la sesión.
  .strict();

const updateGroupSchema = z.object({
  cupoMaximo: z.number().int().positive('El cupo debe ser positivo').optional().nullable(),
  numeroParciales: z
    .number()
    .int('El número de parciales debe ser un entero')
    .min(1, 'El mínimo institucional es 1 parcial')
    .max(6, 'El máximo institucional es 6 parciales')
    .optional(),
  estado: z.enum(['PLANEADO', 'ABIERTO', 'CERRADO', 'CANCELADO'], { error: 'Estado de grupo inválido' }).optional(),
})
  .strict()
  .refine((d) => d.cupoMaximo !== undefined || d.numeroParciales !== undefined || d.estado !== undefined, {
    message: 'Indique al menos un dato a modificar (cupo, parciales o estado)',
  });

/** Mensaje público a partir del primer error de zod (sin reenviar el error crudo). */
function zodMessage(issues: Array<{ code?: string; message?: string }> | undefined, fallback: string): string {
  const issue = issues?.[0];
  if (issue?.code === 'unrecognized_keys') return 'La solicitud contiene campos no permitidos';
  return issue?.message || fallback;
}

const grupoIdSchema = z.string().uuid();

/**
 * Lee y valida :grupoId. Un ID mal formado responde 400 en lugar de llegar a PostgreSQL
 * (que respondería con un error de tipo uuid y terminaría en 500).
 */
function parseGrupoId(req: Request): string {
  const raw = Array.isArray(req.params.grupoId) ? req.params.grupoId[0] : req.params.grupoId;
  const parsed = grupoIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppClientError('ID de grupo inválido', 400);
  }
  return parsed.data;
}

/**
 * POST /api/v1/grupos
 * Creates and opens a new academic group with its configured number of partials.
 * Protected by requireAuth, roles JEFE_CARRERA/ADMINISTRADOR, permission grupos.crear,
 * and career scope: a JEFE_CARRERA may only create groups for subjects of their own career.
 */
groupRouter.post(
  '/grupos',
  requireAuth,
  requireRoles('JEFE_CARRERA', 'ADMINISTRADOR'),
  requirePermissions('grupos.crear'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = createGroupSchema.safeParse(req.body);
      if (!parsed.success) {
        const msg = zodMessage(parsed.error.issues, 'Datos de grupo inválidos');
        throw new AppClientError(msg, 400);
      }

      const scope = resolveCarreraScope(req.user);
      await assertCarreraMateriaInScope(scope, parsed.data.carreraMateriaId);

      const group = await createAcademicGroup(parsed.data);
      res.status(201).json(group);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/grupos/:grupoId
 * Retrieves group details and partials configuration.
 * Protected by requireAuth, roles JEFE_CARRERA/ADMINISTRADOR, permission grupos.leer and career scope.
 * (Professors use GET /profesor/grupos, which is restricted to their own assignments.)
 */
groupRouter.get(
  '/grupos/:grupoId',
  requireAuth,
  requireRoles('JEFE_CARRERA', 'ADMINISTRADOR'),
  requirePermissions('grupos.leer'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grupoId = parseGrupoId(req);

      const scope = resolveCarreraScope(req.user);
      await assertGrupoInScope(scope, grupoId);

      const group = await getAcademicGroupById(grupoId);
      res.status(200).json(group);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /api/v1/grupos/:grupoId
 * Updates group parameters (cupo, numeroParciales or estado).
 * Business rules (service): cupo >= inscritos, valid estado transitions, no edits on CERRADO/CANCELADO.
 * Protected by requireAuth, roles JEFE_CARRERA/ADMINISTRADOR, permission grupos.actualizar and career scope.
 */
groupRouter.patch(
  '/grupos/:grupoId',
  requireAuth,
  requireRoles('JEFE_CARRERA', 'ADMINISTRADOR'),
  requirePermissions('grupos.actualizar'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grupoId = parseGrupoId(req);

      const parsed = updateGroupSchema.safeParse(req.body);
      if (!parsed.success) {
        const msg = zodMessage(parsed.error.issues, 'Datos de actualización inválidos');
        throw new AppClientError(msg, 400);
      }

      const scope = resolveCarreraScope(req.user);
      await assertGrupoInScope(scope, grupoId);

      const updated = await updateAcademicGroup({
        grupoId,
        ...parsed.data,
      });

      res.status(200).json(updated);
    } catch (error) {
      next(error);
    }
  }
);
