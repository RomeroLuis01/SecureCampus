import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import * as db from '../../src/config/database.js';
import { getTeacherGroupStudents } from '../../src/academic/teacher.service.js';
import { teacherRouter } from '../../src/routes/teacher.route.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';

const PROF_PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const PROF_ID = '22222222-2222-4222-8222-222222222222';
const GRP_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_GRP_ID = '44444444-4444-4444-8444-444444444444';
const INS_1_ID = '55555555-5555-4555-8555-555555555555';
const ALU_1_ID = '66666666-6666-4666-8666-666666666666';

function getTeacherGroupStudentsHandler() {
  const layer = (teacherRouter as unknown as {
    stack: Array<{
      route?: {
        path: string;
        methods: Record<string, boolean>;
        stack: Array<{ handle: (req: Request, res: Response, next: NextFunction) => unknown }>;
      };
    }>;
  }).stack.find((l) => l.route?.path === '/profesor/grupos/:grupoId/alumnos' && l.route.methods.get);

  if (!layer?.route) {
    throw new Error('Route GET /profesor/grupos/:grupoId/alumnos not found');
  }
  const handlers = layer.route.stack;
  return handlers[handlers.length - 1].handle;
}

describe('Teacher Group Students Endpoint & Service (Unit Tests)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('1. Profesor activo con alumnos inscritos en un grupo autorizado devuelve lista y total', async () => {
    vi.spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [{ grupo_id: GRP_ID, clave_grupo: 'G-601A', esta_autorizado: true }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            inscripcion_id: INS_1_ID,
            alumno_id: ALU_1_ID,
            matricula: '202301042',
            nombre_completo: 'Valentina Morales',
            estado_inscripcion: 'INSCRITO',
          },
        ],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      });

    const result = await getTeacherGroupStudents(GRP_ID, PROF_PERSONA_ID);

    expect(result.grupoId).toBe(GRP_ID);
    expect(result.claveGrupo).toBe('G-601A');
    expect(result.total).toBe(1);
    expect(result.alumnos).toEqual([
      {
        inscripcionId: INS_1_ID,
        alumnoId: ALU_1_ID,
        matricula: '202301042',
        nombreCompleto: 'Valentina Morales',
        estadoInscripcion: 'INSCRITO',
      },
    ]);
  });

  it('2. Grupo sin alumnos inscritos devuelve alumnos: [] y total: 0', async () => {
    vi.spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [{ grupo_id: GRP_ID, clave_grupo: 'G-601A', esta_autorizado: true }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [],
        command: 'SELECT',
        rowCount: 0,
        oid: 0,
        fields: [],
      });

    const result = await getTeacherGroupStudents(GRP_ID, PROF_PERSONA_ID);

    expect(result.alumnos).toEqual([]);
    expect(result.total).toBe(0);
  });

  it('3. Profesor sin expediente docente es rechazado con HTTP 403', async () => {
    vi.spyOn(db, 'query').mockResolvedValueOnce({
      rows: [],
      command: 'SELECT',
      rowCount: 0,
      oid: 0,
      fields: [],
    });

    await expect(getTeacherGroupStudents(GRP_ID, PROF_PERSONA_ID)).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('no cuenta con expediente de profesor'),
    });
  });

  it('4. Profesor inactivo es rechazado con HTTP 403', async () => {
    vi.spyOn(db, 'query').mockResolvedValueOnce({
      rows: [{ profesor_id: PROF_ID, estado: 'INACTIVO' }],
      command: 'SELECT',
      rowCount: 1,
      oid: 0,
      fields: [],
    });

    await expect(getTeacherGroupStudents(GRP_ID, PROF_PERSONA_ID)).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('inactivo'),
    });
  });

  it('5. Profesor sin asignación al grupo es rechazado con HTTP 403', async () => {
    vi.spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [{ grupo_id: GRP_ID, clave_grupo: 'G-601A', esta_autorizado: false }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      });

    await expect(getTeacherGroupStudents(GRP_ID, PROF_PERSONA_ID)).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('no tiene asignación vigente'),
    });
  });

  it('6. Asignación revocada (v_grupos_autorizados_profesor) no permite consultar alumnos', async () => {
    const querySpy = vi
      .spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [{ grupo_id: GRP_ID, clave_grupo: 'G-601A', esta_autorizado: false }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      });

    await expect(getTeacherGroupStudents(GRP_ID, PROF_PERSONA_ID)).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(querySpy.mock.calls[1][0]).toContain('academico.v_grupos_autorizados_profesor');
  });

  it('7. Intento de consultar un grupo perteneciente a otro profesor es rechazado con HTTP 403', async () => {
    vi.spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [{ grupo_id: OTHER_GRP_ID, clave_grupo: 'G-999Z', esta_autorizado: false }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      });

    await expect(getTeacherGroupStudents(OTHER_GRP_ID, PROF_PERSONA_ID)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('8. UUID inválido en ruta GET /profesor/grupos/:grupoId/alumnos devuelve HTTP 400 sin consultar BD', async () => {
    const querySpy = vi.spyOn(db, 'query');
    const handler = getTeacherGroupStudentsHandler();

    const req = {
      params: { grupoId: 'id-no-valido' },
      user: { personaId: PROF_PERSONA_ID, usuarioId: 'u-1' },
    } as unknown as Request;
    const res = {} as Response;
    const next = vi.fn();

    await handler(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.any(AppClientError));
    expect((next.mock.calls[0][0] as AppClientError).statusCode).toBe(400);
    expect(querySpy).not.toHaveBeenCalled();
  });

  it('9. La consulta SQL filtra exclusivamente inscripciones INSCRITO y COMPLETADA (excluye CANCELADA)', async () => {
    const querySpy = vi
      .spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [{ grupo_id: GRP_ID, clave_grupo: 'G-601A', esta_autorizado: true }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [],
        command: 'SELECT',
        rowCount: 0,
        oid: 0,
        fields: [],
      });

    await getTeacherGroupStudents(GRP_ID, PROF_PERSONA_ID);

    const studentsSql = querySpy.mock.calls[2][0] as string;
    expect(studentsSql).toContain("i.estado IN ('INSCRITO', 'COMPLETADA')");
  });

  it('10. Verifica que no se exponen datos personales innecesarios (curp, correo, telefono, domicilio)', async () => {
    const querySpy = vi
      .spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [{ grupo_id: GRP_ID, clave_grupo: 'G-601A', esta_autorizado: true }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            inscripcion_id: INS_1_ID,
            alumno_id: ALU_1_ID,
            matricula: '202301042',
            nombre_completo: 'Valentina Morales',
            estado_inscripcion: 'INSCRITO',
          },
        ],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      });

    const result = await getTeacherGroupStudents(GRP_ID, PROF_PERSONA_ID);
    const studentsSql = (querySpy.mock.calls[2][0] as string).toLowerCase();

    expect(studentsSql).not.toContain('curp');
    expect(studentsSql).not.toContain('correo');
    expect(studentsSql).not.toContain('telefono');
    expect(studentsSql).not.toContain('fecha_nacimiento');
    expect(Object.keys(result.alumnos[0]).sort()).toEqual([
      'alumnoId',
      'estadoInscripcion',
      'inscripcionId',
      'matricula',
      'nombreCompleto',
    ]);
  });

  it('11. Error de PostgreSQL se propaga de forma controlada a next(error)', async () => {
    vi.spyOn(db, 'query').mockRejectedValueOnce(new Error('DB read timeout'));
    const handler = getTeacherGroupStudentsHandler();

    const req = {
      params: { grupoId: GRP_ID },
      user: { personaId: PROF_PERSONA_ID, usuarioId: 'u-1' },
    } as unknown as Request;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;
    const next = vi.fn();

    await handler(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect((next.mock.calls[0][0] as Error).message).toBe('DB read timeout');
  });

  it('12. La identidad proviene exclusivamente de req.user.personaId ignorando parámetros del cliente', async () => {
    const querySpy = vi
      .spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [{ grupo_id: GRP_ID, clave_grupo: 'G-601A', esta_autorizado: true }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [],
        command: 'SELECT',
        rowCount: 0,
        oid: 0,
        fields: [],
      });

    const handler = getTeacherGroupStudentsHandler();
    const req = {
      params: { grupoId: GRP_ID },
      query: { profesorId: '99999999-9999-4999-8999-999999999999', personaId: 'atacante' },
      body: { profesorId: '88888888-8888-4888-8888-888888888888' },
      user: { personaId: PROF_PERSONA_ID, usuarioId: 'u-prof' },
    } as unknown as Request;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;
    const next = vi.fn();

    await handler(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(querySpy.mock.calls[0][1]).toEqual([PROF_PERSONA_ID]);
  });
});
