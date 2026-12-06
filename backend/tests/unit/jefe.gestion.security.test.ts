import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import * as db from '../../src/config/database.js';
import { jefeGestionRouter } from '../../src/routes/jefe.gestion.route.js';
import { groupRouter } from '../../src/routes/group.route.js';
import { requireAuth } from '../../src/auth/auth.middleware.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';
import { normalizarAula } from '../../src/academic/jefe.gestion.service.js';
import type { AuthUserProfile } from '../../src/auth/auth.service.js';

/**
 * Fase 4 — Gestión académica del Jefe de Carrera: detalle de grupo, asignación profesor–grupo,
 * horarios/aulas, alta de materias y reglas de cupo/estado en /grupos.
 * Se ejecuta la cadena real de middlewares (sin requireAuth, que se prueba aparte) con la BD simulada.
 */

const CAR_ISC = '66666666-6666-4666-8666-666666666666';
const CAR_IGE = '99999999-9999-4999-8999-999999999999';
const USR_JEFE = '12121212-1212-4212-8212-121212121212';
const PER_JEFE = '13131313-1313-4313-8313-131313131313';
const GRP = '21212121-2121-4121-8121-212121212121';
const GRP_OTRO = '22222222-2222-4222-8222-222222222222';
const PROF = '31313131-3131-4131-8131-313131313131';
const PROF2 = '32323232-3232-4232-8232-323232323232';
const ASIG = '41414141-4141-4141-8141-414141414141';
const SES = '51515151-5151-4151-8151-515151515151';
const PER_B = '61616161-6161-4161-8161-616161616161';

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
type RouterLike = { stack: Array<{ route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: Handler }> } }> };

function routeHandlers(router: unknown, method: string, path: string): Handler[] {
  const layer = (router as RouterLike).stack.find((l) => l.route?.path === path && l.route.methods[method]);
  if (!layer?.route) throw new Error(`Ruta ${method.toUpperCase()} ${path} no encontrada`);
  return layer.route.stack.map((s) => s.handle);
}

async function runAfterAuth(handlers: Handler[], req: Request, res: Response): Promise<unknown> {
  for (const handler of handlers.slice(1)) {
    let called = false;
    let error: unknown;
    await handler(req, res, (e?: unknown) => {
      called = true;
      error = e;
    });
    if (error) return error;
    if (!called) return undefined;
  }
  return undefined;
}

const PERMISOS_JEFE = [
  'grupos.leer',
  'grupos.crear',
  'grupos.actualizar',
  'horarios.leer',
  'horarios.administrar',
  'materias.crear',
];

function makeUser(codigo: string, carreraIds: Array<string | null>, permisos: string[]): AuthUserProfile {
  return {
    usuarioId: USR_JEFE,
    personaId: PER_JEFE,
    nombreCompleto: 'Alejandro Martínez',
    correo: 'a.martinez@securecampus.edu',
    estado: 'ACTIVO',
    roles: carreraIds.map((carreraId, i) => ({ rolId: `r-${codigo}-${i}`, codigo, carreraId })),
    permisos,
  };
}

const JEFE_ISC = makeUser('JEFE_CARRERA', [CAR_ISC], PERMISOS_JEFE);
const JEFE_DOBLE = makeUser('JEFE_CARRERA', [CAR_ISC, CAR_IGE], PERMISOS_JEFE);
const JEFE_SIN_CARRERA = makeUser('JEFE_CARRERA', [null], PERMISOS_JEFE);
const JEFE_SOLO_LECTURA = makeUser('JEFE_CARRERA', [CAR_ISC], ['grupos.leer', 'horarios.leer']);
const ADMIN = makeUser('ADMINISTRADOR', [null], PERMISOS_JEFE);
const PROFESOR = makeUser('PROFESOR', [null], PERMISOS_JEFE);
const ALUMNO = makeUser('ALUMNO', [null], PERMISOS_JEFE);

function makeReq(u: AuthUserProfile, opts: { body?: unknown; params?: Record<string, string> } = {}) {
  return { user: u, query: {}, body: opts.body ?? {}, params: opts.params ?? {}, headers: {} } as unknown as Request;
}

