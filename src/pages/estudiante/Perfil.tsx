import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  User,
  Phone,
  Edit2,
  Check,
  X,
  GraduationCap,
  Calendar,
  AlertCircle,
  RefreshCw,
} from 'lucide-react'
import { Card, CardBody, Button, Badge, Input } from '../../components'
import {
  getStudentProfile,
  updateStudentProfile,
  type StudentProfileResponse,
} from '../../services/academicClient'
import { AuthApiError } from '../../services/authClient'

const PHONE_REGEX = /^[0-9+\-()\s.]+$/

function validatePhone(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return 'El teléfono de contacto es obligatorio.'
  if (trimmed.length < 7 || trimmed.length > 30) {
    return 'El teléfono debe tener entre 7 y 30 caracteres.'
  }
  if (!PHONE_REGEX.test(trimmed)) {
    return 'El teléfono solo puede contener números, espacios y los símbolos +, -, (, ), .'
  }
  return null
}

function getInitials(fullName?: string | null): string {
  if (!fullName) return 'SC'
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'SC'
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function getStudentStatusBadgeVariant(
  estado: StudentProfileResponse['estado']
): 'success' | 'warning' | 'info' {
  if (estado === 'ACTIVO') return 'success'
  if (estado === 'EGRESADO') return 'info'
  return 'warning'
}

export const StudentProfileView: React.FC = () => {
  const [profile, setProfile] = useState<StudentProfileResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [isEditing, setIsEditing] = useState(false)
  const [phoneDraft, setPhoneDraft] = useState('')
  const [phoneError, setPhoneError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedSuccess, setSavedSuccess] = useState(false)

  const requestIdRef = useRef(0)

  const loadProfile = useCallback(async () => {
    const reqId = ++requestIdRef.current
    setLoading(true)
    setError(null)

    try {
      const data = await getStudentProfile()
      if (reqId !== requestIdRef.current) return
      setProfile(data)
      setPhoneDraft(data.telefono ?? '')
    } catch (err) {
      if (reqId !== requestIdRef.current) return
      if (err instanceof AuthApiError) {
        setError(err.message)
      } else {
        setError('No se pudo cargar tu expediente. Verifica tu conexión e intenta de nuevo.')
      }
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    loadProfile()
  }, [loadProfile])

  const initials = useMemo(() => getInitials(profile?.nombreCompleto), [profile?.nombreCompleto])

  const handleStartEdit = () => {
    setPhoneDraft(profile?.telefono ?? '')
    setPhoneError(null)
    setSavedSuccess(false)
    setIsEditing(true)
  }

  const handleCancelEdit = () => {
    setPhoneDraft(profile?.telefono ?? '')
    setPhoneError(null)
    setIsEditing(false)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving || !profile) return

    const validationError = validatePhone(phoneDraft)
    if (validationError) {
      setPhoneError(validationError)
      return
    }

    setSaving(true)
    setPhoneError(null)
    setSavedSuccess(false)

    try {
      const updated = await updateStudentProfile({ telefono: phoneDraft.trim() })
      setProfile(updated)
      setPhoneDraft(updated.telefono ?? '')
      setIsEditing(false)
      setSavedSuccess(true)
    } catch (err) {
      if (err instanceof AuthApiError) {
        setPhoneError(err.message)
      } else {
        setPhoneError('No se pudo guardar el teléfono. Intenta nuevamente.')
      }
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardBody className="p-8 text-center text-xs text-secondary-slate">
          Cargando expediente académico desde PostgreSQL...
        </CardBody>
      </Card>
    )
  }

  if (error || !profile) {
    return (
      <Card>
        <CardBody className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 text-xs text-secondary">
            <AlertCircle className="w-5 h-5 text-academic-danger shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">No se pudo cargar tu perfil</p>
              <p className="text-secondary-slate mt-0.5">{error || 'Expediente no disponible.'}</p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="md"
            leftIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
            onClick={loadProfile}
          >
            Reintentar
          </Button>
        </CardBody>
      </Card>
    )
  }

  const canEditContact = profile.estado === 'ACTIVO'

  return (
    <div className="space-y-6">
      {savedSuccess && (
        <div className="p-4 bg-academic-success-bg border border-academic-success-border rounded-lg text-academic-success-text text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span className="font-semibold">
              Teléfono de contacto actualizado correctamente en tu expediente.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSavedSuccess(false)}
            className="text-academic-success-text hover:opacity-75"
            aria-label="Cerrar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <Card variant="elevated" className="border-border shadow-layer-1 overflow-hidden">
        <div className="h-28 bg-gradient-to-r from-primary to-primary-hover relative p-6 flex items-end justify-between">
          <div className="text-white/90 text-xs font-semibold tracking-wider uppercase">
            Expediente Institucional del Estudiante
          </div>
          <Badge
            variant={getStudentStatusBadgeVariant(profile.estado)}
            dot
            size="sm"
            className="bg-white/90 text-primary border-white"
          >
            ESTATUS: {profile.estado}
          </Badge>
        </div>

        <CardBody className="pt-0 px-6 pb-6 relative">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 -mt-12 mb-6">
            <div className="flex items-end gap-4">
              <div className="w-24 h-24 rounded-lg bg-surface-lowest border-4 border-white shadow-layer-2 flex items-center justify-center overflow-hidden shrink-0">
                <div className="w-full h-full bg-primary-light flex items-center justify-center text-primary font-bold text-2xl font-mono">
                  {initials}
                </div>
              </div>

              <div>
                <h1 className="text-xl font-bold text-secondary tracking-tight">
                  {profile.nombreCompleto}
                </h1>
                <p className="text-xs text-secondary-slate mt-0.5">
                  Matrícula:{' '}
                  <span className="font-mono font-bold text-secondary">{profile.matricula}</span>
                  {profile.carreraActual && (
                    <>
                      {' '}
                      • <span className="font-mono">{profile.carreraActual.codigo}</span>
                    </>
                  )}
                </p>
              </div>
            </div>

            {canEditContact && (
              <div className="flex items-center gap-2 shrink-0">
                {!isEditing ? (
                  <Button
                    variant="secondary"
                    size="md"
                    leftIcon={<Edit2 className="w-4 h-4 shrink-0" />}
                    onClick={handleStartEdit}
                  >
                    Editar Teléfono
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      size="md"
                      onClick={handleCancelEdit}
                      disabled={saving}
                    >
                      Cancelar
                    </Button>
                    <Button
                      variant="primary"
                      size="md"
                      onClick={handleSave}
                      disabled={saving}
                      leftIcon={<Check className="w-4 h-4 shrink-0" />}
                    >
                      {saving ? 'Guardando...' : 'Guardar Cambios'}
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Datos personales y contacto */}
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-border pb-2">
                <h2 className="text-sm font-bold text-secondary flex items-center gap-2">
                  <User className="w-4 h-4 text-primary" />
                  Datos Personales y Contacto
                </h2>
                <Badge variant="info" size="sm">
                  Solo lectura (excepto teléfono)
                </Badge>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <span className="text-secondary-slate block text-[11px]">Nombre Completo</span>
                  <strong className="text-secondary">{profile.nombreCompleto}</strong>
                </div>

                <div>
                  <span className="text-secondary-slate block text-[11px]">
                    Correo Institucional
                  </span>
                  <strong className="text-primary font-mono">{profile.correo}</strong>
                </div>

                {!isEditing ? (
                  <div>
                    <span className="text-secondary-slate block text-[11px]">
                      Teléfono de Contacto
                    </span>
                    <strong className="text-secondary font-mono">
                      {profile.telefono || 'Sin teléfono registrado'}
                    </strong>
                  </div>
                ) : (
                  <form onSubmit={handleSave} className="space-y-2 pt-1">
                    <Input
                      label="Teléfono de Contacto"
                      value={phoneDraft}
                      onChange={(e) => {
                        setPhoneDraft(e.target.value)
                        if (phoneError) setPhoneError(null)
                      }}
                      placeholder="Ej. 722-123-4567"
                      disabled={saving}
                      leftIcon={<Phone className="w-4 h-4 text-secondary-muted" />}
                    />
                    {phoneError && (
                      <p className="text-[11px] text-academic-danger font-medium">{phoneError}</p>
                    )}
                  </form>
                )}
              </div>
            </div>

            {/* Datos académicos */}
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-border pb-2">
                <h2 className="text-sm font-bold text-secondary flex items-center gap-2">
                  <GraduationCap className="w-4 h-4 text-primary" />
                  Información Académica
                </h2>
                <Badge variant={getStudentStatusBadgeVariant(profile.estado)} size="sm">
                  {profile.estado}
                </Badge>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <span className="text-secondary-slate block text-[11px]">Carrera Vigente</span>
                  {profile.carreraActual ? (
                    <strong className="text-secondary font-semibold">
                      {profile.carreraActual.nombre}{' '}
                      <span className="font-mono text-secondary-slate">
                        ({profile.carreraActual.codigo})
                      </span>
                    </strong>
                  ) : (
                    <span className="text-secondary-slate italic">
                      Sin carrera vigente registrada
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-secondary-slate block text-[11px]">Matrícula</span>
                    <strong className="text-secondary font-mono">{profile.matricula}</strong>
                  </div>
                  <div>
                    <span className="text-secondary-slate block text-[11px]">Fecha de Ingreso</span>
                    <strong className="text-secondary font-mono">
                      {profile.fechaIngreso || 'No registrada'}
                    </strong>
                  </div>
                </div>

                <div className="pt-2 border-t border-border-subtle">
                  <span className="text-secondary-slate block text-[11px] mb-1">
                    Periodo Académico Activo
                  </span>
                  {profile.periodoActual ? (
                    <div className="flex items-center gap-2 text-secondary">
                      <Calendar className="w-4 h-4 text-primary shrink-0" />
                      <div>
                        <strong className="block">
                          {profile.periodoActual.nombre} ({profile.periodoActual.codigo})
                        </strong>
                        <span className="text-[11px] text-secondary-slate font-mono">
                          {profile.periodoActual.fechaInicio} al {profile.periodoActual.fechaFin}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <span className="text-secondary-slate italic">
                      No hay un periodo académico activo actualmente.
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </CardBody>
      </Card>
    </div>
  )
}