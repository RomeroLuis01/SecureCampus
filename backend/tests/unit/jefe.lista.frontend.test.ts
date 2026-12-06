import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { descargarJefeListaGrupo, PERMISO_LISTA_GRUPO } from '../../../src/services/academicClient.js';
import { AuthApiError } from '../../../src/services/authClient.js';
import { puedeDescargarLista, guardarArchivo } from '../../../src/pages/jefe_carrera/jefeViewHelpers.js';

/** Lista de grupo descargable (CSV) — cliente y vista del Jefe de Carrera. */

const GRUPO_ID = '41414141-4141-4141-8141-414141414141';

function csvResponse(disposition: string | null, contenido = '﻿"Lista de grupo"\r\n') {
  const headers = new Headers({ 'Content-Type': 'text/csv; charset=utf-8' });
  if (disposition !== null) headers.set('Content-Disposition', disposition);
  return {
    status: 200,
    ok: true,
    headers,
    blob: async () => new Blob([contenido], { type: 'text/csv' }),
    json: async () => {
      throw new Error('no es JSON');
    },
  } as unknown as Response;
}

function jsonResponse(status: number, body: unknown) {
  return { status, ok: status >= 200 && status < 300, headers: new Headers(), json: async () => body } as unknown as Response;
}

function readSrc(rel: string) {
  return fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
}

describe('Lista de grupo descargable — frontend del Jefe de Carrera', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('1. El botón solo se ofrece con grupos.leer Y calificaciones.leer.carrera (la UI no sustituye al servidor)', () => {
    expect(PERMISO_LISTA_GRUPO).toBe('calificaciones.leer.carrera');
    expect(puedeDescargarLista(['grupos.leer', 'calificaciones.leer.carrera'])).toBe(true);
    expect(puedeDescargarLista(['grupos.leer'])).toBe(false);
    expect(puedeDescargarLista(['calificaciones.leer.carrera'])).toBe(false);
    expect(puedeDescargarLista(['grupos.leer', 'calificaciones.leer.asignadas'])).toBe(false);
    expect(puedeDescargarLista(undefined)).toBe(false);
    expect(puedeDescargarLista(null)).toBe(false);
  });

  it('2. La descarga es un GET con la cookie de sesión al endpoint del grupo, sin carreraId ni otros parámetros', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(csvResponse('attachment; filename="lista_G-601A_2026-B.csv"'));
    vi.stubGlobal('fetch', fetchSpy);

    const { blob, nombreArchivo } = await descargarJefeListaGrupo(GRUPO_ID);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(`/api/v1/jefe/grupos/${GRUPO_ID}/lista`);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('include');
    expect(init.body).toBeUndefined();
    expect(nombreArchivo).toBe('lista_G-601A_2026-B.csv');
    expect(await blob.text()).toContain('Lista de grupo');
  });

  it('3. El ID del grupo se codifica: no permite cambiar la ruta (path traversal)', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(csvResponse('attachment; filename="x.csv"'));
    vi.stubGlobal('fetch', fetchSpy);
    await descargarJefeListaGrupo('../../alumnos');
    expect(fetchSpy.mock.calls[0][0]).toBe('/api/v1/jefe/grupos/..%2F..%2Falumnos/lista');
  });

  it('4. Un nombre de archivo inseguro en la cabecera se ignora y se usa uno fijo', async () => {
    // (Los saltos de línea ya los rechaza la propia clase Headers, por eso no se prueban aquí.)
    for (const disp of ['attachment; filename="../../evil.exe"', 'attachment; filename="a b<script>.csv"', null]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(csvResponse(disp)));
      const { nombreArchivo } = await descargarJefeListaGrupo(GRUPO_ID);
      expect(nombreArchivo).toBe('lista_grupo.csv');
    }
  });

  it('5. 403 (grupo de otra carrera) y 401 (sin sesión) llegan como AuthApiError con su código', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(403, { error: { message: 'Acceso denegado: el grupo no pertenece a su carrera' } }))
    );
    const e403 = await descargarJefeListaGrupo(GRUPO_ID).catch((e: unknown) => e);
    expect(e403).toBeInstanceOf(AuthApiError);
    expect((e403 as AuthApiError).status).toBe(403);
    expect((e403 as AuthApiError).message).toContain('no pertenece a su carrera');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(401, {})));
    const e401 = await descargarJefeListaGrupo(GRUPO_ID).catch((e: unknown) => e);
    expect((e401 as AuthApiError).status).toBe(401);
  });

  it('6. guardarArchivo descarga con el nombre indicado y libera la URL temporal', async () => {
    const click = vi.fn();
    const remove = vi.fn();
    const enlace = { click, remove, href: '', download: '', rel: '' };
    const appendChild = vi.fn();
    vi.stubGlobal('document', { createElement: vi.fn(() => enlace), body: { appendChild } });
    const createObjectURL = vi.fn(() => 'blob:local/1');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.useFakeTimers();

    guardarArchivo(new Blob(['x']), 'lista_G-601A_2026-B.csv');
    expect(enlace.href).toBe('blob:local/1');
    expect(enlace.download).toBe('lista_G-601A_2026-B.csv');
    expect(click).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:local/1');
    vi.useRealTimers();
  });

  it('7. Oferta curricular ofrece la descarga en la tabla y en "Gestionar", condicionada al permiso, sin almacenamiento del navegador', () => {
    const src = readSrc('src/pages/jefe_carrera/OfertaCurricular.tsx');
    expect(src).toContain('descargarJefeListaGrupo');
    expect(src).toContain('puedeDescargarLista(user?.permisos)');
    expect(src.match(/\{puedeLista && \(/g)?.length).toBe(2);
    expect(src).toContain('Descargar lista del grupo');
    expect(src).toContain('jefe-grupo-descargar-lista');
    expect(src).not.toMatch(/localStorage|sessionStorage|dangerouslySetInnerHTML|alert\(/);
  });
});
