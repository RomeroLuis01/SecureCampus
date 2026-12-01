import { query, withUserTransaction } from '../config/database.js';
import { AppClientError } from '../middleware/errorHandler.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TeacherGroupSchedule {
  diaSemana: number;
  nombreDia: string;
  horaInicio: string;
  horaFin: string;
  aula: string | null;
}

export interface TeacherAssignedGroup {
  grupoId: string;
  claveGrupo: string;
  estado: 'PLANEADO' | 'ABIERTO' | 'CERRADO' | 'CANCELADO';
  numeroParciales: number;
  cupoMaximo: number | null;
  inscritos: number;
  lugaresDisponibles: number | null;
  materia: {
    materiaId: string;
    codigo: string;
    nombre: string;
    creditos: number;
    semestre: number | null;
  };
  carrera: {
    carreraId: string;
    codigo: string;
    nombre: string;
  };
  periodo: {
    periodoAcademicoId: string;
    codigo: string;
    nombre: string;
    fechaInicio: string;
    fechaFin: string;
    estado: 'PLANEADO' | 'ACTIVO' | 'CERRADO' | 'CANCELADO';
  };
  horarios: TeacherGroupSchedule[];
}

/**
 * Retrieves all academic groups currently assigned to the authenticated professor.
 * Derives professor identity strictly from session personaId, enforces active professor
 * status, excludes revoked assignments via academico.v_grupos_autorizados_profesor,
 * and batch-loads schedules and occupancy without N+1 queries.
 */
export async function getTeacherAssignedGroups(personaId: string): Promise<TeacherAssignedGroup[]> {
  if (!personaId || typeof personaId !== 'string' || !UUID_REGEX.test(personaId.trim())) {
    throw new AppClientError('Identidad de profesor inválida', 400);
  }

  // 1. Verify active professor record for authenticated personaId
  const profRes = await query<{
    profesor_id: string;
    estado: string;
  }>(
    `SELECT profesor_id, estado
     FROM academico.profesores
     WHERE persona_id = $1`,
    [personaId.trim()]
  );

  if (profRes.rows.length === 0) {
    throw new AppClientError('Acceso denegado: no cuenta con expediente de profesor registrado', 403);
  }

  const profesor = profRes.rows[0];
  if (profesor.estado !== 'ACTIVO') {
    throw new AppClientError('Acceso denegado: el perfil docente se encuentra inactivo', 403);
  }

  // 2. Query active assigned groups using institutional views v_grupos_autorizados_profesor and v_ocupacion_grupo
  const groupsRes = await query<{
    grupo_id: string;
    clave_grupo: string;
    grupo_estado: 'PLANEADO' | 'ABIERTO' | 'CERRADO' | 'CANCELADO';
    numero_parciales: number;
    cupo_maximo: number | null;
    inscritos: string | number;
    lugares_disponibles: string | number | null;
    materia_id: string;
    materia_codigo: string;
    materia_nombre: string;
    materia_creditos: number;
    semestre: number | null;
    carrera_id: string;
    carrera_codigo: string;
    carrera_nombre: string;
    periodo_academico_id: string;
    periodo_codigo: string;
    periodo_nombre: string;
    periodo_fecha_inicio: string;
    periodo_fecha_fin: string;
    periodo_estado: 'PLANEADO' | 'ACTIVO' | 'CERRADO' | 'CANCELADO';
  }>(
    `SELECT
       vapg.grupo_id,
       g.clave_grupo,
       g.estado AS grupo_estado,
       g.numero_parciales,
       g.cupo_maximo,
       COALESCE(vog.inscritos, 0) AS inscritos,
       vog.lugares_disponibles,
       m.materia_id,
       m.codigo AS materia_codigo,
       m.nombre AS materia_nombre,
       m.creditos AS materia_creditos,
       cm.semestre,
       c.carrera_id,
       c.codigo AS carrera_codigo,
       c.nombre AS carrera_nombre,
       pa.periodo_academico_id,
       pa.codigo AS periodo_codigo,
       pa.nombre AS periodo_nombre,
       pa.fecha_inicio::text AS periodo_fecha_inicio,
       pa.fecha_fin::text AS periodo_fecha_fin,
       pa.estado AS periodo_estado
     FROM academico.v_grupos_autorizados_profesor vapg
     JOIN academico.grupos g ON g.grupo_id = vapg.grupo_id
     LEFT JOIN academico.v_ocupacion_grupo vog ON vog.grupo_id = g.grupo_id
     JOIN academico.carreras_materias cm ON cm.carrera_materia_id = g.carrera_materia_id
     JOIN academico.materias m ON m.materia_id = cm.materia_id
     JOIN nucleo.carreras c ON c.carrera_id = g.carrera_id
     JOIN academico.periodos_academicos pa ON pa.periodo_academico_id = g.periodo_academico_id
     WHERE vapg.profesor_id = $1
     ORDER BY pa.fecha_inicio DESC, m.codigo ASC, g.clave_grupo ASC`,
    [profesor.profesor_id]
  );

  if (groupsRes.rows.length === 0) {
    return [];
  }

  // 3. Batch-load schedules from academico.v_horario_grupo (avoids N+1 and row duplication)
  const groupIds = groupsRes.rows.map((r) => r.grupo_id);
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

  const schedulesMap = new Map<string, TeacherGroupSchedule[]>();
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

  return groupsRes.rows.map((row) => ({
    grupoId: row.grupo_id,
    claveGrupo: row.clave_grupo,
    estado: row.grupo_estado,
    numeroParciales: Number(row.numero_parciales),
    cupoMaximo: row.cupo_maximo !== null ? Number(row.cupo_maximo) : null,
    inscritos: Number(row.inscritos) || 0,
    lugaresDisponibles:
      row.lugares_disponibles !== null && row.lugares_disponibles !== undefined
        ? Number(row.lugares_disponibles)
        : null,
    materia: {
      materiaId: row.materia_id,
      codigo: row.materia_codigo,
      nombre: row.materia_nombre,
      creditos: Number(row.materia_creditos),
      semestre: row.semestre !== null ? Number(row.semestre) : null,
    },
    carrera: {
      carreraId: row.carrera_id,
      codigo: row.carrera_codigo,
      nombre: row.carrera_nombre,
    },
    periodo: {
      periodoAcademicoId: row.periodo_academico_id,
      codigo: row.periodo_codigo,
      nombre: row.periodo_nombre,
      fechaInicio: row.periodo_fecha_inicio,
      fechaFin: row.periodo_fecha_fin,
      estado: row.periodo_estado,
    },
    horarios: schedulesMap.get(row.grupo_id) || [],
  }));
}

