import { query } from '../config/database.js';
import { AppClientError } from '../middleware/errorHandler.js';
import type { AuthUserProfile } from '../auth/auth.service.js';

/**
 * Ámbito institucional del usuario autenticado para operaciones académicas.
 *
 * - global:   ADMINISTRADOR, sin restricción de carrera.
 * - carreras: JEFE_CARRERA, limitado a las carreras de sus asignaciones de rol
 *             (seguridad.usuarios_roles.carrera_id, obligatoria para este rol).
 *
 * El ámbito se deriva SIEMPRE de la sesión validada en el servidor (req.user),
 * nunca de IDs de carrera enviados por el frontend.
 */
export type CarreraScope =
  | { kind: 'global' }
  | { kind: 'carreras'; carreraIds: readonly string[] };

export function resolveCarreraScope(user: AuthUserProfile | undefined): CarreraScope {
  if (!user) {
    throw new AppClientError('No autenticado', 401);
  }

  const roles = user.roles ?? [];

  if (roles.some((r) => r.codigo === 'ADMINISTRADOR')) {
    return { kind: 'global' };
  }

  const carreraIds = roles
    .filter((r) => r.codigo === 'JEFE_CARRERA' && typeof r.carreraId === 'string' && r.carreraId)
    .map((r) => r.carreraId as string);

  if (carreraIds.length === 0) {
    throw new AppClientError('Acceso denegado: sin ámbito de carrera asignado', 403);
  }

  return { kind: 'carreras', carreraIds: Array.from(new Set(carreraIds)) };
}

/**
 * Carreras del portal Jefe de Carrera: solo las asignaciones JEFE_CARRERA de la sesión.
 * A diferencia de resolveCarreraScope, aquí no existe ámbito global: el portal muestra
 * únicamente la(s) carrera(s) que el usuario dirige, aunque además fuera ADMINISTRADOR.
 */
export function resolveJefeCarreraIds(user: AuthUserProfile | undefined): string[] {
  if (!user) {
    throw new AppClientError('No autenticado', 401);
  }

  const carreraIds = (user.roles ?? [])
    .filter((r) => r.codigo === 'JEFE_CARRERA' && typeof r.carreraId === 'string' && r.carreraId)
    .map((r) => r.carreraId as string);

  if (carreraIds.length === 0) {
    throw new AppClientError('Acceso denegado: sin ámbito de carrera asignado', 403);
  }

  return Array.from(new Set(carreraIds));
}

export function isCarreraInScope(scope: CarreraScope, carreraId: string): boolean {
  return scope.kind === 'global' || scope.carreraIds.includes(carreraId);
}

/**
 * Verifica que la materia del plan (academico.carreras_materias) exista y pertenezca al ámbito.
 * 404 si no existe; 403 si existe pero es de otra carrera.
 */
export async function assertCarreraMateriaInScope(
  scope: CarreraScope,
  carreraMateriaId: string
): Promise<void> {
  const result = await query<{ carrera_id: string }>(
    `SELECT carrera_id FROM academico.carreras_materias WHERE carrera_materia_id = $1`,
    [carreraMateriaId]
  );

  if (result.rows.length === 0) {
    throw new AppClientError('Materia del plan de estudios no encontrada', 404);
  }

  if (!isCarreraInScope(scope, result.rows[0].carrera_id)) {
    throw new AppClientError('Acceso denegado: la materia no pertenece a su carrera', 403);
  }
}

/**
 * Verifica que el grupo exista y pertenezca al ámbito.
 * academico.grupos.carrera_id lo asigna un trigger a partir del plan, por lo que es confiable.
 * 404 si no existe; 403 si existe pero es de otra carrera.
 */
export async function assertGrupoInScope(scope: CarreraScope, grupoId: string): Promise<void> {
  const result = await query<{ carrera_id: string }>(
    `SELECT carrera_id FROM academico.grupos WHERE grupo_id = $1`,
    [grupoId]
  );

  if (result.rows.length === 0) {
    throw new AppClientError('Grupo no encontrado', 404);
  }

  if (!isCarreraInScope(scope, result.rows[0].carrera_id)) {
    throw new AppClientError('Acceso denegado: el grupo no pertenece a su carrera', 403);
  }
}
