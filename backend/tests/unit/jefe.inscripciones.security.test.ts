import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import * as db from '../../src/config/database.js';
import { jefeInscripcionesRouter } from '../../src/routes/jefe.inscripciones.route.js';
import { requireAuth } from '../../src/auth/auth.middleware.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';
import { escapeLike } from '../../src/academic/jefe.inscripciones.service.js';
import type { AuthUserProfile } from '../../src/auth/auth.service.js';

/**
 * Fase 5 — Alumnos e inscripciones del Jefe de Carrera.
 * Se ejecuta la cadena real de middlewares (sin requireAuth, que se prueba aparte) con la BD simulada.
 */

const CAR_ISC = '66666666-6666-4666-8666-666666666666';
const CAR_IGE = '99999999-9999-4999-8999-999999999999';
const USR_JEFE = '12121212-1212-4212-8212-121212121212';
const PER_JEFE = '13131313-1313-4313-8313-131313131313';
const GRP = '21212121-2121-4121-8121-212121212121';
const ALU = '71717171-7171-4171-8171-717171717171';
const INS = '81818181-8181-4181-8181-818181818181';
const PER_B = '61616161-6161-4161-8161-616161616161';
const CM = '91919191-9191-4191-8191-919191919191';

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
type RouterLike = { stack: Array<{ route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: Handler }> } }> };

function routeHandlers(method: string, path: string): Handler[] {
  const layer = (jefeInscripcionesRouter as unknown as RouterLike).stack.find(
    (l) => l.route?.path === path && l.route.methods[method]
  );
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

const PERMISOS_JEFE = ['grupos.leer', 'inscripciones.crear', 'inscripciones.eliminar'];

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
const JEFE_SOLO_LECTURA = makeUser('JEFE_CARRERA', [CAR_ISC], ['grupos.leer']);
const ADMIN = makeUser('ADMINISTRADOR', [null], PERMISOS_JEFE);
const PROFESOR = makeUser('PROFESOR', [null], PERMISOS_JEFE);
const ALUMNO = makeUser('ALUMNO', [null], PERMISOS_JEFE);

function makeReq(
  u: AuthUserProfile,
  opts: { body?: unknown; params?: Record<string, string>; query?: Record<string, unknown> } = {}
) {
  return { user: u, query: opts.query ?? {}, body: opts.body ?? {}, params: opts.params ?? {}, headers: {} } as unknown as Request;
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

function pgError(code: string) {
  return Object.assign(new Error(`pg ${code} detalle interno: ux_inscripciones_materia_periodo`), { code });
}

function mockTx(responses: Array<unknown>) {
  const clientQuery = vi.fn();
  for (const r of responses) {
    if (r instanceof Error) clientQuery.mockRejectedValueOnce(r);
    else clientQuery.mockResolvedValueOnce(r);
  }
  const tx = vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_u, cb) => cb({ query: clientQuery } as never));
  // Las pruebas unitarias nunca deben llegar a la BD real: cualquier consulta no simulada falla.
  vi.spyOn(db, 'query').mockRejectedValue(new Error('BD real no permitida en pruebas unitarias'));
  return { tx, clientQuery };
}

/** Respuestas de db.query para getJefeInscripcionesGrupo (grupo + lista). */
function mockListaGrupo(enAmbito = true, lista: Array<Record<string, unknown>> = []) {
  return vi
    .spyOn(db, 'query')
    .mockResolvedValueOnce(rows([{ grupo_id: GRP, clave_grupo: 'G-601A', estado: 'ABIERTO', cupo_maximo: 30, en_ambito: enAmbito }]))
    .mockResolvedValueOnce(rows(lista));
}

const lockRow = (over: Record<string, unknown> = {}) =>
  rows([
    {
      grupo_id: GRP,
      clave_grupo: 'G-601A',
      estado: 'ABIERTO',
      cupo_maximo: 30,
      carrera_id: CAR_ISC,
      carrera_materia_id: CM,
      periodo_academico_id: PER_B,
      periodo_estado: 'ACTIVO',
      en_ambito: true,
      ...over,
    },
  ]);

