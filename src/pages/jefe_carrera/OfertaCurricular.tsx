import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, BookPlus, Calendar, CheckCircle, Clock, Download, PlusCircle, RefreshCw, Search, Settings, UserMinus, UserPlus } from 'lucide-react'
import { Card, Button, Badge, Modal, Input, Select, Table } from '../../components'
import type { Column } from '../../components'
import { useAuth } from '../../context/AuthContext'
import {
  AuthApiError,
  getJefeGrupos,
  getJefeCatalogos,
  getJefeProfesores,
  getJefeGrupoDetalle,
  crearJefeGrupo,
  actualizarJefeGrupo,
  asignarJefeProfesor,
  revocarJefeAsignacion,
  agregarJefeSesion,
  editarJefeSesion,
  crearJefeMateria,
  getJefeInscripcionesGrupo,
  descargarJefeListaGrupo,
  type JefeInscripcionesGrupo,
  type JefeGrupo,
  type JefeGrupoEstado,
  type JefeCatalogos,
  type JefeProfesor,
  type JefeGrupoDetalle,
  type JefePeriodo,
} from '../../services'
import {
  grupoEstadoBadge,
  formatHorarios,
  formatAulas,
  ocupacionPct,
  GRUPO_TRANSICIONES,
  DIA_OPCIONES,
  nombreDia,
  formatFechaHora,
  inscripcionEstadoBadge,
  puedeDescargarLista,
  guardarArchivo,
} from './jefeViewHelpers'

