import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import pg from 'pg';
import type { Pool, PoolClient } from 'pg';
import http from 'node:http';
import crypto from 'node:crypto';
import {
  validateTestDatabaseUrl,
  isTestEnvironmentConfigured,
} from '../helpers/testDbGuard.js';

const { Pool: PgPool } = pg;

// Bind database.ts strictly to the validated isolated TEST_DATABASE_URL pool (real PostgreSQL, zero mocks)
const { getOrCreateTestPool, closeSharedTestPool } = vi.hoisted(() => {
  const state: { pool: Pool | null } = { pool: null };

  const getPool = (): Pool => {
    if (!state.pool) {
      const rawUrl = process.env.TEST_DATABASE_URL;
      if (!rawUrl || !rawUrl.includes('_test')) {
        throw new Error('TEST_DATABASE_URL must target an isolated *_test database');
      }
      state.pool = new pg.Pool({
        connectionString: rawUrl.trim(),
        max: 10,
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 15000,
      });
    }
    return state.pool;
  };

  const closePool = async (): Promise<void> => {
    if (state.pool) {
      await state.pool.end();
      state.pool = null;
    }
  };

  return { getOrCreateTestPool: getPool, closeSharedTestPool: closePool };
});

vi.mock('../../src/config/database.js', () => ({
  get pool() {
    return getOrCreateTestPool();
  },
  query: (text: string, params?: unknown[]) => getOrCreateTestPool().query(text, params),
  checkDatabaseConnection: async () => {
    try {
      const r = await getOrCreateTestPool().query('SELECT 1 AS ready');
      return Boolean(r.rows.length > 0);
    } catch {
      return false;
    }
  },
  closePool: () => closeSharedTestPool(),
  withUserTransaction: async <T>(
    usuarioId: string,
    cb: (client: any) => Promise<T>,
    options?: { pool?: Pool }
  ) => {
    const { withUserTransaction: realWithUserTransaction } = await import('../../src/db/transaction.js');
    return realWithUserTransaction<T>(usuarioId, cb, {
      pool: options?.pool ?? getOrCreateTestPool(),
    });
  },
}));

import { config } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { hashPassword } from '../../src/auth/argon2.service.js';
import { capturePartialGrade } from '../../src/academic/grade.service.js';

