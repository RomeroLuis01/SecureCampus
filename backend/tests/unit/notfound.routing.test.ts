import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import type { AuthUser } from '../../../src/services/authClient.js';

const mockUseAuth = vi.fn();

vi.mock('../../../src/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
  useAuth: () => mockUseAuth(),
}));

function makeUser(roles: Array<'ADMINISTRADOR' | 'JEFE_CARRERA' | 'PROFESOR' | 'ALUMNO'>): AuthUser {
  return {
    usuarioId: '11111111-1111-4111-8111-111111111111',
    personaId: '22222222-2222-4222-8222-222222222222',
    nombreCompleto: 'Usuario Prueba',
    correo: 'prueba@securecampus.edu',
    estado: 'ACTIVO',
    mfaHabilitado: false,
    roles: roles.map((codigo, index) => ({
      rolId: `role-${index + 1}`,
      codigo,
      nombre: codigo,
    })),
  };
}

describe('Global 404 & NotFound Routing (Implementación 5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('1. resolveNotFoundNavigation envía a /login cuando no hay sesión autenticada', async () => {
    const { resolveNotFoundNavigation } = await import('../../../src/pages/NotFound.js');

    expect(resolveNotFoundNavigation('unauthenticated', null)).toEqual({
      to: '/login',
      label: 'Ir a Inicio de Sesión',
    });
    expect(resolveNotFoundNavigation('loading', null)).toEqual({
      to: '/login',
      label: 'Ir a Inicio de Sesión',
    });
    expect(resolveNotFoundNavigation('error', null)).toEqual({
      to: '/login',
      label: 'Ir a Inicio de Sesión',
    });
  });

  it('2. resolveNotFoundNavigation dirige al portal correspondiente según rol autenticado', async () => {
    const { resolveNotFoundNavigation } = await import('../../../src/pages/NotFound.js');

    expect(resolveNotFoundNavigation('authenticated', makeUser(['ALUMNO']))).toEqual({
      to: '/estudiante',
      label: 'Ir al Portal del Alumno',
    });
    expect(resolveNotFoundNavigation('authenticated', makeUser(['PROFESOR']))).toEqual({
      to: '/profesor',
      label: 'Ir al Portal Docente',
    });
    expect(resolveNotFoundNavigation('authenticated', makeUser(['JEFE_CARRERA']))).toEqual({
      to: '/jefe_carrera',
      label: 'Ir al Portal de Jefatura',
    });
    expect(resolveNotFoundNavigation('authenticated', makeUser(['ADMINISTRADOR']))).toEqual({
      to: '/admin',
      label: 'Ir al Portal de Administración',
    });
    // Con múltiples roles respeta prioridad institucional ADMINISTRADOR > JEFE_CARRERA > PROFESOR > ALUMNO
    expect(
      resolveNotFoundNavigation('authenticated', makeUser(['ALUMNO', 'PROFESOR', 'JEFE_CARRERA']))
    ).toEqual({
      to: '/jefe_carrera',
      label: 'Ir al Portal de Jefatura',
    });
    // Usuario autenticado sin roles activos cae de forma segura en /login
    expect(resolveNotFoundNavigation('authenticated', makeUser([]))).toEqual({
      to: '/login',
      label: 'Ir a Inicio de Sesión',
    });
  });

  it('3. NotFound renderiza 404 standalone sin sesión mostrando ruta solicitada y acción a /login', async () => {
    mockUseAuth.mockReturnValue({
      status: 'unauthenticated',
      user: null,
      error: null,
    });

    const { NotFound } = await import('../../../src/pages/NotFound.js');
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/ruta-desconocida?tab=1'] },
        React.createElement(NotFound)
      )
    );

    expect(html).toContain('404');
    expect(html).toContain('Página no encontrada');
    expect(html).toContain('/ruta-desconocida?tab=1');
    expect(html).toContain('Ir a Inicio de Sesión');
    expect(html).toContain('<header');
    expect(html).toContain('<footer');
  });

  it('4. NotFound en modo embedded omite encabezado/pie duplicados y muestra acción del portal del usuario', async () => {
    mockUseAuth.mockReturnValue({
      status: 'authenticated',
      user: makeUser(['PROFESOR']),
      error: null,
    });

    const { NotFound } = await import('../../../src/pages/NotFound.js');
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/profesor/subruta-inexistente'] },
        React.createElement(NotFound, { embedded: true })
      )
    );

    expect(html).toContain('404');
    expect(html).toContain('Página no encontrada');
    expect(html).toContain('/profesor/subruta-inexistente');
    expect(html).toContain('Ir al Portal Docente');
    expect(html).not.toContain('<header');
    expect(html).not.toContain('<footer');
  });

  it('5. App.tsx mantiene rutas válidas protegidas e integra 404 global y por módulo sin ciclo de redirecciones', () => {
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');

    expect(appSource).toContain("from './pages/NotFound'");
    expect(appSource).toContain('<Route path="/" element={<Navigate to="/login" replace />} />');
    expect(appSource).toContain('<Route path="*" element={<NotFound />} />');
    expect(appSource).not.toContain('<Route path="*" element={<Navigate to="/login" replace />} />');

    const embeddedMatches = appSource.match(/<Route path="\*" element=\{<NotFound embedded \/>\} \/>/g) || [];
    expect(embeddedMatches).toHaveLength(4);
  });

  it('6. App.tsx enruta correctamente rutas válidas e inexistentes para JEFE_CARRERA y ADMINISTRADOR', async () => {
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { default: App } = await import('../../../src/App.js');
    const queryClient = new QueryClient();

    // Jefe de Carrera en subruta inexistente -> 404 embebido con enlace a /jefe_carrera
    mockUseAuth.mockReturnValue({
      status: 'authenticated',
      user: makeUser(['JEFE_CARRERA']),
      error: null,
      refreshSession: vi.fn(),
      logout: vi.fn(),
      isLoggedOut: false,
      hasPendingUnconfirmedExit: false,
    });

    const jefe404Html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/jefe_carrera/ruta-inexistente'] },
          React.createElement(App)
        )
      )
    );
    expect(jefe404Html).toContain('Página no encontrada');
    expect(jefe404Html).toContain('Ir al Portal de Jefatura');
    expect(jefe404Html).toContain('/jefe_carrera/ruta-inexistente');

    // Administrador en ruta válida (/admin) y subruta inexistente (/admin/no-existe)
    mockUseAuth.mockReturnValue({
      status: 'authenticated',
      user: makeUser(['ADMINISTRADOR']),
      error: null,
      refreshSession: vi.fn(),
      logout: vi.fn(),
      isLoggedOut: false,
      hasPendingUnconfirmedExit: false,
    });

    const adminValidHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin'] },
          React.createElement(App)
        )
      )
    );
    expect(adminValidHtml).not.toContain('Página no encontrada');

    const admin404Html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/no-existe'] },
          React.createElement(App)
        )
      )
    );
    expect(admin404Html).toContain('Página no encontrada');
    expect(admin404Html).toContain('Ir al Portal de Administración');
    expect(admin404Html).toContain('/admin/no-existe');
  });
});
