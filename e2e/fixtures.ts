import pg from 'pg';
import type { Pool } from 'pg';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTestDatabaseUrl } from '../backend/src/config/testDbGuard.js';
import { hashPassword } from '../backend/src/auth/argon2.service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

export interface E2EFixtureDataset {
  runTag: string;
  password: string;
  profMain: {
    personaId: string;
    usuarioId: string;
    profesorId: string;
    nombreCompleto: string;
    correo: string;
    numeroEmpleado: string;
    initialPhone: string;
  };
  profEmpty: {
    personaId: string;
    usuarioId: string;
    profesorId: string;
    nombreCompleto: string;
    correo: string;
    numeroEmpleado: string;
  };
  profOther: {
    personaId: string;
    usuarioId: string;
    profesorId: string;
    correo: string;
    numeroEmpleado: string;
  };
  studentUser: {
    personaId: string;
    usuarioId: string;
    alumnoId: string;
    correo: string;
    matricula: string;
  };
  grupo1: {
    grupoId: string;
    claveGrupo: string;
    materiaCodigo: string;
    materiaNombre: string;
    insInscrito1Id: string;
    insInscrito2Id: string;
    insCompletadaId: string;
    insCanceladaId: string;
    alumno1Matricula: string;
    alumno1Nombre: string;
    alumno2Matricula: string;
    alumnoCompletadaMatricula: string;
    alumnoCanceladaMatricula: string;
    alumnoCanceladaNombre: string;
  };
  grupo2: {
    grupoId: string;
    claveGrupo: string;
    materiaCodigo: string;
    materiaNombre: string;
    insAlumno1Id: string;
    insOnlyG2Id: string;
    alumnoOnlyG2Matricula: string;
    alumnoOnlyG2Nombre: string;
  };
  grupoVacio: {
    grupoId: string;
    claveGrupo: string;
    materiaCodigo: string;
    materiaNombre: string;
  };
  grupoAjeno: {
    grupoId: string;
    claveGrupo: string;
  };
  careers: {
    caCodigo: string;
    caNombre: string;
    cbCodigo: string;
    cbNombre: string;
  };
  cleanup: () => Promise<void>;
  getPool: () => Pool;
}

