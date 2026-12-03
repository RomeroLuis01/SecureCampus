import { query, withUserTransaction } from '../config/database.js';
import type { TransactionClient } from '../db/index.js';
import { AppClientError } from '../middleware/errorHandler.js';

/**
 * Fase 4 — Gestión académica del Jefe de Carrera: detalle de grupo, asignación profesor–grupo,
 * horarios/aulas y alta de materias del plan.
 *
 * Reglas de seguridad comunes:
 * - `carreraIds` siempre viene de la sesión (resolveJefeCarreraIds), nunca del cliente.
 * - Cada mutación corre en withUserTransaction(usuarioId) y bloquea la fila del grupo
 *   (SELECT … FOR UPDATE): el ámbito y el estado se revalidan DENTRO de la transacción y
 *   dos operaciones simultáneas sobre el mismo grupo no se pisan.
 * - Las restricciones de la BD (exclusión de traslapes, índices únicos, triggers) son la
 *   última barrera; si saltan, se traducen a 409 con un mensaje genérico.
 */

export type GrupoEstado = 'PLANEADO' | 'ABIERTO' | 'CERRADO' | 'CANCELADO';

const ESTADOS_GRUPO_CERRADOS: readonly GrupoEstado[] = ['CERRADO', 'CANCELADO'];
const DIAS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

export interface JefeGrupoSesion {
  sesionGrupoId: string;
  diaSemana: number;
  horaInicio: string;
  horaFin: string;
  aula: string | null;
}

export interface JefeAsignacion {
  asignacionId: string;
  profesorId: string;
  numeroEmpleado: string;
  nombreCompleto: string;
  asignadoEn: string;
  asignadoPor: string | null;
  revocadoEn: string | null;
  revocadoPor: string | null;
}

export interface JefeGrupoDetalle {
  grupoId: string;
  claveGrupo: string;
  estado: GrupoEstado;
  cupoMaximo: number | null;
  numeroParciales: number;
  inscritos: number;
  carreraCodigo: string;
  materia: { carreraMateriaId: string; codigo: string; nombre: string; creditos: number; semestre: number | null };
  periodo: { periodoAcademicoId: string; codigo: string; nombre: string; estado: string };
  sesiones: JefeGrupoSesion[];
  /** Profesor titular vigente (máximo uno). */
  profesorVigente: JefeAsignacion | null;
  /** Asignaciones anteriores (revocadas), de la más reciente a la más antigua. */
  historialAsignaciones: JefeAsignacion[];
}

