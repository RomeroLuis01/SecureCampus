/**
 * Semilla de desarrollo del módulo Jefe de Carrera (Wowa).
 *
 * Agrega una SEGUNDA carrera (IGE) con su propio Jefe de Carrera, una materia en su plan
 * y un grupo en el periodo activo. Sin una segunda carrera no se puede demostrar que un
 * jefe NO puede consultar ni modificar datos de otra carrera (IDOR/BOLA).
 *
 * Requisitos: haber ejecutado antes `npm run db:seed` (crea ISC, periodos y usuarios base).
 * Reutiliza las capas de seguridad SEC-05 de seed-dev-users.ts (entorno + sonda en vivo),
 * por lo que solo puede ejecutarse contra una base local de desarrollo.
 *
 * Uso: ALLOW_DEV_SEEDS=true NODE_ENV=development npx tsx scripts/seed-jefe-dev.ts
 */
import type { PoolClient } from 'pg';
import { pool, closePool } from '../backend/src/config/database.js';
import { hashPassword } from '../backend/src/auth/argon2.service.js';
import {
  validateSeedEnvironment,
  verifyDatabaseDestination,
  sanitizeConnectionUrl,
  SeedSecurityError,
} from './seed-dev-users.js';

export const JEFE_IGE_CORREO = 'l.herrera@securecampus.edu';
export const ALUMNO_IGE_CORREO = 'd.ramirez@securecampus.edu';

export interface SeedJefeDevResult {
  success: boolean;
  carreraCodigo: string;
  jefeCorreo: string;
  grupoClave: string;
}

