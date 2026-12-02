import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import {
  getJefeGrupos,
  getJefeResumen,
  updateJefeTelefono,
} from '../../../src/services/academicClient.js';
import { AuthApiError } from '../../../src/services/authClient.js';
import {
  grupoEstadoBadge,
  formatHorarios,
  formatAulas,
  ocupacionPct,
  getInitials,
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
  carreraCodigo: 'ISC',
  carreraNombre: 'Ingeniería en Sistemas Computacionales',
  roles: [{ rolId: 'r', codigo: 'JEFE_CARRERA', carreraId: 'c-isc' }],
  permisos: ['grupos.leer', 'perfil.leer.propio', 'perfil.actualizar.propio', 'solicitudes.resolver'],
};

function jsonResponse(status: number, body: unknown) {
  return { status, ok: status >= 200 && status < 300, json: async () => body } as unknown as Response;
}

describe('Portal Jefe de Carrera — frontend (Fase 2)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUseAuth.mockReturnValue({ status: 'authenticated', user: JEFE_USER, refreshSession: vi.fn() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('Helpers de vista', () => {
    it('1. Formatea horarios, aulas y casos sin asignar', () => {
      const h = [
        { diaSemana: 1, horaInicio: '07:00', horaFin: '09:00', aula: 'Lab Redes 3' },
        { diaSemana: 3, horaInicio: '07:00', horaFin: '09:00', aula: 'Lab Redes 3' },
      ];
      expect(formatHorarios(h)).toBe('Lun 07:00-09:00 · Mié 07:00-09:00');
      expect(formatAulas(h)).toBe('Lab Redes 3');
      expect(formatHorarios([])).toBe('Horario por asignar');
      expect(formatAulas([{ diaSemana: 2, horaInicio: '09:00', horaFin: '11:00', aula: null }])).toBe('Aula por asignar');
    });

    it('2. Ocupación, badges de estado e iniciales', () => {
      expect(ocupacionPct(15, 30)).toBe(50);
      expect(ocupacionPct(40, 30)).toBe(100);
      expect(ocupacionPct(5, null)).toBeNull();
      expect(grupoEstadoBadge('ABIERTO')).toBe('success');
      expect(grupoEstadoBadge('CANCELADO')).toBe('danger');
      expect(grupoEstadoBadge('CERRADO')).toBe('inactive');
      expect(getInitials('Alejandro Martínez')).toBe('AM');
      expect(getInitials('')).toBe('JC');
    });
  });

  describe('Cliente HTTP (academicClient)', () => {
    it('3. getJefeGrupos usa cookie de sesión, codifica el periodo y nunca envía carreraId', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, { periodo: null, grupos: [] }));
      vi.stubGlobal('fetch', fetchSpy);

      await getJefeGrupos('a b&carreraId=x');
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe('/api/v1/jefe/grupos?periodoId=a%20b%26carreraId%3Dx');
      expect(init.credentials).toBe('include');
      expect(init.method).toBe('GET');

      await getJefeGrupos();
      expect(fetchSpy.mock.calls[1][0]).toBe('/api/v1/jefe/grupos');
    });

    it('4. Un 403 del servidor se propaga como AuthApiError con su mensaje', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(jsonResponse(403, { error: { message: 'Acceso denegado: rol insuficiente' } }))
      );
      const err = await getJefeResumen().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AuthApiError);
      expect((err as AuthApiError).status).toBe(403);
      expect((err as AuthApiError).message).toBe('Acceso denegado: rol insuficiente');
    });

    it('5. updateJefeTelefono envía PATCH solo con { telefono }', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, { telefono: '6181234567' }));
      vi.stubGlobal('fetch', fetchSpy);
      await updateJefeTelefono('6181234567');
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe('/api/v1/jefe/perfil');
      expect(init.method).toBe('PATCH');
      expect(init.credentials).toBe('include');
      expect(JSON.parse(init.body)).toEqual({ telefono: '6181234567' });
    });
  });

  describe('Páginas', () => {
    it('6. Dashboard muestra estado de carga y luego la identidad real de la sesión', async () => {
      const { JefeDashboard } = await import('../../../src/pages/jefe_carrera/Dashboard.js');

      mockUseAuth.mockReturnValueOnce({ status: 'loading', user: null, refreshSession: vi.fn() });
      const loading = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(JefeDashboard)));
      expect(loading).toContain('jefe-dashboard-loading');

      const html = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(JefeDashboard)));
      expect(html).toContain('Alejandro Martínez');
      expect(html).toContain('Ingeniería en Sistemas Computacionales');
      expect(html).toContain('Matrícula Activa');
      expect(html).toContain('Solicitudes Pendientes');
    });

    it('7. Perfil muestra solo permisos reales de la sesión y teléfono como único dato editable', async () => {
      const { JefeProfileView } = await import('../../../src/pages/jefe_carrera/Perfil.js');
      const html = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(JefeProfileView)));
      expect(html).toContain('Alejandro Martínez');
      expect(html).toContain('solicitudes.resolver');
      expect(html).toContain('Actualizar teléfono');
      expect(html).not.toContain('profesores.crear'); // no está en la sesión de prueba
    });

    it('8. Dashboard y Perfil no usan mocks ni muestran afirmaciones falsas (OIDC, CCT, sobrecupos, actas)', () => {
      for (const file of ['Dashboard.tsx', 'Perfil.tsx']) {
        const src = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/jefe_carrera', file), 'utf-8');
        expect(src).not.toContain('mockData');
        expect(src).not.toMatch(/mockJefe|mockStaff|mockCurricular|mockStudent/);
        expect(src).not.toMatch(/OIDC|CCT|sobrecupo|Acta de Nombramiento|AUDIT_STAMP|eficiencia/i);
        expect(src).not.toMatch(/alert\(/);
      }
      const mock = fs.readFileSync(path.resolve(process.cwd(), 'src/services/mockData.ts'), 'utf-8');
      expect(mock).not.toContain('mockJefeCareerProfile');
    });
  });
});