export interface JefeMateriaCreada {
  materiaId: string;
  carreraMateriaId: string;
  carreraCodigo: string;
  codigo: string;
  nombre: string;
  creditos: number;
  semestre: number | null;
  esObligatoria: boolean;
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function assertCarreraIds(carreraIds: readonly string[]): void {
  if (!Array.isArray(carreraIds) || carreraIds.length === 0) {
    throw new AppClientError('Acceso denegado: no tiene una carrera asignada', 403);
  }
}

/** Códigos de PostgreSQL que indican una regla de integridad violada (no un fallo del servidor). */
const PG_CONFLICT_CODES = new Set(['23000', '23505', '23514', '23P01', '23503']);

/** Traduce violaciones de integridad de la BD a 409 sin exponer nombres internos. */
function rethrowAsConflict(error: unknown, message: string): never {
  const code = (error as { code?: unknown })?.code;
  if (typeof code === 'string' && PG_CONFLICT_CODES.has(code)) {
    throw new AppClientError(message, 409);
  }
  throw error;
}

function describeSesion(s: { dia_semana: number; hora_inicio: string; hora_fin: string }): string {
  return `${DIAS[s.dia_semana] ?? '?'} ${s.hora_inicio}-${s.hora_fin}`;
}

type GrupoLock = {
  grupo_id: string;
  estado: GrupoEstado;
  periodo_academico_id: string;
  periodo_estado: string;
  carrera_id: string;
  en_ambito: boolean;
};

/**
 * Bloquea el grupo y valida existencia (404), ámbito (403) y que siga editable (409):
 * grupo no CERRADO/CANCELADO y periodo PLANEADO/ACTIVO.
 * Se usa al inicio de toda mutación.
 */
async function lockGrupoEditable(
  client: TransactionClient,
  carreraIds: readonly string[],
  grupoId: string
): Promise<GrupoLock> {
  const res = await client.query<GrupoLock>(
    `SELECT g.grupo_id, g.estado, g.periodo_academico_id, pa.estado AS periodo_estado, g.carrera_id,
            (g.carrera_id = ANY($1::uuid[])) AS en_ambito
       FROM academico.grupos g
       JOIN academico.periodos_academicos pa ON pa.periodo_academico_id = g.periodo_academico_id
      WHERE g.grupo_id = $2
      FOR UPDATE OF g`,
    [carreraIds, grupoId]
  );
  const g = res.rows[0];
  if (!g) {
    throw new AppClientError('Grupo no encontrado', 404);
  }
  if (!g.en_ambito) {
    throw new AppClientError('Acceso denegado: el grupo no pertenece a su carrera', 403);
  }
  if (ESTADOS_GRUPO_CERRADOS.includes(g.estado)) {
    throw new AppClientError(`El grupo está ${g.estado} y ya no admite cambios de profesor u horario`, 409);
  }
  // Solo se planea en periodos PLANEADO o ACTIVO (misma regla que la BD aplica al crear grupos).
  if (g.periodo_estado !== 'PLANEADO' && g.periodo_estado !== 'ACTIVO') {
    throw new AppClientError(`El periodo del grupo está ${g.periodo_estado}: ya no admite cambios de profesor u horario`, 409);
  }
  return g;
}

// ---------------------------------------------------------------------------
// Detalle de grupo
// ---------------------------------------------------------------------------

export async function getJefeGrupoDetalle(carreraIds: readonly string[], grupoId: string): Promise<JefeGrupoDetalle> {
  assertCarreraIds(carreraIds);

  const res = await query<{
    grupo_id: string;
    clave_grupo: string;
    estado: GrupoEstado;
    cupo_maximo: number | null;
    numero_parciales: number;
    inscritos: string | number;
    carrera_codigo: string;
    en_ambito: boolean;
    carrera_materia_id: string;
    materia_codigo: string;
    materia_nombre: string;
    creditos: number;
    semestre: number | null;
    periodo_academico_id: string;
    periodo_codigo: string;
    periodo_nombre: string;
    periodo_estado: string;
  }>(
    `SELECT g.grupo_id, g.clave_grupo, g.estado, g.cupo_maximo, g.numero_parciales,
            (SELECT count(*) FROM academico.inscripciones i
              WHERE i.grupo_id = g.grupo_id AND i.estado <> 'CANCELADA') AS inscritos,
            c.codigo AS carrera_codigo, (g.carrera_id = ANY($1::uuid[])) AS en_ambito,
            cm.carrera_materia_id, m.codigo AS materia_codigo, m.nombre AS materia_nombre,
            m.creditos, cm.semestre,
            pa.periodo_academico_id, pa.codigo AS periodo_codigo, pa.nombre AS periodo_nombre,
            pa.estado AS periodo_estado
       FROM academico.grupos g
       JOIN nucleo.carreras c ON c.carrera_id = g.carrera_id
       JOIN academico.carreras_materias cm ON cm.carrera_materia_id = g.carrera_materia_id
       JOIN academico.materias m ON m.materia_id = cm.materia_id
       JOIN academico.periodos_academicos pa ON pa.periodo_academico_id = g.periodo_academico_id
      WHERE g.grupo_id = $2`,
    [carreraIds, grupoId]
  );

  const g = res.rows[0];
  if (!g) {
    throw new AppClientError('Grupo no encontrado', 404);
  }
  if (!g.en_ambito) {
    throw new AppClientError('Acceso denegado: el grupo no pertenece a su carrera', 403);
  }

  const ses = await query<{
    sesion_grupo_id: string;
    dia_semana: number;
    hora_inicio: string;
    hora_fin: string;
    aula: string | null;
  }>(
    `SELECT s.sesion_grupo_id, s.dia_semana,
            to_char(s.hora_inicio, 'HH24:MI') AS hora_inicio,
            to_char(s.hora_fin, 'HH24:MI') AS hora_fin, s.aula
       FROM academico.sesiones_grupo s
      WHERE s.grupo_id = $1
      ORDER BY s.dia_semana, s.hora_inicio`,
    [grupoId]
  );

  const asig = await query<{
    asignacion_profesor_grupo_id: string;
    profesor_id: string;
    numero_empleado: string;
    nombre_completo: string;
    asignado_en: string;
    asignado_por: string | null;
    revocado_en: string | null;
    revocado_por: string | null;
  }>(
    `SELECT apg.asignacion_profesor_grupo_id, pr.profesor_id, pr.numero_empleado, pe.nombre_completo,
            apg.asignado_en, pa.nombre_completo AS asignado_por,
            apg.revocado_en, pr2.nombre_completo AS revocado_por
       FROM academico.asignaciones_profesor_grupo apg
       JOIN academico.profesores pr ON pr.profesor_id = apg.profesor_id
       JOIN nucleo.personas pe ON pe.persona_id = pr.persona_id
       LEFT JOIN seguridad.usuarios ua ON ua.usuario_id = apg.asignado_por_usuario_id
       LEFT JOIN nucleo.personas pa ON pa.persona_id = ua.persona_id
       LEFT JOIN seguridad.usuarios ur ON ur.usuario_id = apg.revocado_por_usuario_id
       LEFT JOIN nucleo.personas pr2 ON pr2.persona_id = ur.persona_id
      WHERE apg.grupo_id = $1
      ORDER BY apg.revocado_en IS NULL DESC, apg.asignado_en DESC`,
    [grupoId]
  );

  const asignaciones: JefeAsignacion[] = asig.rows.map((a) => ({
    asignacionId: a.asignacion_profesor_grupo_id,
    profesorId: a.profesor_id,
    numeroEmpleado: a.numero_empleado,
    nombreCompleto: a.nombre_completo,
    asignadoEn: a.asignado_en,
    asignadoPor: a.asignado_por,
    revocadoEn: a.revocado_en,
    revocadoPor: a.revocado_por,
  }));

  return {
    grupoId: g.grupo_id,
    claveGrupo: g.clave_grupo,
    estado: g.estado,
    cupoMaximo: g.cupo_maximo,
    numeroParciales: g.numero_parciales,
    inscritos: Number(g.inscritos ?? 0) || 0,
    carreraCodigo: g.carrera_codigo,
    materia: {
      carreraMateriaId: g.carrera_materia_id,
      codigo: g.materia_codigo,
      nombre: g.materia_nombre,
      creditos: g.creditos,
      semestre: g.semestre,
    },
    periodo: {
      periodoAcademicoId: g.periodo_academico_id,
      codigo: g.periodo_codigo,
      nombre: g.periodo_nombre,
      estado: g.periodo_estado,
    },
    sesiones: ses.rows.map((s) => ({
      sesionGrupoId: s.sesion_grupo_id,
      diaSemana: s.dia_semana,
      horaInicio: s.hora_inicio,
      horaFin: s.hora_fin,
      aula: s.aula,
    })),
    profesorVigente: asignaciones.find((a) => a.revocadoEn === null) ?? null,
    historialAsignaciones: asignaciones.filter((a) => a.revocadoEn !== null),
  };
}

// ---------------------------------------------------------------------------
// Conflictos de horario del profesor
// ---------------------------------------------------------------------------

/**
 * Sesiones de OTROS grupos del mismo periodo, con asignación vigente del profesor, que se
 * traslapan con las sesiones indicadas (o con las del grupo si no se indican).
 * La BD no tiene una restricción para esto: es una regla que valida el servidor.
 */
async function findChoquesProfesor(
  client: TransactionClient,
  params: {
    profesorId: string;
    grupoId: string;
    periodoId: string;
    sesion?: { diaSemana: number; horaInicio: string; horaFin: string };
  }
): Promise<Array<{ clave_grupo: string; dia_semana: number; hora_inicio: string; hora_fin: string }>> {
  const { profesorId, grupoId, periodoId, sesion } = params;
  const res = await client.query<{ clave_grupo: string; dia_semana: number; hora_inicio: string; hora_fin: string }>(
    `WITH nuevas AS (
       SELECT s.dia_semana, s.hora_inicio, s.hora_fin
         FROM academico.sesiones_grupo s
        WHERE s.grupo_id = $2 AND $4::smallint IS NULL
       UNION ALL
       SELECT $4::smallint, $5::time, $6::time WHERE $4::smallint IS NOT NULL
     )
     SELECT DISTINCT og.clave_grupo, os.dia_semana,
            to_char(os.hora_inicio, 'HH24:MI') AS hora_inicio, to_char(os.hora_fin, 'HH24:MI') AS hora_fin
       FROM academico.asignaciones_profesor_grupo apg
       JOIN academico.grupos og ON og.grupo_id = apg.grupo_id
       JOIN academico.sesiones_grupo os ON os.grupo_id = og.grupo_id
       JOIN nuevas n ON n.dia_semana = os.dia_semana
                    AND n.hora_inicio < os.hora_fin AND os.hora_inicio < n.hora_fin
      WHERE apg.profesor_id = $1
        AND apg.revocado_en IS NULL
        AND og.grupo_id <> $2
        AND og.periodo_academico_id = $3
        AND og.estado <> 'CANCELADO'
      ORDER BY os.dia_semana, hora_inicio`,
    [profesorId, grupoId, periodoId, sesion?.diaSemana ?? null, sesion?.horaInicio ?? null, sesion?.horaFin ?? null]
  );
  return res.rows;
}

// ---------------------------------------------------------------------------
// Asignación profesor–grupo
// ---------------------------------------------------------------------------

export async function asignarProfesorGrupo(params: {
  usuarioId: string;
  carreraIds: readonly string[];
  grupoId: string;
  profesorId: string;
}): Promise<JefeGrupoDetalle> {
  const { usuarioId, carreraIds, grupoId, profesorId } = params;
  assertCarreraIds(carreraIds);

  try {
    await withUserTransaction(usuarioId, async (client) => {
      const grupo = await lockGrupoEditable(client, carreraIds, grupoId);

      // Bloquear al profesor serializa asignaciones/horarios simultáneos que lo involucren.
      const prof = await client.query<{ estado: string; adscrito: boolean }>(
        `SELECT pr.estado,
                EXISTS (SELECT 1 FROM academico.profesores_carreras pc
                         WHERE pc.profesor_id = pr.profesor_id
                           AND pc.carrera_id = $2 AND pc.fecha_fin IS NULL) AS adscrito
           FROM academico.profesores pr
          WHERE pr.profesor_id = $1
          FOR UPDATE OF pr`,
        [profesorId, grupo.carrera_id]
      );
      const p = prof.rows[0];
      // Un profesor de otra carrera se trata como inexistente: no se confirma su existencia (IDOR).
      if (!p || !p.adscrito) {
        throw new AppClientError('El profesor no pertenece a la planta docente de la carrera del grupo', 404);
      }
      if (p.estado !== 'ACTIVO') {
        throw new AppClientError('El profesor está INACTIVO y no puede recibir grupos', 409);
      }

      const vigente = await client.query<{ profesor_id: string }>(
        `SELECT profesor_id FROM academico.asignaciones_profesor_grupo
          WHERE grupo_id = $1 AND revocado_en IS NULL`,
        [grupoId]
      );
      if (vigente.rows.some((r) => r.profesor_id === profesorId)) {
        throw new AppClientError('El profesor ya está asignado a este grupo', 409);
      }
      if (vigente.rows.length > 0) {
        throw new AppClientError('El grupo ya tiene un profesor titular. Revoque la asignación actual antes de asignar otro', 409);
      }

      const choques = await findChoquesProfesor(client, {
        profesorId,
        grupoId,
        periodoId: grupo.periodo_academico_id,
      });
      if (choques.length > 0) {
        const detalle = choques.map((c) => `${c.clave_grupo} (${describeSesion(c)})`).join(', ');
        throw new AppClientError(`Choque de horario: el profesor ya imparte ${detalle}`, 409);
      }

      await client.query(
        `INSERT INTO academico.asignaciones_profesor_grupo (profesor_id, grupo_id, asignado_por_usuario_id)
         VALUES ($1, $2, $3)`,
        [profesorId, grupoId, usuarioId]
      );
    });
  } catch (error) {
    rethrowAsConflict(error, 'La base de datos rechazó la asignación del profesor');
  }

  return getJefeGrupoDetalle(carreraIds, grupoId);
}

export async function revocarAsignacionProfesor(params: {
  usuarioId: string;
  carreraIds: readonly string[];
  grupoId: string;
  asignacionId: string;
}): Promise<JefeGrupoDetalle> {
  const { usuarioId, carreraIds, grupoId, asignacionId } = params;
  assertCarreraIds(carreraIds);

  try {
    await withUserTransaction(usuarioId, async (client) => {
      await lockGrupoEditable(client, carreraIds, grupoId);

      // La asignación debe pertenecer al grupo de la URL (evita revocar la de otro grupo cambiando IDs).
      const upd = await client.query(
        `UPDATE academico.asignaciones_profesor_grupo
            SET revocado_en = now(), revocado_por_usuario_id = $3
          WHERE asignacion_profesor_grupo_id = $1 AND grupo_id = $2 AND revocado_en IS NULL`,
        [asignacionId, grupoId, usuarioId]
      );
      if (!upd.rowCount) {
        throw new AppClientError('No existe una asignación vigente con ese ID en este grupo', 404);
      }
    });
  } catch (error) {
    rethrowAsConflict(error, 'La base de datos rechazó la revocación de la asignación');
  }

  return getJefeGrupoDetalle(carreraIds, grupoId);
}

// ---------------------------------------------------------------------------
// Horarios y aulas
// ---------------------------------------------------------------------------

/** Normaliza el aula: sin espacios extra. La comparación de choques es sin distinguir mayúsculas. */
export function normalizarAula(aula: string | null | undefined): string | null {
  if (aula === null || aula === undefined) return null;
  const limpia = aula.trim().replace(/\s+/g, ' ');
  return limpia.length > 0 ? limpia : null;
}

type SesionInput = { diaSemana: number; horaInicio: string; horaFin: string; aula: string | null };

/**
 * Reglas de choque de una sesión (nueva o editada). `excluirSesionId` evita que una sesión
 * editada choque consigo misma.
 *  1) el mismo grupo no puede tener dos sesiones traslapadas;
 *  2) el aula no puede estar ocupada por otro grupo en el mismo periodo, día y hora
 *     (sin distinguir mayúsculas: "lab redes 3" = "Lab Redes 3");
 *  3) el profesor titular no puede quedar en dos grupos a la misma hora.
 * Las reglas 1 y 2 también las impone la BD (EXCLUDE); aquí se validan antes para dar un
 * mensaje claro. La regla 3 solo existe aquí, en el servidor.
 */
async function validarSesion(
  client: TransactionClient,
  grupo: GrupoLock,
  s: SesionInput,
  excluirSesionId: string | null
): Promise<void> {
  const { diaSemana, horaInicio, horaFin, aula } = s;

  const propio = await client.query<{ dia_semana: number; hora_inicio: string; hora_fin: string }>(
    `SELECT s.dia_semana, to_char(s.hora_inicio, 'HH24:MI') AS hora_inicio, to_char(s.hora_fin, 'HH24:MI') AS hora_fin
       FROM academico.sesiones_grupo s
      WHERE s.grupo_id = $1 AND s.dia_semana = $2
        AND s.hora_inicio < $4::time AND $3::time < s.hora_fin
        AND ($5::uuid IS NULL OR s.sesion_grupo_id <> $5::uuid)`,
    [grupo.grupo_id, diaSemana, horaInicio, horaFin, excluirSesionId]
  );
  if (propio.rows.length > 0) {
    throw new AppClientError(`Choque de horario: el grupo ya tiene sesión ${describeSesion(propio.rows[0])}`, 409);
  }

  if (aula) {
    const ocupada = await client.query<{ clave_grupo: string; dia_semana: number; hora_inicio: string; hora_fin: string }>(
      `SELECT og.clave_grupo, s.dia_semana,
              to_char(s.hora_inicio, 'HH24:MI') AS hora_inicio, to_char(s.hora_fin, 'HH24:MI') AS hora_fin
         FROM academico.sesiones_grupo s
         JOIN academico.grupos og ON og.grupo_id = s.grupo_id
        WHERE upper(s.aula) = upper($1) AND s.periodo_academico_id = $2 AND s.dia_semana = $3
          AND s.hora_inicio < $5::time AND $4::time < s.hora_fin
          AND ($6::uuid IS NULL OR s.sesion_grupo_id <> $6::uuid)
        LIMIT 1`,
      [aula, grupo.periodo_academico_id, diaSemana, horaInicio, horaFin, excluirSesionId]
    );
    if (ocupada.rows.length > 0) {
      const o = ocupada.rows[0];
      throw new AppClientError(`El aula ${aula} ya está ocupada por el grupo ${o.clave_grupo} (${describeSesion(o)})`, 409);
    }
  }

  const titulares = await client.query<{ profesor_id: string }>(
    `SELECT pr.profesor_id
       FROM academico.asignaciones_profesor_grupo apg
       JOIN academico.profesores pr ON pr.profesor_id = apg.profesor_id
      WHERE apg.grupo_id = $1 AND apg.revocado_en IS NULL
      FOR UPDATE OF pr`,
    [grupo.grupo_id]
  );
  for (const t of titulares.rows) {
    const choques = await findChoquesProfesor(client, {
      profesorId: t.profesor_id,
      grupoId: grupo.grupo_id,
      periodoId: grupo.periodo_academico_id,
      sesion: { diaSemana, horaInicio, horaFin },
    });
    if (choques.length > 0) {
      const detalle = choques.map((c) => `${c.clave_grupo} (${describeSesion(c)})`).join(', ');
      throw new AppClientError(`Choque de horario del profesor titular con ${detalle}`, 409);
    }
  }
}

export async function agregarSesionGrupo(params: {
  usuarioId: string;
  carreraIds: readonly string[];
  grupoId: string;
  diaSemana: number;
  horaInicio: string;
  horaFin: string;
  aula: string | null;
}): Promise<JefeGrupoDetalle> {
  const { usuarioId, carreraIds, grupoId, diaSemana, horaInicio, horaFin } = params;
  const aula = normalizarAula(params.aula);
  assertCarreraIds(carreraIds);

  if (horaFin <= horaInicio) {
    throw new AppClientError('La hora de fin debe ser posterior a la de inicio', 400);
  }

  try {
    await withUserTransaction(usuarioId, async (client) => {
      const grupo = await lockGrupoEditable(client, carreraIds, grupoId);
      await validarSesion(client, grupo, { diaSemana, horaInicio, horaFin, aula }, null);
      await client.query(
        `INSERT INTO academico.sesiones_grupo (grupo_id, periodo_academico_id, dia_semana, hora_inicio, hora_fin, aula)
         VALUES ($1, $2, $3, $4::time, $5::time, $6)`,
        [grupoId, grupo.periodo_academico_id, diaSemana, horaInicio, horaFin, aula]
      );
    });
  } catch (error) {
    // Respaldo ante carreras: las restricciones EXCLUDE de la BD rechazan traslapes (23P01).
    rethrowAsConflict(error, 'El horario choca con otra sesión del grupo o del aula');
  }

  return getJefeGrupoDetalle(carreraIds, grupoId);
}

/**
 * Edita una sesión existente (día, horas y aula).
 * No hay "eliminar sesión": la política de la BD revoca DELETE a la aplicación en todas las
 * tablas (nada se borra, para conservar trazabilidad). Un horario equivocado se corrige aquí.
 */
export async function editarSesionGrupo(params: {
  usuarioId: string;
  carreraIds: readonly string[];
  grupoId: string;
  sesionId: string;
  diaSemana: number;
  horaInicio: string;
  horaFin: string;
  aula: string | null;
}): Promise<JefeGrupoDetalle> {
  const { usuarioId, carreraIds, grupoId, sesionId, diaSemana, horaInicio, horaFin } = params;
  const aula = normalizarAula(params.aula);
  assertCarreraIds(carreraIds);

  if (horaFin <= horaInicio) {
    throw new AppClientError('La hora de fin debe ser posterior a la de inicio', 400);
  }

  try {
    await withUserTransaction(usuarioId, async (client) => {
      const grupo = await lockGrupoEditable(client, carreraIds, grupoId);

      // La sesión debe pertenecer al grupo de la URL (evita editar la de otro grupo cambiando IDs).
      const actual = await client.query(
        `SELECT 1 FROM academico.sesiones_grupo WHERE sesion_grupo_id = $1 AND grupo_id = $2 FOR UPDATE`,
        [sesionId, grupoId]
      );
      if (actual.rows.length === 0) {
        throw new AppClientError('La sesión no existe en este grupo', 404);
      }

      await validarSesion(client, grupo, { diaSemana, horaInicio, horaFin, aula }, sesionId);
      await client.query(
        `UPDATE academico.sesiones_grupo
            SET dia_semana = $3, hora_inicio = $4::time, hora_fin = $5::time, aula = $6
          WHERE sesion_grupo_id = $1 AND grupo_id = $2`,
        [sesionId, grupoId, diaSemana, horaInicio, horaFin, aula]
      );
    });
  } catch (error) {
    rethrowAsConflict(error, 'El horario choca con otra sesión del grupo o del aula');
  }

  return getJefeGrupoDetalle(carreraIds, grupoId);
}

// ---------------------------------------------------------------------------
// Alta de materias del plan de estudios
// ---------------------------------------------------------------------------

export async function crearMateriaPlan(params: {
  usuarioId: string;
  carreraIds: readonly string[];
  carreraId?: string;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  creditos: number;
  semestre: number | null;
  esObligatoria: boolean;
}): Promise<JefeMateriaCreada> {
  const { usuarioId, carreraIds, codigo, nombre, descripcion, creditos, semestre, esObligatoria } = params;
  assertCarreraIds(carreraIds);

  // La carrera destino solo puede ser una de las que autoriza la sesión.
  let carreraId: string;
  if (params.carreraId) {
    if (!carreraIds.includes(params.carreraId)) {
      throw new AppClientError('Acceso denegado: solo puede dar de alta materias en su carrera', 403);
    }
    carreraId = params.carreraId;
  } else if (carreraIds.length === 1) {
    carreraId = carreraIds[0];
  } else {
    throw new AppClientError('Indique en qué carrera se dará de alta la materia', 400);
  }

  try {
    return await withUserTransaction(usuarioId, async (client) => {
      const existe = await client.query<{ materia_id: string }>(
        `SELECT materia_id FROM academico.materias WHERE codigo = $1`,
        [codigo]
      );
      if (existe.rows.length > 0) {
        throw new AppClientError(`Ya existe una materia con el código ${codigo} en el catálogo institucional`, 409);
      }

      const m = await client.query<{ materia_id: string }>(
        `INSERT INTO academico.materias (codigo, nombre, descripcion, creditos)
         VALUES ($1, $2, $3, $4)
         RETURNING materia_id`,
        [codigo, nombre, descripcion, creditos]
      );
      const materiaId = m.rows[0].materia_id;

      const cm = await client.query<{ carrera_materia_id: string; carrera_codigo: string }>(
        `INSERT INTO academico.carreras_materias (carrera_id, materia_id, semestre, es_obligatoria)
         VALUES ($1, $2, $3, $4)
         RETURNING carrera_materia_id,
                   (SELECT codigo FROM nucleo.carreras WHERE carrera_id = $1) AS carrera_codigo`,
        [carreraId, materiaId, semestre, esObligatoria]
      );

      return {
        materiaId,
        carreraMateriaId: cm.rows[0].carrera_materia_id,
        carreraCodigo: cm.rows[0].carrera_codigo,
        codigo,
        nombre,
        creditos,
        semestre,
        esObligatoria,
      };
    });
  } catch (error) {
    rethrowAsConflict(error, `No se pudo dar de alta la materia ${codigo}: ya existe o viola una regla del catálogo`);
  }
}
