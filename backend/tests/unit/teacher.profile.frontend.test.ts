import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import {
  getTeacherProfile,
  updateTeacherProfile,
  type TeacherProfileResponse,
} from '../../../src/services/academicClient.js';
import { AuthApiError } from '../../../src/services/authClient.js';
import {
  validateTeacherPhoneInput,
  deduplicateTeacherCareers,
  getTeacherInitials,
  executeTeacherPhoneUpdate,
} from '../../../src/pages/profesor/teacherViewHelpers.js';

const mockUseAuth = vi.fn();

vi.mock('../../../src/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

const sampleProfile: TeacherProfileResponse = {
  nombreCompleto: 'Antonio Méndez Ramírez',
  correo: 'a.mendez@securecampus.edu',
  telefono: '+52 55 5729 6000',
  numeroEmpleado: 'DOC-8821',
  estado: 'ACTIVO',
  carreras: [
    {
      carreraId: '11111111-1111-4111-8111-111111111111',
      codigo: 'ISC',
      nombre: 'Ingeniería en Sistemas Computacionales',
      fechaInicio: '2024-02-01',
    },
    {
      carreraId: '22222222-2222-4222-8222-222222222222',
      codigo: 'ICIB',
      nombre: 'Ingeniería en Ciberseguridad',
      fechaInicio: '2025-08-15',
    },
  ],
};

describe('Teacher Profile Frontend Integration (Etapa 7 - Unit & SSR Tests)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mockUseAuth.mockReturnValue({
      status: 'authenticated',
      user: {
        usuarioId: '55555555-5555-4555-8555-555555555555',
        personaId: '66666666-6666-4666-8666-666666666666',
        nombreCompleto: 'Antonio Méndez Ramírez',
        correo: 'a.mendez@securecampus.edu',
        estado: 'ACTIVO',
        numeroEmpleado: 'DOC-8821',
        roles: [{ rolId: 'r-prof', codigo: 'PROFESOR', carreraId: null }],
        permisos: ['perfil.leer.propio', 'perfil.actualizar.propio'],
      },
      refreshSession: vi.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // =========================================================================
  // 1. Pruebas unitarias de academicClient.ts
  // =========================================================================
  describe('academicClient - Teacher Profile Endpoints (Unit)', () => {
    it('1. getTeacherProfile consulta GET /api/v1/profesor/perfil con credentials: include', async () => {
      const fetchSpy = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => sampleProfile,
      });
      vi.stubGlobal('fetch', fetchSpy);

      const res = await getTeacherProfile();

      expect(res).toEqual(sampleProfile);
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/profesor/perfil',
        expect.objectContaining({
          method: 'GET',
          credentials: 'include',
        })
      );
    });

    it('2. updateTeacherProfile envía PATCH con únicamente { telefono }, credentials: include y mecanismo CSRF existente', async () => {
      const updatedProfile: TeacherProfileResponse = {
        ...sampleProfile,
        telefono: '5599887766',
      };

      // Simula runtime no-navegador con window.location.origin (mismo patrón CSRF Origin que authClient.ts)
      vi.stubGlobal('window', {
        location: { origin: 'http://localhost:5173' },
      });

      const fetchSpy = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => updatedProfile,
      });
      vi.stubGlobal('fetch', fetchSpy);

      // Aunque en tiempo de ejecución lleguen propiedades extra, solo se serializa telefono
      const untypedExtraPayload = {
        telefono: '5599887766',
        correo: 'otro@evil.edu',
        personaId: '00000000-0000-4000-8000-000000000000',
        numeroEmpleado: 'FAKE-999',
      } as unknown as { telefono: string };

      const res = await updateTeacherProfile(untypedExtraPayload);

      expect(res).toEqual(updatedProfile);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('/api/v1/profesor/perfil');
      expect(init.method).toBe('PATCH');
      expect(init.credentials).toBe('include');
      expect(init.headers).toEqual({
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
      });
      expect(JSON.parse(String(init.body))).toEqual({ telefono: '5599887766' });
    });

    it('3. En entorno navegador (window.document presente) no sobreescribe manualmente el header Origin', async () => {
      vi.stubGlobal('window', {
        document: {},
        location: { origin: 'http://localhost:5173' },
      });

      const fetchSpy = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => sampleProfile,
      });
      vi.stubGlobal('fetch', fetchSpy);

      await updateTeacherProfile({ telefono: '+52 55 1122 3344' });

      const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(init.headers).toEqual({
        'Content-Type': 'application/json',
      });
    });

    it.each([
      { status: 400, body: { error: { message: 'Teléfono inválido' } }, expectedMsg: 'Teléfono inválido' },
      { status: 401, body: { error: { message: 'No autenticado' } }, expectedMsg: 'Sesión requerida o expirada' },
      { status: 403, body: { error: { message: 'Perfil docente inactivo' } }, expectedMsg: 'Perfil docente inactivo' },
      { status: 404, body: { error: { message: 'No se encontró expediente de profesor' } }, expectedMsg: 'No se encontró expediente de profesor' },
      { status: 500, body: { error: { message: 'Error interno de base de datos' } }, expectedMsg: 'Error interno de base de datos' },
    ])(
      '4. getTeacherProfile y updateTeacherProfile manejan HTTP $status como AuthApiError',
      async ({ status, body, expectedMsg }) => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValueOnce({
            ok: false,
            status,
            json: async () => body,
          })
        );
        await expect(getTeacherProfile()).rejects.toMatchObject({
          name: 'AuthApiError',
          status,
          message: expectedMsg,
        });

        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValueOnce({
            ok: false,
            status,
            json: async () => body,
          })
        );
        await expect(updateTeacherProfile({ telefono: '5512345678' })).rejects.toMatchObject({
          name: 'AuthApiError',
          status,
          message: expectedMsg,
        });
      }
    );
  });

  // =========================================================================
  // 2. Pruebas unitarias de validación, helpers y flujo de actualización
  // =========================================================================
  describe('teacherViewHelpers - Validación de teléfono, carreras y transiciones (Unit)', () => {
    it('5. validateTeacherPhoneInput valida longitud (7..30) y caracteres admitidos por el backend', () => {
      expect(validateTeacherPhoneInput('')).toEqual({
        isValid: false,
        error: 'Ingrese un teléfono de contacto válido.',
      });
      expect(validateTeacherPhoneInput('   ')).toEqual({
        isValid: false,
        error: 'Ingrese un teléfono de contacto válido.',
      });
      expect(validateTeacherPhoneInput('123456')).toEqual({
        isValid: false,
        error: 'El teléfono debe tener al menos 7 caracteres.',
      });
      expect(validateTeacherPhoneInput('1'.repeat(31))).toEqual({
        isValid: false,
        error: 'El teléfono no puede exceder 30 caracteres.',
      });
      expect(validateTeacherPhoneInput('55-ABC-1234!')).toEqual({
        isValid: false,
        error: 'El teléfono solo puede contener dígitos, espacios, +, -, () y puntos.',
      });

      expect(validateTeacherPhoneInput('  +52 (55) 5729-6000.1  ')).toEqual({
        isValid: true,
        normalized: '+52 (55) 5729-6000.1',
      });
    });

    it('6. deduplicateTeacherCareers elimina duplicados conservando el orden y getTeacherInitials calcula iniciales', () => {
      const duplicated = [
        sampleProfile.carreras[0],
        sampleProfile.carreras[1],
        sampleProfile.carreras[0],
      ];
      expect(deduplicateTeacherCareers(duplicated)).toEqual(sampleProfile.carreras);
      expect(deduplicateTeacherCareers([])).toEqual([]);
      expect(getTeacherInitials('Antonio Méndez Ramírez')).toBe('AR');
      expect(getTeacherInitials('Docente')).toBe('DO');
    });

    it('7. executeTeacherPhoneUpdate rechaza entrada inválida sin invocar al backend y conserva teléfono previo', async () => {
      const persistSpy = vi.fn();

      const outcome = await executeTeacherPhoneUpdate(sampleProfile, 'abc', persistSpy);

      expect(persistSpy).not.toHaveBeenCalled();
      expect(outcome.ok).toBe(false);
      expect(outcome.profile).toBe(sampleProfile);
      expect(outcome.profile.telefono).toBe('+52 55 5729 6000');
      expect(outcome.editPhone).toBe('abc');
      expect(outcome.validationError).toBeTruthy();
      expect(outcome.saveSuccess).toBe(false);
    });

    it('8. executeTeacherPhoneUpdate actualiza el perfil únicamente tras confirmación exitosa del servidor', async () => {
      const serverProfile: TeacherProfileResponse = {
        ...sampleProfile,
        telefono: '+52 55 4444 5555',
      };
      const persistSpy = vi.fn().mockResolvedValueOnce(serverProfile);

      const outcome = await executeTeacherPhoneUpdate(
        sampleProfile,
        '  +52 55 4444 5555  ',
        persistSpy
      );

      expect(persistSpy).toHaveBeenCalledWith({ telefono: '+52 55 4444 5555' });
      expect(outcome.ok).toBe(true);
      expect(outcome.profile).toEqual(serverProfile);
      expect(outcome.editPhone).toBe('+52 55 4444 5555');
      expect(outcome.saveError).toBeNull();
      expect(outcome.saveSuccess).toBe(true);
    });

    it('9. executeTeacherPhoneUpdate conserva el teléfono anterior y el borrador editado ante error HTTP o de conexión', async () => {
      const persist401 = vi.fn().mockRejectedValueOnce(new AuthApiError('Sesión requerida o expirada', 401));
      const outcome401 = await executeTeacherPhoneUpdate(sampleProfile, '5599990000', persist401);

      expect(outcome401.ok).toBe(false);
      expect(outcome401.profile.telefono).toBe('+52 55 5729 6000');
      expect(outcome401.editPhone).toBe('5599990000');
      expect(outcome401.saveError).toEqual({ message: 'Sesión requerida o expirada', statusCode: 401 });
      expect(outcome401.saveSuccess).toBe(false);

      const persistNetwork = vi.fn().mockRejectedValueOnce(new Error('Failed to fetch'));
      const outcomeNet = await executeTeacherPhoneUpdate(sampleProfile, '5599990000', persistNetwork);

      expect(outcomeNet.ok).toBe(false);
      expect(outcomeNet.profile.telefono).toBe('+52 55 5729 6000');
      expect(outcomeNet.editPhone).toBe('5599990000');
      expect(outcomeNet.saveError).toEqual({ message: 'Failed to fetch' });
      expect(outcomeNet.saveSuccess).toBe(false);
    });
  });

  // =========================================================================
  // 3. Pruebas de renderizado SSR (react-dom/server) y verificación contractual de Perfil.tsx
  // =========================================================================
  describe('TeacherProfileView (Perfil.tsx) - Renderizado SSR y ausencia de mocks', () => {
    it('10. Renderiza estado de carga de sesión y estado de carga inicial del perfil', async () => {
      const { TeacherProfileView } = await import('../../../src/pages/profesor/Perfil.js');

      mockUseAuth.mockReturnValueOnce({
        status: 'loading',
        user: null,
        refreshSession: vi.fn(),
      });
      const authLoadingHtml = renderToStaticMarkup(
        React.createElement(MemoryRouter, null, React.createElement(TeacherProfileView))
      );
      expect(authLoadingHtml).toContain('teacher-profile-loading');
      expect(authLoadingHtml).toContain('Cargando sesión docente');

      const fetchingHtml = renderToStaticMarkup(
        React.createElement(MemoryRouter, null, React.createElement(TeacherProfileView))
      );
      expect(fetchingHtml).toContain('teacher-profile-fetching');
      expect(fetchingHtml).toContain('Consultando perfil institucional del profesor');
    });

    it('11. Renderiza datos reales del profesor, múltiples carreras sin duplicar y formulario exclusivo de teléfono', async () => {
      const { TeacherProfileView } = await import('../../../src/pages/profesor/Perfil.js');

      const profileWithDupCareer: TeacherProfileResponse = {
        ...sampleProfile,
        carreras: [
          sampleProfile.carreras[0],
          sampleProfile.carreras[1],
          sampleProfile.carreras[0],
        ],
      };

      const html = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(TeacherProfileView, {
            initialProfile: profileWithDupCareer,
            initialLoading: false,
          })
        )
      );

      expect(html).toContain('teacher-profile-loaded');
      expect(html).toContain('Antonio Méndez Ramírez');
      expect(html).toContain('a.mendez@securecampus.edu');
      expect(html).toContain('+52 55 5729 6000');
      expect(html).toContain('DOC-8821');
      expect(html).toContain('ACTIVO');
      expect(html).toContain('Ingeniería en Sistemas Computacionales');
      expect(html).toContain('Ingeniería en Ciberseguridad');
      expect(html).toContain('2 vigente(s)');
      expect(html).toContain('Solo lectura');
      expect(html).toContain('name="telefono"');
      expect(html).toContain('maxLength="30"');
      expect(html).toContain('Guardar Teléfono');

      // Verificar ausencia total de campos simulados en HTML renderizado
      for (const forbiddenTerm of ['RFC', 'Cédula', 'DGP', 'CURP', 'Cubículo', 'CISSP', 'SNII', 'CINVESTAV', 'OIDC']) {
        expect(html).not.toContain(forbiddenTerm);
      }
    });

    it('12. Renderiza correctamente perfil sin teléfono registrado y sin carreras vigentes', async () => {
      const { TeacherProfileView } = await import('../../../src/pages/profesor/Perfil.js');

      const profileEmptyContactAndCareers: TeacherProfileResponse = {
        ...sampleProfile,
        telefono: null,
        carreras: [],
      };

      const html = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(TeacherProfileView, {
            initialProfile: profileEmptyContactAndCareers,
            initialLoading: false,
          })
        )
      );

      expect(html).toContain('Teléfono no registrado');
      expect(html).toContain('teacher-no-careers');
      expect(html).toContain('0 vigente(s)');
    });

    it('13. Renderiza estados de error diferenciados para 401 (sesión expirada), 403, 404 y 500 con opción Reintentar', async () => {
      const { TeacherProfileView } = await import('../../../src/pages/profesor/Perfil.js');

      const html401 = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(TeacherProfileView, {
            initialError: { message: 'Sesión requerida o expirada', statusCode: 401 },
            initialLoading: false,
          })
        )
      );
      expect(html401).toContain('teacher-profile-error');
      expect(html401).toContain('Sesión expirada o no autenticada');
      expect(html401).toContain('Reintentar');
      expect(html401).toContain('Iniciar Sesión');

      const html403 = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(TeacherProfileView, {
            initialError: { message: 'Perfil docente inactivo', statusCode: 403 },
            initialLoading: false,
          })
        )
      );
      expect(html403).toContain('Acceso no autorizado');
      expect(html403).toContain('Reintentar');
      expect(html403).not.toContain('Iniciar Sesión');

      const html404 = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(TeacherProfileView, {
            initialError: { message: 'Expediente no encontrado', statusCode: 404 },
            initialLoading: false,
          })
        )
      );
      expect(html404).toContain('Perfil docente no encontrado');

      const html500 = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(TeacherProfileView, {
            initialError: { message: 'Error interno', statusCode: 500 },
            initialLoading: false,
          })
        )
      );
      expect(html500).toContain('No fue posible completar la operación');
      expect(html500).toContain('Reintentar');
    });

    it('14. Perfil.tsx no importa mockData, no contiene campos simulados y bloquea controles durante actualización', () => {
      const source = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/profesor/Perfil.tsx'),
        'utf-8'
      );

      for (const forbidden of [
        'mockData',
        'mockStaffTeachers',
        'mockTeacherGroups',
        'RFC',
        'Cédula',
        'CURP',
        'Cubículo',
        'horasSemanales',
        'CISSP',
        'SNII',
        'Descargar Ficha Curricular',
        'alert(',
        'localStorage',
        'sessionStorage',
      ]) {
        expect(source).not.toContain(forbidden);
      }

      expect(source).toContain('getTeacherProfile');
      expect(source).toContain('updateTeacherProfile');
      expect(source).toContain('disabled={isSavingPhone}');
      expect(source).toContain('savingPhoneRef.current');
      expect(source).not.toContain('editEmail');
      expect(source).not.toContain('editCubiculo');
    });
  });
});