export interface TeacherGroupStudentItem {
  inscripcionId: string;
  alumnoId: string;
  matricula: string;
  nombreCompleto: string;
  estadoInscripcion: 'INSCRITO' | 'COMPLETADA';
}

export interface TeacherGroupStudentsResponse {
  grupoId: string;
  claveGrupo: string;
  alumnos: TeacherGroupStudentItem[];
  total: number;
}

/**
 * Retrieves the authorized roster of students for a specific academic group.
 * Validates group UUID, active professor record from session personaId, and active
 * group assignment via academico.v_grupos_autorizados_profesor.
 * Includes only active/completed enrollments ('INSCRITO', 'COMPLETADA'), excluding 'CANCELADA'.
 */
export async function getTeacherGroupStudents(
  grupoId: string,
  personaId: string
): Promise<TeacherGroupStudentsResponse> {
  if (!grupoId || typeof grupoId !== 'string' || !UUID_REGEX.test(grupoId.trim())) {
    throw new AppClientError('ID de grupo inválido', 400);
  }

  if (!personaId || typeof personaId !== 'string' || !UUID_REGEX.test(personaId.trim())) {
    throw new AppClientError('Identidad de profesor inválida', 400);
  }

  const normalizedGrupoId = grupoId.trim();
  const normalizedPersonaId = personaId.trim();

  // 1. Verify active professor record for authenticated personaId
  const profRes = await query<{
    profesor_id: string;
    estado: string;
  }>(
    `SELECT profesor_id, estado
     FROM academico.profesores
     WHERE persona_id = $1`,
    [normalizedPersonaId]
  );

  if (profRes.rows.length === 0) {
    throw new AppClientError('Acceso denegado: no cuenta con expediente de profesor registrado', 403);
  }

  const profesor = profRes.rows[0];
  if (profesor.estado !== 'ACTIVO') {
    throw new AppClientError('Acceso denegado: el perfil docente se encuentra inactivo', 403);
  }

  // 2. Verify group existence and active (non-revoked) professor assignment
  const groupAuthRes = await query<{
    grupo_id: string;
    clave_grupo: string;
    esta_autorizado: boolean;
  }>(
    `SELECT
       g.grupo_id,
       g.clave_grupo,
       EXISTS (
         SELECT 1
         FROM academico.v_grupos_autorizados_profesor vapg
         WHERE vapg.grupo_id = g.grupo_id
           AND vapg.profesor_id = $2
       ) AS esta_autorizado
     FROM academico.grupos g
     WHERE g.grupo_id = $1`,
    [normalizedGrupoId, profesor.profesor_id]
  );

  if (groupAuthRes.rows.length === 0) {
    throw new AppClientError('Grupo no encontrado', 404);
  }

  const groupInfo = groupAuthRes.rows[0];
  if (!groupInfo.esta_autorizado) {
    throw new AppClientError(
      'Acceso denegado: no tiene asignación vigente para consultar los alumnos de este grupo',
      403
    );
  }

  // 3. Query enrolled students (excluding CANCELADA) with minimal required fields
  const studentsRes = await query<{
    inscripcion_id: string;
    alumno_id: string;
    matricula: string;
    nombre_completo: string;
    estado_inscripcion: 'INSCRITO' | 'COMPLETADA';
  }>(
    `SELECT
       i.inscripcion_id,
       a.alumno_id,
       a.matricula,
       pe.nombre_completo,
       i.estado AS estado_inscripcion
     FROM academico.inscripciones i
     JOIN academico.alumnos a ON a.alumno_id = i.alumno_id
     JOIN nucleo.personas pe ON pe.persona_id = a.persona_id
     WHERE i.grupo_id = $1
       AND i.estado IN ('INSCRITO', 'COMPLETADA')
     ORDER BY a.matricula ASC, pe.nombre_completo ASC`,
    [normalizedGrupoId]
  );

  const alumnos: TeacherGroupStudentItem[] = studentsRes.rows.map((r) => ({
    inscripcionId: r.inscripcion_id,
    alumnoId: r.alumno_id,
    matricula: r.matricula,
    nombreCompleto: r.nombre_completo,
    estadoInscripcion: r.estado_inscripcion,
  }));

  return {
    grupoId: groupInfo.grupo_id,
    claveGrupo: groupInfo.clave_grupo,
    alumnos,
    total: alumnos.length,
  };
}

