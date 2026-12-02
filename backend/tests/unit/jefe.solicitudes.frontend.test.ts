import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import {
  getJefeSolicitudes,
  getJefeSolicitud,
  resolverJefeSolicitud,
} from '../../../src/services/academicClient.js';
import { AuthApiError } from '../../../src/services/authClient.js';
import {
  solicitudEstadoBadge,
  accionesSolicitud,
  MOTIVO_RECHAZO_MIN,
  formatFechaHora,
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
  permisos: ['grupos.leer', 'solicitudes.resolver'],
};

const SOL_ID = '15151515-1515-4515-8515-151515151515';

function jsonResponse(status: number, body: unknown) {
  return { status, ok: status >= 200 && status < 300, json: async () => body } as unknown as Response;
}

function readSrc(rel: string) {
  return fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
}

describe('Fase 3 — Solicitudes del Jefe de Carrera (frontend)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUseAuth.mockReturnValue({ status: 'authenticated', user: JEFE_USER, refreshSession: vi.fn() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('Helpers de vista', () => {
    it('1. Acciones disponibles según el estado (los estados finales no ofrecen acciones)', () => {
      expect(accionesSolicitud('PENDIENTE')).toEqual(['EN_REVISION', 'APROBADA', 'RECHAZADA']);
      expect(accionesSolicitud('EN_REVISION')).toEqual(['APROBADA', 'RECHAZADA']);
      for (const finalEstado of ['APROBADA', 'RECHAZADA', 'CANCELADA'] as const) {
        expect(accionesSolicitud(finalEstado)).toEqual([]);
      }
    });

    it('2. Badges por estado, mínimo del motivo igual al servidor y fechas inválidas', () => {
      expect(solicitudEstadoBadge('PENDIENTE')).toBe('warning');
      expect(solicitudEstadoBadge('APROBADA')).toBe('success');
      expect(solicitudEstadoBadge('RECHAZADA')).toBe('danger');
      expect(MOTIVO_RECHAZO_MIN).toBe(10);
      expect(formatFechaHora(null)).toBe('—');
      expect(formatFechaHora('no-es-fecha')).toBe('—');
    });
  });

  describe('Cliente HTTP (academicClient)', () => {
    it('3. getJefeSolicitudes usa la cookie de sesión y codifica filtros; nunca envía carreraId', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, []));
      vi.stubGlobal('fetch', fetchSpy);

      await getJefeSolicitudes();
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/v1/jefe/solicitudes');
      expect(fetchSpy.mock.calls[0][1].credentials).toBe('include');

      await getJefeSolicitudes({ estado: 'PENDIENTE', tipo: 'A&carreraId=x' });
      const url = String(fetchSpy.mock.calls[1][0]);
      expect(url).toBe('/api/v1/jefe/solicitudes?estado=PENDIENTE&tipo=A%26carreraId%3Dx');
    });

    it('4. getJefeSolicitud codifica el ID (no permite cambiar la ruta)', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, {}));
      vi.stubGlobal('fetch', fetchSpy);
      await getJefeSolicitud('../perfil');
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/v1/jefe/solicitudes/..%2Fperfil');
    });

    it('5. resolverJefeSolicitud envía PATCH solo con { estado, notas } (nunca quién resuelve)', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, { estado: 'APROBADA' }));
      vi.stubGlobal('fetch', fetchSpy);

      await resolverJefeSolicitud(SOL_ID, 'APROBADA', '  Lista en ventanilla  ');
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe(`/api/v1/jefe/solicitudes/${SOL_ID}`);
      expect(init.method).toBe('PATCH');
      expect(init.credentials).toBe('include');
      expect(JSON.parse(init.body)).toEqual({ estado: 'APROBADA', notas: 'Lista en ventanilla' });

      await resolverJefeSolicitud(SOL_ID, 'EN_REVISION', '   ');
      expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toEqual({ estado: 'EN_REVISION' });
    });

    it('6. Un 409 (estado final) se propaga como AuthApiError con el mensaje del servidor', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          jsonResponse(409, { error: { message: 'La solicitud ya está APROBADA y no puede modificarse' } })
        )
      );
      const err = await resolverJefeSolicitud(SOL_ID, 'RECHAZADA', 'motivo suficiente').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AuthApiError);
      expect((err as AuthApiError).status).toBe(409);
      expect((err as AuthApiError).message).toContain('no puede modificarse');
    });
  });

  describe('Página y navegación', () => {
    it('7. La página renderiza encabezado, filtros y estado de carga inicial', async () => {
      const { JefeSolicitudesView } = await import('../../../src/pages/jefe_carrera/Solicitudes.js');
      const html = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(JefeSolicitudesView)));
      expect(html).toContain('jefe-solicitudes');
      expect(html).toContain('Solicitudes académicas');
      for (const f of ['Pendientes', 'En revisión', 'Aprobadas', 'Rechazadas']) {
        expect(html).toContain(f);
      }
    });

    it('8. La página no usa mocks, alert() ni HTML crudo para el texto del alumno (XSS)', () => {
      const src = readSrc('src/pages/jefe_carrera/Solicitudes.tsx');
      expect(src).not.toContain('mockData');
      expect(src).not.toContain('dangerouslySetInnerHTML');
      expect(src).not.toMatch(/alert\(/);
      expect(src).not.toMatch(/localStorage|sessionStorage/);
    });

    it('9. Ruta /jefe_carrera/solicitudes protegida por rol JEFE_CARRERA y presente en el menú', () => {
      const app = readSrc('src/App.tsx');
      const jefeBlock = app.slice(app.indexOf("allowedRoles={['JEFE_CARRERA'"), app.indexOf('Módulo Administrador'));
      expect(jefeBlock).toContain('<Route path="solicitudes" element={<JefeSolicitudesView />} />');
      const layout = readSrc('src/layouts/DashboardLayout.tsx');
      expect(layout).toContain("to: '/jefe_carrera/solicitudes'");
    });
  });
});
