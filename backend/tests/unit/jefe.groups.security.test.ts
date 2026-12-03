import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import * as db from '../../src/config/database.js';
import { groupRouter } from '../../src/routes/group.route.js';
import { requireAuth } from '../../src/auth/auth.middleware.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';
import type { AuthUserProfile } from '../../src/auth/auth.service.js';

/**
 * Pruebas de autorización de /grupos (Fase 1 — módulo Jefe de Carrera).
 * Se ejecuta la cadena real de middlewares de cada ruta (roles, permisos, ámbito, handler),
 * inyectando req.user como lo haría requireAuth tras validar la cookie de sesión.
 */

const CAR_ISC = '66666666-6666-4666-8666-666666666666';
const CAR_IGE = '99999999-9999-4999-8999-999999999999';
const GRP_ISC = '33333333-3333-4333-8333-333333333333';
const GRP_IGE = '44444444-4444-4444-8444-444444444444';
const CM_ISC = '55555555-5555-4555-8555-555555555555';
const CM_IGE = '57575757-5757-4757-8757-575757575757';
const PER_ID = '77777777-7777-4777-8777-777777777777';

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

function routeHandlers(method: 'get' | 'post' | 'patch', path: string): Handler[] {
  const layer = (groupRouter as unknown as {
    stack: Array<{
      route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: Handler }> };
    }>;
  }).stack.find((l) => l.route?.path === path && l.route.methods[method]);
  if (!layer?.route) throw new Error(`Ruta ${method.toUpperCase()} ${path} no encontrada`);
  return layer.route.stack.map((s) => s.handle);
}

/** Ejecuta todos los middlewares posteriores a requireAuth; devuelve el error pasado a next(), si hubo. */
async function runAfterAuth(handlers: Handler[], req: Request, res: Response): Promise<unknown> {
  for (const handler of handlers.slice(1)) {
    let called = false;
    let error: unknown;
    await handler(req, res, (e?: unknown) => {
      called = true;
      error = e;
    });
    if (error) return error;
    if (!called) return undefined; // el handler respondió
  }
  return undefined;
}

const PERMISOS_JEFE = ['grupos.crear', 'grupos.actualizar', 'grupos.leer'];

function makeUser(codigo: string, carreraId: string | null, permisos: string[]): AuthUserProfile {
  return {
    usuarioId: `u-${codigo}`,
    personaId: `p-${codigo}`,
    nombreCompleto: codigo,
    correo: `${codigo.toLowerCase()}@securecampus.edu`,
    estado: 'ACTIVO',
    roles: [{ rolId: `r-${codigo}`, codigo, carreraId }],
    permisos,
  };
}

const JEFE_ISC = makeUser('JEFE_CARRERA', CAR_ISC, PERMISOS_JEFE);
const JEFE_IGE = makeUser('JEFE_CARRERA', CAR_IGE, PERMISOS_JEFE);
const ADMIN = makeUser('ADMINISTRADOR', null, ['grupos.leer', 'grupos.actualizar']);
const PROFESOR = makeUser('PROFESOR', null, ['grupos.leer']);
const ALUMNO = makeUser('ALUMNO', null, []);

function makeReq(userProfile: AuthUserProfile, opts: { params?: Record<string, string>; body?: unknown } = {}) {
  return { user: userProfile, params: opts.params ?? {}, body: opts.body ?? {}, headers: {} } as unknown as Request;
}

function makeRes() {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  return res as unknown as Response & { status: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn> };
}

function rows(r: Array<Record<string, unknown>>, command = 'SELECT') {
  return { rows: r, command, rowCount: r.length, oid: 0, fields: [] };
}

const groupRow = (overrides: Record<string, unknown> = {}) => ({
  grupo_id: GRP_ISC,
  carrera_materia_id: CM_ISC,
  periodo_academico_id: PER_ID,
  clave_grupo: 'G-601A',
  cupo_maximo: 30,
  numero_parciales: 3,
  estado: 'ABIERTO',
  creado_en: '2026-10-12T00:00:00Z',
  ...overrides,
});

function expectClientError(err: unknown, status: number) {
  expect(err).toBeInstanceOf(AppClientError);
  expect((err as AppClientError).statusCode).toBe(status);
}

