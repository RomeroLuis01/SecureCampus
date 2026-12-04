import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Mail,
  Phone,
  Hash,
  Building,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Loader2,
  Lock,
  Save,
  ShieldCheck,
  UserCheck,
} from 'lucide-react'
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardBody,
  Button,
  Badge,
  Input,
} from '../../components'
import { useAuth } from '../../context/AuthContext'
import {
  getTeacherProfile,
  updateTeacherProfile,
  AuthApiError,
  type TeacherProfileResponse,
} from '../../services'
import {
  deduplicateTeacherCareers,
  executeTeacherPhoneUpdate,
  getTeacherInitials,
} from './teacherViewHelpers'

export interface TeacherProfileViewError {
  message: string
  statusCode?: number
}

export interface TeacherProfileViewProps {
  initialProfile?: TeacherProfileResponse | null
  initialError?: TeacherProfileViewError | null
  initialLoading?: boolean
}

function getProfileErrorTitle(statusCode?: number): string {
  switch (statusCode) {
    case 401:
      return 'Sesión expirada o no autenticada'
    case 403:
      return 'Acceso no autorizado'
    case 404:
      return 'Perfil docente no encontrado'
    case 400:
      return 'Datos inválidos'
    default:
      return 'No fue posible completar la operación'
  }
}

