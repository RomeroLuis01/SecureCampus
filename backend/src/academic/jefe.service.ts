import { query, withUserTransaction } from '../config/database.js';
import { AppClientError } from '../middleware/errorHandler.js';

/**
 * Servicio del portal Jefe de Carrera (lecturas de la Fase 2 + teléfono de contacto).
 *
 * Regla de seguridad: TODAS las consultas reciben `carreraIds` ya resueltos desde la sesión
 * (resolveJefeCarreraIds) y filtran con `= ANY($n::uuid[])`. Ninguna función acepta un ID de
 * carrera proveniente del cliente.
 */

export interface JefePeriodo {
  periodoAcademicoId: string;
  codigo: string;
  nombre: string;
  fechaInicio: string;
  fechaFin: string;
  estado: 'PLANEADO' | 'ACTIVO' | 'CERRADO' | 'CANCELADO';
}

export interface JefeCarrera {
  carreraId: string;
  codigo: string;
  nombre: string;
}

export interface JefePerfil {
  nombreCompleto: string;
  correo: string;
  telefono: string | null;
  carreras: JefeCarrera[];
  periodoActivo: JefePeriodo | null;
}

export interface JefeResumen {
  periodoActivo: JefePeriodo | null;
  alumnosActivos: number;
  profesoresActivos: number;
  grupos: { total: number; planeados: number; abiertos: number; cerrados: number; cancelados: number };
  inscritos: number;
  cupoTotal: number;
  gruposSinProfesor: number;
  solicitudesPendientes: number;
}

export interface JefeGrupoHorario {
  diaSemana: number;
  horaInicio: string;
  horaFin: string;
  aula: string | null;
}

export interface JefeGrupo {
  grupoId: string;
  claveGrupo: string;
  estado: 'PLANEADO' | 'ABIERTO' | 'CERRADO' | 'CANCELADO';
  cupoMaximo: number | null;
  numeroParciales: number;
  inscritos: number;
  lugaresDisponibles: number | null;
  carreraCodigo: string;
  materia: { carreraMateriaId: string; codigo: string; nombre: string; semestre: number | null };
  profesor: { profesorId: string; numeroEmpleado: string; nombreCompleto: string } | null;
  horarios: JefeGrupoHorario[];
}

export interface JefeGruposResponse {
  periodo: JefePeriodo | null;
  grupos: JefeGrupo[];
}

export interface JefeProfesor {
  profesorId: string;
  numeroEmpleado: string;
  nombreCompleto: string;
  correo: string;
  estado: 'ACTIVO' | 'INACTIVO';
  gruposAsignadosPeriodoActivo: number;
}

export interface JefeMateriaPlan {
  carreraMateriaId: string;
  carreraCodigo: string;
  codigo: string;
  nombre: string;
  creditos: number;
  semestre: number | null;
  esObligatoria: boolean;
  estado: 'ACTIVA' | 'INACTIVA';
}

export interface JefeCatalogos {
  materias: JefeMateriaPlan[];
  periodos: JefePeriodo[];
}

interface PeriodoRow {
  periodo_academico_id: string;
  codigo: string;
  nombre: string;
  fecha_inicio: string;
  fecha_fin: string;
  estado: JefePeriodo['estado'];
}

const PERIODO_COLUMNS = `
  periodo_academico_id, codigo, nombre,
  to_char(fecha_inicio, 'YYYY-MM-DD') AS fecha_inicio,
  to_char(fecha_fin, 'YYYY-MM-DD') AS fecha_fin,
  estado`;

function mapPeriodo(row: PeriodoRow): JefePeriodo {
  return {
    periodoAcademicoId: row.periodo_academico_id,
    codigo: row.codigo,
    nombre: row.nombre,
    fechaInicio: row.fecha_inicio,
    fechaFin: row.fecha_fin,
    estado: row.estado,
  };
}

