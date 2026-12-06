import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import * as db from '../../src/config/database.js';
import { jefeListaRouter } from '../../src/routes/jefe.lista.route.js';
import { requireAuth } from '../../src/auth/auth.middleware.js';
import { AppClientError } from '../../src/middleware/errorHandler.js';
import { celdaCsv, nombreArchivoLista, ACCION_DESCARGA_LISTA } from '../../src/academic/jefe.lista.service.js';
import type { AuthUserProfile } from '../../src/auth/auth.service.js';

/**
 * Lista de grupo descargable (CSV) del Jefe de Carrera.
 * Se ejecuta la cadena real de middlewares (sin requireAuth, que se prueba aparte) con la BD simulada.
 */

const CAR_ISC = '66666666-6666-4666-8666-666666666666';
const CAR_IGE = '99999999-9999-4999-8999-999999999999';
const USR_JEFE = '12121212-1212-4212-8212-121212121212';
const PER_JEFE = '13131313-1313-4313-8313-131313131313';
const GRP = '21212121-2121-4121-8121-212121212121';
const INS_1 = '81818181-8181-4181-8181-818181818181';
const INS_2 = '82828282-8282-4282-8282-828282828282';
const INS_3 = '83838383-8383-4383-8383-838383838383';
const PATH = '/jefe/grupos/:grupoId/lista';

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
type RouterLike = { stack: Array<{ route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: Handler }> } }> };

function routeHandlers(): Handler[] {
  const layer = (jefeListaRouter as unknown as RouterLike).stack.find((l) => l.route?.path === PATH && l.route.methods.get);
  if (!layer?.route) throw new Error(`Ruta GET ${PATH} no encontrada`);
  return layer.route.stack.map((s) => s.handle);
}

