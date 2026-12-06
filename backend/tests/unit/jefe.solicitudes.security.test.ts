import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import * as db from '../../src/config/database.js';
import { jefeRouter } from '../../src/routes/jefe.route.js';
import { requireAuth } from '../../src/auth/auth.middleware.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';
import { createDocumentRequest, getStudentRequests } from '../../src/academic/request.service.js';
import type { AuthUserProfile } from '../../src/auth/auth.service.js';

/**
 * Fase 3 — Solicitudes académicas del Jefe de Carrera (/jefe/solicitudes*).
 * Se ejecuta la cadena real de middlewares de cada ruta, inyectando req.user como lo haría
 * requireAuth tras validar la cookie de sesión. La BD se simula con spies.
 */

const CAR_ISC = '66666666-6666-4666-8666-666666666666';
const CAR_IGE = '99999999-9999-4999-8999-999999999999';
const USR_JEFE = '12121212-1212-4212-8212-121212121212';
const PER_JEFE = '13131313-1313-4313-8313-131313131313';
const USR_ALUMNO = '14141414-1414-4414-8414-141414141414';
const SOL_ID = '15151515-1515-4515-8515-151515151515';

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

const PERMISOS_JEFE = ['perfil.leer.propio', 'perfil.actualizar.propio', 'grupos.leer', 'solicitudes.resolver'];

function makeUser(codigo: string, carreraId: string | null, permisos: string[], usuarioId = USR_JEFE): AuthUserProfile {
  return {
    usuarioId,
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
const JEFE_SIN_PERMISO = makeUser('JEFE_CARRERA', CAR_ISC, ['perfil.leer.propio', 'grupos.leer']);
const ADMIN = makeUser('ADMINISTRADOR', null, PERMISOS_JEFE);
const PROFESOR = makeUser('PROFESOR', null, PERMISOS_JEFE);
const ALUMNO = makeUser('ALUMNO', null, [...PERMISOS_JEFE, 'solicitudes.leer.propias']);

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

function expectClientError(err: unknown, status: number) {
  expect(err).toBeInstanceOf(AppClientError);
  expect((err as AppClientError).statusCode).toBe(status);
}

const solicitudRow = (over: Record<string, unknown> = {}) => ({
  solicitud_id: SOL_ID,
  tipo_codigo: 'CONSTANCIA',
  tipo_nombre: 'Constancia de estudios',
  estado: 'PENDIENTE',
  solicitada_en: '2026-11-20T10:00:00Z',
  resuelta_en: null,
  observaciones: 'Para trámite de beca',
  notas_resolucion: null,
  alumno_nombre: 'Valeria Morales',
  alumno_correo: 'v.morales@securecampus.edu',
  matricula: '202401001',
  carrera_codigo: 'ISC',
  carrera_nombre: 'Ingeniería en Sistemas Computacionales',
  resuelta_por_nombre: null,
  ...over,
});

const historialRow = {
  estado_anterior: null,
  estado_nuevo: 'PENDIENTE',
  cambiado_en: '2026-11-20T10:00:00Z',
  cambiado_por: 'Valeria Morales',
  notas: 'Alta de solicitud',
};

/** Simula withUserTransaction ejecutando el callback con un cliente falso. */
function mockTx(clientResponses: Array<unknown>) {
  const clientQuery = vi.fn();
  for (const r of clientResponses) {
    if (r instanceof Error) clientQuery.mockRejectedValueOnce(r);
    else clientQuery.mockResolvedValueOnce(r);
  }
  const tx = vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_u, cb) => cb({ query: clientQuery } as never));
  return { tx, clientQuery };
}

const estadoActual = (estado: string, over: Record<string, unknown> = {}) =>
  rows([{ estado, solicitante_usuario_id: USR_ALUMNO, en_ambito: true, ...over }]);

const ROUTES = [
  ['get', '/jefe/solicitudes'],
  ['get', '/jefe/solicitudes/:solicitudId'],
  ['patch', '/jefe/solicitudes/:solicitudId'],
] as const;

