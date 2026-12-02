import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Users,
  Calendar,
  Award,
  Search,
  BookOpen,
  FileCheck,
  AlertCircle,
  RefreshCw,
  UserX,
} from 'lucide-react'
import { Card, Button, Badge, Table } from '../../components'
import type { Column } from '../../components'
import { useAuth } from '../../context/AuthContext'
import {
  AuthApiError,
  getJefeResumen,
  getJefeGrupos,
  getJefeProfesores,
  getJefeCatalogos,
  type JefeResumen,
  type JefeGrupo,
  type JefeProfesor,
  type JefePeriodo,
} from '../../services'
import {
  grupoEstadoBadge,
  formatHorarios,
  formatAulas,
  ocupacionPct,
  resumenOcupacionPct,
  getInitials,
} from './jefeViewHelpers'

type LoadError = { message: string; statusCode?: number } | null

function toLoadError(err: unknown, fallback: string): LoadError {
  if (err instanceof AuthApiError) return { message: err.message, statusCode: err.status }
  return { message: err instanceof Error ? err.message : fallback }
}

const ErrorBox: React.FC<{ error: NonNullable<LoadError>; onRetry: () => void }> = ({ error, onRetry }) => (
  <div className="p-4 m-4 rounded border border-red-200 bg-red-50 text-red-800 text-xs flex items-center justify-between gap-3">
    <span className="flex items-center gap-2">
      <AlertCircle className="w-4 h-4 shrink-0" />
      {error.message}
      {error.statusCode ? <span className="font-mono">({error.statusCode})</span> : null}
    </span>
    <Button variant="secondary" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={onRetry}>
      Reintentar
    </Button>
  </div>
)

