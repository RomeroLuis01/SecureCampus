import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Briefcase, Eye, Info, RefreshCw, Search, Users } from 'lucide-react'
import { Card, Button, Badge, Modal, Select, Table } from '../../components'
import type { Column } from '../../components'
import { useAuth } from '../../context/AuthContext'
import {
  AuthApiError,
  getJefeProfesores,
  getJefeGrupos,
  type JefeProfesor,
  type JefeGrupo,
  type JefePeriodo,
} from '../../services'
import { cargaPorProfesor, formatHorarios, formatAulas, grupoEstadoBadge, type CargaProfesor } from './jefeViewHelpers'

/**
 * Planta docente de la carrera del Jefe (Fase 4) — solo consulta.
 *
 * Muestra los profesores adscritos a su carrera (el servidor filtra por la sesión) y su carga del
 * periodo calculada a partir de los grupos donde son titulares. El alta/baja de profesores es del
 * módulo de Administración (usuarios), por eso aquí no hay formularios de alta: la asignación a
 * grupos se hace desde "Oferta curricular", donde el servidor valida choques de horario.
 */

type LoadError = { message: string; statusCode?: number } | null

function toLoadError(err: unknown, fallback: string): NonNullable<LoadError> {
  if (err instanceof AuthApiError) return { message: err.message, statusCode: err.status }
  return { message: err instanceof Error ? err.message : fallback }
}

type FiltroEstado = '' | 'ACTIVO' | 'INACTIVO'

const FILTROS: Array<{ value: FiltroEstado; label: string }> = [
  { value: '', label: 'Todos' },
  { value: 'ACTIVO', label: 'Activos' },
  { value: 'INACTIVO', label: 'Inactivos' },
]

const SIN_CARGA: CargaProfesor = { grupos: [], horas: 0 }