function makeRes() {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  return res as unknown as Response & { status: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn> };
}

function rows(r: Array<Record<string, unknown>>, rowCount = r.length) {
  return { rows: r, command: 'SELECT', rowCount, oid: 0, fields: [] };
}

function expectClientError(err: unknown, status: number) {
  expect(err).toBeInstanceOf(AppClientError);
  expect((err as AppClientError).statusCode).toBe(status);
}

function mockTx(responses: Array<unknown>) {
  const clientQuery = vi.fn();
  for (const r of responses) {
    if (r instanceof Error) clientQuery.mockRejectedValueOnce(r);
    else clientQuery.mockResolvedValueOnce(r);
  }
  const tx = vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_u, cb) => cb({ query: clientQuery } as never));
  return { tx, clientQuery };
}

/** Respuestas de db.query para getJefeGrupoDetalle (grupo, sesiones, asignaciones). */
function mockDetalle(over: { enAmbito?: boolean; asignaciones?: Array<Record<string, unknown>> } = {}) {
  return vi
    .spyOn(db, 'query')
    .mockResolvedValueOnce(
      rows([
        {
          grupo_id: GRP,
          clave_grupo: 'G-601B',
          estado: 'ABIERTO',
          cupo_maximo: 30,
          numero_parciales: 3,
          inscritos: '2',
          carrera_codigo: 'ISC',
          en_ambito: over.enAmbito ?? true,
          carrera_materia_id: 'cm',
          materia_codigo: 'CS-601',
          materia_nombre: 'Seguridad',
          creditos: 5,
          semestre: 6,
          periodo_academico_id: PER_B,
          periodo_codigo: '2026-B',
          periodo_nombre: 'Ago-Dic 2026',
          periodo_estado: 'ACTIVO',
        },
      ])
    )
    .mockResolvedValueOnce(rows([{ sesion_grupo_id: SES, dia_semana: 1, hora_inicio: '07:00', hora_fin: '09:00', aula: 'Aula 301' }]))
    .mockResolvedValueOnce(rows(over.asignaciones ?? []));
}

const lockRow = (over: Record<string, unknown> = {}) =>
  rows([{ grupo_id: GRP, estado: 'ABIERTO', periodo_academico_id: PER_B, periodo_estado: 'ACTIVO', carrera_id: CAR_ISC, en_ambito: true, ...over }]);

const ROUTES: Array<[string, string]> = [
  ['get', '/jefe/grupos/:grupoId'],
  ['post', '/jefe/grupos/:grupoId/profesor'],
  ['delete', '/jefe/grupos/:grupoId/profesor/:asignacionId'],
  ['post', '/jefe/grupos/:grupoId/sesiones'],
  ['patch', '/jefe/grupos/:grupoId/sesiones/:sesionId'],
  ['post', '/jefe/materias'],
];

const params = { grupoId: GRP, asignacionId: ASIG, sesionId: SES };
const sesionOk = { diaSemana: 2, horaInicio: '10:00', horaFin: '12:00', aula: 'Aula 301' };

