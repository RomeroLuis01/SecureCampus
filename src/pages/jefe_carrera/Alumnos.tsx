import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle, Eye, GraduationCap, RefreshCw, Search, UserMinus, UserPlus } from 'lucide-react'
import { Card, Button, Badge, Modal, Select, Table } from '../../components'
import type { Column } from '../../components'
import { useAuth } from '../../context/AuthContext'
import {
  AuthApiError,
  getJefeAlumnos,
  getJefeAlumno,
  getJefeGrupos,
  inscribirJefeAlumno,
  retirarJefeInscripcion,
  type JefeAlumnoItem,
  type JefeAlumnoDetalle,
  type JefeAlumnoEstado,
  type JefeGrupo,
  type JefePeriodo,
} from '../../services'
import {
  alumnoEstadoBadge,
  inscripcionEstadoBadge,
  puedeRetirarse,
  formatHorarios,
  formatFechaHora,
} from './jefeViewHelpers'

/**
 * Alumnos e inscripciones de la carrera del jefe (Fase 5).
 *
 * La página no decide nada de seguridad: la carrera sale de la sesión y el servidor valida
 * duplicidad, cupo, periodo abierto, estado del alumno y choques de horario (409 con su mensaje).
 * Retirar es un cambio a CANCELADA: la inscripción y su historial se conservan.
 */

type UiError = { message: string; statusCode?: number } | null

function toUiError(err: unknown, fallback: string): NonNullable<UiError> {
  if (err instanceof AuthApiError) return { message: err.message, statusCode: err.status }
  return { message: err instanceof Error ? err.message : fallback }
}

const ErrorLine: React.FC<{ error: NonNullable<UiError> }> = ({ error }) => (
  <p role="alert" className="text-xs text-red-700 flex items-center gap-1">
    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
    {error.message}
    {error.statusCode ? <span className="font-mono">({error.statusCode})</span> : null}
  </p>
)

const FILTROS: Array<{ value: '' | JefeAlumnoEstado; label: string }> = [
  { value: '', label: 'Todos' },
  { value: 'ACTIVO', label: 'Activos' },
  { value: 'INACTIVO', label: 'Inactivos' },
  { value: 'EGRESADO', label: 'Egresados' },
  { value: 'BAJA', label: 'Baja' },
]

const periodoAbierto = (estado: string) => estado === 'PLANEADO' || estado === 'ACTIVO'