const alumnoRow = (over: Record<string, unknown> = {}) => rows([{ alumno_id: ALU, estado: 'ACTIVO', carrera_id: CAR_ISC, ...over }]);

const ROUTES: Array<[string, string]> = [
  ['get', '/jefe/alumnos'],
  ['get', '/jefe/alumnos/:alumnoId'],
  ['get', '/jefe/grupos/:grupoId/inscripciones'],
  ['post', '/jefe/grupos/:grupoId/inscripciones'],
  ['delete', '/jefe/grupos/:grupoId/inscripciones/:inscripcionId'],
];

const params = { grupoId: GRP, alumnoId: ALU, inscripcionId: INS };
const POST = routeHandlers('post', '/jefe/grupos/:grupoId/inscripciones');
const DEL = routeHandlers('delete', '/jefe/grupos/:grupoId/inscripciones/:inscripcionId');

async function inscribir(responses: unknown[], user = JEFE_ISC) {
  const { tx, clientQuery } = mockTx(responses);
  const err = await runAfterAuth(POST, makeReq(user, { params, body: { alumnoId: ALU } }), makeRes());
  return { err, tx, clientQuery };
}

async function retirar(responses: unknown[]) {
  const { tx, clientQuery } = mockTx(responses);
  const err = await runAfterAuth(DEL, makeReq(JEFE_ISC, { params }), makeRes());
  return { err, tx, clientQuery };
}

