import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import * as db from '../../src/config/database.js';
import { jefeRouter } from '../../src/routes/jefe.route.js';
import { requireAuth } from '../../src/auth/auth.middleware.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';
import { getJefeResumen } from '../../src/academic/jefe.service.js';
import type { AuthUserProfile } from '../../src/auth/auth.service.js';

/**
 * Fase 2 — Portal Jefe de Carrera (/jefe/*): autorización, ámbito por carrera y validación.
 * Se ejecuta la cadena real de middlewares de cada ruta, inyectando req.user como lo haría
 * requireAuth tras validar la cookie de sesión.
 */

const CAR_ISC = '66666666-6666-4666-8666-666666666666';
const CAR_IGE = '99999999-9999-4999-8999-999999999999';
const PER_ACTIVO = '77777777-7777-4777-8777-777777777777';
const PER_OTRO = '78787878-7878-4878-8878-787878787878';
const USR_JEFE = '12121212-1212-4212-8212-121212121212';
const PER_JEFE = '13131313-1313-4313-8313-131313131313';

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

function routeHandlers(method: 'get' | 'patch', path: string): Handler[] {
  const layer = (jefeRouter as unknown as {
    stack: Array<{
      route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: Handler }> };
    }>;
  }).stack.find((l) => l.route?.path === path && l.route.methods[method]);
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

const PERMISOS_JEFE = ['perfil.leer.propio', 'perfil.actualizar.propio', 'grupos.leer'];

function makeUser(codigo: string, carreraId: string | null, permisos: string[]): AuthUserProfile {
  return {
    usuarioId: USR_JEFE,
    personaId: PER_JEFE,
    nombreCompleto: 'Alejandro Martínez',
    correo: 'a.martinez@securecampus.edu',
    estado: 'ACTIVO',
    roles: [{ rolId: `r-${codigo}`, codigo, carreraId }],
    permisos,
  };
}

const JEFE_ISC = makeUser('JEFE_CARRERA', CAR_ISC, PERMISOS_JEFE);
const JEFE_SIN_CARRERA = makeUser('JEFE_CARRERA', null, PERMISOS_JEFE);
const JEFE_SIN_PERMISO = makeUser('JEFE_CARRERA', CAR_ISC, ['perfil.leer.propio']);
const ADMIN = makeUser('ADMINISTRADOR', null, ['grupos.leer', 'perfil.leer.propio', 'perfil.actualizar.propio']);
const PROFESOR = makeUser('PROFESOR', null, ['grupos.leer', 'perfil.leer.propio', 'perfil.actualizar.propio']);
const ALUMNO = makeUser('ALUMNO', null, ['perfil.leer.propio', 'perfil.actualizar.propio']);

function makeReq(
  u: AuthUserProfile,
  opts: { query?: Record<string, unknown>; body?: unknown; params?: Record<string, string> } = {}
) {
  return { user: u, query: opts.query ?? {}, body: opts.body ?? {}, params: opts.params ?? {}, headers: {} } as unknown as Request;
}

function makeRes() {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  return res as unknown as Response & { status: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn> };
}

function rows(r: Array<Record<string, unknown>>) {
  return { rows: r, command: 'SELECT', rowCount: r.length, oid: 0, fields: [] };
}

const periodoRow = (id = PER_ACTIVO, codigo = '2026-B', estado = 'ACTIVO') => ({
  periodo_academico_id: id,
  codigo,
  nombre: `Periodo ${codigo}`,
  fecha_inicio: '2026-08-01',
  fecha_fin: '2026-12-15',
  estado,
});

function expectClientError(err: unknown, status: number) {
  expect(err).toBeInstanceOf(AppClientError);
  expect((err as AppClientError).statusCode).toBe(status);
}

const ALL_ROUTES = [
  ['get', '/jefe/perfil'],
  ['patch', '/jefe/perfil'],
  ['get', '/jefe/resumen'],
  ['get', '/jefe/grupos'],
  ['get', '/jefe/profesores'],
  ['get', '/jefe/catalogos'],
] as const;

