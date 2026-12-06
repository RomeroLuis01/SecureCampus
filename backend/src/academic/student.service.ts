import { query, withUserTransaction } from '../config/database.js';
import { AppClientError } from '../middleware/errorHandler.js';
import { roundToDecimals } from './grade.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHONE_REGEX = /^[0-9+\-()\s.]+$/;

export interface PartialGradeItem {
  numeroParcial: number;
  valor: number | null;
  estado: 'PENDIENTE' | 'CAPTURADA';
}

export interface SubjectGradeItem {
  inscripcionId: string;
  codigo: string;
  asignatura: string;
  creditos: number;
  profesor: string;
  claveGrupo: string;
  numeroParciales?: number;
  parciales?: PartialGradeItem[];
  estadoInscripcion: string;
  calificacionFinal: number | null;
  estadoCalificacion: 'PENDIENTE' | 'CAPTURADA';
  estado: 'APROBADA' | 'REPROBADA' | 'PENDIENTE';
}

export interface AcademicPeriodGrades {
  periodoId: string;
  codigo: string;
  nombre: string;
  esActivo: boolean;
  materias: SubjectGradeItem[];
  resumen: {
    promedio: number | null;
    creditosAprobados: number;
    totalMaterias: number;
  };
}

export interface StudentGradesResponse {
  matricula: string | null;
  alumnoNombre: string | null;
  periodos: AcademicPeriodGrades[];
  resumenGeneral: {
    promedioGeneral: number | null;
    creditosTotalesAprobados: number;
    totalMateriasCursadas: number;
  };
}

export interface StudentCareerInfo {
  carreraId: string;
  codigo: string;
  nombre: string;
  fechaInicio: string;
}

export interface StudentPeriodInfo {
  periodoAcademicoId: string;
  codigo: string;
  nombre: string;
  fechaInicio: string;
  fechaFin: string;
  estado: 'PLANEADO' | 'ACTIVO' | 'CERRADO' | 'CANCELADO';
}

export interface StudentProfileResponse {
  nombreCompleto: string;
  correo: string;
  telefono: string | null;
  matricula: string;
  fechaIngreso: string | null;
  estado: 'ACTIVO' | 'INACTIVO' | 'EGRESADO' | 'BAJA';
  carreraActual: StudentCareerInfo | null;
  periodoActual: StudentPeriodInfo | null;
}

export interface UpdateStudentProfileInput {
  telefono: string;
}

export interface StudentGroupSchedule {
  diaSemana: number;
  nombreDia: string;
  horaInicio: string;
  horaFin: string;
  aula: string | null;
}

export interface StudentDashboardSubject {
  inscripcionId: string;
  grupoId: string;
  claveGrupo: string;
  codigo: string;
  asignatura: string;
  creditos: number;
  semestre: number | null;
  profesor: string;
  numeroParciales: number;
  estadoInscripcion: 'INSCRITO' | 'COMPLETADA';
  calificacionFinal: number | null;
  estadoCalificacion: 'PENDIENTE' | 'CAPTURADA';
  estadoAprobacion: 'APROBADA' | 'REPROBADA' | 'PENDIENTE';
  horarios: StudentGroupSchedule[];
}

export interface StudentDashboardResponse {
  estudiante: {
    nombreCompleto: string;
    correo: string;
    matricula: string;
    fechaIngreso: string | null;
    estado: 'ACTIVO' | 'INACTIVO' | 'EGRESADO' | 'BAJA';
  };
  carreraActual: StudentCareerInfo | null;
  periodoActual: StudentPeriodInfo | null;
  materiasActuales: StudentDashboardSubject[];
  resumen: {
    totalMateriasActivas: number;
    creditosInscritos: number;
    creditosAprobadosAcumulados: number;
    totalMateriasCursadas: number;
    promedioGeneral: number | null;
  };
}

