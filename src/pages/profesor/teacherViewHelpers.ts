import type { TeacherAssignedGroup, TeacherGroupSchedule } from '../../services/academicClient'

export interface TeacherDashboardMetrics {
  totalGrupos: number
  totalAlumnosInscritos: number
  gruposAbiertos: number
  periodosActivos: number
}

/**
 * Computes institutional KPI metrics strictly from real assigned groups returned by the backend.
 */
export function computeTeacherDashboardMetrics(
  groups: TeacherAssignedGroup[]
): TeacherDashboardMetrics {
  const activePeriodIds = new Set<string>()
  let totalAlumnosInscritos = 0
  let gruposAbiertos = 0

  for (const grp of groups) {
    totalAlumnosInscritos += Number(grp.inscritos) || 0
    if (grp.estado === 'ABIERTO') {
      gruposAbiertos++
    }
    if (grp.periodo.estado === 'ACTIVO') {
      activePeriodIds.add(grp.periodo.periodoAcademicoId)
    }
  }

  return {
    totalGrupos: groups.length,
    totalAlumnosInscritos,
    gruposAbiertos,
    periodosActivos: activePeriodIds.size,
  }
}

/**
 * Formats a HH:MM:SS or HH:MM time string into HH:MM.
 */
export function formatShortTime(timeStr: string): string {
  if (!timeStr) return ''
  const parts = timeStr.split(':')
  return parts.length >= 2 ? `${parts[0]}:${parts[1]}` : timeStr
}

/**
 * Formats a group's schedule array into a concise human-readable summary.
 */
export function formatGroupSchedulesSummary(horarios: TeacherGroupSchedule[]): string {
  if (!horarios || horarios.length === 0) {
    return 'Horario por asignar'
  }
  return horarios
    .map((h) => {
      const range = `${formatShortTime(h.horaInicio)} - ${formatShortTime(h.horaFin)}`
      return h.aula ? `${h.nombreDia} ${range} (${h.aula})` : `${h.nombreDia} ${range}`
    })
    .join(' • ')
}

/**
 * Extracts unique classroom names from a group's schedules.
 */
export function formatGroupClassrooms(horarios: TeacherGroupSchedule[]): string {
  if (!horarios || horarios.length === 0) {
    return 'Aula por asignar'
  }
  const uniqueRooms = Array.from(
    new Set(horarios.map((h) => h.aula).filter((a): a is string => Boolean(a && a.trim())))
  )
  return uniqueRooms.length > 0 ? uniqueRooms.join(', ') : 'Aula por asignar'
}

export interface PartialValidationResult {
  isValid: boolean
  value?: number
  error?: string
}

/**
 * Preventive frontend validation for a partial grade input before calling the backend.
 * Backend remains the authoritative validator.
 */
export function validatePartialGradeInput(
  rawValue: string,
  numeroParcial: number,
  maxParciales: number
): PartialValidationResult {
  if (!Number.isInteger(numeroParcial) || numeroParcial < 1 || numeroParcial > maxParciales) {
    return {
      isValid: false,
      error: `El parcial ${numeroParcial} no es válido para este grupo (máximo ${maxParciales}).`,
    }
  }

  const trimmed = rawValue.trim()
  if (trimmed === '') {
    return {
      isValid: false,
      error: 'Ingrese una calificación numérica entre 0 y 100 antes de guardar.',
    }
  }

  const numeric = Number(trimmed)
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
    return {
      isValid: false,
      error: 'La calificación debe ser un número entre 0 y 100.',
    }
  }

  return {
    isValid: true,
    value: numeric,
  }
}
