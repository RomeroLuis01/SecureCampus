import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle, Clock, Eye, FileText, RefreshCw, Search, XCircle } from 'lucide-react'
import { Card, Button, Badge, Modal, Table } from '../../components'
import type { Column } from '../../components'
import { useAuth } from '../../context/AuthContext'
import {
  AuthApiError,
  getJefeSolicitudes,
  getJefeSolicitud,
  resolverJefeSolicitud,
  type JefeSolicitudItem,
  type JefeSolicitudDetalle,
  type JefeSolicitudEstado,
  type JefeSolicitudDestino,
} from '../../services'
import {
  solicitudEstadoBadge,
  SOLICITUD_ESTADO_LABEL,
  accionesSolicitud,
  MOTIVO_RECHAZO_MIN,
  formatFechaHora,
} from './jefeViewHelpers'

/**
 * Solicitudes académicas de los alumnos de la carrera del jefe (Fase 3).
 *
 * Seguridad: la página no decide nada. La carrera, quién resuelve y si la transición es válida
 * los determina el servidor; aquí solo se muestran las acciones razonables y los errores reales
 * (403 otra carrera, 409 estado final, 400 motivo faltante). El texto del alumno se pinta como
 * texto (React lo escapa), nunca como HTML.
 */

type LoadError = { message: string; statusCode?: number } | null

function toLoadError(err: unknown, fallback: string): NonNullable<LoadError> {
  if (err instanceof AuthApiError) return { message: err.message, statusCode: err.status }
  return { message: err instanceof Error ? err.message : fallback }
}

const ErrorBox: React.FC<{ error: NonNullable<LoadError>; onRetry?: () => void }> = ({ error, onRetry }) => (
  <div
    role="alert"
    className="p-4 m-4 rounded border border-red-200 bg-red-50 text-red-800 text-xs flex items-center justify-between gap-3"
  >
    <span className="flex items-center gap-2">
      <AlertCircle className="w-4 h-4 shrink-0" />
      {error.message}
      {error.statusCode ? <span className="font-mono">({error.statusCode})</span> : null}
    </span>
    {onRetry && (
      <Button variant="secondary" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={onRetry}>
        Reintentar
      </Button>
    )}
  </div>
)

const FILTROS: Array<{ value: '' | JefeSolicitudEstado; label: string }> = [
  { value: '', label: 'Todas' },
  { value: 'PENDIENTE', label: 'Pendientes' },
  { value: 'EN_REVISION', label: 'En revisión' },
  { value: 'APROBADA', label: 'Aprobadas' },
  { value: 'RECHAZADA', label: 'Rechazadas' },
  { value: 'CANCELADA', label: 'Canceladas' },
]

const ACCION_LABEL: Record<JefeSolicitudDestino, string> = {
  EN_REVISION: 'Pasar a revisión',
  APROBADA: 'Aprobar',
  RECHAZADA: 'Rechazar',
}

