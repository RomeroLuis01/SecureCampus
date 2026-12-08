import { query, withUserTransaction } from '../config/database.js';
import { hashPassword } from '../auth/argon2.service.js';
import { AppClientError } from '../middleware/errorHandler.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[0-9+\-()\s.]+$/;
const IP_REGEX = /^[0-9a-fA-F:.]{2,45}$/;

export type UserAccountStatus = 'ACTIVO' | 'SUSPENDIDO' | 'DESHABILITADO';
export type SystemRoleCode = 'ALUMNO' | 'PROFESOR' | 'JEFE_CARRERA' | 'ADMINISTRADOR';

const VALID_STATUS_TRANSITIONS: Record<UserAccountStatus, UserAccountStatus[]> = {
  ACTIVO: ['SUSPENDIDO', 'DESHABILITADO'],
  SUSPENDIDO: ['ACTIVO', 'DESHABILITADO'],
  DESHABILITADO: ['ACTIVO'],
};

export interface AuditContext {
  ip?: string | null;
  userAgent?: string | null;
}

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

export interface ListUsersFilters {
  q?: string;
  rol?: SystemRoleCode;
  estado?: UserAccountStatus;
  page?: number;
  limit?: number;
}

export interface CreateAdminUserInput {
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

export interface UpdateUserStatusInput {
  estado: UserAccountStatus;
  motivo?: string | null;
}

export interface AssignUserRoleInput {
  rolCodigo: SystemRoleCode;
  carreraId?: string | null;
  matricula?: string | null;
  numeroEmpleado?: string | null;
}

function validateUuid(value: string, label: string): string {
  if (!value || typeof value !== 'string' || !UUID_REGEX.test(value.trim())) {
    throw new AppClientError(`${label} inválido`, 400);
  }
  return value.trim();
}

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function normalizeAuditIp(ip?: string | null): string | null {
  if (!ip || typeof ip !== 'string') return null;
  const cleaned = ip.trim().replace(/^::ffff:/i, '');
  return IP_REGEX.test(cleaned) ? cleaned : null;
}

function normalizeUserAgent(ua?: string | null): string | null {
  if (!ua || typeof ua !== 'string') return null;
  return ua.trim().slice(0, 500) || null;
}

function mapPgError(error: unknown, fallbackMessage: string): never {
  const pgErr = error as { code?: string; constraint?: string };
  if (pgErr?.code === '23505') {
    if (pgErr.constraint === 'ux_personas_correo') {
      throw new AppClientError('Ya existe una cuenta registrada con ese correo institucional', 409);
    }
    if (pgErr.constraint === 'uq_alumnos_matricula') {
      throw new AppClientError('La matrícula ya se encuentra registrada en otro expediente', 409);
    }
    if (pgErr.constraint === 'uq_profesores_numero_empleado') {
      throw new AppClientError('El número de empleado ya se encuentra registrado en otro expediente', 409);
    }
    if (
      pgErr.constraint === 'ux_usuarios_roles_global_vigente' ||
      pgErr.constraint === 'ux_usuarios_roles_acotado_vigente'
    ) {
      throw new AppClientError('El usuario ya cuenta con ese rol activo en el ámbito indicado', 409);
    }
    throw new AppClientError('Conflicto de duplicidad con un registro existente', 409);
  }
  if (pgErr?.code === '23000' || pgErr?.code === '23514') {
    throw new AppClientError(fallbackMessage, 409);
  }
  throw error;
}

/**
 * Catálogo de roles y carreras activas para filtros y alta administrativa.
 */
export async function getAdminCatalogs(): Promise<AdminCatalogsResponse> {
  const [rolesRes, carrerasRes] = await Promise.all([
    query<{
      rol_id: string;
      codigo: string;
      nombre: string;
      descripcion: string | null;
      es_rol_sistema: boolean;
    }>(
      `SELECT rol_id, codigo, nombre, descripcion, es_rol_sistema
       FROM seguridad.roles
       ORDER BY es_rol_sistema DESC, nombre ASC`
    ),
    query<{
      carrera_id: string;
      codigo: string;
      nombre: string;
    }>(
      `SELECT carrera_id, codigo, nombre
       FROM nucleo.carreras
       WHERE activa = true
       ORDER BY nombre ASC`
    ),
  ]);

  return {
    roles: rolesRes.rows.map((r) => ({
      rolId: r.rol_id,
      codigo: r.codigo,
      nombre: r.nombre,
      descripcion: r.descripcion ?? null,
      esRolSistema: r.es_rol_sistema,
      requiereCarrera: r.codigo === 'JEFE_CARRERA',
    })),
    carreras: carrerasRes.rows.map((c) => ({
      carreraId: c.carrera_id,
      codigo: c.codigo,
      nombre: c.nombre,
    })),
  };
}

/**
 * Listado paginado de usuarios con búsqueda y filtros por rol y estado.
 * Nunca expone password_hash, CURP ni tokens de sesión.
 */
export async function listAdminUsers(filters: ListUsersFilters): Promise<AdminUsersListResponse> {
  const page = Math.max(1, Math.floor(filters.page ?? 1));
  const limit = Math.min(100, Math.max(1, Math.floor(filters.limit ?? 20)));
  const offset = (page - 1) * limit;

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.q && filters.q.trim()) {
    const escaped = `%${escapeLikePattern(filters.q.trim())}%`;
    params.push(escaped);
    const idx = params.length;
    conditions.push(`(
      pe.nombre_completo ILIKE $${idx} ESCAPE '\\'
      OR pe.correo ILIKE $${idx} ESCAPE '\\'
      OR COALESCE(al.matricula, '') ILIKE $${idx} ESCAPE '\\'
      OR COALESCE(pr.numero_empleado, '') ILIKE $${idx} ESCAPE '\\'
    )`);
  }

