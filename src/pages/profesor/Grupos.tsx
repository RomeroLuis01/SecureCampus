import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Users,
  Calendar,
  MapPin,
  Clock,
  ArrowRight,
  FileSpreadsheet,
  AlertCircle,
  RefreshCw,
  Loader2,
  BookOpen,
} from 'lucide-react'
import {
  Card,
  CardBody,
  Button,
  Badge,
  Modal,
  Table,
} from '../../components'
import type { Column } from '../../components'
import { useAuth } from '../../context/AuthContext'
import {
  getTeacherAssignedGroups,
  getTeacherGroupStudents,
  AuthApiError,
  type TeacherAssignedGroup,
  type TeacherGroupStudentItem,
  type TeacherGroupStudentsResponse,
} from '../../services'
import {
  formatGroupClassrooms,
  formatGroupSchedulesSummary,
  resolveContextualGroupSelection,
} from './teacherViewHelpers'

function getGroupBadgeVariant(
  estado: TeacherAssignedGroup['estado']
): 'success' | 'info' | 'warning' | 'danger' | 'inactive' {
  switch (estado) {
    case 'ABIERTO':
      return 'success'
    case 'PLANEADO':
      return 'info'
    case 'CERRADO':
      return 'inactive'
    case 'CANCELADO':
      return 'danger'
    default:
      return 'info'
  }
}

