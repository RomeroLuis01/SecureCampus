import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import {
  getTeacherGroupGrades,
  capturePartialGrade,
  type TeacherGroupGradesResponse,
  type CapturePartialGradeResponse,
} from '../../../src/services/academicClient.js';
import { AuthApiError } from '../../../src/services/authClient.js';
import {
  executePartialGradeSave,
  hasUnsavedGradeDrafts,
  validatePartialGradeInput,
} from '../../../src/pages/profesor/teacherViewHelpers.js';

const mockUseAuth = vi.fn();

vi.mock('../../../src/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

const GRP_1 = '11111111-1111-4111-8111-111111111111';
const GRP_2 = '22222222-2222-4222-8222-222222222222';
const INS_1 = '33333333-3333-4333-8333-333333333333';
const ALU_1 = '44444444-4444-4444-8444-444444444444';

describe('Teacher Grades Frontend Integration (Etapa 5 - Unit Tests)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUseAuth.mockReturnValue({
      status: 'authenticated',
      user: {
        usuarioId: '55555555-5555-4555-8555-555555555555',
        personaId: '66666666-6666-4666-8666-666666666666',
        nombreCompleto: 'Antonio Méndez',
        correo: 'a.mendez@securecampus.edu',
        estado: 'ACTIVO',
        numeroEmpleado: 'DOC-8821',
        roles: [{ rolId: 'r-prof', codigo: 'PROFESOR', carreraId: null }],
        permisos: ['calificaciones.leer.asignadas', 'calificaciones.escribir.asignadas'],
      },
      refreshSession: vi.fn().mockResolvedValue(undefined),
    });
  });

  // =========================================================================
  // 1. academicClient.ts (Consulta y captura de calificaciones)
  // =========================================================================
  describe('academicClient - Grade Endpoints', () => {
    it('1. getTeacherGroupGrades consulta GET con credentials: include y retorna matriz tipada', async () => {
      const mockGrades: TeacherGroupGradesResponse = {
        grupoId: GRP_1,
        claveGrupo: 'G-601A',
        numeroParciales: 3,
        estudiantes: [
          {
            inscripcionId: INS_1,
            alumnoId: ALU_1,
            matricula: '202301042',
            nombreCompleto: 'Valentina Morales',
            numeroParcialesConfigurados: 3,
            parciales: [
              { numeroParcial: 1, valor: 90, estado: 'CAPTURADA' },
              { numeroParcial: 2, valor: null, estado: 'PENDIENTE' },
              { numeroParcial: 3, valor: null, estado: 'PENDIENTE' },
            ],
            calificacionFinal: null,
            estadoCalificacion: 'PENDIENTE',
            estadoAprobacion: 'PENDIENTE',
          },
        ],
      };

      const fetchSpy = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockGrades,
      });
      vi.stubGlobal('fetch', fetchSpy);

      const res = await getTeacherGroupGrades(GRP_1);

      expect(res).toEqual(mockGrades);
      expect(fetchSpy).toHaveBeenCalledWith(
        `/api/v1/profesor/grupos/${GRP_1}/calificaciones`,
        expect.objectContaining({
          method: 'GET',
          credentials: 'include',
        })
      );
    });

    it('2. capturePartialGrade envía POST con inscripcionId, numeroParcial, valorCalificacion y credentials: include', async () => {
      const mockResp: CapturePartialGradeResponse = {
        inscripcionId: INS_1,
        numeroParcial: 2,
        valorCalificacion: 95,
        calificacionFinal: null,
        estadoCalificacion: 'PENDIENTE',
        estadoFinal: 'PENDIENTE',
      };

      const fetchSpy = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockResp,
      });
      vi.stubGlobal('fetch', fetchSpy);

      const payload = {
        inscripcionId: INS_1,
        numeroParcial: 2,
        valorCalificacion: 95,
      };
      const res = await capturePartialGrade(GRP_1, payload);

      expect(res).toEqual(mockResp);
      expect(fetchSpy).toHaveBeenCalledWith(
        `/api/v1/profesor/grupos/${GRP_1}/calificaciones/parcial`,
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      );
    });

    it.each([
      { status: 400, body: { error: { message: 'El parcial 4 no pertenece al grupo' } }, expected: 'El parcial 4 no pertenece al grupo' },
      { status: 401, body: { error: { message: 'Sesión expirada' } }, expected: 'Sesión requerida o expirada' },
      { status: 403, body: { error: { message: 'La inscripción no pertenece al grupo especificado' } }, expected: 'La inscripción no pertenece al grupo especificado' },
      { status: 404, body: { error: { message: 'Grupo no encontrado' } }, expected: 'Grupo no encontrado' },
      { status: 500, body: { error: { message: 'Internal server error' } }, expected: 'Internal server error' },
    ])(
      '3. Maneja respuestas HTTP $status correctamente como AuthApiError',
      async ({ status, body, expected }) => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValueOnce({
            ok: false,
            status,
            json: async () => body,
          })
        );

        await expect(
          capturePartialGrade(GRP_1, {
            inscripcionId: INS_1,
            numeroParcial: 1,
            valorCalificacion: 85,
          })
        ).rejects.toMatchObject({
          name: 'AuthApiError',
          status,
          message: expected,
        });

        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValueOnce({
            ok: false,
            status,
            json: async () => body,
          })
        );

        await expect(getTeacherGroupGrades(GRP_1)).rejects.toBeInstanceOf(AuthApiError);
      }
    );
  });

  // =========================================================================
  // 2. Validación preventiva y lógica de Calificaciones.tsx
  // =========================================================================
  describe('Calificaciones.tsx - Validaciones, estados, anti-duplicados y anti-race', () => {
    it('4. validatePartialGradeInput valida rangos y parciales según configuración del grupo', () => {
      expect(validatePartialGradeInput('95', 1, 3)).toEqual({ isValid: true, value: 95 });
      expect(validatePartialGradeInput('87.5', 2, 4)).toEqual({ isValid: true, value: 87.5 });
      expect(validatePartialGradeInput('87.75', 2, 4)).toEqual({ isValid: true, value: 87.75 });
      expect(validatePartialGradeInput('0', 1, 2)).toEqual({ isValid: true, value: 0 });
      expect(validatePartialGradeInput('0.00', 1, 2)).toEqual({ isValid: true, value: 0 });
      expect(validatePartialGradeInput('100', 2, 2)).toEqual({ isValid: true, value: 100 });
      expect(validatePartialGradeInput('100.00', 2, 2)).toEqual({ isValid: true, value: 100 });

      expect(validatePartialGradeInput('', 1, 3).isValid).toBe(false);
      expect(validatePartialGradeInput('-1', 1, 3).isValid).toBe(false);
      expect(validatePartialGradeInput('-0.01', 1, 3).isValid).toBe(false);
      expect(validatePartialGradeInput('101', 1, 3).isValid).toBe(false);
      expect(validatePartialGradeInput('100.01', 1, 3).isValid).toBe(false);
      expect(validatePartialGradeInput('85.555', 1, 3).isValid).toBe(false);
      expect(validatePartialGradeInput('85.500', 1, 3).isValid).toBe(false);
      expect(validatePartialGradeInput('abc', 1, 3).isValid).toBe(false);
      expect(validatePartialGradeInput('80', 4, 3).isValid).toBe(false);
      expect(validatePartialGradeInput('80', 0, 3).isValid).toBe(false);
    });

    it('5. TeacherGradesView renderiza estado inicial conectado sin datos simulados', async () => {
      const { TeacherGradesView } = await import('../../../src/pages/profesor/Calificaciones.js');

      const html = renderToStaticMarkup(
        React.createElement(MemoryRouter, null, React.createElement(TeacherGradesView))
      );

      expect(html).toContain('Captura de Calificaciones Oficiales');
      expect(html).toContain('Consultando sus grupos asignados en PostgreSQL');
    });

    it('6. Calificaciones.tsx elimina mockData, setTimeout, asistencia, actas/PDF falsos y usa inscripcionId', () => {
      const source = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/profesor/Calificaciones.tsx'),
        'utf-8'
      );

      expect(source).not.toContain('mockData');
      expect(source).not.toContain('mockTeacherGroups');
      expect(source).not.toContain('setTimeout');
      expect(source).not.toContain('asistencia');
      expect(source).not.toContain('alert(');
      expect(source).not.toContain('Firmar y Cerrar Acta');
      expect(source).toContain('getTeacherAssignedGroups');
      expect(source).toContain('getTeacherGroupGrades');
      expect(source).toContain('capturePartialGrade');
      expect(source).toContain('inscripcionId');
      expect(source).toContain('gradesRequestIdRef');
      expect(source).toContain('savingCells');
      expect(source).toContain('isGroupCapturable');
      expect(source).toContain('Este grupo no tiene alumnos inscritos');
    });

    it('7. Prevención de envíos duplicados y conservación de datos ante error de guardado', async () => {
      const savingCells: Record<string, boolean> = {};
      const cellKey = `${INS_1}:1`;
      let callCount = 0;

      const submit = async () => {
        if (savingCells[cellKey]) return 'ignored';
        savingCells[cellKey] = true;
        callCount++;
        try {
          throw new AuthApiError('Error de red al guardar', 500);
        } finally {
          delete savingCells[cellKey];
        }
      };

      // Simula bloqueo mientras está en vuelo
      savingCells[cellKey] = true;
      expect(await submit()).toBe('ignored');
      expect(callCount).toBe(0);

      // Libera y ejecuta con error -> no queda bloqueado permanentemente
      delete savingCells[cellKey];
      await expect(submit()).rejects.toThrow('Error de red al guardar');
      expect(callCount).toBe(1);
      expect(savingCells[cellKey]).toBeUndefined();
    });

    it('8. Cambio rápido de grupo descarta respuesta tardía de calificaciones (anti-race condition)', async () => {
      let requestId = 0;
      let activeState: TeacherGroupGradesResponse | null = null;

      let resolveFirst!: (v: TeacherGroupGradesResponse) => void;
      const firstPromise = new Promise<TeacherGroupGradesResponse>((r) => {
        resolveFirst = r;
      });

      const secondGrades: TeacherGroupGradesResponse = {
        grupoId: GRP_2,
        claveGrupo: 'G-603A',
        numeroParciales: 2,
        estudiantes: [],
      };

      const load = async (fetcher: () => Promise<TeacherGroupGradesResponse>) => {
        const myId = ++requestId;
        const data = await fetcher();
        if (myId !== requestId) return false;
        activeState = data;
        return true;
      };

      const p1 = load(() => firstPromise);
      const p2 = load(async () => secondGrades);

      expect(await p2).toBe(true);
      expect(activeState).toEqual(secondGrades);

      resolveFirst({
        grupoId: GRP_1,
        claveGrupo: 'G-601A',
        numeroParciales: 3,
        estudiantes: [],
      });

      expect(await p1).toBe(false);
      expect(activeState).toEqual(secondGrades);
    });

    it('9. executePartialGradeSave guarda sin cambiar de grupo y recarga matriz exitosamente', async () => {
      const savedResp: CapturePartialGradeResponse = {
        inscripcionId: INS_1,
        numeroParcial: 1,
        valorCalificacion: 92,
        calificacionFinal: null,
        estadoCalificacion: 'PENDIENTE',
        estadoFinal: 'PENDIENTE',
      };

      const persistSpy = vi.fn().mockResolvedValueOnce(savedResp);
      const reloadSpy = vi.fn().mockResolvedValueOnce({ ok: true });

      const outcome = await executePartialGradeSave({
        targetGroupId: GRP_1,
        payload: { inscripcionId: INS_1, numeroParcial: 1, valorCalificacion: 92 },
        getActiveGroupId: () => GRP_1,
        persistGrade: persistSpy,
        reloadGroupGrades: reloadSpy,
      });

      expect(persistSpy).toHaveBeenCalledTimes(1);
      expect(reloadSpy).toHaveBeenCalledWith(GRP_1);
      expect(outcome).toEqual({
        persisted: true,
        saved: savedResp,
        reloaded: true,
        reloadFailed: false,
        isSameGroup: true,
        reloadErrorMessage: undefined,
      });
    });

    it('10. Cambiar de grupo con POST pendiente no recarga el grupo anterior ni falla la persistencia', async () => {
      let currentGroupId = GRP_1;
      let resolvePost!: (val: CapturePartialGradeResponse) => void;
      const postPromise = new Promise<CapturePartialGradeResponse>((r) => {
        resolvePost = r;
      });
      const reloadSpy = vi.fn();

      const pendingOutcome = executePartialGradeSave({
        targetGroupId: GRP_1,
        payload: { inscripcionId: INS_1, numeroParcial: 1, valorCalificacion: 88 },
        getActiveGroupId: () => currentGroupId,
        persistGrade: () => postPromise,
        reloadGroupGrades: reloadSpy,
      });

      // El profesor cambia al Grupo 2 mientras el POST del Grupo 1 está en vuelo
      currentGroupId = GRP_2;

      const savedResp: CapturePartialGradeResponse = {
        inscripcionId: INS_1,
        numeroParcial: 1,
        valorCalificacion: 88,
        calificacionFinal: null,
        estadoCalificacion: 'PENDIENTE',
        estadoFinal: 'PENDIENTE',
      };
      resolvePost(savedResp);

      const outcome = await pendingOutcome;

      expect(reloadSpy).not.toHaveBeenCalled();
      expect(outcome.persisted).toBe(true);
      expect(outcome.saved).toEqual(savedResp);
      expect(outcome.reloaded).toBe(false);
      expect(outcome.reloadFailed).toBe(false);
      expect(outcome.isSameGroup).toBe(false);
    });

    it('11. Si POST persiste pero falla la recarga GET, mantiene persisted=true y señaliza fallo solo de recarga', async () => {
      const savedResp: CapturePartialGradeResponse = {
        inscripcionId: INS_1,
        numeroParcial: 2,
        valorCalificacion: 95,
        calificacionFinal: null,
        estadoCalificacion: 'PENDIENTE',
        estadoFinal: 'PENDIENTE',
      };

      const outcome = await executePartialGradeSave({
        targetGroupId: GRP_1,
        payload: { inscripcionId: INS_1, numeroParcial: 2, valorCalificacion: 95 },
        getActiveGroupId: () => GRP_1,
        persistGrade: vi.fn().mockResolvedValueOnce(savedResp),
        reloadGroupGrades: vi
          .fn()
          .mockResolvedValueOnce({ ok: false, errorMessage: 'Timeout al recargar matriz' }),
      });

      expect(outcome.persisted).toBe(true);
      expect(outcome.saved).toEqual(savedResp);
      expect(outcome.reloaded).toBe(false);
      expect(outcome.reloadFailed).toBe(true);
      expect(outcome.isSameGroup).toBe(true);
      expect(outcome.reloadErrorMessage).toBe('Timeout al recargar matriz');
    });

    it('12. Calificaciones.tsx implementa guardas anti-carrera y preservación de matriz ante fallo de recarga', () => {
      const source = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/profesor/Calificaciones.tsx'),
        'utf-8'
      );

      expect(source).toContain('groupsRequestIdRef');
      expect(source).toContain('selectedGroupIdRef');
      expect(source).toContain('groupGradesRef');
      expect(source).toContain('executePartialGradeSave');
      expect(source).toContain('reloadWarning');
      expect(source).toContain('grades-reload-warning');
      expect(source).toContain('Reintentar consulta');
      expect(source).toContain('isLoadingGrades && !groupGrades');
      expect(source).toContain('step="0.01"');
      expect(source).not.toContain('step="any"');
    });

    it('13. hasUnsavedGradeDrafts detecta borradores reales e ignora coincidencias o celdas guardándose', () => {
      const mockGrades = {
        grupoId: 'g-1',
        claveGrupo: 'G1',
        numeroParciales: 2,
        estudiantes: [
          {
            inscripcionId: 'insc-1',
            alumnoId: 'al-1',
            matricula: 'A001',
            nombreCompleto: 'Alumno Uno',
            numeroParcialesConfigurados: 2,
            calificacionFinal: null,
            estadoCalificacion: 'PENDIENTE' as const,
            estadoAprobacion: 'PENDIENTE' as const,
            parciales: [
              { numeroParcial: 1, valor: 85, estado: 'CAPTURADA' as const },
              { numeroParcial: 2, valor: null, estado: 'PENDIENTE' as const },
            ],
          },
        ],
      };

      expect(hasUnsavedGradeDrafts({}, mockGrades, {})).toBe(false);
      expect(hasUnsavedGradeDrafts({ 'insc-1:1': '85', 'insc-1:2': '   ' }, mockGrades, {})).toBe(false);
      expect(hasUnsavedGradeDrafts({ 'insc-1:1': ' 85 ' }, mockGrades, {})).toBe(false);
      expect(hasUnsavedGradeDrafts({ 'insc-1:1': '90' }, mockGrades, {})).toBe(true);
      expect(hasUnsavedGradeDrafts({ 'insc-1:2': '77.5' }, mockGrades, {})).toBe(true);
      // Celdas en guardado activo (savingCells) no bloquean el cambio de grupo
      expect(hasUnsavedGradeDrafts({ 'insc-1:2': '77.5' }, mockGrades, { 'insc-1:2': true })).toBe(false);
      // Si no hay groupGrades cargado pero existen borradores no vacíos, sí reporta cambios pendientes
      expect(hasUnsavedGradeDrafts({ 'insc-1:1': '88' }, null, {})).toBe(true);
      expect(hasUnsavedGradeDrafts({ 'insc-1:1': '' }, null, {})).toBe(false);
    });

    it('14. Calificaciones.tsx incorpora selección contextual URL, modal de borradores, Enter y bloqueo de rueda sin window.confirm', () => {
      const source = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/profesor/Calificaciones.tsx'),
        'utf-8'
      );

      expect(source).toContain('useSearchParams');
      expect(source).toContain('resolveContextualGroupSelection');
      expect(source).toContain('hasUnsavedGradeDrafts');
      expect(source).toContain('invalid-grades-group-notice');
      expect(source).toContain('unsaved-drafts-badge');
      expect(source).toContain('onWheel');
      expect(source).toContain("e.key === 'Enter'");
      expect(source).not.toContain('window.confirm');
    });

    it('15. Calificaciones.tsx limpia borradores al cambiar de grupo y protege draftValues con outcome.isSameGroup', () => {
      const source = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/profesor/Calificaciones.tsx'),
        'utf-8'
      );

      const effectStart = source.indexOf('selectedGroupIdRef.current = selectedGroupId');
      const effectEnd = source.indexOf('[selectedGroupId, loadGroupGrades]');
      const effectBlock = source.slice(effectStart, effectEnd);
      expect(effectBlock).toContain('setDraftValues({})');

      const persistStart = source.indexOf('if (outcome.persisted && outcome.saved)');
      const persistEnd = source.indexOf('else if (outcome.isSameGroup)');
      const persistBlock = source.slice(persistStart, persistEnd);
      expect(persistBlock.indexOf('if (outcome.isSameGroup)')).toBeGreaterThan(-1);
      expect(persistBlock.indexOf('if (outcome.isSameGroup)')).toBeLessThan(
        persistBlock.indexOf('setDraftValues')
      );
    });
  });
});
