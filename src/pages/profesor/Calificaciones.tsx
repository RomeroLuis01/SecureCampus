import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Save,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Loader2,
  BookOpen,
  Users,
  Lock,
} from 'lucide-react'
import {
  Card,
  CardBody,
  Button,
  Badge,
  Select,
} from '../../components'
import { useAuth } from '../../context/AuthContext'
import {
  getTeacherAssignedGroups,
  getTeacherGroupGrades,
  capturePartialGrade,
  AuthApiError,
  type TeacherAssignedGroup,
  type TeacherGroupGradesResponse,
} from '../../services'
import {
  executePartialGradeSave,
  validatePartialGradeInput,
} from './teacherViewHelpers'

function makeCellKey(inscripcionId: string, numeroParcial: number): string {
  return `${inscripcionId}:${numeroParcial}`
}

export const TeacherGradesView: React.FC = () => {
  const { user, refreshSession } = useAuth()
  const navigate = useNavigate()

  // 1. Grupos asignados al docente
  const [groups, setGroups] = useState<TeacherAssignedGroup[]>([])
  const [isLoadingGroups, setIsLoadingGroups] = useState<boolean>(true)
  const [groupsError, setGroupsError] = useState<{ message: string; statusCode?: number } | null>(null)
  const [selectedGroupId, setSelectedGroupId] = useState<string>('')

  // 2. Filtro de parcial ('ALL' o 1..numeroParciales)
  const [selectedParcial, setSelectedParcial] = useState<string>('ALL')

  // 3. Matriz de calificaciones del grupo seleccionado
  const [groupGrades, setGroupGrades] = useState<TeacherGroupGradesResponse | null>(null)
  const [isLoadingGrades, setIsLoadingGrades] = useState<boolean>(false)
  const [gradesError, setGradesError] = useState<{ message: string; statusCode?: number } | null>(null)
  const [reloadWarning, setReloadWarning] = useState<string | null>(null)

  // 4. Edición y guardado por celda (inscripcionId:numeroParcial)
  const [draftValues, setDraftValues] = useState<Record<string, string>>({})
  const [savingCells, setSavingCells] = useState<Record<string, boolean>>({})
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Contadores monotónicos y referencias activas para prevenir condiciones de carrera
  const groupsRequestIdRef = useRef(0)
  const gradesRequestIdRef = useRef(0)
  const selectedGroupIdRef = useRef(selectedGroupId)
  selectedGroupIdRef.current = selectedGroupId
  const groupGradesRef = useRef(groupGrades)
  groupGradesRef.current = groupGrades

  const loadGroups = useCallback(async () => {
    const currentRequestId = ++groupsRequestIdRef.current
    setIsLoadingGroups(true)
    setGroupsError(null)
    try {
      const data = await getTeacherAssignedGroups()
      if (currentRequestId !== groupsRequestIdRef.current) {
        return
      }
      setGroups(data)
      setSelectedGroupId((prev) => {
        if (prev && data.some((g) => g.grupoId === prev)) {
          return prev
        }
        return data[0]?.grupoId || ''
      })
    } catch (err: unknown) {
      if (currentRequestId !== groupsRequestIdRef.current) {
        return
      }
      if (err instanceof AuthApiError) {
        setGroupsError({ message: err.message, statusCode: err.status })
      } else {
        setGroupsError({
          message:
            err instanceof Error
              ? err.message
              : 'Error de conexión al consultar los grupos asignados.',
        })
      }
    } finally {
      if (currentRequestId === groupsRequestIdRef.current) {
        setIsLoadingGroups(false)
      }
    }
  }, [])

  const loadGroupGrades = useCallback(
    async (
      grupoId: string,
      clearDrafts = true,
      preserveExistingOnError = false
    ): Promise<{ ok: boolean; errorMessage?: string }> => {
      if (!grupoId) {
        setGroupGrades(null)
        setReloadWarning(null)
        return { ok: true }
      }

      const currentRequestId = ++gradesRequestIdRef.current
      setIsLoadingGrades(true)
      setGradesError(null)
      if (!preserveExistingOnError) {
        setReloadWarning(null)
      }

      try {
        const data = await getTeacherGroupGrades(grupoId)
        if (
          currentRequestId !== gradesRequestIdRef.current ||
          selectedGroupIdRef.current !== grupoId
        ) {
          return { ok: true }
        }
        setGroupGrades(data)
        setGradesError(null)
        setReloadWarning(null)
        if (clearDrafts) {
          setDraftValues({})
        }
        return { ok: true }
      } catch (err: unknown) {
        if (
          currentRequestId !== gradesRequestIdRef.current ||
          selectedGroupIdRef.current !== grupoId
        ) {
          return { ok: false }
        }

        const errMessage =
          err instanceof Error
            ? err.message
            : 'Error de conexión al consultar las calificaciones del grupo.'
        const statusCode = err instanceof AuthApiError ? err.status : undefined

        // Si ya existe una matriz cargada para este grupo y estamos recargando, conservarla visible
        if (
          preserveExistingOnError &&
          groupGradesRef.current !== null &&
          groupGradesRef.current.grupoId === grupoId
        ) {
          setReloadWarning(errMessage)
          setGradesError(null)
        } else {
          setGroupGrades(null)
          setReloadWarning(null)
          setGradesError({ message: errMessage, statusCode })
        }

        return { ok: false, errorMessage: errMessage }
      } finally {
        if (currentRequestId === gradesRequestIdRef.current) {
          setIsLoadingGrades(false)
        }
      }
    },
    []
  )

  useEffect(() => {
    loadGroups()
  }, [loadGroups])

  useEffect(() => {
    selectedGroupIdRef.current = selectedGroupId
    if (selectedGroupId) {
      setSelectedParcial('ALL')
      setFeedback(null)
      setReloadWarning(null)
      setGroupGrades(null)
      loadGroupGrades(selectedGroupId, true, false)
    } else {
      ++gradesRequestIdRef.current
      setGroupGrades(null)
      setReloadWarning(null)
      setGradesError(null)
    }
  }, [selectedGroupId, loadGroupGrades])

  const selectedGroup = groups.find((g) => g.grupoId === selectedGroupId) || null
  const isGroupCapturable =
    selectedGroup !== null &&
    selectedGroup.estado === 'ABIERTO' &&
    selectedGroup.periodo.estado === 'ACTIVO'

  const numParciales = groupGrades?.numeroParciales || selectedGroup?.numeroParciales || 0
  const allPartialNumbers = Array.from({ length: numParciales }, (_, i) => i + 1)
  const visiblePartials =
    selectedParcial === 'ALL'
      ? allPartialNumbers
      : allPartialNumbers.filter((p) => p === Number(selectedParcial))

  const handleInputChange = (inscripcionId: string, numeroParcial: number, valStr: string) => {
    const key = makeCellKey(inscripcionId, numeroParcial)
    setDraftValues((prev) => ({ ...prev, [key]: valStr }))
  }

  const handleSavePartial = async (
    inscripcionId: string,
    numeroParcial: number,
    persistedValue: number | null
  ) => {
    if (!selectedGroup) return
    const targetGroupId = selectedGroup.grupoId
    const key = makeCellKey(inscripcionId, numeroParcial)

    // Prevenir envíos duplicados mientras la celda está guardando
    if (savingCells[key]) return

    const rawValue =
      draftValues[key] !== undefined
        ? draftValues[key]
        : persistedValue !== null
        ? String(persistedValue)
        : ''

    const validation = validatePartialGradeInput(rawValue, numeroParcial, numParciales)
    if (!validation.isValid || validation.value === undefined) {
      setFeedback({
        type: 'error',
        text: validation.error || 'Calificación inválida.',
      })
      return
    }

    setSavingCells((prev) => ({ ...prev, [key]: true }))
    setFeedback(null)

    try {
      const outcome = await executePartialGradeSave({
        targetGroupId,
        payload: {
          inscripcionId,
          numeroParcial,
          valorCalificacion: validation.value,
        },
        getActiveGroupId: () => selectedGroupIdRef.current,
        persistGrade: capturePartialGrade,
        reloadGroupGrades: (grupoId) => loadGroupGrades(grupoId, false, true),
      })

      if (outcome.persisted && outcome.saved) {
        // Limpiar borrador de esa inscripción persistida sin afectar borradores de otros grupos
        setDraftValues((prev) => {
          const next = { ...prev }
          delete next[key]
          return next
        })

        // Solo actualizar avisos si el docente continúa viendo el grupo guardado
        if (outcome.isSameGroup) {
          const saved = outcome.saved
          const baseSuccess = `Parcial ${saved.numeroParcial} guardado (${saved.valorCalificacion}).${
            saved.calificacionFinal !== null
              ? ` Calificación final calculada: ${saved.calificacionFinal}.`
              : ' Calificación final pendiente de completar parciales.'
          }`

          setFeedback({
            type: 'success',
            text: outcome.reloadFailed
              ? `${baseSuccess} Sin embargo, no fue posible actualizar automáticamente la tabla; puedes reintentar la consulta.`
              : baseSuccess,
          })
        }
      } else if (outcome.isSameGroup) {
        // Conservar draftValues y datos anteriores ante error de guardado en el grupo activo
        setFeedback({
          type: 'error',
          text:
            outcome.saveErrorMessage ||
            'No se pudo guardar la calificación parcial en el servidor.',
        })
      }
    } finally {
      setSavingCells((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    }
  }

  // Estado 1: Carga inicial de grupos
  if (isLoadingGroups) {
    return (
      <div className="space-y-6 font-sans">
        <h1 className="text-xl font-bold text-secondary tracking-tight">
          Captura de Calificaciones Oficiales
        </h1>
        <Card>
          <CardBody className="p-12 flex flex-col items-center justify-center text-center space-y-3">
            <Loader2 className="w-8 h-8 text-primary animate-spin" />
            <p className="text-sm font-medium text-secondary">
              Consultando sus grupos asignados en PostgreSQL...
            </p>
          </CardBody>
        </Card>
      </div>
    )
  }

  // Estado 2: Error al consultar grupos
  if (groupsError) {
    return (
      <div className="space-y-6 font-sans">
        <h1 className="text-xl font-bold text-secondary tracking-tight">
          Captura de Calificaciones Oficiales
        </h1>
        <Card className="border-red-200 bg-red-50/40">
          <CardBody className="p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-red-900">
                  {groupsError.statusCode === 401
                    ? 'Sesión expirada o no autenticada'
                    : groupsError.statusCode === 403
                    ? 'Acceso no autorizado'
                    : 'No fue posible cargar los grupos asignados'}
                </h3>
                <p className="text-xs text-red-700 mt-1">{groupsError.message}</p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={loadGroups}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                Reintentar
              </Button>
              {groupsError.statusCode === 401 && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    refreshSession().finally(() => navigate('/login', { replace: true }))
                  }}
                >
                  Iniciar Sesión
                </Button>
              )}
            </div>
          </CardBody>
        </Card>
      </div>
    )
  }

  // Estado 3: Profesor sin grupos asignados
  if (groups.length === 0) {
    return (
      <div className="space-y-6 font-sans">
        <h1 className="text-xl font-bold text-secondary tracking-tight">
          Captura de Calificaciones Oficiales
        </h1>
        <Card>
          <CardBody className="p-12 flex flex-col items-center justify-center text-center space-y-3">
            <BookOpen className="w-10 h-10 text-secondary-slate" />
            <h3 className="text-base font-bold text-secondary">
              No tiene grupos asignados para evaluar
            </h3>
            <p className="text-xs text-secondary-slate max-w-md">
              Actualmente no cuenta con grupos vigentes en su expediente docente.
            </p>
            <Button
              variant="secondary"
              size="sm"
              onClick={loadGroups}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Actualizar
            </Button>
          </CardBody>
        </Card>
      </div>
    )
  }

  const hasCapturedGrades =
    groupGrades?.estudiantes.some((est) =>
      est.parciales.some((p) => p.estado === 'CAPTURADA')
    ) ?? false

  return (
    <div className="space-y-6 font-sans">
      {/* Mensajes de Feedback de guardado/validación */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`p-4 rounded-lg border text-xs flex items-center justify-between ${
            feedback.type === 'success'
              ? 'bg-academic-success-bg border-academic-success-border text-academic-success-text'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="font-semibold">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="font-bold px-1"
            aria-label="Cerrar aviso"
          >
            ✕
          </button>
        </div>
      )}

      {/* Aviso si el grupo o periodo no permite captura */}
      {selectedGroup && !isGroupCapturable && (
        <div className="p-4 bg-amber-50 border border-amber-300 rounded-lg flex items-start gap-3 text-xs text-amber-900">
          <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <strong className="block font-bold">Captura restringida para este grupo</strong>
            <p className="mt-0.5">
              El grupo se encuentra en estado <strong>{selectedGroup.estado}</strong> y el periodo académico en estado{' '}
              <strong>{selectedGroup.periodo.estado}</strong>. Únicamente los grupos <strong>ABIERTO</strong> en un periodo{' '}
              <strong>ACTIVO</strong> permiten registrar o modificar calificaciones parciales.
            </p>
          </div>
        </div>
      )}

      {/* 1. Header con Selectores de Grupo y Parcial */}
      <div className="bg-surface-lowest border border-border rounded-lg p-5 shadow-layer-1 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="text-xs font-bold uppercase tracking-wider text-primary">
              Módulo de Evaluación Docente
            </span>
            <span className="text-secondary-muted">•</span>
            {selectedGroup && (
              <Badge variant={isGroupCapturable ? 'success' : 'warning'} size="sm" dot>
                {selectedGroup.estado} • PERIODO {selectedGroup.periodo.codigo} ({selectedGroup.periodo.estado})
              </Badge>
            )}
          </div>
          <h1 className="text-xl font-bold text-secondary tracking-tight">
            Captura de Calificaciones Oficiales
          </h1>
          {selectedGroup && (
            <p className="text-xs text-secondary-slate mt-0.5">
              {selectedGroup.materia.codigo} — {selectedGroup.materia.nombre} • Grupo {selectedGroup.claveGrupo} •{' '}
              <span className="font-bold text-primary font-mono">{numParciales} Parcial(es)</span> configurados
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="w-64">
            <Select
              aria-label="Seleccionar grupo"
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              options={groups.map((g) => ({
                value: g.grupoId,
                label: `${g.materia.codigo} - ${g.claveGrupo} (${g.numeroParciales}P • ${g.estado})`,
              }))}
            />
          </div>

          <div className="w-48">
            <Select
              aria-label="Filtrar parcial"
              value={selectedParcial}
              onChange={(e) => setSelectedParcial(e.target.value)}
              options={[
                { value: 'ALL', label: `Todos los parciales (${numParciales})` },
                ...allPartialNumbers.map((p) => ({
                  value: String(p),
                  label: `Parcial ${p}`,
                })),
              ]}
            />
          </div>

          <Button
            variant="secondary"
            size="md"
            onClick={() => selectedGroupId && loadGroupGrades(selectedGroupId, false, true)}
            disabled={isLoadingGrades}
            leftIcon={<RefreshCw className={`w-4 h-4 ${isLoadingGrades ? 'animate-spin' : ''}`} />}
          >
            Actualizar
          </Button>
        </div>
      </div>

      {/* Aviso no destructivo cuando el guardado persistió o había tabla previa pero falló la recarga */}
      {reloadWarning && groupGrades && (
        <div
          role="alert"
          className="p-4 bg-amber-50 border border-amber-300 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900"
          data-testid="grades-reload-warning"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong className="block font-bold">
                No fue posible actualizar la información mostrada desde el servidor
              </strong>
              <p className="mt-0.5">{reloadWarning}</p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => selectedGroupId && loadGroupGrades(selectedGroupId, false, true)}
            disabled={isLoadingGrades}
            leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isLoadingGrades ? 'animate-spin' : ''}`} />}
          >
            Reintentar consulta
          </Button>
        </div>
      )}

      {/* 2. Contenido Principal: Carga / Error / Vacío / Matriz Real */}
      {isLoadingGrades && !groupGrades ? (
        <Card>
          <CardBody className="p-12 flex flex-col items-center justify-center text-center space-y-3">
            <Loader2 className="w-7 h-7 text-primary animate-spin" />
            <p className="text-sm font-medium text-secondary">
              Consultando calificaciones del grupo {selectedGroup?.claveGrupo}...
            </p>
          </CardBody>
        </Card>
      ) : gradesError ? (
        <Card className="border-red-200 bg-red-50/40">
          <CardBody className="p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-red-900">
                  {gradesError.statusCode === 401
                    ? 'Sesión expirada'
                    : gradesError.statusCode === 403
                    ? 'No tiene autorización para este grupo'
                    : 'No fue posible consultar las calificaciones'}
                </h3>
                <p className="text-xs text-red-700 mt-1">{gradesError.message}</p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => selectedGroupId && loadGroupGrades(selectedGroupId, false)}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                Reintentar
              </Button>
              {gradesError.statusCode === 401 && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    refreshSession().finally(() => navigate('/login', { replace: true }))
                  }}
                >
                  Iniciar Sesión
                </Button>
              )}
            </div>
          </CardBody>
        </Card>
      ) : !groupGrades || groupGrades.estudiantes.length === 0 ? (
        <Card>
          <CardBody className="p-12 flex flex-col items-center justify-center text-center space-y-2">
            <Users className="w-9 h-9 text-secondary-slate" />
            <h3 className="text-sm font-bold text-secondary">
              Este grupo no tiene alumnos inscritos
            </h3>
            <p className="text-xs text-secondary-slate max-w-md">
              No hay inscripciones registradas para el grupo {selectedGroup?.claveGrupo}.
            </p>
          </CardBody>
        </Card>
      ) : (
        <>
          {!hasCapturedGrades && (
            <div className="p-3 bg-blue-50/60 border border-blue-200 rounded-lg text-xs text-primary flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>
                Ningún alumno tiene calificaciones parciales capturadas todavía en este grupo. Capture los parciales y presione Guardar en cada celda.
              </span>
            </div>
          )}

          <Card>
            <CardBody className="p-0 overflow-x-auto">
              <table className="w-full border-collapse text-left font-sans">
                <thead>
                  <tr className="bg-surface-canvas border-b border-border text-[11px] font-bold uppercase tracking-wider text-secondary-slate">
                    <th className="py-3 px-4">Matrícula</th>
                    <th className="py-3 px-4">Estudiante</th>
                    {visiblePartials.map((pNum) => (
                      <th key={pNum} className="py-3 px-4 text-center min-w-[160px]">
                        Parcial {pNum}
                      </th>
                    ))}
                    <th className="py-3 px-4 text-right w-32">Calificación Final</th>
                    <th className="py-3 px-4 text-center w-32">Estatus</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-xs">
                  {groupGrades.estudiantes.map((student) => (
                    <tr key={student.inscripcionId} className="hover:bg-surface-canvas transition-colors">
                      <td className="py-2.5 px-4 font-mono font-medium text-secondary">
                        {student.matricula}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-secondary">
                        {student.nombreCompleto}
                      </td>

                      {visiblePartials.map((pNum) => {
                        const partialItem = student.parciales.find((p) => p.numeroParcial === pNum)
                        const persistedValue = partialItem?.valor ?? null
                        const cellKey = makeCellKey(student.inscripcionId, pNum)
                        const isSavingCell = Boolean(savingCells[cellKey])
                        const displayValue =
                          draftValues[cellKey] !== undefined
                            ? draftValues[cellKey]
                            : persistedValue !== null
                            ? String(persistedValue)
                            : ''

                        return (
                          <td key={pNum} className="py-2 px-3 text-center">
                            <div className="inline-flex items-center gap-1.5">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                max="100"
                                placeholder="—"
                                aria-label={`Parcial ${pNum} de ${student.nombreCompleto}`}
                                disabled={!isGroupCapturable || isSavingCell}
                                value={displayValue}
                                onChange={(e) =>
                                  handleInputChange(student.inscripcionId, pNum, e.target.value)
                                }
                                className={`w-20 h-8 text-center font-mono font-semibold rounded border outline-none transition-colors ${
                                  !isGroupCapturable || isSavingCell
                                    ? 'bg-surface-canvas text-secondary-muted border-border cursor-not-allowed'
                                    : 'bg-surface-lowest text-secondary border-border-strong focus:border-tertiary focus:ring-1 focus:ring-tertiary'
                                }`}
                              />
                              {isGroupCapturable && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={draftValues[cellKey] !== undefined ? 'primary' : 'secondary'}
                                  disabled={isSavingCell}
                                  isLoading={isSavingCell}
                                  onClick={() =>
                                    handleSavePartial(student.inscripcionId, pNum, persistedValue)
                                  }
                                  title={`Guardar Parcial ${pNum}`}
                                  aria-label={`Guardar Parcial ${pNum} de ${student.matricula}`}
                                >
                                  <Save className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </div>
                          </td>
                        )
                      })}

                      <td className="py-2.5 px-4 text-right">
                        {student.calificacionFinal !== null ? (
                          <span
                            className={`font-mono text-sm font-bold tabular-nums ${
                              student.estadoAprobacion === 'APROBADA'
                                ? 'text-secondary'
                                : 'text-academic-danger'
                            }`}
                          >
                            {student.calificacionFinal}
                          </span>
                        ) : (
                          <span className="text-xs text-secondary-slate font-normal italic">
                            Pendiente
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-4 text-center">
                        <Badge
                          variant={
                            student.estadoAprobacion === 'APROBADA'
                              ? 'success'
                              : student.estadoAprobacion === 'REPROBADA'
                              ? 'danger'
                              : 'warning'
                          }
                          dot
                          size="sm"
                        >
                          {student.estadoAprobacion}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardBody>
          </Card>
        </>
      )}

      {/* 3. Panel Informativo de Auditoría */}
      <div className="p-4 bg-surface-lowest border border-border rounded-lg text-xs text-secondary-slate flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
          <span>
            Las capturas y modificaciones de calificaciones parciales se registran en PostgreSQL bajo la identidad autenticada ({user?.numeroEmpleado || user?.correo || 'PROFESOR'}).
          </span>
        </div>
        <div className="font-mono text-[11px] text-secondary-muted">
          Escala: 0 a 100 • Final entera calculada por el servidor • Mínimo aprobatorio: 70
        </div>
      </div>
    </div>
  )
}
