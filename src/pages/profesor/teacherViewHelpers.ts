import type {
  CapturePartialGradePayload,
  CapturePartialGradeResponse,
  TeacherAssignedGroup,
  TeacherCareerItem,
  TeacherGroupGradesResponse,
  TeacherGroupSchedule,
  TeacherProfileResponse,
  UpdateTeacherProfilePayload,
} from '../../services/academicClient'
import { AuthApiError } from '../../services/authClient'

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

const GRADE_TWO_DECIMALS_REGEX = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/

/**
 * Preventive frontend validation for a partial grade input before calling the backend.
 * Enforces range [0, 100] and at most 2 decimal places (matching numeric(5,2) in PostgreSQL).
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

  if (!GRADE_TWO_DECIMALS_REGEX.test(trimmed)) {
    return {
      isValid: false,
      error: 'La calificación no puede tener más de dos decimales.',
    }
  }

  return {
    isValid: true,
    value: numeric,
  }
}

export interface PhoneValidationResult {
  isValid: boolean
  normalized?: string
  error?: string
}

const TEACHER_PHONE_REGEX = /^[0-9+\-()\s.]+$/

/**
 * Preventive frontend validation for professor contact phone input.
 * Matches backend contract: trimmed length between 7 and 30 chars, allowed phone characters only.
 */
export function validateTeacherPhoneInput(rawPhone: string): PhoneValidationResult {
  if (typeof rawPhone !== 'string') {
    return {
      isValid: false,
      error: 'El teléfono de contacto es obligatorio.',
    }
  }

  const trimmed = rawPhone.trim()
  if (trimmed.length === 0) {
    return {
      isValid: false,
      error: 'Ingrese un teléfono de contacto válido.',
    }
  }

  if (trimmed.length < 7) {
    return {
      isValid: false,
      error: 'El teléfono debe tener al menos 7 caracteres.',
    }
  }

  if (trimmed.length > 30) {
    return {
      isValid: false,
      error: 'El teléfono no puede exceder 30 caracteres.',
    }
  }

  if (!TEACHER_PHONE_REGEX.test(trimmed)) {
    return {
      isValid: false,
      error: 'El teléfono solo puede contener dígitos, espacios, +, -, () y puntos.',
    }
  }

  return {
    isValid: true,
    normalized: trimmed,
  }
}

/**
 * Deduplicates academic career affiliations by carreraId preserving backend order.
 */
export function deduplicateTeacherCareers(
  carreras: TeacherCareerItem[] | undefined | null
): TeacherCareerItem[] {
  if (!carreras || carreras.length === 0) {
    return []
  }

  const seen = new Set<string>()
  const unique: TeacherCareerItem[] = []
  for (const career of carreras) {
    if (!career || !career.carreraId || seen.has(career.carreraId)) {
      continue
    }
    seen.add(career.carreraId)
    unique.push(career)
  }
  return unique
}

/**
 * Resolves the professor's career affiliations subtitle without duplicates.
 * Prioritizes verified profile affiliations, then falls back to unique careers from
 * assigned groups or session metadata, handling empty affiliations gracefully.
 */
export function resolveTeacherCareersSubtitle(params: {
  profileCareers: TeacherCareerItem[] | null
  groups: TeacherAssignedGroup[]
  fallbackCareerName?: string | null
}): string {
  const { profileCareers, groups, fallbackCareerName } = params

  if (profileCareers !== null) {
    const uniqueProfileCareers = deduplicateTeacherCareers(profileCareers)
    if (uniqueProfileCareers.length > 0) {
      return uniqueProfileCareers.map((c) => c.nombre).join(' • ')
    }
  }

  const seenGroupCareerIds = new Set<string>()
  const groupCareerNames: string[] = []
  for (const grp of groups) {
    const career = grp.carrera
    if (!career || !career.carreraId || seenGroupCareerIds.has(career.carreraId)) {
      continue
    }
    seenGroupCareerIds.add(career.carreraId)
    if (career.nombre && career.nombre.trim()) {
      groupCareerNames.push(career.nombre.trim())
    }
  }
  if (groupCareerNames.length > 0) {
    return groupCareerNames.join(' • ')
  }

  if (fallbackCareerName && fallbackCareerName.trim()) {
    return fallbackCareerName.trim()
  }

  return profileCareers !== null
    ? 'Sin adscripción académica asignada'
    : 'Adscripción académica institucional'
}

const GRUPO_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ContextualGroupResolution =
  | { status: 'none' }
  | { status: 'invalid_format'; rawGrupoId: string }
  | { status: 'not_assigned'; grupoId: string }
  | { status: 'matched'; group: TeacherAssignedGroup }

/**
 * Validates and resolves a `grupoId` URL query parameter strictly against the
 * professor's authorized groups returned by the backend.
 */
export function resolveContextualGroupSelection(
  rawGrupoId: string | null | undefined,
  groups: TeacherAssignedGroup[]
): ContextualGroupResolution {
  if (!rawGrupoId || rawGrupoId.trim() === '') {
    return { status: 'none' }
  }

  const trimmed = rawGrupoId.trim()
  if (!GRUPO_UUID_REGEX.test(trimmed)) {
    return { status: 'invalid_format', rawGrupoId: trimmed }
  }

  const normalized = trimmed.toLowerCase()
  const matched = groups.find((g) => g.grupoId.toLowerCase() === normalized)
  if (!matched) {
    return { status: 'not_assigned', grupoId: trimmed }
  }

  return { status: 'matched', group: matched }
}