/**
 * Oferta curricular y horarios del Jefe de Carrera (Fase 4).
 *
 * La página solo presenta datos y acciones; todas las reglas (ámbito de carrera, choques de
 * aula/grupo/profesor, cupo >= inscritos, transiciones de estado, periodo abierto) las valida el
 * servidor y aquí se muestran sus mensajes reales (400/403/404/409).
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

const ESTADO_ACCION: Record<JefeGrupoEstado, string> = {
  PLANEADO: 'Volver a planeado',
  ABIERTO: 'Abrir grupo',
  CERRADO: 'Cerrar grupo',
  CANCELADO: 'Cancelar grupo',
}

const periodoEditable = (estado: string) => estado === 'PLANEADO' || estado === 'ACTIVO'

const emptySesion = { diaSemana: 1, horaInicio: '07:00', horaFin: '09:00', aula: '' }

export const CurricularOfferView: React.FC = () => {
  const { user, status } = useAuth()

  // Catálogos y listado
  const [catalogos, setCatalogos] = useState<JefeCatalogos | null>(null)
  const [profesores, setProfesores] = useState<JefeProfesor[]>([])
  const [periodoId, setPeriodoId] = useState<string>('')
  const [periodo, setPeriodo] = useState<JefePeriodo | null>(null)
  const [grupos, setGrupos] = useState<JefeGrupo[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<UiError>(null)
  const [busqueda, setBusqueda] = useState('')
  const [toast, setToast] = useState<string | null>(null)
  const seq = useRef(0)

  // Modales de alta
  const [grupoModal, setGrupoModal] = useState(false)
  const [nuevoGrupo, setNuevoGrupo] = useState({ carreraMateriaId: '', periodoAcademicoId: '', claveGrupo: '', cupoMaximo: '30', numeroParciales: '3' })
  const [materiaModal, setMateriaModal] = useState(false)
  const [nuevaMateria, setNuevaMateria] = useState({ codigo: '', nombre: '', creditos: '5', semestre: '', esObligatoria: true })
  const [formError, setFormError] = useState<UiError>(null)
  const [isSaving, setIsSaving] = useState(false)

  // Panel de gestión de un grupo
  const [detalle, setDetalle] = useState<JefeGrupoDetalle | null>(null)
  const [detalleOpen, setDetalleOpen] = useState(false)
  const [detalleError, setDetalleError] = useState<UiError>(null)
  const [accionError, setAccionError] = useState<UiError>(null)
  const [config, setConfig] = useState({ cupoMaximo: '', numeroParciales: '' })
  const [profesorSel, setProfesorSel] = useState('')
  const [confirmar, setConfirmar] = useState<string | null>(null)
  const [sesionForm, setSesionForm] = useState(emptySesion)
  const [editandoSesion, setEditandoSesion] = useState<string | null>(null)
  const [inscritos, setInscritos] = useState<JefeInscripcionesGrupo | null>(null)

  // Descarga de la lista del grupo (CSV)
  const [descargando, setDescargando] = useState<string | null>(null)
  const [descargaError, setDescargaError] = useState<UiError>(null)
  const puedeLista = puedeDescargarLista(user?.permisos)

  const notify = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 4000)
  }

  /** Descarga la lista del grupo. El servidor valida permiso y ámbito; aquí solo se muestra el resultado real. */
  const descargarLista = async (grupoId: string) => {
    setDescargando(grupoId)
    setDescargaError(null)
    try {
      const { blob, nombreArchivo } = await descargarJefeListaGrupo(grupoId)
      guardarArchivo(blob, nombreArchivo)
      notify(`Lista descargada: ${nombreArchivo}`)
    } catch (err) {
      setDescargaError(toUiError(err, 'Error de conexión al descargar la lista.'))
    } finally {
      setDescargando(null)
    }
  }

  const loadGrupos = useCallback(async (pid: string) => {
    const n = ++seq.current
    setIsLoading(true)
    setLoadError(null)
    try {
      const data = await getJefeGrupos(pid || undefined)
      if (n !== seq.current) return
      setGrupos(data.grupos)
      setPeriodo(data.periodo)
      if (!pid && data.periodo) setPeriodoId(data.periodo.periodoAcademicoId)
    } catch (err) {
      if (n === seq.current) setLoadError(toUiError(err, 'Error de conexión al consultar los grupos.'))
    } finally {
      if (n === seq.current) setIsLoading(false)
    }
  }, [])

  const loadCatalogos = useCallback(async () => {
    try {
      const [cat, profs] = await Promise.all([getJefeCatalogos(), getJefeProfesores()])
      setCatalogos(cat)
      setProfesores(profs)
    } catch (err) {
      setLoadError(toUiError(err, 'Error de conexión al consultar los catálogos.'))
    }
  }, [])

  useEffect(() => {
    if (status === 'authenticated' && user) {
      loadCatalogos()
      loadGrupos('')
    }
  }, [status, user, loadCatalogos, loadGrupos])

  const cambiarPeriodo = (pid: string) => {
    setPeriodoId(pid)
    loadGrupos(pid)
  }

  // ---- Panel de gestión -------------------------------------------------------
  const aplicarDetalle = (d: JefeGrupoDetalle) => {
    setDetalle(d)
    setConfig({ cupoMaximo: d.cupoMaximo === null ? '' : String(d.cupoMaximo), numeroParciales: String(d.numeroParciales) })
  }

  const abrirGrupo = async (grupoId: string) => {
    setDetalleOpen(true)
    setDetalle(null)
    setDetalleError(null)
    setAccionError(null)
    setConfirmar(null)
    setEditandoSesion(null)
    setSesionForm(emptySesion)
    setProfesorSel('')
    setInscritos(null)
    setDescargaError(null)
    try {
      aplicarDetalle(await getJefeGrupoDetalle(grupoId))
    } catch (err) {
      setDetalleError(toUiError(err, 'Error de conexión al consultar el grupo.'))
      return
    }
    // Lista de inscritos (solo consulta; inscribir/retirar se hace en "Alumnos e inscripciones").
    getJefeInscripcionesGrupo(grupoId).then(setInscritos).catch(() => setInscritos(null))
  }

  /** Ejecuta una acción del panel, muestra el error real o refresca panel + listado. */
  const ejecutar = async (accion: () => Promise<JefeGrupoDetalle | unknown>, okMsg: string) => {
    if (!detalle) return
    setIsSaving(true)
    setAccionError(null)
    try {
      const r = await accion()
      const d = r && typeof r === 'object' && 'sesiones' in (r as object) ? (r as JefeGrupoDetalle) : await getJefeGrupoDetalle(detalle.grupoId)
      aplicarDetalle(d)
      setConfirmar(null)
      setEditandoSesion(null)
      setSesionForm(emptySesion)
      setProfesorSel('')
      notify(okMsg)
      loadGrupos(periodoId)
    } catch (err) {
      setAccionError(toUiError(err, 'Error de conexión.'))
    } finally {
      setIsSaving(false)
    }
  }

  const guardarConfig = (e: React.FormEvent) => {
    e.preventDefault()
    if (!detalle) return
    const cambios: { cupoMaximo?: number | null; numeroParciales?: number } = {}
    const cupo = config.cupoMaximo.trim() === '' ? null : Number(config.cupoMaximo)
    if (cupo !== detalle.cupoMaximo) cambios.cupoMaximo = cupo
    const parciales = Number(config.numeroParciales)
    if (parciales !== detalle.numeroParciales) cambios.numeroParciales = parciales
    if (Object.keys(cambios).length === 0) {
      setAccionError({ message: 'No hay cambios que guardar.' })
      return
    }
    ejecutar(() => actualizarJefeGrupo(detalle.grupoId, cambios), `Grupo ${detalle.claveGrupo} actualizado`)
  }

  const guardarSesion = (e: React.FormEvent) => {
    e.preventDefault()
    if (!detalle) return
    const payload = {
      diaSemana: Number(sesionForm.diaSemana),
      horaInicio: sesionForm.horaInicio,
      horaFin: sesionForm.horaFin,
      aula: sesionForm.aula.trim() === '' ? null : sesionForm.aula,
    }
    if (editandoSesion) {
      ejecutar(() => editarJefeSesion(detalle.grupoId, editandoSesion, payload), 'Sesión actualizada')
    } else {
      ejecutar(() => agregarJefeSesion(detalle.grupoId, payload), 'Sesión agregada')
    }
  }

  // ---- Altas --------------------------------------------------------------------
  const abrirNuevoGrupo = () => {
    setFormError(null)
    const pAbierto = catalogos?.periodos.find((p) => p.periodoAcademicoId === periodoId && periodoEditable(p.estado))
    setNuevoGrupo({
      carreraMateriaId: '',
      periodoAcademicoId: pAbierto?.periodoAcademicoId ?? '',
      claveGrupo: '',
      cupoMaximo: '30',
      numeroParciales: '3',
    })
    setGrupoModal(true)
  }

  const crearGrupo = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSaving(true)
    setFormError(null)
    try {
      const g = await crearJefeGrupo({
        carreraMateriaId: nuevoGrupo.carreraMateriaId,
        periodoAcademicoId: nuevoGrupo.periodoAcademicoId,
        claveGrupo: nuevoGrupo.claveGrupo.trim(),
        cupoMaximo: nuevoGrupo.cupoMaximo.trim() === '' ? null : Number(nuevoGrupo.cupoMaximo),
        numeroParciales: Number(nuevoGrupo.numeroParciales),
      })
      setGrupoModal(false)
      notify(`Grupo ${g.claveGrupo} creado`)
      cambiarPeriodo(nuevoGrupo.periodoAcademicoId)
    } catch (err) {
      setFormError(toUiError(err, 'Error de conexión al crear el grupo.'))
    } finally {
      setIsSaving(false)
    }
  }

  const crearMateria = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSaving(true)
    setFormError(null)
    try {
      const m = await crearJefeMateria({
        codigo: nuevaMateria.codigo.trim(),
        nombre: nuevaMateria.nombre.trim(),
        creditos: Number(nuevaMateria.creditos),
        semestre: nuevaMateria.semestre.trim() === '' ? null : Number(nuevaMateria.semestre),
        esObligatoria: nuevaMateria.esObligatoria,
      })
      setMateriaModal(false)
      notify(`Materia ${m.codigo} agregada al plan de ${m.carreraCodigo}`)
      loadCatalogos()
    } catch (err) {
      setFormError(toUiError(err, 'Error de conexión al dar de alta la materia.'))
    } finally {
      setIsSaving(false)
    }
  }

  // ---- Vista --------------------------------------------------------------------
  const termino = busqueda.trim().toLowerCase()
  const filtrados = termino
    ? grupos.filter(
        (g) =>
          g.claveGrupo.toLowerCase().includes(termino) ||
          g.materia.nombre.toLowerCase().includes(termino) ||
          g.materia.codigo.toLowerCase().includes(termino) ||
          (g.profesor?.nombreCompleto ?? '').toLowerCase().includes(termino)
      )
    : grupos

  const sinProfesor = grupos.filter((g) => !g.profesor && g.estado !== 'CANCELADO').length
  const sinHorario = grupos.filter((g) => g.horarios.length === 0 && g.estado !== 'CANCELADO').length

  const columns: Column<JefeGrupo>[] = [
    {
      key: 'clave',
      title: 'Grupo',
      render: (g) => (
        <div className="text-xs">
          <span className="font-mono font-bold text-primary block">{g.claveGrupo}</span>
          <span className="text-[10px] text-secondary-slate">Sem. {g.materia.semestre ?? '—'}</span>
        </div>
      ),
    },
    {
      key: 'materia',
      title: 'Materia',
      render: (g) => (
        <div className="text-xs">
          <span className="font-semibold text-secondary block">{g.materia.nombre}</span>
          <span className="font-mono text-[10px] text-secondary-slate">{g.materia.codigo}</span>
        </div>
      ),
    },
    {
      key: 'profesor',
      title: 'Profesor titular',
      render: (g) =>
        g.profesor ? (
          <span className="text-xs text-secondary">{g.profesor.nombreCompleto}</span>
        ) : (
          <Badge variant="warning" className="text-[10px]">Sin asignar</Badge>
        ),
    },
    {
      key: 'horario',
      title: 'Horario / Aula',
      render: (g) => (
        <div className="text-xs">
          <span className="text-secondary block">{formatHorarios(g.horarios)}</span>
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
    {
      key: 'acciones',
      title: '',
      align: 'right',
      render: (g) => (
        <div className="flex justify-end gap-2">
          {puedeLista && (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<Download className="w-3.5 h-3.5" />}
              onClick={() => descargarLista(g.grupoId)}
              disabled={descargando !== null}
              aria-label={`Descargar lista del grupo ${g.claveGrupo}`}
            >
              {descargando === g.grupoId ? 'Descargando…' : 'Lista'}
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Settings className="w-3.5 h-3.5" />}
            onClick={() => abrirGrupo(g.grupoId)}
            aria-label={`Gestionar grupo ${g.claveGrupo}`}
          >
            Gestionar
          </Button>
        </div>
      ),
    },
  ]

  const editable =
    !!detalle && detalle.estado !== 'CERRADO' && detalle.estado !== 'CANCELADO' && periodoEditable(detalle.periodo.estado)
  const periodosAbiertos = (catalogos?.periodos ?? []).filter((p) => periodoEditable(p.estado))
  const materiasActivas = (catalogos?.materias ?? []).filter((m) => m.estado === 'ACTIVA')
  const profesoresActivos = profesores.filter((p) => p.estado === 'ACTIVO')

  return (
    <div className="space-y-6 font-sans" data-testid="jefe-oferta">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-secondary flex items-center gap-2">
            <Calendar className="w-5 h-5 text-primary" />
            Oferta curricular y horarios
          </h1>
          <p className="text-xs text-secondary-slate mt-1">
            {periodo ? `${periodo.nombre} (${periodo.estado})` : 'Sin periodo seleccionado'} · {grupos.length} grupos ·{' '}
            <span className={sinProfesor ? 'text-academic-warning-text font-semibold' : ''}>{sinProfesor} sin profesor</span> ·{' '}
            <span className={sinHorario ? 'text-academic-warning-text font-semibold' : ''}>{sinHorario} sin horario</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2 items-end">
          <div className="w-48">
            <Select
              label="Periodo"
              value={periodoId}
              onChange={(e) => cambiarPeriodo(e.target.value)}
              options={(catalogos?.periodos ?? []).map((p) => ({ value: p.periodoAcademicoId, label: `${p.codigo} · ${p.estado}` }))}
            />
          </div>
          <Button variant="secondary" size="sm" leftIcon={<BookPlus className="w-3.5 h-3.5" />} onClick={() => { setFormError(null); setNuevaMateria({ codigo: '', nombre: '', creditos: '5', semestre: '', esObligatoria: true }); setMateriaModal(true) }}>
            Nueva materia
          </Button>
          <Button variant="primary" size="sm" leftIcon={<PlusCircle className="w-3.5 h-3.5" />} onClick={abrirNuevoGrupo}>
            Nuevo grupo
          </Button>
        </div>
      </div>

      {toast && (
        <div role="status" className="p-3 rounded border border-green-200 bg-green-50 text-green-800 text-xs flex items-center gap-2">
          <CheckCircle className="w-4 h-4" />
          {toast}
        </div>
      )}
      {descargaError && !detalleOpen && (
        <div data-testid="jefe-lista-error">
          <ErrorLine error={descargaError} />
        </div>
      )}

      <Card className="border border-border shadow-sm">
        <div className="p-4 border-b border-border flex justify-between items-center gap-3">
          <h2 className="text-sm font-bold text-secondary">Grupos de su carrera</h2>
          <div className="relative w-full md:w-72">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary-slate" />
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar grupo, materia o profesor"
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
              aria-label="Buscar grupos"
            />
          </div>
        </div>
        {loadError ? (
          <div className="p-4 flex items-center justify-between gap-3">
            <ErrorLine error={loadError} />
            <Button variant="secondary" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => { loadCatalogos(); loadGrupos(periodoId) }}>
              Reintentar
            </Button>
          </div>
        ) : (
          <Table
            columns={columns}
            data={filtrados}
            isLoading={isLoading}
            rowKey={(g) => g.grupoId}
            emptyMessage="No hay grupos de su carrera en este periodo."
          />
        )}
      </Card>

      {/* Alta de grupo */}
      <Modal isOpen={grupoModal} onClose={() => !isSaving && setGrupoModal(false)} title="Nuevo grupo" size="md">
        <form onSubmit={crearGrupo} className="space-y-3">
          <Select
            label="Materia del plan"
            required
            value={nuevoGrupo.carreraMateriaId}
            onChange={(e) => setNuevoGrupo({ ...nuevoGrupo, carreraMateriaId: e.target.value })}
            options={[{ value: '', label: 'Seleccione…' }, ...materiasActivas.map((m) => ({ value: m.carreraMateriaId, label: `${m.codigo} · ${m.nombre}` }))]}
          />
          <Select
            label="Periodo (solo planeados o activos)"
            required
            value={nuevoGrupo.periodoAcademicoId}
            onChange={(e) => setNuevoGrupo({ ...nuevoGrupo, periodoAcademicoId: e.target.value })}
            options={[{ value: '', label: 'Seleccione…' }, ...periodosAbiertos.map((p) => ({ value: p.periodoAcademicoId, label: `${p.codigo} · ${p.estado}` }))]}
          />
          <div className="grid grid-cols-3 gap-3">
            <Input label="Clave" required maxLength={30} placeholder="G-601B" value={nuevoGrupo.claveGrupo} onChange={(e) => setNuevoGrupo({ ...nuevoGrupo, claveGrupo: e.target.value })} />
            <Input label="Cupo" type="number" min={1} value={nuevoGrupo.cupoMaximo} onChange={(e) => setNuevoGrupo({ ...nuevoGrupo, cupoMaximo: e.target.value })} />
            <Input label="Parciales (1–6)" type="number" min={1} max={6} required value={nuevoGrupo.numeroParciales} onChange={(e) => setNuevoGrupo({ ...nuevoGrupo, numeroParciales: e.target.value })} />
          </div>
          <p className="text-[11px] text-secondary-slate">El profesor y el horario se asignan después, desde “Gestionar”, donde se validan los choques.</p>
          {formError && <ErrorLine error={formError} />}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setGrupoModal(false)} disabled={isSaving}>Cancelar</Button>
            <Button variant="primary" type="submit" disabled={isSaving || !nuevoGrupo.carreraMateriaId || !nuevoGrupo.periodoAcademicoId || !nuevoGrupo.claveGrupo.trim()}>
              {isSaving ? 'Guardando…' : 'Crear grupo'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Alta de materia */}
      <Modal isOpen={materiaModal} onClose={() => !isSaving && setMateriaModal(false)} title="Nueva materia del plan de estudios" size="md">
        <form onSubmit={crearMateria} className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <Input label="Código" required maxLength={30} placeholder="CS-701" value={nuevaMateria.codigo} onChange={(e) => setNuevaMateria({ ...nuevaMateria, codigo: e.target.value.toUpperCase() })} />
            <Input label="Créditos" type="number" min={1} max={20} required value={nuevaMateria.creditos} onChange={(e) => setNuevaMateria({ ...nuevaMateria, creditos: e.target.value })} />
            <Input label="Semestre" type="number" min={1} max={12} value={nuevaMateria.semestre} onChange={(e) => setNuevaMateria({ ...nuevaMateria, semestre: e.target.value })} />
          </div>
          <Input label="Nombre" required maxLength={200} value={nuevaMateria.nombre} onChange={(e) => setNuevaMateria({ ...nuevaMateria, nombre: e.target.value })} />
          <label className="flex items-center gap-2 text-xs text-secondary">
            <input type="checkbox" checked={nuevaMateria.esObligatoria} onChange={(e) => setNuevaMateria({ ...nuevaMateria, esObligatoria: e.target.checked })} />
            Materia obligatoria
          </label>
          <p className="text-[11px] text-secondary-slate">Se agrega al plan de su carrera. El código debe ser único en el catálogo institucional.</p>
          {formError && <ErrorLine error={formError} />}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setMateriaModal(false)} disabled={isSaving}>Cancelar</Button>
            <Button variant="primary" type="submit" disabled={isSaving || !nuevaMateria.codigo.trim() || nuevaMateria.nombre.trim().length < 3}>
              {isSaving ? 'Guardando…' : 'Dar de alta'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Gestión de grupo */}
      <Modal
        isOpen={detalleOpen}
        onClose={() => !isSaving && setDetalleOpen(false)}
        title={detalle ? `Grupo ${detalle.claveGrupo} · ${detalle.materia.nombre}` : 'Gestionar grupo'}
        size="xl"
      >
        {!detalle && !detalleError && <p className="text-xs text-secondary-slate" data-testid="jefe-grupo-loading">Cargando grupo…</p>}
        {detalleError && <ErrorLine error={detalleError} />}

        {detalle && (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap gap-4 items-center">
              <Badge variant={grupoEstadoBadge(detalle.estado)} className="text-[10px]">{detalle.estado}</Badge>
              <span className="text-secondary-slate">Periodo {detalle.periodo.codigo} ({detalle.periodo.estado})</span>
              <span className="text-secondary-slate">Materia {detalle.materia.codigo} · {detalle.materia.creditos} créditos</span>
              <span className="font-mono text-secondary">Inscritos {detalle.inscritos} / {detalle.cupoMaximo ?? '∞'}</span>
              {puedeLista && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="ml-auto"
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                  onClick={() => descargarLista(detalle.grupoId)}
                  disabled={descargando !== null}
                  data-testid="jefe-grupo-descargar-lista"
                >
                  {descargando === detalle.grupoId ? 'Descargando…' : 'Descargar lista (CSV)'}
                </Button>
              )}
            </div>
            {descargaError && <ErrorLine error={descargaError} />}

            {!editable && (
              <p className="p-2 rounded bg-gray-50 border border-border text-secondary-slate">
                Este grupo es de solo consulta: está {detalle.estado} o su periodo está {detalle.periodo.estado}.
              </p>
            )}
            {accionError && <ErrorLine error={accionError} />}

            {/* Configuración y estado */}
            <section className="space-y-2">
              <h3 className="text-[11px] uppercase font-bold text-secondary-slate">Configuración</h3>
              <form onSubmit={guardarConfig} className="flex flex-wrap items-end gap-3">
                <div className="w-28">
                  <Input label="Cupo" type="number" min={1} value={config.cupoMaximo} disabled={!editable || isSaving} onChange={(e) => setConfig({ ...config, cupoMaximo: e.target.value })} />
                </div>
                <div className="w-28">
                  <Input label="Parciales" type="number" min={1} max={6} value={config.numeroParciales} disabled={!editable || isSaving} onChange={(e) => setConfig({ ...config, numeroParciales: e.target.value })} />
                </div>
                <Button variant="secondary" size="sm" type="submit" disabled={!editable || isSaving}>Guardar</Button>
              </form>
              {editable && GRUPO_TRANSICIONES[detalle.estado].length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {GRUPO_TRANSICIONES[detalle.estado].map((destino) =>
                    confirmar === `estado:${destino}` ? (
                      <Button key={destino} variant={destino === 'CANCELADO' ? 'danger' : 'primary'} size="sm" disabled={isSaving}
                        onClick={() => ejecutar(() => actualizarJefeGrupo(detalle.grupoId, { estado: destino }), `Grupo ${detalle.claveGrupo}: ${destino}`)}>
                        Confirmar: {ESTADO_ACCION[destino]}
                      </Button>
                    ) : (
                      <Button key={destino} variant="ghost" size="sm" disabled={isSaving} onClick={() => setConfirmar(`estado:${destino}`)}>
                        {ESTADO_ACCION[destino]}
                      </Button>
                    )
                  )}
                </div>
              )}
            </section>

            {/* Profesor titular */}
            <section className="space-y-2">
              <h3 className="text-[11px] uppercase font-bold text-secondary-slate">Profesor titular</h3>
              {detalle.profesorVigente ? (
                <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded border border-border">
                  <span>
                    <span className="font-semibold text-secondary">{detalle.profesorVigente.nombreCompleto}</span>{' '}
                    <span className="font-mono text-secondary-slate">{detalle.profesorVigente.numeroEmpleado}</span>
                    <span className="text-secondary-slate"> · desde {formatFechaHora(detalle.profesorVigente.asignadoEn)}</span>
                  </span>
                  {editable &&
                    (confirmar === 'revocar' ? (
                      <Button variant="danger" size="sm" disabled={isSaving} leftIcon={<UserMinus className="w-3.5 h-3.5" />}
                        onClick={() => ejecutar(() => revocarJefeAsignacion(detalle.grupoId, detalle.profesorVigente!.asignacionId), 'Asignación revocada')}>
                        Confirmar revocación
                      </Button>
                    ) : (
                      <Button variant="ghost" size="sm" disabled={isSaving} leftIcon={<UserMinus className="w-3.5 h-3.5" />} onClick={() => setConfirmar('revocar')}>
                        Revocar
                      </Button>
                    ))}
                </div>
              ) : editable ? (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="w-72">
                    <Select
                      label="Profesor de su carrera"
                      value={profesorSel}
                      onChange={(e) => setProfesorSel(e.target.value)}
                      options={[{ value: '', label: 'Seleccione…' }, ...profesoresActivos.map((p) => ({ value: p.profesorId, label: `${p.nombreCompleto} (${p.numeroEmpleado})` }))]}
                    />
                  </div>
                  <Button variant="primary" size="sm" disabled={!profesorSel || isSaving} leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                    onClick={() => ejecutar(() => asignarJefeProfesor(detalle.grupoId, profesorSel), 'Profesor asignado')}>
                    Asignar
                  </Button>
                </div>
              ) : (
                <p className="text-secondary-slate">Sin profesor titular.</p>
              )}
              {detalle.historialAsignaciones.length > 0 && (
                <ul className="pl-3 border-l border-border space-y-1 text-secondary-slate">
                  {detalle.historialAsignaciones.map((a) => (
                    <li key={a.asignacionId}>
                      {a.nombreCompleto} · {formatFechaHora(a.asignadoEn)} → {formatFechaHora(a.revocadoEn)}
                      {a.revocadoPor ? ` (revocó ${a.revocadoPor})` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Horario y aulas */}
            <section className="space-y-2">
              <h3 className="text-[11px] uppercase font-bold text-secondary-slate flex items-center gap-1">
                <Clock className="w-3 h-3" /> Horario y aulas
              </h3>
              {detalle.sesiones.length === 0 ? (
                <p className="text-secondary-slate">Sin sesiones registradas.</p>
              ) : (
                <ul className="space-y-1">
                  {detalle.sesiones.map((s) => (
                    <li key={s.sesionGrupoId} className="flex items-center justify-between gap-2 p-2 rounded border border-border">
                      <span>
                        <span className="font-semibold text-secondary">{nombreDia(s.diaSemana)} {s.horaInicio}–{s.horaFin}</span>
                        <span className="text-secondary-slate"> · {s.aula ?? 'Aula por asignar'}</span>
                      </span>
                      {editable && (
                        <Button variant="ghost" size="sm" disabled={isSaving}
                          onClick={() => {
                            setEditandoSesion(s.sesionGrupoId)
                            setSesionForm({ diaSemana: s.diaSemana, horaInicio: s.horaInicio, horaFin: s.horaFin, aula: s.aula ?? '' })
                          }}>
                          Editar
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {editable && (
                <form onSubmit={guardarSesion} className="flex flex-wrap items-end gap-2 pt-1">
                  <div className="w-32">
                    <Select label="Día" value={sesionForm.diaSemana} onChange={(e) => setSesionForm({ ...sesionForm, diaSemana: Number(e.target.value) })} options={DIA_OPCIONES} />
                  </div>
                  <div className="w-28">
                    <Input label="Inicio" type="time" min="07:00" max="22:00" required value={sesionForm.horaInicio} onChange={(e) => setSesionForm({ ...sesionForm, horaInicio: e.target.value })} />
                  </div>
                  <div className="w-28">
                    <Input label="Fin" type="time" min="07:00" max="22:00" required value={sesionForm.horaFin} onChange={(e) => setSesionForm({ ...sesionForm, horaFin: e.target.value })} />
                  </div>
                  <div className="w-40">
                    <Input label="Aula" maxLength={50} placeholder="Aula 204" value={sesionForm.aula} onChange={(e) => setSesionForm({ ...sesionForm, aula: e.target.value })} />
                  </div>
                  <Button variant="primary" size="sm" type="submit" disabled={isSaving}>
                    {editandoSesion ? 'Guardar cambios' : 'Agregar sesión'}
                  </Button>
                  {editandoSesion && (
                    <Button variant="ghost" size="sm" type="button" onClick={() => { setEditandoSesion(null); setSesionForm(emptySesion) }}>
                      Cancelar edición
                    </Button>
                  )}
                </form>
              )}
              <p className="text-[11px] text-secondary-slate">
                El servidor rechaza choques con otra sesión del grupo, con el aula de otro grupo y con el horario del profesor titular.
              </p>
            </section>

            {/* Inscritos (solo consulta) */}
            <section className="space-y-2" data-testid="jefe-grupo-inscritos">
              <h3 className="text-[11px] uppercase font-bold text-secondary-slate">
                Inscritos {inscritos ? `(${inscritos.ocupados} / ${inscritos.cupoMaximo ?? '∞'})` : ''}
              </h3>
              {!inscritos ? (
                <p className="text-secondary-slate">Cargando inscritos…</p>
              ) : inscritos.inscripciones.length === 0 ? (
                <p className="text-secondary-slate">Sin alumnos inscritos.</p>
              ) : (
                <ul className="space-y-1">
                  {inscritos.inscripciones.map((i) => (
                    <li key={i.inscripcionId} className="flex items-center justify-between gap-2 p-2 rounded border border-border">
                      <span>
                        <span className="font-semibold text-secondary">{i.nombreCompleto}</span>{' '}
                        <span className="font-mono text-secondary-slate">{i.matricula}</span>
                      </span>
                      <Badge variant={inscripcionEstadoBadge(i.estado)} className="text-[10px]">{i.estado}</Badge>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11px] text-secondary-slate">Para inscribir o retirar alumnos use “Alumnos e inscripciones”.</p>
            </section>
          </div>
        )}
      </Modal>
    </div>
  )
}
