import type {
  JefeGrupoEstado,
  JefeGrupoHorario,
  JefeResumen,
  JefeSolicitudEstado,
  JefeSolicitudDestino,
  JefeGrupo,
  JefeInscripcionEstado,
  JefeAlumnoEstado,
} from '../../services/academicClient'
import type { BadgeVariant } from '../../components/Badge'

const DIAS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']

export function grupoEstadoBadge(estado: JefeGrupoEstado): BadgeVariant {
  switch (estado) {
    case 'ABIERTO':
      return 'success'
    case 'PLANEADO':
      return 'info'
    case 'CANCELADO':
      return 'danger'
    case 'CERRADO':
    default:
      return 'inactive'
  }
}

/** "Lun 07:00-09:00 · Mié 07:00-09:00" o "Horario por asignar". */
export function formatHorarios(horarios: JefeGrupoHorario[]): string {
  if (!horarios || horarios.length === 0) return 'Horario por asignar'
  return horarios
    .map((h) => `${DIAS[h.diaSemana] ?? '?'} ${h.horaInicio}-${h.horaFin}`)
    .join(' · ')
}

/** Aulas distintas del grupo, o "Aula por asignar". */
export function formatAulas(horarios: JefeGrupoHorario[]): string {
  const aulas = Array.from(new Set((horarios ?? []).map((h) => h.aula).filter((a): a is string => !!a)))
  return aulas.length > 0 ? aulas.join(', ') : 'Aula por asignar'
}

/** Porcentaje de ocupación (0–100, entero). null si no hay cupo definido. */
export function ocupacionPct(inscritos: number, cupo: number | null): number | null {
  if (!cupo || cupo <= 0) return null
  return Math.min(100, Math.round((inscritos / cupo) * 100))
}

export function resumenOcupacionPct(resumen: Pick<JefeResumen, 'inscritos' | 'cupoTotal'>): number | null {
  return ocupacionPct(resumen.inscritos, resumen.cupoTotal)
}

export function getInitials(nombre: string | null | undefined, fallback = 'JC'): string {
  const parts = (nombre ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return fallback
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

// --- Solicitudes (Fase 3) ---------------------------------------------------

export function solicitudEstadoBadge(estado: JefeSolicitudEstado): BadgeVariant {
  switch (estado) {
    case 'PENDIENTE':
      return 'warning'
    case 'EN_REVISION':
      return 'info'
    case 'APROBADA':
      return 'success'
    case 'RECHAZADA':
      return 'danger'
    case 'CANCELADA':
    default:
      return 'inactive'
  }
}

export const SOLICITUD_ESTADO_LABEL: Record<JefeSolicitudEstado, string> = {
  PENDIENTE: 'Pendiente',
  EN_REVISION: 'En revisión',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
  CANCELADA: 'Cancelada',
}

/**
 * Acciones que la UI ofrece según el estado actual. Es solo usabilidad: el servidor
 * vuelve a validar la transición (409) aunque alguien llame a la API directamente.
 */
export function accionesSolicitud(estado: JefeSolicitudEstado): JefeSolicitudDestino[] {
  if (estado === 'PENDIENTE') return ['EN_REVISION', 'APROBADA', 'RECHAZADA']
  if (estado === 'EN_REVISION') return ['APROBADA', 'RECHAZADA']
  return []
}

/** Mínimo de caracteres del motivo de rechazo (igual que la validación del servidor). */
export const MOTIVO_RECHAZO_MIN = 10

export function formatFechaHora(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
}

// --- Gestión académica (Fase 4) -----------------------------------------------

/** Igual que GROUP_TRANSITIONS del servidor; aquí solo decide qué botones se muestran. */
export const GRUPO_TRANSICIONES: Record<JefeGrupoEstado, JefeGrupoEstado[]> = {
  PLANEADO: ['ABIERTO', 'CANCELADO'],
  ABIERTO: ['CERRADO', 'CANCELADO'],
  CERRADO: [],
  CANCELADO: [],
}

export const DIA_OPCIONES = [
  { value: 1, label: 'Lunes' },
  { value: 2, label: 'Martes' },
  { value: 3, label: 'Miércoles' },
  { value: 4, label: 'Jueves' },
  { value: 5, label: 'Viernes' },
  { value: 6, label: 'Sábado' },
]

export function nombreDia(dia: number): string {
  return DIAS[dia] ?? '?'
}

/** Minutos entre "HH:MM" y "HH:MM" (0 si el formato no es válido o el rango es negativo). */
export function minutosEntre(inicio: string, fin: string): number {
  const toMin = (h: string) => {
    const m = /^(\d{2}):(\d{2})$/.exec(h)
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN
  }
  const d = toMin(fin) - toMin(inicio)
  return Number.isFinite(d) && d > 0 ? d : 0
}

/** Horas por semana de un conjunto de sesiones (redondeado a medias horas). */
export function horasSemana(horarios: Array<{ horaInicio: string; horaFin: string }>): number {
  const min = horarios.reduce((acc, h) => acc + minutosEntre(h.horaInicio, h.horaFin), 0)
  return Math.round((min / 60) * 2) / 2
}

export interface CargaProfesor {
  grupos: JefeGrupo[]
  horas: number
}

/** Carga docente del periodo a partir de los grupos (no cancelados) con titular asignado. */
export function cargaPorProfesor(grupos: JefeGrupo[]): Map<string, CargaProfesor> {
  const mapa = new Map<string, CargaProfesor>()
  for (const g of grupos) {
    if (!g.profesor || g.estado === 'CANCELADO') continue
    const c = mapa.get(g.profesor.profesorId) ?? { grupos: [], horas: 0 }
    c.grupos.push(g)
    c.horas += horasSemana(g.horarios)
    mapa.set(g.profesor.profesorId, c)
  }
  return mapa
}

// --- Alumnos e inscripciones (Fase 5) -------------------------------------------

export function inscripcionEstadoBadge(estado: JefeInscripcionEstado): BadgeVariant {
  switch (estado) {
    case 'INSCRITO':
      return 'success'
    case 'COMPLETADA':
      return 'info'
    case 'CANCELADA':
    default:
      return 'inactive'
  }
}

export function alumnoEstadoBadge(estado: JefeAlumnoEstado): BadgeVariant {
  switch (estado) {
    case 'ACTIVO':
      return 'success'
    case 'EGRESADO':
      return 'info'
    case 'BAJA':
      return 'danger'
    case 'INACTIVO':
    default:
      return 'inactive'
  }
}

/** Solo una inscripción INSCRITO se puede retirar (el servidor lo vuelve a validar). */
export function puedeRetirarse(estado: JefeInscripcionEstado): boolean {
  return estado === 'INSCRITO'
}

/** Indica si la sesión tiene los permisos que el servidor exige para descargar la lista de un grupo. */
export function puedeDescargarLista(permisos: readonly string[] | null | undefined): boolean {
  return !!permisos && permisos.includes('grupos.leer') && permisos.includes('calificaciones.leer.carrera')
}

/** Guarda un archivo descargado en el equipo del usuario y libera la URL temporal. */
export function guardarArchivo(blob: Blob, nombreArchivo: string): void {
  const url = URL.createObjectURL(blob)
  const enlace = document.createElement('a')
  enlace.href = url
  enlace.download = nombreArchivo
  enlace.rel = 'noopener'
  document.body.appendChild(enlace)
  enlace.click()
  enlace.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
