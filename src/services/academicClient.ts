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
  /** Nota de quien resolvió (Jefe de Carrera); null mientras la solicitud está abierta. */
  notasResolucion?: string | null;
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

export interface UpdateStudentProfilePayload {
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

/**
 * Consulta el perfil personal y académico real del estudiante autenticado.
 */
export async function getStudentProfile(): Promise<StudentProfileResponse> {
  const response = await fetch(`${API_BASE}/estudiante/perfil`, {
    method: 'GET',
    credentials: 'include',
  });

  return parseAcademicResponse<StudentProfileResponse>(
    response,
    'Error al consultar el perfil del estudiante',
    'Acceso denegado: no tiene autorización para consultar este perfil'
  );
}

/**
 * Actualiza únicamente el teléfono de contacto del estudiante autenticado.
 */
export async function updateStudentProfile(
  payload: UpdateStudentProfilePayload
): Promise<StudentProfileResponse> {
  const isBrowser = typeof window !== 'undefined' && typeof window.document !== 'undefined';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (!isBrowser && typeof window !== 'undefined' && window.location?.origin) {
    headers['Origin'] = window.location.origin;
  }

  const response = await fetch(`${API_BASE}/estudiante/perfil`, {
    method: 'PATCH',
    headers,
    credentials: 'include',
    body: JSON.stringify({ telefono: payload.telefono }),
  });

  return parseAcademicResponse<StudentProfileResponse>(
    response,
    'Error al actualizar el teléfono de contacto',
    'Acceso denegado: no tiene autorización para actualizar este perfil'
  );
}

/**
 * Consulta el dashboard del estudiante con periodo activo, materias inscritas y horarios reales.
 */
export async function getStudentDashboard(): Promise<StudentDashboardResponse> {
  const response = await fetch(`${API_BASE}/estudiante/dashboard`, {
    method: 'GET',
    credentials: 'include',
  });

  return parseAcademicResponse<StudentDashboardResponse>(
    response,
    'Error al consultar el resumen académico del estudiante',
    'Acceso denegado: no tiene autorización para consultar este dashboard'
  );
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

// ===========================================================================
// Jefe de Carrera (portal /jefe_carrera)
// La carrera se determina en el servidor a partir de la sesión: estas funciones
// nunca envían IDs de carrera, persona ni usuario.
// ===========================================================================

export type JefePeriodoEstado = 'PLANEADO' | 'ACTIVO' | 'CERRADO' | 'CANCELADO';
export type JefeGrupoEstado = 'PLANEADO' | 'ABIERTO' | 'CERRADO' | 'CANCELADO';

export interface JefePeriodo {
  periodoAcademicoId: string;
  codigo: string;
  nombre: string;
  fechaInicio: string;
  fechaFin: string;
  estado: JefePeriodoEstado;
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
  estado: JefeGrupoEstado;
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

async function jefeGet<T>(path: string, fallback: string): Promise<T> {
  const response = await fetch(`${API_BASE}/jefe${path}`, {
    method: 'GET',
    credentials: 'include',
  });
  return parseAcademicResponse<T>(
    response,
    fallback,
    'Acceso denegado: no tiene autorización para consultar esta información de jefatura'
  );
}

export function getJefePerfil(): Promise<JefePerfil> {
  return jefeGet<JefePerfil>('/perfil', 'Error al consultar el perfil de jefatura');
}

export function getJefeResumen(): Promise<JefeResumen> {
  return jefeGet<JefeResumen>('/resumen', 'Error al consultar el resumen de la carrera');
}

export function getJefeGrupos(periodoId?: string): Promise<JefeGruposResponse> {
  const qs = periodoId ? `?periodoId=${encodeURIComponent(periodoId)}` : '';
  return jefeGet<JefeGruposResponse>(`/grupos${qs}`, 'Error al consultar los grupos de la carrera');
}

export function getJefeProfesores(): Promise<JefeProfesor[]> {
  return jefeGet<JefeProfesor[]>('/profesores', 'Error al consultar la planta docente');
}

export function getJefeCatalogos(): Promise<JefeCatalogos> {
  return jefeGet<JefeCatalogos>('/catalogos', 'Error al consultar los catálogos académicos');
}

/**
 * Actualiza exclusivamente el teléfono de contacto del jefe autenticado.
 * Usa la protección CSRF existente por Origin y la cookie HttpOnly de sesión.
 */
export async function updateJefeTelefono(telefono: string): Promise<JefePerfil> {
  const isBrowser = typeof window !== 'undefined' && typeof window.document !== 'undefined';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!isBrowser && typeof window !== 'undefined' && window.location?.origin) {
    headers['Origin'] = window.location.origin;
  }

  const response = await fetch(`${API_BASE}/jefe/perfil`, {
    method: 'PATCH',
    headers,
    credentials: 'include',
    body: JSON.stringify({ telefono }),
  });

  return parseAcademicResponse<JefePerfil>(
    response,
    'Error al actualizar el teléfono de contacto',
    'Acceso denegado: no tiene autorización para actualizar este perfil'
  );
}

// --- Jefe de Carrera · Solicitudes académicas (Fase 3) ---------------------

export type JefeSolicitudEstado = 'PENDIENTE' | 'EN_REVISION' | 'APROBADA' | 'RECHAZADA' | 'CANCELADA';
export type JefeSolicitudDestino = 'EN_REVISION' | 'APROBADA' | 'RECHAZADA';

export interface JefeSolicitudItem {
  solicitudId: string;
  folio: string;
  tipoCodigo: string;
  tipoNombre: string;
  estado: JefeSolicitudEstado;
  solicitadaEn: string;
  resueltaEn: string | null;
  observaciones: string | null;
  notasResolucion: string | null;
  alumno: { nombreCompleto: string; matricula: string | null; carreraCodigo: string };
}

export interface JefeSolicitudHistorial {
  estadoAnterior: JefeSolicitudEstado | null;
  estadoNuevo: JefeSolicitudEstado;
  cambiadoEn: string;
  cambiadoPor: string | null;
  notas: string | null;
}

export interface JefeSolicitudDetalle extends JefeSolicitudItem {
  alumno: JefeSolicitudItem['alumno'] & { correo: string; carreraNombre: string };
  resueltaPor: string | null;
  historial: JefeSolicitudHistorial[];
}

export function getJefeSolicitudes(filtros: { estado?: JefeSolicitudEstado; tipo?: string } = {}): Promise<JefeSolicitudItem[]> {
  const params = new URLSearchParams();
  if (filtros.estado) params.set('estado', filtros.estado);
  if (filtros.tipo) params.set('tipo', filtros.tipo);
  const qs = params.toString() ? `?${params.toString()}` : '';
  return jefeGet<JefeSolicitudItem[]>(`/solicitudes${qs}`, 'Error al consultar las solicitudes de la carrera');
}

export function getJefeSolicitud(solicitudId: string): Promise<JefeSolicitudDetalle> {
  return jefeGet<JefeSolicitudDetalle>(
    `/solicitudes/${encodeURIComponent(solicitudId)}`,
    'Error al consultar el detalle de la solicitud'
  );
}

/**
 * Cambia el estado de una solicitud. Solo se envían `estado` y `notas`: quién resuelve
 * lo determina el servidor a partir de la sesión (cookie HttpOnly + CSRF por Origin).
 */
export async function resolverJefeSolicitud(
  solicitudId: string,
  estado: JefeSolicitudDestino,
  notas?: string
): Promise<JefeSolicitudDetalle> {
  const body: { estado: JefeSolicitudDestino; notas?: string } = { estado };
  if (notas && notas.trim()) body.notas = notas.trim();

  const response = await fetch(`${API_BASE}/jefe/solicitudes/${encodeURIComponent(solicitudId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });

  return parseAcademicResponse<JefeSolicitudDetalle>(
    response,
    'Error al actualizar la solicitud',
    'Acceso denegado: no tiene autorización para resolver esta solicitud'
  );
}

// --- Jefe de Carrera · Gestión académica (Fase 4) ----------------------------
// Grupos (crear / editar cupo-parciales-estado), profesor titular, horarios/aulas y alta de
// materias. Nunca se envían IDs de carrera, usuario ni periodo de sesiones: el servidor los
// deriva de la sesión y del grupo. Las respuestas 400/403/404/409 llegan con su mensaje real.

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
  estado: JefeGrupoEstado;
  cupoMaximo: number | null;
  numeroParciales: number;
  inscritos: number;
  carreraCodigo: string;
  materia: { carreraMateriaId: string; codigo: string; nombre: string; creditos: number; semestre: number | null };
  periodo: { periodoAcademicoId: string; codigo: string; nombre: string; estado: string };
  sesiones: JefeGrupoSesion[];
  profesorVigente: JefeAsignacion | null;
  historialAsignaciones: JefeAsignacion[];
}

export interface JefeSesionInput {
  diaSemana: number;
  horaInicio: string;
  horaFin: string;
  aula?: string | null;
}

export interface JefeCrearGrupoInput {
  carreraMateriaId: string;
  periodoAcademicoId: string;
  claveGrupo: string;
  cupoMaximo?: number | null;
  numeroParciales: number;
}

export interface JefeActualizarGrupoInput {
  cupoMaximo?: number | null;
  numeroParciales?: number;
  estado?: JefeGrupoEstado;
}

export interface JefeCrearMateriaInput {
  codigo: string;
  nombre: string;
  creditos: number;
  semestre?: number | null;
  esObligatoria?: boolean;
  descripcion?: string;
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

async function jefeMutate<T>(
  method: 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body: unknown,
  fallback: string
): Promise<T> {
  const init: RequestInit = { method, credentials: 'include' };
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const response = await fetch(`${API_BASE}${path}`, init);
  return parseAcademicResponse<T>(
    response,
    fallback,
    'Acceso denegado: no tiene autorización para modificar este recurso de su carrera'
  );
}

const seg = (id: string) => encodeURIComponent(id);

export function getJefeGrupoDetalle(grupoId: string): Promise<JefeGrupoDetalle> {
  return jefeGet<JefeGrupoDetalle>(`/grupos/${seg(grupoId)}`, 'Error al consultar el detalle del grupo');
}

/** POST /grupos — el servidor valida que la materia sea del plan de su carrera. */
export function crearJefeGrupo(input: JefeCrearGrupoInput): Promise<{ grupoId: string; claveGrupo: string }> {
  return jefeMutate('POST', '/grupos', input, 'Error al crear el grupo');
}

/** PATCH /grupos/:id — cupo, parciales o estado (reglas de cupo y transiciones en el servidor). */
export function actualizarJefeGrupo(grupoId: string, input: JefeActualizarGrupoInput): Promise<unknown> {
  return jefeMutate('PATCH', `/grupos/${seg(grupoId)}`, input, 'Error al actualizar el grupo');
}

export function asignarJefeProfesor(grupoId: string, profesorId: string): Promise<JefeGrupoDetalle> {
  return jefeMutate('POST', `/jefe/grupos/${seg(grupoId)}/profesor`, { profesorId }, 'Error al asignar el profesor');
}

export function revocarJefeAsignacion(grupoId: string, asignacionId: string): Promise<JefeGrupoDetalle> {
  return jefeMutate(
    'DELETE',
    `/jefe/grupos/${seg(grupoId)}/profesor/${seg(asignacionId)}`,
    undefined,
    'Error al revocar la asignación'
  );
}

export function agregarJefeSesion(grupoId: string, sesion: JefeSesionInput): Promise<JefeGrupoDetalle> {
  return jefeMutate('POST', `/jefe/grupos/${seg(grupoId)}/sesiones`, sesion, 'Error al agregar la sesión');
}

export function editarJefeSesion(grupoId: string, sesionId: string, sesion: JefeSesionInput): Promise<JefeGrupoDetalle> {
  return jefeMutate(
    'PATCH',
    `/jefe/grupos/${seg(grupoId)}/sesiones/${seg(sesionId)}`,
    sesion,
    'Error al editar la sesión'
  );
}

export function crearJefeMateria(input: JefeCrearMateriaInput): Promise<JefeMateriaCreada> {
  return jefeMutate('POST', '/jefe/materias', input, 'Error al dar de alta la materia');
}

// --- Jefe de Carrera · Alumnos e inscripciones (Fase 5) -----------------------
// La carrera la decide el servidor por la sesión. Inscribir solo envía { alumnoId }; retirar no
// lleva cuerpo y en el servidor es un UPDATE a CANCELADA (queda historial).

export type JefeInscripcionEstado = 'INSCRITO' | 'COMPLETADA' | 'CANCELADA';
export type JefeAlumnoEstado = 'ACTIVO' | 'INACTIVO' | 'EGRESADO' | 'BAJA';

export interface JefeAlumnoItem {
  alumnoId: string;
  matricula: string;
  nombreCompleto: string;
  correo: string;
  estado: JefeAlumnoEstado;
  carreraCodigo: string;
  inscripcionesVigentes: number;
}

export interface JefeHistorialInscripcion {
  estadoAnterior: JefeInscripcionEstado | null;
  estadoNuevo: JefeInscripcionEstado;
  cambiadoEn: string;
  cambiadoPor: string | null;
  motivo: string | null;
}

export interface JefeInscripcionAlumno {
  inscripcionId: string;
  estado: JefeInscripcionEstado;
  inscritoEn: string;
  completadoEn: string | null;
  canceladoEn: string | null;
  grupo: { grupoId: string; claveGrupo: string; estado: JefeGrupoEstado };
  materia: { codigo: string; nombre: string; creditos: number };
  periodo: { periodoAcademicoId: string; codigo: string; estado: JefePeriodoEstado };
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
  estado: JefeInscripcionEstado;
  inscritoEn: string;
  canceladoEn: string | null;
}

export interface JefeInscripcionesGrupo {
  grupoId: string;
  claveGrupo: string;
  estado: JefeGrupoEstado;
  cupoMaximo: number | null;
  ocupados: number;
  inscripciones: JefeInscritoGrupo[];
}

export function getJefeAlumnos(filtros: { q?: string; estado?: JefeAlumnoEstado } = {}): Promise<JefeAlumnoItem[]> {
  const params = new URLSearchParams();
  if (filtros.q && filtros.q.trim()) params.set('q', filtros.q.trim());
  if (filtros.estado) params.set('estado', filtros.estado);
  const qs = params.toString() ? `?${params.toString()}` : '';
  return jefeGet<JefeAlumnoItem[]>(`/alumnos${qs}`, 'Error al consultar los alumnos de la carrera');
}

export function getJefeAlumno(alumnoId: string): Promise<JefeAlumnoDetalle> {
  return jefeGet<JefeAlumnoDetalle>(`/alumnos/${seg(alumnoId)}`, 'Error al consultar el alumno');
}

export function getJefeInscripcionesGrupo(grupoId: string): Promise<JefeInscripcionesGrupo> {
  return jefeGet<JefeInscripcionesGrupo>(`/grupos/${seg(grupoId)}/inscripciones`, 'Error al consultar los inscritos del grupo');
}

export function inscribirJefeAlumno(grupoId: string, alumnoId: string): Promise<JefeInscripcionesGrupo> {
  return jefeMutate('POST', `/jefe/grupos/${seg(grupoId)}/inscripciones`, { alumnoId }, 'Error al inscribir al alumno');
}

export function retirarJefeInscripcion(grupoId: string, inscripcionId: string): Promise<JefeInscripcionesGrupo> {
  return jefeMutate(
    'DELETE',
    `/jefe/grupos/${seg(grupoId)}/inscripciones/${seg(inscripcionId)}`,
    undefined,
    'Error al retirar al alumno'
  );
}

// ---------------------------------------------------------------------------
// Lista de grupo descargable (CSV)
// ---------------------------------------------------------------------------

export interface ArchivoDescargado {
  blob: Blob;
  nombreArchivo: string;
}

/** Permiso de solo lectura que exige el servidor para descargar la lista (además de grupos.leer). */
export const PERMISO_LISTA_GRUPO = 'calificaciones.leer.carrera';

/**
 * Descarga la lista del grupo (alumnos, profesor titular, horario y calificaciones) como CSV.
 * El nombre del archivo solo se toma de la cabecera si trae caracteres seguros.
 */
export async function descargarJefeListaGrupo(grupoId: string): Promise<ArchivoDescargado> {
  const response = await fetch(`${API_BASE}/jefe/grupos/${seg(grupoId)}/lista`, {
    method: 'GET',
    credentials: 'include',
  });
  if (!response.ok) {
    return parseAcademicResponse<never>(
      response,
      'Error al descargar la lista del grupo',
      'Acceso denegado: no tiene autorización para descargar la lista de este grupo'
    );
  }
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = /filename="([A-Za-z0-9_.-]{1,80})"/.exec(disposition);
  return { blob: await response.blob(), nombreArchivo: match?.[1] ?? 'lista_grupo.csv' };
}
// ===========================================================================
// Administración de Usuarios y Cuentas (portal /admin)
// ===========================================================================

export type UserAccountStatus = 'ACTIVO' | 'SUSPENDIDO' | 'DESHABILITADO';
export type SystemRoleCode = 'ALUMNO' | 'PROFESOR' | 'JEFE_CARRERA' | 'ADMINISTRADOR';

export interface AdminUserRoleItem {
  usuarioRolId: string;
  rolId: string;
  codigo: string;
  nombre: string;
  carreraId: string | null;
  carreraCodigo: string | null;
  carreraNombre: string | null;
  asignadoEn: string;
  revocadoEn: string | null;
}

export interface AdminUserListItem {
  usuarioId: string;
  personaId: string;
  nombreCompleto: string;
  correo: string;
  telefono: string | null;
  estado: UserAccountStatus;
  estadoCredencial: string | null;
  matricula: string | null;
  numeroEmpleado: string | null;
  creadoEn: string;
  actualizadoEn: string;
  roles: AdminUserRoleItem[];
}

export interface AdminUsersListResponse {
  usuarios: AdminUserListItem[];
  paginacion: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  resumen: {
    total: number;
    activos: number;
    suspendidos: number;
    deshabilitados: number;
  };
}

export interface AdminUserDetailResponse {
  usuarioId: string;
  personaId: string;
  nombres: string;
  apellidoPaterno: string;
  apellidoMaterno: string | null;
  nombreCompleto: string;
  correo: string;
  telefono: string | null;
  estado: UserAccountStatus;
  creadoEn: string;
  actualizadoEn: string;
  credencial: {
    estado: string;
    intentosFallidos: number;
    bloqueadoHasta: string | null;
    passwordActualizadoEn: string;
  } | null;
  sesionesActivas: number;
  alumno: {
    alumnoId: string;
    matricula: string;
    estado: string;
    fechaIngreso: string | null;
    carreraActual: {
      carreraId: string;
      codigo: string;
      nombre: string;
    } | null;
  } | null;
  profesor: {
    profesorId: string;
    numeroEmpleado: string;
    estado: string;
    carreras: Array<{
      carreraId: string;
      codigo: string;
      nombre: string;
    }>;
  } | null;
  rolesActivos: AdminUserRoleItem[];
  historialRoles: AdminUserRoleItem[];
}

export interface AdminCatalogsResponse {
  roles: Array<{
    rolId: string;
    codigo: string;
    nombre: string;
    descripcion: string | null;
    esRolSistema: boolean;
    requiereCarrera: boolean;
  }>;
  carreras: Array<{
    carreraId: string;
    codigo: string;
    nombre: string;
  }>;
}

export interface AdminAuditItem {
  bitacoraId: string;
  actorUsuarioId: string | null;
  actorNombre: string | null;
  actorCorreo: string | null;
  codigoAccion: string;
  tipoRecurso: string | null;
  recursoId: string | null;
  resultado: 'EXITO' | 'DENEGADO' | 'ERROR';
  ocurridoEn: string;
  metadatos: Record<string, unknown> | null;
}

export interface AdminListUsersParams {
  q?: string;
  rol?: SystemRoleCode;
  estado?: UserAccountStatus;
  page?: number;
  limit?: number;
}

export interface CreateAdminUserPayload {
  nombres: string;
  apellidoPaterno: string;
  apellidoMaterno?: string | null;
  correo: string;
  telefono?: string | null;
  password: string;
  rolCodigo: SystemRoleCode;
  carreraId?: string | null;
  matricula?: string | null;
  numeroEmpleado?: string | null;
}

export interface UpdateAdminUserStatusPayload {
  estado: UserAccountStatus;
  motivo?: string | null;
}

export interface AssignAdminUserRolePayload {
  rolCodigo: SystemRoleCode;
  carreraId?: string | null;
  matricula?: string | null;
  numeroEmpleado?: string | null;
}

function buildAdminMutatorHeaders(includeJsonContentType = true): Record<string, string> {
  const isBrowser = typeof window !== 'undefined' && typeof window.document !== 'undefined';
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  if (!isBrowser && typeof window !== 'undefined' && window.location?.origin) {
    headers['Origin'] = window.location.origin;
  }
  return headers;
}

export async function getAdminCatalogs(): Promise<AdminCatalogsResponse> {
  const response = await fetch(`${API_BASE}/admin/catalogos`, {
    method: 'GET',
    credentials: 'include',
  });

  return parseAcademicResponse<AdminCatalogsResponse>(
    response,
    'Error al consultar los catálogos administrativos',
    'Acceso denegado: se requiere rol de administrador'
  );
}

export async function listAdminUsers(
  params: AdminListUsersParams = {}
): Promise<AdminUsersListResponse> {
  const qs = new URLSearchParams();
  if (params.q && params.q.trim()) qs.set('q', params.q.trim());
  if (params.rol) qs.set('rol', params.rol);
  if (params.estado) qs.set('estado', params.estado);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));

  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const response = await fetch(`${API_BASE}/admin/usuarios${suffix}`, {
    method: 'GET',
    credentials: 'include',
  });

  return parseAcademicResponse<AdminUsersListResponse>(
    response,
    'Error al consultar el padrón de usuarios',
    'Acceso denegado: no tiene permiso para consultar usuarios'
  );
}

export async function getAdminUserDetail(usuarioId: string): Promise<AdminUserDetailResponse> {
  const response = await fetch(
    `${API_BASE}/admin/usuarios/${encodeURIComponent(usuarioId)}`,
    {
      method: 'GET',
      credentials: 'include',
    }
  );

  return parseAcademicResponse<AdminUserDetailResponse>(
    response,
    'Error al consultar el detalle del usuario',
    'Acceso denegado: no tiene permiso para consultar este usuario'
  );
}

export async function createAdminUser(
  payload: CreateAdminUserPayload
): Promise<AdminUserDetailResponse> {
  const response = await fetch(`${API_BASE}/admin/usuarios`, {
    method: 'POST',
    headers: buildAdminMutatorHeaders(true),
    credentials: 'include',
    body: JSON.stringify(payload),
  });

  return parseAcademicResponse<AdminUserDetailResponse>(
    response,
    'Error al crear el usuario',
    'Acceso denegado: no tiene permiso para crear usuarios'
  );
}

export async function updateAdminUserStatus(
  usuarioId: string,
  payload: UpdateAdminUserStatusPayload
): Promise<AdminUserDetailResponse> {
  const response = await fetch(
    `${API_BASE}/admin/usuarios/${encodeURIComponent(usuarioId)}/estado`,
    {
      method: 'PATCH',
      headers: buildAdminMutatorHeaders(true),
      credentials: 'include',
      body: JSON.stringify(payload),
    }
  );

  return parseAcademicResponse<AdminUserDetailResponse>(
    response,
    'Error al actualizar el estado de la cuenta',
    'Acceso denegado: no tiene permiso para modificar el estado de esta cuenta'
  );
}

export async function assignAdminUserRole(
  usuarioId: string,
  payload: AssignAdminUserRolePayload
): Promise<AdminUserDetailResponse> {
  const response = await fetch(
    `${API_BASE}/admin/usuarios/${encodeURIComponent(usuarioId)}/roles`,
    {
      method: 'POST',
      headers: buildAdminMutatorHeaders(true),
      credentials: 'include',
      body: JSON.stringify(payload),
    }
  );

  return parseAcademicResponse<AdminUserDetailResponse>(
    response,
    'Error al asignar el rol al usuario',
    'Acceso denegado: no tiene permiso para asignar roles'
  );
}

export async function revokeAdminUserRole(
  usuarioId: string,
  usuarioRolId: string
): Promise<AdminUserDetailResponse> {
  const response = await fetch(
    `${API_BASE}/admin/usuarios/${encodeURIComponent(usuarioId)}/roles/${encodeURIComponent(usuarioRolId)}`,
    {
      method: 'DELETE',
      headers: buildAdminMutatorHeaders(false),
      credentials: 'include',
    }
  );

  return parseAcademicResponse<AdminUserDetailResponse>(
    response,
    'Error al revocar el rol del usuario',
    'Acceso denegado: no tiene permiso para revocar roles'
  );
}

export async function listAdminAuditLogs(limit = 20): Promise<{ eventos: AdminAuditItem[] }> {
  const response = await fetch(`${API_BASE}/admin/auditoria?limit=${encodeURIComponent(String(limit))}`, {
    method: 'GET',
    credentials: 'include',
  });

  return parseAcademicResponse<{ eventos: AdminAuditItem[] }>(
    response,
    'Error al consultar la bitácora de auditoría',
    'Acceso denegado: no tiene permiso para consultar la auditoría'
  );
}

export interface SystemHealthStatus {
  apiOnline: boolean;
  apiStatus: string;
  uptimeSeconds: number | null;
  apiTimestamp: string | null;
  databaseConnected: boolean;
  databaseStatus: string;
  checkedAt: string;
}

export async function getSystemHealth(): Promise<SystemHealthStatus> {
  const checkedAt = new Date().toISOString();

  const [healthRes, readyRes] = await Promise.all([
    fetch(`${API_BASE}/health`, { method: 'GET', credentials: 'include' }),
    fetch(`${API_BASE}/health/ready`, { method: 'GET', credentials: 'include' }),
  ]);

  const healthData = await healthRes.json().catch(() => ({}));
  const readyData = await readyRes.json().catch(() => ({}));

  return {
    apiOnline: healthRes.ok && healthData?.status === 'ok',
    apiStatus: typeof healthData?.status === 'string' ? healthData.status : 'unavailable',
    uptimeSeconds: typeof healthData?.uptime === 'number' ? healthData.uptime : null,
    apiTimestamp: typeof healthData?.timestamp === 'string' ? healthData.timestamp : null,
    databaseConnected: readyRes.ok && readyData?.database === 'connected',
    databaseStatus: typeof readyData?.database === 'string' ? readyData.database : 'unavailable',
    checkedAt,
  };
}
