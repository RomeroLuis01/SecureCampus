import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  GraduationCap,
  BookOpen,
  ArrowUpRight,
  Calendar,
  Award,
  ChevronRight,
  Clock,
  AlertCircle,
  RefreshCw,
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
import {
  getStudentDashboard,
  type StudentDashboardResponse,
  type StudentGroupSchedule,
} from '../../services/academicClient'
import { AuthApiError } from '../../services/authClient'

function getInitials(fullName?: string | null): string {
  if (!fullName) return 'SC'
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'SC'
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function formatScheduleList(horarios: StudentGroupSchedule[]): string {
  if (!horarios || horarios.length === 0) return 'Horario por asignar'
  return horarios
    .map((h) => {
      const inicio = h.horaInicio.slice(0, 5)
      const fin = h.horaFin.slice(0, 5)
      const aula = h.aula ? ` (${h.aula})` : ''
      return `${h.nombreDia} ${inicio}-${fin}${aula}`
    })
    .join(' • ')
}

function getApprovalBadge(
  estado: 'APROBADA' | 'REPROBADA' | 'PENDIENTE'
): { variant: 'success' | 'warning' | 'info'; label: string } {
  if (estado === 'APROBADA') return { variant: 'success', label: 'Aprobada' }
  if (estado === 'REPROBADA') return { variant: 'warning', label: 'Reprobada' }
  return { variant: 'info', label: 'En curso' }
}

export const StudentDashboard: React.FC = () => {
  const [data, setData] = useState<StudentDashboardResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const requestIdRef = useRef(0)

  const loadDashboard = useCallback(async () => {
    const reqId = ++requestIdRef.current
    setLoading(true)
    setError(null)

    try {
      const response = await getStudentDashboard()
      if (reqId !== requestIdRef.current) return
      setData(response)
    } catch (err) {
      if (reqId !== requestIdRef.current) return
      if (err instanceof AuthApiError) {
        setError(err.message)
      } else {
        setError('No se pudo cargar tu resumen académico. Intenta nuevamente.')
      }
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    loadDashboard()
  }, [loadDashboard])

  const initials = useMemo(
    () => getInitials(data?.estudiante.nombreCompleto),
    [data?.estudiante.nombreCompleto]
  )

  if (loading) {
    return (
      <Card>
        <CardBody className="p-8 text-center text-xs text-secondary-slate">
          Cargando información académica del periodo...
        </CardBody>
      </Card>
    )
  }

  if (error || !data) {
    return (
      <Card>
        <CardBody className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 text-xs text-secondary">
            <AlertCircle className="w-5 h-5 text-academic-danger shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Error al cargar el dashboard</p>
              <p className="text-secondary-slate mt-0.5">{error || 'Datos no disponibles.'}</p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="md"
            leftIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
            onClick={loadDashboard}
          >
            Reintentar
          </Button>
        </CardBody>
      </Card>
    )
  }

  const { estudiante, carreraActual, periodoActual, materiasActuales, resumen } = data

  return (
    <div className="space-y-6">
      {/* 1. Banner Institucional */}
      <div className="bg-surface-lowest border border-border rounded-lg p-6 shadow-layer-1 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="w-14 h-14 rounded-full bg-primary text-white flex items-center justify-center font-bold text-lg shrink-0 shadow-sm border-2 border-border-subtle font-mono">
            {initials}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h1 className="text-xl font-bold text-secondary tracking-tight">
                {estudiante.nombreCompleto}
              </h1>
              <Badge
                variant={estudiante.estado === 'ACTIVO' ? 'success' : 'warning'}
                dot
                size="sm"
              >
                {estudiante.estado}
              </Badge>
              <span className="text-xs font-mono font-medium text-secondary-slate bg-surface-canvas px-2 py-0.5 rounded border border-border-subtle">
                Matrícula: {estudiante.matricula}
              </span>
            </div>
            <p className="text-xs text-secondary-slate">
              {carreraActual
                ? `${carreraActual.nombre} (${carreraActual.codigo})`
                : 'Sin carrera vigente asignada'}
              {' • '}
              {periodoActual
                ? `Periodo ${periodoActual.codigo}`
                : 'Sin periodo académico activo'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <Link to="/estudiante/perfil">
            <Button variant="secondary" size="md">
              Ver Mi Perfil
            </Button>
          </Link>
          <Link to="/estudiante/calificaciones">
            <Button
              variant="primary"
              size="md"
              rightIcon={<ArrowUpRight className="w-4 h-4 shrink-0" />}
            >
              Calificaciones
            </Button>
          </Link>
        </div>
      </div>

      {/* 2. Métricas reales */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardBody className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-secondary-slate">Materias Inscritas</p>
              <h3 className="text-2xl font-bold text-secondary mt-1 tabular-nums">
                {resumen.totalMateriasActivas}
              </h3>
              <p className="text-[11px] text-primary font-medium mt-1">
                {resumen.creditosInscritos} créditos en el periodo
              </p>
            </div>
            <div className="w-10 h-10 rounded bg-blue-50 text-primary flex items-center justify-center border border-blue-100">
              <BookOpen className="w-5 h-5" />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-secondary-slate">Promedio General</p>
              <h3 className="text-2xl font-bold text-secondary mt-1 tabular-nums font-mono">
                {resumen.promedioGeneral !== null ? resumen.promedioGeneral.toFixed(2) : '—'}
              </h3>
              <p className="text-[11px] text-secondary-slate mt-1">
                {resumen.promedioGeneral !== null
                  ? 'Calificaciones finales capturadas'
                  : 'Sin calificaciones capturadas'}
              </p>
            </div>
            <div className="w-10 h-10 rounded bg-emerald-50 text-academic-success flex items-center justify-center border border-emerald-100">
              <GraduationCap className="w-5 h-5" />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-secondary-slate">Créditos Aprobados</p>
              <h3 className="text-2xl font-bold text-secondary mt-1 tabular-nums">
                {resumen.creditosAprobadosAcumulados}
              </h3>
              <p className="text-[11px] text-secondary-slate mt-1 tabular-nums">
                {resumen.totalMateriasCursadas} materias en historial
              </p>
            </div>
            <div className="w-10 h-10 rounded bg-surface-canvas text-secondary-muted flex items-center justify-center border border-border">
              <Award className="w-5 h-5" />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-secondary-slate">Periodo Actual</p>
              <h3 className="text-lg font-bold text-secondary mt-1 font-mono">
                {periodoActual ? periodoActual.codigo : 'Ninguno'}
              </h3>
              <p className="text-[11px] text-secondary-slate mt-1">
                {periodoActual ? periodoActual.nombre : 'Sin periodo activo'}
              </p>
            </div>
            <div className="w-10 h-10 rounded bg-amber-50 text-academic-warning flex items-center justify-center border border-amber-100">
              <Calendar className="w-5 h-5" />
            </div>
          </CardBody>
        </Card>
      </div>

      {/* 3. Materias inscritas y panel lateral */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-secondary">
              Materias del Periodo{periodoActual ? ` • ${periodoActual.codigo}` : ''}
            </h2>
            <Link
              to="/estudiante/calificaciones"
              className="text-xs text-primary hover:underline font-medium flex items-center gap-1"
            >
              <span>Ver detalle de parciales</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {materiasActuales.length === 0 ? (
            <Card>
              <CardBody className="p-6 text-center text-xs text-secondary-slate space-y-1">
                <p className="font-semibold text-secondary">
                  {periodoActual
                    ? 'No tienes materias inscritas en el periodo actual.'
                    : 'No hay un periodo académico activo en este momento.'}
                </p>
                <p>
                  Cuando servicios escolares o tu jefatura de carrera registren tus inscripciones,
                  aparecerán aquí automáticamente.
                </p>
              </CardBody>
            </Card>
          ) : (
            <div className="space-y-3">
              {materiasActuales.map((subj) => {
                const badge = getApprovalBadge(subj.estadoAprobacion)
                return (
                  <Card key={subj.inscripcionId} className="hover:border-border-strong transition">
                    <CardBody className="p-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-border-subtle">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-primary bg-surface-canvas px-1.5 py-0.5 rounded border border-border-subtle">
                              {subj.codigo}
                            </span>
                            <h3 className="text-xs font-bold text-secondary leading-snug">
                              {subj.asignatura}
                            </h3>
                            <span className="text-[11px] font-mono text-secondary-slate">
                              Grupo {subj.claveGrupo}
                            </span>
                          </div>
                          <p className="text-[11px] text-secondary-slate mt-1">
                            Docente: <strong className="text-secondary">{subj.profesor}</strong> •{' '}
                            {subj.creditos} créditos
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="text-[11px] text-secondary-slate block">
                            Calificación Final
                          </span>
                          <span className="font-mono text-sm font-bold text-secondary tabular-nums">
                            {subj.calificacionFinal !== null ? subj.calificacionFinal : 'Pendiente'}
                          </span>
                        </div>
                      </div>

                      <div className="pt-3 flex flex-wrap items-center justify-between text-xs text-secondary-slate gap-2">
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <Clock className="w-3.5 h-3.5 text-primary shrink-0" />
                          <span>{formatScheduleList(subj.horarios)}</span>
                        </div>

                        <Badge variant={badge.variant} size="sm">
                          {badge.label}
                        </Badge>
                      </div>
                    </CardBody>
                  </Card>
                )
              })}
            </div>
          )}
        </div>

        {/* Panel lateral de información del periodo y accesos */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Información del Periodo</CardTitle>
              <CardDescription>Datos vigentes en el sistema escolar</CardDescription>
            </CardHeader>
            <CardBody className="p-4 space-y-3 text-xs">
              {periodoActual ? (
                <>
                  <div>
                    <span className="text-secondary-slate block text-[11px]">Periodo</span>
                    <strong className="text-secondary">
                      {periodoActual.nombre} ({periodoActual.codigo})
                    </strong>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-secondary-slate block text-[11px]">Inicio</span>
                      <strong className="text-secondary font-mono">
                        {periodoActual.fechaInicio}
                      </strong>
                    </div>
                    <div>
                      <span className="text-secondary-slate block text-[11px]">Fin</span>
                      <strong className="text-secondary font-mono">{periodoActual.fechaFin}</strong>
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-secondary-slate">
                  No existe un periodo activo registrado en este momento.
                </p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Accesos Directos</CardTitle>
              <CardDescription>Módulos disponibles para tu perfil</CardDescription>
            </CardHeader>
            <CardBody className="p-4 space-y-2 text-xs">
              <Link to="/estudiante/calificaciones" className="block">
                <Button variant="secondary" size="sm" className="w-full justify-between">
                  <span>Consultar calificaciones y parciales</span>
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </Link>
              <Link to="/estudiante/perfil" className="block">
                <Button variant="secondary" size="sm" className="w-full justify-between">
                  <span>Ver expediente y teléfono de contacto</span>
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </Link>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  )
}