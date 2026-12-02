import { query, withUserTransaction } from '../config/database.js';
import type { TransactionClient } from '../db/index.js';
import { AppClientError } from '../middleware/errorHandler.js';

/**
 * Fase 5 — Alumnos e inscripciones del Jefe de Carrera.
 *
 * - `carreraIds` siempre viene de la sesión (resolveJefeCarreraIds), nunca del cliente.
 * - Un alumno "pertenece" al jefe si su carrera VIGENTE (alumnos_carreras.fecha_fin IS NULL)
 *   está en su ámbito. Si no, se responde 404 (no se revela si el alumno existe en otra carrera).
 * - Un grupo fuera del ámbito responde 403 (mismo criterio que /grupos y la Fase 4).
 * - Inscribir y retirar corren en withUserTransaction(usuarioId): el trigger de historial registra
 *   quién hizo el cambio (seguridad.fn_usuario_actual) y se bloquean grupo y alumno (FOR UPDATE)
 *   para que dos operaciones simultáneas no rebasen el cupo ni generen choques.
 * - La BD ya impide: inscripción duplicada (materia+periodo), grupo no ABIERTO, cupo lleno, alumno
 *   no ACTIVO o de otra carrera y transiciones inválidas. El servidor lo valida ANTES para dar un
 *   mensaje claro, y además aplica dos reglas que la BD no tiene: periodo abierto y choque de horario
 *   del alumno.
 * - Retirar = UPDATE a CANCELADA (la BD no permite DELETE a la aplicación); queda en el historial.
 */

export type InscripcionEstado = 'INSCRITO' | 'COMPLETADA' | 'CANCELADA';

const DIAS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const MAX_RESULTADOS_ALUMNOS = 200;

export interface JefeAlumnoItem {
  alumnoId: string;
  matricula: string;
  nombreCompleto: string;
  correo: string;
  estado: string;
  carreraCodigo: string;
  /** Inscripciones en estado INSCRITO (cursando). */
  inscripcionesVigentes: number;
}

export interface JefeHistorialInscripcion {
  estadoAnterior: InscripcionEstado | null;
  estadoNuevo: InscripcionEstado;
  cambiadoEn: string;
  cambiadoPor: string | null;
  motivo: string | null;
}

export interface JefeInscripcionAlumno {
  inscripcionId: string;
  estado: InscripcionEstado;
  inscritoEn: string;
  completadoEn: string | null;
  canceladoEn: string | null;
  grupo: { grupoId: string; claveGrupo: string; estado: string };
  materia: { codigo: string; nombre: string; creditos: number };
  periodo: { periodoAcademicoId: string; codigo: string; estado: string };
  historial: JefeHistorialInscripcion[];
}

export interface JefeAlumnoDetalle extends JefeAlumnoItem {
  carreraNombre: string;
  fechaIngreso: string | null;
  inscripciones: JefeInscripcionAlumno[];
}

export interface JefeInscritoGrupo {
  inscripcionId: string;
  alumnoId: string;
  matricula: string;
  nombreCompleto: string;
  estado: InscripcionEstado;
  inscritoEn: string;
  canceladoEn: string | null;
}

export interface JefeInscripcionesGrupo {
  grupoId: string;
  claveGrupo: string;
  estado: string;
  cupoMaximo: number | null;
  /** Inscripciones que ocupan lugar (INSCRITO + COMPLETADA). */
  ocupados: number;
  inscripciones: JefeInscritoGrupo[];
}

function assertCarreraIds(carreraIds: readonly string[]): void {
  if (!Array.isArray(carreraIds) || carreraIds.length === 0) {
    throw new AppClientError('Acceso denegado: no tiene una carrera asignada', 403);
  }
}

const PG_CONFLICT_CODES = new Set(['23000', '23505', '23514', '23P01', '23503']);