describe('Fase 5 — Alumnos e inscripciones del Jefe de Carrera', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Controles comunes', () => {
    it('1. Todas las rutas ejecutan requireAuth como primer middleware', () => {
      for (const [m, p] of ROUTES) expect(routeHandlers(m, p)[0]).toBe(requireAuth);
    });

    it('2. El rol se valida: ADMINISTRADOR, PROFESOR y ALUMNO reciben 403 aunque tengan los permisos', async () => {
      for (const [m, p] of ROUTES) {
        const rol = routeHandlers(m, p)[1];
        for (const u of [ADMIN, PROFESOR, ALUMNO]) {
          let err: unknown;
          await rol(makeReq(u), makeRes(), (e?: unknown) => {
            err = e;
          });
          expectClientError(err, 403);
        }
      }
    });

    it('3. Inscribir y retirar exigen su permiso: un jefe solo de lectura recibe 403 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const [m, p] of ROUTES.filter(([m]) => m !== 'get')) {
        const err = await runAfterAuth(routeHandlers(m, p), makeReq(JEFE_SOLO_LECTURA, { params, body: { alumnoId: ALU } }), makeRes());
        expectClientError(err, 403);
      }
      expect(spy).not.toHaveBeenCalled();
      expect(tx).not.toHaveBeenCalled();
    });

    it('4. Permisos usados por ruta (lectura con grupos.leer; mutaciones con inscripciones.*)', async () => {
      const soloInscribir = makeUser('JEFE_CARRERA', [CAR_ISC], ['inscripciones.crear']);
      // Sin grupos.leer no puede consultar alumnos.
      const err = await runAfterAuth(routeHandlers('get', '/jefe/alumnos'), makeReq(soloInscribir), makeRes());
      expectClientError(err, 403);
      // Con inscripciones.crear pero sin inscripciones.eliminar no puede retirar.
      const err2 = await runAfterAuth(DEL, makeReq(soloInscribir, { params }), makeRes());
      expectClientError(err2, 403);
    });

    it('5. Jefe sin carrera asignada: 403 en todas las rutas sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const [m, p] of ROUTES) {
        const err = await runAfterAuth(routeHandlers(m, p), makeReq(JEFE_SIN_CARRERA, { params, body: { alumnoId: ALU } }), makeRes());
        expectClientError(err, 403);
      }
      expect(spy).not.toHaveBeenCalled();
      expect(tx).not.toHaveBeenCalled();
    });

    it('6. IDs de la URL que no son UUID: 400 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const [m, p] of ROUTES.filter(([, p]) => p.includes(':'))) {
        for (const bad of ['1', "' OR 1=1 --", '../x']) {
          const err = await runAfterAuth(
            routeHandlers(m, p),
            makeReq(JEFE_ISC, { params: { grupoId: bad, alumnoId: bad, inscripcionId: bad }, body: { alumnoId: ALU } }),
            makeRes()
          );
          expectClientError(err, 400);
        }
      }
      expect(spy).not.toHaveBeenCalled();
      expect(tx).not.toHaveBeenCalled();
    });
  });

  describe('Consulta de alumnos', () => {
    it('7. La lista se filtra por las carreras de la SESIÓN; un carreraId en la URL se rechaza (400)', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      const res = makeRes();
      await runAfterAuth(routeHandlers('get', '/jefe/alumnos'), makeReq(JEFE_ISC, { query: { q: 'val' } }), res);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(spy.mock.calls[0][1]).toEqual([[CAR_ISC], '%val%', null]);

      spy.mockClear();
      const err = await runAfterAuth(
        routeHandlers('get', '/jefe/alumnos'),
        makeReq(JEFE_ISC, { query: { carreraId: CAR_IGE } }),
        makeRes()
      );
      expectClientError(err, 400);
      expect(spy).not.toHaveBeenCalled();
    });

    it('8. Búsqueda: comodines de LIKE escapados, tamaño máximo y estado válido', async () => {
      expect(escapeLike('100%_a\\b')).toBe('100\\%\\_a\\\\b');
      const spy = vi.spyOn(db, 'query').mockResolvedValue(rows([]));
      await runAfterAuth(routeHandlers('get', '/jefe/alumnos'), makeReq(JEFE_ISC, { query: { q: '%' } }), makeRes());
      expect(spy.mock.calls[0][1]?.[1]).toBe('%\\%%');
      // q con byte nulo: hallazgo de OWASP ZAP (antes respondía 500 desde PostgreSQL).
      for (const query of [{ q: 'x'.repeat(101) }, { estado: 'ELIMINADO' }, { q: ['a', 'b'] }, { q: 'a\u0000b' }]) {
        const err = await runAfterAuth(routeHandlers('get', '/jefe/alumnos'), makeReq(JEFE_ISC, { query }), makeRes());
        expectClientError(err, 400);
      }
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('9. Detalle de alumno de otra carrera o inexistente: 404 (no se revela si existe)', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      const err = await runAfterAuth(routeHandlers('get', '/jefe/alumnos/:alumnoId'), makeReq(JEFE_ISC, { params }), makeRes());
      expectClientError(err, 404);
      expect(spy.mock.calls[0][1]).toEqual([ALU, [CAR_ISC]]);
      expect(String(spy.mock.calls[0][0])).toContain('ac.fecha_fin IS NULL');
      expect(String(spy.mock.calls[0][0])).toContain('ac.carrera_id = ANY($2::uuid[])');
    });

    it('10. Detalle: inscripciones con su historial (quién y cuándo), solo de su carrera', async () => {
      const spy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(
          rows([
            {
              alumno_id: ALU,
              matricula: '202301042',
              nombre_completo: 'Valentina Morales',
              correo: 'v@x.edu',
              estado: 'ACTIVO',
              carrera_codigo: 'ISC',
              inscripciones_vigentes: '1',
              carrera_nombre: 'Ing. Sistemas',
              fecha_ingreso: null,
            },
          ])
        )
        .mockResolvedValueOnce(
          rows([
            {
              inscripcion_id: INS,
              estado: 'CANCELADA',
              inscrito_en: '2026-08-01T10:00:00Z',
              completado_en: null,
              cancelado_en: '2026-09-01T10:00:00Z',
              grupo_id: GRP,
              clave_grupo: 'G-601A',
              grupo_estado: 'ABIERTO',
              materia_codigo: 'CS-601',
              materia_nombre: 'Seguridad',
              creditos: 5,
              periodo_academico_id: PER_B,
              periodo_codigo: '2026-B',
              periodo_estado: 'ACTIVO',
            },
          ])
        )
        .mockResolvedValueOnce(
          rows([
            { inscripcion_id: INS, estado_anterior: null, estado_nuevo: 'INSCRITO', cambiado_en: '2026-08-01T10:00:00Z', cambiado_por: 'Alejandro Martínez', motivo: 'Alta de inscripcion' },
            { inscripcion_id: INS, estado_anterior: 'INSCRITO', estado_nuevo: 'CANCELADA', cambiado_en: '2026-09-01T10:00:00Z', cambiado_por: 'Alejandro Martínez', motivo: null },
          ])
        );
      const res = makeRes();
      await runAfterAuth(routeHandlers('get', '/jefe/alumnos/:alumnoId'), makeReq(JEFE_ISC, { params }), res);
      const body = res.json.mock.calls[0][0];
      expect(body.inscripciones[0].historial.map((h: { estadoNuevo: string }) => h.estadoNuevo)).toEqual(['INSCRITO', 'CANCELADA']);
      expect(body.inscripciones[0].historial[1].cambiadoPor).toBe('Alejandro Martínez');
      expect(spy.mock.calls[1][1]).toEqual([ALU, [CAR_ISC]]);
    });

    it('11. Inscritos de un grupo de otra carrera: 403; grupo inexistente: 404', async () => {
      mockListaGrupo(false);
      let err = await runAfterAuth(routeHandlers('get', '/jefe/grupos/:grupoId/inscripciones'), makeReq(JEFE_ISC, { params }), makeRes());
      expectClientError(err, 403);
      vi.restoreAllMocks();
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      err = await runAfterAuth(routeHandlers('get', '/jefe/grupos/:grupoId/inscripciones'), makeReq(JEFE_ISC, { params }), makeRes());
      expectClientError(err, 404);
    });
  });

  describe('Inscribir', () => {
    it('12. Cuerpo inválido o con campos extra (carreraId, estado): 400 sin abrir transacción', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const body of [{}, { alumnoId: 'x' }, { alumnoId: ALU, carreraId: CAR_IGE }, { alumnoId: ALU, estado: 'COMPLETADA' }]) {
        const err = await runAfterAuth(POST, makeReq(JEFE_ISC, { params, body }), makeRes());
        expectClientError(err, 400);
      }
      expect(tx).not.toHaveBeenCalled();
    });

    it('13. Grupo de otra carrera (IDOR): 403 sin insertar', async () => {
      const { err, clientQuery } = await inscribir([lockRow({ en_ambito: false })]);
      expectClientError(err, 403);
      expect(clientQuery).toHaveBeenCalledTimes(1);
      expect(String(clientQuery.mock.calls[0][0])).toContain('FOR UPDATE OF g');
      expect(clientQuery.mock.calls[0][1]).toEqual([[CAR_ISC], GRP]);
    });

    it('14. Periodo CERRADO aunque el grupo siga ABIERTO: 409 (regla que la BD no aplica)', async () => {
      const { err, clientQuery } = await inscribir([lockRow({ periodo_estado: 'CERRADO' })]);
      expectClientError(err, 409);
      expect((err as AppClientError).message).toContain('periodo');
      expect(clientQuery).toHaveBeenCalledTimes(1);
    });

    it('15. Grupo PLANEADO, CERRADO o CANCELADO: 409', async () => {
      for (const estado of ['PLANEADO', 'CERRADO', 'CANCELADO']) {
        const { err } = await inscribir([lockRow({ estado })]);
        expectClientError(err, 409);
        vi.restoreAllMocks();
      }
    });

    it('16. Alumno de otra carrera o inexistente: 404; con carrera del jefe pero distinta al grupo: 409', async () => {
      let r = await inscribir([lockRow(), rows([])]);
      expectClientError(r.err, 404);
      expect(r.clientQuery).toHaveBeenCalledTimes(2);
      expect(String(r.clientQuery.mock.calls[1][0])).toContain('FOR UPDATE OF a');
      expect(String(r.clientQuery.mock.calls[1][0])).toContain('ac.carrera_id = ANY($2::uuid[])');
      expect(r.clientQuery.mock.calls[1][1]).toEqual([ALU, [CAR_ISC]]);
      vi.restoreAllMocks();
      r = await inscribir([lockRow(), alumnoRow({ carrera_id: CAR_IGE })], JEFE_DOBLE);
      expectClientError(r.err, 409);
    });

    it('17. Alumno INACTIVO, EGRESADO o BAJA: 409', async () => {
      for (const estado of ['INACTIVO', 'EGRESADO', 'BAJA']) {
        const { err } = await inscribir([lockRow(), alumnoRow({ estado })]);
        expectClientError(err, 409);
        expect((err as AppClientError).message).toContain(estado);
        vi.restoreAllMocks();
      }
    });

    it('18. Duplicidad: ya cursa la misma materia en el periodo (en otro grupo): 409 sin insertar', async () => {
      const { err, clientQuery } = await inscribir([lockRow(), alumnoRow(), rows([{ clave_grupo: 'G-PRUEB', estado: 'INSCRITO' }])]);
      expectClientError(err, 409);
      expect((err as AppClientError).message).toContain('G-PRUEB');
      expect(clientQuery.mock.calls[2][1]).toEqual([ALU, CM, PER_B]);
      expect(String(clientQuery.mock.calls[2][0])).toContain("estado <> 'CANCELADA'");
      expect(clientQuery).toHaveBeenCalledTimes(3);
    });

    it('19. Cupo lleno: 409 sin insertar', async () => {
      const { err, clientQuery } = await inscribir([lockRow({ cupo_maximo: 2 }), alumnoRow(), rows([]), rows([{ n: '2' }])]);
      expectClientError(err, 409);
      expect((err as AppClientError).message).toContain('cupo');
      expect(clientQuery).toHaveBeenCalledTimes(4);
    });

    it('20. Choque de horario del alumno con otro grupo del periodo: 409 con el detalle', async () => {
      const { err, clientQuery } = await inscribir([
        lockRow(),
        alumnoRow(),
        rows([]),
        rows([{ n: '1' }]),
        rows([{ clave_grupo: 'G-603A', dia_semana: 1, hora_inicio: '07:00', hora_fin: '09:00' }]),
      ]);
      expectClientError(err, 409);
      expect((err as AppClientError).message).toBe('Choque de horario: el alumno ya cursa G-603A el Lun 07:00-09:00');
      expect(clientQuery.mock.calls[4][1]).toEqual([ALU, GRP, PER_B]);
      expect(clientQuery).toHaveBeenCalledTimes(5);
    });

    it('21. Éxito: INSERT solo con (alumno, grupo); la BD completa carrera/materia/periodo; 201', async () => {
      const { clientQuery, tx } = mockTx([lockRow(), alumnoRow(), rows([]), rows([{ n: '1' }]), rows([]), rows([], 1)]);
      mockListaGrupo(true, [
        { inscripcion_id: INS, alumno_id: ALU, matricula: '1', nombre_completo: 'V', estado: 'INSCRITO', inscrito_en: 'x', cancelado_en: null },
      ]);
      const res = makeRes();
      const err = await runAfterAuth(POST, makeReq(JEFE_ISC, { params, body: { alumnoId: ALU } }), res);
      expect(err).toBeUndefined();
      expect(tx.mock.calls[0][0]).toBe(USR_JEFE);
      expect(String(clientQuery.mock.calls[5][0])).toContain('INSERT INTO academico.inscripciones (alumno_id, grupo_id)');
      expect(clientQuery.mock.calls[5][1]).toEqual([ALU, GRP]);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json.mock.calls[0][0].ocupados).toBe(1);
    });

    it('22. Grupo sin cupo definido no consulta el conteo; un 23505 de carrera simultánea se responde 409 genérico', async () => {
      const { err, clientQuery } = await inscribir([lockRow({ cupo_maximo: null }), alumnoRow(), rows([]), rows([]), pgError('23505')]);
      expectClientError(err, 409);
      expect((err as AppClientError).message).not.toContain('ux_');
      expect(clientQuery).toHaveBeenCalledTimes(5);
      vi.restoreAllMocks();
      const r = await inscribir([lockRow(), alumnoRow(), rows([]), rows([{ n: '0' }]), rows([]), pgError('23000')]);
      expectClientError(r.err, 409);
    });
  });

  describe('Retirar', () => {
    it('23. Inscripción que no es de este grupo: 404 (no se retira de otro grupo cambiando IDs)', async () => {
      const { err, clientQuery } = await retirar([lockRow(), rows([])]);
      expectClientError(err, 404);
      expect(clientQuery.mock.calls[1][1]).toEqual([INS, GRP]);
      expect(String(clientQuery.mock.calls[1][0])).toContain('FOR UPDATE OF i');
      expect(String(clientQuery.mock.calls[1][0])).toContain('i.inscripcion_id = $1 AND i.grupo_id = $2');
      expect(clientQuery).toHaveBeenCalledTimes(2);
    });

    it('24. Grupo de otra carrera: 403; grupo CERRADO/CANCELADO o periodo cerrado: 409', async () => {
      let r = await retirar([lockRow({ en_ambito: false })]);
      expectClientError(r.err, 403);
      for (const over of [{ estado: 'CERRADO' }, { estado: 'CANCELADO' }, { periodo_estado: 'CERRADO' }]) {
        vi.restoreAllMocks();
        r = await retirar([lockRow(over)]);
        expectClientError(r.err, 409);
        expect(r.clientQuery).toHaveBeenCalledTimes(1);
      }
    });

    it('25. Inscripción COMPLETADA o CANCELADA (estado final): 409', async () => {
      for (const estado of ['COMPLETADA', 'CANCELADA']) {
        const { err, clientQuery } = await retirar([lockRow(), rows([{ estado, calificaciones_capturadas: '0' }])]);
        expectClientError(err, 409);
        expect(clientQuery).toHaveBeenCalledTimes(2);
        vi.restoreAllMocks();
      }
    });

    it('26. Con calificaciones capturadas no se puede retirar: 409', async () => {
      const { err, clientQuery } = await retirar([lockRow(), rows([{ estado: 'INSCRITO', calificaciones_capturadas: '1' }])]);
      expectClientError(err, 409);
      expect((err as AppClientError).message).toContain('calificaciones');
      expect(clientQuery).toHaveBeenCalledTimes(2);
    });

    it('27. Éxito: UPDATE a CANCELADA (nunca DELETE) atado al grupo y a estado INSCRITO', async () => {
      const { clientQuery } = mockTx([lockRow(), rows([{ estado: 'INSCRITO', calificaciones_capturadas: '0' }]), rows([], 1)]);
      mockListaGrupo();
      const res = makeRes();
      await runAfterAuth(DEL, makeReq(JEFE_ISC, { params }), res);
      const sql = String(clientQuery.mock.calls[2][0]);
      expect(sql).toContain("SET estado = 'CANCELADA', cancelado_en = now()");
      expect(sql).toContain("grupo_id = $2 AND estado = 'INSCRITO'");
      expect(clientQuery.mock.calls[2][1]).toEqual([INS, GRP]);
      for (const call of clientQuery.mock.calls) expect(String(call[0])).not.toMatch(/DELETE/i);
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it('28. Si la inscripción cambió entre la lectura y el UPDATE (0 filas): 409', async () => {
      const { err } = await retirar([lockRow(), rows([{ estado: 'INSCRITO', calificaciones_capturadas: 0 }]), rows([], 0)]);
      expectClientError(err, 409);
    });
  });
});