function validateUuid(value: string, label: string): string {
  if (!value || typeof value !== 'string' || !UUID_REGEX.test(value.trim())) {
    throw new AppClientError(`${label} inválido`, 400);
  }
  return value.trim();
}

function normalizeAndValidatePhone(rawPhone: string): string {
  if (typeof rawPhone !== 'string') {
    throw new AppClientError('El teléfono de contacto es obligatorio', 400);
  }
  const trimmed = rawPhone.trim();
  if (trimmed.length < 7 || trimmed.length > 30) {
    throw new AppClientError('El teléfono debe tener entre 7 y 30 caracteres', 400);
  }
  if (!PHONE_REGEX.test(trimmed)) {
    throw new AppClientError('El teléfono contiene caracteres no válidos', 400);
  }
  return trimmed;
}

async function getActivePeriod(): Promise<StudentPeriodInfo | null> {
  const periodRes = await query<{
    periodo_academico_id: string;
    codigo: string;
    nombre: string;
    fecha_inicio: string;
    fecha_fin: string;
    estado: 'PLANEADO' | 'ACTIVO' | 'CERRADO' | 'CANCELADO';
  }>(
    `SELECT
       periodo_academico_id,
       codigo,
       nombre,
       fecha_inicio::text AS fecha_inicio,
       fecha_fin::text AS fecha_fin,
       estado
     FROM academico.periodos_academicos
     WHERE estado = 'ACTIVO'
     ORDER BY fecha_inicio DESC
     LIMIT 1`
  );

  if (periodRes.rows.length === 0) {
    return null;
  }

  const p = periodRes.rows[0];
  return {
    periodoAcademicoId: p.periodo_academico_id,
    codigo: p.codigo,
    nombre: p.nombre,
    fechaInicio: p.fecha_inicio,
    fechaFin: p.fecha_fin,
    estado: p.estado,
  };
}

/**
 * Obtiene el perfil personal y académico del alumno autenticado (nunca desde IDs del cliente).
 * No expone CURP ni credenciales.
 */
export async function getStudentProfile(personaId: string): Promise<StudentProfileResponse> {
  const normalizedPersonaId = validateUuid(personaId, 'Identidad de estudiante');

  const studentRes = await query<{
    alumno_id: string;
    matricula: string;
    fecha_ingreso: string | null;
    estado: 'ACTIVO' | 'INACTIVO' | 'EGRESADO' | 'BAJA';
    nombre_completo: string;
    correo: string;
    telefono: string | null;
    carrera_id: string | null;
    carrera_codigo: string | null;
    carrera_nombre: string | null;
    carrera_fecha_inicio: string | null;
  }>(
    `SELECT
       a.alumno_id,
       a.matricula,
       a.fecha_ingreso::text AS fecha_ingreso,
       a.estado,
       pe.nombre_completo,
       pe.correo,
       pe.telefono,
       c.carrera_id,
       c.codigo AS carrera_codigo,
       c.nombre AS carrera_nombre,
       ac.fecha_inicio::text AS carrera_fecha_inicio
     FROM academico.alumnos a
     JOIN nucleo.personas pe ON pe.persona_id = a.persona_id
     LEFT JOIN academico.alumnos_carreras ac
       ON ac.alumno_id = a.alumno_id
      AND ac.fecha_fin IS NULL
     LEFT JOIN nucleo.carreras c ON c.carrera_id = ac.carrera_id
     WHERE a.persona_id = $1`,
    [normalizedPersonaId]
  );

  if (studentRes.rows.length === 0) {
    throw new AppClientError('No se encontró expediente de estudiante asociado al usuario', 404);
  }

  const row = studentRes.rows[0];
  const periodoActual = await getActivePeriod();

  return {
    nombreCompleto: row.nombre_completo,
    correo: row.correo,
    telefono: row.telefono ?? null,
    matricula: row.matricula,
    fechaIngreso: row.fecha_ingreso ?? null,
    estado: row.estado,
    carreraActual:
      row.carrera_id && row.carrera_codigo && row.carrera_nombre && row.carrera_fecha_inicio
        ? {
            carreraId: row.carrera_id,
            codigo: row.carrera_codigo,
            nombre: row.carrera_nombre,
            fechaInicio: row.carrera_fecha_inicio,
          }
        : null,
    periodoActual,
  };
}