/** Traduce violaciones de integridad de la BD a 409 sin exponer nombres internos. */
function rethrowAsConflict(error: unknown, message: string): never {
  const code = (error as { code?: unknown })?.code;
  if (code === '23505') {
    throw new AppClientError('El alumno ya está inscrito en esta materia en el periodo', 409);
  }
  if (typeof code === 'string' && PG_CONFLICT_CODES.has(code)) {
    throw new AppClientError(message, 409);
  }
  throw error;
}

function toIso(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function toInt(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Escapa los comodines de LIKE para que la búsqueda sea literal. */
export function escapeLike(texto: string): string {
  return texto.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// ---------------------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------------------

type AlumnoRow = {
  alumno_id: string;
  matricula: string;
  nombre_completo: string;
  correo: string;
  estado: string;
  carrera_codigo: string;
  inscripciones_vigentes: string | number;
};

function mapAlumno(r: AlumnoRow): JefeAlumnoItem {
  return {
    alumnoId: r.alumno_id,
    matricula: r.matricula,
    nombreCompleto: r.nombre_completo,
    correo: r.correo,
    estado: r.estado,
    carreraCodigo: r.carrera_codigo,
    inscripcionesVigentes: toInt(r.inscripciones_vigentes),
  };
}

const ALUMNO_SELECT = `
  SELECT a.alumno_id, a.matricula, p.nombre_completo, p.correo, a.estado, c.codigo AS carrera_codigo,
         (SELECT count(*) FROM academico.inscripciones i
           WHERE i.alumno_id = a.alumno_id AND i.estado = 'INSCRITO') AS inscripciones_vigentes`;

/** Alumnos con carrera vigente dentro del ámbito. Búsqueda opcional por matrícula, nombre o correo. */
export async function listJefeAlumnos(
  carreraIds: readonly string[],
  filtros: { q?: string; estado?: string } = {}
): Promise<JefeAlumnoItem[]> {
  assertCarreraIds(carreraIds);
  const q = filtros.q?.trim() ? `%${escapeLike(filtros.q.trim())}%` : null;
  const res = await query<AlumnoRow>(
    `${ALUMNO_SELECT}
       FROM academico.alumnos a
       JOIN nucleo.personas p ON p.persona_id = a.persona_id
       JOIN academico.alumnos_carreras ac ON ac.alumno_id = a.alumno_id AND ac.fecha_fin IS NULL
       JOIN nucleo.carreras c ON c.carrera_id = ac.carrera_id
      WHERE ac.carrera_id = ANY($1::uuid[])
        AND ($2::text IS NULL OR a.matricula ILIKE $2 OR p.nombre_completo ILIKE $2 OR p.correo ILIKE $2)
        AND ($3::text IS NULL OR a.estado = $3)
      ORDER BY p.nombre_completo
      LIMIT ${MAX_RESULTADOS_ALUMNOS}`,
    [carreraIds, q, filtros.estado ?? null]
  );
  return res.rows.map(mapAlumno);
}

export async function getJefeAlumno(carreraIds: readonly string[], alumnoId: string): Promise<JefeAlumnoDetalle> {
  assertCarreraIds(carreraIds);
  const alumnoRes = await query<AlumnoRow & { carrera_nombre: string; fecha_ingreso: unknown }>(
    `${ALUMNO_SELECT}, c.nombre AS carrera_nombre, a.fecha_ingreso
       FROM academico.alumnos a
       JOIN nucleo.personas p ON p.persona_id = a.persona_id
       JOIN academico.alumnos_carreras ac ON ac.alumno_id = a.alumno_id AND ac.fecha_fin IS NULL
       JOIN nucleo.carreras c ON c.carrera_id = ac.carrera_id
      WHERE a.alumno_id = $1 AND ac.carrera_id = ANY($2::uuid[])`,
    [alumnoId, carreraIds]
  );
  const a = alumnoRes.rows[0];
  if (!a) {
    // Mismo mensaje si no existe o si es de otra carrera: no se revela su existencia.
    throw new AppClientError('Alumno no encontrado en su carrera', 404);
  }

  const inscRes = await query<{
    inscripcion_id: string;
    estado: InscripcionEstado;
    inscrito_en: unknown;
    completado_en: unknown;
    cancelado_en: unknown;
    grupo_id: string;
    clave_grupo: string;
    grupo_estado: string;
    materia_codigo: string;
    materia_nombre: string;
    creditos: number;
    periodo_academico_id: string;
    periodo_codigo: string;
    periodo_estado: string;
  }>(
    `SELECT i.inscripcion_id, i.estado, i.inscrito_en, i.completado_en, i.cancelado_en,
            g.grupo_id, g.clave_grupo, g.estado AS grupo_estado,
            m.codigo AS materia_codigo, m.nombre AS materia_nombre, m.creditos,
            pa.periodo_academico_id, pa.codigo AS periodo_codigo, pa.estado AS periodo_estado
       FROM academico.inscripciones i
       JOIN academico.grupos g ON g.grupo_id = i.grupo_id
       JOIN academico.carreras_materias cm ON cm.carrera_materia_id = i.carrera_materia_id
       JOIN academico.materias m ON m.materia_id = cm.materia_id
       JOIN academico.periodos_academicos pa ON pa.periodo_academico_id = i.periodo_academico_id
      WHERE i.alumno_id = $1 AND i.carrera_id = ANY($2::uuid[])
      ORDER BY pa.fecha_inicio DESC, m.nombre`,
    [alumnoId, carreraIds]
  );

  const ids = inscRes.rows.map((r) => r.inscripcion_id);
  const histRes = ids.length
    ? await query<{
        inscripcion_id: string;
        estado_anterior: InscripcionEstado | null;
        estado_nuevo: InscripcionEstado;
        cambiado_en: unknown;
        cambiado_por: string | null;
        motivo: string | null;
      }>(
        `SELECT h.inscripcion_id, h.estado_anterior, h.estado_nuevo, h.cambiado_en, h.motivo,
                pe.nombre_completo AS cambiado_por
           FROM academico.historial_estado_inscripcion h
           LEFT JOIN seguridad.usuarios u ON u.usuario_id = h.cambiado_por_usuario_id
           LEFT JOIN nucleo.personas pe ON pe.persona_id = u.persona_id
          WHERE h.inscripcion_id = ANY($1::uuid[])
          ORDER BY h.cambiado_en ASC`,
        [ids]
      )
    : { rows: [] };

  const historial = new Map<string, JefeHistorialInscripcion[]>();
  for (const h of histRes.rows) {
    const lista = historial.get(h.inscripcion_id) ?? [];
    lista.push({
      estadoAnterior: h.estado_anterior,
      estadoNuevo: h.estado_nuevo,
      cambiadoEn: toIso(h.cambiado_en) ?? '',
      cambiadoPor: h.cambiado_por,
      motivo: h.motivo,
    });
    historial.set(h.inscripcion_id, lista);
  }

  return {
    ...mapAlumno(a),
    carreraNombre: a.carrera_nombre,
    fechaIngreso: toIso(a.fecha_ingreso),
    inscripciones: inscRes.rows.map((r) => ({
      inscripcionId: r.inscripcion_id,
      estado: r.estado,
      inscritoEn: toIso(r.inscrito_en) ?? '',
      completadoEn: toIso(r.completado_en),
      canceladoEn: toIso(r.cancelado_en),
      grupo: { grupoId: r.grupo_id, claveGrupo: r.clave_grupo, estado: r.grupo_estado },
      materia: { codigo: r.materia_codigo, nombre: r.materia_nombre, creditos: toInt(r.creditos) },
      periodo: { periodoAcademicoId: r.periodo_academico_id, codigo: r.periodo_codigo, estado: r.periodo_estado },
      historial: historial.get(r.inscripcion_id) ?? [],
    })),
  };
}

/** Inscripciones de un grupo de su carrera (todas, incluidas las canceladas). */
export async function getJefeInscripcionesGrupo(
  carreraIds: readonly string[],
  grupoId: string
): Promise<JefeInscripcionesGrupo> {
  assertCarreraIds(carreraIds);
  const gRes = await query<{
    grupo_id: string;
    clave_grupo: string;
    estado: string;
    cupo_maximo: number | null;
    en_ambito: boolean;
  }>(
    `SELECT g.grupo_id, g.clave_grupo, g.estado, g.cupo_maximo, (g.carrera_id = ANY($1::uuid[])) AS en_ambito
       FROM academico.grupos g WHERE g.grupo_id = $2`,
    [carreraIds, grupoId]
  );
  const g = gRes.rows[0];
  if (!g) throw new AppClientError('Grupo no encontrado', 404);
  if (!g.en_ambito) throw new AppClientError('Acceso denegado: el grupo no pertenece a su carrera', 403);

  const res = await query<{
    inscripcion_id: string;
    alumno_id: string;
    matricula: string;
    nombre_completo: string;
    estado: InscripcionEstado;
    inscrito_en: unknown;
    cancelado_en: unknown;
  }>(
    `SELECT i.inscripcion_id, a.alumno_id, a.matricula, p.nombre_completo, i.estado, i.inscrito_en, i.cancelado_en
       FROM academico.inscripciones i
       JOIN academico.alumnos a ON a.alumno_id = i.alumno_id
       JOIN nucleo.personas p ON p.persona_id = a.persona_id
      WHERE i.grupo_id = $1
      ORDER BY (i.estado = 'CANCELADA'), p.nombre_completo`,
    [grupoId]
  );
  const inscripciones = res.rows.map((r) => ({
    inscripcionId: r.inscripcion_id,
    alumnoId: r.alumno_id,
    matricula: r.matricula,
    nombreCompleto: r.nombre_completo,
    estado: r.estado,
    inscritoEn: toIso(r.inscrito_en) ?? '',
    canceladoEn: toIso(r.cancelado_en),
  }));
  return {
    grupoId: g.grupo_id,
    claveGrupo: g.clave_grupo,
    estado: g.estado,
    cupoMaximo: g.cupo_maximo,
    ocupados: inscripciones.filter((i) => i.estado !== 'CANCELADA').length,
    inscripciones,
  };
}

// ---------------------------------------------------------------------------
// Inscribir y retirar
// ---------------------------------------------------------------------------

type GrupoLock = {
  grupo_id: string;
  clave_grupo: string;
  estado: string;
  cupo_maximo: number | null;
  carrera_id: string;
  carrera_materia_id: string;
  periodo_academico_id: string;
  periodo_estado: string;
  en_ambito: boolean;
};

/** Bloquea el grupo y valida existencia (404), ámbito (403) y periodo abierto (409). */
async function lockGrupo(client: TransactionClient, carreraIds: readonly string[], grupoId: string): Promise<GrupoLock> {
  const res = await client.query<GrupoLock>(
    `SELECT g.grupo_id, g.clave_grupo, g.estado, g.cupo_maximo, g.carrera_id, g.carrera_materia_id,
            g.periodo_academico_id, pa.estado AS periodo_estado, (g.carrera_id = ANY($1::uuid[])) AS en_ambito
       FROM academico.grupos g
       JOIN academico.periodos_academicos pa ON pa.periodo_academico_id = g.periodo_academico_id
      WHERE g.grupo_id = $2
      FOR UPDATE OF g`,
    [carreraIds, grupoId]
  );
  const g = res.rows[0];
  if (!g) throw new AppClientError('Grupo no encontrado', 404);
  if (!g.en_ambito) throw new AppClientError('Acceso denegado: el grupo no pertenece a su carrera', 403);
  // Regla que la BD no aplica: un grupo puede seguir ABIERTO aunque su periodo ya haya cerrado.
  if (g.periodo_estado !== 'PLANEADO' && g.periodo_estado !== 'ACTIVO') {
    throw new AppClientError(`El periodo del grupo está ${g.periodo_estado}: ya no admite cambios de inscripción`, 409);
  }
  return g;
}

/** Sesiones de otros grupos que el alumno cursa (INSCRITO) en el mismo periodo y que se traslapan con este grupo. */
async function findChoquesAlumno(
  client: TransactionClient,
  params: { alumnoId: string; grupoId: string; periodoId: string }
): Promise<Array<{ clave_grupo: string; dia_semana: number; hora_inicio: string; hora_fin: string }>> {
  const res = await client.query<{ clave_grupo: string; dia_semana: number; hora_inicio: string; hora_fin: string }>(
    `SELECT DISTINCT og.clave_grupo, os.dia_semana,
            to_char(os.hora_inicio, 'HH24:MI') AS hora_inicio, to_char(os.hora_fin, 'HH24:MI') AS hora_fin
       FROM academico.inscripciones i
       JOIN academico.grupos og ON og.grupo_id = i.grupo_id
       JOIN academico.sesiones_grupo os ON os.grupo_id = og.grupo_id
       JOIN academico.sesiones_grupo ns ON ns.grupo_id = $2
                                       AND ns.dia_semana = os.dia_semana
                                       AND ns.hora_inicio < os.hora_fin AND os.hora_inicio < ns.hora_fin
      WHERE i.alumno_id = $1
        AND i.estado = 'INSCRITO'
        AND i.grupo_id <> $2
        AND i.periodo_academico_id = $3
      ORDER BY os.dia_semana, hora_inicio`,
    [params.alumnoId, params.grupoId, params.periodoId]
  );
  return res.rows;
}

export async function inscribirAlumnoGrupo(params: {
  usuarioId: string;
  carreraIds: readonly string[];
  grupoId: string;
  alumnoId: string;
}): Promise<JefeInscripcionesGrupo> {
  const { usuarioId, carreraIds, grupoId, alumnoId } = params;
  assertCarreraIds(carreraIds);

  try {
    await withUserTransaction(usuarioId, async (client) => {
      const g = await lockGrupo(client, carreraIds, grupoId);
      if (g.estado !== 'ABIERTO') {
        throw new AppClientError(`El grupo está ${g.estado}: solo se inscribe en grupos ABIERTOS`, 409);
      }

      // Bloquea al alumno: dos inscripciones simultáneas del mismo alumno se validan en serie (choques).
      const aRes = await client.query<{ alumno_id: string; estado: string; carrera_id: string }>(
        `SELECT a.alumno_id, a.estado, ac.carrera_id
           FROM academico.alumnos a
           JOIN academico.alumnos_carreras ac ON ac.alumno_id = a.alumno_id AND ac.fecha_fin IS NULL
          WHERE a.alumno_id = $1 AND ac.carrera_id = ANY($2::uuid[])
          FOR UPDATE OF a`,
        [alumnoId, carreraIds]
      );
      const a = aRes.rows[0];
      if (!a) throw new AppClientError('Alumno no encontrado en su carrera', 404);
      if (a.carrera_id !== g.carrera_id) {
        throw new AppClientError('El alumno no pertenece a la carrera del grupo', 409);
      }
      if (a.estado !== 'ACTIVO') {
        throw new AppClientError(`El alumno está ${a.estado} y no puede inscribirse`, 409);
      }

      // Duplicidad: misma materia del plan en el mismo periodo (en este u otro grupo).
      const dup = await client.query<{ clave_grupo: string; estado: string }>(
        `SELECT g2.clave_grupo, i.estado
           FROM academico.inscripciones i
           JOIN academico.grupos g2 ON g2.grupo_id = i.grupo_id
          WHERE i.alumno_id = $1 AND i.carrera_materia_id = $2 AND i.periodo_academico_id = $3
            AND i.estado <> 'CANCELADA'
          LIMIT 1`,
        [alumnoId, g.carrera_materia_id, g.periodo_academico_id]
      );
      if (dup.rows[0]) {
        throw new AppClientError(
          `El alumno ya está inscrito en esta materia en el periodo (grupo ${dup.rows[0].clave_grupo})`,
          409
        );
      }

      // Cupo (la BD lo vuelve a revisar con el grupo bloqueado).
      if (g.cupo_maximo !== null) {
        const ocup = await client.query<{ n: string | number }>(
          `SELECT count(*) AS n FROM academico.inscripciones WHERE grupo_id = $1 AND estado <> 'CANCELADA'`,
          [grupoId]
        );
        if (toInt(ocup.rows[0]?.n) >= g.cupo_maximo) {
          throw new AppClientError(`El grupo ${g.clave_grupo} alcanzó su cupo máximo (${g.cupo_maximo})`, 409);
        }
      }

      // Choque de horario del alumno (regla que la BD no tiene).
      const choques = await findChoquesAlumno(client, { alumnoId, grupoId, periodoId: g.periodo_academico_id });
      if (choques.length > 0) {
        const c = choques[0];
        throw new AppClientError(
          `Choque de horario: el alumno ya cursa ${c.clave_grupo} el ${DIAS[c.dia_semana] ?? '?'} ${c.hora_inicio}-${c.hora_fin}`,
          409
        );
      }

      // Los triggers completan carrera/materia/periodo desde el grupo y registran el historial.
      await client.query(`INSERT INTO academico.inscripciones (alumno_id, grupo_id) VALUES ($1, $2)`, [
        alumnoId,
        grupoId,
      ]);
    });
  } catch (error) {
    rethrowAsConflict(error, 'La base de datos rechazó la inscripción (grupo, cupo o alumno no válidos)');
  }

  return getJefeInscripcionesGrupo(carreraIds, grupoId);
}

export async function retirarAlumnoGrupo(params: {
  usuarioId: string;
  carreraIds: readonly string[];
  grupoId: string;
  inscripcionId: string;
}): Promise<JefeInscripcionesGrupo> {
  const { usuarioId, carreraIds, grupoId, inscripcionId } = params;
  assertCarreraIds(carreraIds);

  try {
    await withUserTransaction(usuarioId, async (client) => {
      const g = await lockGrupo(client, carreraIds, grupoId);
      if (g.estado === 'CERRADO' || g.estado === 'CANCELADO') {
        throw new AppClientError(`El grupo está ${g.estado}: ya no admite retiros`, 409);
      }

      // La inscripción debe pertenecer al grupo de la URL (evita retirar de otro grupo cambiando IDs).
      const iRes = await client.query<{ estado: InscripcionEstado; calificaciones_capturadas: string | number }>(
        `SELECT i.estado,
                (SELECT count(*) FROM academico.calificaciones_parciales cp
                  WHERE cp.inscripcion_id = i.inscripcion_id AND cp.estado = 'CAPTURADA')
              + (SELECT count(*) FROM academico.calificaciones c
                  WHERE c.inscripcion_id = i.inscripcion_id AND c.estado = 'CAPTURADA') AS calificaciones_capturadas
           FROM academico.inscripciones i
          WHERE i.inscripcion_id = $1 AND i.grupo_id = $2
          FOR UPDATE OF i`,
        [inscripcionId, grupoId]
      );
      const i = iRes.rows[0];
      if (!i) throw new AppClientError('No existe esa inscripción en este grupo', 404);
      if (i.estado !== 'INSCRITO') {
        throw new AppClientError(`La inscripción está ${i.estado} (estado final) y no puede retirarse`, 409);
      }
      if (toInt(i.calificaciones_capturadas) > 0) {
        throw new AppClientError(
          'El alumno ya tiene calificaciones capturadas en este grupo; no puede retirarse desde jefatura',
          409
        );
      }

      const upd = await client.query(
        `UPDATE academico.inscripciones
            SET estado = 'CANCELADA', cancelado_en = now()
          WHERE inscripcion_id = $1 AND grupo_id = $2 AND estado = 'INSCRITO'`,
        [inscripcionId, grupoId]
      );
      if (!upd.rowCount) {
        throw new AppClientError('La inscripción cambió mientras se procesaba. Intente de nuevo', 409);
      }
    });
  } catch (error) {
    rethrowAsConflict(error, 'La base de datos rechazó el retiro de la inscripción');
  }

  return getJefeInscripcionesGrupo(carreraIds, grupoId);
}