export const TeacherGroupsView: React.FC = () => {
  const { refreshSession } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const grupoIdParam = searchParams.get('grupoId')

  const [groups, setGroups] = useState<TeacherAssignedGroup[]>([])
  const [isLoadingGroups, setIsLoadingGroups] = useState<boolean>(true)
  const [groupsError, setGroupsError] = useState<{ message: string; statusCode?: number } | null>(null)

  const [selectedGroup, setSelectedGroup] = useState<TeacherAssignedGroup | null>(null)
  const [isRosterModalOpen, setIsRosterModalOpen] = useState(false)
  const [contextualNotice, setContextualNotice] = useState<{
    title: string
    message: string
  } | null>(null)

  // Cache de listas consultadas por grupoId para evitar solicitudes redundantes al cambiar entre grupos
  const [rostersByGroup, setRostersByGroup] = useState<Record<string, TeacherGroupStudentsResponse>>({})
  const rostersByGroupRef = useRef<Record<string, TeacherGroupStudentsResponse>>({})
  rostersByGroupRef.current = rostersByGroup

  const [isLoadingRoster, setIsLoadingRoster] = useState<boolean>(false)
  const [rosterError, setRosterError] = useState<{ message: string; statusCode?: number } | null>(null)

  // Contadores monotónicos para descartar respuestas tardías ante actualizaciones o cambios rápidos
  const groupsRequestIdRef = useRef(0)
  const rosterRequestIdRef = useRef(0)
  const prevGrupoIdParamRef = useRef<string | null>(null)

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
      // Invalidar caché de alumnos al actualizar grupos para evitar mostrar listas obsoletas
      rostersByGroupRef.current = {}
      setRostersByGroup({})
      setRosterError(null)
      setSelectedGroup((prev) =>
        prev ? data.find((g) => g.grupoId === prev.grupoId) || null : null
      )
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
              : 'Error de conexión al consultar grupos asignados.',
        })
      }
    } finally {
      if (currentRequestId === groupsRequestIdRef.current) {
        setIsLoadingGroups(false)
      }
    }
  }, [])

  useEffect(() => {
    loadGroups()
  }, [loadGroups])

  const fetchRosterForGroup = useCallback(async (grupoId: string, forceRefresh = false) => {
    if (!forceRefresh && rostersByGroupRef.current[grupoId]) {
      // Cancelar cualquier petición tardía previa en vuelo si ahora mostramos un caché válido
      ++rosterRequestIdRef.current
      setRosterError(null)
      setIsLoadingRoster(false)
      return
    }

    const currentRequestId = ++rosterRequestIdRef.current
    setIsLoadingRoster(true)
    setRosterError(null)

    try {
      const data = await getTeacherGroupStudents(grupoId)
      if (currentRequestId !== rosterRequestIdRef.current) {
        return
      }
      setRostersByGroup((prev) => ({ ...prev, [grupoId]: data }))
    } catch (err: unknown) {
      if (currentRequestId !== rosterRequestIdRef.current) {
        return
      }
      if (err instanceof AuthApiError) {
        setRosterError({ message: err.message, statusCode: err.status })
      } else {
        setRosterError({
          message:
            err instanceof Error
              ? err.message
              : 'Error de conexión al consultar la lista de alumnos.',
        })
      }
    } finally {
      if (currentRequestId === rosterRequestIdRef.current) {
        setIsLoadingRoster(false)
      }
    }
  }, [])

  // Sincroniza selección contextual con el parámetro ?grupoId de la URL una vez cargados los grupos
  useEffect(() => {
    const prevParam = prevGrupoIdParamRef.current
    prevGrupoIdParamRef.current = grupoIdParam

    if (!grupoIdParam) {
      setContextualNotice(null)
      if (prevParam !== null) {
        ++rosterRequestIdRef.current
        setIsRosterModalOpen(false)
      }
      return
    }

    // Validar formato antes de esperar incluso si la carga falla o sigue en curso
    const trimmed = grupoIdParam.trim()
    const preliminary = resolveContextualGroupSelection(trimmed, groups)
    if (preliminary.status === 'invalid_format') {
      ++rosterRequestIdRef.current
      setIsRosterModalOpen(false)
      setSelectedGroup(null)
      setContextualNotice({
        title: 'Identificador de grupo no válido',
        message:
          'El identificador de grupo indicado en la URL no tiene un formato válido. Seleccione manualmente uno de sus grupos asignados.',
      })
      return
    }

    if (isLoadingGroups || groupsError) {
      return
    }

    if (preliminary.status === 'not_assigned') {
      ++rosterRequestIdRef.current
      setIsRosterModalOpen(false)
      setSelectedGroup(null)
      setContextualNotice({
        title: 'Grupo no disponible en su asignación',
        message:
          'El grupo indicado en la URL no corresponde a sus grupos asignados vigentes. Seleccione manualmente uno de sus grupos disponibles.',
      })
      return
    }

    if (preliminary.status === 'matched') {
      setContextualNotice(null)
      setSelectedGroup(preliminary.group)
      setIsRosterModalOpen(true)
      fetchRosterForGroup(preliminary.group.grupoId)
    }
  }, [grupoIdParam, groups, isLoadingGroups, groupsError, fetchRosterForGroup])

  const handleClearContextualParam = () => {
    setContextualNotice(null)
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('grupoId')
        return next
      },
      { replace: true }
    )
  }

  const handleOpenRoster = (group: TeacherAssignedGroup) => {
    setContextualNotice(null)
    setSelectedGroup(group)
    setIsRosterModalOpen(true)
    if (grupoIdParam !== group.grupoId) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev)
        next.set('grupoId', group.grupoId)
        return next
      })
    } else {
      fetchRosterForGroup(group.grupoId)
    }
  }

  const handleCloseRoster = () => {
    // Invalidar cualquier consulta de lista en vuelo al cerrar
    ++rosterRequestIdRef.current
    setIsRosterModalOpen(false)
    if (grupoIdParam !== null) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('grupoId')
          return next
        },
        { replace: true }
      )
    }
  }

  const activeRoster = selectedGroup ? rostersByGroup[selectedGroup.grupoId] : undefined

  const rosterColumns: Column<TeacherGroupStudentItem>[] = [
    {
      key: 'matricula',
      title: 'Matrícula',
      isNumeric: true,
      render: (s) => (
        <span className="font-mono text-xs font-semibold text-secondary bg-surface-canvas px-1.5 py-0.5 rounded border border-border-subtle whitespace-nowrap">
          {s.matricula}
        </span>
      ),
    },
    {
      key: 'nombreCompleto',
      title: 'Nombre del Estudiante',
      render: (s) => (
        <span className="font-medium text-secondary break-words">{s.nombreCompleto}</span>
      ),
    },
    {
      key: 'estadoInscripcion',
      title: 'Estado de Inscripción',
      align: 'center',
      render: (s) => (
        <Badge
          variant={s.estadoInscripcion === 'INSCRITO' ? 'success' : 'info'}
          dot
          size="sm"
        >
          {s.estadoInscripcion}
        </Badge>
      ),
    },
  ]

  return (
    <div className="space-y-6 font-sans">
      {/* 1. Encabezado */}
      <div className="bg-surface-lowest border border-border rounded-lg p-4 sm:p-6 shadow-layer-1 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <Users className="w-5 h-5 text-primary shrink-0" />
            <h1 className="text-xl sm:text-2xl font-bold text-secondary tracking-tight break-words">
              Grupos Asignados y Carga Académica
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-secondary-slate">
            Consulta de materias asignadas, horarios, aulas y listas oficiales de alumnos inscritos
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0 w-full lg:w-auto">
          <Button
            variant="secondary"
            size="md"
            className="w-full sm:w-auto"
            onClick={loadGroups}
            disabled={isLoadingGroups}
            leftIcon={<RefreshCw className={`w-4 h-4 shrink-0 ${isLoadingGroups ? 'animate-spin' : ''}`} />}
          >
            Actualizar
          </Button>
          <Link to="/profesor/calificaciones" className="w-full sm:w-auto">
            <Button
              variant="primary"
              size="md"
              className="w-full sm:w-auto"
              rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
            >
              Ir a Captura de Calificaciones
            </Button>
          </Link>
        </div>
      </div>

      {/* Aviso contextual si ?grupoId es inválido o no está asignado */}
      {contextualNotice && (
        <div
          role="alert"
          data-testid="invalid-group-notice"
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
            onClick={handleClearContextualParam}
          >
            Ver todos los grupos
          </Button>
        </div>
      )}

      {/* 2. Estados de Carga / Error / Vacío / Listado */}
      {isLoadingGroups ? (
        <Card>
          <CardBody className="p-8 sm:p-12 flex flex-col items-center justify-center text-center space-y-3">
            <Loader2 className="w-8 h-8 text-primary animate-spin" />
            <p className="text-sm font-medium text-secondary">
              Consultando sus grupos asignados en PostgreSQL...
            </p>
            <p className="text-xs text-secondary-slate">
              Verificando asignación docente vigente y horarios programados.
            </p>
          </CardBody>
        </Card>
      ) : groupsError ? (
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
                Reintentar Consulta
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
      ) : groups.length === 0 ? (
        <Card>
          <CardBody className="p-8 sm:p-12 flex flex-col items-center justify-center text-center space-y-3">
            <BookOpen className="w-10 h-10 text-secondary-slate" />
            <h2 className="text-base font-bold text-secondary">
              No tiene grupos asignados
            </h2>
            <p className="text-xs text-secondary-slate max-w-md">
              Actualmente no existen grupos vigentes vinculados a su expediente docente.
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
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {groups.map((grp) => {
            const isSelected = selectedGroup?.grupoId === grp.grupoId
            return (
              <Card
                key={grp.grupoId}
                variant="elevated"
                data-testid={`teacher-group-card-${grp.grupoId}`}
                data-selected={isSelected ? 'true' : 'false'}
                className={`flex flex-col justify-between transition ${
                  isSelected ? 'border-primary ring-2 ring-primary/20' : 'border-border'
                }`}
              >
                <div className="p-5 border-b border-border-subtle bg-surface-lowest">
                  <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                    <span className="text-xs font-mono font-bold text-primary bg-surface-canvas px-2 py-0.5 rounded border border-border-subtle break-all">
                      {grp.materia.codigo} • Grupo {grp.claveGrupo}
                    </span>
                    <Badge variant={getGroupBadgeVariant(grp.estado)} size="sm" dot>
                      {grp.estado}
                    </Badge>
                  </div>

                  <h2 className="text-base font-bold text-secondary tracking-tight leading-snug break-words">
                    {grp.materia.nombre}
                  </h2>
                  <p className="text-xs text-secondary-slate mt-1 break-words">
                    {grp.carrera.nombre}
                    {grp.materia.semestre ? ` • ${grp.materia.semestre}° Semestre` : ''}
                  </p>
                </div>

                <CardBody className="p-5 space-y-3 text-xs text-secondary-slate flex-1">
                  <div className="flex items-start gap-2 min-w-0">
                    <MapPin className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                    <span className="min-w-0 break-words">
                      Aula: <strong className="text-secondary">{formatGroupClassrooms(grp.horarios)}</strong>
                    </span>
                  </div>
                  <div className="flex items-start gap-2 min-w-0">
                    <Clock className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                    <span className="min-w-0 break-words">
                      Horario: <strong className="text-secondary">{formatGroupSchedulesSummary(grp.horarios)}</strong>
                    </span>
                  </div>
                  <div className="flex items-start gap-2 min-w-0">
                    <Calendar className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                    <span className="min-w-0 break-words">
                      Periodo: <strong className="text-secondary">{grp.periodo.nombre}</strong> ({grp.periodo.estado})
                    </span>
                  </div>

                  <div className="pt-2 border-t border-border-subtle flex items-center justify-between gap-2">
                    <span>Alumnos Inscritos</span>
                    <span className="font-mono text-xs font-bold text-secondary tabular-nums">
                      {grp.inscritos}
                      {grp.cupoMaximo !== null ? ` / ${grp.cupoMaximo} cupos` : ' inscritos'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Parciales configurados</span>
                    <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                      {grp.numeroParciales}
                    </span>
                  </div>
                </CardBody>

                <div className="p-4 bg-surface-canvas border-t border-border-subtle flex flex-wrap items-center gap-2">
                  <Button
                    variant={isSelected ? 'primary' : 'secondary'}
                    size="sm"
                    className="flex-1 min-w-[115px]"
                    leftIcon={<FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />}
                    onClick={() => handleOpenRoster(grp)}
                  >
                    {isSelected && isRosterModalOpen ? 'Lista Activa' : 'Ver Lista'}
                  </Button>
                  <Link
                    to={`/profesor/calificaciones?grupoId=${encodeURIComponent(grp.grupoId)}`}
                    className="flex-1 min-w-[100px]"
                  >
                    <Button variant="primary" size="sm" className="w-full">
                      Evaluar
                    </Button>
                  </Link>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {/* Modal de Lista Oficial de Alumnos del Grupo Seleccionado */}
      <Modal
        isOpen={isRosterModalOpen}
        onClose={handleCloseRoster}
        size="lg"
        title={selectedGroup ? `Lista Oficial: ${selectedGroup.materia.nombre}` : 'Lista Oficial'}
        description={
          selectedGroup
            ? `Grupo ${selectedGroup.claveGrupo} • ${selectedGroup.carrera.codigo} • Periodo ${selectedGroup.periodo.codigo}`
            : ''
        }
        footer={
          <>
            {selectedGroup && (
              <Button
                variant="secondary"
                onClick={() => fetchRosterForGroup(selectedGroup.grupoId, true)}
                disabled={isLoadingRoster}
                leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isLoadingRoster ? 'animate-spin' : ''}`} />}
              >
                Actualizar Lista
              </Button>
            )}
            <Button variant="primary" onClick={handleCloseRoster}>
              Cerrar
            </Button>
          </>
        }
      >
        {selectedGroup && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-secondary-slate bg-surface-canvas p-3 rounded border border-border">
              <span>
                Grupo seleccionado:{' '}
                <strong className="text-secondary font-mono">{selectedGroup.claveGrupo}</strong>
              </span>
              <span>
                Total Alumnos en Lista:{' '}
                <strong className="text-secondary font-mono tabular-nums">
                  {activeRoster ? activeRoster.total : selectedGroup.inscritos}
                </strong>
              </span>
              <span>
                Periodo: <strong className="text-secondary">{selectedGroup.periodo.codigo}</strong>
              </span>
            </div>

            {isLoadingRoster ? (
              <div className="py-10 flex flex-col items-center justify-center text-center space-y-2">
                <Loader2 className="w-6 h-6 text-primary animate-spin" />
                <p className="text-xs font-medium text-secondary">
                  Cargando alumnos inscritos del grupo {selectedGroup.claveGrupo}...
                </p>
              </div>
            ) : rosterError ? (
              <div className="p-4 bg-academic-danger-bg border border-academic-danger-border rounded space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-academic-danger-text">
                  <AlertCircle className="w-4 h-4 text-academic-danger shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <strong className="block">
                      {rosterError.statusCode === 401
                        ? 'Sesión expirada'
                        : rosterError.statusCode === 403
                        ? 'Sin autorización para consultar este grupo'
                        : 'Error al consultar la lista de alumnos'}
                    </strong>
                    <p className="mt-0.5 break-words">{rosterError.message}</p>
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => fetchRosterForGroup(selectedGroup.grupoId, true)}
                    leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                  >
                    Reintentar
                  </Button>
                  {rosterError.statusCode === 401 && (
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
              </div>
            ) : (
              <Table
                columns={rosterColumns}
                data={activeRoster?.alumnos || []}
                rowKey={(s) => s.inscripcionId}
                emptyMessage="Este grupo no tiene alumnos inscritos actualmente."
              />
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