describe('Portal Jefe de Carrera (/jefe/*) — autorización y ámbito', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Controles comunes a todas las rutas', () => {
    it('1. Todas las rutas ejecutan requireAuth como primer middleware', () => {
      for (const [m, p] of ALL_ROUTES) {
        expect(routeHandlers(m, p)[0]).toBe(requireAuth);
      }
    });

    it('2. PROFESOR, ALUMNO y ADMINISTRADOR (sin rol de jefe): 403 en todas las rutas sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const u of [PROFESOR, ALUMNO, ADMIN]) {
        for (const [m, p] of ALL_ROUTES) {
          const err = await runAfterAuth(routeHandlers(m, p), makeReq(u, { body: { telefono: '6181234567' } }), makeRes());
          expectClientError(err, 403);
        }
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('3. JEFE_CARRERA sin carrera asignada: 403 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const [m, p] of ALL_ROUTES) {
        const err = await runAfterAuth(
          routeHandlers(m, p),
          makeReq(JEFE_SIN_CARRERA, { body: { telefono: '6181234567' } }),
          makeRes()
        );
        expectClientError(err, 403);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('4. Jefe sin el permiso requerido (grupos.leer): 403', async () => {
      for (const p of ['/jefe/resumen', '/jefe/grupos', '/jefe/profesores', '/jefe/catalogos']) {
        const err = await runAfterAuth(routeHandlers('get', p), makeReq(JEFE_SIN_PERMISO), makeRes());
        expectClientError(err, 403);
      }
    });

    it('5. El servicio rechaza un ámbito vacío (defensa en profundidad): 403', async () => {
      const spy = vi.spyOn(db, 'query');
      await expect(getJefeResumen([])).rejects.toBeInstanceOf(AppClientError);
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('GET /jefe/resumen', () => {
    it('6. Filtra por la carrera de la sesión e ignora un carreraId enviado en la URL', async () => {
      const spy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(rows([periodoRow()]))
        .mockResolvedValueOnce(
          rows([
            {
              alumnos_activos: '12',
              profesores_activos: '3',
              grupos_total: '4',
              grupos_planeados: '1',
              grupos_abiertos: '3',
              grupos_cerrados: '0',
              grupos_cancelados: '0',
              inscritos: '50',
              cupo_total: '100',
              grupos_sin_profesor: '1',
              solicitudes_pendientes: '2',
            },
          ])
        );
      const res = makeRes();
      const err = await runAfterAuth(
        routeHandlers('get', '/jefe/resumen'),
        makeReq(JEFE_ISC, { query: { carreraId: CAR_IGE } }),
        res
      );
      expect(err).toBeUndefined();
      expect(spy.mock.calls[1][1]).toEqual([[CAR_ISC], PER_ACTIVO]);
      const body = res.json.mock.calls[0][0];
      expect(body.alumnosActivos).toBe(12);
      expect(body.grupos).toEqual({ total: 4, planeados: 1, abiertos: 3, cerrados: 0, cancelados: 0 });
      expect(body.solicitudesPendientes).toBe(2);
    });

    it('7. Sin periodo activo: métricas de grupos en 0 y periodoActivo null', async () => {
      const spy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(rows([]))
        .mockResolvedValueOnce(rows([{ alumnos_activos: '5', grupos_total: '0' }]));
      const res = makeRes();
      await runAfterAuth(routeHandlers('get', '/jefe/resumen'), makeReq(JEFE_ISC), res);
      expect(spy.mock.calls[1][1]).toEqual([[CAR_ISC], null]);
      expect(res.json.mock.calls[0][0].periodoActivo).toBeNull();
      expect(res.json.mock.calls[0][0].grupos.total).toBe(0);
    });
  });

  describe('GET /jefe/grupos', () => {
    const handlers = () => routeHandlers('get', '/jefe/grupos');

    it('8. Sin periodoId usa el periodo activo y filtra por la carrera de la sesión', async () => {
      const spy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(rows([periodoRow()]))
        .mockResolvedValueOnce(
          rows([
            {
              grupo_id: 'g1',
              clave_grupo: 'G-601A',
              estado: 'ABIERTO',
              cupo_maximo: 30,
              numero_parciales: 3,
              inscritos: '18',
              lugares_disponibles: '12',
              carrera_codigo: 'ISC',
              carrera_materia_id: 'cm1',
              materia_codigo: 'CS-601',
              materia_nombre: 'Seguridad',
              semestre: 6,
              profesor_id: null,
              numero_empleado: null,
              profesor_nombre: null,
              horarios: null,
            },
          ])
        );
      const res = makeRes();
      const err = await runAfterAuth(handlers(), makeReq(JEFE_ISC, { query: { carreraId: CAR_IGE } }), res);
      expect(err).toBeUndefined();
      expect(spy.mock.calls[1][1]).toEqual([[CAR_ISC], PER_ACTIVO]);
      const g = res.json.mock.calls[0][0].grupos[0];
      expect(g.inscritos).toBe(18);
      expect(g.lugaresDisponibles).toBe(12);
      expect(g.profesor).toBeNull();
      expect(g.horarios).toEqual([]);
    });

    it('9. periodoId válido de otro periodo: consulta ese periodo, siempre dentro de su carrera', async () => {
      const spy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(rows([periodoRow(PER_OTRO, '2026-A', 'CERRADO')]))
        .mockResolvedValueOnce(rows([]));
      const res = makeRes();
      await runAfterAuth(handlers(), makeReq(JEFE_ISC, { query: { periodoId: PER_OTRO } }), res);
      expect(spy.mock.calls[0][1]).toEqual([PER_OTRO]);
      expect(spy.mock.calls[1][1]).toEqual([[CAR_ISC], PER_OTRO]);
      expect(res.json.mock.calls[0][0].periodo.codigo).toBe('2026-A');
    });

    it('10. periodoId mal formado o repetido (?periodoId=a&periodoId=b): 400 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const query of [{ periodoId: "1' OR '1'='1" }, { periodoId: [PER_ACTIVO, PER_OTRO] }]) {
        const err = await runAfterAuth(handlers(), makeReq(JEFE_ISC, { query }), makeRes());
        expectClientError(err, 400);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('11. periodoId inexistente: 404', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      const err = await runAfterAuth(handlers(), makeReq(JEFE_ISC, { query: { periodoId: PER_OTRO } }), makeRes());
      expectClientError(err, 404);
    });
  });

  describe('GET /jefe/profesores y /jefe/catalogos', () => {
    it('12. Profesores: solo adscritos a la carrera de la sesión; no expone CURP ni teléfono', async () => {
      const spy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(rows([periodoRow()]))
        .mockResolvedValueOnce(
          rows([
            {
              profesor_id: 'p1',
              numero_empleado: 'DOC-8821',
              nombre_completo: 'Antonio Méndez',
              correo: 'a.mendez@securecampus.edu',
              estado: 'ACTIVO',
              grupos_asignados: '2',
            },
          ])
        );
      const res = makeRes();
      await runAfterAuth(routeHandlers('get', '/jefe/profesores'), makeReq(JEFE_ISC), res);
      expect(spy.mock.calls[1][1]).toEqual([[CAR_ISC], PER_ACTIVO]);
      const sql = String(spy.mock.calls[1][0]);
      expect(sql).not.toMatch(/curp|telefono/i);
      const p = res.json.mock.calls[0][0][0];
      expect(p.gruposAsignadosPeriodoActivo).toBe(2);
      expect(Object.keys(p)).not.toContain('curp');
    });

    it('13. Catálogos: materias filtradas por la carrera de la sesión', async () => {
      const spy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(rows([]))
        .mockResolvedValueOnce(rows([periodoRow()]));
      const res = makeRes();
      await runAfterAuth(routeHandlers('get', '/jefe/catalogos'), makeReq(JEFE_ISC), res);
      expect(spy.mock.calls[0][1]).toEqual([[CAR_ISC]]);
      expect(res.json.mock.calls[0][0].periodos).toHaveLength(1);
    });
  });

  describe('GET y PATCH /jefe/perfil', () => {
    it('14. GET usa el personaId de la sesión aunque el cliente envíe otro', async () => {
      const spy = vi
        .spyOn(db, 'query')
        .mockResolvedValueOnce(rows([{ nombre_completo: 'Alejandro Martínez', correo: 'a@x.edu', telefono: null }]))
        .mockResolvedValueOnce(rows([{ carrera_id: CAR_ISC, codigo: 'ISC', nombre: 'Sistemas' }]))
        .mockResolvedValueOnce(rows([periodoRow()]));
      const res = makeRes();
      const err = await runAfterAuth(
        routeHandlers('get', '/jefe/perfil'),
        makeReq(JEFE_ISC, { query: { personaId: 'otra-persona' } }),
        res
      );
      expect(err).toBeUndefined();
      expect(spy.mock.calls[0][1]).toEqual([PER_JEFE]);
      expect(spy.mock.calls[1][1]).toEqual([[CAR_ISC]]);
      expect(res.json.mock.calls[0][0].carreras[0].codigo).toBe('ISC');
    });

    it('15. PATCH con campos distintos de telefono (correo, personaId, carreraId): 400 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const extra of [{ correo: 'x@x.com' }, { personaId: 'otra' }, { carreraId: CAR_IGE }]) {
        const err = await runAfterAuth(
          routeHandlers('patch', '/jefe/perfil'),
          makeReq(JEFE_ISC, { body: { telefono: '6181234567', ...extra } }),
          makeRes()
        );
        expectClientError(err, 400);
      }
      expect(spy).not.toHaveBeenCalled();
      expect(tx).not.toHaveBeenCalled();
    });

    it('16. PATCH con teléfono inválido (corto, letras o script): 400', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const telefono of ['123', 'abcdefghij', '<script>alert(1)</script>', 12345678]) {
        const err = await runAfterAuth(
          routeHandlers('patch', '/jefe/perfil'),
          makeReq(JEFE_ISC, { body: { telefono } }),
          makeRes()
        );
        expectClientError(err, 400);
      }
      expect(tx).not.toHaveBeenCalled();
    });

    it('17. PATCH válido: transacción con el usuario de la sesión y UPDATE sobre su propia persona', async () => {
      const clientQuery = vi.fn().mockResolvedValue(rows([{ persona_id: PER_JEFE }]));
      const tx = vi
        .spyOn(db, 'withUserTransaction')
        .mockImplementation(async (_u, cb) => cb({ query: clientQuery } as never));
      vi.spyOn(db, 'query')
        .mockResolvedValueOnce(rows([{ nombre_completo: 'Alejandro Martínez', correo: 'a@x.edu', telefono: '618 123 4567' }]))
        .mockResolvedValueOnce(rows([{ carrera_id: CAR_ISC, codigo: 'ISC', nombre: 'Sistemas' }]))
        .mockResolvedValueOnce(rows([periodoRow()]));
      const res = makeRes();
      const err = await runAfterAuth(
        routeHandlers('patch', '/jefe/perfil'),
        makeReq(JEFE_ISC, { body: { telefono: '  618 123 4567 ' } }),
        res
      );
      expect(err).toBeUndefined();
      expect(tx.mock.calls[0][0]).toBe(USR_JEFE);
      expect(String(clientQuery.mock.calls[0][0])).toContain('UPDATE nucleo.personas SET telefono');
      expect(clientQuery.mock.calls[0][1]).toEqual(['618 123 4567', PER_JEFE]);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json.mock.calls[0][0].telefono).toBe('618 123 4567');
    });
  });
});