/**
 * Actualiza únicamente el teléfono de contacto del alumno autenticado dentro de una transacción.
 */
export async function updateStudentProfile(
  usuarioId: string,
  personaId: string,
  input: UpdateStudentProfileInput
): Promise<StudentProfileResponse> {
  const normalizedUsuarioId = validateUuid(usuarioId, 'Identidad de usuario');
  const normalizedPersonaId = validateUuid(personaId, 'Identidad de estudiante');
  const normalizedPhone = normalizeAndValidatePhone(input.telefono);

  const updated = await withUserTransaction(normalizedUsuarioId, async (client) => {
    const studentRes = await client.query<{
      alumno_id: string;
      matricula: string;
      fecha_ingreso: string | null;
      estado: 'ACTIVO' | 'INACTIVO' | 'EGRESADO' | 'BAJA';
      nombre_completo: string;
      correo: string;
    }>(
      `SELECT
         a.alumno_id,
         a.matricula,
         a.fecha_ingreso::text AS fecha_ingreso,
         a.estado,
         pe.nombre_completo,
         pe.correo
       FROM academico.alumnos a
       JOIN nucleo.personas pe ON pe.persona_id = a.persona_id
       WHERE a.persona_id = $1
       FOR SHARE OF a`,
      [normalizedPersonaId]
    );

    if (studentRes.rows.length === 0) {
      throw new AppClientError('No se encontró expediente de estudiante asociado al usuario', 404);
    }

    const student = studentRes.rows[0];
    if (student.estado !== 'ACTIVO') {
      throw new AppClientError('Acceso denegado: solo alumnos activos pueden actualizar su perfil', 403);
    }

    const updateRes = await client.query<{ telefono: string | null }>(
      `UPDATE nucleo.personas
       SET telefono = $1
       WHERE persona_id = $2
       RETURNING telefono`,
      [normalizedPhone, normalizedPersonaId]
    );

    const careerRes = await client.query<{
      carrera_id: string;
      codigo: string;
      nombre: string;
      fecha_inicio: string;
    }>(
      `SELECT
         c.carrera_id,
         c.codigo,
         c.nombre,
         ac.fecha_inicio::text AS fecha_inicio
       FROM academico.alumnos_carreras ac
       JOIN nucleo.carreras c ON c.carrera_id = ac.carrera_id
       WHERE ac.alumno_id = $1
         AND ac.fecha_fin IS NULL
       LIMIT 1`,
      [student.alumno_id]
    );

    const c = careerRes.rows[0];
    return {
      nombreCompleto: student.nombre_completo,
      correo: student.correo,
      telefono: updateRes.rows[0]?.telefono ?? normalizedPhone,
      matricula: student.matricula,
      fechaIngreso: student.fecha_ingreso ?? null,
      estado: student.estado,
      carreraActual: c
        ? {
            carreraId: c.carrera_id,
            codigo: c.codigo,
            nombre: c.nombre,
            fechaInicio: c.fecha_inicio,
          }
        : null,
    };
  });

  const periodoActual = await getActivePeriod();
  return {
    ...updated,
    periodoActual,
  };
}

/**
 * Obtiene el dashboard completo del alumno autenticado:
 * datos académicos, carrera vigente, periodo activo, materias inscritas con horarios y resumen real.
 */