export const JefeAlumnosView: React.FC = () => {
  const { user, status } = useAuth()

  const [alumnos, setAlumnos] = useState<JefeAlumnoItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<UiError>(null)
  const [estadoFiltro, setEstadoFiltro] = useState<'' | JefeAlumnoEstado>('')
  const [busqueda, setBusqueda] = useState('')
  const [toast, setToast] = useState<string | null>(null)
  const seq = useRef(0)

  // Grupos abiertos del periodo activo (para inscribir)
  const [grupos, setGrupos] = useState<JefeGrupo[]>([])
  const [periodo, setPeriodo] = useState<JefePeriodo | null>(null)

  // Detalle
  const [detalleOpen, setDetalleOpen] = useState(false)
  const [detalle, setDetalle] = useState<JefeAlumnoDetalle | null>(null)
  const [detalleError, setDetalleError] = useState<UiError>(null)
  const [accionError, setAccionError] = useState<UiError>(null)
  const [grupoSel, setGrupoSel] = useState('')
  const [confirmarRetiro, setConfirmarRetiro] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const detalleSeq = useRef(0)

  const notify = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 4000)
  }

  const loadAlumnos = useCallback(async (q: string, estado: '' | JefeAlumnoEstado) => {
    const n = ++seq.current
    setIsLoading(true)
    setLoadError(null)
    try {
      const data = await getJefeAlumnos({ q, estado: estado || undefined })
      if (n === seq.current) setAlumnos(data)
    } catch (err) {
      if (n === seq.current) setLoadError(toUiError(err, 'Error de conexión al consultar los alumnos.'))
    } finally {
      if (n === seq.current) setIsLoading(false)
    }
  }, [])

  const loadGrupos = useCallback(async () => {
    try {
      const data = await getJefeGrupos()
      setGrupos(data.grupos)
      setPeriodo(data.periodo)
    } catch {
      // Sin grupos no se ofrece inscribir; la consulta de alumnos sigue funcionando.
      setGrupos([])
    }
  }, [])

  useEffect(() => {
    if (status === 'authenticated' && user) {
      loadAlumnos('', '')
      loadGrupos()
    }
  }, [status, user, loadAlumnos, loadGrupos])

  const buscar = (e: React.FormEvent) => {
    e.preventDefault()
    loadAlumnos(busqueda, estadoFiltro)
  }

  const cambiarFiltro = (estado: '' | JefeAlumnoEstado) => {
    setEstadoFiltro(estado)
    loadAlumnos(busqueda, estado)
  }

  const cargarDetalle = async (alumnoId: string) => {
    const n = ++detalleSeq.current
    try {
      const d = await getJefeAlumno(alumnoId)
      if (n === detalleSeq.current) setDetalle(d)
    } catch (err) {
      if (n === detalleSeq.current) setDetalleError(toUiError(err, 'Error de conexión al consultar el alumno.'))
    }
  }

  const abrirAlumno = (alumnoId: string) => {
    setDetalleOpen(true)
    setDetalle(null)
    setDetalleError(null)
    setAccionError(null)
    setGrupoSel('')
    setConfirmarRetiro(null)
    cargarDetalle(alumnoId)
  }

  const ejecutar = async (accion: () => Promise<unknown>, okMsg: string) => {
    if (!detalle) return
    setIsSaving(true)
    setAccionError(null)
    try {
      await accion()
      setGrupoSel('')
      setConfirmarRetiro(null)
      notify(okMsg)
      await cargarDetalle(detalle.alumnoId)
      loadAlumnos(busqueda, estadoFiltro)
      loadGrupos()
    } catch (err) {
      setAccionError(toUiError(err, 'Error de conexión.'))
    } finally {
      setIsSaving(false)
    }
  }

  const columns: Column<JefeAlumnoItem>[] = [
    {
      key: 'alumno',
      title: 'Alumno',
      render: (a) => (
        <div className="text-xs">
          <span className="font-semibold text-secondary block">{a.nombreCompleto}</span>
          <span className="text-[10px] text-secondary-slate">{a.correo}</span>
        </div>
      ),
    },
    {
      key: 'matricula',
      title: 'Matrícula',
      render: (a) => <span className="font-mono text-xs text-secondary">{a.matricula}</span>,
    },
    {
      key: 'cursando',
      title: 'Cursando',
      isNumeric: true,
      render: (a) => <span className="font-mono text-xs">{a.inscripcionesVigentes}</span>,
    },
    {
      key: 'estado',
      title: 'Estado',
      render: (a) => (
        <Badge variant={alumnoEstadoBadge(a.estado)} className="text-[10px]">
          {a.estado}
        </Badge>
      ),
    },
    {
      key: 'acciones',
      title: '',
      align: 'right',
      render: (a) => (
        <Button
          variant="ghost"
          size="sm"
          leftIcon={<Eye className="w-3.5 h-3.5" />}
          onClick={() => abrirAlumno(a.alumnoId)}
          aria-label={`Ver inscripciones de ${a.nombreCompleto}`}
        >
          Ver
        </Button>
      ),
    },
  ]

  const gruposAbiertos = grupos.filter((g) => g.estado === 'ABIERTO')

  return (
    <div className="space-y-6 font-sans" data-testid="jefe-alumnos">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-secondary flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-primary" />
            Alumnos e inscripciones
          </h1>
          <p className="text-xs text-secondary-slate mt-1">
            Alumnos con carrera vigente en su jefatura · {alumnos.length} resultados
            {periodo ? ` · periodo ${periodo.codigo}` : ''}
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          onClick={() => loadAlumnos(busqueda, estadoFiltro)}
          disabled={isLoading}
        >
          Actualizar
        </Button>
      </div>

      {toast && (
        <div role="status" className="p-3 rounded border border-green-200 bg-green-50 text-green-800 text-xs flex items-center gap-2">
          <CheckCircle className="w-4 h-4" />
          {toast}
        </div>
      )}

      <Card className="border border-border shadow-sm">
        <div className="p-4 border-b border-border flex flex-col md:flex-row md:items-end md:justify-between gap-3">
          <div className="w-40">
            <Select label="Estado" value={estadoFiltro} onChange={(e) => cambiarFiltro(e.target.value as '' | JefeAlumnoEstado)} options={FILTROS} />
          </div>
          <form onSubmit={buscar} className="flex gap-2 w-full md:w-96">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary-slate" />
              <input
                type="search"
                value={busqueda}
                maxLength={100}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Matrícula, nombre o correo"
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
                aria-label="Buscar alumnos"
              />
            </div>
            <Button variant="secondary" size="sm" type="submit">
              Buscar
            </Button>
          </form>
        </div>
        {loadError ? (
          <div className="p-4 flex items-center justify-between gap-3">
            <ErrorLine error={loadError} />
            <Button variant="secondary" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => loadAlumnos(busqueda, estadoFiltro)}>
              Reintentar
            </Button>
          </div>
        ) : (
          <Table
            columns={columns}
            data={alumnos}
            isLoading={isLoading}
            rowKey={(a) => a.alumnoId}
            emptyMessage="No hay alumnos de su carrera con ese criterio."
          />
        )}
      </Card>

      <Modal
        isOpen={detalleOpen}
        onClose={() => !isSaving && setDetalleOpen(false)}
        title={detalle ? `${detalle.nombreCompleto} · ${detalle.matricula}` : 'Alumno'}
        size="xl"
      >
        {!detalle && !detalleError && <p className="text-xs text-secondary-slate">Cargando alumno…</p>}
        {detalleError && <ErrorLine error={detalleError} />}

        {detalle && (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap gap-4 items-center">
              <Badge variant={alumnoEstadoBadge(detalle.estado)} className="text-[10px]">{detalle.estado}</Badge>
              <span className="text-secondary-slate">{detalle.correo}</span>
              <span className="text-secondary-slate">{detalle.carreraCodigo} · {detalle.carreraNombre}</span>
            </div>

            {accionError && <ErrorLine error={accionError} />}

            {/* Inscribir */}
            <section className="space-y-2">
              <h3 className="text-[11px] uppercase font-bold text-secondary-slate">Inscribir en un grupo</h3>
              {detalle.estado !== 'ACTIVO' ? (
                <p className="text-secondary-slate">Solo los alumnos ACTIVOS pueden inscribirse.</p>
              ) : gruposAbiertos.length === 0 ? (
                <p className="text-secondary-slate">No hay grupos ABIERTOS en el periodo actual.</p>
              ) : (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex-1 min-w-[18rem]">
                    <Select
                      label={`Grupos abiertos${periodo ? ` (${periodo.codigo})` : ''}`}
                      value={grupoSel}
                      onChange={(e) => setGrupoSel(e.target.value)}
                      options={[
                        { value: '', label: 'Seleccione…' },
                        ...gruposAbiertos.map((g) => ({
                          value: g.grupoId,
                          label: `${g.claveGrupo} · ${g.materia.nombre} · ${formatHorarios(g.horarios)} · ${g.inscritos}/${g.cupoMaximo ?? '∞'}`,
                        })),
                      ]}
                    />
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!grupoSel || isSaving}
                    leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                    onClick={() => ejecutar(() => inscribirJefeAlumno(grupoSel, detalle.alumnoId), 'Alumno inscrito')}
                  >
                    Inscribir
                  </Button>
                </div>
              )}
              <p className="text-[11px] text-secondary-slate">
                El servidor rechaza: misma materia ya cursada en el periodo, grupo sin cupo, periodo cerrado y choque de horario con sus otros grupos.
              </p>
            </section>

            {/* Inscripciones */}
            <section className="space-y-2">
              <h3 className="text-[11px] uppercase font-bold text-secondary-slate">Inscripciones</h3>
              {detalle.inscripciones.length === 0 ? (
                <p className="text-secondary-slate">Sin inscripciones registradas en su carrera.</p>
              ) : (
                <ul className="space-y-2">
                  {detalle.inscripciones.map((i) => {
                    const retirable = puedeRetirarse(i.estado) && periodoAbierto(i.periodo.estado)
                    return (
                      <li key={i.inscripcionId} className="p-2 rounded border border-border space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            <span className="font-mono text-primary font-bold">{i.grupo.claveGrupo}</span>{' '}
                            <span className="font-semibold text-secondary">{i.materia.nombre}</span>{' '}
                            <span className="text-secondary-slate">({i.materia.codigo} · {i.periodo.codigo})</span>
                          </span>
                          <span className="flex items-center gap-2">
                            <Badge variant={inscripcionEstadoBadge(i.estado)} className="text-[10px]">{i.estado}</Badge>
                            {retirable &&
                              (confirmarRetiro === i.inscripcionId ? (
                                <Button variant="danger" size="sm" disabled={isSaving} leftIcon={<UserMinus className="w-3.5 h-3.5" />}
                                  onClick={() => ejecutar(() => retirarJefeInscripcion(i.grupo.grupoId, i.inscripcionId), `Alumno retirado de ${i.grupo.claveGrupo}`)}>
                                  Confirmar retiro
                                </Button>
                              ) : (
                                <Button variant="ghost" size="sm" disabled={isSaving} leftIcon={<UserMinus className="w-3.5 h-3.5" />}
                                  onClick={() => setConfirmarRetiro(i.inscripcionId)}>
                                  Retirar
                                </Button>
                              ))}
                          </span>
                        </div>
                        {i.historial.length > 0 && (
                          <details className="text-secondary-slate">
                            <summary className="cursor-pointer select-none">Historial ({i.historial.length})</summary>
                            <ul className="pl-3 mt-1 border-l border-border space-y-0.5">
                              {i.historial.map((h, idx) => (
                                <li key={idx}>
                                  {h.estadoAnterior ?? '—'} → {h.estadoNuevo} · {formatFechaHora(h.cambiadoEn)}
                                  {h.cambiadoPor ? ` · ${h.cambiadoPor}` : ''}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
              <p className="text-[11px] text-secondary-slate">
                Retirar cambia la inscripción a CANCELADA (no se borra) y no es posible si ya tiene calificaciones capturadas.
              </p>
            </section>
          </div>
        )}
      </Modal>
    </div>
  )
}
