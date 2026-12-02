import { AuthApiError } from './authClient';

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

export interface StudentDocumentRequestItem {
  solicitudId: string;
  folio: string;
  tipoCodigo: string;
  tipoNombre: string;
  estado: 'PENDIENTE' | 'EN_REVISION' | 'APROBADA' | 'RECHAZADA' | 'CANCELADA';
  solicitadaEn: string;
  resueltaEn: string | null;
  observaciones: string | null;
  descargable: boolean;
}

export interface StudentAcademicStatus {
  alumnoId: string;
  matricula: string;
  estadoAlumno: 'ACTIVO' | 'INACTIVO' | 'EGRESADO' | 'BAJA';
  puedeSolicitar: boolean;
}

export interface RequestTypeItem {
  tipoSolicitudId: string;
  codigo: string;
  nombre: string;
  descripcion: string | null;
}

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

export interface TeacherGroupGradeRow {
  inscripcionId: string;
  alumnoId: string;
  matricula: string;
  nombreCompleto: string;
  numeroParcialesConfigurados: number;
  parciales: PartialGradeItem[];
  calificacionFinal: number | null;
  estadoCalificacion: 'PENDIENTE' | 'CAPTURADA';
  estadoAprobacion: 'APROBADA' | 'REPROBADA' | 'PENDIENTE';
}

export interface TeacherGroupGradesResponse {
  grupoId: string;
  claveGrupo: string;
  numeroParciales: number;
  estudiantes: TeacherGroupGradeRow[];
}

export interface CapturePartialGradePayload {
  inscripcionId: string;
  numeroParcial: number;
  valorCalificacion: number;
}