export const JefeDashboard: React.FC = () => {
  const { user, status } = useAuth()
  const [activeTab, setActiveTab] = useState<'grupos' | 'docentes'>('grupos')

  const [resumen, setResumen] = useState<JefeResumen | null>(null)
  const [resumenError, setResumenError] = useState<LoadError>(null)

  const [profesores, setProfesores] = useState<JefeProfesor[]>([])
  const [profesoresLoading, setProfesoresLoading] = useState(true)
  const [profesoresError, setProfesoresError] = useState<LoadError>(null)

  const [periodos, setPeriodos] = useState<JefePeriodo[]>([])
  const [periodoId, setPeriodoId] = useState<string>('')
  const [periodoGrupos, setPeriodoGrupos] = useState<JefePeriodo | null>(null)
  const [grupos, setGrupos] = useState<JefeGrupo[]>([])
  const [gruposLoading, setGruposLoading] = useState(true)
  const [gruposError, setGruposError] = useState<LoadError>(null)
  const gruposRequestRef = useRef(0)

  const [searchGrupo, setSearchGrupo] = useState('')
  const [searchDocente, setSearchDocente] = useState('')

  const loadResumen = useCallback(async () => {
    setResumenError(null)
    try {
      setResumen(await getJefeResumen())
    } catch (err) {
      setResumenError(toLoadError(err, 'Error de conexión al consultar el resumen de la carrera.'))
    }
  }, [])

  const loadProfesores = useCallback(async () => {
    setProfesoresLoading(true)
    setProfesoresError(null)
    try {
      setProfesores(await getJefeProfesores())
    } catch (err) {
      setProfesoresError(toLoadError(err, 'Error de conexión al consultar la planta docente.'))
    } finally {
      setProfesoresLoading(false)
    }
  }, [])

  const loadGrupos = useCallback(async (selectedPeriodoId?: string) => {
    // Evita que una respuesta tardía de un periodo anterior sobrescriba la del periodo elegido.
    const requestId = ++gruposRequestRef.current
    setGruposLoading(true)
    setGruposError(null)
    try {
      const data = await getJefeGrupos(selectedPeriodoId || undefined)
      if (requestId !== gruposRequestRef.current) return
      setGrupos(data.grupos)
      setPeriodoGrupos(data.periodo)
      if (data.periodo && !selectedPeriodoId) setPeriodoId(data.periodo.periodoAcademicoId)
    } catch (err) {
      if (requestId !== gruposRequestRef.current) return
      setGruposError(toLoadError(err, 'Error de conexión al consultar los grupos.'))
    } finally {
      if (requestId === gruposRequestRef.current) setGruposLoading(false)
    }
  }, [])

  const loadPeriodos = useCallback(async () => {
    try {
      setPeriodos((await getJefeCatalogos()).periodos)
    } catch {
      // El selector de periodo es opcional: sin catálogo se muestra solo el periodo activo.
      setPeriodos([])
    }
  }, [])

  useEffect(() => {
    if (status === 'authenticated' && user) {
      loadResumen()
      loadProfesores()
      loadGrupos()
      loadPeriodos()
    }
  }, [status, user, loadResumen, loadProfesores, loadGrupos, loadPeriodos])

  if (status === 'loading') {
    return (
      <div className="space-y-6 animate-pulse" data-testid="jefe-dashboard-loading">
        <div className="bg-surface-lowest border border-border rounded-lg p-6 h-32 flex items-center justify-center text-sm text-secondary-slate">
          Cargando datos institucionales de la sesión de jefatura...
        </div>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="bg-surface-lowest border border-border rounded-lg p-6 text-center text-secondary-slate">
        <p className="text-base font-semibold text-secondary">Sesión de jefatura no disponible</p>
        <p className="text-xs mt-1">Por favor inicie sesión para acceder al portal.</p>
      </div>
    )
  }

  const q = searchGrupo.trim().toLowerCase()
  const filteredGrupos = grupos.filter(
    (g) =>
      !q ||
      g.materia.nombre.toLowerCase().includes(q) ||
      g.materia.codigo.toLowerCase().includes(q) ||
      g.claveGrupo.toLowerCase().includes(q) ||
      (g.profesor?.nombreCompleto.toLowerCase().includes(q) ?? false)
  )

  const qd = searchDocente.trim().toLowerCase()
  const filteredProfesores = profesores.filter(
    (p) =>
      !qd ||
      p.nombreCompleto.toLowerCase().includes(qd) ||
      p.numeroEmpleado.toLowerCase().includes(qd) ||
      p.correo.toLowerCase().includes(qd)
  )

  const ocupacionTotal = resumen ? resumenOcupacionPct(resumen) : null

  const grupoColumns: Column<JefeGrupo>[] = [
    {
      key: 'clave',
      title: 'Materia',
      render: (g) => (
        <div className="space-y-0.5">
          <span className="font-mono font-bold text-xs text-primary block">{g.materia.codigo}</span>
          <span className="text-xs font-semibold text-secondary block">{g.materia.nombre}</span>
        </div>
      ),
    },
    {
      key: 'grupo',
      title: 'Grupo',
      render: (g) => (
        <span className="font-mono font-bold text-xs text-secondary bg-surface-canvas px-1.5 py-0.5 rounded border border-border-subtle">
          {g.claveGrupo}
        </span>
      ),
    },
    {
      key: 'semestre',
      title: 'Sem.',
      isNumeric: true,
      render: (g) => <span className="font-mono text-xs">{g.materia.semestre ?? '—'}</span>,
    },
    {
      key: 'docente',
      title: 'Profesor',
      render: (g) =>
        g.profesor ? (
          <div className="text-xs">
            <span className="text-secondary block">{g.profesor.nombreCompleto}</span>
            <span className="font-mono text-[10px] text-secondary-slate">{g.profesor.numeroEmpleado}</span>
          </div>
        ) : (
          <Badge variant="warning" className="text-[10px]">
            SIN PROFESOR
          </Badge>
        ),
    },
    {
      key: 'horario',
      title: 'Horario / Aula',
      render: (g) => (
        <div className="text-xs">
          <span className="font-mono text-secondary block">{formatHorarios(g.horarios)}</span>
          <span className="text-[10px] text-secondary-slate">{formatAulas(g.horarios)}</span>
        </div>
      ),
    },
    {
      key: 'ocupacion',
      title: 'Ocupación',
      isNumeric: true,
      render: (g) => {
        const pct = ocupacionPct(g.inscritos, g.cupoMaximo)
        return (
          <div className="text-xs font-mono">
            <span className="font-bold text-secondary">
              {g.inscritos} / {g.cupoMaximo ?? '∞'}
            </span>
            {pct !== null && <span className="text-[10px] text-secondary-slate block">{pct}%</span>}
          </div>
        )
      },
    },
    {
      key: 'estado',
      title: 'Estado',
      render: (g) => (
        <Badge variant={grupoEstadoBadge(g.estado)} className="text-[10px]">
          {g.estado}
        </Badge>
      ),
    },
  ]

  const profesorColumns: Column<JefeProfesor>[] = [
    {
      key: 'nomina',
      title: 'No. empleado',
      render: (p) => <span className="font-mono font-bold text-xs text-primary">{p.numeroEmpleado}</span>,
    },
    {
      key: 'docente',
      title: 'Profesor',
      render: (p) => (
        <div className="space-y-0.5">
          <strong className="text-xs text-secondary block">{p.nombreCompleto}</strong>
          <span className="text-[11px] text-secondary-slate block">{p.correo}</span>
        </div>
      ),
    },
    {
      key: 'carga',
      title: 'Grupos (periodo activo)',
      isNumeric: true,
      render: (p) => <span className="font-mono text-xs font-semibold">{p.gruposAsignadosPeriodoActivo}</span>,
    },
    {
      key: 'estado',
      title: 'Estado',
      render: (p) => (
        <Badge variant={p.estado === 'ACTIVO' ? 'success' : 'inactive'} className="text-[10px]">
          {p.estado}
        </Badge>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      {/* Encabezado: identidad real de la sesión */}
      <div className="bg-surface-lowest rounded-lg border border-border shadow-sm p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-lg bg-primary/10 border-2 border-primary/20 flex items-center justify-center text-primary font-bold text-2xl font-mono">
            {getInitials(user.nombreCompleto)}
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-bold text-secondary tracking-tight">{user.nombreCompleto}</h1>
              <Badge variant="info" className="text-[11px] font-semibold uppercase">
                Jefe de Carrera
              </Badge>
            </div>
            <p className="text-xs text-secondary-slate">
              {user.carreraNombre || 'Carrera no disponible'}
              {user.carreraCodigo && (
                <>
                  {' '}• <strong className="text-secondary font-mono">{user.carreraCodigo}</strong>
                </>
              )}
            </p>
            <p className="text-[11px] text-secondary-slate font-mono">
              Periodo activo: {resumen?.periodoActivo ? `${resumen.periodoActivo.codigo} — ${resumen.periodoActivo.nombre}` : 'Sin periodo activo'}
            </p>
          </div>
        </div>
      </div>

      {resumenError && <ErrorBox error={resumenError} onRetry={loadResumen} />}

      {/* Métricas reales de la carrera */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" data-testid="jefe-kpis">
        <Card className="p-4 border border-border shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-secondary-slate uppercase tracking-wider">Matrícula Activa</span>
            <div className="p-1.5 bg-blue-50 text-primary rounded">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="my-2 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-primary font-mono">{resumen?.alumnosActivos ?? '—'}</span>
            <span className="text-xs text-secondary-slate">alumnos</span>
          </div>
          <span className="text-[11px] text-secondary-slate">Alumnos activos adscritos a la carrera</span>
        </Card>

        <Card className="p-4 border border-border shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-secondary-slate uppercase tracking-wider">Grupos del Periodo</span>
            <div className="p-1.5 bg-blue-50 text-primary rounded">
              <Calendar className="w-4 h-4" />
            </div>
          </div>
          <div className="my-2">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-extrabold text-secondary font-mono">{resumen?.grupos.total ?? '—'}</span>
              <span className="text-xs text-secondary-slate">grupos</span>
            </div>
            {resumen && (
              <div className="flex items-center gap-2 mt-2 text-[11px] text-secondary-slate font-mono">
                <span>{resumen.grupos.abiertos} abiertos</span>·<span>{resumen.grupos.planeados} planeados</span>·
                <span>{resumen.grupos.cerrados} cerrados</span>
              </div>
            )}
          </div>
          <span className="text-[11px] text-secondary-slate font-mono">
            Ocupación: {resumen ? `${resumen.inscritos} / ${resumen.cupoTotal}` : '—'}
            {ocupacionTotal !== null && ` (${ocupacionTotal}%)`}
          </span>
        </Card>

        <Card className="p-4 border border-border shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-secondary-slate uppercase tracking-wider">Planta Docente</span>
            <div className="p-1.5 bg-blue-50 text-primary rounded">
              <Award className="w-4 h-4" />
            </div>
          </div>
          <div className="my-2 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-primary font-mono">{resumen?.profesoresActivos ?? '—'}</span>
            <span className="text-xs text-secondary-slate">profesores activos</span>
          </div>
          <span
            className={`text-[11px] font-semibold flex items-center gap-1 ${
              resumen && resumen.gruposSinProfesor > 0 ? 'text-amber-700' : 'text-secondary-slate'
            }`}
          >
            <UserX className="w-3.5 h-3.5" />
            {resumen ? `${resumen.gruposSinProfesor} grupo(s) sin profesor asignado` : '—'}
          </span>
        </Card>

        <Card className="p-4 border border-border shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-secondary-slate uppercase tracking-wider">Solicitudes Pendientes</span>
            <div className="p-1.5 bg-amber-50 text-amber-700 rounded">
              <FileCheck className="w-4 h-4" />
            </div>
          </div>
          <div className="my-2 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-secondary font-mono">{resumen?.solicitudesPendientes ?? '—'}</span>
            <span className="text-xs text-secondary-slate">por dictaminar</span>
          </div>
          <span className="text-[11px] text-secondary-slate">Pendientes o en revisión de alumnos de la carrera</span>
        </Card>
      </div>

      {/* Pestañas */}
      <div className="bg-surface-lowest p-1 rounded-lg border border-border flex items-center gap-1 overflow-x-auto shadow-sm">
        {(
          [
            ['grupos', BookOpen, `Grupos y Horarios (${grupos.length})`],
            ['docentes', Users, `Planta Docente (${profesores.length})`],
          ] as const
        ).map(([tab, Icon, label]) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`flex items-center gap-2 px-4 py-2 rounded text-xs font-semibold transition-all ${
              activeTab === tab
                ? 'bg-primary text-white shadow-sm'
                : 'text-secondary-slate hover:bg-surface-canvas hover:text-secondary'
            }`}
          >
            <Icon className="w-4 h-4" />
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'grupos' && (
        <Card className="border border-border shadow-sm">
          <div className="p-4 border-b border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-secondary">Grupos de la carrera</h2>
              <p className="text-xs text-secondary-slate">
                {periodoGrupos ? `Periodo ${periodoGrupos.codigo} (${periodoGrupos.estado})` : 'Sin periodo seleccionado'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {periodos.length > 0 && (
                <select
                  aria-label="Periodo académico"
                  value={periodoId}
                  onChange={(e) => {
                    setPeriodoId(e.target.value)
                    loadGrupos(e.target.value)
                  }}
                  className="py-1.5 px-2 text-xs bg-surface-canvas border border-border-strong rounded focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  {periodos.map((p) => (
                    <option key={p.periodoAcademicoId} value={p.periodoAcademicoId}>
                      {p.codigo} · {p.estado}
                    </option>
                  ))}
                </select>
              )}
              <div className="relative flex items-center">
                <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary-slate pointer-events-none" />
                <input
                  type="text"
                  placeholder="Buscar materia, grupo o profesor..."
                  value={searchGrupo}
                  onChange={(e) => setSearchGrupo(e.target.value)}
                  className="pl-8 pr-3 py-1.5 text-xs bg-surface-canvas border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary w-64"
                />
              </div>
            </div>
          </div>
          {gruposError ? (
            <ErrorBox error={gruposError} onRetry={() => loadGrupos(periodoId)} />
          ) : (
            <Table
              columns={grupoColumns}
              data={filteredGrupos}
              isLoading={gruposLoading}
              rowKey={(g) => g.grupoId}
              emptyMessage="No hay grupos registrados para su carrera en este periodo."
            />
          )}
        </Card>
      )}

      {activeTab === 'docentes' && (
        <Card className="border border-border shadow-sm">
          <div className="p-4 border-b border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-secondary">Profesores adscritos a la carrera</h2>
              <p className="text-xs text-secondary-slate">Adscripción vigente y carga de grupos en el periodo activo.</p>
            </div>
            <div className="relative flex items-center">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary-slate pointer-events-none" />
              <input
                type="text"
                placeholder="Buscar profesor, número o correo..."
                value={searchDocente}
                onChange={(e) => setSearchDocente(e.target.value)}
                className="pl-8 pr-3 py-1.5 text-xs bg-surface-canvas border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary w-64"
              />
            </div>
          </div>
          {profesoresError ? (
            <ErrorBox error={profesoresError} onRetry={loadProfesores} />
          ) : (
            <Table
              columns={profesorColumns}
              data={filteredProfesores}
              isLoading={profesoresLoading}
              rowKey={(p) => p.profesorId}
              emptyMessage="No hay profesores adscritos a su carrera."
            />
          )}
        </Card>
      )}
    </div>
  )
}