describe('Fase 3 — Solicitudes del Jefe de Carrera', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Controles comunes (autenticación, rol, permiso, ámbito)', () => {
    it('1. Las tres rutas ejecutan requireAuth como primer middleware', () => {
      for (const [m, p] of ROUTES) {
        expect(routeHandlers(m, p)[0]).toBe(requireAuth);
      }
    });

    it('2. ADMINISTRADOR, PROFESOR y ALUMNO reciben 403 aunque tengan el permiso, sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const u of [ADMIN, PROFESOR, ALUMNO]) {
        for (const [m, p] of ROUTES) {
          const err = await runAfterAuth(
            routeHandlers(m, p),
            makeReq(u, { params: { solicitudId: SOL_ID }, body: { estado: 'APROBADA' } }),
            makeRes()
          );
          expectClientError(err, 403);
        }
      }
      expect(spy).not.toHaveBeenCalled();
      expect(tx).not.toHaveBeenCalled();
    });

    it('2b. La PRIMERA barrera tras requireAuth es el rol: el 2.º middleware ya rechaza a ADMIN/PROFESOR/ALUMNO', async () => {
      // Sin esta prueba, quitar requireRoles pasaría desapercibido porque resolveJefeCarreraIds
      // (defensa en profundidad) también responde 403. Aquí se exige que la capa de rol exista.
      for (const [m, p] of ROUTES) {
        const rolMiddleware = routeHandlers(m, p)[1];
        for (const u of [ADMIN, PROFESOR, ALUMNO]) {
          let err: unknown;
          await rolMiddleware(makeReq(u), makeRes(), (e?: unknown) => {
            err = e;
          });
          expectClientError(err, 403);
        }
      }
    });

    it('3. Jefe SIN el permiso solicitudes.resolver: 403 en las tres rutas', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const [m, p] of ROUTES) {
        const err = await runAfterAuth(
          routeHandlers(m, p),
          makeReq(JEFE_SIN_PERMISO, { params: { solicitudId: SOL_ID }, body: { estado: 'APROBADA' } }),
          makeRes()
        );
        expectClientError(err, 403);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('4. Jefe sin carrera asignada: 403 (no hay ámbito que consultar)', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const [m, p] of ROUTES) {
        const err = await runAfterAuth(
          routeHandlers(m, p),
          makeReq(JEFE_SIN_CARRERA, { params: { solicitudId: SOL_ID }, body: { estado: 'APROBADA' } }),
          makeRes()
        );
        expectClientError(err, 403);
      }
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('GET /jefe/solicitudes (listado)', () => {
    it('5. El ámbito sale de la sesión: un carreraId en la URL se ignora', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(rows([solicitudRow()]));
      const res = makeRes();
      const err = await runAfterAuth(
        routeHandlers('get', '/jefe/solicitudes'),
        makeReq(JEFE_ISC, { query: { carreraId: CAR_IGE } }),
        res
      );
      expect(err).toBeUndefined();
      const params = spy.mock.calls[0][1] as unknown[];
      expect(params[0]).toEqual([CAR_ISC]);
      expect(params).not.toContainEqual([CAR_IGE]);
      expect(res.status).toHaveBeenCalledWith(200);
      const body = res.json.mock.calls[0][0];
      expect(body[0]).toMatchObject({ folio: 'SOL-15151515', observaciones: 'Para trámite de beca', notasResolucion: null });
    });

    it('6. La consulta filtra por carrera vigente del alumno (ANY($1) + fecha_fin IS NULL)', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      await runAfterAuth(routeHandlers('get', '/jefe/solicitudes'), makeReq(JEFE_ISC), makeRes());
      const sql = String(spy.mock.calls[0][0]);
      expect(sql).toContain('ac.carrera_id = ANY($1::uuid[])');
      expect(sql).toContain('ac.fecha_fin IS NULL');
      expect(sql).toContain('sc.carrera_codigo IS NOT NULL');
    });

    it('7. Filtros inválidos (estado inexistente, tipo con inyección, parámetro repetido): 400 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const query of [
        { estado: 'BORRADA' },
        { tipo: "CONSTANCIA'; DROP TABLE x;--" },
        { estado: ['PENDIENTE', 'APROBADA'] },
        { tipo: ['CONSTANCIA'] },
      ]) {
        const err = await runAfterAuth(routeHandlers('get', '/jefe/solicitudes'), makeReq(JEFE_ISC, { query }), makeRes());
        expectClientError(err, 400);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('8. Filtros válidos viajan como parámetros, nunca concatenados en el SQL', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      await runAfterAuth(
        routeHandlers('get', '/jefe/solicitudes'),
        makeReq(JEFE_ISC, { query: { estado: 'RECHAZADA', tipo: 'SOBRECUPO' } }),
        makeRes()
      );
      const [sql, params] = spy.mock.calls[0] as [string, unknown[]];
      expect(sql).not.toContain('SOBRECUPO');
      expect(sql).not.toContain('RECHAZADA');
      expect(params).toEqual([[CAR_ISC], 'RECHAZADA', 'SOBRECUPO']);
    });
  });

  describe('GET /jefe/solicitudes/:solicitudId (detalle)', () => {
    it('9. ID que no es UUID: 400 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const solicitudId of ['1', "' OR 1=1 --", '../admin']) {
        const err = await runAfterAuth(
          routeHandlers('get', '/jefe/solicitudes/:solicitudId'),
          makeReq(JEFE_ISC, { params: { solicitudId } }),
          makeRes()
        );
        expectClientError(err, 400);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('10. Solicitud inexistente: 404', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(rows([]));
      const err = await runAfterAuth(
        routeHandlers('get', '/jefe/solicitudes/:solicitudId'),
        makeReq(JEFE_ISC, { params: { solicitudId: SOL_ID } }),
        makeRes()
      );
      expectClientError(err, 404);
    });

    it('11. IDOR/BOLA: solicitud de un alumno de OTRA carrera → 403, sin consultar historial ni responder datos', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValueOnce(rows([solicitudRow({ carrera_codigo: null, carrera_nombre: null })]));
      const res = makeRes();
      const err = await runAfterAuth(
        routeHandlers('get', '/jefe/solicitudes/:solicitudId'),
        makeReq(JEFE_ISC, { params: { solicitudId: SOL_ID } }),
        res
      );
      expectClientError(err, 403);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(res.json).not.toHaveBeenCalled();
    });

    it('12. Solicitud de su carrera: 200 con datos del alumno e historial', async () => {
      vi.spyOn(db, 'query')
        .mockResolvedValueOnce(rows([solicitudRow()]))
        .mockResolvedValueOnce(rows([historialRow]));
      const res = makeRes();
      const err = await runAfterAuth(
        routeHandlers('get', '/jefe/solicitudes/:solicitudId'),
        makeReq(JEFE_ISC, { params: { solicitudId: SOL_ID } }),
        res
      );
      expect(err).toBeUndefined();
      const body = res.json.mock.calls[0][0];
      expect(body.alumno).toMatchObject({ nombreCompleto: 'Valeria Morales', matricula: '202401001', carreraCodigo: 'ISC' });
      expect(body.historial).toHaveLength(1);
      expect(body.historial[0]).toMatchObject({ estadoNuevo: 'PENDIENTE', notas: 'Alta de solicitud' });
    });
  });

  describe('PATCH /jefe/solicitudes/:solicitudId (resolver)', () => {
    const patch = (body: unknown, u: AuthUserProfile = JEFE_ISC, solicitudId = SOL_ID) =>
      runAfterAuth(routeHandlers('patch', '/jefe/solicitudes/:solicitudId'), makeReq(u, { body, params: { solicitudId } }), makeRes());

    it('13. ID inválido: 400 sin abrir transacción', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      expectClientError(await patch({ estado: 'APROBADA' }, JEFE_ISC, 'no-es-uuid'), 400);
      expect(tx).not.toHaveBeenCalled();
    });

    it('14. Asignación masiva: campos extra (resueltaPorUsuarioId, solicitanteUsuarioId, carreraId, resueltaEn) → 400', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const extra of [
        { resueltaPorUsuarioId: USR_ALUMNO },
        { solicitanteUsuarioId: USR_JEFE },
        { carreraId: CAR_IGE },
        { resueltaEn: '2020-01-01' },
      ]) {
        expectClientError(await patch({ estado: 'APROBADA', ...extra }), 400);
      }
      expect(tx).not.toHaveBeenCalled();
    });

    it('15. Estados destino no permitidos (CANCELADA, PENDIENTE, texto libre): 400', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const estado of ['CANCELADA', 'PENDIENTE', 'aprobada', 'X', undefined]) {
        expectClientError(await patch({ estado }), 400);
      }
      expect(tx).not.toHaveBeenCalled();
    });

    it('16. Rechazar sin motivo o con motivo muy corto: 400', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      for (const notas of [undefined, '', '   ', 'no']) {
        expectClientError(await patch({ estado: 'RECHAZADA', notas }), 400);
      }
      expect(tx).not.toHaveBeenCalled();
    });

    it('17. Nota de más de 1000 caracteres: 400', async () => {
      const tx = vi.spyOn(db, 'withUserTransaction');
      expectClientError(await patch({ estado: 'APROBADA', notas: 'a'.repeat(1001) }), 400);
      // Byte nulo: PostgreSQL lo rechazaría con 500; se corta antes con 400.
      expectClientError(await patch({ estado: 'APROBADA', notas: 'Aprobada\u0000' }), 400);
      expect(tx).not.toHaveBeenCalled();
    });

    it('18. IDOR/BOLA: solicitud de otra carrera → 403 y NO se ejecuta el UPDATE', async () => {
      const { clientQuery } = mockTx([estadoActual('PENDIENTE', { en_ambito: false })]);
      expectClientError(await patch({ estado: 'APROBADA' }), 403);
      expect(clientQuery).toHaveBeenCalledTimes(1);
      expect(String(clientQuery.mock.calls[0][0])).toContain('FOR UPDATE');
    });

    it('19. Solicitud inexistente: 404', async () => {
      const { clientQuery } = mockTx([rows([])]);
      expectClientError(await patch({ estado: 'APROBADA' }), 404);
      expect(clientQuery).toHaveBeenCalledTimes(1);
    });

    it('20. Estados finales (APROBADA, RECHAZADA, CANCELADA) son inmutables: 409 sin UPDATE', async () => {
      for (const estado of ['APROBADA', 'RECHAZADA', 'CANCELADA']) {
        vi.restoreAllMocks();
        const { clientQuery } = mockTx([estadoActual(estado)]);
        expectClientError(await patch({ estado: 'APROBADA' }), 409);
        expect(clientQuery).toHaveBeenCalledTimes(1);
      }
    });

    it('21. Autoresolución: el jefe no puede resolver una solicitud que él mismo creó (403)', async () => {
      const { clientQuery } = mockTx([estadoActual('PENDIENTE', { solicitante_usuario_id: USR_JEFE })]);
      expectClientError(await patch({ estado: 'APROBADA' }), 403);
      expect(clientQuery).toHaveBeenCalledTimes(1);
    });

    it('22. EN_REVISION → EN_REVISION: 409', async () => {
      mockTx([estadoActual('EN_REVISION')]);
      expectClientError(await patch({ estado: 'EN_REVISION' }), 409);
    });

    it('23. Aprobar: transacción con el usuario de la SESIÓN, resuelta_por = sesión y ámbito de la sesión', async () => {
      const { tx, clientQuery } = mockTx([estadoActual('PENDIENTE'), rows([])]);
      vi.spyOn(db, 'query')
        .mockResolvedValueOnce(rows([solicitudRow({ estado: 'APROBADA', resuelta_en: '2026-12-02T10:00:00Z', resuelta_por_nombre: 'Alejandro Martínez' })]))
        .mockResolvedValueOnce(rows([historialRow]));
      const res = makeRes();
      const err = await runAfterAuth(
        routeHandlers('patch', '/jefe/solicitudes/:solicitudId'),
        makeReq(JEFE_ISC, { body: { estado: 'APROBADA', notas: 'Documento listo en ventanilla' }, params: { solicitudId: SOL_ID } }),
        res
      );
      expect(err).toBeUndefined();
      expect(tx.mock.calls[0][0]).toBe(USR_JEFE);
      expect(clientQuery.mock.calls[0][1]).toEqual([[CAR_ISC], SOL_ID]);
      const [updSql, updParams] = clientQuery.mock.calls[1] as [string, unknown[]];
      expect(updSql).toContain('resuelta_por_usuario_id = $3');
      expect(updParams).toEqual([SOL_ID, 'APROBADA', USR_JEFE, 'Documento listo en ventanilla']);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json.mock.calls[0][0]).toMatchObject({ estado: 'APROBADA', resueltaPor: 'Alejandro Martínez' });
    });

    it('24. Pasar a revisión NO marca resuelta_en ni resuelta_por (constraint de datos de resolución)', async () => {
      const { clientQuery } = mockTx([estadoActual('PENDIENTE'), rows([])]);
      vi.spyOn(db, 'query')
        .mockResolvedValueOnce(rows([solicitudRow({ estado: 'EN_REVISION' })]))
        .mockResolvedValueOnce(rows([historialRow]));
      expect(await patch({ estado: 'EN_REVISION' })).toBeUndefined();
      const updSql = String(clientQuery.mock.calls[1][0]);
      expect(updSql).toContain("estado = 'EN_REVISION'");
      expect(updSql).not.toContain('resuelta_por_usuario_id');
      expect(updSql).not.toContain('resuelta_en');
    });

    it('25. Si la BD rechaza (trigger de inmutabilidad / CHECK) → 409 con mensaje genérico, sin nombres internos', async () => {
      for (const code of ['23000', '23514']) {
        vi.restoreAllMocks();
        const dbErr = Object.assign(new Error('ck_solicitudes_sin_autoresolucion violated'), { code });
        mockTx([estadoActual('PENDIENTE'), dbErr]);
        const err = await patch({ estado: 'APROBADA' });
        expectClientError(err, 409);
        expect((err as Error).message).not.toContain('ck_');
      }
    });

    it('26. Otros errores de BD NO se disfrazan de 409 (llegan al manejador como 500)', async () => {
      mockTx([Object.assign(new Error('connection reset'), { code: '08006' })]);
      const err = await patch({ estado: 'APROBADA' });
      expect(err).not.toBeInstanceOf(AppClientError);
    });
  });

  describe('Servicio de solicitudes del alumno (columna observaciones)', () => {
    it('27. Al crear, el comentario del alumno se guarda en `observaciones`, no en notas_resolucion', async () => {
      const clientQuery = vi
        .fn()
        .mockResolvedValueOnce(rows([{ alumno_id: 'a1', matricula: '202401001', estado: 'ACTIVO' }]))
        .mockResolvedValueOnce(rows([{ tipo_solicitud_id: 't1', codigo: 'CONSTANCIA', nombre: 'Constancia' }]))
        .mockResolvedValueOnce(rows([{ solicitud_id: SOL_ID, solicitada_en: '2026-12-02T10:00:00Z', estado: 'PENDIENTE' }]));
      vi.spyOn(db, 'withUserTransaction').mockImplementation(async (_u, cb) => cb({ query: clientQuery } as never));

      const res = await createDocumentRequest({
        usuarioId: USR_ALUMNO,
        personaId: 'p1',
        tipoCodigo: 'CONSTANCIA',
        observaciones: '  Para beca  ',
      });
      const insertSql = String(clientQuery.mock.calls[2][0]);
      expect(insertSql).toMatch(/observaciones\s*\)/);
      expect(insertSql).not.toContain('notas_resolucion');
      expect(clientQuery.mock.calls[2][1]).toEqual([USR_ALUMNO, 't1', 'Para beca']);
      expect(res).toMatchObject({ observaciones: 'Para beca', notasResolucion: null });
    });

    it('28. Al listar, el alumno ve su comentario y, por separado, la nota de quien resolvió', async () => {
      vi.spyOn(db, 'query').mockResolvedValueOnce(
        rows([
          {
            solicitud_id: SOL_ID,
            tipo_codigo: 'SOBRECUPO',
            tipo_nombre: 'Sobrecupo',
            estado: 'RECHAZADA',
            solicitada_en: '2026-11-20T10:00:00Z',
            resuelta_en: '2026-11-21T10:00:00Z',
            observaciones: 'Necesito el grupo por horario de trabajo',
            notas_resolucion: 'El grupo ya alcanzó la capacidad del aula',
          },
        ])
      );
      const [item] = await getStudentRequests(USR_ALUMNO);
      expect(item.observaciones).toBe('Necesito el grupo por horario de trabajo');
      expect(item.notasResolucion).toBe('El grupo ya alcanzó la capacidad del aula');
    });
  });
});