describe('Teacher Module Integration Suite (Real Express HTTP + PostgreSQL 16)', () => {
  const isConfigured = isTestEnvironmentConfigured();

  it('guardia de aislamiento: rechaza ejecutar pruebas contra la base de desarrollo securecampus', () => {
    expect(() => {
      validateTestDatabaseUrl('postgres://securecampus_app:dev_app@localhost:5433/securecampus');
    }).toThrow(/CRITICAL SAFETY VIOLATION/);
  });

  describe.skipIf(!isConfigured)('Live Integration Suite against securecampus_test', () => {
    let testPool: Pool;
    let server: http.Server;
    let baseUrl: string;

    const runHex = crypto.randomBytes(4).toString('hex').toUpperCase();
    const testPassword = 'ProfIntegration2026!';
    const validOrigin = config.corsOrigins[0] || 'http://localhost:5173';

    // Tracked created IDs for safe cleanup without DELETE
    const createdPeriodoIds: string[] = [];
    const createdUsuarioIds: string[] = [];
    const createdProfesorIds: string[] = [];
    const createdAsignacionIds: string[] = [];

    let adminUsuarioId: string;

    let profA = {
      personaId: '',
      usuarioId: '',
      profesorId: '',
      correo: `prof_a_${runHex.toLowerCase()}@test.securecampus.edu`,
      numeroEmpleado: `T_PROF_A_${runHex}`,
      cookie: '',
    };

    let profB = {
      personaId: '',
      usuarioId: '',
      profesorId: '',
      correo: `prof_b_${runHex.toLowerCase()}@test.securecampus.edu`,
      numeroEmpleado: `T_PROF_B_${runHex}`,
      cookie: '',
    };

    let studentUser = {
      personaId: '',
      usuarioId: '',
      alumnoId: '',
      correo: `est_t_${runHex.toLowerCase()}@test.securecampus.edu`,
      matricula: `T_MAT_${runHex}`,
      cookie: '',
    };

    let carreraAId = '';
    let carreraBId = '';
    let periodoActivoId = '';
    let periodoCerradoId = '';

    let grupoA1Id = '';
    let grupoA2RevocableId = '';
    let grupoCerradoId = '';
    let grupoPeriodoCerradoId = '';
    let grupoBId = '';

    let insA1InscritoId = '';
    let insA1CompletadaId = '';
    let insA1CanceladaId = '';
    let insA2ConcurrentId = '';
    let insA2SecondId = '';
    let insCerradoId = '';
    let insPeriodoCerradoId = '';

    let asigA2Id = '';

    async function httpRequest(
      method: 'GET' | 'POST' | 'PATCH',
      routePath: string,
      options?: {
        cookie?: string;
        origin?: string | null;
        body?: unknown;
      }
    ): Promise<{ status: number; json: any; setCookie: string[] }> {
      const headers: Record<string, string> = {};
      if (options?.cookie) {
        headers['Cookie'] = options.cookie;
      }
      if (options?.origin !== undefined && options.origin !== null) {
        headers['Origin'] = options.origin;
      }
      if (options?.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }

      const response = await fetch(`${baseUrl}${routePath}`, {
        method,
        headers,
        body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      });

      const setCookie =
        typeof response.headers.getSetCookie === 'function'
          ? response.headers.getSetCookie()
          : [];
      const json = await response.json().catch(() => ({}));
      return { status: response.status, json, setCookie };
    }

    async function loginAndGetCookie(identifier: string): Promise<string> {
      const res = await httpRequest('POST', '/api/v1/auth/login', {
        origin: validOrigin,
        body: { identifier, password: testPassword },
      });
      expect(res.status).toBe(200);
      const sessionCookie = res.setCookie.find((c) => c.startsWith(`${config.SESSION_COOKIE_NAME}=`));
      expect(sessionCookie).toBeDefined();
      return sessionCookie!.split(';')[0];
    }

    beforeAll(async () => {
      validateTestDatabaseUrl(process.env.TEST_DATABASE_URL);
      testPool = getOrCreateTestPool();

      // 1. Verify PostgreSQL 16 and strictly isolated database name
      const dbMeta = await testPool.query<{ db: string; usr: string; ver: string }>(
        'SELECT current_database() AS db, current_user AS usr, version() AS ver'
      );
      expect(dbMeta.rows[0].db).toBe('securecampus_test');
      expect(dbMeta.rows[0].ver).toContain('PostgreSQL 16');

      // 2. Start HTTP Express server bound to ephemeral localhost port
      const app = createApp(config);
      await new Promise<void>((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (!addr || typeof addr === 'string') {
            throw new Error('Failed to bind integration test server');
          }
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });

      // 3. Seed isolated fixtures inside securecampus_test
      const passwordHash = await hashPassword(testPassword);

      const rolesRes = await testPool.query<{ rol_id: string; codigo: string }>(
        `SELECT rol_id, codigo FROM seguridad.roles WHERE codigo IN ('PROFESOR', 'ALUMNO', 'ADMINISTRADOR')`
      );
      const roleMap = new Map(rolesRes.rows.map((r) => [r.codigo, r.rol_id]));
      const profRolId = roleMap.get('PROFESOR')!;
      const alumRolId = roleMap.get('ALUMNO')!;
      const adminRolId = roleMap.get('ADMINISTRADOR')!;

      // Helper to create person + user + credential + role
      async function createUserAccount(opts: {
        nombres: string;
        apellidoPaterno: string;
        correo: string;
        telefono?: string | null;
        rolId: string;
      }) {
        const pRes = await testPool.query<{ persona_id: string }>(
          `INSERT INTO nucleo.personas (nombres, apellido_paterno, correo, telefono)
           VALUES ($1, $2, $3, $4)
           RETURNING persona_id`,
          [opts.nombres, opts.apellidoPaterno, opts.correo, opts.telefono ?? null]
        );
        const personaId = pRes.rows[0].persona_id;

        const uRes = await testPool.query<{ usuario_id: string }>(
          `INSERT INTO seguridad.usuarios (persona_id, estado) VALUES ($1, 'ACTIVO') RETURNING usuario_id`,
          [personaId]
        );
        const usuarioId = uRes.rows[0].usuario_id;
        createdUsuarioIds.push(usuarioId);

        await testPool.query(
          `INSERT INTO seguridad.credenciales (usuario_id, password_hash, estado) VALUES ($1, $2, 'ACTIVO')`,
          [usuarioId, passwordHash]
        );

        await testPool.query(
          `INSERT INTO seguridad.usuarios_roles (usuario_id, rol_id, carrera_id, asignado_por_usuario_id)
           VALUES ($1, $2, NULL, NULL)`,
          [usuarioId, opts.rolId]
        );

        return { personaId, usuarioId };
      }

      const adminAcc = await createUserAccount({
        nombres: 'Admin',
        apellidoPaterno: `Test${runHex}`,
        correo: `adm_t_${runHex.toLowerCase()}@test.securecampus.edu`,
        rolId: adminRolId,
      });
      adminUsuarioId = adminAcc.usuarioId;

      const profAAcc = await createUserAccount({
        nombres: 'Elena',
        apellidoPaterno: `DocenteA${runHex}`,
        correo: profA.correo,
        telefono: '5511002200',
        rolId: profRolId,
      });
      profA.personaId = profAAcc.personaId;
      profA.usuarioId = profAAcc.usuarioId;

      const profBAcc = await createUserAccount({
        nombres: 'Marco',
        apellidoPaterno: `DocenteB${runHex}`,
        correo: profB.correo,
        telefono: '5522003300',
        rolId: profRolId,
      });
      profB.personaId = profBAcc.personaId;
      profB.usuarioId = profBAcc.usuarioId;

      const estAcc = await createUserAccount({
        nombres: 'Sofia',
        apellidoPaterno: `Alumna${runHex}`,
        correo: studentUser.correo,
        rolId: alumRolId,
      });
      studentUser.personaId = estAcc.personaId;
      studentUser.usuarioId = estAcc.usuarioId;

      // Careers
      const carARes = await testPool.query<{ carrera_id: string }>(
        `INSERT INTO nucleo.carreras (codigo, nombre, estado)
         VALUES ($1, $2, 'ACTIVA') RETURNING carrera_id`,
        [`T_CA_${runHex}`, `Ingeniería Pruebas A ${runHex}`]
      );
      carreraAId = carARes.rows[0].carrera_id;

      const carBRes = await testPool.query<{ carrera_id: string }>(
        `INSERT INTO nucleo.carreras (codigo, nombre, estado)
         VALUES ($1, $2, 'ACTIVA') RETURNING carrera_id`,
        [`T_CB_${runHex}`, `Ingeniería Pruebas B ${runHex}`]
      );
      carreraBId = carBRes.rows[0].carrera_id;

      // Professors + career affiliations
      const prARes = await testPool.query<{ profesor_id: string }>(
        `INSERT INTO academico.profesores (persona_id, numero_empleado, estado)
         VALUES ($1, $2, 'ACTIVO') RETURNING profesor_id`,
        [profA.personaId, profA.numeroEmpleado]
      );
      profA.profesorId = prARes.rows[0].profesor_id;
      createdProfesorIds.push(profA.profesorId);

      await testPool.query(
        `INSERT INTO academico.profesores_carreras (profesor_id, carrera_id, fecha_inicio, fecha_fin)
         VALUES ($1, $2, '2024-01-10', NULL), ($1, $3, '2025-02-01', NULL)`,
        [profA.profesorId, carreraAId, carreraBId]
      );

      const prBRes = await testPool.query<{ profesor_id: string }>(
        `INSERT INTO academico.profesores (persona_id, numero_empleado, estado)
         VALUES ($1, $2, 'ACTIVO') RETURNING profesor_id`,
        [profB.personaId, profB.numeroEmpleado]
      );
      profB.profesorId = prBRes.rows[0].profesor_id;
      createdProfesorIds.push(profB.profesorId);

      await testPool.query(
        `INSERT INTO academico.profesores_carreras (profesor_id, carrera_id, fecha_inicio, fecha_fin)
         VALUES ($1, $2, '2024-01-10', NULL)`,
        [profB.profesorId, carreraBId]
      );

      // Helper for creating active students in Carrera A and Carrera B
      async function createStudent(tag: string, nombres: string, apellido: string, careerIds: string[]) {
        const pRes = await testPool.query<{ persona_id: string }>(
          `INSERT INTO nucleo.personas (nombres, apellido_paterno, correo)
           VALUES ($1, $2, $3) RETURNING persona_id`,
          [nombres, apellido, `${tag.toLowerCase()}_${runHex.toLowerCase()}@test.securecampus.edu`]
        );
        const aRes = await testPool.query<{ alumno_id: string }>(
          `INSERT INTO academico.alumnos (persona_id, matricula, estado)
           VALUES ($1, $2, 'ACTIVO') RETURNING alumno_id`,
          [pRes.rows[0].persona_id, `${tag}_${runHex}`]
        );
        const alumnoId = aRes.rows[0].alumno_id;
        for (const cId of careerIds) {
          await testPool.query(
            `INSERT INTO academico.alumnos_carreras (alumno_id, carrera_id, fecha_inicio, fecha_fin)
             VALUES ($1, $2, '2024-08-01', NULL)`,
            [alumnoId, cId]
          );
        }
        return alumnoId;
      }

      const stuMainRes = await testPool.query<{ alumno_id: string }>(
        `INSERT INTO academico.alumnos (persona_id, matricula, estado)
         VALUES ($1, $2, 'ACTIVO') RETURNING alumno_id`,
        [studentUser.personaId, studentUser.matricula]
      );
      studentUser.alumnoId = stuMainRes.rows[0].alumno_id;
      await testPool.query(
        `INSERT INTO academico.alumnos_carreras (alumno_id, carrera_id, fecha_inicio, fecha_fin)
         VALUES ($1, $2, '2024-08-01', NULL)`,
        [studentUser.alumnoId, carreraAId]
      );

      const alumnoCompletadaId = await createStudent('COMP', 'Carlos', `Completado${runHex}`, [carreraAId]);
      const alumnoCanceladaId = await createStudent('CANC', 'Lucia', `Cancelada${runHex}`, [carreraAId]);
      const alumnoExtra2Id = await createStudent('EXT2', 'Mateo', `ExtraDos${runHex}`, [carreraAId]);
      const alumnoBId = await createStudent('ALUB', 'Valeria', `GrupoB${runHex}`, [carreraBId]);

      // Non-overlapping periods (based on max non-cancelled fecha_fin in securecampus_test)
      const maxFinRes = await testPool.query<{ base_date: string }>(
        `SELECT (GREATEST(COALESCE(MAX(fecha_fin), '2035-01-01'::date), '2035-01-01'::date) + 10)::text AS base_date
         FROM academico.periodos_academicos
         WHERE estado <> 'CANCELADO'`
      );
      const baseDate = maxFinRes.rows[0].base_date;

      const perActRes = await testPool.query<{ periodo_academico_id: string }>(
        `INSERT INTO academico.periodos_academicos (codigo, nombre, fecha_inicio, fecha_fin, estado)
         VALUES ($1, $2, $3::date, $3::date + 30, 'ACTIVO')
         RETURNING periodo_academico_id`,
        [`T_PER_ACT_${runHex}`, `Periodo Activo Test ${runHex}`, baseDate]
      );
      periodoActivoId = perActRes.rows[0].periodo_academico_id;
      createdPeriodoIds.push(periodoActivoId);

      // Insert second period as ACTIVO first so groups can be created, then close it after setup
      const perCerrRes = await testPool.query<{ periodo_academico_id: string }>(
        `INSERT INTO academico.periodos_academicos (codigo, nombre, fecha_inicio, fecha_fin, estado)
         VALUES ($1, $2, $3::date + 40, $3::date + 70, 'ACTIVO')
         RETURNING periodo_academico_id`,
        [`T_PER_CER_${runHex}`, `Periodo Cerrado Test ${runHex}`, baseDate]
      );
      periodoCerradoId = perCerrRes.rows[0].periodo_academico_id;
      createdPeriodoIds.push(periodoCerradoId);

      // Subjects & plan mapping (distinct subjects per group in same active period to respect ux_inscripciones_materia_periodo)
      const matRes = await testPool.query<{ materia_id: string }>(
        `INSERT INTO academico.materias (codigo, nombre, creditos, estado)
         VALUES ($1, $2, 8, 'ACTIVA') RETURNING materia_id`,
        [`MT_${runHex}`, `Seguridad Integrada ${runHex}`]
      );
      const materiaId = matRes.rows[0].materia_id;

      const mat2Res = await testPool.query<{ materia_id: string }>(
        `INSERT INTO academico.materias (codigo, nombre, creditos, estado)
         VALUES ($1, $2, 8, 'ACTIVA') RETURNING materia_id`,
        [`MT2_${runHex}`, `Criptografía Pruebas ${runHex}`]
      );
      const materia2Id = mat2Res.rows[0].materia_id;

      const mat3Res = await testPool.query<{ materia_id: string }>(
        `INSERT INTO academico.materias (codigo, nombre, creditos, estado)
         VALUES ($1, $2, 8, 'ACTIVA') RETURNING materia_id`,
        [`MT3_${runHex}`, `Auditoría Pruebas ${runHex}`]
      );
      const materia3Id = mat3Res.rows[0].materia_id;

      const cmARes = await testPool.query<{ carrera_materia_id: string }>(
        `INSERT INTO academico.carreras_materias (carrera_id, materia_id, semestre)
         VALUES ($1, $2, 6) RETURNING carrera_materia_id`,
        [carreraAId, materiaId]
      );
      const cmAId = cmARes.rows[0].carrera_materia_id;

      const cmA2Res = await testPool.query<{ carrera_materia_id: string }>(
        `INSERT INTO academico.carreras_materias (carrera_id, materia_id, semestre)
         VALUES ($1, $2, 6) RETURNING carrera_materia_id`,
        [carreraAId, materia2Id]
      );
      const cmA2Id = cmA2Res.rows[0].carrera_materia_id;

      const cmA3Res = await testPool.query<{ carrera_materia_id: string }>(
        `INSERT INTO academico.carreras_materias (carrera_id, materia_id, semestre)
         VALUES ($1, $2, 6) RETURNING carrera_materia_id`,
        [carreraAId, materia3Id]
      );
      const cmA3Id = cmA3Res.rows[0].carrera_materia_id;

      const cmBRes = await testPool.query<{ carrera_materia_id: string }>(
        `INSERT INTO academico.carreras_materias (carrera_id, materia_id, semestre)
         VALUES ($1, $2, 6) RETURNING carrera_materia_id`,
        [carreraBId, materiaId]
      );
      const cmBId = cmBRes.rows[0].carrera_materia_id;

      // Create groups as ABIERTO to allow enrollments & assignments
      async function createGroup(cmId: string, perId: string, clave: string, numParciales = 2) {
        const gRes = await testPool.query<{ grupo_id: string }>(
          `INSERT INTO academico.grupos (carrera_materia_id, periodo_academico_id, clave_grupo, cupo_maximo, numero_parciales, estado)
           VALUES ($1, $2, $3, 30, $4, 'ABIERTO') RETURNING grupo_id`,
          [cmId, perId, clave, numParciales]
        );
        return gRes.rows[0].grupo_id;
      }

      grupoA1Id = await createGroup(cmAId, periodoActivoId, `GA1_${runHex}`, 2);
      grupoA2RevocableId = await createGroup(cmA2Id, periodoActivoId, `GA2_${runHex}`, 3);
      grupoCerradoId = await createGroup(cmA3Id, periodoActivoId, `GCER_${runHex}`, 2);
      grupoPeriodoCerradoId = await createGroup(cmAId, periodoCerradoId, `GPCR_${runHex}`, 2);
      grupoBId = await createGroup(cmBId, periodoActivoId, `GB1_${runHex}`, 2);

      // Schedule session on grupoA1Id
      await testPool.query(
        `INSERT INTO academico.sesiones_grupo (grupo_id, dia_semana, hora_inicio, hora_fin, aula)
         VALUES ($1, 1, '08:00', '10:00', $2)`,
        [grupoA1Id, `LAB_${runHex}`]
      );

      // Assignments
      async function assignTeacher(profesorId: string, grupoId: string) {
        const res = await testPool.query<{ asignacion_profesor_grupo_id: string }>(
          `INSERT INTO academico.asignaciones_profesor_grupo (profesor_id, grupo_id, asignado_por_usuario_id)
           VALUES ($1, $2, $3) RETURNING asignacion_profesor_grupo_id`,
          [profesorId, grupoId, adminUsuarioId]
        );
        createdAsignacionIds.push(res.rows[0].asignacion_profesor_grupo_id);
        return res.rows[0].asignacion_profesor_grupo_id;
      }

      await assignTeacher(profA.profesorId, grupoA1Id);
      asigA2Id = await assignTeacher(profA.profesorId, grupoA2RevocableId);
      await assignTeacher(profA.profesorId, grupoCerradoId);
      await assignTeacher(profA.profesorId, grupoPeriodoCerradoId);
      await assignTeacher(profB.profesorId, grupoBId);

      // Enrollments
      async function enroll(alumnoId: string, grupoId: string, finalEstado: 'INSCRITO' | 'COMPLETADA' | 'CANCELADA' = 'INSCRITO') {
        const res = await testPool.query<{ inscripcion_id: string }>(
          `INSERT INTO academico.inscripciones (alumno_id, grupo_id, estado)
           VALUES ($1, $2, 'INSCRITO') RETURNING inscripcion_id`,
          [alumnoId, grupoId]
        );
        const insId = res.rows[0].inscripcion_id;
        if (finalEstado === 'COMPLETADA') {
          await testPool.query(
            `UPDATE academico.inscripciones
             SET estado = 'COMPLETADA', completado_en = CURRENT_TIMESTAMP, cancelado_en = NULL
             WHERE inscripcion_id = $1`,
            [insId]
          );
        } else if (finalEstado === 'CANCELADA') {
          await testPool.query(
            `UPDATE academico.inscripciones
             SET estado = 'CANCELADA', cancelado_en = CURRENT_TIMESTAMP, completado_en = NULL
             WHERE inscripcion_id = $1`,
            [insId]
          );
        }
        return insId;
      }

      insA1InscritoId = await enroll(studentUser.alumnoId, grupoA1Id, 'INSCRITO');
      insA1CompletadaId = await enroll(alumnoCompletadaId, grupoA1Id, 'COMPLETADA');
      insA1CanceladaId = await enroll(alumnoCanceladaId, grupoA1Id, 'CANCELADA');

      insA2ConcurrentId = await enroll(studentUser.alumnoId, grupoA2RevocableId, 'INSCRITO');
      insA2SecondId = await enroll(alumnoExtra2Id, grupoA2RevocableId, 'INSCRITO');

      insCerradoId = await enroll(studentUser.alumnoId, grupoCerradoId, 'INSCRITO');
      insPeriodoCerradoId = await enroll(studentUser.alumnoId, grupoPeriodoCerradoId, 'INSCRITO');
      await enroll(alumnoBId, grupoBId, 'INSCRITO');

      // Transition closed group and closed period
      await testPool.query(`UPDATE academico.grupos SET estado = 'CERRADO' WHERE grupo_id = $1`, [
        grupoCerradoId,
      ]);
      await testPool.query(
        `UPDATE academico.periodos_academicos SET estado = 'CERRADO' WHERE periodo_academico_id = $1`,
        [periodoCerradoId]
      );

      // Login via real HTTP POST /api/v1/auth/login
      profA.cookie = await loginAndGetCookie(profA.correo);
      profB.cookie = await loginAndGetCookie(profB.correo);
      studentUser.cookie = await loginAndGetCookie(studentUser.correo);
    });

    afterAll(async () => {
      try {
        if (testPool) {
          // Revoke test sessions and deactivate test accounts/periods without DELETE
          if (createdUsuarioIds.length > 0) {
            await testPool.query(
              `UPDATE seguridad.sesiones SET revocado_en = CURRENT_TIMESTAMP
               WHERE usuario_id = ANY($1::uuid[]) AND revocado_en IS NULL`,
              [createdUsuarioIds]
            );
            await testPool.query(
              `UPDATE seguridad.usuarios SET estado = 'DESHABILITADO'
               WHERE usuario_id = ANY($1::uuid[])`,
              [createdUsuarioIds]
            );
          }
          if (createdProfesorIds.length > 0) {
            await testPool.query(
              `UPDATE academico.profesores SET estado = 'INACTIVO'
               WHERE profesor_id = ANY($1::uuid[])`,
              [createdProfesorIds]
            );
          }
          if (createdAsignacionIds.length > 0 && adminUsuarioId) {
            await testPool.query(
              `UPDATE academico.asignaciones_profesor_grupo
               SET revocado_en = CURRENT_TIMESTAMP, revocado_por_usuario_id = $2
               WHERE asignacion_profesor_grupo_id = ANY($1::uuid[]) AND revocado_en IS NULL`,
              [createdAsignacionIds, adminUsuarioId]
            );
          }
          if (createdPeriodoIds.length > 0) {
            await testPool.query(
              `UPDATE academico.periodos_academicos SET estado = 'CANCELADO'
               WHERE periodo_academico_id = ANY($1::uuid[])`,
              [createdPeriodoIds]
            );
          }
        }
      } finally {
        if (server) {
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
        await closeSharedTestPool();
      }
    });

    // =========================================================================
    // A. AUTORIZACIÓN Y AISLAMIENTO (HTTP + PostgreSQL 16)
    // =========================================================================
    describe('A. Autorización, aislamiento e inscripciones', () => {
      it('A1. Rechaza con 401 solicitudes sin sesión en todos los endpoints del módulo Profesor', async () => {
        expect((await httpRequest('GET', '/api/v1/profesor/grupos')).status).toBe(401);
        expect((await httpRequest('GET', `/api/v1/profesor/grupos/${grupoA1Id}/alumnos`)).status).toBe(401);
        expect((await httpRequest('GET', `/api/v1/profesor/grupos/${grupoA1Id}/calificaciones`)).status).toBe(401);
        expect(
          (
            await httpRequest('POST', `/api/v1/profesor/grupos/${grupoA1Id}/calificaciones/parcial`, {
              origin: validOrigin,
              body: { inscripcionId: insA1InscritoId, numeroParcial: 1, valorCalificacion: 90 },
            })
          ).status
        ).toBe(401);
        expect((await httpRequest('GET', '/api/v1/profesor/perfil')).status).toBe(401);
        expect(
          (
            await httpRequest('PATCH', '/api/v1/profesor/perfil', {
              origin: validOrigin,
              body: { telefono: '5599887766' },
            })
          ).status
        ).toBe(401);
      });

      it('A2. Rechaza con 403 a usuarios sin rol PROFESOR (ej. ALUMNO)', async () => {
        expect(
          (await httpRequest('GET', '/api/v1/profesor/grupos', { cookie: studentUser.cookie })).status
        ).toBe(403);
        expect(
          (
            await httpRequest('GET', `/api/v1/profesor/grupos/${grupoA1Id}/alumnos`, {
              cookie: studentUser.cookie,
            })
          ).status
        ).toBe(403);
        expect(
          (
            await httpRequest('GET', `/api/v1/profesor/grupos/${grupoA1Id}/calificaciones`, {
              cookie: studentUser.cookie,
            })
          ).status
        ).toBe(403);
        expect(
          (await httpRequest('GET', '/api/v1/profesor/perfil', { cookie: studentUser.cookie })).status
        ).toBe(403);
        expect(
          (
            await httpRequest('PATCH', '/api/v1/profesor/perfil', {
              cookie: studentUser.cookie,
              origin: validOrigin,
              body: { telefono: '5599887766' },
            })
          ).status
        ).toBe(403);
      });

      it('A3. GET /api/v1/profesor/grupos devuelve únicamente grupos asignados al profesor autenticado con ocupación y horarios reales', async () => {
        const res = await httpRequest('GET', '/api/v1/profesor/grupos', { cookie: profA.cookie });
        expect(res.status).toBe(200);
        expect(Array.isArray(res.json)).toBe(true);

        const groupIds = res.json.map((g: any) => g.grupoId);
        expect(groupIds).toContain(grupoA1Id);
        expect(groupIds).toContain(grupoA2RevocableId);
        expect(groupIds).not.toContain(grupoBId);

        const ga1 = res.json.find((g: any) => g.grupoId === grupoA1Id);
        expect(ga1.inscritos).toBe(2); // INSCRITO + COMPLETADA (excluye CANCELADA en v_ocupacion_grupo)
        expect(ga1.numeroParciales).toBe(2);
        expect(ga1.horarios).toHaveLength(1);
        expect(ga1.horarios[0].aula).toBe(`LAB_${runHex}`);
      });

      it('A4. GET /profesor/grupos/:grupoId/alumnos y /calificaciones devuelven INSCRITO+COMPLETADA y excluyen CANCELADA', async () => {
        const aluRes = await httpRequest('GET', `/api/v1/profesor/grupos/${grupoA1Id}/alumnos`, {
          cookie: profA.cookie,
        });
        expect(aluRes.status).toBe(200);
        expect(aluRes.json.total).toBe(2);
        const aluIds = aluRes.json.alumnos.map((a: any) => a.inscripcionId);
        expect(aluIds).toContain(insA1InscritoId);
        expect(aluIds).toContain(insA1CompletadaId);
        expect(aluIds).not.toContain(insA1CanceladaId);
        expect(aluRes.json.alumnos[0]).not.toHaveProperty('curp');
        expect(aluRes.json.alumnos[0]).not.toHaveProperty('correo');

        const calRes = await httpRequest(
          'GET',
          `/api/v1/profesor/grupos/${grupoA1Id}/calificaciones`,
          { cookie: profA.cookie }
        );
        expect(calRes.status).toBe(200);
        const calIds = calRes.json.estudiantes.map((e: any) => e.inscripcionId);
        expect(calIds).toContain(insA1InscritoId);
        expect(calIds).toContain(insA1CompletadaId);
        expect(calIds).not.toContain(insA1CanceladaId);
      });

      it('A5. Impide consultar alumnos o calificaciones de otro profesor (403) y maneja grupo inexistente (404)', async () => {
        const nonExistentUuid = '00000000-0000-4000-8000-000000000099';

        expect(
          (
            await httpRequest('GET', `/api/v1/profesor/grupos/${grupoBId}/alumnos`, {
              cookie: profA.cookie,
            })
          ).status
        ).toBe(403);
        expect(
          (
            await httpRequest('GET', `/api/v1/profesor/grupos/${grupoBId}/calificaciones`, {
              cookie: profA.cookie,
            })
          ).status
        ).toBe(403);
        expect(
          (
            await httpRequest('GET', `/api/v1/profesor/grupos/${nonExistentUuid}/alumnos`, {
              cookie: profA.cookie,
            })
          ).status
        ).toBe(404);
        expect(
          (
            await httpRequest('GET', `/api/v1/profesor/grupos/${nonExistentUuid}/calificaciones`, {
              cookie: profA.cookie,
            })
          ).status
        ).toBe(404);
      });
    });

    // =========================================================================
    // B. CAPTURA DE CALIFICACIONES Y RESTRICCIONES EN POSTGRESQL
    // =========================================================================
    describe('B. Captura de calificaciones, precisión decimal y validaciones reales', () => {
      it('B1. Captura parciales con 2 decimales (87.75 y 90.25), persiste en numeric(5,2) y calcula final entera', async () => {
        // Parcial 1 en INSCRITO: 87.75
        const p1Res = await httpRequest(
          'POST',
          `/api/v1/profesor/grupos/${grupoA1Id}/calificaciones/parcial`,
          {
            cookie: profA.cookie,
            origin: validOrigin,
            body: {
              inscripcionId: insA1InscritoId,
              numeroParcial: 1,
              valorCalificacion: 87.75,
            },
          }
        );
        expect(p1Res.status).toBe(200);
        expect(p1Res.json.valorCalificacion).toBe(87.75);
        expect(p1Res.json.calificacionFinal).toBeNull();
        expect(p1Res.json.estadoFinal).toBe('PENDIENTE');

        // Verificar en PostgreSQL numeric(5,2)
        const dbP1 = await testPool.query<{ valor_calificacion: string }>(
          `SELECT valor_calificacion::text FROM academico.calificaciones_parciales
           WHERE inscripcion_id = $1 AND numero_parcial = 1`,
          [insA1InscritoId]
        );
        expect(dbP1.rows[0].valor_calificacion).toBe('87.75');

        // Parcial 2 en INSCRITO: 90.25 -> promedio (87.75 + 90.25)/2 = 89.00 -> final 89
        const p2Res = await httpRequest(
          'POST',
          `/api/v1/profesor/grupos/${grupoA1Id}/calificaciones/parcial`,
          {
            cookie: profA.cookie,
            origin: validOrigin,
            body: {
              inscripcionId: insA1InscritoId,
              numeroParcial: 2,
              valorCalificacion: 90.25,
            },
          }
        );
        expect(p2Res.status).toBe(200);
        expect(p2Res.json.calificacionFinal).toBe(89);
        expect(p2Res.json.estadoFinal).toBe('CAPTURADA');

        // Verificar coherencia en GET y tabla final + historial
        const getRes = await httpRequest(
          'GET',
          `/api/v1/profesor/grupos/${grupoA1Id}/calificaciones`,
          { cookie: profA.cookie }
        );
        const row = getRes.json.estudiantes.find((e: any) => e.inscripcionId === insA1InscritoId);
        expect(row.parciales[0].valor).toBe(87.75);
        expect(row.parciales[1].valor).toBe(90.25);
        expect(row.calificacionFinal).toBe(89);

        const histRes = await testPool.query<{
          tipo_cambio: string;
          estado_anterior: string | null;
          estado_nuevo: string;
          valor_nuevo: string | null;
          cambiado_por_usuario_id: string;
        }>(
          `SELECT h.tipo_cambio, h.estado_anterior, h.estado_nuevo, h.valor_nuevo::text, h.cambiado_por_usuario_id
           FROM academico.historial_calificaciones h
           JOIN academico.calificaciones c ON c.calificacion_id = h.calificacion_id
           WHERE c.inscripcion_id = $1
           ORDER BY h.cambiado_en ASC`,
          [insA1InscritoId]
        );
        expect(histRes.rows.length).toBeGreaterThanOrEqual(1);
        // Al pasar de PENDIENTE (creado en parcial 1) a CAPTURADA (en parcial 2), el trigger registra UPDATE -> 'VALOR'
        expect(histRes.rows[0].tipo_cambio).toBe('VALOR');
        expect(histRes.rows[0].estado_anterior).toBe('PENDIENTE');
        expect(histRes.rows[0].estado_nuevo).toBe('CAPTURADA');
        expect(histRes.rows[0].valor_nuevo).toBe('89.00');
        expect(histRes.rows[0].cambiado_por_usuario_id).toBe(profA.usuarioId);
      });

      it('B2. Permite captura en inscripción COMPLETADA según regla vigente', async () => {
        const res = await httpRequest(
          'POST',
          `/api/v1/profesor/grupos/${grupoA1Id}/calificaciones/parcial`,
          {
            cookie: profA.cookie,
            origin: validOrigin,
            body: {
              inscripcionId: insA1CompletadaId,
              numeroParcial: 1,
              valorCalificacion: 100,
            },
          }
        );
        expect(res.status).toBe(200);
        expect(res.json.valorCalificacion).toBe(100);
      });

      it('B3. Rechaza valores <0, >100, >2 decimales y CANCELADA sin alterar registros existentes', async () => {
        for (const badScore of [-0.01, 100.01, 85.555]) {
          const res = await httpRequest(
            'POST',
            `/api/v1/profesor/grupos/${grupoA1Id}/calificaciones/parcial`,
            {
              cookie: profA.cookie,
              origin: validOrigin,
              body: {
                inscripcionId: insA1InscritoId,
                numeroParcial: 1,
                valorCalificacion: badScore,
              },
            }
          );
          expect(res.status).toBe(400);
        }

        const cancelledRes = await httpRequest(
          'POST',
          `/api/v1/profesor/grupos/${grupoA1Id}/calificaciones/parcial`,
          {
            cookie: profA.cookie,
            origin: validOrigin,
            body: {
              inscripcionId: insA1CanceladaId,
              numeroParcial: 1,
              valorCalificacion: 95,
            },
          }
        );
        expect(cancelledRes.status).toBe(400);

        // Verificar que la calificación 87.75 no se alteró y CANCELADA no tiene parciales
        const checkDb = await testPool.query<{ valor_calificacion: string }>(
          `SELECT valor_calificacion::text FROM academico.calificaciones_parciales
           WHERE inscripcion_id = $1 AND numero_parcial = 1`,
          [insA1InscritoId]
        );
        expect(checkDb.rows[0].valor_calificacion).toBe('87.75');

        const cancelDb = await testPool.query(
          `SELECT 1 FROM academico.calificaciones_parciales WHERE inscripcion_id = $1`,
          [insA1CanceladaId]
        );
        expect(cancelDb.rowCount).toBe(0);
      });

      it('B4. Rechaza captura en grupo no ABIERTO, periodo no ACTIVO, y asignación revocada', async () => {
        const closedGroupRes = await httpRequest(
          'POST',
          `/api/v1/profesor/grupos/${grupoCerradoId}/calificaciones/parcial`,
          {
            cookie: profA.cookie,
            origin: validOrigin,
            body: { inscripcionId: insCerradoId, numeroParcial: 1, valorCalificacion: 90 },
          }
        );
        expect(closedGroupRes.status).toBe(400);

        const closedPerRes = await httpRequest(
          'POST',
          `/api/v1/profesor/grupos/${grupoPeriodoCerradoId}/calificaciones/parcial`,
          {
            cookie: profA.cookie,
            origin: validOrigin,
            body: { inscripcionId: insPeriodoCerradoId, numeroParcial: 1, valorCalificacion: 90 },
          }
        );
        expect(closedPerRes.status).toBe(400);

        // Revocar asignación temporalmente para validar 403 y luego restaurar para sección D
        const revAsigRes = await testPool.query<{ asignacion_profesor_grupo_id: string }>(
          `UPDATE academico.asignaciones_profesor_grupo
           SET revocado_en = CURRENT_TIMESTAMP, revocado_por_usuario_id = $2
           WHERE asignacion_profesor_grupo_id = $1
           RETURNING asignacion_profesor_grupo_id`,
          [asigA2Id, adminUsuarioId]
        );
        expect(revAsigRes.rowCount).toBe(1);

        const revokedPost = await httpRequest(
          'POST',
          `/api/v1/profesor/grupos/${grupoA2RevocableId}/calificaciones/parcial`,
          {
            cookie: profA.cookie,
            origin: validOrigin,
            body: { inscripcionId: insA2ConcurrentId, numeroParcial: 1, valorCalificacion: 90 },
          }
        );
        expect(revokedPost.status).toBe(403);

        // Crear una nueva asignación vigente para las pruebas C y D sobre grupoA2RevocableId
        const newAsig = await testPool.query<{ asignacion_profesor_grupo_id: string }>(
          `INSERT INTO academico.asignaciones_profesor_grupo (profesor_id, grupo_id, asignado_por_usuario_id)
           VALUES ($1, $2, $3) RETURNING asignacion_profesor_grupo_id`,
          [profA.profesorId, grupoA2RevocableId, adminUsuarioId]
        );
        asigA2Id = newAsig.rows[0].asignacion_profesor_grupo_id;
        createdAsignacionIds.push(asigA2Id);
      });
    });

    // =========================================================================
    // C. CONSISTENCIA DE ON CONFLICT EN PENDIENTE Y TRAZABILIDAD
    // =========================================================================
    describe('C. Consistencia ON CONFLICT en PENDIENTE y trigger de historial', () => {
      it('C1. Verifica PENDIENTE -> PENDIENTE y transición CAPTURADA -> PENDIENTE en PostgreSQL real', async () => {
        // 1. Primera captura parcial en grupoA2 (3 parciales) -> final debe quedar PENDIENTE
        const firstRes = await httpRequest(
          'POST',
          `/api/v1/profesor/grupos/${grupoA2RevocableId}/calificaciones/parcial`,
          {
            cookie: profA.cookie,
            origin: validOrigin,
            body: { inscripcionId: insA2ConcurrentId, numeroParcial: 1, valorCalificacion: 82 },
          }
        );
        expect(firstRes.status).toBe(200);
        expect(firstRes.json.estadoFinal).toBe('PENDIENTE');

        const pendingRow1 = await testPool.query<{
          estado: string;
          valor_calificacion: string | null;
          capturada_por_usuario_id: string | null;
          capturada_en: Date | null;
          actualizada_por_usuario_id: string | null;
        }>(
          `SELECT estado, valor_calificacion, capturada_por_usuario_id, capturada_en, actualizada_por_usuario_id
           FROM academico.calificaciones WHERE inscripcion_id = $1`,
          [insA2ConcurrentId]
        );
        expect(pendingRow1.rows[0]).toEqual({
          estado: 'PENDIENTE',
          valor_calificacion: null,
          capturada_por_usuario_id: null,
          capturada_en: null,
          actualizada_por_usuario_id: null,
        });

        // 2. Operación repetida PENDIENTE -> PENDIENTE (actualizar parcial 1 a 84)
        const secondRes = await httpRequest(
          'POST',
          `/api/v1/profesor/grupos/${grupoA2RevocableId}/calificaciones/parcial`,
          {
            cookie: profA.cookie,
            origin: validOrigin,
            body: { inscripcionId: insA2ConcurrentId, numeroParcial: 1, valorCalificacion: 84 },
          }
        );
        expect(secondRes.status).toBe(200);
        expect(secondRes.json.estadoFinal).toBe('PENDIENTE');

        const histBeforeCount = await testPool.query<{ cnt: string }>(
          `SELECT count(*)::text AS cnt
           FROM academico.historial_calificaciones h
           JOIN academico.calificaciones c ON c.calificacion_id = h.calificacion_id
           WHERE c.inscripcion_id = $1`,
          [insA2ConcurrentId]
        );
        // Sin cambios en academico.calificaciones (PENDIENTE -> PENDIENTE), no genera ruido METADATOS
        expect(histBeforeCount.rows[0].cnt).toBe('0');

        // 3. Transición real CAPTURADA -> PENDIENTE mediante ON CONFLICT DO UPDATE:
        //    Colocar temporalmente la fila en CAPTURADA (simulando cierre previo antes de agregar parciales o recálculo)
        await testPool.query(
          `UPDATE academico.calificaciones
           SET valor_calificacion = 84,
               estado = 'CAPTURADA',
               capturada_por_usuario_id = $2,
               capturada_en = CURRENT_TIMESTAMP,
               actualizada_por_usuario_id = $2
           WHERE inscripcion_id = $1`,
          [insA2ConcurrentId, profA.usuarioId]
        );

        // Ahora captura parcial 2 de 3 (parcial 3 aún pendiente): el DO UPDATE debe resetear a PENDIENTE cumpliendo ck_calificaciones_coherencia_captura
        const backToPendingRes = await httpRequest(
          'POST',
          `/api/v1/profesor/grupos/${grupoA2RevocableId}/calificaciones/parcial`,
          {
            cookie: profA.cookie,
            origin: validOrigin,
            body: { inscripcionId: insA2ConcurrentId, numeroParcial: 2, valorCalificacion: 86 },
          }
        );
        expect(backToPendingRes.status).toBe(200);
        expect(backToPendingRes.json.estadoFinal).toBe('PENDIENTE');
        expect(backToPendingRes.json.calificacionFinal).toBeNull();

        const resetRow = await testPool.query<{
          estado: string;
          valor_calificacion: string | null;
          capturada_por_usuario_id: string | null;
          capturada_en: Date | null;
          actualizada_por_usuario_id: string | null;
        }>(
          `SELECT estado, valor_calificacion, capturada_por_usuario_id, capturada_en, actualizada_por_usuario_id
           FROM academico.calificaciones WHERE inscripcion_id = $1`,
          [insA2ConcurrentId]
        );
        expect(resetRow.rows[0]).toEqual({
          estado: 'PENDIENTE',
          valor_calificacion: null,
          capturada_por_usuario_id: null,
          capturada_en: null,
          actualizada_por_usuario_id: null,
        });

        const histTransition = await testPool.query<{
          estado_anterior: string | null;
          estado_nuevo: string;
          tipo_cambio: string;
          cambiado_por_usuario_id: string;
        }>(
          `SELECT h.estado_anterior, h.estado_nuevo, h.tipo_cambio, h.cambiado_por_usuario_id
           FROM academico.historial_calificaciones h
           JOIN academico.calificaciones c ON c.calificacion_id = h.calificacion_id
           WHERE c.inscripcion_id = $1
           ORDER BY h.cambiado_en DESC
           LIMIT 1`,
          [insA2ConcurrentId]
        );
        expect(histTransition.rows[0]).toEqual({
          estado_anterior: 'CAPTURADA',
          estado_nuevo: 'PENDIENTE',
          tipo_cambio: 'VALOR',
          cambiado_por_usuario_id: profA.usuarioId,
        });
      });
    });

    // =========================================================================
    // D. BLOQUEOS Y CONCURRENCIA CON DOS TRANSACCIONES REALES EN POSTGRESQL 16
    // =========================================================================
    describe('D. Concurrencia real con transacciones independientes', () => {
      it('D1. Dos capturas concurrentes compatibles (FOR SHARE) ejecutan sin bloquearse entre sí', async () => {
        const tStart = Date.now();
        const [r1, r2] = await Promise.all([
          capturePartialGrade({
            inscripcionId: insA2ConcurrentId,
            grupoId: grupoA2RevocableId,
            numeroParcial: 1,
            valorCalificacion: 88,
            profesorUsuarioId: profA.usuarioId,
            profesorPersonaId: profA.personaId,
          }),
          capturePartialGrade({
            inscripcionId: insA2SecondId,
            grupoId: grupoA2RevocableId,
            numeroParcial: 1,
            valorCalificacion: 91,
            profesorUsuarioId: profA.usuarioId,
            profesorPersonaId: profA.personaId,
          }),
        ]);
        const elapsedMs = Date.now() - tStart;

        expect(r1.valorCalificacion).toBe(88);
        expect(r2.valorCalificacion).toBe(91);
        expect(elapsedMs).toBeLessThan(3000);
      });

      it('D2. Una transacción que cierra el grupo serializa a capturePartialGrade (FOR SHARE OF pa, g, i) y provoca rechazo 400 tras COMMIT', async () => {
        const blockerClient: PoolClient = await testPool.connect();
        try {
          await blockerClient.query('BEGIN');
          await blockerClient.query("SET LOCAL lock_timeout = '3000ms'");
          // Bloquea la fila del grupo cerrándolo sin hacer COMMIT todavía
          await blockerClient.query(
            `UPDATE academico.grupos SET estado = 'CERRADO' WHERE grupo_id = $1`,
            [grupoA2RevocableId]
          );

          const captureStart = Date.now();
          let captureResolvedAt = 0;

          const concurrentCapture = capturePartialGrade({
            inscripcionId: insA2SecondId,
            grupoId: grupoA2RevocableId,
            numeroParcial: 2,
            valorCalificacion: 77,
            profesorUsuarioId: profA.usuarioId,
            profesorPersonaId: profA.personaId,
          }).finally(() => {
            captureResolvedAt = Date.now();
          });

          // Mantener bloqueo 180ms antes de hacer COMMIT para comprobar serialización real
          await new Promise((r) => setTimeout(r, 180));
          const commitTime = Date.now();
          await blockerClient.query('COMMIT');

          await expect(concurrentCapture).rejects.toMatchObject({
            statusCode: 400,
            message: expect.stringContaining('CERRADO'),
          });

          // La captura no pudo resolverse antes del COMMIT del bloqueador
          expect(captureResolvedAt).toBeGreaterThanOrEqual(commitTime - 10);
          expect(captureResolvedAt - captureStart).toBeGreaterThanOrEqual(150);

          // Verificar que parcial 2 no se guardó
          const p2Check = await testPool.query(
            `SELECT 1 FROM academico.calificaciones_parciales
             WHERE inscripcion_id = $1 AND numero_parcial = 2`,
            [insA2SecondId]
          );
          expect(p2Check.rowCount).toBe(0);
        } finally {
          await blockerClient.query('ROLLBACK').catch(() => {});
          blockerClient.release();
          // Reabrir grupoA2RevocableId para la prueba D3
          await testPool.query(`UPDATE academico.grupos SET estado = 'ABIERTO' WHERE grupo_id = $1`, [
            grupoA2RevocableId,
          ]);
        }
      });

      it('D3. Una transacción que revoca la asignación serializa a capturePartialGrade (FOR SHARE OF apg, p) y provoca rechazo 403 tras COMMIT', async () => {
        const blockerClient: PoolClient = await testPool.connect();
        try {
          await blockerClient.query('BEGIN');
          await blockerClient.query("SET LOCAL lock_timeout = '3000ms'");
          await blockerClient.query(
            `UPDATE academico.asignaciones_profesor_grupo
             SET revocado_en = CURRENT_TIMESTAMP, revocado_por_usuario_id = $2
             WHERE asignacion_profesor_grupo_id = $1`,
            [asigA2Id, adminUsuarioId]
          );

          const captureStart = Date.now();
          let captureResolvedAt = 0;

          const concurrentCapture = capturePartialGrade({
            inscripcionId: insA2SecondId,
            grupoId: grupoA2RevocableId,
            numeroParcial: 2,
            valorCalificacion: 79,
            profesorUsuarioId: profA.usuarioId,
            profesorPersonaId: profA.personaId,
          }).finally(() => {
            captureResolvedAt = Date.now();
          });

          await new Promise((r) => setTimeout(r, 180));
          const commitTime = Date.now();
          await blockerClient.query('COMMIT');

          await expect(concurrentCapture).rejects.toMatchObject({
            statusCode: 403,
            message: expect.stringContaining('no tiene asignación vigente'),
          });

          expect(captureResolvedAt).toBeGreaterThanOrEqual(commitTime - 10);
          expect(captureResolvedAt - captureStart).toBeGreaterThanOrEqual(150);

          const p2Check = await testPool.query(
            `SELECT 1 FROM academico.calificaciones_parciales
             WHERE inscripcion_id = $1 AND numero_parcial = 2`,
            [insA2SecondId]
          );
          expect(p2Check.rowCount).toBe(0);
        } finally {
          await blockerClient.query('ROLLBACK').catch(() => {});
          blockerClient.release();
        }
      });
    });

    // =========================================================================
    // E. PERFIL DEL PROFESOR (GET / PATCH /api/v1/profesor/perfil)
    // =========================================================================
    describe('E. Perfil del profesor en PostgreSQL real', () => {
      it('E1. GET /api/v1/profesor/perfil devuelve datos reales y múltiples carreras vigentes sin exponer CURP', async () => {
        const res = await httpRequest('GET', '/api/v1/profesor/perfil', { cookie: profA.cookie });
        expect(res.status).toBe(200);
        expect(res.json.nombreCompleto).toBe(`Elena DocenteA${runHex}`);
        expect(res.json.correo).toBe(profA.correo);
        expect(res.json.telefono).toBe('5511002200');
        expect(res.json.numeroEmpleado).toBe(profA.numeroEmpleado);
        expect(res.json.estado).toBe('ACTIVO');
        expect(res.json.carreras).toHaveLength(2);
        expect(res.json).not.toHaveProperty('curp');
      });

      it('E2. PATCH /api/v1/profesor/perfil actualiza exclusivamente telefono en PostgreSQL y exige CSRF Origin', async () => {
        // Sin Origin/Referer debe fallar por CSRF (403)
        const csrfFail = await httpRequest('PATCH', '/api/v1/profesor/perfil', {
          cookie: profA.cookie,
          origin: null,
          body: { telefono: '5544332211' },
        });
        expect(csrfFail.status).toBe(403);

        // Actualización válida
        const okRes = await httpRequest('PATCH', '/api/v1/profesor/perfil', {
          cookie: profA.cookie,
          origin: validOrigin,
          body: { telefono: '+52 55 4433 2211' },
        });
        expect(okRes.status).toBe(200);
        expect(okRes.json.telefono).toBe('+52 55 4433 2211');
        expect(okRes.json.correo).toBe(profA.correo);

        // Verificar persistencia directa en nucleo.personas
        const dbRow = await testPool.query<{ telefono: string; correo: string }>(
          `SELECT telefono, correo FROM nucleo.personas WHERE persona_id = $1`,
          [profA.personaId]
        );
        expect(dbRow.rows[0].telefono).toBe('+52 55 4433 2211');
        expect(dbRow.rows[0].correo).toBe(profA.correo);
      });

      it('E3. PATCH /api/v1/profesor/perfil rechaza teléfonos inválidos y campos prohibidos (correo, personaId) sin alterar BD', async () => {
        for (const badBody of [
          { telefono: '' },
          { telefono: '123' },
          { telefono: 'abc-invalid!' },
          { telefono: '5511223344', correo: 'hack@evil.edu' },
          { telefono: '5511223344', personaId: profB.personaId },
          { telefono: '5511223344', numeroEmpleado: 'HACK-01' },
        ]) {
          const res = await httpRequest('PATCH', '/api/v1/profesor/perfil', {
            cookie: profA.cookie,
            origin: validOrigin,
            body: badBody,
          });
          expect(res.status).toBe(400);
        }

        const dbRow = await testPool.query<{ telefono: string; correo: string }>(
          `SELECT telefono, correo FROM nucleo.personas WHERE persona_id = $1`,
          [profA.personaId]
        );
        expect(dbRow.rows[0].telefono).toBe('+52 55 4433 2211');
        expect(dbRow.rows[0].correo).toBe(profA.correo);
      });
    });
  });
});
