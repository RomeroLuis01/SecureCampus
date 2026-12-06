import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { AuthUser } from '../../../src/services/authClient.js';

const mockUseAuth = vi.fn();

vi.mock('../../../src/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

function makeRoleUser(
  roles: Array<'ADMINISTRADOR' | 'JEFE_CARRERA' | 'PROFESOR' | 'ALUMNO'>,
  name = 'Usuario Prueba',
  email = 'usuario@securecampus.edu'
): AuthUser {
  return {
    usuarioId: '11111111-1111-4111-8111-111111111111',
    personaId: '22222222-2222-4222-8222-222222222222',
    nombreCompleto: name,
    correo: email,
    estado: 'ACTIVO',
    mfaHabilitado: false,
    roles: roles.map((codigo, index) => ({
      rolId: `rol-${index + 1}`,
      codigo,
      nombre: codigo,
    })),
  };
}

describe('Transversal Shared Components Validation across all 4 Profiles (Implementación 7)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('1. DashboardLayout renderiza Sidebar y Topbar coherentes para los cuatro perfiles sin fuga entre roles', async () => {
    const { DashboardLayout } = await import('../../../src/layouts/DashboardLayout.js');

    const cases: Array<{
      layoutRole: 'estudiante' | 'profesor' | 'jefe_carrera' | 'admin';
      backendRole: 'ALUMNO' | 'PROFESOR' | 'JEFE_CARRERA' | 'ADMINISTRADOR';
      route: string;
      expectedBadge: string;
      expectedLinks: string[];
      forbiddenLinks: string[];
    }> = [
      {
        layoutRole: 'estudiante',
        backendRole: 'ALUMNO',
        route: '/estudiante',
        expectedBadge: 'ESTUDIANTE',
        expectedLinks: ['/estudiante', '/estudiante/perfil', '/estudiante/calificaciones', '/estudiante/solicitudes'],
        forbiddenLinks: ['/profesor/grupos', '/jefe_carrera/docentes', '/admin/auditoria'],
      },
      {
        layoutRole: 'profesor',
        backendRole: 'PROFESOR',
        route: '/profesor',
        expectedBadge: 'PROFESOR',
        expectedLinks: ['/profesor', '/profesor/perfil', '/profesor/grupos', '/profesor/calificaciones'],
        forbiddenLinks: ['/estudiante/solicitudes', '/jefe_carrera/oferta', '/admin/usuarios'],
      },
      {
        layoutRole: 'jefe_carrera',
        backendRole: 'JEFE_CARRERA',
        route: '/jefe_carrera',
        expectedBadge: 'JEFE DE CARRERA',
        expectedLinks: [
          '/jefe_carrera',
          '/jefe_carrera/docentes',
          '/jefe_carrera/oferta',
          '/jefe_carrera/alumnos',
          '/jefe_carrera/solicitudes',
          '/jefe_carrera/perfil',
        ],
        forbiddenLinks: ['/profesor/grupos', '/estudiante/calificaciones', '/admin/sistema'],
      },
      {
        layoutRole: 'admin',
        backendRole: 'ADMINISTRADOR',
        route: '/admin',
        expectedBadge: 'ADMINISTRADOR',
        expectedLinks: ['/admin', '/admin/usuarios', '/admin/auditoria', '/admin/sistema'],
        forbiddenLinks: ['/profesor/grupos', '/jefe_carrera/alumnos', '/estudiante/perfil'],
      },
    ];

    for (const c of cases) {
      mockUseAuth.mockReturnValue({
        status: 'authenticated',
        user: makeRoleUser([c.backendRole], `Titular ${c.layoutRole}`, `${c.layoutRole}@securecampus.edu`),
        logout: vi.fn(),
      });

      const html = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: [c.route] },
          React.createElement(DashboardLayout, { role: c.layoutRole })
        )
      );

      expect(html).toContain(c.expectedBadge);
      expect(html).toContain(`Titular ${c.layoutRole}`);
      // Sin buscador o notificaciones decorativos cuando no se proveen handlers reales
      expect(html).not.toContain('Ver notificaciones');
      expect(html).not.toContain('Buscar en el portal');
      // Usuario con un único rol no muestra selector "Cambiar portal"
      expect(html).not.toContain('Cambiar portal:');

      for (const expectedPath of c.expectedLinks) {
        expect(html).toContain(`href="${expectedPath}"`);
      }
      for (const forbiddenPath of c.forbiddenLinks) {
        expect(html).not.toContain(`href="${forbiddenPath}"`);
      }
    }
  });

  it('2. DashboardLayout muestra selector de portales estrictamente filtrado para usuarios multi-rol', async () => {
    const { DashboardLayout } = await import('../../../src/layouts/DashboardLayout.js');

    mockUseAuth.mockReturnValue({
      status: 'authenticated',
      user: makeRoleUser(['PROFESOR', 'JEFE_CARRERA']),
      logout: vi.fn(),
    });

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/profesor'] },
        React.createElement(DashboardLayout, { role: 'profesor' })
      )
    );

    expect(html).toContain('Cambiar portal:');
    expect(html).toContain('Profesor');
    expect(html).toContain('Jefe de Carrera');
    expect(html).not.toContain('Administrador');
    expect(html).not.toContain('Estudiante');
  });

  it('3. Sidebar identifica ruta activa, expone Colapsar menú y Cerrar sesión institucional', async () => {
    const { Sidebar } = await import('../../../src/components/Sidebar.js');

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/jefe_carrera/oferta'] },
        React.createElement(Sidebar, {
          roleName: 'JEFE DE CARRERA',
          roleTitle: 'Gestión Curricular',
          navItems: [
            { label: 'Inicio', to: '/jefe_carrera', exact: true, icon: React.createElement('span') },
            { label: 'Oferta', to: '/jefe_carrera/oferta', icon: React.createElement('span') },
          ],
          onToggleCollapse: vi.fn(),
          onLogout: vi.fn(),
        })
      )
    );

    expect(html).toContain('aria-label="Colapsar menú"');
    expect(html).toContain('aria-label="Cerrar sesión institucional"');
    expect(html).toContain('href="/jefe_carrera/oferta"');
  });

  it('4. Modal compartido envuelve títulos largos y botones del pie (flex-wrap) en los cuatro perfiles', async () => {
    const { Modal, Button } = await import('../../../src/components/index.js');

    const html = renderToStaticMarkup(
      React.createElement(
        Modal,
        {
          isOpen: true,
          onClose: vi.fn(),
          size: 'sm',
          title: 'Confirmación institucional de acción',
          description: 'Descripción de validación transversal en resoluciones estrechas.',
          footer: React.createElement(
            React.Fragment,
            null,
            React.createElement(Button, { variant: 'secondary' }, 'Cancelar acción prolongada'),
            React.createElement(Button, { variant: 'danger' }, 'Confirmar cambio definitivo')
          ),
        },
        React.createElement('p', null, 'Contenido del modal')
      )
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('flex-wrap');
    expect(html).toContain('min-w-0 flex-1');
  });
});