/**
 * Determines whether the active grade matrix contains unsaved draft edits that
 * differ from persisted values and are not currently in flight.
 */
export function hasUnsavedGradeDrafts(
  draftValues: Record<string, string>,
  groupGrades: TeacherGroupGradesResponse | null,
  savingCells: Record<string, boolean>
): boolean {
  if (!groupGrades) {
    return Object.keys(draftValues).some((key) => !savingCells[key] && draftValues[key] !== '')
  }

  for (const [key, rawDraft] of Object.entries(draftValues)) {
    if (savingCells[key]) continue
    const sepIdx = key.lastIndexOf(':')
    if (sepIdx <= 0) continue
    const inscripcionId = key.slice(0, sepIdx)
    const numeroParcial = Number(key.slice(sepIdx + 1))

    const student = groupGrades.estudiantes.find((s) => s.inscripcionId === inscripcionId)
    if (!student) continue
    const partial = student.parciales.find((p) => p.numeroParcial === numeroParcial)
    const persistedStr =
      partial?.valor !== null && partial?.valor !== undefined ? String(partial.valor) : ''
    if (rawDraft.trim() !== persistedStr) {
      return true
    }
  }

  return false
}

/**
 * Computes two-letter initials from a professor full name.
 */
export function getTeacherInitials(nombreCompleto: string | undefined | null): string {
  if (!nombreCompleto) return 'DOC'
  const parts = nombreCompleto.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'DOC'
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export interface TeacherProfileUpdateOutcome {
  ok: boolean
  profile: TeacherProfileResponse
  editPhone: string
  validationError: string | null
  saveError: { message: string; statusCode?: number } | null
  saveSuccess: boolean
}

/**
 * Coordinates preventive phone validation and backend persistence while preserving
 * the previous confirmed profile and edited phone value if validation or API fails.
 */
export async function executeTeacherPhoneUpdate(
  currentProfile: TeacherProfileResponse,
  rawEditPhone: string,
  persistPhone: (payload: UpdateTeacherProfilePayload) => Promise<TeacherProfileResponse>
): Promise<TeacherProfileUpdateOutcome> {
  const validation = validateTeacherPhoneInput(rawEditPhone)
  if (!validation.isValid || !validation.normalized) {
    return {
      ok: false,
      profile: currentProfile,
      editPhone: rawEditPhone,
      validationError: validation.error || 'Teléfono inválido.',
      saveError: null,
      saveSuccess: false,
    }
  }

  try {
    const updatedProfile = await persistPhone({ telefono: validation.normalized })
    return {
      ok: true,
      profile: updatedProfile,
      editPhone: updatedProfile.telefono ?? '',
      validationError: null,
      saveError: null,
      saveSuccess: true,
    }
  } catch (err: unknown) {
    const saveError =
      err instanceof AuthApiError
        ? { message: err.message, statusCode: err.status }
        : {
            message:
              err instanceof Error
                ? err.message
                : 'Error de conexión al actualizar el teléfono de contacto.',
          }

    return {
      ok: false,
      profile: currentProfile,
      editPhone: rawEditPhone,
      validationError: null,
      saveError,
      saveSuccess: false,
    }
  }
}

export interface PartialSaveOrchestrationResult {
  persisted: boolean
  saved?: CapturePartialGradeResponse
  reloaded: boolean
  reloadFailed: boolean
  isSameGroup: boolean
  reloadErrorMessage?: string
  saveErrorMessage?: string
}

/**
 * Coordinates partial grade persistence and post-save reload without cancelling an accepted
 * save or overwriting a newly selected group if the teacher switches groups mid-flight.
 */
export async function executePartialGradeSave(params: {
  targetGroupId: string
  payload: CapturePartialGradePayload
  getActiveGroupId: () => string
  persistGrade: (
    grupoId: string,
    payload: CapturePartialGradePayload
  ) => Promise<CapturePartialGradeResponse>
  reloadGroupGrades: (grupoId: string) => Promise<{ ok: boolean; errorMessage?: string }>
}): Promise<PartialSaveOrchestrationResult> {
  const { targetGroupId, payload, getActiveGroupId, persistGrade, reloadGroupGrades } = params

  try {
    const saved = await persistGrade(targetGroupId, payload)

    if (getActiveGroupId() !== targetGroupId) {
      return {
        persisted: true,
        saved,
        reloaded: false,
        reloadFailed: false,
        isSameGroup: false,
      }
    }

    const reloadResult = await reloadGroupGrades(targetGroupId)
    const isStillSame = getActiveGroupId() === targetGroupId

    return {
      persisted: true,
      saved,
      reloaded: reloadResult.ok,
      reloadFailed: !reloadResult.ok,
      isSameGroup: isStillSame,
      reloadErrorMessage: reloadResult.errorMessage,
    }
  } catch (err: unknown) {
    const saveErrorMessage =
      err instanceof Error
        ? err.message
        : 'No se pudo guardar la calificación parcial en el servidor.'
    return {
      persisted: false,
      reloaded: false,
      reloadFailed: false,
      isSameGroup: getActiveGroupId() === targetGroupId,
      saveErrorMessage,
    }
  }
}
