import type {
  JefeGrupoEstado,
  JefeGrupoHorario,
  JefeResumen,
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
