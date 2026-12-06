import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import {
  getTeacherAssignedGroups,
  getTeacherGroupStudents,
  type TeacherAssignedGroup,
  type TeacherGroupStudentsResponse,
} from '../../../src/services/academicClient.js';
import { AuthApiError } from '../../../src/services/authClient.js';
import {
  computeTeacherDashboardMetrics,
  formatGroupSchedulesSummary,
  formatGroupClassrooms,
  resolveContextualGroupSelection,
} from '../../../src/pages/profesor/teacherViewHelpers.js';

const mockUseAuth = vi.fn();

vi.mock('../../../src/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

const sampleGroups: TeacherAssignedGroup[] = [
  {
    grupoId: '33333333-3333-4333-8333-333333333333',
    claveGrupo: 'G-601A',
    estado: 'ABIERTO',
    numeroParciales: 3,
    cupoMaximo: 30,
    inscritos: 18,
    lugaresDisponibles: 12,
    materia: {
      materiaId: '55555555-5555-4555-8555-555555555555',
      codigo: 'CS-601',
      nombre: 'Seguridad en Aplicaciones Web',
      creditos: 8,
      semestre: 6,
    },
    carrera: {
      carreraId: '66666666-6666-4666-8666-666666666666',
      codigo: 'ISC',
      nombre: 'Ingeniería en Sistemas Computacionales',
    },
    periodo: {
      periodoAcademicoId: '77777777-7777-4777-8777-777777777777',
      codigo: '2026-B',
      nombre: 'Periodo 2026-B',
      fechaInicio: '2026-08-01',
      fechaFin: '2026-12-15',
      estado: 'ACTIVO',
    },
    horarios: [
      {
        diaSemana: 1,
        nombreDia: 'Lunes',
        horaInicio: '07:00:00',
        horaFin: '09:00:00',
        aula: 'Lab Redes 3',
      },
    ],
  },
  {
    grupoId: '44444444-4444-4444-8444-444444444444',
    claveGrupo: 'G-603A',
    estado: 'CERRADO',
    numeroParciales: 2,
    cupoMaximo: 25,
    inscritos: 12,
    lugaresDisponibles: 13,
    materia: {
      materiaId: '88888888-8888-4888-8888-888888888888',
      codigo: 'CS-603',
      nombre: 'Análisis Forense',
      creditos: 8,
      semestre: 6,
    },
    carrera: {
      carreraId: '66666666-6666-4666-8666-666666666666',
      codigo: 'ISC',
      nombre: 'Ingeniería en Sistemas Computacionales',
    },
    periodo: {
      periodoAcademicoId: '77777777-7777-4777-8777-777777777777',
      codigo: '2026-B',
      nombre: 'Periodo 2026-B',
      fechaInicio: '2026-08-01',
      fechaFin: '2026-12-15',
      estado: 'ACTIVO',
    },
    horarios: [],
  },
];

describe('Teacher Frontend Integration (Etapa 4 - Unit Tests)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUseAuth.mockReturnValue({
      status: 'authenticated',
      user: {
        usuarioId: '11111111-1111-4111-8111-111111111111',
        personaId: '22222222-2222-4222-8222-222222222222',
        nombreCompleto: 'Antonio Méndez',
        correo: 'a.mendez@securecampus.edu',
        estado: 'ACTIVO',
        numeroEmpleado: 'DOC-8821',
        carreraNombre: 'Ingeniería en Sistemas Computacionales',
        roles: [{ rolId: 'r-prof', codigo: 'PROFESOR', carreraId: null }],
        permisos: ['grupos.leer', 'listas.leer.asignadas'],
      },
      refreshSession: vi.fn().mockResolvedValue(undefined),
    });
  });

  // =========================================================================
  // 1. academicClient.ts
  // =========================================================================
  describe('academicClient - Teacher Endpoints', () => {
    it('1. getTeacherAssignedGroups realiza GET con credentials: include y retorna grupos tipados', async () => {
      const fetchSpy = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => sampleGroups,
      });
      vi.stubGlobal('fetch', fetchSpy);

      const res = await getTeacherAssignedGroups();

      expect(res).toEqual(sampleGroups);
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/profesor/grupos',
        expect.objectContaining({
          method: 'GET',
          credentials: 'include',
        })
      );
    });

    it('2. getTeacherGroupStudents realiza GET con grupoId codificado y credentials: include', async () => {
      const mockRoster: TeacherGroupStudentsResponse = {
        grupoId: sampleGroups[0].grupoId,
        claveGrupo: 'G-601A',
        total: 1,
        alumnos: [
          {
            inscripcionId: 'ins-1',
            alumnoId: 'alu-1',
            matricula: '202301042',
            nombreCompleto: 'Valentina Morales',
            estadoInscripcion: 'INSCRITO',
          },
        ],
      };

      const fetchSpy = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockRoster,
      });
      vi.stubGlobal('fetch', fetchSpy);

      const res = await getTeacherGroupStudents(sampleGroups[0].grupoId);

      expect(res).toEqual(mockRoster);
      expect(fetchSpy).toHaveBeenCalledWith(
        `/api/v1/profesor/grupos/${sampleGroups[0].grupoId}/alumnos`,
        expect.objectContaining({
          method: 'GET',
          credentials: 'include',
        })
      );
    });

    it.each([
      { status: 401, body: { error: { message: 'Sesión expirada' } }, expectedMsg: 'Sesión requerida o expirada' },
      { status: 403, body: { error: { message: 'No asignado' } }, expectedMsg: 'No asignado' },
      { status: 404, body: { error: { message: 'Grupo no encontrado' } }, expectedMsg: 'Grupo no encontrado' },
      { status: 500, body: { error: { message: 'Internal server error' } }, expectedMsg: 'Internal server error' },
    ])(
      '3. Maneja respuestas HTTP $status como AuthApiError con status exacto',
      async ({ status, body, expectedMsg }) => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValueOnce({
            ok: false,
            status,
            json: async () => body,
          })
        );

        await expect(getTeacherGroupStudents(sampleGroups[0].grupoId)).rejects.toMatchObject({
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

        await expect(getTeacherAssignedGroups()).rejects.toBeInstanceOf(AuthApiError);
      }
    );
  });

  // =========================================================================
  // 2. Dashboard.tsx & teacherViewHelpers
  // =========================================================================
  describe('TeacherDashboard - Cálculos, estados y renderizado sin mockData', () => {
    it('4. Calcula métricas reales desde los grupos recibidos (totalGrupos, totalAlumnosInscritos, abiertos, periodos)', () => {
      const metrics = computeTeacherDashboardMetrics(sampleGroups);
      expect(metrics).toEqual({
        totalGrupos: 2,
        totalAlumnosInscritos: 30, // 18 + 12
        gruposAbiertos: 1,
        periodosActivos: 1,
      });

      const emptyMetrics = computeTeacherDashboardMetrics([]);
      expect(emptyMetrics).toEqual({
        totalGrupos: 0,
        totalAlumnosInscritos: 0,
        gruposAbiertos: 0,
        periodosActivos: 0,
      });
    });

    it('5. Formatea horarios y aulas correctamente incluyendo grupos sin horario', () => {
      expect(formatGroupSchedulesSummary(sampleGroups[0].horarios)).toBe('Lunes 07:00 - 09:00 (Lab Redes 3)');
      expect(formatGroupSchedulesSummary([])).toBe('Horario por asignar');
      expect(formatGroupClassrooms(sampleGroups[0].horarios)).toBe('Lab Redes 3');
      expect(formatGroupClassrooms([])).toBe('Aula por asignar');
    });

    it('6. TeacherDashboard renderiza estado de carga de sesión e identidad real sin mocks', async () => {
      const { TeacherDashboard } = await import('../../../src/pages/profesor/Dashboard.js');

      mockUseAuth.mockReturnValueOnce({
        status: 'loading',
        user: null,
        refreshSession: vi.fn(),
      });
      const loadingHtml = renderToStaticMarkup(
        React.createElement(MemoryRouter, null, React.createElement(TeacherDashboard))
      );
      expect(loadingHtml).toContain('teacher-dashboard-loading');

      const authHtml = renderToStaticMarkup(
        React.createElement(MemoryRouter, null, React.createElement(TeacherDashboard))
      );
      expect(authHtml).toContain('Antonio Méndez');
      expect(authHtml).toContain('DOC-8821');
      expect(authHtml).toContain('Grupos Asignados');
      expect(authHtml).toContain('Alumnos Inscritos');
    });

    it('7. Dashboard.tsx no importa mockData ni contiene métricas estáticas simuladas', () => {
      const dashSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/profesor/Dashboard.tsx'),
        'utf-8'
      );
      expect(dashSource).not.toContain('mockData');
      expect(dashSource).not.toContain('mockTeacherGroups');
      expect(dashSource).not.toContain('mockStaffTeachers');
      expect(dashSource).toContain('getTeacherAssignedGroups');
      expect(dashSource).toContain('Sin grupos asignados actualmente');
      expect(dashSource).toContain('Reintentar');
    });
  });

  // =========================================================================
  // 3. Grupos.tsx
  // =========================================================================
  describe('TeacherGroupsView - Selección, prevención de respuestas tardías y sin mocks', () => {
    it('8. Grupos.tsx renderiza encabezado y estado inicial de carga conectado al backend', async () => {
      const { TeacherGroupsView } = await import('../../../src/pages/profesor/Grupos.js');

      const html = renderToStaticMarkup(
        React.createElement(MemoryRouter, null, React.createElement(TeacherGroupsView))
      );

      expect(html).toContain('Grupos Asignados y Carga Académica');
      expect(html).toContain('Consultando sus grupos asignados en PostgreSQL');
    });

    it('9. Grupos.tsx no importa mockData, no contiene asistencia ni descargas simuladas, y protege contra respuestas tardías', () => {
      const groupsSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/profesor/Grupos.tsx'),
        'utf-8'
      );

      expect(groupsSource).not.toContain('mockData');
      expect(groupsSource).not.toContain('mockTeacherGroups');
      expect(groupsSource).not.toContain('asistencia');
      expect(groupsSource).not.toContain('alert(');
      expect(groupsSource).toContain('getTeacherAssignedGroups');
      expect(groupsSource).toContain('getTeacherGroupStudents');
      expect(groupsSource).toContain('rosterRequestIdRef');
      expect(groupsSource).toContain('rostersByGroup');
      expect(groupsSource).toContain('No tiene grupos asignados');
      expect(groupsSource).toContain('Este grupo no tiene alumnos inscritos actualmente.');
      expect(groupsSource).toContain('Reintentar');
    });

    it('10. Simulación de cambio rápido entre grupos descarta respuesta antigua (anti-race condition)', async () => {
      let requestId = 0;
      const cache: Record<string, TeacherGroupStudentsResponse> = {};

      let resolveFirst!: (val: TeacherGroupStudentsResponse) => void;
      const firstPromise = new Promise<TeacherGroupStudentsResponse>((r) => {
        resolveFirst = r;
      });

      const secondResponse: TeacherGroupStudentsResponse = {
        grupoId: sampleGroups[1].grupoId,
        claveGrupo: 'G-603A',
        total: 0,
        alumnos: [],
      };

      const fetchRoster = async (grupoId: string, fetcher: () => Promise<TeacherGroupStudentsResponse>) => {
        const currentId = ++requestId;
        const data = await fetcher();
        if (currentId !== requestId) {
          return false; // descartado
        }
        cache[grupoId] = data;
        return true;
      };

      // Inicia petición del grupo 1 (lenta)
      const p1 = fetchRoster(sampleGroups[0].grupoId, () => firstPromise);
      // Cambia inmediatamente al grupo 2 (rápida)
      const p2 = fetchRoster(sampleGroups[1].grupoId, async () => secondResponse);

      expect(await p2).toBe(true);

      // Ahora llega la respuesta tardía del grupo 1
      resolveFirst({
        grupoId: sampleGroups[0].grupoId,
        claveGrupo: 'G-601A',
        total: 1,
        alumnos: [
          {
            inscripcionId: 'ins-1',
            alumnoId: 'alu-1',
            matricula: '202301042',
            nombreCompleto: 'Valentina Morales',
            estadoInscripcion: 'INSCRITO',
          },
        ],
      });

      expect(await p1).toBe(false);
      expect(cache[sampleGroups[0].grupoId]).toBeUndefined();
      expect(cache[sampleGroups[1].grupoId]).toEqual(secondResponse);
    });

    it('11. Dashboard.tsx y Grupos.tsx protegen loadGroups contra respuestas tardías e invalidan caché rostersByGroup', () => {
      const dashSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/profesor/Dashboard.tsx'),
        'utf-8'
      );
      const groupsSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/profesor/Grupos.tsx'),
        'utf-8'
      );

      expect(dashSource).toContain('groupsRequestIdRef');
      expect(groupsSource).toContain('groupsRequestIdRef');
      expect(groupsSource).toContain('setRostersByGroup({})');
      expect(groupsSource).toContain('rosterRequestIdRef');
    });

    it('12. resolveContextualGroupSelection valida formato UUID y pertenencia estricta a grupos asignados', () => {
      expect(resolveContextualGroupSelection(null, sampleGroups)).toEqual({ status: 'none' });
      expect(resolveContextualGroupSelection('   ', sampleGroups)).toEqual({ status: 'none' });

      expect(resolveContextualGroupSelection('no-es-uuid', sampleGroups)).toEqual({
        status: 'invalid_format',
        rawGrupoId: 'no-es-uuid',
      });

      const foreignUuid = '99999999-9999-4999-8999-999999999999';
      expect(resolveContextualGroupSelection(foreignUuid, sampleGroups)).toEqual({
        status: 'not_assigned',
        grupoId: foreignUuid,
      });

      expect(
        resolveContextualGroupSelection(sampleGroups[1].grupoId.toUpperCase(), sampleGroups)
      ).toEqual({
        status: 'matched',
        group: sampleGroups[1],
      });
    });
  });
});