describe('Grupos — autorización y ámbito por carrera (Jefe de Carrera)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Estructura y autenticación', () => {
    it('1. Toda ruta de /grupos ejecuta requireAuth como primer middleware', () => {
      for (const [m, p] of [
        ['post', '/grupos'],
        ['get', '/grupos/:grupoId'],
        ['patch', '/grupos/:grupoId'],
      ] as const) {
        expect(routeHandlers(m, p)[0]).toBe(requireAuth);
      }
    });

    it('2. Sin cookie de sesión: 401', async () => {
      const req = { method: 'GET', headers: {}, cookies: {} } as unknown as Request;
      const next = vi.fn();
      await requireAuth(req, makeRes(), next);
      expectClientError(next.mock.calls[0][0], 401);
    });

    it('3. POST sin Origin verificable (posible CSRF): 403 antes de validar la sesión', async () => {
      const req = { method: 'POST', headers: {}, cookies: { sc_session: 'tok' } } as unknown as Request;
      const next = vi.fn();
      await requireAuth(req, makeRes(), next);
      expectClientError(next.mock.calls[0][0], 403);
    });
  });

  describe('GET /grupos/:grupoId', () => {
    const handlers = () => routeHandlers('get', '/grupos/:grupoId');

    it('4. Jefe consulta un grupo de su carrera: 200', async () => {
      vi.spyOn(db, 'query')
        .mockResolvedValueOnce(rows([{ carrera_id: CAR_ISC }]))
        .mockResolvedValueOnce(
          rows([{ ...groupRow(), materia_codigo: 'CS-601', materia_nombre: 'Seguridad', periodo_codigo: '2026-B' }])
        );
      const res = makeRes();
      const err = await runAfterAuth(handlers(), makeReq(JEFE_ISC, { params: { grupoId: GRP_ISC } }), res);
      expect(err).toBeUndefined();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json.mock.calls[0][0].grupoId).toBe(GRP_ISC);
    });

    it('5. Jefe ISC consulta un grupo de IGE cambiando el ID: 403 y no se leen sus datos', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(rows([{ carrera_id: CAR_IGE }]));
      const res = makeRes();
      const err = await runAfterAuth(handlers(), makeReq(JEFE_ISC, { params: { grupoId: GRP_IGE } }), res);
      expectClientError(err, 403);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(res.json).not.toHaveBeenCalled();
    });

    it('6. ADMINISTRADOR consulta un grupo de cualquier carrera: 200', async () => {
      vi.spyOn(db, 'query')
        .mockResolvedValueOnce(rows([{ carrera_id: CAR_IGE }]))
        .mockResolvedValueOnce(
          rows([{ ...groupRow({ grupo_id: GRP_IGE }), materia_codigo: 'GE-501', materia_nombre: 'Costos', periodo_codigo: '2026-B' }])
        );
      const res = makeRes();
      const err = await runAfterAuth(handlers(), makeReq(ADMIN, { params: { grupoId: GRP_IGE } }), res);
      expect(err).toBeUndefined();
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it('7. PROFESOR y ALUMNO ya no pueden consultar /grupos/:id (antes solo exigía sesión): 403', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const u of [PROFESOR, ALUMNO]) {
        const err = await runAfterAuth(handlers(), makeReq(u, { params: { grupoId: GRP_ISC } }), makeRes());
        expectClientError(err, 403);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('8. ID mal formado: 400 sin consultar la base de datos', async () => {
      const spy = vi.spyOn(db, 'query');
      const err = await runAfterAuth(handlers(), makeReq(JEFE_ISC, { params: { grupoId: '1 OR 1=1' } }), makeRes());
      expectClientError(err, 400);
      expect(spy).not.toHaveBeenCalled();
    });

    it('9. Grupo inexistente: 404', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      const err = await runAfterAuth(handlers(), makeReq(JEFE_ISC, { params: { grupoId: GRP_ISC } }), makeRes());
      expectClientError(err, 404);
    });
  });

  describe('POST /grupos', () => {
    const handlers = () => routeHandlers('post', '/grupos');
    const body = (overrides: Record<string, unknown> = {}) => ({
      carreraMateriaId: CM_ISC,
      periodoAcademicoId: PER_ID,
      claveGrupo: 'G-601B',
      cupoMaximo: 30,
      numeroParciales: 3,
      ...overrides,
    });

    it('10. Jefe crea un grupo con una materia de su carrera: 201', async () => {
      const spy = vi.spyOn(db, 'query')
        .mockResolvedValueOnce(rows([{ carrera_id: CAR_ISC }]))
        .mockResolvedValueOnce(rows([groupRow({ clave_grupo: 'G-601B' })], 'INSERT'));
      const res = makeRes();
      const err = await runAfterAuth(handlers(), makeReq(JEFE_ISC, { body: body() }), res);
      expect(err).toBeUndefined();
      expect(res.status).toHaveBeenCalledWith(201);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(String(spy.mock.calls[1][0])).toContain('INSERT INTO academico.grupos');
    });

    it('11. Jefe ISC intenta crear un grupo con una materia de IGE: 403 y no se inserta nada', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(rows([{ carrera_id: CAR_IGE }]));
      const err = await runAfterAuth(handlers(), makeReq(JEFE_ISC, { body: body({ carreraMateriaId: CM_IGE }) }), makeRes());
      expectClientError(err, 403);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('12. Un carreraId (u otro campo no previsto) enviado por el cliente se rechaza con 400 sin tocar la BD', async () => {
      // Fase 4: el esquema es .strict(). Antes el campo se ignoraba y la carrera salía de la sesión;
      // ahora ni siquiera se procesa la petición (asignación masiva bloqueada en la entrada).
      const spy = vi.spyOn(db, 'query');
      for (const extra of [{ carreraId: CAR_ISC }, { estado: 'CERRADO' }, { profesorId: CAR_ISC }]) {
        const err = await runAfterAuth(handlers(), makeReq(JEFE_IGE, { body: body(extra) }), makeRes());
        expectClientError(err, 400);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('13. Datos inválidos (parciales fuera de 1–6, cupo negativo, materia no UUID): 400 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const bad of [{ numeroParciales: 7 }, { cupoMaximo: -5 }, { carreraMateriaId: 'cm-default' }]) {
        const err = await runAfterAuth(handlers(), makeReq(JEFE_ISC, { body: body(bad) }), makeRes());
        expectClientError(err, 400);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('14. Materia inexistente: 404', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      const err = await runAfterAuth(handlers(), makeReq(JEFE_ISC, { body: body() }), makeRes());
      expectClientError(err, 404);
    });

    it('15. ADMINISTRADOR sin permiso grupos.crear y PROFESOR: 403', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const u of [ADMIN, PROFESOR]) {
        const err = await runAfterAuth(handlers(), makeReq(u, { body: body() }), makeRes());
        expectClientError(err, 403);
      }
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /grupos/:grupoId', () => {
    const handlers = () => routeHandlers('patch', '/grupos/:grupoId');

    it('16. Jefe actualiza el cupo de un grupo de su carrera: 200', async () => {
      vi.spyOn(db, 'query')
        .mockResolvedValueOnce(rows([{ carrera_id: CAR_ISC }]))
        .mockResolvedValueOnce(rows([groupRow()]))
        .mockResolvedValueOnce(rows([groupRow({ cupo_maximo: 35 })], 'UPDATE'));
      const res = makeRes();
      const err = await runAfterAuth(
        handlers(),
        makeReq(JEFE_ISC, { params: { grupoId: GRP_ISC }, body: { cupoMaximo: 35 } }),
        res
      );
      expect(err).toBeUndefined();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json.mock.calls[0][0].cupoMaximo).toBe(35);
    });

    it('17. Jefe ISC modifica un grupo de IGE cambiando el ID: 403 y no se ejecuta UPDATE', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(rows([{ carrera_id: CAR_IGE }]));
      const err = await runAfterAuth(
        handlers(),
        makeReq(JEFE_ISC, { params: { grupoId: GRP_IGE }, body: { cupoMaximo: 99 } }),
        makeRes()
      );
      expectClientError(err, 403);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls.some((c) => String(c[0]).includes('UPDATE'))).toBe(false);
    });

    it('18. Cupo 0 o parciales 9: 400 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const bad of [{ cupoMaximo: 0 }, { numeroParciales: 9 }]) {
        const err = await runAfterAuth(
          handlers(),
          makeReq(JEFE_ISC, { params: { grupoId: GRP_ISC }, body: bad }),
          makeRes()
        );
        expectClientError(err, 400);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('19. PROFESOR o ALUMNO: 403 por rol', async () => {
      for (const u of [PROFESOR, ALUMNO]) {
        const err = await runAfterAuth(
          handlers(),
          makeReq(u, { params: { grupoId: GRP_ISC }, body: { cupoMaximo: 10 } }),
          makeRes()
        );
        expectClientError(err, 403);
      }
    });
  });
});