export interface CapturePartialGradeResponse {
  inscripcionId: string;
  numeroParcial: number;
  valorCalificacion: number;
  calificacionFinal: number | null;
  estadoCalificacion: 'PENDIENTE' | 'CAPTURADA';
  estadoFinal: 'PENDIENTE' | 'CAPTURADA';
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

export interface UpdateTeacherProfilePayload {
  telefono: string;
}

const API_BASE = '/api/v1';

async function parseAcademicResponse<T>(
  response: Response,
  fallbackErrorMessage: string,
  forbiddenMessage = 'Acceso denegado: permisos insuficientes'
): Promise<T> {
  if (response.status === 401) {
    throw new AuthApiError('Sesión requerida o expirada', 401);
  }

  const data = await response.json().catch(() => ({}));

  if (response.status === 403) {
    const message = data?.error?.message || forbiddenMessage;
    throw new AuthApiError(message, 403);
  }

  if (response.status === 404) {
    const message = data?.error?.message || 'Recurso no encontrado';
    throw new AuthApiError(message, 404);
  }

  if (!response.ok) {
    const message = data?.error?.message || `${fallbackErrorMessage} (${response.status})`;
    throw new AuthApiError(message, response.status);
  }

  return data as T;
}

/**
 * Fetches real grades and academic periods for the authenticated student.
 * Sends HttpOnly session cookie automatically.
 */
export async function getStudentGrades(): Promise<StudentGradesResponse> {
  const response = await fetch(`${API_BASE}/estudiante/calificaciones`, {
    method: 'GET',
    credentials: 'include',
  });

  if (response.status === 401) {
    throw new AuthApiError('Sesión requerida o expirada', 401);
  }

  if (response.status === 403) {
    throw new AuthApiError('Acceso denegado: rol de estudiante requerido', 403);
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message = data?.error?.message || `Error al obtener calificaciones (${response.status})`;
    throw new AuthApiError(message, response.status);
  }

  const data = await response.json();
  return data as StudentGradesResponse;
}

/**
 * Checks the authenticated student's authoritative academic standing and request eligibility.
 */
export async function getStudentAcademicStatus(): Promise<StudentAcademicStatus> {
  const response = await fetch(`${API_BASE}/estudiante/estado-academico`, {
    method: 'GET',
    credentials: 'include',
  });

  if (response.status === 401) {
    throw new AuthApiError('Sesión requerida o expirada', 401);
  }

  if (response.status === 403) {
    throw new AuthApiError('Acceso denegado: rol de estudiante requerido', 403);
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message = data?.error?.message || `Error al consultar estatus del estudiante (${response.status})`;
    throw new AuthApiError(message, response.status);
  }

  const data = await response.json();
  return data as StudentAcademicStatus;
}

/**
 * Retrieves all previous document requests for the authenticated student.
 */
export async function getStudentDocumentRequests(): Promise<StudentDocumentRequestItem[]> {
  const response = await fetch(`${API_BASE}/estudiante/solicitudes`, {
    method: 'GET',
    credentials: 'include',
  });

  if (response.status === 401) {
    throw new AuthApiError('Sesión requerida o expirada', 401);
  }

  if (response.status === 403) {
    throw new AuthApiError('Acceso denegado: rol de estudiante requerido', 403);
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message = data?.error?.message || `Error al consultar solicitudes (${response.status})`;
    throw new AuthApiError(message, response.status);
  }

  const data = await response.json();
  return data as StudentDocumentRequestItem[];
}

/**
 * Creates a new document request. The backend strictly requires active student standing.
 */
export async function createStudentDocumentRequest(
  tipoCodigo: string,
  observaciones?: string
): Promise<StudentDocumentRequestItem> {
  const response = await fetch(`${API_BASE}/estudiante/solicitudes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    credentials: 'include',
    body: JSON.stringify({ tipoCodigo, observaciones }),
  });

  if (response.status === 401) {
    throw new AuthApiError('Sesión requerida o expirada', 401);
  }

  if (response.status === 403) {
    const data = await response.json().catch(() => ({}));
    const message = data?.error?.message || 'Acceso denegado: Únicamente los alumnos con estatus académico activo pueden generar solicitudes';
    throw new AuthApiError(message, 403);
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message = data?.error?.message || `Error al crear solicitud (${response.status})`;
    throw new AuthApiError(message, response.status);
  }

  const data = await response.json();
  return data as StudentDocumentRequestItem;
}

/**
 * Retrieves active document request types.
 */
export async function getActiveRequestTypes(): Promise<RequestTypeItem[]> {
  const response = await fetch(`${API_BASE}/estudiante/solicitudes/tipos`, {
    method: 'GET',
    credentials: 'include',
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message = data?.error?.message || 'Error al obtener tipos de solicitud';
    throw new AuthApiError(message, response.status);
  }

  const data = await response.json();
  return data as RequestTypeItem[];
}

/**
 * Fetches academic groups, subjects, schedules, and occupancy assigned to the authenticated professor.
 * Sends HttpOnly session cookie automatically and relies exclusively on backend session identity.
 */
export async function getTeacherAssignedGroups(): Promise<TeacherAssignedGroup[]> {
  const response = await fetch(`${API_BASE}/profesor/grupos`, {
    method: 'GET',
    credentials: 'include',
  });

  return parseAcademicResponse<TeacherAssignedGroup[]>(
    response,
    'Error al consultar grupos asignados',
    'Acceso denegado: rol o permisos de profesor requeridos'
  );
}

/**
 * Fetches enrolled students for a specific academic group assigned to the authenticated professor.
 * Sends HttpOnly session cookie automatically.
 */
export async function getTeacherGroupStudents(
  grupoId: string
): Promise<TeacherGroupStudentsResponse> {
  const response = await fetch(
    `${API_BASE}/profesor/grupos/${encodeURIComponent(grupoId)}/alumnos`,
    {
      method: 'GET',
      credentials: 'include',
    }
  );

  return parseAcademicResponse<TeacherGroupStudentsResponse>(
    response,
    'Error al consultar alumnos del grupo',
    'Acceso denegado: no tiene autorización para consultar este grupo'
  );
}

/**
 * Fetches partial and final grades for all students in an assigned group.
 * Sends HttpOnly session cookie automatically.
 */
export async function getTeacherGroupGrades(
  grupoId: string
): Promise<TeacherGroupGradesResponse> {
  const response = await fetch(
    `${API_BASE}/profesor/grupos/${encodeURIComponent(grupoId)}/calificaciones`,
    {
      method: 'GET',
      credentials: 'include',
    }
  );

  return parseAcademicResponse<TeacherGroupGradesResponse>(
    response,
    'Error al consultar calificaciones del grupo',
    'Acceso denegado: no tiene autorización para consultar las calificaciones de este grupo'
  );
}

/**
 * Captures or updates a single partial grade for a student enrollment in an assigned group.
 * Sends HttpOnly session cookie automatically and relies exclusively on server-side identity.
 */
export async function capturePartialGrade(
  grupoId: string,
  payload: CapturePartialGradePayload
): Promise<CapturePartialGradeResponse> {
  const response = await fetch(
    `${API_BASE}/profesor/grupos/${encodeURIComponent(grupoId)}/calificaciones/parcial`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'include',
      body: JSON.stringify(payload),
    }
  );

  return parseAcademicResponse<CapturePartialGradeResponse>(
    response,
    'Error al guardar la calificación parcial',
    'Acceso denegado: no tiene autorización para capturar calificaciones en este grupo'
  );
}

/**
 * Fetches the authenticated professor's institutional profile from the backend.
 * Sends HttpOnly session cookie automatically and relies exclusively on server-side session identity.
 */
export async function getTeacherProfile(): Promise<TeacherProfileResponse> {
  const response = await fetch(`${API_BASE}/profesor/perfil`, {
    method: 'GET',
    credentials: 'include',
  });

  return parseAcademicResponse<TeacherProfileResponse>(
    response,
    'Error al consultar el perfil docente',
    'Acceso denegado: no tiene autorización para consultar este perfil docente'
  );
}

/**
 * Updates exclusively the contact phone number of the authenticated professor.
 * Reuses the repository's existing Origin-based CSRF protection and HttpOnly session cookies.
 */
export async function updateTeacherProfile(
  payload: UpdateTeacherProfilePayload
): Promise<TeacherProfileResponse> {
  // In browsers, 'Origin' is set automatically by the engine on mutating requests (PATCH/POST).
  // Mirror authClient.ts for non-browser test/SSR runtimes where window.location.origin is available.
  const isBrowser = typeof window !== 'undefined' && typeof window.document !== 'undefined';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (!isBrowser && typeof window !== 'undefined' && window.location?.origin) {
    headers['Origin'] = window.location.origin;
  }

  const response = await fetch(`${API_BASE}/profesor/perfil`, {
    method: 'PATCH',
    headers,
    credentials: 'include',
    body: JSON.stringify({ telefono: payload.telefono }),
  });

  return parseAcademicResponse<TeacherProfileResponse>(
    response,
    'Error al actualizar el teléfono de contacto',
    'Acceso denegado: no tiene autorización para actualizar este perfil docente'
  );
}