async function runAfterAuth(req: Request, res: Response): Promise<unknown> {
  for (const handler of routeHandlers().slice(1)) {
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

const PERMISOS_JEFE = ['grupos.leer', 'calificaciones.leer.carrera', 'inscripciones.crear'];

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
const JEFE_SIN_CALIF = makeUser('JEFE_CARRERA', [CAR_ISC], ['grupos.leer', 'inscripciones.crear']);
const ADMIN = makeUser('ADMINISTRADOR', [null], PERMISOS_JEFE);
const PROFESOR = makeUser('PROFESOR', [null], [...PERMISOS_JEFE, 'calificaciones.leer.asignadas']);
const ALUMNO = makeUser('ALUMNO', [null], PERMISOS_JEFE);

function makeReq(u: AuthUserProfile, opts: { grupoId?: string; query?: Record<string, unknown> } = {}) {
  return {
    user: u,
    query: opts.query ?? {},
    body: {},
    params: { grupoId: opts.grupoId ?? GRP },
    headers: { 'user-agent': 'vitest' },
    ip: '::ffff:127.0.0.1',
  } as unknown as Request;
}

function makeRes() {
  const res = { status: vi.fn(), json: vi.fn(), send: vi.fn(), setHeader: vi.fn() };
  res.status.mockReturnValue(res);
  return res as unknown as Response & Record<'status' | 'json' | 'send' | 'setHeader', ReturnType<typeof vi.fn>>;
}

function rows(r: Array<Record<string, unknown>>) {
  return { rows: r, command: 'SELECT', rowCount: r.length, oid: 0, fields: [] };
}

function expectClientError(err: unknown, status: number) {
  expect(err).toBeInstanceOf(AppClientError);
  expect((err as AppClientError).statusCode).toBe(status);
}

const grupoRow = (over: Record<string, unknown> = {}) =>
  rows([
    {
      grupo_id: GRP,
      clave_grupo: 'G-601A',
      estado: 'ABIERTO',
      cupo_maximo: 30,
      numero_parciales: 3,
      inscritos: 2,
      carrera_codigo: 'ISC',
      en_ambito: true,
      carrera_materia_id: 'cm-1',
      materia_codigo: 'CS-601',
      materia_nombre: 'Seguridad Informática',
      creditos: 5,
      semestre: 6,
      periodo_academico_id: 'pa-1',
      periodo_codigo: '2026-B',
      periodo_nombre: 'Agosto-Diciembre 2026',
      periodo_estado: 'ACTIVO',
      ...over,
    },
  ]);

const sesionesRows = rows([{ sesion_grupo_id: 's1', dia_semana: 1, hora_inicio: '07:00', hora_fin: '09:00', aula: 'A-101' }]);
const asignacionesRows = rows([
  {
    asignacion_profesor_grupo_id: 'apg-1',
    profesor_id: 'pr-1',
    numero_empleado: 'EMP-001',
    nombre_completo: 'Laura Gómez',
    asignado_en: '2026-08-01T00:00:00.000Z',
    asignado_por: 'Alejandro Martínez',
    revocado_en: null,
    revocado_por: null,
  },
]);

const inscritosRows = rows([
  { inscripcion_id: INS_1, matricula: '202201001', nombre_completo: 'Ana Ruiz', correo: 'a.ruiz@securecampus.edu', estado: 'INSCRITO', valor_final: '95.00', estado_final: 'CAPTURADA' },
  // Nombre malicioso: si llegara crudo al CSV, Excel lo ejecutaría como fórmula.
  { inscripcion_id: INS_2, matricula: '202201002', nombre_completo: "=HYPERLINK(\"http://evil\",\"x\")", correo: 'b@securecampus.edu', estado: 'INSCRITO', valor_final: null, estado_final: null },
  { inscripcion_id: INS_3, matricula: '202201003', nombre_completo: 'Zoe Baja', correo: 'z@securecampus.edu', estado: 'CANCELADA', valor_final: null, estado_final: 'PENDIENTE' },
]);

const parcialesRows = rows([
  { inscripcion_id: INS_1, numero_parcial: 1, valor_calificacion: '90.00' },
  { inscripcion_id: INS_1, numero_parcial: 2, valor_calificacion: '100.00' },
  // Parcial 4 capturado aunque el grupo hoy tenga 3: no se oculta.
  { inscripcion_id: INS_2, numero_parcial: 4, valor_calificacion: '70.50' },
]);

/** Secuencia completa de db.query para una descarga correcta (detalle ×3, inscritos, parciales, bitácora). */
function mockDescargaOk(auditoria: unknown = rows([])) {
  const spy = vi.spyOn(db, 'query');
  spy
    .mockResolvedValueOnce(grupoRow())
    .mockResolvedValueOnce(sesionesRows)
    .mockResolvedValueOnce(asignacionesRows)
    .mockResolvedValueOnce(inscritosRows)
    .mockResolvedValueOnce(parcialesRows);
  if (auditoria instanceof Error) spy.mockRejectedValueOnce(auditoria);
  else spy.mockResolvedValueOnce(auditoria as never);
  // Cualquier consulta extra no simulada falla: nunca se llega a la BD real.
  spy.mockRejectedValue(new Error('BD real no permitida en pruebas unitarias'));
  return spy;
}

function sqlDe(spy: ReturnType<typeof vi.spyOn>, i: number): string {
  return String((spy.mock.calls[i] as unknown[])[0]);
}
function paramsDe(spy: ReturnType<typeof vi.spyOn>, i: number): unknown[] {
  return (spy.mock.calls[i] as unknown[])[1] as unknown[];
}

describe('Lista de grupo descargable (CSV) — Jefe de Carrera', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Autenticación, rol y permisos', () => {
    it('1. La ruta ejecuta requireAuth como primer middleware (401 sin sesión)', () => {
      expect(routeHandlers()[0]).toBe(requireAuth);
    });

    it('2. ADMINISTRADOR, PROFESOR y ALUMNO reciben 403 por rol aunque tengan los permisos, sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const u of [ADMIN, PROFESOR, ALUMNO]) {
        expectClientError(await runAfterAuth(makeReq(u), makeRes()), 403);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('3. Un jefe SIN calificaciones.leer.carrera recibe 403 sin tocar la BD (el permiso nuevo es obligatorio)', async () => {
      const spy = vi.spyOn(db, 'query');
      expectClientError(await runAfterAuth(makeReq(JEFE_SIN_CALIF), makeRes()), 403);
      expect(spy).not.toHaveBeenCalled();
    });

    it('4. Con calificaciones.leer.carrera pero sin grupos.leer también es 403 (se exigen ambos)', async () => {
      const spy = vi.spyOn(db, 'query');
      const soloCalif = makeUser('JEFE_CARRERA', [CAR_ISC], ['calificaciones.leer.carrera']);
      expectClientError(await runAfterAuth(makeReq(soloCalif), makeRes()), 403);
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('Validación de entrada', () => {
    it('5. grupoId que no es UUID: 400 sin tocar la BD', async () => {
      const spy = vi.spyOn(db, 'query');
      for (const bad of ['abc', "1' OR '1'='1", '../../etc/passwd']) {
        expectClientError(await runAfterAuth(makeReq(JEFE_ISC, { grupoId: bad }), makeRes()), 400);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it('6. Parámetros extra (p. ej. ?carreraId=) se rechazan con 400: el ámbito no se toma del cliente', async () => {
      const spy = vi.spyOn(db, 'query');
      const err = await runAfterAuth(makeReq(JEFE_ISC, { query: { carreraId: CAR_IGE } }), makeRes());
      expectClientError(err, 400);
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('Ámbito por carrera (IDOR/BOLA) y auditoría de intentos', () => {
    it('7. Grupo de otra carrera: 403, NO se leen alumnos ni calificaciones y se audita como DENEGADO', async () => {
      const spy = vi.spyOn(db, 'query');
      spy.mockResolvedValueOnce(grupoRow({ en_ambito: false })).mockResolvedValueOnce(rows([]));
      spy.mockRejectedValue(new Error('BD real no permitida en pruebas unitarias'));
      const res = makeRes();

      expectClientError(await runAfterAuth(makeReq(JEFE_ISC), res), 403);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(paramsDe(spy, 0)).toEqual([[CAR_ISC], GRP]);
      expect(sqlDe(spy, 1)).toContain('INSERT INTO auditoria.bitacora');
      expect(paramsDe(spy, 1)).toEqual([USR_JEFE, ACCION_DESCARGA_LISTA, GRP, 'DENEGADO', '127.0.0.1', 'vitest', JSON.stringify({ motivo: 'fuera_de_ambito' })]);
      expect(res.send).not.toHaveBeenCalled();
    });

    it('8. Si la bitácora falla en un intento denegado, se conserva la respuesta 403 (no se convierte en 500)', async () => {
      const spy = vi.spyOn(db, 'query');
      spy.mockResolvedValueOnce(grupoRow({ en_ambito: false })).mockRejectedValueOnce(new Error('bitácora caída'));
      expectClientError(await runAfterAuth(makeReq(JEFE_ISC), makeRes()), 403);
    });

    it('9. Grupo inexistente: 404 sin auditar como intento de acceso', async () => {
      const spy = vi.spyOn(db, 'query');
      spy.mockResolvedValueOnce(rows([]));
      spy.mockRejectedValue(new Error('BD real no permitida en pruebas unitarias'));
      expectClientError(await runAfterAuth(makeReq(JEFE_ISC), makeRes()), 404);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('10. Jefe sin carrera asignada: 403 sin consultar datos académicos (solo queda el registro DENEGADO)', async () => {
      const spy = vi.spyOn(db, 'query').mockResolvedValue(rows([]));
      expectClientError(await runAfterAuth(makeReq(JEFE_SIN_CARRERA), makeRes()), 403);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(sqlDe(spy, 0)).toContain('INSERT INTO auditoria.bitacora');
    });

    it('11. Las carreras salen de la SESIÓN: un jefe con ISC e IGE consulta con ambas, nunca con datos del cliente', async () => {
      const spy = mockDescargaOk();
      await runAfterAuth(makeReq(JEFE_DOBLE), makeRes());
      expect(paramsDe(spy, 0)).toEqual([[CAR_ISC, CAR_IGE], GRP]);
      expect(paramsDe(spy, 3)).toEqual([GRP, [CAR_ISC, CAR_IGE]]);
    });
  });

  describe('Descarga correcta', () => {
    it('12. 200 con CSV, descarga como adjunto, nombre de archivo seguro y Cache-Control no-store', async () => {
      mockDescargaOk();
      const res = makeRes();
      expect(await runAfterAuth(makeReq(JEFE_ISC), res)).toBeUndefined();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
      expect(res.setHeader).toHaveBeenCalledWith('Content-Disposition', 'attachment; filename="lista_G-601A_2026-B.csv"');
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
      expect(res.send).toHaveBeenCalledTimes(1);
    });

    it('13. El CSV incluye datos del grupo, profesor titular, horario, alumnos, parciales y calificación final', async () => {
      mockDescargaOk();
      const res = makeRes();
      await runAfterAuth(makeReq(JEFE_ISC), res);
      const csv = String(res.send.mock.calls[0][0]);

      expect(csv.startsWith('﻿')).toBe(true);
      expect(csv).toContain('"Materia","CS-601 Seguridad Informática"');
      expect(csv).toContain('"Profesor titular","Laura Gómez (No. empleado EMP-001)"');
      expect(csv).toContain('"Horario","Lun 07:00-09:00 A-101"');
      expect(csv).toContain('"Generado por","Alejandro Martínez"');
      // 4 columnas de parciales: el grupo tiene 3 pero hay un parcial 4 capturado.
      expect(csv).toContain(
        '"#","Matrícula","Nombre","Correo","Estado inscripción","Parcial 1","Parcial 2","Parcial 3","Parcial 4","Calificación final","Estado calificación"'
      );
      expect(csv).toContain('"1","202201001","Ana Ruiz","a.ruiz@securecampus.edu","INSCRITO","90","100","","","95","CAPTURADA"');
      // Calificación final pendiente: vacía, nunca 0.
      expect(csv).toContain('"202201002"');
      expect(csv).toMatch(/"70\.5","","PENDIENTE"/);
      // La baja aparece al final con su estado.
      expect(csv).toContain('"3","202201003","Zoe Baja","z@securecampus.edu","CANCELADA","","","","","","PENDIENTE"');
      expect(csv.split('\r\n').length).toBeGreaterThan(15);
    });

    it('14. Inyección de fórmulas: el nombre "=HYPERLINK(...)" se escribe como texto (prefijo \')', async () => {
      mockDescargaOk();
      const res = makeRes();
      await runAfterAuth(makeReq(JEFE_ISC), res);
      const csv = String(res.send.mock.calls[0][0]);
      expect(csv).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`);
      expect(csv).not.toMatch(/(^|,)"=HYPERLINK/m);
    });

    it('15. Consultas de solo lectura y filtradas: alumnos por grupo Y carreras de la sesión; parciales solo capturados', async () => {
      const spy = mockDescargaOk();
      const tx = vi.spyOn(db, 'withUserTransaction');
      await runAfterAuth(makeReq(JEFE_ISC), makeRes());

      expect(sqlDe(spy, 3)).toMatch(/WHERE i\.grupo_id = \$1 AND i\.carrera_id = ANY\(\$2::uuid\[\]\)/);
      expect(paramsDe(spy, 3)).toEqual([GRP, [CAR_ISC]]);
      expect(sqlDe(spy, 4)).toContain("cp.estado = 'CAPTURADA'");
      expect(paramsDe(spy, 4)).toEqual([[INS_1, INS_2, INS_3]]);
      for (let i = 0; i < 5; i++) expect(sqlDe(spy, i).trim().toUpperCase().startsWith('SELECT')).toBe(true);
      expect(tx).not.toHaveBeenCalled();
    });

    it('16. La descarga se audita como EXITO solo con identificadores y conteo (sin nombres, correos ni calificaciones)', async () => {
      const spy = mockDescargaOk();
      await runAfterAuth(makeReq(JEFE_ISC), makeRes());
      expect(spy).toHaveBeenCalledTimes(6);
      expect(sqlDe(spy, 5)).toContain('INSERT INTO auditoria.bitacora');
      const p = paramsDe(spy, 5);
      expect(p).toEqual([USR_JEFE, ACCION_DESCARGA_LISTA, GRP, 'EXITO', '127.0.0.1', 'vitest', JSON.stringify({ formato: 'csv', alumnos: 3 })]);
      const serializado = JSON.stringify(p);
      for (const dato of ['Ana Ruiz', 'securecampus.edu', '95', 'Laura']) expect(serializado).not.toContain(dato);
    });

    it('17. Falla cerrada: si no se puede auditar la descarga, NO se entrega el archivo', async () => {
      mockDescargaOk(new Error('bitácora caída'));
      const res = makeRes();
      const err = await runAfterAuth(makeReq(JEFE_ISC), res);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(AppClientError);
      expect(res.send).not.toHaveBeenCalled();
    });

    it('18. Grupo sin alumnos: CSV válido con aviso y sin consulta de parciales', async () => {
      const spy = vi.spyOn(db, 'query');
      spy
        .mockResolvedValueOnce(grupoRow({ inscritos: 0 }))
        .mockResolvedValueOnce(rows([]))
        .mockResolvedValueOnce(rows([]))
        .mockResolvedValueOnce(rows([]))
        .mockResolvedValueOnce(rows([]));
      spy.mockRejectedValue(new Error('BD real no permitida en pruebas unitarias'));
      const res = makeRes();
      expect(await runAfterAuth(makeReq(JEFE_ISC), res)).toBeUndefined();
      const csv = String(res.send.mock.calls[0][0]);
      expect(csv).toContain('"Sin alumnos inscritos"');
      expect(csv).toContain('"Profesor titular","Sin profesor titular asignado"');
      expect(spy).toHaveBeenCalledTimes(5);
      expect(sqlDe(spy, 4)).toContain('INSERT INTO auditoria.bitacora');
    });
  });

  describe('Utilidades de exportación', () => {
    it('19. celdaCsv neutraliza = + - @ TAB y CR al inicio, duplica comillas y deja intactos los valores normales', () => {
      expect(celdaCsv('=1+1')).toBe(`"'=1+1"`);
      expect(celdaCsv('+52 618')).toBe(`"'+52 618"`);
      expect(celdaCsv('-cmd')).toBe(`"'-cmd"`);
      expect(celdaCsv('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
      expect(celdaCsv('\t=1')).toBe(`"'\t=1"`);
      expect(celdaCsv('\r=1')).toBe(`"'\r=1"`);
      expect(celdaCsv('Dijo "hola", adiós')).toBe('"Dijo ""hola"", adiós"');
      expect(celdaCsv(95)).toBe('"95"');
      expect(celdaCsv(null)).toBe('""');
      expect(celdaCsv('Ana Ruiz')).toBe('"Ana Ruiz"');
    });

    it('20. nombreArchivoLista no permite inyectar cabeceras ni rutas', () => {
      const lista = (clave: string, periodo: string) =>
        ({ grupo: { claveGrupo: clave, periodo: { codigo: periodo } } }) as never;
      expect(nombreArchivoLista(lista('G-601A', '2026-B'))).toBe('lista_G-601A_2026-B.csv');
      const raro = nombreArchivoLista(lista('../"x\r\nSet-Cookie: a=b', '2026/B'));
      expect(raro).toMatch(/^lista_[A-Za-z0-9_-]+_[A-Za-z0-9_-]+\.csv$/);
      for (const peligroso of ['"', '\r', '\n', '/', '..', ':']) expect(raro).not.toContain(peligroso);
      expect(nombreArchivoLista(lista('###', '***'))).toBe('lista_grupo_grupo.csv');
    });
  });
});