export const TeacherStaffView: React.FC = () => {
  const { user, status } = useAuth()

  const [profesores, setProfesores] = useState<JefeProfesor[]>([])
  const [carga, setCarga] = useState<Map<string, CargaProfesor>>(new Map())
  const [periodo, setPeriodo] = useState<JefePeriodo | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<LoadError>(null)
  const [filtro, setFiltro] = useState<FiltroEstado>('')
  const [busqueda, setBusqueda] = useState('')
  const [seleccionado, setSeleccionado] = useState<JefeProfesor | null>(null)
  const seq = useRef(0)

  const load = useCallback(async () => {
    const n = ++seq.current
    setIsLoading(true)
    setLoadError(null)
    try {
      const [profs, grupos] = await Promise.all([getJefeProfesores(), getJefeGrupos()])
      if (n !== seq.current) return
      setProfesores(profs)
      setPeriodo(grupos.periodo)
      setCarga(cargaPorProfesor(grupos.grupos))
    } catch (err) {
      if (n === seq.current) setLoadError(toLoadError(err, 'Error de conexión al consultar la planta docente.'))
    } finally {
      if (n === seq.current) setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (status === 'authenticated' && user) load()
  }, [status, user, load])

  const termino = busqueda.trim().toLowerCase()
  const filtrados = profesores.filter(
    (p) =>
      (!filtro || p.estado === filtro) &&
      (!termino ||
        p.nombreCompleto.toLowerCase().includes(termino) ||
        p.numeroEmpleado.toLowerCase().includes(termino) ||
        p.correo.toLowerCase().includes(termino))
  )

  const activos = profesores.filter((p) => p.estado === 'ACTIVO').length
  const activosSinGrupo = profesores.filter((p) => p.estado === 'ACTIVO' && !carga.has(p.profesorId)).length

  const columns: Column<JefeProfesor>[] = [
    {
      key: 'nombre',
      title: 'Profesor',
      render: (p) => (
        <div className="text-xs">
          <span className="font-semibold text-secondary block">{p.nombreCompleto}</span>
          <span className="text-[10px] text-secondary-slate">{p.correo}</span>
        </div>
      ),
    },
    {
      key: 'empleado',
      title: 'No. empleado',
      render: (p) => <span className="font-mono text-xs text-secondary">{p.numeroEmpleado}</span>,
    },
    {
      key: 'grupos',
      title: 'Grupos (periodo)',
      isNumeric: true,
      render: (p) => <span className="font-mono text-xs">{(carga.get(p.profesorId) ?? SIN_CARGA).grupos.length}</span>,
    },
    {
      key: 'horas',
      title: 'Horas / semana',
      isNumeric: true,
      render: (p) => <span className="font-mono text-xs">{(carga.get(p.profesorId) ?? SIN_CARGA).horas}</span>,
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
    {
      key: 'acciones',
      title: '',
      align: 'right',
      render: (p) => (
        <Button
          variant="ghost"
          size="sm"
          leftIcon={<Eye className="w-3.5 h-3.5" />}
          onClick={() => setSeleccionado(p)}
          aria-label={`Ver carga de ${p.nombreCompleto}`}
        >
          Ver carga
        </Button>
      ),
    },
  ]

  const cargaSel = seleccionado ? carga.get(seleccionado.profesorId) ?? SIN_CARGA : SIN_CARGA

  return (
    <div className="space-y-6 font-sans" data-testid="jefe-docentes">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-secondary flex items-center gap-2">
            <Users className="w-5 h-5 text-primary" />
            Planta docente
          </h1>
          <p className="text-xs text-secondary-slate mt-1">
            {profesores.length} profesores adscritos · {activos} activos ·{' '}
            <span className={activosSinGrupo ? 'text-academic-warning-text font-semibold' : ''}>
              {activosSinGrupo} activos sin grupo
            </span>
            {periodo ? ` · carga del periodo ${periodo.codigo}` : ''}
          </p>
        </div>
        <Button variant="secondary" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={load} disabled={isLoading}>
          Actualizar
        </Button>
      </div>

      <div className="p-3 rounded border border-border bg-gray-50 text-[11px] text-secondary-slate flex items-start gap-2">
        <Info className="w-4 h-4 shrink-0 text-primary" />
        <span>
          El alta y baja de profesores la realiza Administración. Para asignar un profesor a un grupo use{' '}
          <strong>Oferta curricular → Gestionar</strong>; ahí se validan los choques de horario.
        </span>
      </div>

      <Card className="border border-border shadow-sm">
        <div className="p-4 border-b border-border flex flex-col md:flex-row md:items-end md:justify-between gap-3">
          <div className="w-40">
            <Select
              label="Estado"
              value={filtro}
              onChange={(e) => setFiltro(e.target.value as FiltroEstado)}
              options={FILTROS}
            />
          </div>
          <div className="relative w-full md:w-72">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary-slate" />
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar nombre, empleado o correo"
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
              aria-label="Buscar profesores"
            />
          </div>
        </div>
        {loadError ? (
          <div role="alert" className="p-4 m-4 rounded border border-red-200 bg-red-50 text-red-800 text-xs flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {loadError.message}
              {loadError.statusCode ? <span className="font-mono">({loadError.statusCode})</span> : null}
            </span>
            <Button variant="secondary" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={load}>
              Reintentar
            </Button>
          </div>
        ) : (
          <Table
            columns={columns}
            data={filtrados}
            isLoading={isLoading}
            rowKey={(p) => p.profesorId}
            emptyMessage="No hay profesores adscritos a su carrera con ese criterio."
          />
        )}
      </Card>

      <Modal
        isOpen={!!seleccionado}
        onClose={() => setSeleccionado(null)}
        title={seleccionado ? `Carga docente · ${seleccionado.nombreCompleto}` : 'Carga docente'}
        size="lg"
      >
        {seleccionado && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap gap-4 items-center">
              <span className="font-mono text-secondary">{seleccionado.numeroEmpleado}</span>
              <span className="text-secondary-slate">{seleccionado.correo}</span>
              <Badge variant={seleccionado.estado === 'ACTIVO' ? 'success' : 'inactive'} className="text-[10px]">
                {seleccionado.estado}
              </Badge>
              <span className="flex items-center gap-1 text-secondary">
                <Briefcase className="w-3.5 h-3.5" /> {cargaSel.grupos.length} grupos · {cargaSel.horas} h/semana
              </span>
            </div>
            {cargaSel.grupos.length === 0 ? (
              <p className="text-secondary-slate">
                Sin grupos como titular en {periodo ? `el periodo ${periodo.codigo}` : 'el periodo actual'}.
              </p>
            ) : (
              <ul className="space-y-2">
                {cargaSel.grupos.map((g: JefeGrupo) => (
                  <li key={g.grupoId} className="p-2 rounded border border-border">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-secondary">
                        <span className="font-mono text-primary">{g.claveGrupo}</span> · {g.materia.nombre}
                      </span>
                      <Badge variant={grupoEstadoBadge(g.estado)} className="text-[10px]">{g.estado}</Badge>
                    </div>
                    <span className="text-secondary-slate block mt-1">
                      {formatHorarios(g.horarios)} · {formatAulas(g.horarios)} · {g.inscritos} inscritos
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
