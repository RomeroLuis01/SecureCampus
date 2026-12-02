import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import {
  getJefeAlumnos,
  getJefeAlumno,
  getJefeInscripcionesGrupo,
  inscribirJefeAlumno,
  retirarJefeInscripcion,
} from '../../../src/services/academicClient.js';
import { AuthApiError } from '../../../src/services/authClient.js';
import {
  inscripcionEstadoBadge,
  alumnoEstadoBadge,
  puedeRetirarse,
} from '../../../src/pages/jefe_carrera/jefeViewHelpers.js';

const mockUseAuth = vi.fn();

vi.mock('../../../src/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

const JEFE_USER = {
  usuarioId: 'u-jefe',
  personaId: 'p-jefe',
  nombreCompleto: 'Alejandro Martínez',
  correo: 'a.martinez@securecampus.edu',
  estado: 'ACTIVO',
  roles: [{ rolId: 'r', codigo: 'JEFE_CARRERA', carreraId: 'c-isc' }],
  permisos: ['grupos.leer', 'inscripciones.crear', 'inscripciones.eliminar'],
};

const GRUPO_ID = '41414141-4141-4141-8141-414141414141';
const ALUMNO_ID = '71717171-7171-4171-8171-717171717171';
const INS_ID = '81818181-8181-4181-8181-818181818181';

function jsonResponse(status: number, body: unknown) {
  return { status, ok: status >= 200 && status < 300, json: async () => body } as unknown as Response;
}

function readSrc(rel: string) {
  return fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
}

describe('Fase 5 — Alumnos e inscripciones del Jefe de Carrera (frontend)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUseAuth.mockReturnValue({ status: 'authenticated', user: JEFE_USER, refreshSession: vi.fn() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('Helpers de vista', () => {
    it('1. Solo una inscripción INSCRITO ofrece "Retirar" (COMPLETADA y CANCELADA son finales)', () => {
      expect(puedeRetirarse('INSCRITO')).toBe(true);
      expect(puedeRetirarse('COMPLETADA')).toBe(false);
      expect(puedeRetirarse('CANCELADA')).toBe(false);
    });

    it('2. Colores por estado de inscripción y de alumno', () => {
      expect(inscripcionEstadoBadge('INSCRITO')).toBe('success');
      expect(inscripcionEstadoBadge('CANCELADA')).toBe('inactive');
      expect(alumnoEstadoBadge('ACTIVO')).toBe('success');
      expect(alumnoEstadoBadge('BAJA')).toBe('danger');
      expect(alumnoEstadoBadge('INACTIVO')).toBe('inactive');
    });
  });

  describe('Cliente HTTP (academicClient)', () => {
    it('3. Lista de alumnos: cookie de sesión, filtros codificados y nunca carreraId', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, []));
      vi.stubGlobal('fetch', fetchSpy);

      await getJefeAlumnos();
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/v1/jefe/alumnos');
      expect(fetchSpy.mock.calls[0][1].credentials).toBe('include');

      await getJefeAlumnos({ q: '  a&carreraId=x ', estado: 'ACTIVO' });
      expect(fetchSpy.mock.calls[1][0]).toBe('/api/v1/jefe/alumnos?q=a%26carreraId%3Dx&estado=ACTIVO');
    });

    it('4. Detalle de alumno e inscritos de grupo codifican el ID (no permiten cambiar la ruta)', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, {}));
      vi.stubGlobal('fetch', fetchSpy);
      await getJefeAlumno('../perfil');
      await getJefeInscripcionesGrupo('../../grupos');
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/v1/jefe/alumnos/..%2Fperfil');
      expect(fetchSpy.mock.calls[1][0]).toBe('/api/v1/jefe/grupos/..%2F..%2Fgrupos/inscripciones');
    });

    it('5. Inscribir envía POST solo con { alumnoId }; retirar es DELETE sin cuerpo', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(201, {}));
      vi.stubGlobal('fetch', fetchSpy);

      await inscribirJefeAlumno(GRUPO_ID, ALUMNO_ID);
      let [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe(`/api/v1/jefe/grupos/${GRUPO_ID}/inscripciones`);
      expect(init.method).toBe('POST');
      expect(init.credentials).toBe('include');
      expect(JSON.parse(init.body)).toEqual({ alumnoId: ALUMNO_ID });

      await retirarJefeInscripcion(GRUPO_ID, INS_ID);
      [url, init] = fetchSpy.mock.calls[1];
      expect(url).toBe(`/api/v1/jefe/grupos/${GRUPO_ID}/inscripciones/${INS_ID}`);
      expect(init.method).toBe('DELETE');
      expect(init.body).toBeUndefined();
    });

    it('6. Un 409 (choque de horario / duplicidad) llega como AuthApiError con el mensaje real', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          jsonResponse(409, { error: { message: 'Choque de horario: el alumno ya cursa G-603A el Mar 09:00-11:00' } })
        )
      );
      const err = await inscribirJefeAlumno(GRUPO_ID, ALUMNO_ID).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AuthApiError);
      expect((err as AuthApiError).status).toBe(409);
      expect((err as AuthApiError).message).toContain('Choque de horario');
    });
  });

  describe('Páginas y navegación', () => {
    it('7. La página renderiza encabezado, filtros, búsqueda y estado de carga inicial', async () => {
      const { JefeAlumnosView } = await import('../../../src/pages/jefe_carrera/Alumnos.js');
      const html = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(JefeAlumnosView)));
      expect(html).toContain('jefe-alumnos');
      expect(html).toContain('Alumnos e inscripciones');
      for (const f of ['Activos', 'Inactivos', 'Egresados', 'Buscar']) expect(html).toContain(f);
    });

    it('8. Las páginas no usan mocks, alert(), HTML crudo ni almacenamiento del navegador', () => {
      for (const file of ['src/pages/jefe_carrera/Alumnos.tsx', 'src/pages/jefe_carrera/OfertaCurricular.tsx']) {
        const src = readSrc(file);
        expect(src, file).not.toContain('mockData');
        expect(src, file).not.toContain('dangerouslySetInnerHTML');
        expect(src, file).not.toMatch(/alert\(/);
        expect(src, file).not.toMatch(/localStorage|sessionStorage/);
      }
    });

    it('9. Ruta /jefe_carrera/alumnos protegida por rol JEFE_CARRERA y presente en el menú', () => {
      const app = readSrc('src/App.tsx');
      const jefeBlock = app.slice(app.indexOf("allowedRoles={['JEFE_CARRERA'"), app.indexOf('Módulo Administrador'));
      expect(jefeBlock).toContain('<Route path="alumnos" element={<JefeAlumnosView />} />');
      const layout = readSrc('src/layouts/DashboardLayout.tsx');
      expect(layout).toContain("to: '/jefe_carrera/alumnos'");
    });

    it('10. Oferta curricular muestra los inscritos del grupo en modo consulta (sin inscribir ahí)', () => {
      const src = readSrc('src/pages/jefe_carrera/OfertaCurricular.tsx');
      expect(src).toContain('getJefeInscripcionesGrupo');
      expect(src).not.toContain('inscribirJefeAlumno');
      expect(src).not.toContain('retirarJefeInscripcion');
    });
  });
});