export const JefeSolicitudesView: React.FC = () => {
  const { user, status } = useAuth()

  const [estadoFiltro, setEstadoFiltro] = useState<'' | JefeSolicitudEstado>('')
  const [busqueda, setBusqueda] = useState('')
  const [solicitudes, setSolicitudes] = useState<JefeSolicitudItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<LoadError>(null)
  const requestSeq = useRef(0)

  const [detalle, setDetalle] = useState<JefeSolicitudDetalle | null>(null)
  const [detalleLoading, setDetalleLoading] = useState(false)
  const [detalleError, setDetalleError] = useState<LoadError>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)

  const [accion, setAccion] = useState<JefeSolicitudDestino | null>(null)
  const [notas, setNotas] = useState('')
  const [accionError, setAccionError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const loadSolicitudes = useCallback(async (estado: '' | JefeSolicitudEstado) => {
    // Evita que una respuesta lenta de un filtro anterior sobrescriba la del filtro actual.
    const seq = ++requestSeq.current
    setIsLoading(true)
    setLoadError(null)
    try {
      const data = await getJefeSolicitudes(estado ? { estado } : {})
      if (seq === requestSeq.current) setSolicitudes(data)
    } catch (err) {
      if (seq === requestSeq.current) setLoadError(toLoadError(err, 'Error de conexión al consultar solicitudes.'))
    } finally {
      if (seq === requestSeq.current) setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (status === 'authenticated' && user) loadSolicitudes(estadoFiltro)
  }, [status, user, estadoFiltro, loadSolicitudes])

  const abrirDetalle = async (solicitudId: string) => {
    setIsModalOpen(true)
    setDetalle(null)
    setDetalleError(null)
    setAccion(null)
    setNotas('')
    setAccionError(null)
    setDetalleLoading(true)
    try {
      setDetalle(await getJefeSolicitud(solicitudId))
    } catch (err) {
      setDetalleError(toLoadError(err, 'Error de conexión al consultar el detalle.'))
    } finally {
      setDetalleLoading(false)
    }
  }

  const cerrarModal = () => {
    if (isSaving) return
    setIsModalOpen(false)
    setAccion(null)
  }

  const motivoInsuficiente = accion === 'RECHAZADA' && notas.trim().length < MOTIVO_RECHAZO_MIN

  const confirmarAccion = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!detalle || !accion || motivoInsuficiente) return
    setIsSaving(true)
    setAccionError(null)
    try {
      const actualizado = await resolverJefeSolicitud(detalle.solicitudId, accion, notas)
      setDetalle(actualizado)
      setAccion(null)
      setNotas('')
      setToast(`Solicitud ${actualizado.folio}: ${SOLICITUD_ESTADO_LABEL[actualizado.estado]}`)
      setTimeout(() => setToast(null), 4000)
      loadSolicitudes(estadoFiltro)
    } catch (err) {
      // 409 (ya resuelta por otro jefe), 403 (fuera de su carrera) o 400: se muestra el mensaje real.
      const e2 = toLoadError(err, 'Error de conexión al actualizar la solicitud.')
      setAccionError(e2.statusCode ? `${e2.message} (${e2.statusCode})` : e2.message)
    } finally {
      setIsSaving(false)
    }
  }

  const termino = busqueda.trim().toLowerCase()
  const filtradas = termino
    ? solicitudes.filter(
        (s) =>
          s.folio.toLowerCase().includes(termino) ||
          s.alumno.nombreCompleto.toLowerCase().includes(termino) ||
          (s.alumno.matricula ?? '').includes(termino) ||
          s.tipoNombre.toLowerCase().includes(termino)
      )
    : solicitudes

  const abiertas = solicitudes.filter((s) => s.estado === 'PENDIENTE' || s.estado === 'EN_REVISION').length

  const columns: Column<JefeSolicitudItem>[] = [
    {
      key: 'folio',
      title: 'Folio',
      render: (s) => <span className="font-mono font-bold text-xs text-primary">{s.folio}</span>,
    },
    {
      key: 'alumno',
      title: 'Alumno',
      render: (s) => (
        <div className="text-xs">
          <span className="font-semibold text-secondary block">{s.alumno.nombreCompleto}</span>
          <span className="font-mono text-[10px] text-secondary-slate">
            {s.alumno.matricula ?? 'Sin matrícula'} · {s.alumno.carreraCodigo}
          </span>
        </div>
      ),
    },
    {
      key: 'tipo',
      title: 'Trámite',
      render: (s) => <span className="text-xs text-secondary">{s.tipoNombre}</span>,
    },
    {
      key: 'fecha',
      title: 'Solicitada',
      render: (s) => <span className="text-xs text-secondary-slate">{formatFechaHora(s.solicitadaEn)}</span>,
    },
    {
      key: 'estado',
      title: 'Estado',
      render: (s) => (
        <Badge variant={solicitudEstadoBadge(s.estado)} className="text-[10px]">
          {SOLICITUD_ESTADO_LABEL[s.estado]}
        </Badge>
      ),
    },
    {
      key: 'acciones',
      title: '',
      align: 'right',
      render: (s) => (
        <Button
          variant="secondary"
          size="sm"
          leftIcon={<Eye className="w-3.5 h-3.5" />}
          onClick={() => abrirDetalle(s.solicitudId)}
          aria-label={`Ver solicitud ${s.folio}`}
        >
          Revisar
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6 font-sans" data-testid="jefe-solicitudes">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-secondary flex items-center gap-2">
            <FileText className="w-5 h-5 text-primary" />
            Solicitudes académicas
          </h1>
          <p className="text-xs text-secondary-slate mt-1">
            Trámites de los alumnos de su carrera. Abiertas:{' '}
            <span className="font-bold font-mono text-secondary">{isLoading ? '—' : abiertas}</span>
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          onClick={() => loadSolicitudes(estadoFiltro)}
        >
          Actualizar
        </Button>
      </div>

      {toast && (
        <div
          role="status"
          className="p-3 rounded border border-green-200 bg-green-50 text-green-800 text-xs flex items-center gap-2"
        >
          <CheckCircle className="w-4 h-4" />
          {toast}
        </div>
      )}

      <Card className="border border-border shadow-sm">
        <div className="p-4 border-b border-border flex flex-col md:flex-row md:items-center gap-3 justify-between">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filtrar por estado">
            {FILTROS.map((f) => (
              <button
                key={f.value || 'todas'}
                type="button"
                role="tab"
                aria-selected={estadoFiltro === f.value}
                onClick={() => setEstadoFiltro(f.value)}
                className={`px-3 py-1 rounded text-xs font-semibold border transition-colors ${
                  estadoFiltro === f.value
                    ? 'bg-primary text-white border-primary'
                    : 'bg-white text-secondary-slate border-border hover:bg-gray-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="relative w-full md:w-72">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary-slate" />
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar folio, alumno, matrícula o trámite"
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
              aria-label="Buscar solicitudes"
            />
          </div>
        </div>

        {loadError ? (
          <ErrorBox error={loadError} onRetry={() => loadSolicitudes(estadoFiltro)} />
        ) : (
          <Table
            columns={columns}
            data={filtradas}
            isLoading={isLoading}
            rowKey={(s) => s.solicitudId}
            emptyMessage="No hay solicitudes de alumnos de su carrera con este filtro."
          />
        )}
      </Card>

      <Modal
        isOpen={isModalOpen}
        onClose={cerrarModal}
        title={detalle ? `Solicitud ${detalle.folio}` : 'Detalle de solicitud'}
        size="lg"
      >
        {detalleLoading && (
          <p className="text-xs text-secondary-slate" data-testid="jefe-solicitud-loading">
            Cargando detalle…
          </p>
        )}
        {detalleError && <ErrorBox error={detalleError} />}

        {detalle && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <span className="text-[10px] uppercase font-bold text-secondary-slate">Alumno</span>
                <p className="font-semibold text-secondary">{detalle.alumno.nombreCompleto}</p>
                <p className="font-mono text-secondary-slate">
                  {detalle.alumno.matricula ?? 'Sin matrícula'} · {detalle.alumno.correo}
                </p>
                <p className="text-secondary-slate">{detalle.alumno.carreraNombre}</p>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-secondary-slate">Trámite</span>
                <p className="font-semibold text-secondary">{detalle.tipoNombre}</p>
                <p className="text-secondary-slate">Solicitada: {formatFechaHora(detalle.solicitadaEn)}</p>
                <div className="mt-1">
                  <Badge variant={solicitudEstadoBadge(detalle.estado)} className="text-[10px]">
                    {SOLICITUD_ESTADO_LABEL[detalle.estado]}
                  </Badge>
                </div>
              </div>
            </div>

            <div className="p-3 rounded border border-border bg-gray-50">
              <span className="text-[10px] uppercase font-bold text-secondary-slate">Comentario del alumno</span>
              <p className="text-secondary whitespace-pre-wrap break-words" data-testid="jefe-solicitud-observaciones">
                {detalle.observaciones || 'Sin comentarios.'}
              </p>
            </div>

            {detalle.resueltaEn && (
              <div className="p-3 rounded border border-border">
                <span className="text-[10px] uppercase font-bold text-secondary-slate">Resolución</span>
                <p className="text-secondary">
                  {formatFechaHora(detalle.resueltaEn)} · {detalle.resueltaPor ?? '—'}
                </p>
                {detalle.notasResolucion && (
                  <p className="text-secondary whitespace-pre-wrap break-words mt-1">{detalle.notasResolucion}</p>
                )}
              </div>
            )}

            <div>
              <span className="text-[10px] uppercase font-bold text-secondary-slate flex items-center gap-1">
                <Clock className="w-3 h-3" /> Historial
              </span>
              <ol className="mt-2 space-y-2 border-l border-border pl-3">
                {detalle.historial.map((h, i) => (
                  <li key={`${h.cambiadoEn}-${i}`}>
                    <span className="font-semibold text-secondary">
                      {h.estadoAnterior ? `${SOLICITUD_ESTADO_LABEL[h.estadoAnterior]} → ` : ''}
                      {SOLICITUD_ESTADO_LABEL[h.estadoNuevo]}
                    </span>
                    <span className="text-secondary-slate">
                      {' '}
                      · {formatFechaHora(h.cambiadoEn)} · {h.cambiadoPor ?? 'Sistema'}
                    </span>
                    {h.notas && <p className="text-secondary-slate whitespace-pre-wrap break-words">{h.notas}</p>}
                  </li>
                ))}
              </ol>
            </div>

            {accionesSolicitud(detalle.estado).length > 0 && !accion && (
              <div className="flex flex-wrap gap-2 justify-end pt-2 border-t border-border">
                {accionesSolicitud(detalle.estado).map((a) => (
                  <Button
                    key={a}
                    variant={a === 'RECHAZADA' ? 'danger' : a === 'APROBADA' ? 'primary' : 'secondary'}
                    size="sm"
                    leftIcon={
                      a === 'APROBADA' ? (
                        <CheckCircle className="w-3.5 h-3.5" />
                      ) : a === 'RECHAZADA' ? (
                        <XCircle className="w-3.5 h-3.5" />
                      ) : (
                        <Clock className="w-3.5 h-3.5" />
                      )
                    }
                    onClick={() => {
                      setAccion(a)
                      setNotas('')
                      setAccionError(null)
                    }}
                  >
                    {ACCION_LABEL[a]}
                  </Button>
                ))}
              </div>
            )}

            {accion && (
              <form onSubmit={confirmarAccion} className="space-y-2 pt-2 border-t border-border">
                <label htmlFor="jefe-solicitud-notas" className="font-semibold text-secondary block">
                  {accion === 'RECHAZADA'
                    ? `Motivo del rechazo (obligatorio, mínimo ${MOTIVO_RECHAZO_MIN} caracteres)`
                    : 'Nota para el alumno (opcional)'}
                </label>
                <textarea
                  id="jefe-solicitud-notas"
                  value={notas}
                  onChange={(e) => setNotas(e.target.value)}
                  maxLength={1000}
                  rows={3}
                  className="w-full p-2 text-xs border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <div className="flex justify-between text-[10px] text-secondary-slate">
                  <span>{motivoInsuficiente ? 'El motivo es obligatorio para rechazar.' : ''}</span>
                  <span>{notas.length}/1000</span>
                </div>
                {accionError && (
                  <p role="alert" className="text-red-700 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" /> {accionError}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" type="button" onClick={() => setAccion(null)} disabled={isSaving}>
                    Cancelar
                  </Button>
                  <Button
                    variant={accion === 'RECHAZADA' ? 'danger' : 'primary'}
                    type="submit"
                    disabled={isSaving || motivoInsuficiente}
                  >
                    {isSaving ? 'Guardando…' : `Confirmar: ${ACCION_LABEL[accion]}`}
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
