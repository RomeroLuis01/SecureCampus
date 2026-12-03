import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import {
  getJefeGrupoDetalle,
  crearJefeGrupo,
  actualizarJefeGrupo,
  asignarJefeProfesor,
  revocarJefeAsignacion,
  agregarJefeSesion,
  editarJefeSesion,
  crearJefeMateria,
  type JefeGrupo,
} from '../../../src/services/academicClient.js';
import { AuthApiError } from '../../../src/services/authClient.js';
import {
  GRUPO_TRANSICIONES,
  DIA_OPCIONES,
  nombreDia,
  minutosEntre,
  horasSemana,
  cargaPorProfesor,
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
  permisos: ['grupos.leer', 'grupos.crear', 'grupos.actualizar', 'horarios.administrar', 'materias.crear'],
};

const GRUPO_ID = '41414141-4141-4141-8141-414141414141';
const SESION_ID = '42424242-4242-4242-8242-424242424242';
const ASIG_ID = '43434343-4343-4343-8343-434343434343';
const PROF_ID = '44444444-4444-4444-8444-444444444444';

function jsonResponse(status: number, body: unknown) {
  return { status, ok: status >= 200 && status < 300, json: async () => body } as unknown as Response;
}

function readSrc(rel: string) {
  return fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
}

function grupo(partial: Partial<JefeGrupo> & { grupoId: string }): JefeGrupo {
  return {
    claveGrupo: 'G-1',
    estado: 'ABIERTO',
    cupoMaximo: 30,
    numeroParciales: 3,
    inscritos: 0,
    lugaresDisponibles: 30,
    carreraCodigo: 'ISC',
    materia: { carreraMateriaId: 'cm', codigo: 'M-1', nombre: 'Materia', semestre: 1 },
    profesor: null,
    horarios: [],
    ...partial,
  };
}