export interface TeacherCareerItem {
  carreraId: string;
  codigo: string;
  nombre: string;
  fechaInicio: string;
}

export interface TeacherProfileResponse {
  nombreCompleto: string;
  correo: string;
  telefono: string | null;
  numeroEmpleado: string;
  estado: 'ACTIVO' | 'INACTIVO';
  carreras: TeacherCareerItem[];
}

export interface UpdateTeacherProfileInput {
  telefono: string;
}

const PHONE_REGEX = /^[0-9+\-()\s.]+$/;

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

/**
 * Retrieves the authenticated professor's institutional profile from nucleo.personas,
 * academico.profesores, and active affiliations in academico.profesores_carreras.
 * Does not expose sensitive fields such as CURP or credentials.
 */
export async function getTeacherProfile(personaId: string): Promise<TeacherProfileResponse> {
  if (!personaId || typeof personaId !== 'string' || !UUID_REGEX.test(personaId.trim())) {
    throw new AppClientError('Identidad de profesor inválida', 400);
  }

  const normalizedPersonaId = personaId.trim();

  const profRes = await query<{
    profesor_id: string;
    numero_empleado: string;
    estado: 'ACTIVO' | 'INACTIVO';
    nombre_completo: string;
    correo: string;
    telefono: string | null;
  }>(
    `SELECT
       pr.profesor_id,
       pr.numero_empleado,
       pr.estado,
       pe.nombre_completo,
       pe.correo,
       pe.telefono
     FROM academico.profesores pr
     JOIN nucleo.personas pe ON pe.persona_id = pr.persona_id
     WHERE pr.persona_id = $1`,
    [normalizedPersonaId]
  );

  if (profRes.rows.length === 0) {
    throw new AppClientError('No se encontró expediente de profesor asociado al usuario', 404);
  }

  const prof = profRes.rows[0];
  if (prof.estado !== 'ACTIVO') {
    throw new AppClientError('Acceso denegado: el perfil docente se encuentra inactivo', 403);
  }

  const careersRes = await query<{
    carrera_id: string;
    codigo: string;
    nombre: string;
    fecha_inicio: string;
  }>(
    `SELECT
       c.carrera_id,
       c.codigo,
       c.nombre,
       pc.fecha_inicio::text AS fecha_inicio
     FROM academico.profesores_carreras pc
     JOIN nucleo.carreras c ON c.carrera_id = pc.carrera_id
     WHERE pc.profesor_id = $1
       AND pc.fecha_fin IS NULL
     ORDER BY pc.fecha_inicio ASC, c.nombre ASC`,
    [prof.profesor_id]
  );

  return {
    nombreCompleto: prof.nombre_completo,
    correo: prof.correo,
    telefono: prof.telefono ?? null,
    numeroEmpleado: prof.numero_empleado,
    estado: prof.estado,
    carreras: careersRes.rows.map((c) => ({
      carreraId: c.carrera_id,
      codigo: c.codigo,
      nombre: c.nombre,
      fechaInicio: c.fecha_inicio,
    })),
  };
}

