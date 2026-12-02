import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  BookOpen,
  Users,
  Calendar,
  ArrowRight,
  ShieldCheck,
  AlertCircle,
  RefreshCw,
  Loader2,
  CheckCircle2,
} from 'lucide-react'
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardBody,
  Button,
  Badge,
} from '../../components'
import { useAuth } from '../../context/AuthContext'
import {
  getTeacherAssignedGroups,
  AuthApiError,
  type TeacherAssignedGroup,
} from '../../services'
import {
  computeTeacherDashboardMetrics,
  formatGroupSchedulesSummary,
} from './teacherViewHelpers'

function getGroupStatusBadgeVariant(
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

export const TeacherDashboard: React.FC = () => {
  const { user, status, refreshSession } = useAuth()
  const navigate = useNavigate()

  const [groups, setGroups] = useState<TeacherAssignedGroup[]>([])
  const [isLoadingGroups, setIsLoadingGroups] = useState<boolean>(true)
  const [groupsError, setGroupsError] = useState<{ message: string; statusCode?: number } | null>(null)
  const groupsRequestIdRef = useRef(0)

  const loadAssignedGroups = useCallback(async () => {
    const currentRequestId = ++groupsRequestIdRef.current
    setIsLoadingGroups(true)
    setGroupsError(null)
    try {
      const data = await getTeacherAssignedGroups()
      if (currentRequestId !== groupsRequestIdRef.current) {
        return
      }
      setGroups(data)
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

  useEffect(() => {
    if (status === 'authenticated' && user) {
      loadAssignedGroups()
    }
  }, [status, user, loadAssignedGroups])

  if (status === 'loading') {
    return (
      <div className="space-y-6 font-sans animate-pulse" data-testid="teacher-dashboard-loading">
        <div className="bg-surface-lowest border border-border rounded-lg p-6 h-32 flex items-center justify-center text-sm text-secondary-slate">
          Cargando datos institucionales de la sesión docente...
        </div>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="space-y-6 font-sans" data-testid="teacher-dashboard-unauthenticated">
        <div className="bg-surface-lowest border border-border rounded-lg p-6 text-center text-secondary-slate">
          <p className="text-base font-semibold text-secondary">Sesión docente no disponible</p>
          <p className="text-xs mt-1">Por favor inicie sesión para acceder a su portal académico.</p>
        </div>
      </div>
    )
  }

  const displayName = user.nombreCompleto
  const nameParts = displayName.trim().split(/\s+/).filter(Boolean)
  const initials =
    nameParts.length > 1
      ? (nameParts[0][0] + nameParts[nameParts.length - 1][0]).toUpperCase()
      : (nameParts[0]?.[0] || 'DOC').toUpperCase()

  const nomina = user.numeroEmpleado || 'Sin nómina asignada'
  const departamento = user.carreraNombre || 'Adscripción académica institucional'
  const metrics = computeTeacherDashboardMetrics(groups)

  return (
    <div className="space-y-6 font-sans">
      {/* 1. Header de Bienvenida Institucional */}
      <div className="bg-surface-lowest border border-border rounded-lg p-6 shadow-layer-1 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="w-14 h-14 rounded-full bg-primary text-white flex items-center justify-center font-bold text-lg shrink-0 shadow-sm border-2 border-border-subtle font-mono">
            {initials}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h1 className="text-xl font-bold text-secondary tracking-tight">
                {displayName}
              </h1>
              <Badge variant="success" dot size="sm">
                PROFESOR ACTIVO
              </Badge>
              <span className="text-xs font-mono font-medium text-secondary-slate bg-surface-canvas px-2 py-0.5 rounded border border-border-subtle">
                Nómina: {nomina}
              </span>
            </div>
            <p className="text-xs text-secondary-slate">
              {departamento} • {user.correo}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <Link to="/profesor/grupos">
            <Button variant="secondary" size="md">
              Ver Horario y Grupos
            </Button>
          </Link>
          <Link to="/profesor/calificaciones">
            <Button variant="primary" size="md" rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}>
              Capturar Calificaciones
            </Button>
          </Link>
        </div>
      </div>

      {/* 2. Tarjetas de Resumen Docente (KPIs calculados desde datos reales) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardBody className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-secondary-slate">Grupos Asignados</p>
              <h3 className="text-2xl font-bold text-secondary mt-1 tabular-nums" data-testid="kpi-total-grupos">
                {isLoadingGroups ? '—' : metrics.totalGrupos}{' '}
                <span className="text-xs font-normal text-secondary-slate">grupos</span>
              </h3>
              <p className="text-[11px] text-primary font-medium mt-1">Asignación vigente</p>
            </div>
            <div className="w-10 h-10 rounded bg-blue-50 text-primary flex items-center justify-center border border-blue-100">
              <BookOpen className="w-5 h-5" />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-secondary-slate">Alumnos Inscritos</p>
              <h3 className="text-2xl font-bold text-secondary mt-1 tabular-nums" data-testid="kpi-total-alumnos">
                {isLoadingGroups ? '—' : metrics.totalAlumnosInscritos}{' '}
                <span className="text-xs font-normal text-secondary-slate">alumnos</span>
              </h3>
              <p className="text-[11px] text-academic-success-text font-medium mt-1">
                Inscripciones vigentes
              </p>
            </div>
            <div className="w-10 h-10 rounded bg-emerald-50 text-academic-success flex items-center justify-center border border-emerald-100">
              <Users className="w-5 h-5" />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-secondary-slate">Grupos Abiertos</p>
              <h3 className="text-2xl font-bold text-secondary mt-1 tabular-nums">
                {isLoadingGroups ? '—' : metrics.gruposAbiertos}{' '}
                <span className="text-xs font-normal text-secondary-slate">abiertos</span>
              </h3>
              <p className="text-[11px] text-secondary-slate mt-1">En operación académica</p>
            </div>
            <div className="w-10 h-10 rounded bg-surface-canvas text-secondary-muted flex items-center justify-center border border-border">
              <CheckCircle2 className="w-5 h-5" />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-secondary-slate">Periodos Activos</p>
              <h3 className="text-2xl font-bold text-secondary mt-1 tabular-nums">
                {isLoadingGroups ? '—' : metrics.periodosActivos}{' '}
                <span className="text-xs font-normal text-secondary-slate">periodos</span>
              </h3>
              <p className="text-[11px] text-secondary-slate mt-1">Con carga asignada</p>
            </div>
            <div className="w-10 h-10 rounded bg-amber-50 text-academic-warning flex items-center justify-center border border-amber-100">
              <Calendar className="w-5 h-5" />
            </div>
          </CardBody>
        </Card>
      </div>

      {/* 3. Carga Docente Actual y Grupos */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-secondary">
              Grupos Asignados en el Sistema
            </h2>
            <div className="flex items-center gap-3">
              <Button
                variant="ghost"
                size="sm"
                onClick={loadAssignedGroups}
                disabled={isLoadingGroups}
                leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isLoadingGroups ? 'animate-spin' : ''}`} />}
              >
                Actualizar
              </Button>
              <Link
                to="/profesor/grupos"
                className="text-xs text-primary hover:underline font-medium"
              >
                Ver detalles y listas
              </Link>
            </div>
          </div>

          {isLoadingGroups ? (
            <Card>
              <CardBody className="p-10 flex flex-col items-center justify-center text-center space-y-3">
                <Loader2 className="w-7 h-7 text-primary animate-spin" />
                <p className="text-sm font-medium text-secondary">
                  Consultando grupos asignados en PostgreSQL...
                </p>
              </CardBody>
            </Card>
          ) : groupsError ? (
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
                        : 'No fue posible cargar sus grupos asignados'}
                    </h3>
                    <p className="text-xs text-red-700 mt-1">{groupsError.message}</p>
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={loadAssignedGroups}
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
          ) : groups.length === 0 ? (
            <Card>
              <CardBody className="p-10 flex flex-col items-center justify-center text-center space-y-2">
                <BookOpen className="w-9 h-9 text-secondary-slate" />
                <h3 className="text-sm font-bold text-secondary">
                  Sin grupos asignados actualmente
                </h3>
                <p className="text-xs text-secondary-slate max-w-md">
                  No cuenta con grupos vigentes asignados en el sistema académico. Cuando Jefatura de Carrera le asigne un grupo, aparecerá en esta sección.
                </p>
              </CardBody>
            </Card>
          ) : (
            <div className="space-y-3">
              {groups.map((grp) => (
                <Card key={grp.grupoId} className="hover:border-border-strong transition">
                  <CardBody className="p-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border-subtle">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-primary bg-surface-canvas px-2 py-0.5 rounded border border-border-subtle">
                            {grp.materia.codigo} • Grupo {grp.claveGrupo}
                          </span>
                          <h3 className="text-sm font-bold text-secondary">
                            {grp.materia.nombre}
                          </h3>
                        </div>
                        <p className="text-xs text-secondary-slate mt-1">
                          {grp.carrera.nombre} • Periodo {grp.periodo.codigo} ({grp.periodo.estado})
                        </p>
                        <p className="text-xs text-secondary-slate mt-0.5">
                          {formatGroupSchedulesSummary(grp.horarios)}
                        </p>
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        <Badge
                          variant={getGroupStatusBadgeVariant(grp.estado)}
                          dot
                          size="sm"
                        >
                          {grp.estado}
                        </Badge>
                      </div>
                    </div>

                    <div className="pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="text-secondary-slate">
                        Inscritos:{' '}
                        <strong className="text-secondary font-mono">{grp.inscritos}</strong>
                        {grp.cupoMaximo !== null && (
                          <>
                            {' '}
                            de <span className="font-mono">{grp.cupoMaximo}</span> cupos
                          </>
                        )}{' '}
                        •{' '}
                        <span className="font-medium text-secondary">
                          {grp.numeroParciales} parcial(es)
                        </span>
                      </div>

                      <Link to="/profesor/grupos">
                        <Button variant="secondary" size="sm">
                          Ver Alumnos
                        </Button>
                      </Link>
                    </div>
                  </CardBody>
                </Card>
              ))}
            </div>
          )}
        </div>

        {/* 4. Columna Lateral: Información de Seguridad y Reglas Vigentes */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Control de Acceso Docente</CardTitle>
              <CardDescription>Seguridad y trazabilidad institucional</CardDescription>
            </CardHeader>
            <CardBody className="p-4 space-y-3 text-xs text-secondary">
              <div className="p-3 bg-surface-canvas border border-border rounded flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <p className="text-[11px] leading-relaxed text-secondary-slate">
                  Los grupos y listas mostrados provienen exclusivamente de sus asignaciones vigentes verificadas en servidor mediante su sesión institucional.
                </p>
              </div>
              <div className="p-3 bg-surface-canvas border border-border rounded text-[11px] text-secondary-slate space-y-1">
                <p className="font-semibold text-secondary">Escala Institucional</p>
                <p>Calificación parcial de 0 a 100. La calificación final oficial se calcula como entero redondeado al completar todos los parciales del grupo.</p>
              </div>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  )
}