export const TeacherProfileView: React.FC<TeacherProfileViewProps> = ({
  initialProfile = null,
  initialError = null,
  initialLoading,
}) => {
  const { user, status, refreshSession } = useAuth()
  const navigate = useNavigate()

  const hasInitialSnapshot = initialProfile !== null || initialError !== null
  const [profile, setProfile] = useState<TeacherProfileResponse | null>(initialProfile)
  const [isLoadingProfile, setIsLoadingProfile] = useState<boolean>(
    initialLoading !== undefined ? initialLoading : !hasInitialSnapshot
  )
  const [profileError, setProfileError] = useState<TeacherProfileViewError | null>(initialError)

  const [editPhone, setEditPhone] = useState<string>(initialProfile?.telefono ?? '')
  const [phoneValidationError, setPhoneValidationError] = useState<string | null>(null)
  const [isSavingPhone, setIsSavingPhone] = useState<boolean>(false)
  const [saveError, setSaveError] = useState<TeacherProfileViewError | null>(null)
  const [saveSuccess, setSaveSuccess] = useState<boolean>(false)

  const profileRequestIdRef = useRef(0)
  const savingPhoneRef = useRef(false)

  const loadTeacherProfile = useCallback(async () => {
    const currentRequestId = ++profileRequestIdRef.current
    setIsLoadingProfile(true)
    setProfileError(null)

    try {
      const data = await getTeacherProfile()
      if (currentRequestId !== profileRequestIdRef.current) {
        return
      }
      setProfile(data)
      setEditPhone(data.telefono ?? '')
      setPhoneValidationError(null)
      setSaveError(null)
    } catch (err: unknown) {
      if (currentRequestId !== profileRequestIdRef.current) {
        return
      }
      if (err instanceof AuthApiError) {
        setProfileError({ message: err.message, statusCode: err.status })
      } else {
        setProfileError({
          message:
            err instanceof Error
              ? err.message
              : 'Error de conexión al consultar su perfil institucional.',
        })
      }
    } finally {
      if (currentRequestId === profileRequestIdRef.current) {
        setIsLoadingProfile(false)
      }
    }
  }, [])

  useEffect(() => {
    if (status === 'authenticated' && user && initialProfile === null && initialError === null) {
      loadTeacherProfile()
    }
  }, [status, user, initialProfile, initialError, loadTeacherProfile])

  const handlePhoneInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setEditPhone(e.target.value)
    if (phoneValidationError) {
      setPhoneValidationError(null)
    }
    if (saveError) {
      setSaveError(null)
    }
    if (saveSuccess) {
      setSaveSuccess(false)
    }
  }

  const handleResetPhone = () => {
    setEditPhone(profile?.telefono ?? '')
    setPhoneValidationError(null)
    setSaveError(null)
    setSaveSuccess(false)
  }

  const handleSavePhone = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!profile || savingPhoneRef.current || editPhone.trim() === (profile.telefono ?? '').trim()) {
      return
    }

    setSaveSuccess(false)
    setSaveError(null)
    setPhoneValidationError(null)
    savingPhoneRef.current = true
    setIsSavingPhone(true)

    try {
      const outcome = await executeTeacherPhoneUpdate(profile, editPhone, updateTeacherProfile)
      setProfile(outcome.profile)
      setEditPhone(outcome.editPhone)
      setPhoneValidationError(outcome.validationError)
      setSaveError(outcome.saveError)
      setSaveSuccess(outcome.saveSuccess)
    } finally {
      savingPhoneRef.current = false
      setIsSavingPhone(false)
    }
  }

  if (status === 'loading') {
    return (
      <div className="p-8 text-center text-secondary-slate animate-pulse" data-testid="teacher-profile-loading">
        <p className="text-base font-semibold text-secondary">Cargando sesión docente...</p>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="p-8 text-center text-secondary-slate" data-testid="teacher-profile-unauthenticated">
        <p className="text-base font-semibold text-secondary">Expediente docente no disponible</p>
        <p className="text-xs mt-1">Debe iniciar sesión para consultar su información académica institucional.</p>
      </div>
    )
  }

  if (isLoadingProfile) {
    return (
      <div className="space-y-6 font-sans" data-testid="teacher-profile-fetching">
        <Card>
          <CardBody className="p-10 flex flex-col items-center justify-center text-center space-y-3">
            <Loader2 className="w-7 h-7 text-primary animate-spin" />
            <p className="text-sm font-semibold text-secondary">
              Consultando perfil institucional del profesor...
            </p>
            <p className="text-xs text-secondary-slate">
              Obteniendo información verificada desde PostgreSQL.
            </p>
          </CardBody>
        </Card>
      </div>
    )
  }

  if (profileError || !profile) {
    const errorInfo = profileError || {
      message: 'No se encontró información de perfil docente para esta sesión.',
      statusCode: 404,
    }

    return (
      <div className="space-y-6 font-sans" data-testid="teacher-profile-error">
        <Card className="border-red-200 bg-red-50/40">
          <CardBody className="p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <h1 className="text-sm font-bold text-red-900">
                  {getProfileErrorTitle(errorInfo.statusCode)}
                </h1>
                <p className="text-xs text-red-700 mt-1">{errorInfo.message}</p>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={loadTeacherProfile}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                Reintentar
              </Button>
              {errorInfo.statusCode === 401 && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    refreshSession().finally(() => navigate('/login', { replace: true }))
                  }}
                >
                  Iniciar Sesión
                </Button>
              )}
            </div>
          </CardBody>
        </Card>
      </div>
    )
  }

  const initials = getTeacherInitials(profile.nombreCompleto)
  const uniqueCareers = deduplicateTeacherCareers(profile.carreras)
  const currentPhoneDisplay =
    profile.telefono && profile.telefono.trim().length > 0
      ? profile.telefono
      : 'Teléfono no registrado'
  const isPhoneUnchanged = editPhone.trim() === (profile.telefono ?? '').trim()

  return (
    <div className="space-y-6 font-sans" data-testid="teacher-profile-loaded">
      {/* Confirmación exclusiva tras respuesta exitosa del backend */}
      {saveSuccess && (
        <div
          className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-lg flex items-center gap-2 shadow-sm text-sm"
          role="status"
          data-testid="teacher-phone-save-success"
        >
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>Teléfono de contacto actualizado correctamente en su perfil institucional.</span>
        </div>
      )}

      {/* Encabezado Institucional */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-surface-lowest p-4 sm:p-6 rounded-lg border border-border shadow-layer-1">
        <div className="space-y-1 min-w-0">
          <nav aria-label="Ruta de navegación" className="flex flex-wrap items-center gap-1.5 text-xs text-secondary-slate">
            <Link
              to="/profesor"
              className="hover:text-primary hover:underline focus:outline-none focus:ring-2 focus:ring-tertiary focus:ring-offset-1 rounded px-0.5 transition-colors"
            >
              Portal Docente
            </Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page" className="text-primary font-semibold">
              Perfil Institucional
            </span>
          </nav>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <h1 className="text-2xl font-bold text-secondary tracking-tight">
              Perfil del Profesor
            </h1>
            <Badge
              variant={profile.estado === 'ACTIVO' ? 'success' : 'inactive'}
              dot
              size="sm"
            >
              {profile.estado}
            </Badge>
            <span className="text-xs font-mono font-medium text-secondary-slate bg-surface-canvas px-2 py-0.5 rounded border border-border-subtle">
              Empleado: {profile.numeroEmpleado}
            </span>
          </div>
          <p className="text-sm text-secondary-slate max-w-3xl">
            Información personal e institucional verificada en PostgreSQL. Únicamente el teléfono de contacto puede actualizarse desde esta vista.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="secondary"
            size="md"
            onClick={loadTeacherProfile}
            disabled={isLoadingProfile || isSavingPhone}
            leftIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
          >
            Actualizar Consulta
          </Button>
        </div>
      </div>

      {/* Grid Principal */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Columna Izquierda: Tarjeta de Resumen e Información Personal (Solo Lectura + Teléfono actual) */}
        <div className="space-y-6 lg:col-span-1">
          <Card>
            <CardBody className="p-6 text-center space-y-4">
              <div className="w-20 h-20 rounded-full bg-primary/10 border-2 border-primary/20 flex items-center justify-center text-primary font-bold text-2xl mx-auto shadow-inner font-mono">
                {initials}
              </div>

              <div>
                <h2 className="text-lg font-bold text-secondary">{profile.nombreCompleto}</h2>
                <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 bg-surface-canvas rounded text-xs font-mono font-semibold text-primary border border-border-subtle leading-none">
                  <Hash className="w-3.5 h-3.5 shrink-0" />
                  No. Empleado: {profile.numeroEmpleado}
                </div>
              </div>

              <div className="pt-4 border-t border-border-subtle text-left space-y-3 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-secondary-slate mb-0.5">
                    <span>Nombre completo</span>
                    <span className="inline-flex items-center gap-1 text-secondary-muted shrink-0">
                      <Lock className="w-3 h-3" /> Solo lectura
                    </span>
                  </div>
                  <div className="flex items-start gap-2 text-secondary font-medium min-w-0">
                    <UserCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                    <span className="min-w-0 break-words whitespace-normal leading-snug">
                      {profile.nombreCompleto}
                    </span>
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-secondary-slate mb-0.5">
                    <span>Correo institucional</span>
                    <span className="inline-flex items-center gap-1 text-secondary-muted shrink-0">
                      <Lock className="w-3 h-3" /> Solo lectura
                    </span>
                  </div>
                  <div className="flex items-start gap-2 text-secondary font-medium min-w-0">
                    <Mail className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                    <span className="min-w-0 break-all whitespace-normal leading-snug">
                      {profile.correo}
                    </span>
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-secondary-slate mb-0.5">
                    <span>Teléfono de contacto actual</span>
                    <span className="text-primary font-medium shrink-0">Editable</span>
                  </div>
                  <div className="flex items-start gap-2 text-secondary font-medium min-w-0">
                    <Phone className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                    <span
                      className={
                        profile.telefono
                          ? 'text-secondary font-mono min-w-0 break-all whitespace-normal'
                          : 'text-secondary-slate italic'
                      }
                      data-testid="teacher-current-phone"
                    >
                      {currentPhoneDisplay}
                    </span>
                  </div>
                </div>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="p-4 flex items-start gap-2.5 text-xs text-secondary-slate">
              <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <p className="text-[11px] leading-relaxed">
                Por seguridad, los datos institucionales y el correo de acceso son de solo lectura. Cualquier actualización de adscripción o estado debe gestionarse con Servicios Escolares o Jefatura de Carrera.
              </p>
            </CardBody>
          </Card>
        </div>

        {/* Columna Derecha: Edición de Teléfono y Datos Institucionales */}
        <div className="space-y-6 lg:col-span-2">
          {/* Formulario de Actualización Exclusiva de Teléfono */}
          <Card>
            <CardHeader
              action={
                <Badge variant="info" size="sm">
                  Único campo editable
                </Badge>
              }
            >
              <CardTitle>Teléfono de Contacto</CardTitle>
              <CardDescription>
                Actualiza exclusivamente tu número telefónico registrado en el directorio institucional.
              </CardDescription>
            </CardHeader>

            <CardBody className="p-5">
              <form onSubmit={handleSavePhone} className="space-y-4" noValidate>
                <div className="p-3 bg-surface-canvas rounded border border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <span className="text-secondary-slate font-medium">
                    Teléfono actualmente registrado:
                  </span>
                  <span className="font-mono font-semibold text-secondary">
                    {currentPhoneDisplay}
                  </span>
                </div>

                <Input
                  id="teacher-phone-input"
                  name="telefono"
                  label="Nuevo teléfono de contacto"
                  type="tel"
                  maxLength={30}
                  value={editPhone}
                  onChange={handlePhoneInputChange}
                  disabled={isSavingPhone}
                  placeholder="Ej. +52 55 1234 5678"
                  error={phoneValidationError ?? undefined}
                  helperText="Entre 7 y 30 caracteres. Permitidos: dígitos, espacios, +, -, () y puntos."
                  leftIcon={<Phone className="w-4 h-4" />}
                  required
                />

                {saveError && (
                  <div
                    className="p-3 rounded border border-red-200 bg-red-50/60 text-xs text-red-800 space-y-2"
                    role="alert"
                    data-testid="teacher-phone-save-error"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold text-red-900">
                          {getProfileErrorTitle(saveError.statusCode)}
                        </p>
                        <p className="mt-0.5">{saveError.message}</p>
                      </div>
                    </div>
                    {saveError.statusCode === 401 && (
                      <div className="flex justify-end">
                        <Button
                          variant="primary"
                          size="sm"
                          type="button"
                          onClick={() => {
                            refreshSession().finally(() => navigate('/login', { replace: true }))
                          }}
                        >
                          Iniciar Sesión
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border-subtle">
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    onClick={handleResetPhone}
                    disabled={isSavingPhone || isPhoneUnchanged}
                  >
                    Restablecer
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    type="submit"
                    isLoading={isSavingPhone}
                    disabled={isSavingPhone || isPhoneUnchanged}
                    leftIcon={!isSavingPhone ? <Save className="w-4 h-4 shrink-0" /> : undefined}
                  >
                    {isSavingPhone ? 'Guardando...' : 'Guardar Teléfono'}
                  </Button>
                </div>
              </form>
            </CardBody>
          </Card>

          {/* Información Institucional (Solo Lectura) */}
          <Card>
            <CardHeader
              action={
                <Badge variant="inactive" size="sm">
                  Solo lectura
                </Badge>
              }
            >
              <CardTitle>Información Institucional</CardTitle>
              <CardDescription>
                Datos laborales y adscripciones académicas vigentes asociadas a tu expediente docente.
              </CardDescription>
            </CardHeader>

            <CardBody className="p-5 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-3 bg-surface-canvas rounded border border-border-subtle">
                  <span className="text-secondary-slate block font-medium mb-1">
                    Número de empleado
                  </span>
                  <span className="text-secondary font-mono font-bold text-sm">
                    {profile.numeroEmpleado}
                  </span>
                </div>

                <div className="p-3 bg-surface-canvas rounded border border-border-subtle">
                  <span className="text-secondary-slate block font-medium mb-1">
                    Estado del profesor
                  </span>
                  <Badge
                    variant={profile.estado === 'ACTIVO' ? 'success' : 'inactive'}
                    dot
                    size="sm"
                  >
                    {profile.estado}
                  </Badge>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Building className="w-4 h-4 text-primary shrink-0" />
                    <h4 className="text-xs font-bold text-secondary uppercase tracking-wider">
                      Carreras y adscripciones académicas vigentes
                    </h4>
                  </div>
                  <span className="text-xs font-mono text-secondary-slate">
                    {uniqueCareers.length} vigente(s)
                  </span>
                </div>

                {uniqueCareers.length === 0 ? (
                  <div
                    className="p-4 bg-surface-canvas rounded border border-border-subtle text-xs text-secondary-slate"
                    data-testid="teacher-no-careers"
                  >
                    No cuenta con carreras o adscripciones académicas vigentes registradas en el sistema.
                  </div>
                ) : (
                  <div className="divide-y divide-border-subtle border border-border-subtle rounded-lg overflow-hidden">
                    {uniqueCareers.map((career) => (
                      <div
                        key={career.carreraId}
                        className="p-3.5 bg-surface-lowest flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <span className="font-mono font-bold text-primary bg-primary/10 px-2 py-0.5 rounded text-[11px] shrink-0">
                            {career.codigo}
                          </span>
                          <span className="font-semibold text-secondary min-w-0 break-words whitespace-normal leading-snug">
                            {career.nombre}
                          </span>
                        </div>
                        <span className="text-[11px] text-secondary-slate font-mono shrink-0">
                          Adscripción desde: {career.fechaInicio}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  )
}