describe('Fase 4 — Gestión académica del Jefe de Carrera (frontend)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUseAuth.mockReturnValue({ status: 'authenticated', user: JEFE_USER, refreshSession: vi.fn() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('Helpers de vista', () => {
    it('1. Transiciones de grupo iguales al servidor (CERRADO/CANCELADO son finales)', () => {
      expect(GRUPO_TRANSICIONES.PLANEADO).toEqual(['ABIERTO', 'CANCELADO']);
      expect(GRUPO_TRANSICIONES.ABIERTO).toEqual(['CERRADO', 'CANCELADO']);
      expect(GRUPO_TRANSICIONES.CERRADO).toEqual([]);
      expect(GRUPO_TRANSICIONES.CANCELADO).toEqual([]);
    });

    it('2. Días 1–6 (sin domingo, igual que la validación del servidor) y nombres cortos', () => {
      expect(DIA_OPCIONES.map((d) => d.value)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(nombreDia(1)).toBe('Lun');
      expect(nombreDia(6)).toBe('Sáb');
      expect(nombreDia(99)).toBe('?');
    });

    it('3. Minutos y horas por semana; rangos inválidos o negativos cuentan 0', () => {
      expect(minutosEntre('07:00', '09:00')).toBe(120);
      expect(minutosEntre('09:00', '07:00')).toBe(0);
      expect(minutosEntre('7:00', '09:00')).toBe(0);
      expect(
        horasSemana([
          { horaInicio: '07:00', horaFin: '09:00' },
          { horaInicio: '11:00', horaFin: '12:30' },
        ])
      ).toBe(3.5);
    });

    it('4. Carga por profesor: ignora grupos cancelados y grupos sin titular', () => {
      const prof = { profesorId: 'p1', numeroEmpleado: 'D-1', nombreCompleto: 'Prof Uno' };
      const h = [{ diaSemana: 1, horaInicio: '07:00', horaFin: '09:00', aula: 'A1' }];
      const mapa = cargaPorProfesor([
        grupo({ grupoId: 'g1', profesor: prof, horarios: h }),
        grupo({ grupoId: 'g2', profesor: prof, horarios: h, estado: 'CANCELADO' }),
        grupo({ grupoId: 'g3', profesor: null, horarios: h }),
        grupo({ grupoId: 'g4', profesor: prof, horarios: [...h, { ...h[0], diaSemana: 3 }] }),
      ]);
      expect(mapa.size).toBe(1);
      expect(mapa.get('p1')!.grupos.map((g) => g.grupoId)).toEqual(['g1', 'g4']);
      expect(mapa.get('p1')!.horas).toBe(6);
    });
  });

  describe('Cliente HTTP (academicClient)', () => {
    it('5. Detalle de grupo: cookie de sesión e ID codificado (no permite cambiar la ruta)', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, {}));
      vi.stubGlobal('fetch', fetchSpy);
      await getJefeGrupoDetalle('../perfil');
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/v1/jefe/grupos/..%2Fperfil');
      expect(fetchSpy.mock.calls[0][1].credentials).toBe('include');
      expect(fetchSpy.mock.calls[0][1].method).toBe('GET');
    });

    it('6. Asignar/revocar profesor: solo envía profesorId; la revocación no lleva cuerpo', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(201, {}));
      vi.stubGlobal('fetch', fetchSpy);

      await asignarJefeProfesor(GRUPO_ID, PROF_ID);
      let [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe(`/api/v1/jefe/grupos/${GRUPO_ID}/profesor`);
      expect(init.method).toBe('POST');
      expect(init.credentials).toBe('include');
      expect(JSON.parse(init.body)).toEqual({ profesorId: PROF_ID });

      await revocarJefeAsignacion(GRUPO_ID, ASIG_ID);
      [url, init] = fetchSpy.mock.calls[1];
      expect(url).toBe(`/api/v1/jefe/grupos/${GRUPO_ID}/profesor/${ASIG_ID}`);
      expect(init.method).toBe('DELETE');
      expect(init.body).toBeUndefined();
    });

    it('7. Sesiones: POST para agregar y PATCH para corregir (no existe borrado de sesiones)', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, {}));
      vi.stubGlobal('fetch', fetchSpy);
      const sesion = { diaSemana: 2, horaInicio: '07:00', horaFin: '09:00', aula: 'Aula 204' };

      await agregarJefeSesion(GRUPO_ID, sesion);
      expect(fetchSpy.mock.calls[0][0]).toBe(`/api/v1/jefe/grupos/${GRUPO_ID}/sesiones`);
      expect(fetchSpy.mock.calls[0][1].method).toBe('POST');
      expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual(sesion);

      await editarJefeSesion(GRUPO_ID, SESION_ID, sesion);
      expect(fetchSpy.mock.calls[1][0]).toBe(`/api/v1/jefe/grupos/${GRUPO_ID}/sesiones/${SESION_ID}`);
      expect(fetchSpy.mock.calls[1][1].method).toBe('PATCH');

      const client = readSrc('src/services/academicClient.ts');
      expect(client).not.toMatch(/eliminarJefeSesion|borrarJefeSesion/);
    });

    it('8. Grupos y materias: los cuerpos nunca incluyen carrera, usuario ni persona', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(201, {}));
      vi.stubGlobal('fetch', fetchSpy);

      await crearJefeGrupo({ carreraMateriaId: 'cm', periodoAcademicoId: 'pa', claveGrupo: 'G-9', cupoMaximo: 30, numeroParciales: 3 });
      await actualizarJefeGrupo(GRUPO_ID, { estado: 'ABIERTO' });
      await crearJefeMateria({ codigo: 'CS-701', nombre: 'Seguridad', creditos: 5, semestre: 7, esObligatoria: true });

      expect(fetchSpy.mock.calls.map((c) => [c[0], c[1].method])).toEqual([
        ['/api/v1/grupos', 'POST'],
        [`/api/v1/grupos/${GRUPO_ID}`, 'PATCH'],
        ['/api/v1/jefe/materias', 'POST'],
      ]);
      for (const call of fetchSpy.mock.calls) {
        const body = JSON.parse(call[1].body);
        for (const k of ['carreraId', 'usuarioId', 'personaId', 'asignadoPorUsuarioId']) {
          expect(body).not.toHaveProperty(k);
        }
      }
    });

    it('9. Un 409 (choque de horario) llega como AuthApiError con el mensaje real del servidor', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          jsonResponse(409, { error: { message: 'Choque de horario: el profesor ya imparte G-601A el Lun 07:00-09:00' } })
        )
      );
      const err = await asignarJefeProfesor(GRUPO_ID, PROF_ID).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AuthApiError);
      expect((err as AuthApiError).status).toBe(409);
      expect((err as AuthApiError).message).toContain('Choque de horario');
    });
  });

  describe('Páginas y navegación', () => {
    it('10. Oferta curricular renderiza encabezado, acciones y estado de carga inicial', async () => {
      const { CurricularOfferView } = await import('../../../src/pages/jefe_carrera/OfertaCurricular.js');
      const html = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(CurricularOfferView)));
      expect(html).toContain('jefe-oferta');
      expect(html).toContain('Oferta curricular y horarios');
      expect(html).toContain('Nuevo grupo');
      expect(html).toContain('Nueva materia');
    });

    it('11. Planta docente renderiza en modo consulta (sin alta de profesores)', async () => {
      const { TeacherStaffView } = await import('../../../src/pages/jefe_carrera/Docentes.js');
      const html = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(TeacherStaffView)));
      expect(html).toContain('jefe-docentes');
      expect(html).toContain('Planta docente');
      expect(html).toContain('Administración');
      expect(html).not.toMatch(/Alta docente|Nuevo profesor/i);
    });

    it('12. Las páginas no usan mocks, alert(), HTML crudo ni almacenamiento del navegador', () => {
      for (const file of ['src/pages/jefe_carrera/OfertaCurricular.tsx', 'src/pages/jefe_carrera/Docentes.tsx']) {
        const src = readSrc(file);
        expect(src, file).not.toContain('mockData');
        expect(src, file).not.toContain('dangerouslySetInnerHTML');
        expect(src, file).not.toMatch(/alert\(/);
        expect(src, file).not.toMatch(/localStorage|sessionStorage/);
      }
    });

    it('13. El menú del jefe ya no muestra contadores inventados y las rutas siguen protegidas por rol', () => {
      const layout = readSrc('src/layouts/DashboardLayout.tsx');
      const jefeMenu = layout.slice(layout.indexOf("to: '/jefe_carrera'"), layout.indexOf("to: '/jefe_carrera/perfil'"));
      expect(jefeMenu).not.toMatch(/badge:/);
      const app = readSrc('src/App.tsx');
      const jefeBlock = app.slice(app.indexOf("allowedRoles={['JEFE_CARRERA'"), app.indexOf('Módulo Administrador'));
      expect(jefeBlock).toContain('<Route path="docentes" element={<TeacherStaffView />} />');
      expect(jefeBlock).toContain('<Route path="oferta" element={<CurricularOfferView />} />');
    });
  });
});