export async function createIsolatedE2EFixtures(): Promise<E2EFixtureDataset> {
  const validated = validateTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  if (validated.databaseName !== 'securecampus_test') {
    throw new Error(
      `[E2E Fixtures Error] Expected database 'securecampus_test', received '${validated.databaseName}'.`
    );
  }

  const pool = new pg.Pool({
    connectionString: validated.connectionString,
    max: 5,
    connectionTimeoutMillis: 5000,
  });

  const dbVerify = await pool.query<{ db: string }>('SELECT current_database() AS db');
  if (dbVerify.rows[0]?.db !== 'securecampus_test') {
    await pool.end();
    throw new Error(`[E2E Fixtures Error] Connected to unexpected database '${dbVerify.rows[0]?.db}'.`);
  }

  const runTag = crypto.randomBytes(4).toString('hex').toUpperCase();
  const password = 'E2EProfSecure2026!';
  const passwordHash = await hashPassword(password);

  const createdUsuarioIds: string[] = [];
  const createdProfesorIds: string[] = [];
  const createdPeriodoIds: string[] = [];
  const createdAsignacionIds: string[] = [];
  let adminUsuarioId = '';

  const rolesRes = await pool.query<{ rol_id: string; codigo: string }>(
    `SELECT rol_id, codigo FROM seguridad.roles WHERE codigo IN ('PROFESOR', 'ALUMNO', 'ADMINISTRADOR')`
  );
  const roleMap = new Map(rolesRes.rows.map((r) => [r.codigo, r.rol_id]));
  const profRolId = roleMap.get('PROFESOR')!;
  const alumRolId = roleMap.get('ALUMNO')!;
  const adminRolId = roleMap.get('ADMINISTRADOR')!;

  async function createUser(opts: {
    nombres: string;
    apellidoPaterno: string;
    correo: string;
    telefono?: string | null;
    rolId: string;
  }) {
    const pRes = await pool.query<{ persona_id: string; nombre_completo: string }>(
      `INSERT INTO nucleo.personas (nombres, apellido_paterno, correo, telefono)
       VALUES ($1, $2, $3, $4)
       RETURNING persona_id, nombre_completo`,
      [opts.nombres, opts.apellidoPaterno, opts.correo, opts.telefono ?? null]
    );
    const personaId = pRes.rows[0].persona_id;
    const nombreCompleto = pRes.rows[0].nombre_completo;

    const uRes = await pool.query<{ usuario_id: string }>(
      `INSERT INTO seguridad.usuarios (persona_id, estado) VALUES ($1, 'ACTIVO') RETURNING usuario_id`,
      [personaId]
    );
    const usuarioId = uRes.rows[0].usuario_id;
    createdUsuarioIds.push(usuarioId);

    await pool.query(
      `INSERT INTO seguridad.credenciales (usuario_id, password_hash, estado) VALUES ($1, $2, 'ACTIVO')`,
      [usuarioId, passwordHash]
    );

    await pool.query(
      `INSERT INTO seguridad.usuarios_roles (usuario_id, rol_id, carrera_id, asignado_por_usuario_id)
       VALUES ($1, $2, NULL, NULL)`,
      [usuarioId, opts.rolId]
    );

    return { personaId, usuarioId, nombreCompleto };
  }

  const adminAcc = await createUser({
    nombres: 'AdminE2E',
    apellidoPaterno: `Tag${runTag}`,
    correo: `e2e_adm_${runTag.toLowerCase()}@test.securecampus.edu`,
    rolId: adminRolId,
  });
  adminUsuarioId = adminAcc.usuarioId;

  const profMainPhone = '5511009900';
  const profMainAcc = await createUser({
    nombres: 'Lucia',
    apellidoPaterno: `Herrera${runTag}`,
    correo: `e2e_prof_main_${runTag.toLowerCase()}@test.securecampus.edu`,
    telefono: profMainPhone,
    rolId: profRolId,
  });

  const profEmptyAcc = await createUser({
    nombres: 'Jorge',
    apellidoPaterno: `SinGrupos${runTag}`,
    correo: `e2e_prof_empty_${runTag.toLowerCase()}@test.securecampus.edu`,
    rolId: profRolId,
  });

  const profOtherAcc = await createUser({
    nombres: 'Diana',
    apellidoPaterno: `OtroDoc${runTag}`,
    correo: `e2e_prof_other_${runTag.toLowerCase()}@test.securecampus.edu`,
    rolId: profRolId,
  });

  const studentAcc = await createUser({
    nombres: 'Camila',
    apellidoPaterno: `AlumnaE2E${runTag}`,
    correo: `e2e_est_${runTag.toLowerCase()}@test.securecampus.edu`,
    rolId: alumRolId,
  });

  // Careers
  const caCodigo = `E2EA_${runTag}`;
  const caNombre = `Ingeniería Software E2E ${runTag}`;
  const cbCodigo = `E2EB_${runTag}`;
  const cbNombre = `Ciberseguridad E2E ${runTag}`;

  const caRes = await pool.query<{ carrera_id: string }>(
    `INSERT INTO nucleo.carreras (codigo, nombre, estado) VALUES ($1, $2, 'ACTIVA') RETURNING carrera_id`,
    [caCodigo, caNombre]
  );
  const caId = caRes.rows[0].carrera_id;

  const cbRes = await pool.query<{ carrera_id: string }>(
    `INSERT INTO nucleo.carreras (codigo, nombre, estado) VALUES ($1, $2, 'ACTIVA') RETURNING carrera_id`,
    [cbCodigo, cbNombre]
  );
  const cbId = cbRes.rows[0].carrera_id;

  // Professors
  const profMainEmp = `E2E_DOC_${runTag}`;
  const pmRes = await pool.query<{ profesor_id: string }>(
    `INSERT INTO academico.profesores (persona_id, numero_empleado, estado) VALUES ($1, $2, 'ACTIVO') RETURNING profesor_id`,
    [profMainAcc.personaId, profMainEmp]
  );
  const profMainId = pmRes.rows[0].profesor_id;
  createdProfesorIds.push(profMainId);
  await pool.query(
    `INSERT INTO academico.profesores_carreras (profesor_id, carrera_id, fecha_inicio, fecha_fin)
     VALUES ($1, $2, '2024-01-15', NULL), ($1, $3, '2025-03-01', NULL)`,
    [profMainId, caId, cbId]
  );

  const profEmptyEmp = `E2E_EMP_${runTag}`;
  const peRes = await pool.query<{ profesor_id: string }>(
    `INSERT INTO academico.profesores (persona_id, numero_empleado, estado) VALUES ($1, $2, 'ACTIVO') RETURNING profesor_id`,
    [profEmptyAcc.personaId, profEmptyEmp]
  );
  const profEmptyId = peRes.rows[0].profesor_id;
  createdProfesorIds.push(profEmptyId);

  const profOtherEmp = `E2E_OTH_${runTag}`;
  const poRes = await pool.query<{ profesor_id: string }>(
    `INSERT INTO academico.profesores (persona_id, numero_empleado, estado) VALUES ($1, $2, 'ACTIVO') RETURNING profesor_id`,
    [profOtherAcc.personaId, profOtherEmp]
  );
  const profOtherId = poRes.rows[0].profesor_id;
  createdProfesorIds.push(profOtherId);
  await pool.query(
    `INSERT INTO academico.profesores_carreras (profesor_id, carrera_id, fecha_inicio, fecha_fin)
     VALUES ($1, $2, '2024-01-15', NULL)`,
    [profOtherId, cbId]
  );

  // Students
  const stuMainMat = `E2E_M0_${runTag}`;
  const smRes = await pool.query<{ alumno_id: string }>(
    `INSERT INTO academico.alumnos (persona_id, matricula, estado) VALUES ($1, $2, 'ACTIVO') RETURNING alumno_id`,
    [studentAcc.personaId, stuMainMat]
  );
  const studentMainAlumnoId = smRes.rows[0].alumno_id;
  await pool.query(
    `INSERT INTO academico.alumnos_carreras (alumno_id, carrera_id, fecha_inicio, fecha_fin)
     VALUES ($1, $2, '2024-08-01', NULL)`,
    [studentMainAlumnoId, caId]
  );

  async function createStudent(tag: string, nombres: string, apellido: string, careerId: string) {
    const pRes = await pool.query<{ persona_id: string; nombre_completo: string }>(
      `INSERT INTO nucleo.personas (nombres, apellido_paterno, correo)
       VALUES ($1, $2, $3) RETURNING persona_id, nombre_completo`,
      [nombres, apellido, `e2e_${tag.toLowerCase()}_${runTag.toLowerCase()}@test.securecampus.edu`]
    );
    const matricula = `E2E_${tag}_${runTag}`;
    const aRes = await pool.query<{ alumno_id: string }>(
      `INSERT INTO academico.alumnos (persona_id, matricula, estado) VALUES ($1, $2, 'ACTIVO') RETURNING alumno_id`,
      [pRes.rows[0].persona_id, matricula]
    );
    const alumnoId = aRes.rows[0].alumno_id;
    await pool.query(
      `INSERT INTO academico.alumnos_carreras (alumno_id, carrera_id, fecha_inicio, fecha_fin)
       VALUES ($1, $2, '2024-08-01', NULL)`,
      [alumnoId, careerId]
    );
    return { alumnoId, matricula, nombreCompleto: pRes.rows[0].nombre_completo };
  }

  const stu1 = await createStudent('A1', 'Mateo', `InscritoUno${runTag}`, caId);
  const stu2 = await createStudent('A2', 'Valeria', `InscritoDos${runTag}`, caId);
  const stuComp = await createStudent('CMP', 'Andres', `Completado${runTag}`, caId);
  const stuCanc = await createStudent('CNC', 'Renata', `Cancelada${runTag}`, caId);
  const stuOnlyG2 = await createStudent('G2', 'Bruno', `SoloGrupoDos${runTag}`, caId);
  const stuAjeno = await createStudent('AJ', 'Diego', `Ajeno${runTag}`, cbId);

  // Period without date overlap
  const maxFinRes = await pool.query<{ base_date: string }>(
    `SELECT (GREATEST(COALESCE(MAX(fecha_fin), '2040-01-01'::date), '2040-01-01'::date) + 10)::text AS base_date
     FROM academico.periodos_academicos WHERE estado <> 'CANCELADO'`
  );
  const baseDate = maxFinRes.rows[0].base_date;
  const perRes = await pool.query<{ periodo_academico_id: string }>(
    `INSERT INTO academico.periodos_academicos (codigo, nombre, fecha_inicio, fecha_fin, estado)
     VALUES ($1, $2, $3::date, $3::date + 30, 'ACTIVO')
     RETURNING periodo_academico_id`,
    [`E2E_P_${runTag}`, `Periodo E2E ${runTag}`, baseDate]
  );
  const periodoId = perRes.rows[0].periodo_academico_id;
  createdPeriodoIds.push(periodoId);

  // Subjects
  async function createSubject(code: string, name: string, careerId: string) {
    const mRes = await pool.query<{ materia_id: string }>(
      `INSERT INTO academico.materias (codigo, nombre, creditos, estado) VALUES ($1, $2, 8, 'ACTIVA') RETURNING materia_id`,
      [code, name]
    );
    const cmRes = await pool.query<{ carrera_materia_id: string }>(
      `INSERT INTO academico.carreras_materias (carrera_id, materia_id, semestre) VALUES ($1, $2, 6) RETURNING carrera_materia_id`,
      [careerId, mRes.rows[0].materia_id]
    );
    return cmRes.rows[0].carrera_materia_id;
  }

  const m1Code = `E2EM1_${runTag}`;
  const m1Name = `Arquitectura Web E2E ${runTag}`;
  const cm1Id = await createSubject(m1Code, m1Name, caId);

  const m2Code = `E2EM2_${runTag}`;
  const m2Name = `Seguridad de Redes E2E ${runTag}`;
  const cm2Id = await createSubject(m2Code, m2Name, caId);

  const m3Code = `E2EM3_${runTag}`;
  const m3Name = `Taller Sin Alumnos E2E ${runTag}`;
  const cm3Id = await createSubject(m3Code, m3Name, caId);

  const m4Code = `E2EM4_${runTag}`;
  const m4Name = `Materia Grupo Ajeno ${runTag}`;
  const cm4Id = await createSubject(m4Code, m4Name, cbId);

  async function createGroup(cmId: string, clave: string, parciales: number) {
    const gRes = await pool.query<{ grupo_id: string }>(
      `INSERT INTO academico.grupos (carrera_materia_id, periodo_academico_id, clave_grupo, cupo_maximo, numero_parciales, estado)
       VALUES ($1, $2, $3, 30, $4, 'ABIERTO') RETURNING grupo_id`,
      [cmId, periodoId, clave, parciales]
    );
    return gRes.rows[0].grupo_id;
  }

  const g1Clave = `E1-${runTag}`;
  const g1Id = await createGroup(cm1Id, g1Clave, 2);

  const g2Clave = `E2-${runTag}`;
  const g2Id = await createGroup(cm2Id, g2Clave, 3);

  const g3Clave = `EV-${runTag}`;
  const g3Id = await createGroup(cm3Id, g3Clave, 2);

  const gAjenoClave = `EA-${runTag}`;
  const gAjenoId = await createGroup(cm4Id, gAjenoClave, 2);

  await pool.query(
    `INSERT INTO academico.sesiones_grupo (grupo_id, dia_semana, hora_inicio, hora_fin, aula)
     VALUES ($1, 1, '09:00', '11:00', $2)`,
    [g1Id, `LAB-E2E-${runTag}`]
  );

  async function assign(profId: string, grpId: string) {
    const res = await pool.query<{ asignacion_profesor_grupo_id: string }>(
      `INSERT INTO academico.asignaciones_profesor_grupo (profesor_id, grupo_id, asignado_por_usuario_id)
       VALUES ($1, $2, $3) RETURNING asignacion_profesor_grupo_id`,
      [profId, grpId, adminUsuarioId]
    );
    createdAsignacionIds.push(res.rows[0].asignacion_profesor_grupo_id);
  }

  await assign(profMainId, g1Id);
  await assign(profMainId, g2Id);
  await assign(profMainId, g3Id);
  await assign(profOtherId, gAjenoId);

  async function enroll(alumnoId: string, grpId: string, estado: 'INSCRITO' | 'COMPLETADA' | 'CANCELADA' = 'INSCRITO') {
    const res = await pool.query<{ inscripcion_id: string }>(
      `INSERT INTO academico.inscripciones (alumno_id, grupo_id, estado) VALUES ($1, $2, 'INSCRITO') RETURNING inscripcion_id`,
      [alumnoId, grpId]
    );
    const insId = res.rows[0].inscripcion_id;
    if (estado === 'COMPLETADA') {
      await pool.query(
        `UPDATE academico.inscripciones SET estado = 'COMPLETADA', completado_en = CURRENT_TIMESTAMP, cancelado_en = NULL WHERE inscripcion_id = $1`,
        [insId]
      );
    } else if (estado === 'CANCELADA') {
      await pool.query(
        `UPDATE academico.inscripciones SET estado = 'CANCELADA', cancelado_en = CURRENT_TIMESTAMP, completado_en = NULL WHERE inscripcion_id = $1`,
        [insId]
      );
    }
    return insId;
  }

  const insG1Stu1 = await enroll(stu1.alumnoId, g1Id, 'INSCRITO');
  const insG1Stu2 = await enroll(stu2.alumnoId, g1Id, 'INSCRITO');
  const insG1Comp = await enroll(stuComp.alumnoId, g1Id, 'COMPLETADA');
  const insG1Canc = await enroll(stuCanc.alumnoId, g1Id, 'CANCELADA');

  // Pre-seed Partial 1 = 80 on stu2 in grupo1
  await pool.query(
    `INSERT INTO academico.calificaciones_parciales (inscripcion_id, numero_parcial, valor_calificacion, estado, capturada_por_usuario_id, capturada_en)
     VALUES ($1, 1, 80.00, 'CAPTURADA', $2, CURRENT_TIMESTAMP)`,
    [insG1Stu2, profMainAcc.usuarioId]
  );

  const insG2Stu1 = await enroll(stu1.alumnoId, g2Id, 'INSCRITO');
  const insG2Only = await enroll(stuOnlyG2.alumnoId, g2Id, 'INSCRITO');
  await enroll(stuAjeno.alumnoId, gAjenoId, 'INSCRITO');

  return {
    runTag,
    password,
    profMain: {
      personaId: profMainAcc.personaId,
      usuarioId: profMainAcc.usuarioId,
      profesorId: profMainId,
      nombreCompleto: profMainAcc.nombreCompleto,
      correo: `e2e_prof_main_${runTag.toLowerCase()}@test.securecampus.edu`,
      numeroEmpleado: profMainEmp,
      initialPhone: profMainPhone,
    },
    profEmpty: {
      personaId: profEmptyAcc.personaId,
      usuarioId: profEmptyAcc.usuarioId,
      profesorId: profEmptyId,
      nombreCompleto: profEmptyAcc.nombreCompleto,
      correo: `e2e_prof_empty_${runTag.toLowerCase()}@test.securecampus.edu`,
      numeroEmpleado: profEmptyEmp,
    },
    profOther: {
      personaId: profOtherAcc.personaId,
      usuarioId: profOtherAcc.usuarioId,
      profesorId: profOtherId,
      correo: `e2e_prof_other_${runTag.toLowerCase()}@test.securecampus.edu`,
      numeroEmpleado: profOtherEmp,
    },
    studentUser: {
      personaId: studentAcc.personaId,
      usuarioId: studentAcc.usuarioId,
      alumnoId: studentMainAlumnoId,
      correo: `e2e_est_${runTag.toLowerCase()}@test.securecampus.edu`,
      matricula: stuMainMat,
    },
    grupo1: {
      grupoId: g1Id,
      claveGrupo: g1Clave,
      materiaCodigo: m1Code,
      materiaNombre: m1Name,
      insInscrito1Id: insG1Stu1,
      insInscrito2Id: insG1Stu2,
      insCompletadaId: insG1Comp,
      insCanceladaId: insG1Canc,
      alumno1Matricula: stu1.matricula,
      alumno1Nombre: stu1.nombreCompleto,
      alumno2Matricula: stu2.matricula,
      alumnoCompletadaMatricula: stuComp.matricula,
      alumnoCanceladaMatricula: stuCanc.matricula,
      alumnoCanceladaNombre: stuCanc.nombreCompleto,
    },
    grupo2: {
      grupoId: g2Id,
      claveGrupo: g2Clave,
      materiaCodigo: m2Code,
      materiaNombre: m2Name,
      insAlumno1Id: insG2Stu1,
      insOnlyG2Id: insG2Only,
      alumnoOnlyG2Matricula: stuOnlyG2.matricula,
      alumnoOnlyG2Nombre: stuOnlyG2.nombreCompleto,
    },
    grupoVacio: {
      grupoId: g3Id,
      claveGrupo: g3Clave,
      materiaCodigo: m3Code,
      materiaNombre: m3Name,
    },
    grupoAjeno: {
      grupoId: gAjenoId,
      claveGrupo: gAjenoClave,
    },
    careers: {
      caCodigo,
      caNombre,
      cbCodigo,
      cbNombre,
    },
    getPool: () => pool,
    cleanup: async () => {
      try {
        if (createdUsuarioIds.length > 0) {
          await pool.query(
            `UPDATE seguridad.sesiones SET revocado_en = CURRENT_TIMESTAMP
             WHERE usuario_id = ANY($1::uuid[]) AND revocado_en IS NULL`,
            [createdUsuarioIds]
          );
          await pool.query(
            `UPDATE seguridad.usuarios SET estado = 'DESHABILITADO'
             WHERE usuario_id = ANY($1::uuid[])`,
            [createdUsuarioIds]
          );
        }
        if (createdProfesorIds.length > 0) {
          await pool.query(
            `UPDATE academico.profesores SET estado = 'INACTIVO'
             WHERE profesor_id = ANY($1::uuid[])`,
            [createdProfesorIds]
          );
        }
        if (createdAsignacionIds.length > 0 && adminUsuarioId) {
          await pool.query(
            `UPDATE academico.asignaciones_profesor_grupo
             SET revocado_en = CURRENT_TIMESTAMP, revocado_por_usuario_id = $2
             WHERE asignacion_profesor_grupo_id = ANY($1::uuid[]) AND revocado_en IS NULL`,
            [createdAsignacionIds, adminUsuarioId]
          );
        }
        if (createdPeriodoIds.length > 0) {
          await pool.query(
            `UPDATE academico.periodos_academicos SET estado = 'CANCELADO'
             WHERE periodo_academico_id = ANY($1::uuid[])`,
            [createdPeriodoIds]
          );
        }
      } finally {
        await pool.end();
      }
    },
  };
}