export async function seedJefeDev(options?: {
  client?: Pick<PoolClient, 'query' | 'release'>;
  env?: Record<string, string | undefined>;
  skipClosePool?: boolean;
}): Promise<SeedJefeDevResult> {
  const envSource = options?.env ?? process.env;

  // Capa 1: entorno de desarrollo explícito (NODE_ENV, ALLOW_DEV_SEEDS, host local, rol app)
  const validatedConfig = validateSeedEnvironment(envSource);

  const client = options?.client ?? (await pool.connect());
  let inTransaction = false;

  try {
    // Capa 2: sonda en vivo del destino antes de cualquier escritura
    await verifyDatabaseDestination(client, validatedConfig);

    console.log('\n--- Sembrando datos del módulo Jefe de Carrera (segunda carrera IGE) ---');

    await client.query('BEGIN');
    inTransaction = true;

    // Prerrequisito: periodo activo creado por la semilla base
    const periodoRes = await client.query<{ periodo_academico_id: string }>(
      `SELECT periodo_academico_id FROM academico.periodos_academicos WHERE codigo = '2026-B'`
    );
    const periodoActivoId = periodoRes.rows[0]?.periodo_academico_id;
    if (!periodoActivoId) {
      throw new Error('Falta el periodo 2026-B. Ejecuta primero `npm run db:seed`.');
    }

    // 1. Segunda carrera
    const carreraRes = await client.query<{ carrera_id: string }>(
      `INSERT INTO nucleo.carreras (codigo, nombre, descripcion, estado)
       VALUES ('IGE', 'Ingeniería en Gestión Empresarial', 'Carrera de Gestión Empresarial', 'ACTIVA')
       ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre
       RETURNING carrera_id`
    );
    const carreraId = carreraRes.rows[0].carrera_id;

    // 2. Jefe de Carrera de IGE (rol acotado a su carrera)
    const passJefe = await hashPassword('JefeGestion2026!');
    const persona = await client.query<{ persona_id: string }>(
      `INSERT INTO nucleo.personas (nombres, apellido_paterno, correo)
       VALUES ('Lucía', 'Herrera', $1)
       ON CONFLICT (lower(correo)) DO UPDATE SET nombres = EXCLUDED.nombres
       RETURNING persona_id`,
      [JEFE_IGE_CORREO]
    );
    const usuario = await client.query<{ usuario_id: string }>(
      `INSERT INTO seguridad.usuarios (persona_id, sujeto_identidad, estado)
       VALUES ($1, NULL, 'ACTIVO')
       ON CONFLICT (persona_id) DO UPDATE SET estado = 'ACTIVO'
       RETURNING usuario_id`,
      [persona.rows[0].persona_id]
    );
    const usuarioId = usuario.rows[0].usuario_id;
    await client.query(
      `INSERT INTO seguridad.credenciales (usuario_id, password_hash, estado)
       VALUES ($1, $2, 'ACTIVO')
       ON CONFLICT (usuario_id) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
      [usuarioId, passJefe]
    );
    await client.query(
      `INSERT INTO seguridad.usuarios_roles (usuario_id, rol_id, carrera_id, asignado_por_usuario_id)
       SELECT $1, rol_id, $2, NULL FROM seguridad.roles WHERE codigo = 'JEFE_CARRERA'
       ON CONFLICT DO NOTHING`,
      [usuarioId, carreraId]
    );

    // 3. Materia del plan IGE
    const materiaRes = await client.query<{ materia_id: string }>(
      `INSERT INTO academico.materias (codigo, nombre, creditos, estado)
       VALUES ('GE-501', 'Contabilidad de Costos', 6, 'ACTIVA')
       ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre
       RETURNING materia_id`
    );
    const cmRes = await client.query<{ carrera_materia_id: string }>(
      `INSERT INTO academico.carreras_materias (carrera_id, materia_id, semestre, es_obligatoria)
       VALUES ($1, $2, 5, true)
       ON CONFLICT (carrera_id, materia_id) DO UPDATE SET semestre = EXCLUDED.semestre
       RETURNING carrera_materia_id`,
      [carreraId, materiaRes.rows[0].materia_id]
    );

    // 4. Grupo de IGE en el periodo activo (objetivo de las pruebas de IDOR desde ISC)
    await client.query(
      `INSERT INTO academico.grupos (carrera_materia_id, periodo_academico_id, clave_grupo, cupo_maximo, estado)
       VALUES ($1, $2, 'G-501A', 25, 'ABIERTO')
       ON CONFLICT (carrera_materia_id, periodo_academico_id, clave_grupo) DO UPDATE SET estado = 'ABIERTO'`,
      [cmRes.rows[0].carrera_materia_id, periodoActivoId]
    );

    // 5. Horarios y aulas del periodo activo (el trigger asigna periodo_academico_id).
    //    Sin llave única natural: NOT EXISTS mantiene la semilla idempotente.
    const sesiones: Array<[string, number, string, string, string]> = [
      ['G-601A', 1, '07:00', '09:00', 'Lab Redes 3'],
      ['G-601A', 3, '07:00', '09:00', 'Lab Redes 3'],
      ['G-603A', 2, '09:00', '11:00', 'Aula 204'],
      ['G-603A', 4, '09:00', '11:00', 'Aula 204'],
      ['G-501A', 1, '07:00', '09:00', 'Aula 110'],
    ];
    for (const [clave, dia, inicio, fin, aula] of sesiones) {
      await client.query(
        `INSERT INTO academico.sesiones_grupo (grupo_id, dia_semana, hora_inicio, hora_fin, aula)
         SELECT g.grupo_id, $2, $3::time, $4::time, $5
           FROM academico.grupos g
          WHERE g.clave_grupo = $1 AND g.periodo_academico_id = $6
            AND NOT EXISTS (
              SELECT 1 FROM academico.sesiones_grupo s
               WHERE s.grupo_id = g.grupo_id AND s.dia_semana = $2 AND s.hora_inicio = $3::time
            )`,
        [clave, dia, inicio, fin, aula, periodoActivoId]
      );
    }

    // 6. Alumno de IGE (para probar que el jefe de ISC no ve ni resuelve sus solicitudes)
    const passAlu = await hashPassword('EstudianteGestion2026!');
    const aluPersona = await client.query<{ persona_id: string }>(
      `INSERT INTO nucleo.personas (nombres, apellido_paterno, correo)
       VALUES ('Diego', 'Ramírez', $1)
       ON CONFLICT (lower(correo)) DO UPDATE SET nombres = EXCLUDED.nombres
       RETURNING persona_id`,
      [ALUMNO_IGE_CORREO]
    );
    const aluPersonaId = aluPersona.rows[0].persona_id;
    const aluRes = await client.query<{ alumno_id: string }>(
      `INSERT INTO academico.alumnos (persona_id, matricula, estado)
       VALUES ($1, '202405077', 'ACTIVO')
       ON CONFLICT (persona_id) DO UPDATE SET matricula = EXCLUDED.matricula
       RETURNING alumno_id`,
      [aluPersonaId]
    );
    const aluUsuario = await client.query<{ usuario_id: string }>(
      `INSERT INTO seguridad.usuarios (persona_id, sujeto_identidad, estado)
       VALUES ($1, NULL, 'ACTIVO')
       ON CONFLICT (persona_id) DO UPDATE SET estado = 'ACTIVO'
       RETURNING usuario_id`,
      [aluPersonaId]
    );
    await client.query(
      `INSERT INTO seguridad.credenciales (usuario_id, password_hash, estado)
       VALUES ($1, $2, 'ACTIVO')
       ON CONFLICT (usuario_id) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
      [aluUsuario.rows[0].usuario_id, passAlu]
    );
    await client.query(
      `INSERT INTO seguridad.usuarios_roles (usuario_id, rol_id, carrera_id, asignado_por_usuario_id)
       SELECT $1, rol_id, NULL, NULL FROM seguridad.roles WHERE codigo = 'ALUMNO'
       ON CONFLICT DO NOTHING`,
      [aluUsuario.rows[0].usuario_id]
    );
    await client.query(
      `INSERT INTO academico.alumnos_carreras (alumno_id, carrera_id, fecha_inicio, fecha_fin)
       VALUES ($1, $2, '2024-08-01', NULL)
       ON CONFLICT DO NOTHING`,
      [aluRes.rows[0].alumno_id, carreraId]
    );

    // 7. Solicitudes abiertas de ejemplo. Solo se crean si el alumno no tiene ya una
    //    abierta (PENDIENTE/EN_REVISION) del mismo tipo, para mantener la idempotencia.
    const solicitudes: Array<[string, string, string]> = [
      ['v.morales@securecampus.edu', 'CONSTANCIA', 'Constancia de estudios para trámite de beca.'],
      ['v.morales@securecampus.edu', 'SOBRECUPO', 'Solicito un lugar adicional en el grupo G-601A.'],
      ['v.morales@securecampus.edu', 'CARDEX', 'Cardex actualizado para movilidad académica.'],
      [ALUMNO_IGE_CORREO, 'BAJA_TEMPORAL', 'Baja temporal por motivos laborales.'],
    ];
    for (const [correo, tipo, obs] of solicitudes) {
      await client.query(
        `INSERT INTO solicitudes.solicitudes (solicitante_usuario_id, tipo_solicitud_id, estado, observaciones)
         SELECT u.usuario_id, ts.tipo_solicitud_id, 'PENDIENTE', $3
           FROM seguridad.usuarios u
           JOIN nucleo.personas p ON p.persona_id = u.persona_id
           JOIN solicitudes.tipos_solicitud ts ON ts.codigo = $2
          WHERE lower(p.correo) = lower($1)
            AND NOT EXISTS (
              SELECT 1 FROM solicitudes.solicitudes s
               WHERE s.solicitante_usuario_id = u.usuario_id
                 AND s.tipo_solicitud_id = ts.tipo_solicitud_id
                 AND s.estado IN ('PENDIENTE', 'EN_REVISION')
            )`,
        [correo, tipo, obs]
      );
    }

    // 8. Planta docente adicional para la Fase 4 (asignaciones y choques de horario).
    //    Solo persona + profesor + adscripción: no reciben cuenta de acceso (eso es Administración).
    const profesores: Array<[string, string, string, string, string, 'ACTIVO' | 'INACTIVO']> = [
      ['Mariana', 'Ortiz', 'm.ortiz@securecampus.edu', 'DOC-9102', 'ISC', 'ACTIVO'],
      ['Jorge', 'Pineda', 'j.pineda@securecampus.edu', 'DOC-6650', 'ISC', 'INACTIVO'],
      ['Ricardo', 'Salas', 'r.salas@securecampus.edu', 'DOC-7310', 'IGE', 'ACTIVO'],
    ];
    for (const [nombres, apellido, correo, numEmpleado, carreraCodigo, estadoProf] of profesores) {
      const pp = await client.query<{ persona_id: string }>(
        `INSERT INTO nucleo.personas (nombres, apellido_paterno, correo)
         VALUES ($1, $2, $3)
         ON CONFLICT (lower(correo)) DO UPDATE SET nombres = EXCLUDED.nombres
         RETURNING persona_id`,
        [nombres, apellido, correo]
      );
      const pr = await client.query<{ profesor_id: string }>(
        `INSERT INTO academico.profesores (persona_id, numero_empleado, estado)
         VALUES ($1, $2, $3)
         ON CONFLICT (persona_id) DO UPDATE SET estado = EXCLUDED.estado
         RETURNING profesor_id`,
        [pp.rows[0].persona_id, numEmpleado, estadoProf]
      );
      await client.query(
        `INSERT INTO academico.profesores_carreras (profesor_id, carrera_id, fecha_inicio)
         SELECT $1, c.carrera_id, '2024-08-01' FROM nucleo.carreras c WHERE c.codigo = $2
         ON CONFLICT DO NOTHING`,
        [pr.rows[0].profesor_id, carreraCodigo]
      );
    }

    // 9. Segunda alumna de ISC inscrita en G-603A: deja al grupo con 2 inscritos para probar
    //    que el cupo no puede bajar de los alumnos ya inscritos. Sin cuenta de acceso.
    const sofPersona = await client.query<{ persona_id: string }>(
      `INSERT INTO nucleo.personas (nombres, apellido_paterno, correo)
       VALUES ('Sofía', 'Navarro', 's.navarro@securecampus.edu')
       ON CONFLICT (lower(correo)) DO UPDATE SET nombres = EXCLUDED.nombres
       RETURNING persona_id`
    );
    const sofAlumno = await client.query<{ alumno_id: string }>(
      `INSERT INTO academico.alumnos (persona_id, matricula, estado)
       VALUES ($1, '202301088', 'ACTIVO')
       ON CONFLICT (persona_id) DO UPDATE SET matricula = EXCLUDED.matricula
       RETURNING alumno_id`,
      [sofPersona.rows[0].persona_id]
    );
    await client.query(
      `INSERT INTO academico.alumnos_carreras (alumno_id, carrera_id, fecha_inicio, fecha_fin)
       SELECT $1, c.carrera_id, '2023-08-01', NULL FROM nucleo.carreras c WHERE c.codigo = 'ISC'
       ON CONFLICT DO NOTHING`,
      [sofAlumno.rows[0].alumno_id]
    );
    await client.query(
      `INSERT INTO academico.inscripciones (alumno_id, grupo_id, estado)
       SELECT $1, g.grupo_id, 'INSCRITO'
         FROM academico.grupos g
        WHERE g.clave_grupo = 'G-603A' AND g.periodo_academico_id = $2
       ON CONFLICT DO NOTHING`,
      [sofAlumno.rows[0].alumno_id, periodoActivoId]
    );

    // 10. Alumno INACTIVO de ISC (Fase 5): el servidor debe rechazar su inscripción (409). Sin cuenta.
    const andPersona = await client.query<{ persona_id: string }>(
      `INSERT INTO nucleo.personas (nombres, apellido_paterno, correo)
       VALUES ('Andrés', 'Luna', 'a.luna@securecampus.edu')
       ON CONFLICT (lower(correo)) DO UPDATE SET nombres = EXCLUDED.nombres
       RETURNING persona_id`
    );
    const andAlumno = await client.query<{ alumno_id: string }>(
      `INSERT INTO academico.alumnos (persona_id, matricula, estado)
       VALUES ($1, '202201015', 'INACTIVO')
       ON CONFLICT (persona_id) DO UPDATE SET matricula = EXCLUDED.matricula, estado = EXCLUDED.estado
       RETURNING alumno_id`,
      [andPersona.rows[0].persona_id]
    );
    await client.query(
      `INSERT INTO academico.alumnos_carreras (alumno_id, carrera_id, fecha_inicio, fecha_fin)
       SELECT $1, c.carrera_id, '2022-08-01', NULL FROM nucleo.carreras c WHERE c.codigo = 'ISC'
       ON CONFLICT DO NOTHING`,
      [andAlumno.rows[0].alumno_id]
    );

    await client.query('COMMIT');
    inTransaction = false;
    console.log(
      `ÉXITO: carrera IGE, jefe ${JEFE_IGE_CORREO}, alumno ${ALUMNO_IGE_CORREO}, grupo G-501A, horarios, solicitudes, planta docente y alumnos de prueba sembrados.`
    );

    return { success: true, carreraCodigo: 'IGE', jefeCorreo: JEFE_IGE_CORREO, grupoClave: 'G-501A' };
  } catch (error) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignorar error secundario de rollback
      }
    }
    const message = error instanceof Error ? sanitizeConnectionUrl(error.message) : 'Error desconocido';
    console.error(`\n[Semillas Jefe Error] ${message}`);
    throw error;
  } finally {
    if (typeof client.release === 'function') {
      client.release();
    }
    if (!options?.skipClosePool && !options?.client) {
      await closePool();
    }
  }
}

const isDirectCliExecution =
  process.argv[1] &&
  (process.argv[1].endsWith('seed-jefe-dev.ts') || process.argv[1].endsWith('seed-jefe-dev.js'));

if (isDirectCliExecution) {
  seedJefeDev()
    .then(() => process.exit(0))
    .catch((err) => {
      const code = err instanceof SeedSecurityError ? err.code : 'UNKNOWN';
      const msg = err instanceof Error ? sanitizeConnectionUrl(err.message) : 'Error desconocido';
      console.error(`\n[ABORTADO SEC-05 (${code})]: ${msg}`);
      process.exit(1);
    });
}
