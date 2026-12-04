import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Save,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  Loader2,
  BookOpen,
  Users,
  Lock,
  X,
} from 'lucide-react'
import {
  Card,
  CardBody,
  Button,
  Badge,
  Select,
  Modal,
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
  hasUnsavedGradeDrafts,
  resolveContextualGroupSelection,
  validatePartialGradeInput,
} from './teacherViewHelpers'

function makeCellKey(inscripcionId: string, numeroParcial: number): string {
  return `${inscripcionId}:${numeroParcial}`
}

export const TeacherGradesView: React.FC = () => {
  const { user, refreshSession } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const grupoIdParam = searchParams.get('grupoId')

  // 1. Grupos asignados al docente
  const [groups, setGroups] = useState<TeacherAssignedGroup[]>([])
  const [isLoadingGroups, setIsLoadingGroups] = useState<boolean>(true)
  const [groupsError, setGroupsError] = useState<{ message: string; statusCode?: number } | null>(null)
  const [selectedGroupId, setSelectedGroupId] = useState<string>('')
  const [contextualNotice, setContextualNotice] = useState<{
    title: string
    message: string
  } | null>(null)
  const [pendingGroupSwitch, setPendingGroupSwitch] = useState<{
    targetGroupId: string
    source: 'select' | 'url'
  } | null>(null)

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
  const [cellErrorKey, setCellErrorKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Contadores monotónicos y referencias activas para prevenir condiciones de carrera
  const groupsRequestIdRef = useRef(0)
  const gradesRequestIdRef = useRef(0)
  const selectedGroupIdRef = useRef(selectedGroupId)
  selectedGroupIdRef.current = selectedGroupId
  const groupGradesRef = useRef(groupGrades)
  groupGradesRef.current = groupGrades
  const draftValuesRef = useRef(draftValues)
  draftValuesRef.current = draftValues
  const savingCellsRef = useRef<Record<string, boolean>>({})
  const grupoIdParamRef = useRef(grupoIdParam)
  grupoIdParamRef.current = grupoIdParam
  const prevSyncedParamRef = useRef<string | null>(grupoIdParam)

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

      const activeParam = grupoIdParamRef.current
      if (activeParam) {
        const resolution = resolveContextualGroupSelection(activeParam, data)
        if (resolution.status === 'matched') {
          setContextualNotice(null)
          setSelectedGroupId(resolution.group.grupoId)
        } else if (resolution.status === 'invalid_format') {
          setSelectedGroupId('')
          setContextualNotice({
            title: 'Identificador de grupo no válido',
            message:
              'El parámetro de grupo en la URL no tiene un formato válido. Seleccione manualmente uno de sus grupos asignados.',
          })
        } else if (resolution.status === 'not_assigned') {
          setSelectedGroupId('')
          setContextualNotice({
            title: 'Grupo no disponible en su asignación',
            message:
              'El grupo indicado en la URL no corresponde a sus grupos asignados vigentes. Seleccione manualmente uno de sus grupos disponibles.',
          })
        }
      } else {
        setContextualNotice(null)
        setSelectedGroupId((prev) => {
          if (prev && data.some((g) => g.grupoId === prev)) {
            return prev
          }
          return data[0]?.grupoId || ''
        })
      }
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
          setCellErrorKey(null)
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

  // Sincroniza cambios en ?grupoId provenientes de navegación contextual o historial atrás/adelante
  useEffect(() => {
    if (isLoadingGroups || groupsError) {
      return
    }

    if (prevSyncedParamRef.current === grupoIdParam) {
      return
    }
    prevSyncedParamRef.current = grupoIdParam

    if (!grupoIdParam) {
      setContextualNotice(null)
      const fallbackGroupId = groups[0]?.grupoId || ''
      if (fallbackGroupId && selectedGroupIdRef.current !== fallbackGroupId) {
        if (
          hasUnsavedGradeDrafts(
            draftValuesRef.current,
            groupGradesRef.current,
            savingCellsRef.current
          )
        ) {
          setPendingGroupSwitch({ targetGroupId: fallbackGroupId, source: 'url' })
        } else {
          setSelectedGroupId(fallbackGroupId)
        }
      }
      return
    }

    const resolution = resolveContextualGroupSelection(grupoIdParam, groups)
    if (resolution.status === 'invalid_format') {
      ++gradesRequestIdRef.current
      setSelectedGroupId('')
      setContextualNotice({
        title: 'Identificador de grupo no válido',
        message:
          'El parámetro de grupo en la URL no tiene un formato válido. Seleccione manualmente uno de sus grupos asignados.',
      })
      return
    }

    if (resolution.status === 'not_assigned') {
      ++gradesRequestIdRef.current
      setSelectedGroupId('')
      setContextualNotice({
        title: 'Grupo no disponible en su asignación',
        message:
          'El grupo indicado en la URL no corresponde a sus grupos asignados vigentes. Seleccione manualmente uno de sus grupos disponibles.',
      })
      return
    }

    if (resolution.status === 'matched') {
      if (resolution.group.grupoId !== selectedGroupIdRef.current) {
        if (
          hasUnsavedGradeDrafts(
            draftValuesRef.current,
            groupGradesRef.current,
            savingCellsRef.current
          )
        ) {
          setPendingGroupSwitch({ targetGroupId: resolution.group.grupoId, source: 'url' })
        } else {
          setContextualNotice(null)
          setSelectedGroupId(resolution.group.grupoId)
        }
      } else {
        setContextualNotice(null)
      }
    }
  }, [grupoIdParam, groups, isLoadingGroups, groupsError])

  useEffect(() => {
    selectedGroupIdRef.current = selectedGroupId
    if (selectedGroupId) {
      setSelectedParcial('ALL')
      setFeedback(null)
      setReloadWarning(null)
      setCellErrorKey(null)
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

  const hasPendingDrafts = hasUnsavedGradeDrafts(draftValues, groupGrades, savingCells)

  const syncGrupoIdInUrl = useCallback(
    (targetGroupId: string, replace = false) => {
      prevSyncedParamRef.current = targetGroupId
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (targetGroupId) {
            next.set('grupoId', targetGroupId)
          } else {
            next.delete('grupoId')
          }
          return next
        },
        { replace }
      )
    },
    [setSearchParams]
  )

  const handleGroupSelectChange = (newGroupId: string) => {
    if (!newGroupId || newGroupId === selectedGroupId) return

    if (hasUnsavedGradeDrafts(draftValues, groupGrades, savingCellsRef.current)) {
      setPendingGroupSwitch({ targetGroupId: newGroupId, source: 'select' })
      return
    }

    setContextualNotice(null)
    setSelectedGroupId(newGroupId)
    syncGrupoIdInUrl(newGroupId)
  }

  const handleConfirmGroupSwitch = () => {
    if (!pendingGroupSwitch) return
    const targetId = pendingGroupSwitch.targetGroupId
    setPendingGroupSwitch(null)
    setDraftValues({})
    setCellErrorKey(null)
    setFeedback(null)
    setContextualNotice(null)
    setSelectedGroupId(targetId)
    syncGrupoIdInUrl(targetId)
  }

  const handleCancelGroupSwitch = () => {
    if (pendingGroupSwitch?.source === 'url' && selectedGroupId) {
      syncGrupoIdInUrl(selectedGroupId, true)
    }
    setPendingGroupSwitch(null)
  }

  const handleSelectFirstAvailableGroup = () => {
    const firstId = groups[0]?.grupoId || ''
    setContextualNotice(null)
    if (firstId) {
      setSelectedGroupId(firstId)
      syncGrupoIdInUrl(firstId, true)
    }
  }

  const handleInputChange = (inscripcionId: string, numeroParcial: number, valStr: string) => {
    const key = makeCellKey(inscripcionId, numeroParcial)
    setDraftValues((prev) => ({ ...prev, [key]: valStr }))
    if (cellErrorKey === key) {
      setCellErrorKey(null)
    }
  }

  const handleSavePartial = async (
    inscripcionId: string,
    numeroParcial: number,
    persistedValue: number | null
  ) => {
    if (!selectedGroup) return
    const targetGroupId = selectedGroup.grupoId
    const key = makeCellKey(inscripcionId, numeroParcial)

    // Prevenir envíos duplicados (tanto síncrono por Enter rápido como en estado React)
    if (savingCellsRef.current[key] || savingCells[key]) return

    const rawValue =
      draftValues[key] !== undefined
        ? draftValues[key]
        : persistedValue !== null
        ? String(persistedValue)
        : ''

    const validation = validatePartialGradeInput(rawValue, numeroParcial, numParciales)
    if (!validation.isValid || validation.value === undefined) {
      setCellErrorKey(key)
      setFeedback({
        type: 'error',
        text: validation.error || 'Calificación inválida.',
      })
      return
    }

    savingCellsRef.current[key] = true
    setSavingCells((prev) => ({ ...prev, [key]: true }))
    setCellErrorKey(null)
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
        setCellErrorKey(key)
        setFeedback({
          type: 'error',
          text:
            outcome.saveErrorMessage ||
            'No se pudo guardar la calificación parcial en el servidor.',
        })
      }
    } finally {
      delete savingCellsRef.current[key]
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
        <h1 className="text-xl sm:text-2xl font-bold text-secondary tracking-tight">
          Captura de Calificaciones Oficiales
        </h1>
        <Card>
          <CardBody className="p-8 sm:p-12 flex flex-col items-center justify-center text-center space-y-3">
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
        <h1 className="text-xl sm:text-2xl font-bold text-secondary tracking-tight">
          Captura de Calificaciones Oficiales
        </h1>
        <Card className="border-academic-danger-border bg-academic-danger-bg/60">
          <CardBody className="p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-academic-danger shrink-0 mt-0.5" />
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-academic-danger-text">
                  {groupsError.statusCode === 401
                    ? 'Sesión expirada o no autenticada'
                    : groupsError.statusCode === 403
                    ? 'Acceso no autorizado'
                    : 'No fue posible cargar los grupos asignados'}
                </h2>
                <p className="text-xs text-academic-danger-text mt-1 break-words">{groupsError.message}</p>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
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
        <h1 className="text-xl sm:text-2xl font-bold text-secondary tracking-tight">
          Captura de Calificaciones Oficiales
        </h1>
        <Card>
          <CardBody className="p-8 sm:p-12 flex flex-col items-center justify-center text-center space-y-3">
            <BookOpen className="w-10 h-10 text-secondary-slate" />
            <h2 className="text-base font-bold text-secondary">
              No tiene grupos asignados para evaluar
            </h2>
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

  const groupSelectOptions = [
    ...(!selectedGroupId
      ? [{ value: '', label: 'Seleccione un grupo asignado...' }]
      : []),
    ...groups.map((g) => ({
      value: g.grupoId,
      label: `${g.materia.codigo} - ${g.claveGrupo} (${g.numeroParciales}P • ${g.estado})`,
    })),
  ]

  const pendingTargetGroup = pendingGroupSwitch
    ? groups.find((g) => g.grupoId === pendingGroupSwitch.targetGroupId)
    : null

  return (
    <div className="space-y-6 font-sans">
      {/* Mensajes de Feedback de guardado/validación (sticky para permanecer visibles tras scroll) */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          aria-live={feedback.type === 'error' ? 'assertive' : 'polite'}
          className={`sticky top-20 z-20 p-4 rounded-lg border text-xs flex items-start sm:items-center justify-between gap-3 shadow-layer-2 ${
            feedback.type === 'success'
              ? 'bg-academic-success-bg border-academic-success-border text-academic-success-text'
              : 'bg-academic-danger-bg border-academic-danger-border text-academic-danger-text'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0 text-academic-success" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0 text-academic-danger" />
            )}
            <span className="font-semibold break-words">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 rounded hover:bg-black/5 focus:outline-none focus:ring-2 focus:ring-tertiary shrink-0"
            aria-label="Cerrar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Aviso contextual si ?grupoId es inválido o no está asignado */}
      {contextualNotice && (
        <div
          role="alert"
          data-testid="invalid-grades-group-notice"
          className="p-4 bg-academic-warning-bg border border-academic-warning-border rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-academic-warning-text"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-academic-warning shrink-0 mt-0.5" />
            <div className="min-w-0">
              <strong className="block font-bold">{contextualNotice.title}</strong>
              <p className="mt-0.5 break-words">{contextualNotice.message}</p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            className="shrink-0 w-full sm:w-auto"
            onClick={handleSelectFirstAvailableGroup}
          >
            Seleccionar grupo disponible
          </Button>
        </div>
      )}

      {/* Aviso si el grupo o periodo no permite captura */}
      {selectedGroup && !isGroupCapturable && (
        <div className="p-4 bg-academic-warning-bg border border-academic-warning-border rounded-lg flex items-start gap-3 text-xs text-academic-warning-text">
          <Lock className="w-4 h-4 text-academic-warning shrink-0 mt-0.5" />
          <div className="min-w-0">
            <strong className="block font-bold">Captura restringida para este grupo</strong>
            <p className="mt-0.5 break-words">
              El grupo se encuentra en estado <strong>{selectedGroup.estado}</strong> y el periodo académico en estado{' '}
              <strong>{selectedGroup.periodo.estado}</strong>. Únicamente los grupos <strong>ABIERTO</strong> en un periodo{' '}
              <strong>ACTIVO</strong> permiten registrar o modificar calificaciones parciales.
            </p>
          </div>
        </div>
      )}

      {/* 1. Header con Selectores de Grupo y Parcial */}
      <div className="bg-surface-lowest border border-border rounded-lg p-4 sm:p-6 shadow-layer-1 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-primary">
              Módulo de Evaluación Docente
            </span>
            {selectedGroup && (
              <>
                <Badge variant={isGroupCapturable ? 'success' : 'warning'} size="sm" dot>
                  {selectedGroup.estado}
                </Badge>
                <Badge variant="info" size="sm" className="max-w-full whitespace-normal h-auto py-0.5 leading-snug">
                  PERIODO {selectedGroup.periodo.codigo} ({selectedGroup.periodo.estado})
                </Badge>
              </>
            )}
            {hasPendingDrafts && (
              <Badge variant="warning" size="sm" data-testid="unsaved-drafts-badge">
                Cambios sin guardar
              </Badge>
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-secondary tracking-tight">
            Captura de Calificaciones Oficiales
          </h1>
          {selectedGroup && (
            <p className="text-xs text-secondary-slate mt-0.5 break-words">
              {selectedGroup.materia.codigo} — {selectedGroup.materia.nombre} • Grupo {selectedGroup.claveGrupo} •{' '}
              <span className="font-bold text-primary font-mono">{numParciales} Parcial(es)</span> configurados
            </p>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full lg:w-auto shrink-0">
          <div className="w-full sm:w-64 min-w-0">
            <Select
              aria-label="Seleccionar grupo"
              value={selectedGroupId}
              onChange={(e) => handleGroupSelectChange(e.target.value)}
              options={groupSelectOptions}
            />
          </div>

          <div className="w-full sm:w-48 min-w-0">
            <Select
              aria-label="Filtrar parcial"
              disabled={!selectedGroup}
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
            className="w-full sm:w-auto"
            onClick={() => selectedGroupId && loadGroupGrades(selectedGroupId, false, true)}
            disabled={!selectedGroupId || isLoadingGrades}
            leftIcon={<RefreshCw className={`w-4 h-4 shrink-0 ${isLoadingGrades ? 'animate-spin' : ''}`} />}
          >
            Actualizar
          </Button>
        </div>
      </div>

      {/* Aviso no destructivo cuando el guardado persistió o había tabla previa pero falló la recarga */}
      {reloadWarning && groupGrades && (
        <div
          role="alert"
          className="p-4 bg-academic-warning-bg border border-academic-warning-border rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-academic-warning-text"
          data-testid="grades-reload-warning"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-academic-warning shrink-0 mt-0.5" />
            <div className="min-w-0">
              <strong className="block font-bold">
                No fue posible actualizar la información mostrada desde el servidor
              </strong>
              <p className="mt-0.5 break-words">{reloadWarning}</p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            className="w-full sm:w-auto shrink-0"
            onClick={() => selectedGroupId && loadGroupGrades(selectedGroupId, false, true)}
            disabled={isLoadingGrades}
            leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isLoadingGrades ? 'animate-spin' : ''}`} />}
          >
            Reintentar consulta
          </Button>
        </div>
      )}

      {/* 2. Contenido Principal: Sin grupo seleccionado / Carga / Error / Vacío / Matriz Real */}
      {!selectedGroupId ? (
        <Card>
          <CardBody className="p-8 sm:p-12 flex flex-col items-center justify-center text-center space-y-3">
            <BookOpen className="w-9 h-9 text-secondary-slate" />
            <h2 className="text-sm font-bold text-secondary">
              Ningún grupo seleccionado
            </h2>
            <p className="text-xs text-secondary-slate max-w-md">
              Seleccione uno de sus grupos asignados en el selector superior para consultar o capturar calificaciones.
            </p>
          </CardBody>
        </Card>
      ) : isLoadingGrades && !groupGrades ? (
        <Card>
          <CardBody className="p-8 sm:p-12 flex flex-col items-center justify-center text-center space-y-3">
            <Loader2 className="w-7 h-7 text-primary animate-spin" />
            <p className="text-sm font-medium text-secondary">
              Consultando calificaciones del grupo {selectedGroup?.claveGrupo}...
            </p>
          </CardBody>
        </Card>
      ) : gradesError ? (
        <Card className="border-academic-danger-border bg-academic-danger-bg/60">
          <CardBody className="p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-academic-danger shrink-0 mt-0.5" />
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-academic-danger-text">
                  {gradesError.statusCode === 401
                    ? 'Sesión expirada'
                    : gradesError.statusCode === 403
                    ? 'No tiene autorización para este grupo'
                    : 'No fue posible consultar las calificaciones'}
                </h2>
                <p className="text-xs text-academic-danger-text mt-1 break-words">{gradesError.message}</p>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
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
          <CardBody className="p-8 sm:p-12 flex flex-col items-center justify-center text-center space-y-2">
            <Users className="w-9 h-9 text-secondary-slate" />
            <h2 className="text-sm font-bold text-secondary">
              Este grupo no tiene alumnos inscritos
            </h2>
            <p className="text-xs text-secondary-slate max-w-md">
              No hay inscripciones registradas para el grupo {selectedGroup?.claveGrupo}.
            </p>
          </CardBody>
        </Card>
      ) : (
        <>
          {!hasCapturedGrades && (
            <div className="p-3 bg-surface-low border border-surface-highest rounded-lg text-xs text-primary flex items-start sm:items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
              <span>
                Ningún alumno tiene calificaciones parciales capturadas todavía en este grupo. Capture los parciales y presione Guardar (o Enter) en cada celda.
              </span>
            </div>
          )}

          <Card>
            <CardBody className="p-0">
              <div className="w-full max-h-[65vh] overflow-auto">
                <table className="w-full border-collapse text-left font-sans">
                  <thead>
                    <tr className="bg-surface-canvas border-b border-border text-[11px] font-bold uppercase tracking-wider text-secondary-slate">
                      <th className="py-3 px-3 sm:px-4 sticky top-0 z-20 md:left-0 md:z-30 bg-surface-canvas whitespace-nowrap">
                        Matrícula
                      </th>
                      <th className="py-3 px-3 sm:px-4 sticky top-0 z-10 bg-surface-canvas min-w-[160px]">
                        Estudiante
                      </th>
                      {visiblePartials.map((pNum) => (
                        <th
                          key={pNum}
                          className="py-3 px-3 sm:px-4 text-center min-w-[155px] sticky top-0 z-10 bg-surface-canvas whitespace-nowrap"
                        >
                          Parcial {pNum}
                        </th>
                      ))}
                      <th className="py-3 px-3 sm:px-4 text-right min-w-[120px] sticky top-0 z-10 bg-surface-canvas whitespace-nowrap">
                        Calificación Final
                      </th>
                      <th className="py-3 px-3 sm:px-4 text-center min-w-[120px] sticky top-0 z-10 bg-surface-canvas whitespace-nowrap">
                        Estatus
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle text-xs">
                    {groupGrades.estudiantes.map((student) => (
                      <tr
                        key={student.inscripcionId}
                        className="group bg-surface-lowest hover:bg-surface-canvas transition-colors"
                      >
                        <td className="py-2.5 px-3 sm:px-4 font-mono font-medium text-secondary whitespace-nowrap md:sticky md:left-0 md:z-10 bg-surface-lowest group-hover:bg-surface-canvas transition-colors">
                          {student.matricula}
                        </td>
                        <td className="py-2.5 px-3 sm:px-4 font-medium text-secondary">
                          {student.nombreCompleto}
                        </td>

                        {visiblePartials.map((pNum) => {
                          const partialItem = student.parciales.find((p) => p.numeroParcial === pNum)
                          const persistedValue = partialItem?.valor ?? null
                          const persistedStr = persistedValue !== null ? String(persistedValue) : ''
                          const cellKey = makeCellKey(student.inscripcionId, pNum)
                          const isSavingCell = Boolean(savingCells[cellKey])
                          const displayValue =
                            draftValues[cellKey] !== undefined
                              ? draftValues[cellKey]
                              : persistedStr
                          const isDirtyCell =
                            draftValues[cellKey] !== undefined &&
                            draftValues[cellKey].trim() !== persistedStr
                          const hasCellError = cellErrorKey === cellKey

                          return (
                            <td key={pNum} className="py-2 px-2.5 sm:px-3 text-center">
                              <div className="inline-flex items-center gap-1.5">
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  max="100"
                                  placeholder="—"
                                  aria-label={`Parcial ${pNum} de ${student.nombreCompleto}`}
                                  aria-invalid={hasCellError ? true : undefined}
                                  disabled={!isGroupCapturable || isSavingCell}
                                  value={displayValue}
                                  onWheel={(e) => e.currentTarget.blur()}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault()
                                      if (isGroupCapturable && !isSavingCell) {
                                        void handleSavePartial(
                                          student.inscripcionId,
                                          pNum,
                                          persistedValue
                                        )
                                      }
                                    }
                                  }}
                                  onChange={(e) =>
                                    handleInputChange(student.inscripcionId, pNum, e.target.value)
                                  }
                                  className={`w-20 h-8 text-center font-mono font-semibold tabular-nums rounded border outline-none transition-colors ${
                                    !isGroupCapturable || isSavingCell
                                      ? 'bg-surface-canvas text-secondary-muted border-border cursor-not-allowed'
                                      : hasCellError
                                      ? 'bg-academic-danger-bg/40 text-academic-danger-text border-academic-danger focus:border-academic-danger focus:ring-1 focus:ring-academic-danger'
                                      : isDirtyCell
                                      ? 'bg-surface-low/60 text-secondary border-tertiary focus:border-tertiary focus:ring-1 focus:ring-tertiary'
                                      : 'bg-surface-lowest text-secondary border-border-strong focus:border-tertiary focus:ring-1 focus:ring-tertiary'
                                  }`}
                                />
                                {isGroupCapturable && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={isDirtyCell ? 'primary' : 'secondary'}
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

                        <td className="py-2.5 px-3 sm:px-4 text-right whitespace-nowrap">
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

                        <td className="py-2.5 px-3 sm:px-4 text-center whitespace-nowrap">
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
              </div>
            </CardBody>
          </Card>
        </>
      )}

      {/* 3. Panel Informativo de Auditoría */}
      <div className="p-4 bg-surface-lowest border border-border rounded-lg text-xs text-secondary-slate flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start lg:items-center gap-2 min-w-0">
          <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5 lg:mt-0" />
          <span className="min-w-0 break-words">
            Las capturas y modificaciones de calificaciones parciales se registran en PostgreSQL bajo la identidad autenticada ({user?.numeroEmpleado || user?.correo || 'PROFESOR'}).
          </span>
        </div>
        <div className="font-mono text-[11px] text-secondary-muted lg:shrink-0">
          Escala: 0 a 100 • Final entera calculada por el servidor • Mínimo aprobatorio: 70
        </div>
      </div>

      {/* Diálogo de Confirmación para Descartar Borradores al Cambiar de Grupo */}
      <Modal
        isOpen={pendingGroupSwitch !== null}
        onClose={handleCancelGroupSwitch}
        size="md"
        title="Calificaciones pendientes de guardar"
        description={
          pendingTargetGroup
            ? `Está por cambiar al grupo ${pendingTargetGroup.materia.codigo} - ${pendingTargetGroup.claveGrupo}.`
            : 'Está por cambiar de grupo.'
        }
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2 w-full">
            <Button
              variant="secondary"
              type="button"
              onClick={handleCancelGroupSwitch}
            >
              Permanecer en este grupo
            </Button>
            <Button
              variant="danger"
              type="button"
              onClick={handleConfirmGroupSwitch}
            >
              Descartar cambios y cambiar
            </Button>
          </div>
        }
      >
        <div className="flex items-start gap-3 text-xs text-secondary">
          <div className="w-9 h-9 rounded bg-academic-warning-bg text-academic-warning flex items-center justify-center shrink-0 border border-academic-warning-border">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold text-secondary">
              Tiene calificaciones editadas que aún no se han guardado en el servidor.
            </p>
            <p className="text-secondary-slate leading-relaxed">
              Si continúa con el cambio de grupo, los valores sin guardar se descartarán y no se enviarán al sistema.
            </p>
          </div>
        </div>
      </Modal>
    </div>
  )
}