  if (filters.estado) {
    params.push(filters.estado);
    conditions.push(`u.estado = $${params.length}`);
  }

  if (filters.rol) {
    params.push(filters.rol);
    conditions.push(`EXISTS (
      SELECT 1
      FROM seguridad.usuarios_roles urf
      JOIN seguridad.roles rf ON rf.rol_id = urf.rol_id
      WHERE urf.usuario_id = u.usuario_id
        AND urf.revocado_en IS NULL
        AND rf.codigo = $${params.length}
    )`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [countRes, summaryRes, listRes] = await Promise.all([
    query<{ total: string }>(
      `SELECT COUNT(*)::text AS total
       FROM seguridad.usuarios u
       JOIN nucleo.personas pe ON pe.persona_id = u.persona_id
       LEFT JOIN academico.alumnos al ON al.persona_id = pe.persona_id
       LEFT JOIN academico.profesores pr ON pr.persona_id = pe.persona_id
       ${whereClause}`,
      params
    ),
    query<{
      total: string;
      activos: string;
      suspendidos: string;
      deshabilitados: string;
    }>(
      `SELECT
         COUNT(*)::text AS total,
         COUNT(*) FILTER (WHERE estado = 'ACTIVO')::text AS activos,
         COUNT(*) FILTER (WHERE estado = 'SUSPENDIDO')::text AS suspendidos,
         COUNT(*) FILTER (WHERE estado = 'DESHABILITADO')::text AS deshabilitados
       FROM seguridad.usuarios`
    ),
    query<{
      usuario_id: string;
      persona_id: string;
      nombre_completo: string;
      correo: string;
      telefono: string | null;
      estado: UserAccountStatus;
      estado_credencial: string | null;
      matricula: string | null;
      numero_empleado: string | null;
      creado_en: string;
      actualizado_en: string;
    }>(
      `SELECT
         u.usuario_id,
         u.persona_id,
         pe.nombre_completo,
         pe.correo,
         pe.telefono,
         u.estado,
         cr.estado AS estado_credencial,
         al.matricula,
         pr.numero_empleado,
         u.creado_en::text AS creado_en,
         u.actualizado_en::text AS actualizado_en
       FROM seguridad.usuarios u
       JOIN nucleo.personas pe ON pe.persona_id = u.persona_id
       LEFT JOIN seguridad.credenciales cr ON cr.usuario_id = u.usuario_id
       LEFT JOIN academico.alumnos al ON al.persona_id = pe.persona_id
       LEFT JOIN academico.profesores pr ON pr.persona_id = pe.persona_id
       ${whereClause}
       ORDER BY u.creado_en DESC, pe.nombre_completo ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
  ]);

  const total = parseInt(countRes.rows[0]?.total || '0', 10);
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const rolesMap = new Map<string, AdminUserRoleItem[]>();
  if (listRes.rows.length > 0) {
    const userIds = listRes.rows.map((r) => r.usuario_id);
    const rolesRes = await query<{
      usuario_rol_id: string;
      usuario_id: string;
      rol_id: string;
      codigo: string;
      nombre: string;
      carrera_id: string | null;
      carrera_codigo: string | null;
      carrera_nombre: string | null;
      asignado_en: string;
    }>(
      `SELECT
         ur.usuario_rol_id,
         ur.usuario_id,
         r.rol_id,
         r.codigo,
         r.nombre,
         ur.carrera_id,
         c.codigo AS carrera_codigo,
         c.nombre AS carrera_nombre,
         ur.asignado_en::text AS asignado_en
       FROM seguridad.usuarios_roles ur
       JOIN seguridad.roles r ON r.rol_id = ur.rol_id
       LEFT JOIN nucleo.carreras c ON c.carrera_id = ur.carrera_id
       WHERE ur.usuario_id = ANY($1::uuid[])
         AND ur.revocado_en IS NULL
       ORDER BY r.codigo ASC, ur.asignado_en ASC`,
      [userIds]
    );

    for (const r of rolesRes.rows) {
      if (!rolesMap.has(r.usuario_id)) {
        rolesMap.set(r.usuario_id, []);
      }
      rolesMap.get(r.usuario_id)!.push({
        usuarioRolId: r.usuario_rol_id,
        rolId: r.rol_id,
        codigo: r.codigo,
        nombre: r.nombre,
        carreraId: r.carrera_id ?? null,
        carreraCodigo: r.carrera_codigo ?? null,
        carreraNombre: r.carrera_nombre ?? null,
        asignadoEn: r.asignado_en,
        revocadoEn: null,
      });
    }
  }

  const summary = summaryRes.rows[0];
  return {
    usuarios: listRes.rows.map((row) => ({
      usuarioId: row.usuario_id,
      personaId: row.persona_id,
      nombreCompleto: row.nombre_completo,
      correo: row.correo,
      telefono: row.telefono ?? null,
      estado: row.estado,
      estadoCredencial: row.estado_credencial ?? null,
      matricula: row.matricula ?? null,
      numeroEmpleado: row.numero_empleado ?? null,
      creadoEn: row.creado_en,
      actualizadoEn: row.actualizado_en,
      roles: rolesMap.get(row.usuario_id) || [],
    })),
    paginacion: {
      page,
      limit,
      total,
      totalPages,
    },
    resumen: {
      total: parseInt(summary?.total || '0', 10),
      activos: parseInt(summary?.activos || '0', 10),
      suspendidos: parseInt(summary?.suspendidos || '0', 10),
      deshabilitados: parseInt(summary?.deshabilitados || '0', 10),
    },
  };
}

/**
 * Detalle completo de una cuenta de usuario sin exponer hashes, CURP ni tokens.
 */
export async function getAdminUserDetail(usuarioId: string): Promise<AdminUserDetailResponse> {
  const normalizedUsuarioId = validateUuid(usuarioId, 'ID de usuario');

  const userRes = await query<{
    usuario_id: string;
    persona_id: string;
    nombres: string;
    apellido_paterno: string;
    apellido_materno: string | null;
    nombre_completo: string;
    correo: string;
    telefono: string | null;
    estado: UserAccountStatus;
    creado_en: string;
    actualizado_en: string;
    cred_estado: string | null;
    cred_intentos_fallidos: number | null;
    cred_bloqueado_hasta: string | null;
    cred_password_actualizado_en: string | null;
    sesiones_activas: string;
  }>(
    `SELECT
       u.usuario_id,
       u.persona_id,
       pe.nombres,
       pe.apellido_paterno,
       pe.apellido_materno,
       pe.nombre_completo,
       pe.correo,
       pe.telefono,
       u.estado,
       u.creado_en::text AS creado_en,
       u.actualizado_en::text AS actualizado_en,
       cr.estado AS cred_estado,
       cr.intentos_fallidos AS cred_intentos_fallidos,
       cr.bloqueado_hasta::text AS cred_bloqueado_hasta,
       cr.password_actualizado_en::text AS cred_password_actualizado_en,
       (
         SELECT COUNT(*)::text
         FROM seguridad.sesiones s
         WHERE s.usuario_id = u.usuario_id
           AND s.revocado_en IS NULL
           AND s.expira_en > CURRENT_TIMESTAMP
       ) AS sesiones_activas
     FROM seguridad.usuarios u
     JOIN nucleo.personas pe ON pe.persona_id = u.persona_id
     LEFT JOIN seguridad.credenciales cr ON cr.usuario_id = u.usuario_id
     WHERE u.usuario_id = $1`,
    [normalizedUsuarioId]
  );

  if (userRes.rows.length === 0) {
    throw new AppClientError('Usuario no encontrado', 404);
  }

  const u = userRes.rows[0];

  const [rolesRes, alumnoRes, profesorRes] = await Promise.all([
    query<{
      usuario_rol_id: string;
      rol_id: string;
      codigo: string;
      nombre: string;
      carrera_id: string | null;
      carrera_codigo: string | null;
      carrera_nombre: string | null;
      asignado_en: string;
      revocado_en: string | null;
    }>(
      `SELECT
         ur.usuario_rol_id,
         r.rol_id,
         r.codigo,
         r.nombre,
         ur.carrera_id,
         c.codigo AS carrera_codigo,
         c.nombre AS carrera_nombre,
         ur.asignado_en::text AS asignado_en,
         ur.revocado_en::text AS revocado_en
       FROM seguridad.usuarios_roles ur
       JOIN seguridad.roles r ON r.rol_id = ur.rol_id
       LEFT JOIN nucleo.carreras c ON c.carrera_id = ur.carrera_id
       WHERE ur.usuario_id = $1
       ORDER BY ur.revocado_en IS NOT NULL ASC, ur.asignado_en DESC`,
      [normalizedUsuarioId]
    ),
    query<{
      alumno_id: string;
      matricula: string;
      estado: string;
      fecha_ingreso: string | null;
      carrera_id: string | null;
      carrera_codigo: string | null;
      carrera_nombre: string | null;
    }>(
      `SELECT
         a.alumno_id,
         a.matricula,
         a.estado,
         a.fecha_ingreso::text AS fecha_ingreso,
         c.carrera_id,
         c.codigo AS carrera_codigo,
         c.nombre AS carrera_nombre
       FROM academico.alumnos a
       LEFT JOIN academico.alumnos_carreras ac
         ON ac.alumno_id = a.alumno_id AND ac.fecha_fin IS NULL
       LEFT JOIN nucleo.carreras c ON c.carrera_id = ac.carrera_id
       WHERE a.persona_id = $1`,
      [u.persona_id]
    ),
    query<{
      profesor_id: string;
      numero_empleado: string;
      estado: string;
    }>(
      `SELECT profesor_id, numero_empleado, estado
       FROM academico.profesores
       WHERE persona_id = $1`,
      [u.persona_id]
    ),
  ]);

  let profesorInfo: AdminUserDetailResponse['profesor'] = null;
  if (profesorRes.rows.length > 0) {
    const p = profesorRes.rows[0];
    const profCarrerasRes = await query<{
      carrera_id: string;
      codigo: string;
      nombre: string;
    }>(
      `SELECT c.carrera_id, c.codigo, c.nombre
       FROM academico.profesores_carreras pc
       JOIN nucleo.carreras c ON c.carrera_id = pc.carrera_id
       WHERE pc.profesor_id = $1 AND pc.fecha_fin IS NULL
       ORDER BY c.nombre ASC`,
      [p.profesor_id]
    );
    profesorInfo = {
      profesorId: p.profesor_id,
      numeroEmpleado: p.numero_empleado,
      estado: p.estado,
      carreras: profCarrerasRes.rows.map((c) => ({
        carreraId: c.carrera_id,
        codigo: c.codigo,
        nombre: c.nombre,
      })),
    };
  }

  const allRoles: AdminUserRoleItem[] = rolesRes.rows.map((r) => ({
    usuarioRolId: r.usuario_rol_id,
    rolId: r.rol_id,
    codigo: r.codigo,
    nombre: r.nombre,
    carreraId: r.carrera_id ?? null,
    carreraCodigo: r.carrera_codigo ?? null,
    carreraNombre: r.carrera_nombre ?? null,
    asignadoEn: r.asignado_en,
    revocadoEn: r.revocado_en ?? null,
  }));

  const al = alumnoRes.rows[0];

  return {
    usuarioId: u.usuario_id,
    personaId: u.persona_id,
    nombres: u.nombres,
    apellidoPaterno: u.apellido_paterno,
    apellidoMaterno: u.apellido_materno ?? null,
    nombreCompleto: u.nombre_completo,
    correo: u.correo,
    telefono: u.telefono ?? null,
    estado: u.estado,
    creadoEn: u.creado_en,
    actualizadoEn: u.actualizado_en,
    credencial: u.cred_estado
      ? {
          estado: u.cred_estado,
          intentosFallidos: Number(u.cred_intentos_fallidos ?? 0),
          bloqueadoHasta: u.cred_bloqueado_hasta ?? null,
          passwordActualizadoEn: u.cred_password_actualizado_en ?? u.creado_en,
        }
      : null,
    sesionesActivas: parseInt(u.sesiones_activas || '0', 10),
    alumno: al
      ? {
          alumnoId: al.alumno_id,
          matricula: al.matricula,
          estado: al.estado,
          fechaIngreso: al.fecha_ingreso ?? null,
          carreraActual:
            al.carrera_id && al.carrera_codigo && al.carrera_nombre
              ? {
                  carreraId: al.carrera_id,
                  codigo: al.carrera_codigo,
                  nombre: al.carrera_nombre,
                }
              : null,
        }
      : null,
    profesor: profesorInfo,
    rolesActivos: allRoles.filter((r) => r.revocadoEn === null),
    historialRoles: allRoles.filter((r) => r.revocadoEn !== null),
  };
}

/**
 * Crea un usuario completo (persona, usuario local, credencial Argon2id, rol inicial,
 * expediente académico si aplica y registro en auditoría) en una transacción atómica.
 */
export async function createAdminUser(
  actorUsuarioId: string,
  input: CreateAdminUserInput,
  audit: AuditContext = {}
): Promise<AdminUserDetailResponse> {
  const normalizedActorId = validateUuid(actorUsuarioId, 'Identidad del administrador');

  const nombres = normalizeWhitespace(input.nombres || '');
  const apellidoPaterno = normalizeWhitespace(input.apellidoPaterno || '');
  const apellidoMaterno = input.apellidoMaterno ? normalizeWhitespace(input.apellidoMaterno) : null;
  const correo = (input.correo || '').trim().toLowerCase();
  const telefono = input.telefono ? input.telefono.trim() : null;
  const matricula = input.matricula ? input.matricula.trim() : null;
  const numeroEmpleado = input.numeroEmpleado ? input.numeroEmpleado.trim() : null;
  const carreraId = input.carreraId ? validateUuid(input.carreraId, 'ID de carrera') : null;

  if (!nombres || !apellidoPaterno) {
    throw new AppClientError('Nombres y apellido paterno son obligatorios', 400);
  }
  if (!EMAIL_REGEX.test(correo)) {
    throw new AppClientError('El formato del correo institucional no es válido', 400);
  }
  if (telefono && (telefono.length < 7 || telefono.length > 30 || !PHONE_REGEX.test(telefono))) {
    throw new AppClientError('El teléfono debe tener entre 7 y 30 caracteres válidos', 400);
  }
  if (!input.password || input.password.length < 10 || input.password.length > 128) {
    throw new AppClientError('La contraseña inicial debe tener entre 10 y 128 caracteres', 400);
  }
  if (input.rolCodigo === 'JEFE_CARRERA' && !carreraId) {
    throw new AppClientError('El rol JEFE_CARRERA requiere seleccionar una carrera', 400);
  }
  if (input.rolCodigo === 'ADMINISTRADOR' && carreraId) {
    throw new AppClientError('El rol ADMINISTRADOR es global y no admite carrera asignada', 400);
  }
  if (input.rolCodigo === 'ALUMNO' && !matricula) {
    throw new AppClientError('La matrícula es obligatoria para crear una cuenta de alumno', 400);
  }
  if (input.rolCodigo === 'PROFESOR' && !numeroEmpleado) {
    throw new AppClientError('El número de empleado es obligatorio para crear una cuenta de profesor', 400);
  }

  // Generar hash Argon2id fuera de la transacción para no retener conexiones del pool
  const passwordHash = await hashPassword(input.password);

  let createdUsuarioId: string;
  try {
    createdUsuarioId = await withUserTransaction(normalizedActorId, async (client) => {
      // 1. Verificar duplicados explícitos
      const existingEmail = await client.query<{ persona_id: string }>(
        `SELECT persona_id FROM nucleo.personas WHERE lower(correo) = lower($1)`,
        [correo]
      );
      if (existingEmail.rows.length > 0) {
        throw new AppClientError('Ya existe una persona registrada con ese correo institucional', 409);
      }

      if (matricula) {
        const existingMat = await client.query<{ alumno_id: string }>(
          `SELECT alumno_id FROM academico.alumnos WHERE matricula = $1`,
          [matricula]
        );
        if (existingMat.rows.length > 0) {
          throw new AppClientError('La matrícula ya se encuentra registrada en otro expediente', 409);
        }
      }

      if (numeroEmpleado) {
        const existingEmp = await client.query<{ profesor_id: string }>(
          `SELECT profesor_id FROM academico.profesores WHERE numero_empleado = $1`,
          [numeroEmpleado]
        );
        if (existingEmp.rows.length > 0) {
          throw new AppClientError('El número de empleado ya se encuentra registrado en otro expediente', 409);
        }
      }

      // 2. Validar rol y carrera (si aplica)
      const rolRes = await client.query<{ rol_id: string; codigo: string }>(
        `SELECT rol_id, codigo FROM seguridad.roles WHERE codigo = $1`,
        [input.rolCodigo]
      );
      if (rolRes.rows.length === 0) {
        throw new AppClientError('El rol solicitado no existe en el catálogo del sistema', 400);
      }
      const rolId = rolRes.rows[0].rol_id;

      if (carreraId) {
        const carreraRes = await client.query<{ carrera_id: string }>(
          `SELECT carrera_id FROM nucleo.carreras WHERE carrera_id = $1 AND activa = true`,
          [carreraId]
        );
        if (carreraRes.rows.length === 0) {
          throw new AppClientError('La carrera seleccionada no existe o no está activa', 404);
        }
      }

      // 3. Crear persona
      const personaRes = await client.query<{ persona_id: string }>(
        `INSERT INTO nucleo.personas (nombres, apellido_paterno, apellido_materno, correo, telefono)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING persona_id`,
        [nombres, apellidoPaterno, apellidoMaterno, correo, telefono]
      );
      const personaId = personaRes.rows[0].persona_id;

      // 4. Crear usuario local
      const usuarioRes = await client.query<{ usuario_id: string }>(
        `INSERT INTO seguridad.usuarios (persona_id, sujeto_identidad, estado)
         VALUES ($1, NULL, 'ACTIVO')
         RETURNING usuario_id`,
        [personaId]
      );
      const usuarioId = usuarioRes.rows[0].usuario_id;

      // 5. Crear credencial Argon2id
      await client.query(
        `INSERT INTO seguridad.credenciales (usuario_id, password_hash, estado)
         VALUES ($1, $2, 'ACTIVO')`,
        [usuarioId, passwordHash]
      );

      // 6. Asignar rol inicial (solo JEFE_CARRERA lleva carrera_id en usuarios_roles)
      const roleScopeCarreraId = input.rolCodigo === 'JEFE_CARRERA' ? carreraId : null;
      await client.query(
        `INSERT INTO seguridad.usuarios_roles (usuario_id, rol_id, carrera_id, asignado_por_usuario_id)
         VALUES ($1, $2, $3, $4)`,
        [usuarioId, rolId, roleScopeCarreraId, normalizedActorId]
      );

      // 7. Crear expediente académico si corresponde
      if (input.rolCodigo === 'ALUMNO' && matricula) {
        const alumnoInsert = await client.query<{ alumno_id: string }>(
          `INSERT INTO academico.alumnos (persona_id, matricula, fecha_ingreso, estado)
           VALUES ($1, $2, CURRENT_DATE, 'ACTIVO')
           RETURNING alumno_id`,
          [personaId, matricula]
        );
        if (carreraId) {
          await client.query(
            `INSERT INTO academico.alumnos_carreras (alumno_id, carrera_id, fecha_inicio)
             VALUES ($1, $2, CURRENT_DATE)`,
            [alumnoInsert.rows[0].alumno_id, carreraId]
          );
        }
      } else if (input.rolCodigo === 'PROFESOR' && numeroEmpleado) {
        const profInsert = await client.query<{ profesor_id: string }>(
          `INSERT INTO academico.profesores (persona_id, numero_empleado, estado)
           VALUES ($1, $2, 'ACTIVO')
           RETURNING profesor_id`,
          [personaId, numeroEmpleado]
        );
        if (carreraId) {
          await client.query(
            `INSERT INTO academico.profesores_carreras (profesor_id, carrera_id, fecha_inicio)
             VALUES ($1, $2, CURRENT_DATE)`,
            [profInsert.rows[0].profesor_id, carreraId]
          );
        }
      }

      // 8. Registrar en auditoría (sin contraseñas ni hashes)
      await client.query(
        `INSERT INTO auditoria.bitacora (
           actor_usuario_id,
           codigo_accion,
           tipo_recurso,
           recurso_id,
           resultado,
           direccion_ip,
           agente_usuario,
           metadatos
         ) VALUES ($1, 'ADMIN_USUARIO_CREAR', 'USUARIO', $2, 'EXITO', $3::inet, $4, $5::jsonb)`,
        [
          normalizedActorId,
          usuarioId,
          normalizeAuditIp(audit.ip),
          normalizeUserAgent(audit.userAgent),
          JSON.stringify({
            correo,
            rolInicial: input.rolCodigo,
            carreraId: carreraId ?? null,
            matricula: matricula ?? null,
            numeroEmpleado: numeroEmpleado ?? null,
          }),
        ]
      );

      return usuarioId;
    });
  } catch (error) {
    mapPgError(error, 'No se pudo crear el usuario debido a una restricción de integridad');
  }

  return getAdminUserDetail(createdUsuarioId);
}

/**
 * Cambia el estado de una cuenta (ACTIVO / SUSPENDIDO / DESHABILITADO).
 * Protege contra auto-modificación, transiciones inválidas y pérdida del último administrador activo.
 * Revoca sesiones activas cuando se suspende o deshabilita.
 */
export async function updateAdminUserStatus(
  actorUsuarioId: string,
  targetUsuarioId: string,
  input: UpdateUserStatusInput,
  audit: AuditContext = {}
): Promise<AdminUserDetailResponse> {
  const normalizedActorId = validateUuid(actorUsuarioId, 'Identidad del administrador');
  const normalizedTargetId = validateUuid(targetUsuarioId, 'ID de usuario');

  if (normalizedActorId === normalizedTargetId) {
    throw new AppClientError(
      'No puedes suspender, deshabilitar ni modificar el estado de tu propia cuenta administrativa',
      403
    );
  }

  const motivo = input.motivo ? input.motivo.trim().slice(0, 300) : null;

  await withUserTransaction(normalizedActorId, async (client) => {
    const userRes = await client.query<{
      usuario_id: string;
      estado: UserAccountStatus;
    }>(
      `SELECT usuario_id, estado
       FROM seguridad.usuarios
       WHERE usuario_id = $1
       FOR UPDATE`,
      [normalizedTargetId]
    );

    if (userRes.rows.length === 0) {
      throw new AppClientError('Usuario no encontrado', 404);
    }

    const currentEstado = userRes.rows[0].estado;
    if (currentEstado === input.estado) {
      throw new AppClientError(`La cuenta ya se encuentra en estado ${currentEstado}`, 409);
    }

    const allowedNext = VALID_STATUS_TRANSITIONS[currentEstado] || [];
    if (!allowedNext.includes(input.estado)) {
      throw new AppClientError(
        `Transición de estado no permitida: no es posible pasar de ${currentEstado} a ${input.estado}`,
        409
      );
    }

    // Si el usuario tiene rol ADMINISTRADOR activo y dejará de estar ACTIVO, proteger el último admin válido
    if (currentEstado === 'ACTIVO' && input.estado !== 'ACTIVO') {
      const targetIsAdminRes = await client.query<{ es_admin: boolean }>(
        `SELECT EXISTS (
           SELECT 1
           FROM seguridad.usuarios_roles ur
           JOIN seguridad.roles r ON r.rol_id = ur.rol_id
           WHERE ur.usuario_id = $1
             AND ur.revocado_en IS NULL
             AND r.codigo = 'ADMINISTRADOR'
         ) AS es_admin`,
        [normalizedTargetId]
      );

      if (targetIsAdminRes.rows[0]?.es_admin) {
        const otherAdminsRes = await client.query<{ usuario_id: string }>(
          `SELECT DISTINCT u.usuario_id
           FROM seguridad.usuarios u
           JOIN seguridad.usuarios_roles ur ON ur.usuario_id = u.usuario_id
           JOIN seguridad.roles r ON r.rol_id = ur.rol_id
           WHERE u.usuario_id <> $1
             AND u.estado = 'ACTIVO'
             AND ur.revocado_en IS NULL
             AND r.codigo = 'ADMINISTRADOR'
           FOR SHARE OF u`,
          [normalizedTargetId]
        );

        if (otherAdminsRes.rows.length === 0) {
          throw new AppClientError(
            'Operación bloqueada: no se puede suspender ni deshabilitar la última cuenta administrativa activa del sistema',
            409
          );
        }
      }
    }

    await client.query(
      `UPDATE seguridad.usuarios
       SET estado = $1
       WHERE usuario_id = $2`,
      [input.estado, normalizedTargetId]
    );

    let revokedSessions = 0;
    if (input.estado === 'SUSPENDIDO' || input.estado === 'DESHABILITADO') {
      const revRes = await client.query(
        `UPDATE seguridad.sesiones
         SET revocado_en = CURRENT_TIMESTAMP
         WHERE usuario_id = $1
           AND revocado_en IS NULL`,
        [normalizedTargetId]
      );
      revokedSessions = revRes.rowCount ?? 0;
    } else if (input.estado === 'ACTIVO') {
      // Al reactivar la cuenta, limpiar posibles bloqueos temporales de contraseña
      await client.query(
        `UPDATE seguridad.credenciales
         SET estado = 'ACTIVO',
             intentos_fallidos = 0,
             bloqueado_hasta = NULL
         WHERE usuario_id = $1
           AND (estado = 'BLOQUEADO' OR bloqueado_hasta IS NOT NULL OR intentos_fallidos > 0)`,
        [normalizedTargetId]
      );
    }

    await client.query(
      `INSERT INTO auditoria.bitacora (
         actor_usuario_id,
         codigo_accion,
         tipo_recurso,
         recurso_id,
         resultado,
         direccion_ip,
         agente_usuario,
         metadatos
       ) VALUES ($1, 'ADMIN_USUARIO_ESTADO_CAMBIO', 'USUARIO', $2, 'EXITO', $3::inet, $4, $5::jsonb)`,
      [
        normalizedActorId,
        normalizedTargetId,
        normalizeAuditIp(audit.ip),
        normalizeUserAgent(audit.userAgent),
        JSON.stringify({
          estadoAnterior: currentEstado,
          estadoNuevo: input.estado,
          sesionesRevocadas: revokedSessions,
          motivo,
        }),
      ]
    );
  });

  return getAdminUserDetail(normalizedTargetId);
}

/**
 * Asigna un rol a un usuario existente respetando separación de funciones y ámbito de carrera.
 */
export async function assignRoleToUser(
  actorUsuarioId: string,
  targetUsuarioId: string,
  input: AssignUserRoleInput,
  audit: AuditContext = {}
): Promise<AdminUserDetailResponse> {
  const normalizedActorId = validateUuid(actorUsuarioId, 'Identidad del administrador');
  const normalizedTargetId = validateUuid(targetUsuarioId, 'ID de usuario');

  if (normalizedActorId === normalizedTargetId) {
    throw new AppClientError(
      'Separación de funciones: no puedes asignarte roles a ti mismo',
      403
    );
  }

  const carreraId = input.carreraId ? validateUuid(input.carreraId, 'ID de carrera') : null;
  const matricula = input.matricula ? input.matricula.trim() : null;
  const numeroEmpleado = input.numeroEmpleado ? input.numeroEmpleado.trim() : null;

  if (input.rolCodigo === 'JEFE_CARRERA' && !carreraId) {
    throw new AppClientError('El rol JEFE_CARRERA requiere especificar una carrera', 400);
  }
  if (input.rolCodigo === 'ADMINISTRADOR' && carreraId) {
    throw new AppClientError('El rol ADMINISTRADOR es global y no admite ámbito de carrera', 400);
  }

  try {
    await withUserTransaction(normalizedActorId, async (client) => {
      const userRes = await client.query<{ usuario_id: string; persona_id: string }>(
        `SELECT usuario_id, persona_id
         FROM seguridad.usuarios
         WHERE usuario_id = $1
         FOR SHARE`,
        [normalizedTargetId]
      );
      if (userRes.rows.length === 0) {
        throw new AppClientError('Usuario no encontrado', 404);
      }
      const personaId = userRes.rows[0].persona_id;

      const rolRes = await client.query<{ rol_id: string }>(
        `SELECT rol_id FROM seguridad.roles WHERE codigo = $1`,
        [input.rolCodigo]
      );
      if (rolRes.rows.length === 0) {
        throw new AppClientError('Rol no encontrado en el catálogo', 404);
      }
      const rolId = rolRes.rows[0].rol_id;

      if (carreraId) {
        const carreraRes = await client.query<{ carrera_id: string }>(
          `SELECT carrera_id FROM nucleo.carreras WHERE carrera_id = $1 AND activa = true`,
          [carreraId]
        );
        if (carreraRes.rows.length === 0) {
          throw new AppClientError('La carrera especificada no existe o está inactiva', 404);
        }
      }

      const roleScopeCarreraId = input.rolCodigo === 'JEFE_CARRERA' ? carreraId : null;

      // Verificar si ya tiene este rol activo
      const existingRoleRes = await client.query<{ usuario_rol_id: string }>(
        roleScopeCarreraId
          ? `SELECT usuario_rol_id
             FROM seguridad.usuarios_roles
             WHERE usuario_id = $1 AND rol_id = $2 AND carrera_id = $3 AND revocado_en IS NULL`
          : `SELECT usuario_rol_id
             FROM seguridad.usuarios_roles
             WHERE usuario_id = $1 AND rol_id = $2 AND carrera_id IS NULL AND revocado_en IS NULL`,
        roleScopeCarreraId
          ? [normalizedTargetId, rolId, roleScopeCarreraId]
          : [normalizedTargetId, rolId]
      );
      if (existingRoleRes.rows.length > 0) {
        throw new AppClientError('El usuario ya cuenta con este rol activo', 409);
      }

      // Asegurar expediente académico si se asigna ALUMNO o PROFESOR
      if (input.rolCodigo === 'ALUMNO') {
        const alRes = await client.query<{ alumno_id: string }>(
          `SELECT alumno_id FROM academico.alumnos WHERE persona_id = $1`,
          [personaId]
        );
        if (alRes.rows.length === 0) {
          if (!matricula) {
            throw new AppClientError(
              'El usuario no tiene expediente de alumno; proporcione una matrícula para asignar el rol ALUMNO',
              400
            );
          }
          const createdAl = await client.query<{ alumno_id: string }>(
            `INSERT INTO academico.alumnos (persona_id, matricula, fecha_ingreso, estado)
             VALUES ($1, $2, CURRENT_DATE, 'ACTIVO')
             RETURNING alumno_id`,
            [personaId, matricula]
          );
          if (carreraId) {
            await client.query(
              `INSERT INTO academico.alumnos_carreras (alumno_id, carrera_id, fecha_inicio)
               VALUES ($1, $2, CURRENT_DATE)`,
              [createdAl.rows[0].alumno_id, carreraId]
            );
          }
        }
      } else if (input.rolCodigo === 'PROFESOR') {
        const prRes = await client.query<{ profesor_id: string }>(
          `SELECT profesor_id FROM academico.profesores WHERE persona_id = $1`,
          [personaId]
        );
        if (prRes.rows.length === 0) {
          if (!numeroEmpleado) {
            throw new AppClientError(
              'El usuario no tiene expediente docente; proporcione un número de empleado para asignar el rol PROFESOR',
              400
            );
          }
          const createdPr = await client.query<{ profesor_id: string }>(
            `INSERT INTO academico.profesores (persona_id, numero_empleado, estado)
             VALUES ($1, $2, 'ACTIVO')
             RETURNING profesor_id`,
            [personaId, numeroEmpleado]
          );
          if (carreraId) {
            await client.query(
              `INSERT INTO academico.profesores_carreras (profesor_id, carrera_id, fecha_inicio)
               VALUES ($1, $2, CURRENT_DATE)`,
              [createdPr.rows[0].profesor_id, carreraId]
            );
          }
        }
      }

      const insertRes = await client.query<{ usuario_rol_id: string }>(
        `INSERT INTO seguridad.usuarios_roles (usuario_id, rol_id, carrera_id, asignado_por_usuario_id)
         VALUES ($1, $2, $3, $4)
         RETURNING usuario_rol_id`,
        [normalizedTargetId, rolId, roleScopeCarreraId, normalizedActorId]
      );

      await client.query(
        `INSERT INTO auditoria.bitacora (
           actor_usuario_id,
           codigo_accion,
           tipo_recurso,
           recurso_id,
           resultado,
           direccion_ip,
           agente_usuario,
           metadatos
         ) VALUES ($1, 'ADMIN_ROL_ASIGNAR', 'USUARIO', $2, 'EXITO', $3::inet, $4, $5::jsonb)`,
        [
          normalizedActorId,
          normalizedTargetId,
          normalizeAuditIp(audit.ip),
          normalizeUserAgent(audit.userAgent),
          JSON.stringify({
            usuarioRolId: insertRes.rows[0].usuario_rol_id,
            rolCodigo: input.rolCodigo,
            carreraId: roleScopeCarreraId,
          }),
        ]
      );
    });
  } catch (error) {
    mapPgError(error, 'No se pudo asignar el rol debido a una restricción de negocio');
  }

  return getAdminUserDetail(normalizedTargetId);
}

/**
 * Revoca una asignación de rol activa mediante UPDATE (nunca DELETE).
 * Protege contra auto-revocación y contra dejar el sistema sin administradores activos.
 */
export async function revokeRoleFromUser(
  actorUsuarioId: string,
  targetUsuarioId: string,
  usuarioRolId: string,
  audit: AuditContext = {}
): Promise<AdminUserDetailResponse> {
  const normalizedActorId = validateUuid(actorUsuarioId, 'Identidad del administrador');
  const normalizedTargetId = validateUuid(targetUsuarioId, 'ID de usuario');
  const normalizedUsuarioRolId = validateUuid(usuarioRolId, 'ID de asignación de rol');

  if (normalizedActorId === normalizedTargetId) {
    throw new AppClientError(
      'Separación de funciones: no puedes revocar tus propios roles',
      403
    );
  }

  await withUserTransaction(normalizedActorId, async (client) => {
    const roleRowRes = await client.query<{
      usuario_rol_id: string;
      usuario_id: string;
      rol_codigo: string;
      carrera_id: string | null;
      usuario_estado: UserAccountStatus;
    }>(
      `SELECT
         ur.usuario_rol_id,
         ur.usuario_id,
         r.codigo AS rol_codigo,
         ur.carrera_id,
         u.estado AS usuario_estado
       FROM seguridad.usuarios_roles ur
       JOIN seguridad.roles r ON r.rol_id = ur.rol_id
       JOIN seguridad.usuarios u ON u.usuario_id = ur.usuario_id
       WHERE ur.usuario_rol_id = $1
         AND ur.usuario_id = $2
         AND ur.revocado_en IS NULL
       FOR UPDATE OF ur`,
      [normalizedUsuarioRolId, normalizedTargetId]
    );

    if (roleRowRes.rows.length === 0) {
      throw new AppClientError('Asignación de rol activa no encontrada para este usuario', 404);
    }

    const assignment = roleRowRes.rows[0];

    // Proteger el último administrador activo del sistema
    if (assignment.rol_codigo === 'ADMINISTRADOR' && assignment.usuario_estado === 'ACTIVO') {
      const otherAdminsRes = await client.query<{ usuario_id: string }>(
        `SELECT DISTINCT u.usuario_id
         FROM seguridad.usuarios u
         JOIN seguridad.usuarios_roles ur ON ur.usuario_id = u.usuario_id
         JOIN seguridad.roles r ON r.rol_id = ur.rol_id
         WHERE u.usuario_id <> $1
           AND u.estado = 'ACTIVO'
           AND ur.revocado_en IS NULL
           AND r.codigo = 'ADMINISTRADOR'
         FOR SHARE OF u`,
        [normalizedTargetId]
      );

      if (otherAdminsRes.rows.length === 0) {
        throw new AppClientError(
          'Operación bloqueada: no se puede revocar el rol del último administrador activo del sistema',
          409
        );
      }
    }

    const updRes = await client.query(
      `UPDATE seguridad.usuarios_roles
       SET revocado_en = CURRENT_TIMESTAMP,
           revocado_por_usuario_id = $1
       WHERE usuario_rol_id = $2
         AND usuario_id = $3
         AND revocado_en IS NULL`,
      [normalizedActorId, normalizedUsuarioRolId, normalizedTargetId]
    );

    if ((updRes.rowCount ?? 0) === 0) {
      throw new AppClientError('La asignación de rol ya fue revocada previamente', 409);
    }

    await client.query(
      `INSERT INTO auditoria.bitacora (
         actor_usuario_id,
         codigo_accion,
         tipo_recurso,
         recurso_id,
         resultado,
         direccion_ip,
         agente_usuario,
         metadatos
       ) VALUES ($1, 'ADMIN_ROL_REVOCAR', 'USUARIO', $2, 'EXITO', $3::inet, $4, $5::jsonb)`,
      [
        normalizedActorId,
        normalizedTargetId,
        normalizeAuditIp(audit.ip),
        normalizeUserAgent(audit.userAgent),
        JSON.stringify({
          usuarioRolId: normalizedUsuarioRolId,
          rolCodigo: assignment.rol_codigo,
          carreraId: assignment.carrera_id ?? null,
        }),
      ]
    );
  });

  return getAdminUserDetail(normalizedTargetId);
}

/**
 * Consulta los registros más recientes de la bitácora de auditoría.
 */
export async function listAdminAuditLogs(limit = 30): Promise<AdminAuditItem[]> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));

  const res = await query<{
    bitacora_id: string;
    actor_usuario_id: string | null;
    actor_nombre: string | null;
    actor_correo: string | null;
    codigo_accion: string;
    tipo_recurso: string | null;
    recurso_id: string | null;
    resultado: 'EXITO' | 'DENEGADO' | 'ERROR';
    ocurrido_en: string;
    metadatos: Record<string, unknown> | null;
  }>(
    `SELECT
       b.bitacora_id,
       b.actor_usuario_id,
       pe.nombre_completo AS actor_nombre,
       pe.correo AS actor_correo,
       b.codigo_accion,
       b.tipo_recurso,
       b.recurso_id::text AS recurso_id,
       b.resultado,
       b.ocurrido_en::text AS ocurrido_en,
       b.metadatos
     FROM auditoria.bitacora b
     LEFT JOIN seguridad.usuarios u ON u.usuario_id = b.actor_usuario_id
     LEFT JOIN nucleo.personas pe ON pe.persona_id = u.persona_id
     ORDER BY b.ocurrido_en DESC
     LIMIT $1`,
    [safeLimit]
  );

  return res.rows.map((r) => ({
    bitacoraId: r.bitacora_id,
    actorUsuarioId: r.actor_usuario_id ?? null,
    actorNombre: r.actor_nombre ?? null,
    actorCorreo: r.actor_correo ?? null,
    codigoAccion: r.codigo_accion,
    tipoRecurso: r.tipo_recurso ?? null,
    recursoId: r.recurso_id ?? null,
    resultado: r.resultado,
    ocurridoEn: r.ocurrido_en,
    metadatos: r.metadatos ?? null,
  }));
}