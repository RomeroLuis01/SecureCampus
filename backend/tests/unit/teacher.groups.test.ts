import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import * as db from '../../src/config/database.js';
import { getTeacherAssignedGroups } from '../../src/academic/teacher.service.js';
import { teacherRouter } from '../../src/routes/teacher.route.js';

const PROF_PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const PROF_ID = '22222222-2222-4222-8222-222222222222';
const GRP_1_ID = '33333333-3333-4333-8333-333333333333';
const GRP_2_ID = '44444444-4444-4444-8444-444444444444';

function getTeacherGroupsHandler() {
  const layer = (teacherRouter as unknown as {
    stack: Array<{
      route?: {
        path: string;
        methods: Record<string, boolean>;
        stack: Array<{ handle: (req: Request, res: Response, next: NextFunction) => unknown }>;
      };
    }>;
  }).stack.find((l) => l.route?.path === '/profesor/grupos' && l.route.methods.get);

  if (!layer?.route) {
    throw new Error('Route GET /profesor/grupos not found');
  }
  const handlers = layer.route.stack;
  return handlers[handlers.length - 1].handle;
}

describe('Teacher Assigned Groups Endpoint & Service (Unit Tests)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const sampleGroupRow = (overrides: Record<string, unknown> = {}) => ({
    grupo_id: GRP_1_ID,
    clave_grupo: 'G-601A',
    grupo_estado: 'ABIERTO',
    numero_parciales: 3,
    cupo_maximo: 30,
    inscritos: '18',
    lugares_disponibles: '12',
    materia_id: '55555555-5555-4555-8555-555555555555',
    materia_codigo: 'CS-601',
    materia_nombre: 'Seguridad en Aplicaciones Web',
    materia_creditos: 8,
    semestre: 6,
    carrera_id: '66666666-6666-4666-8666-666666666666',
    carrera_codigo: 'ISC',
    carrera_nombre: 'Ingeniería en Sistemas Computacionales',
    periodo_academico_id: '77777777-7777-4777-8777-777777777777',
    periodo_codigo: '2026-B',
    periodo_nombre: 'Periodo 2026-B',
    periodo_fecha_inicio: '2026-08-01',
    periodo_fecha_fin: '2026-12-15',
    periodo_estado: 'ACTIVO',
    ...overrides,
  });

  it('1. Profesor activo con varios grupos asignados devuelve grupos, materias, ocupación y horarios', async () => {
    vi.spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [
          sampleGroupRow(),
          sampleGroupRow({
            grupo_id: GRP_2_ID,
            clave_grupo: 'G-603A',
            materia_codigo: 'CS-603',
            materia_nombre: 'Análisis Forense',
            inscritos: '22',
            lugares_disponibles: '8',
          }),
        ],
        command: 'SELECT',
        rowCount: 2,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            grupo_id: GRP_1_ID,
            dia_semana: 1,
            nombre_dia: 'Lunes',
            hora_inicio: '07:00:00',
            hora_fin: '09:00:00',
            aula: 'Lab Redes 3',
          },
          {
            grupo_id: GRP_2_ID,
            dia_semana: 5,
            nombre_dia: 'Viernes',
            hora_inicio: '07:00:00',
            hora_fin: '11:00:00',
            aula: 'Lab Ciberforense 1',
          },
        ],
        command: 'SELECT',
        rowCount: 2,
        oid: 0,
        fields: [],
      });

    const groups = await getTeacherAssignedGroups(PROF_PERSONA_ID);

    expect(groups).toHaveLength(2);
    expect(groups[0].claveGrupo).toBe('G-601A');
    expect(groups[0].inscritos).toBe(18);
    expect(groups[0].horarios).toHaveLength(1);
    expect(groups[0].horarios[0].nombreDia).toBe('Lunes');
    expect(groups[1].materia.codigo).toBe('CS-603');
    expect(groups[1].horarios[0].aula).toBe('Lab Ciberforense 1');
  });

  it('2. Profesor sin grupos asignados devuelve arreglo vacío sin error', async () => {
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
        rows: [],
        command: 'SELECT',
        rowCount: 0,
        oid: 0,
        fields: [],
      });

    const groups = await getTeacherAssignedGroups(PROF_PERSONA_ID);

    expect(groups).toEqual([]);
    expect(querySpy).toHaveBeenCalledTimes(2); // No consulta v_horario_grupo si no hay grupos
  });

  it('3. Excluye asignaciones revocadas usando academico.v_grupos_autorizados_profesor', async () => {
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
        rows: [],
        command: 'SELECT',
        rowCount: 0,
        oid: 0,
        fields: [],
      });

    await getTeacherAssignedGroups(PROF_PERSONA_ID);

    expect(querySpy.mock.calls[1][0]).toContain('academico.v_grupos_autorizados_profesor');
  });

  it('4. Excluye grupos de otros profesores filtrando estrictamente por vapg.profesor_id = $1', async () => {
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
        rows: [],
        command: 'SELECT',
        rowCount: 0,
        oid: 0,
        fields: [],
      });

    await getTeacherAssignedGroups(PROF_PERSONA_ID);

    expect(querySpy.mock.calls[1][0]).toContain('WHERE vapg.profesor_id = $1');
    expect(querySpy.mock.calls[1][1]).toEqual([PROF_ID]);
  });

  it('5. Profesor inactivo es rechazado con HTTP 403', async () => {
    vi.spyOn(db, 'query').mockResolvedValueOnce({
      rows: [{ profesor_id: PROF_ID, estado: 'INACTIVO' }],
      command: 'SELECT',
      rowCount: 1,
      oid: 0,
      fields: [],
    });

    await expect(getTeacherAssignedGroups(PROF_PERSONA_ID)).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('inactivo'),
    });
  });

  it('6. Grupo con varios horarios agrupa todos sus horarios sin duplicar el grupo', async () => {
    vi.spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [sampleGroupRow()],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            grupo_id: GRP_1_ID,
            dia_semana: 1,
            nombre_dia: 'Lunes',
            hora_inicio: '07:00:00',
            hora_fin: '09:00:00',
            aula: 'Lab Redes 3',
          },
          {
            grupo_id: GRP_1_ID,
            dia_semana: 3,
            nombre_dia: 'Miercoles',
            hora_inicio: '07:00:00',
            hora_fin: '09:00:00',
            aula: 'Aula 101',
          },
        ],
        command: 'SELECT',
        rowCount: 2,
        oid: 0,
        fields: [],
      });

    const groups = await getTeacherAssignedGroups(PROF_PERSONA_ID);

    expect(groups).toHaveLength(1);
    expect(groups[0].horarios).toHaveLength(2);
    expect(groups[0].horarios[0].nombreDia).toBe('Lunes');
    expect(groups[0].horarios[1].nombreDia).toBe('Miercoles');
  });

  it('7. Grupo sin horarios registrados se preserva con horarios: []', async () => {
    vi.spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [sampleGroupRow()],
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

    const groups = await getTeacherAssignedGroups(PROF_PERSONA_ID);

    expect(groups).toHaveLength(1);
    expect(groups[0].horarios).toEqual([]);
  });

  it('8. Grupo sin alumnos inscritos reporta inscritos: 0', async () => {
    vi.spyOn(db, 'query')
      .mockResolvedValueOnce({
        rows: [{ profesor_id: PROF_ID, estado: 'ACTIVO' }],
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
      })
      .mockResolvedValueOnce({
        rows: [sampleGroupRow({ inscritos: '0', lugares_disponibles: '30' })],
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

    const groups = await getTeacherAssignedGroups(PROF_PERSONA_ID);

    expect(groups).toHaveLength(1);
    expect(groups[0].inscritos).toBe(0);
    expect(groups[0].lugaresDisponibles).toBe(30);
  });

  it('9. Propaga errores de PostgreSQL al manejador centralizado (next(error))', async () => {
    vi.spyOn(db, 'query').mockRejectedValueOnce(new Error('PostgreSQL connection lost'));
    const handler = getTeacherGroupsHandler();

    const req = {
      user: { personaId: PROF_PERSONA_ID, usuarioId: 'u-1' },
    } as unknown as Request;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;
    const next = vi.fn();

    await handler(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect((next.mock.calls[0][0] as Error).message).toBe('PostgreSQL connection lost');
  });

  it('10. La identidad procede exclusivamente de req.user.personaId e ignora query/body del cliente', async () => {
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
        rows: [],
        command: 'SELECT',
        rowCount: 0,
        oid: 0,
        fields: [],
      });

    const handler = getTeacherGroupsHandler();
    const req = {
      user: { personaId: PROF_PERSONA_ID, usuarioId: 'u-prof' },
      query: { profesorId: '99999999-9999-4999-8999-999999999999', personaId: 'atacante' },
      body: { profesorId: '88888888-8888-4888-8888-888888888888' },
    } as unknown as Request;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;
    const next = vi.fn();

    await handler(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith([]);
    expect(querySpy.mock.calls[0][1]).toEqual([PROF_PERSONA_ID]);
  });
});