/**
 * Updates allowed contact information (exclusively telefono) for the authenticated professor
 * inside an atomic user transaction (withUserTransaction).
 */
export async function updateTeacherProfile(
  usuarioId: string,
  personaId: string,
  input: UpdateTeacherProfileInput
): Promise<TeacherProfileResponse> {
  if (!usuarioId || typeof usuarioId !== 'string' || !UUID_REGEX.test(usuarioId.trim())) {
    throw new AppClientError('Identidad de usuario inválida', 400);
  }
  if (!personaId || typeof personaId !== 'string' || !UUID_REGEX.test(personaId.trim())) {
    throw new AppClientError('Identidad de profesor inválida', 400);
  }

  const normalizedPhone = normalizeAndValidatePhone(input.telefono);
  const normalizedPersonaId = personaId.trim();

  return withUserTransaction(usuarioId.trim(), async (client) => {
    const profRes = await client.query<{
      profesor_id: string;
      numero_empleado: string;
      estado: 'ACTIVO' | 'INACTIVO';
      nombre_completo: string;
      correo: string;
    }>(
      `SELECT
         pr.profesor_id,
         pr.numero_empleado,
         pr.estado,
         pe.nombre_completo,
         pe.correo
       FROM academico.profesores pr
       JOIN nucleo.personas pe ON pe.persona_id = pr.persona_id
       WHERE pr.persona_id = $1
       FOR SHARE OF pr`,
      [normalizedPersonaId]
    );

    if (profRes.rows.length === 0) {
      throw new AppClientError('No se encontró expediente de profesor asociado al usuario', 404);
    }

    const prof = profRes.rows[0];
    if (prof.estado !== 'ACTIVO') {
      throw new AppClientError('Acceso denegado: el perfil docente se encuentra inactivo', 403);
    }

    const updateRes = await client.query<{ telefono: string | null }>(
      `UPDATE nucleo.personas
       SET telefono = $1
       WHERE persona_id = $2
       RETURNING telefono`,
      [normalizedPhone, normalizedPersonaId]
    );

    const careersRes = await client.query<{
      carrera_id: string;
      codigo: string;
      nombre: string;
      fecha_inicio: string;
    }>(
      `SELECT
         c.carrera_id,
         c.codigo,
         c.nombre,
         pc.fecha_inicio::text AS fecha_inicio
       FROM academico.profesores_carreras pc
       JOIN nucleo.carreras c ON c.carrera_id = pc.carrera_id
       WHERE pc.profesor_id = $1
         AND pc.fecha_fin IS NULL
       ORDER BY pc.fecha_inicio ASC, c.nombre ASC`,
      [prof.profesor_id]
    );

    return {
      nombreCompleto: prof.nombre_completo,
      correo: prof.correo,
      telefono: updateRes.rows[0]?.telefono ?? normalizedPhone,
      numeroEmpleado: prof.numero_empleado,
      estado: prof.estado,
      carreras: careersRes.rows.map((c) => ({
        carreraId: c.carrera_id,
        codigo: c.codigo,
        nombre: c.nombre,
        fechaInicio: c.fecha_inicio,
      })),
    };
  });
}