export async function getStudentDashboardByPersonaId(
  personaId: string
): Promise<StudentDashboardResponse> {
  const normalizedPersonaId = validateUuid(personaId, 'Identidad de estudiante');

  const profile = await getStudentProfile(normalizedPersonaId);
  const gradesData = await getStudentGradesByPersonaId(normalizedPersonaId);

  let materiasActuales: StudentDashboardSubject[] = [];

  if (profile.periodoActual) {
    const enrolledRes = await query<{
      inscripcion_id: string;
      grupo_id: string;
      clave_grupo: string;
      materia_codigo: string;
      materia_nombre: string;
      materia_creditos: number;
      semestre: number | null;
      numero_parciales: number;
      inscripcion_estado: 'INSCRITO' | 'COMPLETADA';
      valor_calificacion: string | number | null;
      calificacion_estado: string | null;
      profesor_nombre: string;
    }>(
      `SELECT
         i.inscripcion_id,
         g.grupo_id,
         g.clave_grupo,
         m.codigo AS materia_codigo,
         m.nombre AS materia_nombre,
         m.creditos AS materia_creditos,
         cm.semestre,
         COALESCE(g.numero_parciales, 3) AS numero_parciales,
         i.estado AS inscripcion_estado,
         cal.valor_calificacion,
         cal.estado AS calificacion_estado,
         COALESCE(prof_info.nombre_completo, 'Por asignar') AS profesor_nombre
       FROM academico.alumnos a
       JOIN academico.inscripciones i ON i.alumno_id = a.alumno_id
       JOIN academico.grupos g ON g.grupo_id = i.grupo_id
       JOIN academico.carreras_materias cm ON cm.carrera_materia_id = g.carrera_materia_id
       JOIN academico.materias m ON m.materia_id = cm.materia_id
       LEFT JOIN academico.calificaciones cal ON cal.inscripcion_id = i.inscripcion_id
       LEFT JOIN LATERAL (
         SELECT prof_persona.nombre_completo
         FROM academico.asignaciones_profesor_grupo apg
         JOIN academico.profesores prof ON prof.profesor_id = apg.profesor_id
         JOIN nucleo.personas prof_persona ON prof_persona.persona_id = prof.persona_id
         WHERE apg.grupo_id = g.grupo_id
           AND apg.revocado_en IS NULL
         LIMIT 1
       ) prof_info ON true
       WHERE a.persona_id = $1
         AND g.periodo_academico_id = $2
         AND i.estado IN ('INSCRITO', 'COMPLETADA')
       ORDER BY m.codigo ASC, g.clave_grupo ASC`,
      [normalizedPersonaId, profile.periodoActual.periodoAcademicoId]
    );

    if (enrolledRes.rows.length > 0) {
      const groupIds = enrolledRes.rows.map((r) => r.grupo_id);
      const schedulesRes = await query<{
        grupo_id: string;
        dia_semana: number;
        nombre_dia: string;
        hora_inicio: string;
        hora_fin: string;
        aula: string | null;
      }>(
        `SELECT grupo_id, dia_semana, nombre_dia, hora_inicio::text, hora_fin::text, aula
         FROM academico.v_horario_grupo
         WHERE grupo_id = ANY($1::uuid[])
         ORDER BY grupo_id ASC, dia_semana ASC, hora_inicio ASC`,
        [groupIds]
      );

      const schedulesMap = new Map<string, StudentGroupSchedule[]>();
      for (const s of schedulesRes.rows) {
        if (!schedulesMap.has(s.grupo_id)) {
          schedulesMap.set(s.grupo_id, []);
        }
        schedulesMap.get(s.grupo_id)!.push({
          diaSemana: Number(s.dia_semana),
          nombreDia: s.nombre_dia,
          horaInicio: s.hora_inicio,
          horaFin: s.hora_fin,
          aula: s.aula ?? null,
        });
      }

      materiasActuales = enrolledRes.rows.map((row) => {
        let calificacionFinal: number | null = null;
        if (row.valor_calificacion !== null && row.valor_calificacion !== undefined) {
          const parsed = parseFloat(String(row.valor_calificacion));
          if (!Number.isNaN(parsed)) {
            calificacionFinal = Math.round(parsed);
          }
        }

        const estadoCalificacion: 'PENDIENTE' | 'CAPTURADA' =
          row.calificacion_estado === 'CAPTURADA' && calificacionFinal !== null
            ? 'CAPTURADA'
            : 'PENDIENTE';

        let estadoAprobacion: 'APROBADA' | 'REPROBADA' | 'PENDIENTE' = 'PENDIENTE';
        if (estadoCalificacion === 'CAPTURADA' && calificacionFinal !== null) {
          estadoAprobacion = calificacionFinal >= 70 ? 'APROBADA' : 'REPROBADA';
        }

        return {
          inscripcionId: row.inscripcion_id,
          grupoId: row.grupo_id,
          claveGrupo: row.clave_grupo,
          codigo: row.materia_codigo,
          asignatura: row.materia_nombre,
          creditos: Number(row.materia_creditos) || 0,
          semestre: row.semestre !== null ? Number(row.semestre) : null,
          profesor: row.profesor_nombre,
          numeroParciales: Number(row.numero_parciales) || 3,
          estadoInscripcion: row.inscripcion_estado,
          calificacionFinal,
          estadoCalificacion,
          estadoAprobacion,
          horarios: schedulesMap.get(row.grupo_id) || [],
        };
      });
    }
  }

  const creditosInscritos = materiasActuales.reduce((acc, m) => acc + m.creditos, 0);

  return {
    estudiante: {
      nombreCompleto: profile.nombreCompleto,
      correo: profile.correo,
      matricula: profile.matricula,
      fechaIngreso: profile.fechaIngreso,
      estado: profile.estado,
    },
    carreraActual: profile.carreraActual,
    periodoActual: profile.periodoActual,
    materiasActuales,
    resumen: {
      totalMateriasActivas: materiasActuales.length,
      creditosInscritos,
      creditosAprobadosAcumulados: gradesData.resumenGeneral.creditosTotalesAprobados,
      totalMateriasCursadas: gradesData.resumenGeneral.totalMateriasCursadas,
      promedioGeneral: gradesData.resumenGeneral.promedioGeneral,
    },
  };
}