function toInt(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function assertCarreraIds(carreraIds: readonly string[]): void {
  // Defensa en profundidad: la ruta ya garantiza esto; un arreglo vacío nunca debe consultar.
  if (!Array.isArray(carreraIds) || carreraIds.length === 0) {
    throw new AppClientError('Acceso denegado: sin ámbito de carrera asignado', 403);
  }
}

export async function getPeriodoActivo(): Promise<JefePeriodo | null> {
  const res = await query<PeriodoRow>(
    `SELECT ${PERIODO_COLUMNS}
     FROM academico.periodos_academicos
     WHERE estado = 'ACTIVO'
     ORDER BY fecha_inicio DESC
     LIMIT 1`
  );
  return res.rows[0] ? mapPeriodo(res.rows[0]) : null;
}

async function getPeriodoById(periodoId: string): Promise<JefePeriodo> {
  const res = await query<PeriodoRow>(
    `SELECT ${PERIODO_COLUMNS} FROM academico.periodos_academicos WHERE periodo_academico_id = $1`,
    [periodoId]
  );
  if (res.rows.length === 0) {
    throw new AppClientError('Periodo académico no encontrado', 404);
  }
  return mapPeriodo(res.rows[0]);
}

async function getCarreras(carreraIds: readonly string[]): Promise<JefeCarrera[]> {
  const res = await query<{ carrera_id: string; codigo: string; nombre: string }>(
    `SELECT carrera_id, codigo, nombre
     FROM nucleo.carreras
     WHERE carrera_id = ANY($1::uuid[])
     ORDER BY codigo`,
    [carreraIds]
  );
  return res.rows.map((r) => ({ carreraId: r.carrera_id, codigo: r.codigo, nombre: r.nombre }));
}

/**
 * Perfil del jefe autenticado. personaId viene de la sesión; no expone CURP ni credenciales.
 */
export async function getJefePerfil(personaId: string, carreraIds: readonly string[]): Promise<JefePerfil> {
  assertCarreraIds(carreraIds);

  const personaRes = await query<{ nombre_completo: string; correo: string; telefono: string | null }>(
    `SELECT nombre_completo, correo, telefono FROM nucleo.personas WHERE persona_id = $1`,
    [personaId]
  );
  if (personaRes.rows.length === 0) {
    throw new AppClientError('No se encontró el expediente de la persona autenticada', 404);
  }

  const [carreras, periodoActivo] = await Promise.all([getCarreras(carreraIds), getPeriodoActivo()]);
  const p = personaRes.rows[0];

  return {
    nombreCompleto: p.nombre_completo,
    correo: p.correo,
    telefono: p.telefono,
    carreras,
    periodoActivo,
  };
}

/**
 * Actualiza únicamente el teléfono de contacto del jefe autenticado.
 * Se ejecuta en withUserTransaction para que la auditoría registre al usuario real.
 */
export async function updateJefeTelefono(
  usuarioId: string,
  personaId: string,
  telefono: string,
  carreraIds: readonly string[]
): Promise<JefePerfil> {
  assertCarreraIds(carreraIds);

  await withUserTransaction(usuarioId, async (client) => {
    const res = await client.query(
      `UPDATE nucleo.personas SET telefono = $1 WHERE persona_id = $2 RETURNING persona_id`,
      [telefono, personaId]
    );
    if (res.rows.length === 0) {
      throw new AppClientError('No se encontró el expediente de la persona autenticada', 404);
    }
  });

  return getJefePerfil(personaId, carreraIds);
}

/**
 * Métricas reales del dashboard dentro de las carreras del jefe y el periodo activo.
 */
export async function getJefeResumen(carreraIds: readonly string[]): Promise<JefeResumen> {
  assertCarreraIds(carreraIds);

  const periodoActivo = await getPeriodoActivo();

  const res = await query<Record<string, string | number | null>>(
    `SELECT
       (SELECT count(DISTINCT ac.alumno_id)
          FROM academico.alumnos_carreras ac
          JOIN academico.alumnos a ON a.alumno_id = ac.alumno_id
         WHERE ac.carrera_id = ANY($1::uuid[]) AND ac.fecha_fin IS NULL AND a.estado = 'ACTIVO'
       ) AS alumnos_activos,
       (SELECT count(DISTINCT pc.profesor_id)
          FROM academico.profesores_carreras pc
          JOIN academico.profesores pr ON pr.profesor_id = pc.profesor_id
         WHERE pc.carrera_id = ANY($1::uuid[]) AND pc.fecha_fin IS NULL AND pr.estado = 'ACTIVO'
       ) AS profesores_activos,
       (SELECT count(*) FROM academico.grupos g
         WHERE g.carrera_id = ANY($1::uuid[]) AND g.periodo_academico_id = $2) AS grupos_total,
       (SELECT count(*) FROM academico.grupos g
         WHERE g.carrera_id = ANY($1::uuid[]) AND g.periodo_academico_id = $2 AND g.estado = 'PLANEADO') AS grupos_planeados,
       (SELECT count(*) FROM academico.grupos g
         WHERE g.carrera_id = ANY($1::uuid[]) AND g.periodo_academico_id = $2 AND g.estado = 'ABIERTO') AS grupos_abiertos,
       (SELECT count(*) FROM academico.grupos g
         WHERE g.carrera_id = ANY($1::uuid[]) AND g.periodo_academico_id = $2 AND g.estado = 'CERRADO') AS grupos_cerrados,
       (SELECT count(*) FROM academico.grupos g
         WHERE g.carrera_id = ANY($1::uuid[]) AND g.periodo_academico_id = $2 AND g.estado = 'CANCELADO') AS grupos_cancelados,
       (SELECT COALESCE(sum(o.inscritos), 0)
          FROM academico.v_ocupacion_grupo o
          JOIN academico.grupos g ON g.grupo_id = o.grupo_id
         WHERE g.carrera_id = ANY($1::uuid[]) AND g.periodo_academico_id = $2 AND g.estado <> 'CANCELADO'
       ) AS inscritos,
       (SELECT COALESCE(sum(g.cupo_maximo), 0)
          FROM academico.grupos g
         WHERE g.carrera_id = ANY($1::uuid[]) AND g.periodo_academico_id = $2 AND g.estado <> 'CANCELADO'
       ) AS cupo_total,
       (SELECT count(*) FROM academico.grupos g
         WHERE g.carrera_id = ANY($1::uuid[]) AND g.periodo_academico_id = $2 AND g.estado <> 'CANCELADO'
           AND NOT EXISTS (SELECT 1 FROM academico.asignaciones_profesor_grupo apg
                            WHERE apg.grupo_id = g.grupo_id AND apg.revocado_en IS NULL)
       ) AS grupos_sin_profesor,
       (SELECT count(DISTINCT s.solicitud_id)
          FROM solicitudes.solicitudes s
          JOIN seguridad.usuarios u ON u.usuario_id = s.solicitante_usuario_id
          JOIN academico.alumnos a ON a.persona_id = u.persona_id
          JOIN academico.alumnos_carreras ac ON ac.alumno_id = a.alumno_id AND ac.fecha_fin IS NULL
         WHERE ac.carrera_id = ANY($1::uuid[]) AND s.estado IN ('PENDIENTE', 'EN_REVISION')
       ) AS solicitudes_pendientes`,
    [carreraIds, periodoActivo?.periodoAcademicoId ?? null]
  );

  const r = res.rows[0] ?? {};
  return {
    periodoActivo,
    alumnosActivos: toInt(r.alumnos_activos),
    profesoresActivos: toInt(r.profesores_activos),
    grupos: {
      total: toInt(r.grupos_total),
      planeados: toInt(r.grupos_planeados),
      abiertos: toInt(r.grupos_abiertos),
      cerrados: toInt(r.grupos_cerrados),
      cancelados: toInt(r.grupos_cancelados),
    },
    inscritos: toInt(r.inscritos),
    cupoTotal: toInt(r.cupo_total),
    gruposSinProfesor: toInt(r.grupos_sin_profesor),
    solicitudesPendientes: toInt(r.solicitudes_pendientes),
  };
}

/**
 * Grupos de las carreras del jefe en un periodo (por defecto, el activo), con materia,
 * profesor asignado vigente, horarios/aulas y ocupación.
 */
export async function getJefeGrupos(
  carreraIds: readonly string[],
  periodoId?: string
): Promise<JefeGruposResponse> {
  assertCarreraIds(carreraIds);

  const periodo = periodoId ? await getPeriodoById(periodoId) : await getPeriodoActivo();
  if (!periodo) {
    return { periodo: null, grupos: [] };
  }

  const res = await query<{
    grupo_id: string;
    clave_grupo: string;
    estado: JefeGrupo['estado'];
    cupo_maximo: number | null;
    numero_parciales: number;
    inscritos: string | number;
    lugares_disponibles: string | number | null;
    carrera_codigo: string;
    carrera_materia_id: string;
    materia_codigo: string;
    materia_nombre: string;
    semestre: number | null;
    profesor_id: string | null;
    numero_empleado: string | null;
    profesor_nombre: string | null;
    horarios: JefeGrupoHorario[] | null;
  }>(
    `SELECT
       g.grupo_id, g.clave_grupo, g.estado, g.cupo_maximo, g.numero_parciales,
       o.inscritos, o.lugares_disponibles,
       c.codigo AS carrera_codigo,
       cm.carrera_materia_id, m.codigo AS materia_codigo, m.nombre AS materia_nombre, cm.semestre,
       prof.profesor_id, prof.numero_empleado, prof.nombre_completo AS profesor_nombre,
       h.horarios
     FROM academico.grupos g
     JOIN nucleo.carreras c ON c.carrera_id = g.carrera_id
     JOIN academico.carreras_materias cm ON cm.carrera_materia_id = g.carrera_materia_id
     JOIN academico.materias m ON m.materia_id = cm.materia_id
     JOIN academico.v_ocupacion_grupo o ON o.grupo_id = g.grupo_id
     LEFT JOIN LATERAL (
       SELECT pr.profesor_id, pr.numero_empleado, pe.nombre_completo
         FROM academico.asignaciones_profesor_grupo apg
         JOIN academico.profesores pr ON pr.profesor_id = apg.profesor_id
         JOIN nucleo.personas pe ON pe.persona_id = pr.persona_id
        WHERE apg.grupo_id = g.grupo_id AND apg.revocado_en IS NULL
        ORDER BY apg.asignado_en DESC
        LIMIT 1
     ) prof ON true
     LEFT JOIN LATERAL (
       SELECT json_agg(json_build_object(
                'diaSemana', s.dia_semana,
                'horaInicio', to_char(s.hora_inicio, 'HH24:MI'),
                'horaFin', to_char(s.hora_fin, 'HH24:MI'),
                'aula', s.aula
              ) ORDER BY s.dia_semana, s.hora_inicio) AS horarios
         FROM academico.sesiones_grupo s
        WHERE s.grupo_id = g.grupo_id
     ) h ON true
     WHERE g.carrera_id = ANY($1::uuid[]) AND g.periodo_academico_id = $2
     ORDER BY cm.semestre NULLS LAST, m.codigo, g.clave_grupo`,
    [carreraIds, periodo.periodoAcademicoId]
  );

  return {
    periodo,
    grupos: res.rows.map((r) => ({
      grupoId: r.grupo_id,
      claveGrupo: r.clave_grupo,
      estado: r.estado,
      cupoMaximo: r.cupo_maximo,
      numeroParciales: r.numero_parciales,
      inscritos: toInt(r.inscritos),
      lugaresDisponibles: r.lugares_disponibles === null ? null : toInt(r.lugares_disponibles),
      carreraCodigo: r.carrera_codigo,
      materia: {
        carreraMateriaId: r.carrera_materia_id,
        codigo: r.materia_codigo,
        nombre: r.materia_nombre,
        semestre: r.semestre,
      },
      profesor: r.profesor_id
        ? {
            profesorId: r.profesor_id,
            numeroEmpleado: r.numero_empleado ?? '',
            nombreCompleto: r.profesor_nombre ?? '',
          }
        : null,
      horarios: r.horarios ?? [],
    })),
  };
}

/**
 * Profesores con adscripción vigente a las carreras del jefe y su carga en el periodo activo.
 * Solo expone datos institucionales (sin CURP ni teléfono personal).
 */
export async function getJefeProfesores(carreraIds: readonly string[]): Promise<JefeProfesor[]> {
  assertCarreraIds(carreraIds);

  const periodoActivo = await getPeriodoActivo();

  const res = await query<{
    profesor_id: string;
    numero_empleado: string;
    nombre_completo: string;
    correo: string;
    estado: JefeProfesor['estado'];
    grupos_asignados: string | number;
  }>(
    `SELECT
       pr.profesor_id, pr.numero_empleado, pe.nombre_completo, pe.correo, pr.estado,
       (SELECT count(*)
          FROM academico.asignaciones_profesor_grupo apg
          JOIN academico.grupos g ON g.grupo_id = apg.grupo_id
         WHERE apg.profesor_id = pr.profesor_id
           AND apg.revocado_en IS NULL
           AND g.carrera_id = ANY($1::uuid[])
           AND g.periodo_academico_id = $2
       ) AS grupos_asignados
     FROM academico.profesores pr
     JOIN nucleo.personas pe ON pe.persona_id = pr.persona_id
     WHERE EXISTS (
       SELECT 1 FROM academico.profesores_carreras pc
        WHERE pc.profesor_id = pr.profesor_id
          AND pc.carrera_id = ANY($1::uuid[])
          AND pc.fecha_fin IS NULL
     )
     ORDER BY pe.nombre_completo`,
    [carreraIds, periodoActivo?.periodoAcademicoId ?? null]
  );

  return res.rows.map((r) => ({
    profesorId: r.profesor_id,
    numeroEmpleado: r.numero_empleado,
    nombreCompleto: r.nombre_completo,
    correo: r.correo,
    estado: r.estado,
    gruposAsignadosPeriodoActivo: toInt(r.grupos_asignados),
  }));
}

/**
 * Catálogos necesarios para planear grupos: materias del plan de sus carreras y periodos.
 * Los periodos son un catálogo institucional (no pertenecen a una carrera).
 */
export async function getJefeCatalogos(carreraIds: readonly string[]): Promise<JefeCatalogos> {
  assertCarreraIds(carreraIds);

  const [materiasRes, periodosRes] = await Promise.all([
    query<{
      carrera_materia_id: string;
      carrera_codigo: string;
      codigo: string;
      nombre: string;
      creditos: number;
      semestre: number | null;
      es_obligatoria: boolean;
      estado: JefeMateriaPlan['estado'];
    }>(
      `SELECT cm.carrera_materia_id, c.codigo AS carrera_codigo, m.codigo, m.nombre, m.creditos,
              cm.semestre, cm.es_obligatoria, m.estado
         FROM academico.carreras_materias cm
         JOIN academico.materias m ON m.materia_id = cm.materia_id
         JOIN nucleo.carreras c ON c.carrera_id = cm.carrera_id
        WHERE cm.carrera_id = ANY($1::uuid[])
        ORDER BY cm.semestre NULLS LAST, m.codigo`,
      [carreraIds]
    ),
    query<PeriodoRow>(
      `SELECT ${PERIODO_COLUMNS} FROM academico.periodos_academicos ORDER BY fecha_inicio DESC`
    ),
  ]);

  return {
    materias: materiasRes.rows.map((r) => ({
      carreraMateriaId: r.carrera_materia_id,
      carreraCodigo: r.carrera_codigo,
      codigo: r.codigo,
      nombre: r.nombre,
      creditos: r.creditos,
      semestre: r.semestre,
      esObligatoria: r.es_obligatoria,
      estado: r.estado,
    })),
    periodos: periodosRes.rows.map(mapPeriodo),
  };
}

// ---------------------------------------------------------------------------
// Fase 3 — Solicitudes académicas de los alumnos de la carrera del jefe
// ---------------------------------------------------------------------------
//
// Ámbito: una solicitud pertenece a la carrera del jefe si el SOLICITANTE es un alumno con
// inscripción vigente (alumnos_carreras.fecha_fin IS NULL) en una de sus carreras.
// Ruta: solicitante_usuario_id → seguridad.usuarios.persona_id → academico.alumnos → alumnos_carreras.

export type SolicitudEstado = 'PENDIENTE' | 'EN_REVISION' | 'APROBADA' | 'RECHAZADA' | 'CANCELADA';
export type SolicitudEstadoDestino = 'EN_REVISION' | 'APROBADA' | 'RECHAZADA';

export const SOLICITUD_ESTADOS_FINALES: readonly SolicitudEstado[] = ['APROBADA', 'RECHAZADA', 'CANCELADA'];

export interface JefeSolicitudItem {
  solicitudId: string;
  folio: string;
  tipoCodigo: string;
  tipoNombre: string;
  estado: SolicitudEstado;
  solicitadaEn: string;
  resueltaEn: string | null;
  /** Comentario del alumno al crearla. */
  observaciones: string | null;
  /** Nota de quien la resolvió (o la pasó a revisión). */
  notasResolucion: string | null;
  alumno: { nombreCompleto: string; matricula: string | null; carreraCodigo: string };
}

export interface JefeSolicitudHistorial {
  estadoAnterior: SolicitudEstado | null;
  estadoNuevo: SolicitudEstado;
  cambiadoEn: string;
  cambiadoPor: string | null;
  notas: string | null;
}

export interface JefeSolicitudDetalle extends JefeSolicitudItem {
  alumno: JefeSolicitudItem['alumno'] & { correo: string; carreraNombre: string };
  resueltaPor: string | null;
  historial: JefeSolicitudHistorial[];
}

/**
 * Subconsulta de ámbito: carrera vigente del alumno solicitante que además sea del jefe.
 * Si el alumno no es de sus carreras, sc.carrera_codigo queda NULL.
 */
const SCOPE_LATERAL = `
  LEFT JOIN LATERAL (
    SELECT c.codigo AS carrera_codigo, c.nombre AS carrera_nombre
      FROM academico.alumnos_carreras ac
      JOIN nucleo.carreras c ON c.carrera_id = ac.carrera_id
     WHERE ac.alumno_id = a.alumno_id
       AND ac.fecha_fin IS NULL
       AND ac.carrera_id = ANY($1::uuid[])
     ORDER BY c.codigo
     LIMIT 1
  ) sc ON true`;

function folioDe(solicitudId: string): string {
  return `SOL-${solicitudId.slice(0, 8).toUpperCase()}`;
}

type SolicitudRow = {
  solicitud_id: string;
  tipo_codigo: string;
  tipo_nombre: string;
  estado: SolicitudEstado;
  solicitada_en: string;
  resuelta_en: string | null;
  observaciones: string | null;
  notas_resolucion: string | null;
  alumno_nombre: string;
  matricula: string | null;
  carrera_codigo: string | null;
};

function mapSolicitud(r: SolicitudRow): JefeSolicitudItem {
  return {
    solicitudId: r.solicitud_id,
    folio: folioDe(r.solicitud_id),
    tipoCodigo: r.tipo_codigo,
    tipoNombre: r.tipo_nombre,
    estado: r.estado,
    solicitadaEn: r.solicitada_en,
    resueltaEn: r.resuelta_en,
    observaciones: r.observaciones,
    notasResolucion: r.notas_resolucion,
    alumno: { nombreCompleto: r.alumno_nombre, matricula: r.matricula, carreraCodigo: r.carrera_codigo ?? '' },
  };
}

/**
 * Lista las solicitudes de alumnos de las carreras del jefe (abiertas primero).
 * Los filtros llegan ya validados por la ruta (estado del catálogo, código de tipo).
 */
export async function listJefeSolicitudes(
  carreraIds: readonly string[],
  filtros: { estado?: SolicitudEstado; tipo?: string } = {}
): Promise<JefeSolicitudItem[]> {
  assertCarreraIds(carreraIds);

  const res = await query<SolicitudRow>(
    `SELECT s.solicitud_id, ts.codigo AS tipo_codigo, ts.nombre AS tipo_nombre, s.estado,
            s.solicitada_en, s.resuelta_en, s.observaciones, s.notas_resolucion,
            p.nombre_completo AS alumno_nombre, a.matricula, sc.carrera_codigo
       FROM solicitudes.solicitudes s
       JOIN solicitudes.tipos_solicitud ts ON ts.tipo_solicitud_id = s.tipo_solicitud_id
       JOIN seguridad.usuarios u ON u.usuario_id = s.solicitante_usuario_id
       JOIN nucleo.personas p ON p.persona_id = u.persona_id
       JOIN academico.alumnos a ON a.persona_id = u.persona_id
       ${SCOPE_LATERAL}
      WHERE sc.carrera_codigo IS NOT NULL
        AND ($2::text IS NULL OR s.estado = $2)
        AND ($3::text IS NULL OR ts.codigo = $3)
      ORDER BY CASE WHEN s.estado IN ('PENDIENTE', 'EN_REVISION') THEN 0 ELSE 1 END,
               s.solicitada_en DESC
      LIMIT 200`,
    [carreraIds, filtros.estado ?? null, filtros.tipo ?? null]
  );

  return res.rows.map(mapSolicitud);
}

/**
 * Detalle + historial de una solicitud.
 * 404 si no existe; 403 si existe pero el alumno no es de sus carreras (IDOR/BOLA).
 * En el 403 no se devuelve ningún dato de la solicitud.
 */
export async function getJefeSolicitud(
  carreraIds: readonly string[],
  solicitudId: string
): Promise<JefeSolicitudDetalle> {
  assertCarreraIds(carreraIds);

  const res = await query<
    SolicitudRow & { alumno_correo: string; carrera_nombre: string | null; resuelta_por_nombre: string | null }
  >(
    `SELECT s.solicitud_id, ts.codigo AS tipo_codigo, ts.nombre AS tipo_nombre, s.estado,
            s.solicitada_en, s.resuelta_en, s.observaciones, s.notas_resolucion,
            p.nombre_completo AS alumno_nombre, p.correo AS alumno_correo, a.matricula,
            sc.carrera_codigo, sc.carrera_nombre, rp.nombre_completo AS resuelta_por_nombre
       FROM solicitudes.solicitudes s
       JOIN solicitudes.tipos_solicitud ts ON ts.tipo_solicitud_id = s.tipo_solicitud_id
       JOIN seguridad.usuarios u ON u.usuario_id = s.solicitante_usuario_id
       JOIN nucleo.personas p ON p.persona_id = u.persona_id
       LEFT JOIN academico.alumnos a ON a.persona_id = u.persona_id
       ${SCOPE_LATERAL}
       LEFT JOIN seguridad.usuarios ru ON ru.usuario_id = s.resuelta_por_usuario_id
       LEFT JOIN nucleo.personas rp ON rp.persona_id = ru.persona_id
      WHERE s.solicitud_id = $2`,
    [carreraIds, solicitudId]
  );

  const row = res.rows[0];
  if (!row) {
    throw new AppClientError('La solicitud no existe', 404);
  }
  if (!row.carrera_codigo) {
    throw new AppClientError('La solicitud no pertenece a un alumno de su carrera', 403);
  }

  const hist = await query<{
    estado_anterior: SolicitudEstado | null;
    estado_nuevo: SolicitudEstado;
    cambiado_en: string;
    cambiado_por: string | null;
    notas: string | null;
  }>(
    `SELECT h.estado_anterior, h.estado_nuevo, h.cambiado_en, p.nombre_completo AS cambiado_por, h.notas
       FROM solicitudes.historial_estado_solicitud h
       LEFT JOIN seguridad.usuarios u ON u.usuario_id = h.cambiado_por_usuario_id
       LEFT JOIN nucleo.personas p ON p.persona_id = u.persona_id
      WHERE h.solicitud_id = $1
      ORDER BY h.cambiado_en ASC, h.historial_solicitud_id ASC`,
    [solicitudId]
  );

  const base = mapSolicitud(row);
  return {
    ...base,
    alumno: { ...base.alumno, correo: row.alumno_correo, carreraNombre: row.carrera_nombre ?? '' },
    resueltaPor: row.resuelta_por_nombre,
    historial: hist.rows.map((h) => ({
      estadoAnterior: h.estado_anterior,
      estadoNuevo: h.estado_nuevo,
      cambiadoEn: h.cambiado_en,
      cambiadoPor: h.cambiado_por,
      notas: h.notas,
    })),
  };
}

/** Códigos de PostgreSQL de violación de integridad (CHECK / trigger de solicitud inmutable). */
const PG_INTEGRITY_CODES = new Set(['23000', '23514']);

/**
 * Cambia el estado de una solicitud: PENDIENTE → EN_REVISION, o PENDIENTE/EN_REVISION →
 * APROBADA/RECHAZADA. Los estados finales no se tocan (409).
 *
 * - Todo ocurre en withUserTransaction(usuarioId): el historial (trigger) registra al jefe real.
 * - SELECT ... FOR UPDATE bloquea la fila: dos jefes resolviendo a la vez no se pisan.
 * - El ámbito se revalida DENTRO de la transacción (no se confía en una consulta previa).
 * - La BD es la última barrera: ck_solicitudes_sin_autoresolucion y trg_solicitudes_resuelta_inmutable.
 */
export async function resolverJefeSolicitud(params: {
  usuarioId: string;
  carreraIds: readonly string[];
  solicitudId: string;
  estado: SolicitudEstadoDestino;
  notas: string | null;
}): Promise<JefeSolicitudDetalle> {
  const { usuarioId, carreraIds, solicitudId, estado, notas } = params;
  assertCarreraIds(carreraIds);

  if (estado === 'RECHAZADA' && !notas) {
    throw new AppClientError('Para rechazar una solicitud debe indicar el motivo', 400);
  }

  try {
    await withUserTransaction(usuarioId, async (client) => {
      const cur = await client.query<{
        estado: SolicitudEstado;
        solicitante_usuario_id: string;
        en_ambito: boolean;
      }>(
        `SELECT s.estado, s.solicitante_usuario_id,
                EXISTS (
                  SELECT 1
                    FROM seguridad.usuarios u
                    JOIN academico.alumnos a ON a.persona_id = u.persona_id
                    JOIN academico.alumnos_carreras ac ON ac.alumno_id = a.alumno_id AND ac.fecha_fin IS NULL
                   WHERE u.usuario_id = s.solicitante_usuario_id
                     AND ac.carrera_id = ANY($1::uuid[])
                ) AS en_ambito
           FROM solicitudes.solicitudes s
          WHERE s.solicitud_id = $2
          FOR UPDATE OF s`,
        [carreraIds, solicitudId]
      );

      const actual = cur.rows[0];
      if (!actual) {
        throw new AppClientError('La solicitud no existe', 404);
      }
      if (!actual.en_ambito) {
        throw new AppClientError('La solicitud no pertenece a un alumno de su carrera', 403);
      }
      if (actual.solicitante_usuario_id === usuarioId) {
        throw new AppClientError('No puede resolver una solicitud propia', 403);
      }
      if (SOLICITUD_ESTADOS_FINALES.includes(actual.estado)) {
        throw new AppClientError(`La solicitud ya está ${actual.estado} y no puede modificarse`, 409);
      }
      if (estado === 'EN_REVISION' && actual.estado === 'EN_REVISION') {
        throw new AppClientError('La solicitud ya está en revisión', 409);
      }

      if (estado === 'EN_REVISION') {
        await client.query(
          `UPDATE solicitudes.solicitudes
              SET estado = 'EN_REVISION', notas_resolucion = $2
            WHERE solicitud_id = $1`,
          [solicitudId, notas]
        );
      } else {
        await client.query(
          `UPDATE solicitudes.solicitudes
              SET estado = $2,
                  resuelta_en = now(),
                  resuelta_por_usuario_id = $3,
                  notas_resolucion = $4
            WHERE solicitud_id = $1`,
          [solicitudId, estado, usuarioId, notas]
        );
      }
    });
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    if (typeof code === 'string' && PG_INTEGRITY_CODES.has(code)) {
      // Mensaje genérico: no se filtran nombres de constraints ni detalles internos.
      throw new AppClientError('La base de datos rechazó el cambio de estado de la solicitud', 409);
    }
    throw error;
  }

  return getJefeSolicitud(carreraIds, solicitudId);
}
