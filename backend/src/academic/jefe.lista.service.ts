import { query } from '../config/database.js';
import { getJefeGrupoDetalle, type JefeGrupoDetalle } from './jefe.gestion.service.js';
import type { InscripcionEstado } from './jefe.inscripciones.service.js';

/**
 * Lista de grupo descargable del Jefe de Carrera (Docencia).
 *
 * Seguridad:
 *  - El ámbito lo valida getJefeGrupoDetalle (404 si no existe, 403 si es de otra carrera)
 *    ANTES de leer alumnos o calificaciones. Además, la consulta de alumnos vuelve a filtrar
 *    por las carreras de la sesión (defensa en profundidad).
 *  - Solo lectura: no hay ningún UPDATE/INSERT sobre datos académicos.
 *  - El CSV neutraliza la inyección de fórmulas (CWE-1236): una celda que empiece con
 *    = + - @ TAB o CR se antepone con ' para que Excel la trate como texto.
 *  - Cada descarga queda en auditoria.bitacora (quién, qué grupo, cuántos alumnos), sin datos personales.
 */

export interface JefeListaAlumno {
  numero: number;
  matricula: string;
  nombreCompleto: string;
  correo: string;
  estadoInscripcion: InscripcionEstado;
  /** Una posición por parcial (1..n); null si no está capturado. */
  parciales: Array<number | null>;
  calificacionFinal: number | null;
  estadoCalificacion: 'PENDIENTE' | 'CAPTURADA';
}

export interface JefeListaGrupo {
  grupo: JefeGrupoDetalle;
  numeroParciales: number;
  alumnos: JefeListaAlumno[];
}

function toNumOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function getJefeListaGrupo(carreraIds: readonly string[], grupoId: string): Promise<JefeListaGrupo> {
  // 404 / 403 / sin carrera asignada: se resuelve aquí, antes de leer datos de alumnos.
  const grupo = await getJefeGrupoDetalle(carreraIds, grupoId);

  const insc = await query<{
    inscripcion_id: string;
    matricula: string;
    nombre_completo: string;
    correo: string;
    estado: InscripcionEstado;
    valor_final: string | number | null;
    estado_final: 'PENDIENTE' | 'CAPTURADA' | null;
  }>(
    `SELECT i.inscripcion_id, a.matricula, p.nombre_completo, p.correo, i.estado,
            c.valor_calificacion AS valor_final, c.estado AS estado_final
       FROM academico.inscripciones i
       JOIN academico.alumnos a ON a.alumno_id = i.alumno_id
       JOIN nucleo.personas p ON p.persona_id = a.persona_id
       LEFT JOIN academico.calificaciones c ON c.inscripcion_id = i.inscripcion_id
      WHERE i.grupo_id = $1 AND i.carrera_id = ANY($2::uuid[])
      ORDER BY (i.estado = 'CANCELADA'), p.nombre_completo`,
    [grupoId, carreraIds]
  );

  const ids = insc.rows.map((r) => r.inscripcion_id);
  const parcRes = ids.length
    ? await query<{ inscripcion_id: string; numero_parcial: number; valor_calificacion: string | number | null }>(
        `SELECT cp.inscripcion_id, cp.numero_parcial, cp.valor_calificacion
           FROM academico.calificaciones_parciales cp
          WHERE cp.inscripcion_id = ANY($1::uuid[]) AND cp.estado = 'CAPTURADA'`,
        [ids]
      )
    : { rows: [] };

  // Si el número de parciales del grupo se redujo después de capturar, no se oculta ninguna calificación.
  const maxCapturado = parcRes.rows.reduce((m, r) => Math.max(m, Number(r.numero_parcial) || 0), 0);
  const numeroParciales = Math.max(grupo.numeroParciales, maxCapturado);

  const parciales = new Map<string, Array<number | null>>();
  for (const r of parcRes.rows) {
    const lista = parciales.get(r.inscripcion_id) ?? Array.from({ length: numeroParciales }, () => null);
    const idx = Number(r.numero_parcial) - 1;
    if (idx >= 0 && idx < numeroParciales) lista[idx] = toNumOrNull(r.valor_calificacion);
    parciales.set(r.inscripcion_id, lista);
  }

  return {
    grupo,
    numeroParciales,
    alumnos: insc.rows.map((r, i) => ({
      numero: i + 1,
      matricula: r.matricula,
      nombreCompleto: r.nombre_completo,
      correo: r.correo,
      estadoInscripcion: r.estado,
      parciales: parciales.get(r.inscripcion_id) ?? Array.from({ length: numeroParciales }, () => null),
      calificacionFinal: r.estado_final === 'CAPTURADA' ? toNumOrNull(r.valor_final) : null,
      estadoCalificacion: r.estado_final === 'CAPTURADA' ? 'CAPTURADA' : 'PENDIENTE',
    })),
  };
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

const INICIO_FORMULA = /^[=+\-@\t\r]/;
const DIAS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

/** Celda CSV segura: entre comillas, comillas internas duplicadas y sin fórmulas ejecutables. */
export function celdaCsv(valor: unknown): string {
  let texto = valor === null || valor === undefined ? '' : String(valor);
  if (INICIO_FORMULA.test(texto)) texto = `'${texto}`;
  return `"${texto.replace(/"/g, '""')}"`;
}

function filaCsv(celdas: unknown[]): string {
  return celdas.map(celdaCsv).join(',');
}

/** Nombre de archivo sin caracteres que permitan inyectar cabeceras o rutas. */
export function nombreArchivoLista(lista: JefeListaGrupo): string {
  const limpio = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'grupo';
  return `lista_${limpio(lista.grupo.claveGrupo)}_${limpio(lista.grupo.periodo.codigo)}.csv`;
}

export function listaGrupoToCsv(lista: JefeListaGrupo, meta: { generadoPor: string; generadoEn: Date }): string {
  const g = lista.grupo;
  const titular = g.profesorVigente
    ? `${g.profesorVigente.nombreCompleto} (No. empleado ${g.profesorVigente.numeroEmpleado})`
    : 'Sin profesor titular asignado';
  const horario = g.sesiones.length
    ? g.sesiones
        .map((s) => `${DIAS[s.diaSemana] ?? s.diaSemana} ${s.horaInicio}-${s.horaFin}${s.aula ? ` ${s.aula}` : ''}`)
        .join('; ')
    : 'Sin horario asignado';

  const encabezado: unknown[][] = [
    ['Lista de grupo'],
    ['Carrera', g.carreraCodigo],
    ['Materia', `${g.materia.codigo} ${g.materia.nombre}`],
    ['Créditos', g.materia.creditos],
    ['Grupo', g.claveGrupo],
    ['Periodo', `${g.periodo.codigo} (${g.periodo.estado})`],
    ['Estado del grupo', g.estado],
    ['Profesor titular', titular],
    ['Horario', horario],
    ['Inscritos / cupo', `${g.inscritos} / ${g.cupoMaximo ?? 'sin límite'}`],
    ['Generado por', meta.generadoPor],
    ['Generado en', meta.generadoEn.toISOString()],
    [],
  ];

  const columnasParciales = Array.from({ length: lista.numeroParciales }, (_, i) => `Parcial ${i + 1}`);
  const tabla: unknown[][] = [
    ['#', 'Matrícula', 'Nombre', 'Correo', 'Estado inscripción', ...columnasParciales, 'Calificación final', 'Estado calificación'],
    ...lista.alumnos.map((a) => [
      a.numero,
      a.matricula,
      a.nombreCompleto,
      a.correo,
      a.estadoInscripcion,
      ...a.parciales.map((p) => (p === null ? '' : p)),
      a.calificacionFinal === null ? '' : a.calificacionFinal,
      a.estadoCalificacion,
    ]),
  ];
  if (lista.alumnos.length === 0) tabla.push(['Sin alumnos inscritos']);

  // BOM para que Excel abra el archivo como UTF-8 (acentos) y CRLF como fin de línea (RFC 4180).
  return '﻿' + [...encabezado, ...tabla].map(filaCsv).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------------------
// Auditoría
// ---------------------------------------------------------------------------

export const ACCION_DESCARGA_LISTA = 'JEFE_LISTA_GRUPO_DESCARGA';

/**
 * Registra la descarga en auditoria.bitacora. Solo identificadores y conteos: nunca nombres,
 * correos ni calificaciones (la propia tabla lo prohíbe en su comentario).
 */
export async function registrarAuditoriaLista(params: {
  usuarioId: string | null;
  grupoId: string;
  resultado: 'EXITO' | 'DENEGADO';
  direccionIp?: string;
  agenteUsuario?: string;
  metadatos: Record<string, string | number | boolean>;
}): Promise<void> {
  const ip = params.direccionIp?.replace(/^::ffff:/, '') || null;
  await query(
    `INSERT INTO auditoria.bitacora (
       actor_usuario_id, codigo_accion, tipo_recurso, recurso_id, resultado, direccion_ip, agente_usuario, metadatos
     ) VALUES ($1, $2, 'GRUPO', $3, $4, $5::inet, $6, $7::jsonb)`,
    [
      params.usuarioId,
      ACCION_DESCARGA_LISTA,
      params.grupoId,
      params.resultado,
      ip,
      params.agenteUsuario?.slice(0, 300) ?? null,
      JSON.stringify(params.metadatos),
    ]
  );
}