describe('Fase 4 — Gestión académica del Jefe de Carrera', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Controles comunes', () => {
    it('1. Todas las rutas ejecutan requireAuth como primer middleware', () => {
      for (const [m, p] of ROUTES) expect(routeHandlers(jefeGestionRouter, m, p)[0]).toBe(requireAuth);
    });

    it('2. El 2.º middleware (rol) rechaza a ADMINISTRADOR, PROFESOR y ALUMNO aunque tengan los permisos', async () => {
      for (const [m, p] of ROUTES) {
        const rol = routeHandlers(jefeGestionRouter, m, p)[1];
        for (const u of [ADMIN, PROFESOR, ALUMNO]) {
          let err: unknown;
          await rol(makeReq(u), makeRes(), (e?: unknown) => {
            err = e;
          });
          expectClientError(err, 403);
        }
      }
    });

    it('3. Permiso específico por operación: un jefe solo con lectura recibe 403 en cada mutación', async () => {
      const spy = vi.spyOn(db, 'query');
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const [m, p] of ROUTES.filter(([m]) => m !== 'get')) {
        const err = await runAfterAuth(
          routeHandlers(jefeGestionRouter, m, p),
          makeReq(JEFE_SOLO_LECTURA, { params, body: { profesorId: PROF, ...sesionOk } }),
          makeRes()
        );
        expectClientError(err, 403);
      }
      expect(spy).not.toHaveBeenCalled();
      expect(tx).not.toHaveBeenCalled();
    });

    it('4. Jefe sin carrera asignada: 403 en todas las rutas sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const [m, p] of ROUTES) {
        const err = await runAfterAuth(
          routeHandlers(jefeGestionRouter, m, p),
          makeReq(JEFE_SIN_CARRERA, {
            params,
            body: m === 'post' && p.endsWith('materias') ? { codigo: 'CS-700', nombre: 'Nueva', creditos: 5 } : { profesorId: PROF, ...sesionOk },
          }),
          makeRes()
        );
        // La validación de entrada puede responder antes (400); nunca debe pasar a la BD.
        expect([400, 403]).toContain((err as AppClientError).statusCode);
      }
      expect(spy).not.toHaveBeenCalled();
      expect(tx).not.toHaveBeenCalled();
    });

    it('5. IDs de la URL que no son UUID: 400 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const [m, p] of ROUTES.filter(([, p]) => p.includes(':'))) {
        for (const bad of ['1', "' OR 1=1 --", '../x']) {
          const err = await runAfterAuth(
            routeHandlers(jefeGestionRouter, m, p),
            makeReq(JEFE_ISC, { params: { grupoId: bad, asignacionId: bad, sesionId: bad }, body: { profesorId: PROF, ...sesionOk } }),
            makeRes()
          );
          expectClientError(err, 400);
        }
      }
      expect(spy).not.toHaveBeenCalled();
      expect(tx).not.toHaveBeenCalled();
    });
  });

  describe('GET /jefe/grupos/:grupoId (detalle)', () => {
    const get = () =>
      runAfterAuth(routeHandlers(jefeGestionRouter, 'get', '/jefe/grupos/:grupoId'), makeReq(JEFE_ISC, { params }), makeRes());

    it('6. Grupo inexistente: 404', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      expectClientError(await get(), 404);
    });

    it('7. IDOR/BOLA: grupo de otra carrera → 403 sin consultar sesiones ni asignaciones', async () => {
      const spy = mockDetalle({ enAmbito: false });
      expectClientError(await get(), 403);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('8. Detalle: separa el profesor vigente del historial de asignaciones revocadas', async () => {
      mockDetalle({
        asignaciones: [
          { asignacion_profesor_grupo_id: ASIG, profesor_id: PROF, numero_empleado: 'DOC-1', nombre_completo: 'Vigente', asignado_en: 'x', asignado_por: 'Jefe', revocado_en: null, revocado_por: null },
          { asignacion_profesor_grupo_id: 'old', profesor_id: PROF2, numero_empleado: 'DOC-2', nombre_completo: 'Anterior', asignado_en: 'w', asignado_por: 'Jefe', revocado_en: 'y', revocado_por: 'Jefe' },
        ],
      });
      const res = makeRes();
      expect(await runAfterAuth(routeHandlers(jefeGestionRouter, 'get', '/jefe/grupos/:grupoId'), makeReq(JEFE_ISC, { params }), res)).toBeUndefined();
      const body = res.json.mock.calls[0][0];
      expect(body.profesorVigente.nombreCompleto).toBe('Vigente');
      expect(body.historialAsignaciones).toHaveLength(1);
      expect(body.inscritos).toBe(2);
      expect(body.sesiones[0]).toMatchObject({ diaSemana: 1, aula: 'Aula 301' });
    });
  });

  describe('POST /jefe/grupos/:grupoId/profesor (asignar titular)', () => {
    const asignar = (body: unknown = { profesorId: PROF }, u: AuthUserProfile = JEFE_ISC) =>
      runAfterAuth(routeHandlers(jefeGestionRouter, 'post', '/jefe/grupos/:grupoId/profesor'), makeReq(u, { params, body }), makeRes());

    it('9. Cuerpo inválido (no UUID, vacío, campos extra como asignadoPorUsuarioId): 400 sin transacción', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const body of [{ profesorId: 'abc' }, {}, { profesorId: PROF, asignadoPorUsuarioId: USR_JEFE }, { profesorId: PROF, carreraId: CAR_IGE }]) {
        expectClientError(await asignar(body), 400);
      }
      expect(tx).not.toHaveBeenCalled();
    });

    it('10. Grupo de otra carrera: 403 y no se consulta al profesor ni se inserta', async () => {
      const { clientQuery } = mockTx([lockRow({ en_ambito: false })]);
      expectClientError(await asignar(), 403);
      expect(clientQuery).toHaveBeenCalledTimes(1);
      expect(String(clientQuery.mock.calls[0][0])).toContain('FOR UPDATE');
      expect(clientQuery.mock.calls[0][1]).toEqual([[CAR_ISC], GRP]);
    });

    it('11. Grupo CERRADO/CANCELADO o periodo CERRADO: 409', async () => {
      for (const over of [{ estado: 'CERRADO' }, { estado: 'CANCELADO' }, { periodo_estado: 'CERRADO' }]) {
        vi.restoreAllMocks();
        const { clientQuery } = mockTx([lockRow(over)]);
        expectClientError(await asignar(), 409);
        expect(clientQuery).toHaveBeenCalledTimes(1);
      }
    });

    it('12. Profesor no adscrito a la carrera del grupo → 404 (no se confirma que exista); INACTIVO → 409', async () => {
      mockTx([lockRow(), rows([{ estado: 'ACTIVO', adscrito: false }])]);
      expectClientError(await asignar(), 404);
      vi.restoreAllMocks();
      mockTx([lockRow(), rows([])]);
      expectClientError(await asignar(), 404);
      vi.restoreAllMocks();
      mockTx([lockRow(), rows([{ estado: 'INACTIVO', adscrito: true }])]);
      expectClientError(await asignar(), 409);
    });

    it('13. Un solo titular: mismo profesor ya asignado → 409; otro titular vigente → 409', async () => {
      mockTx([lockRow(), rows([{ estado: 'ACTIVO', adscrito: true }]), rows([{ profesor_id: PROF }])]);
      expectClientError(await asignar(), 409);
      vi.restoreAllMocks();
      const { clientQuery } = mockTx([lockRow(), rows([{ estado: 'ACTIVO', adscrito: true }]), rows([{ profesor_id: PROF2 }])]);
      const err = await asignar();
      expectClientError(err, 409);
      expect((err as Error).message).toContain('Revoque');
      expect(clientQuery.mock.calls.some((c) => String(c[0]).includes('INSERT'))).toBe(false);
    });

    it('14. Choque de horario del profesor con otro grupo del periodo: 409 con detalle y sin INSERT', async () => {
      const { clientQuery } = mockTx([
        lockRow(),
        rows([{ estado: 'ACTIVO', adscrito: true }]),
        rows([]),
        rows([{ clave_grupo: 'G-601A', dia_semana: 1, hora_inicio: '07:00', hora_fin: '09:00' }]),
      ]);
      const err = await asignar();
      expectClientError(err, 409);
      expect((err as Error).message).toContain('G-601A (Lun 07:00-09:00)');
      expect(clientQuery.mock.calls.some((c) => String(c[0]).includes('INSERT'))).toBe(false);
      // El choque se busca en el mismo periodo y excluyendo al propio grupo.
      expect(clientQuery.mock.calls[3][1]).toEqual([PROF, GRP, PER_B, null, null, null]);
    });

    it('15. Asignación válida: transacción con el usuario de la SESIÓN, que queda como asignado_por', async () => {
      const { tx, clientQuery } = mockTx([lockRow(), rows([{ estado: 'ACTIVO', adscrito: true }]), rows([]), rows([]), rows([])]);
      mockDetalle();
      const res = makeRes();
      const err = await runAfterAuth(
        routeHandlers(jefeGestionRouter, 'post', '/jefe/grupos/:grupoId/profesor'),
        makeReq(JEFE_ISC, { params, body: { profesorId: PROF } }),
        res
      );
      expect(err).toBeUndefined();
      expect(tx.mock.calls[0][0]).toBe(USR_JEFE);
      expect(String(clientQuery.mock.calls[1][0])).toContain('FOR UPDATE OF pr');
      const [insSql, insParams] = clientQuery.mock.calls[4] as [string, unknown[]];
      expect(insSql).toContain('INSERT INTO academico.asignaciones_profesor_grupo');
      expect(insParams).toEqual([PROF, GRP, USR_JEFE]);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('16. Si la BD rechaza (trigger / índice único) → 409 genérico, sin nombres internos', async () => {
      const dbErr = Object.assign(new Error('ux_asignaciones_profesor_grupo_vigente'), { code: '23505' });
      mockTx([lockRow(), rows([{ estado: 'ACTIVO', adscrito: true }]), rows([]), rows([]), dbErr]);
      const err = await asignar();
      expectClientError(err, 409);
      expect((err as Error).message).not.toContain('ux_');
    });
  });

  describe('DELETE /jefe/grupos/:grupoId/profesor/:asignacionId (revocar)', () => {
    const revocar = () =>
      runAfterAuth(
        routeHandlers(jefeGestionRouter, 'delete', '/jefe/grupos/:grupoId/profesor/:asignacionId'),
        makeReq(JEFE_ISC, { params }),
        makeRes()
      );

    it('17. Revoca con UPDATE (no DELETE), atado al grupo de la URL y con revocado_por = sesión', async () => {
      const { clientQuery } = mockTx([lockRow(), rows([], 1)]);
      mockDetalle();
      expect(await revocar()).toBeUndefined();
      const [sql, p] = clientQuery.mock.calls[1] as [string, unknown[]];
      expect(sql).toContain('UPDATE academico.asignaciones_profesor_grupo');
      expect(sql).not.toContain('DELETE');
      expect(sql).toContain('grupo_id = $2');
      expect(p).toEqual([ASIG, GRP, USR_JEFE]);
    });

    it('18. Asignación de otro grupo o ya revocada: 404', async () => {
      mockTx([lockRow(), rows([], 0)]);
      expectClientError(await revocar(), 404);
    });

    it('19. Grupo de otra carrera: 403 sin UPDATE', async () => {
      const { clientQuery } = mockTx([lockRow({ en_ambito: false })]);
      expectClientError(await revocar(), 403);
      expect(clientQuery).toHaveBeenCalledTimes(1);
    });
  });

  describe('Sesiones (horarios y aulas)', () => {
    const agregar = (body: unknown) =>
      runAfterAuth(routeHandlers(jefeGestionRouter, 'post', '/jefe/grupos/:grupoId/sesiones'), makeReq(JEFE_ISC, { params, body }), makeRes());
    const editar = (body: unknown) =>
      runAfterAuth(
        routeHandlers(jefeGestionRouter, 'patch', '/jefe/grupos/:grupoId/sesiones/:sesionId'),
        makeReq(JEFE_ISC, { params, body }),
        makeRes()
      );

    it('20. Entradas inválidas: día fuera de 1–6, formato de hora, fin <= inicio, fuera de 07–22, aula con <script>, campo extra', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const bad of [
        { ...sesionOk, diaSemana: 0 },
        { ...sesionOk, diaSemana: 7 },
        { ...sesionOk, horaInicio: '7:00' },
        { ...sesionOk, horaInicio: '25:00' },
        { ...sesionOk, horaInicio: '12:00', horaFin: '12:00' },
        { ...sesionOk, horaInicio: '06:30', horaFin: '08:00' },
        { ...sesionOk, horaInicio: '21:00', horaFin: '23:00' },
        { ...sesionOk, aula: '<script>alert(1)</script>' },
        { ...sesionOk, grupoId: GRP_OTRO },
        { ...sesionOk, periodoAcademicoId: PER_B },
      ]) {
        expectClientError(await agregar(bad), 400);
        expectClientError(await editar(bad), 400);
      }
      expect(tx).not.toHaveBeenCalled();
    });

    it('21. Traslape con otra sesión del mismo grupo: 409 sin INSERT', async () => {
      const { clientQuery } = mockTx([lockRow(), rows([{ dia_semana: 2, hora_inicio: '11:00', hora_fin: '13:00' }])]);
      const err = await agregar(sesionOk);
      expectClientError(err, 409);
      expect((err as Error).message).toContain('Mar 11:00-13:00');
      expect(clientQuery).toHaveBeenCalledTimes(2);
    });

    it('22. Aula ocupada por otro grupo (comparación sin mayúsculas y con el aula normalizada): 409', async () => {
      const { clientQuery } = mockTx([
        lockRow(),
        rows([]),
        rows([{ clave_grupo: 'G-601A', dia_semana: 2, hora_inicio: '09:00', hora_fin: '11:00' }]),
      ]);
      const err = await agregar({ ...sesionOk, aula: '  aula    301 ' });
      expectClientError(err, 409);
      const [sql, p] = clientQuery.mock.calls[2] as [string, unknown[]];
      expect(sql).toContain('upper(s.aula) = upper($1)');
      expect(p[0]).toBe('aula 301');
      expect(p[1]).toBe(PER_B);
    });

    it('23. Choque con el horario del profesor titular en otro grupo: 409 sin INSERT', async () => {
      const { clientQuery } = mockTx([
        lockRow(),
        rows([]),
        rows([]),
        rows([{ profesor_id: PROF }]),
        rows([{ clave_grupo: 'G-603A', dia_semana: 2, hora_inicio: '09:00', hora_fin: '11:00' }]),
      ]);
      const err = await agregar(sesionOk);
      expectClientError(err, 409);
      expect((err as Error).message).toContain('profesor titular');
      expect(clientQuery.mock.calls[4][1]).toEqual([PROF, GRP, PER_B, 2, '10:00', '12:00']);
      expect(clientQuery.mock.calls.some((c) => String(c[0]).includes('INSERT'))).toBe(false);
    });

    it('24. Sesión válida: INSERT con el periodo del grupo (no del cliente) y 201', async () => {
      const { clientQuery } = mockTx([lockRow(), rows([]), rows([]), rows([]), rows([])]);
      mockDetalle();
      const res = makeRes();
      expect(
        await runAfterAuth(routeHandlers(jefeGestionRouter, 'post', '/jefe/grupos/:grupoId/sesiones'), makeReq(JEFE_ISC, { params, body: sesionOk }), res)
      ).toBeUndefined();
      const [sql, p] = clientQuery.mock.calls[4] as [string, unknown[]];
      expect(sql).toContain('INSERT INTO academico.sesiones_grupo');
      expect(p).toEqual([GRP, PER_B, 2, '10:00', '12:00', 'Aula 301']);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('25. Respaldo de la BD: violación EXCLUDE (23P01) por concurrencia → 409', async () => {
      mockTx([lockRow(), rows([]), rows([]), rows([]), Object.assign(new Error('ex_sesiones_aula_sin_traslape'), { code: '23P01' })]);
      const err = await agregar(sesionOk);
      expectClientError(err, 409);
      expect((err as Error).message).not.toContain('ex_');
    });

    it('26. Editar: la sesión debe ser del grupo de la URL (404) y no choca consigo misma', async () => {
      mockTx([lockRow(), rows([])]);
      expectClientError(await editar(sesionOk), 404);

      vi.restoreAllMocks();
      const { clientQuery } = mockTx([lockRow(), rows([{}]), rows([]), rows([]), rows([]), rows([])]);
      mockDetalle();
      expect(await editar(sesionOk)).toBeUndefined();
      expect(clientQuery.mock.calls[2][1]).toEqual([GRP, 2, '10:00', '12:00', SES]);
      const [sql, p] = clientQuery.mock.calls[5] as [string, unknown[]];
      expect(sql).toContain('UPDATE academico.sesiones_grupo');
      expect(sql).toContain('grupo_id = $2');
      expect(p).toEqual([SES, GRP, 2, '10:00', '12:00', 'Aula 301']);
    });

    it('27. No existe ruta DELETE de sesiones (política de la BD: nada se borra)', () => {
      const hasDelete = (jefeGestionRouter as unknown as RouterLike).stack.some(
        (l) => l.route?.path.includes('sesiones') && l.route.methods.delete
      );
      expect(hasDelete).toBe(false);
    });

    it('28. normalizarAula quita espacios extra y trata la cadena vacía como sin aula', () => {
      expect(normalizarAula('  Lab   Redes  3 ')).toBe('Lab Redes 3');
      expect(normalizarAula('   ')).toBeNull();
      expect(normalizarAula(undefined)).toBeNull();
    });
  });

  describe('POST /jefe/materias (alta de materia del plan)', () => {
    const alta = (body: unknown, u: AuthUserProfile = JEFE_ISC) =>
      runAfterAuth(routeHandlers(jefeGestionRouter, 'post', '/jefe/materias'), makeReq(u, { body }), makeRes());
    const ok = { codigo: 'cs-700', nombre: 'Seguridad en la Nube', creditos: 5, semestre: 8 };

    it('29. Datos inválidos (código, créditos, semestre, campo extra estado): 400 sin transacción', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const bad of [
        { ...ok, codigo: 'x' },
        { ...ok, codigo: "CS'; DROP" },
        { ...ok, creditos: 0 },
        { ...ok, creditos: 25 },
        { ...ok, semestre: 13 },
        { ...ok, nombre: 'ab' },
        { ...ok, estado: 'INACTIVA' },
        { ...ok, nombre: 'Redes\u0000' },
        { ...ok, descripcion: 'texto\u0000' },
      ]) {
        expectClientError(await alta(bad), 400);
      }
      expect(tx).not.toHaveBeenCalled();
    });

    it('30. carreraId fuera del ámbito de la sesión: 403 sin transacción', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      expectClientError(await alta({ ...ok, carreraId: CAR_IGE }), 403);
      expect(tx).not.toHaveBeenCalled();
    });

    it('31. Jefe de varias carreras sin indicar carrera: 400', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      expectClientError(await alta(ok, JEFE_DOBLE), 400);
      expect(tx).not.toHaveBeenCalled();
    });

    it('32. Código duplicado: 409 sin INSERT', async () => {
      const { clientQuery } = mockTx([rows([{ materia_id: 'm' }])]);
      expectClientError(await alta(ok), 409);
      expect(clientQuery).toHaveBeenCalledTimes(1);
    });

    it('33. Alta válida: código en mayúsculas y vinculada a la carrera de la SESIÓN', async () => {
      const { tx, clientQuery } = mockTx([rows([]), rows([{ materia_id: 'm-new' }]), rows([{ carrera_materia_id: 'cm-new', carrera_codigo: 'ISC' }])]);
      const res = makeRes();
      expect(await runAfterAuth(routeHandlers(jefeGestionRouter, 'post', '/jefe/materias'), makeReq(JEFE_ISC, { body: ok }), res)).toBeUndefined();
      expect(tx.mock.calls[0][0]).toBe(USR_JEFE);
      expect(clientQuery.mock.calls[0][1]).toEqual(['CS-700']);
      expect(clientQuery.mock.calls[2][1]).toEqual([CAR_ISC, 'm-new', 8, true]);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json.mock.calls[0][0]).toMatchObject({ codigo: 'CS-700', carreraCodigo: 'ISC' });
    });

    it('34. Jefe de varias carreras elige una de SU ámbito: se acepta', async () => {
      const { clientQuery } = mockTx([rows([]), rows([{ materia_id: 'm' }]), rows([{ carrera_materia_id: 'cm', carrera_codigo: 'IGE' }])]);
      expect(await alta({ ...ok, carreraId: CAR_IGE }, JEFE_DOBLE)).toBeUndefined();
      expect(clientQuery.mock.calls[2][1][0]).toBe(CAR_IGE);
    });
  });

  describe('Reglas de cupo y estado en PATCH/POST /grupos', () => {
    const grupoRow = (over: Record<string, unknown> = {}) => ({
      grupo_id: GRP,
      carrera_materia_id: 'cm',
      periodo_academico_id: PER_B,
      clave_grupo: 'G-601A',
      cupo_maximo: 30,
      numero_parciales: 3,
      estado: 'ABIERTO',
      creado_en: 'x',
      inscritos_activos: '2',
      ...over,
    });
    const patch = (body: unknown) =>
      runAfterAuth(routeHandlers(groupRouter, 'patch', '/grupos/:grupoId'), makeReq(JEFE_ISC, { params, body }), makeRes());
    const scopeOk = () => rows([{ carrera_id: CAR_ISC }]);

    it('35. Cupo menor que los inscritos: 409 y no se ejecuta UPDATE', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(scopeOk()).mockResolvedValueOnce(rows([grupoRow()]));
      const err = await patch({ cupoMaximo: 1 });
      expectClientError(err, 409);
      expect((err as Error).message).toContain('inscritos (2)');
      expect(spy.mock.calls.some((c) => String(c[0]).includes('UPDATE'))).toBe(false);
    });

    it('36. Transiciones de estado inválidas y grupos finales: 409', async () => {
      const casos: Array<[Record<string, unknown>, Record<string, unknown>]> = [
        [{ estado: 'ABIERTO' }, { estado: 'PLANEADO' }],
        [{ estado: 'PLANEADO' }, { estado: 'CERRADO' }],
        [{ estado: 'CERRADO' }, { cupoMaximo: 40 }],
        [{ estado: 'CANCELADO' }, { estado: 'ABIERTO' }],
        [{ estado: 'ABIERTO' }, { estado: 'CANCELADO' }], // tiene 2 inscritos
      ];
      for (const [actual, body] of casos) {
        vi.restoreAllMocks();
        const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(scopeOk()).mockResolvedValueOnce(rows([grupoRow(actual)]));
        expectClientError(await patch(body), 409);
        expect(spy.mock.calls.some((c) => String(c[0]).includes('UPDATE'))).toBe(false);
      }
    });

    it('37. ABIERTO → CERRADO válido: el UPDATE repite las reglas en el WHERE (cupo, estado actual, cancelación)', async () => {
      const spy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(scopeOk())
        .mockResolvedValueOnce(rows([grupoRow()]))
        .mockResolvedValueOnce(rows([grupoRow({ estado: 'CERRADO' })]));
      expect(await patch({ estado: 'CERRADO' })).toBeUndefined();
      const [sql, p] = spy.mock.calls[2] as [string, unknown[]];
      expect(sql).toContain('AND estado = $5');
      expect(sql).toContain("i.estado <> 'CANCELADA'");
      expect(p).toEqual([30, 3, GRP, 'CERRADO', 'ABIERTO']);
    });

    it('38. Si una inscripción concurrente invalida la regla, el UPDATE no afecta filas → 409', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(scopeOk()).mockResolvedValueOnce(rows([grupoRow()])).mockResolvedValueOnce(rows([]));
      expectClientError(await patch({ cupoMaximo: 2 }), 409);
    });

    it('39. PATCH vacío o con campos no permitidos (claveGrupo, carreraId): 400 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const body of [{}, { claveGrupo: 'X' }, { cupoMaximo: 10, carreraId: CAR_IGE }, { estado: 'BORRADO' }]) {
        expectClientError(await patch(body), 400);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('40. POST /grupos: clave duplicada (23505) y periodo cerrado (23000) → 409 con mensaje claro', async () => {
      const body = { carreraMateriaId: GRP_OTRO, periodoAcademicoId: PER_B, claveGrupo: 'G-1', numeroParciales: 3 };
      for (const [code, texto] of [
        ['23505', 'Ya existe un grupo con la clave G-1'],
        ['23000', 'no admite grupos nuevos'],
      ]) {
        vi.restoreAllMocks();
        vi.spyOn(db, 'query')
          .mockResolvedValueOnce(scopeOk())
          .mockRejectedValueOnce(Object.assign(new Error('internal'), { code }));
        const err = await runAfterAuth(routeHandlers(groupRouter, 'post', '/grupos'), makeReq(JEFE_ISC, { body }), makeRes());
        expectClientError(err, 409);
        expect((err as Error).message).toContain(texto);
      }
    });
  });
});