/**
 * Obtiene todas las calificaciones del alumno autenticado (solo inscripciones no canceladas).
 * Escala institucional: 0–100, aprobatoria >= 70.
 */
export async function getStudentGradesByPersonaId(personaId: string): Promise<StudentGradesResponse> {
  if (!personaId || typeof personaId !== 'string' || !personaId.trim()) {
    throw new AppClientError('Identidad de estudiante inválida', 400);
  }
  const normalizedPersonaId = personaId.trim();

  const sql = `
    SELECT
      a.matricula,
      pe.nombre_completo AS alumno_nombre,
      pa.periodo_academico_id,
      pa.codigo AS periodo_codigo,
      pa.nombre AS periodo_nombre,
      pa.fecha_inicio AS periodo_fecha_inicio,
      pa.fecha_fin AS periodo_fecha_fin,
      pa.estado AS periodo_estado,
      m.materia_id,
      m.codigo AS materia_codigo,
      m.nombre AS materia_nombre,
      m.creditos AS materia_creditos,
      g.grupo_id,
      g.clave_grupo,
      COALESCE(g.numero_parciales, 3) AS numero_parciales,
      i.inscripcion_id,
      i.estado AS inscripcion_estado,
      cal.calificacion_id,
      cal.valor_calificacion,
      cal.estado AS calificacion_estado,
      cal.capturada_en,
      COALESCE(prof_info.nombre_completo, 'Por asignar') AS profesor_nombre
    FROM academico.alumnos a
    JOIN nucleo.personas pe ON pe.persona_id = a.persona_id
    JOIN academico.inscripciones i ON i.alumno_id = a.alumno_id
    JOIN academico.grupos g ON g.grupo_id = i.grupo_id
    JOIN academico.carreras_materias cm ON cm.carrera_materia_id = g.carrera_materia_id
    JOIN academico.materias m ON m.materia_id = cm.materia_id
    JOIN academico.periodos_academicos pa ON pa.periodo_academico_id = g.periodo_academico_id
    LEFT JOIN academico.calificaciones cal ON cal.inscripcion_id = i.inscripcion_id
    LEFT JOIN LATERAL (
      SELECT prof_persona.nombre_completo
      FROM academico.asignaciones_profesor_grupo apg
      JOIN academico.profesores prof ON prof.profesor_id = apg.profesor_id
      JOIN nucleo.personas prof_persona ON prof_persona.persona_id = prof.persona_id
      WHERE apg.grupo_id = g.grupo_id
        AND apg.revocado_en IS NULL
      LIMIT 1
    ) prof_info ON true
    WHERE a.persona_id = $1
      AND i.estado IN ('INSCRITO', 'COMPLETADA')
    ORDER BY pa.fecha_inicio DESC, m.codigo ASC
  `;

  const result = await query<{
    matricula: string;
    alumno_nombre: string;
    periodo_academico_id: string;
    periodo_codigo: string;
    periodo_nombre: string;
    periodo_fecha_inicio: string;
    periodo_fecha_fin: string;
    periodo_estado: string;
    materia_id: string;
    materia_codigo: string;
    materia_nombre: string;
    materia_creditos: number;
    grupo_id: string;
    clave_grupo: string;
    numero_parciales: number;
    inscripcion_id: string;
    inscripcion_estado: string;
    calificacion_id: string | null;
    valor_calificacion: string | number | null;
    calificacion_estado: string | null;
    capturada_en: string | null;
    profesor_nombre: string;
  }>(sql, [normalizedPersonaId]);

  if (result.rows.length === 0) {
    const studentInfo = await query<{ matricula: string; nombre_completo: string }>(
      `SELECT a.matricula, pe.nombre_completo
       FROM academico.alumnos a
       JOIN nucleo.personas pe ON pe.persona_id = a.persona_id
       WHERE a.persona_id = $1`,
      [normalizedPersonaId]
    );

    const matricula = studentInfo.rows[0]?.matricula ?? null;
    const alumnoNombre = studentInfo.rows[0]?.nombre_completo ?? null;

    return {
      matricula,
      alumnoNombre,
      periodos: [],
      resumenGeneral: {
        promedioGeneral: null,
        creditosTotalesAprobados: 0,
        totalMateriasCursadas: 0,
      },
    };
  }

  const matricula = result.rows[0].matricula;
  const alumnoNombre = result.rows[0].alumno_nombre;

  const enrollmentIds = result.rows.map((r) => r.inscripcion_id);
  const partialsMap = new Map<string, PartialGradeItem[]>();

  try {
    const partialsQuery = await query<{
      inscripcion_id: string;
      numero_parcial: number;
      valor_calificacion: string | number | null;
      estado: 'PENDIENTE' | 'CAPTURADA';
    }>(
      `SELECT inscripcion_id, numero_parcial, valor_calificacion, estado
       FROM academico.calificaciones_parciales
       WHERE inscripcion_id = ANY($1)
       ORDER BY numero_parcial ASC`,
      [enrollmentIds]
    );

    for (const p of partialsQuery.rows) {
      if (!partialsMap.has(p.inscripcion_id)) {
        partialsMap.set(p.inscripcion_id, []);
      }
      partialsMap.get(p.inscripcion_id)!.push({
        numeroParcial: p.numero_parcial,
        valor: p.valor_calificacion !== null ? parseFloat(String(p.valor_calificacion)) : null,
        estado: p.estado,
      });
    }
  } catch {
    // Si no existen parciales todavía, continúa sin fallar
  }

  const periodsMap = new Map<string, AcademicPeriodGrades>();

  let totalCalificacionesSum = 0;
  let totalCalificacionesCount = 0;
  let totalCreditosAprobados = 0;
  let totalMateriasCursadas = 0;

  for (const row of result.rows) {
    const periodId = row.periodo_academico_id;

    if (!periodsMap.has(periodId)) {
      periodsMap.set(periodId, {
        periodoId: periodId,
        codigo: row.periodo_codigo,
        nombre: row.periodo_nombre,
        esActivo: row.periodo_estado === 'ACTIVO',
        materias: [],
        resumen: {
          promedio: null,
          creditosAprobados: 0,
          totalMaterias: 0,
        },
      });
    }

    const period = periodsMap.get(periodId)!;
    const creditos = Number(row.materia_creditos) || 0;

    let calificacionFinal: number | null = null;
    if (row.valor_calificacion !== null && row.valor_calificacion !== undefined) {
      const parsed = parseFloat(String(row.valor_calificacion));
      if (!Number.isNaN(parsed)) {
        calificacionFinal = Math.round(parsed);
      }
    }

    const estadoCalificacion: 'PENDIENTE' | 'CAPTURADA' =
      row.calificacion_estado === 'CAPTURADA' && calificacionFinal !== null
        ? 'CAPTURADA'
        : 'PENDIENTE';

    let estado: 'APROBADA' | 'REPROBADA' | 'PENDIENTE' = 'PENDIENTE';
    if (estadoCalificacion === 'CAPTURADA' && calificacionFinal !== null) {
      estado = calificacionFinal >= 70 ? 'APROBADA' : 'REPROBADA';
    }

    const existingPartials = partialsMap.get(row.inscripcion_id) || [];
    const numParciales = row.numero_parciales || 3;
    const partialsList: PartialGradeItem[] = [];
    for (let i = 1; i <= numParciales; i++) {
      const found = existingPartials.find((p) => p.numeroParcial === i);
      partialsList.push(
        found || {
          numeroParcial: i,
          valor: null,
          estado: 'PENDIENTE',
        }
      );
    }

    const subjectItem: SubjectGradeItem = {
      inscripcionId: row.inscripcion_id,
      codigo: row.materia_codigo,
      asignatura: row.materia_nombre,
      creditos,
      profesor: row.profesor_nombre,
      claveGrupo: row.clave_grupo,
      numeroParciales: numParciales,
      parciales: partialsList,
      estadoInscripcion: row.inscripcion_estado,
      calificacionFinal,
      estadoCalificacion,
      estado,
    };

    period.materias.push(subjectItem);
    totalMateriasCursadas++;

    if (estadoCalificacion === 'CAPTURADA' && calificacionFinal !== null) {
      totalCalificacionesSum += calificacionFinal;
      totalCalificacionesCount++;
    }

    if (estado === 'APROBADA') {
      period.resumen.creditosAprobados += creditos;
      totalCreditosAprobados += creditos;
    }
  }

  for (const period of periodsMap.values()) {
    period.resumen.totalMaterias = period.materias.length;

    const capturedGrades = period.materias.filter(
      (m) => m.estadoCalificacion === 'CAPTURADA' && m.calificacionFinal !== null
    );

    if (capturedGrades.length > 0) {
      const sum = capturedGrades.reduce((acc, m) => acc + (m.calificacionFinal ?? 0), 0);
      period.resumen.promedio = roundToDecimals(sum / capturedGrades.length, 2);
    } else {
      period.resumen.promedio = null;
    }
  }

  const promedioGeneral =
    totalCalificacionesCount > 0
      ? roundToDecimals(totalCalificacionesSum / totalCalificacionesCount, 2)
      : null;

  return {
    matricula,
    alumnoNombre,
    periodos: Array.from(periodsMap.values()),
    resumenGeneral: {
      promedioGeneral,
      creditosTotalesAprobados: totalCreditosAprobados,
      totalMateriasCursadas,
    },
  };
}