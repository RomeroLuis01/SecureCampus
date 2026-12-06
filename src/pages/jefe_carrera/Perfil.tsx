import React, { useCallback, useEffect, useState } from 'react'
import {
  Mail,
  Phone,
  Calendar,
  Edit,
  CheckCircle,
  AlertCircle,
  RefreshCw,
  ShieldCheck,
  GraduationCap,
} from 'lucide-react'
import { Card, Button, Badge, Modal, Input } from '../../components'
import { useAuth } from '../../context/AuthContext'
import { AuthApiError, getJefePerfil, updateJefeTelefono, type JefePerfil } from '../../services'
import { getInitials } from './jefeViewHelpers'

/** Etiquetas legibles de los permisos reales del rol (vienen de la sesión, no son estáticos). */
const PERMISO_LABELS: Record<string, string> = {
  'grupos.leer': 'Consultar grupos de su carrera',
  'grupos.crear': 'Crear grupos de su carrera',
  'grupos.actualizar': 'Actualizar grupos de su carrera',
  'calificaciones.leer.carrera': 'Descargar lista de grupo con calificaciones',
  'horarios.leer': 'Consultar horarios y aulas',
  'horarios.administrar': 'Administrar horarios y aulas',
  'inscripciones.crear': 'Inscribir alumnos',
  'inscripciones.eliminar': 'Retirar alumnos',
  'solicitudes.resolver': 'Resolver solicitudes académicas',
  'materias.crear': 'Dar de alta materias',
  'profesores.crear': 'Dar de alta profesores',
  'profesores.desactivar': 'Dar de baja profesores',
  'perfil.leer.propio': 'Consultar perfil propio',
  'perfil.actualizar.propio': 'Actualizar perfil propio',
}

export const JefeProfileView: React.FC = () => {
  const { user, status } = useAuth()

  const [perfil, setPerfil] = useState<JefePerfil | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editPhone, setEditPhone] = useState('')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const loadPerfil = useCallback(async () => {
    setIsLoading(true)
    setLoadError(null)
    try {
      setPerfil(await getJefePerfil())
    } catch (err) {
      setLoadError(
        err instanceof AuthApiError || err instanceof Error
          ? err.message
          : 'Error de conexión al consultar el perfil.'
      )
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (status === 'authenticated' && user) loadPerfil()
  }, [status, user, loadPerfil])

  const openModal = () => {
    setEditPhone(perfil?.telefono ?? '')
    setSaveError(null)
    setIsModalOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSaving(true)
    setSaveError(null)
    try {
      setPerfil(await updateJefeTelefono(editPhone))
      setIsModalOpen(false)
      setToastMessage('Teléfono de contacto actualizado.')
      setTimeout(() => setToastMessage(null), 3500)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'No se pudo actualizar el teléfono.')
    } finally {
      setIsSaving(false)
    }
  }

  if (status === 'loading') {
    return (
      <div className="bg-surface-lowest border border-border rounded-lg p-6 text-sm text-secondary-slate animate-pulse" data-testid="jefe-perfil-loading">
        Cargando datos institucionales de la sesión de jefatura...
      </div>
    )
  }

  if (!user) {
    return (
      <div className="bg-surface-lowest border border-border rounded-lg p-6 text-center text-secondary-slate">
        <p className="text-base font-semibold text-secondary">Sesión de jefatura no disponible</p>
      </div>
    )
  }

  const nombre = perfil?.nombreCompleto ?? user.nombreCompleto
  const permisos = (user.permisos ?? []).filter((p) => PERMISO_LABELS[p])

  return (
    <div className="space-y-6">
      {toastMessage && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-lg flex items-center gap-2 shadow-sm text-sm">
          <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      <div className="bg-surface-lowest p-6 rounded-lg border border-border shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-secondary tracking-tight">Perfil de Jefatura de Carrera</h1>
          <p className="text-xs text-secondary-slate">
            Datos institucionales de su cuenta y ámbito de gestión. Solo el teléfono de contacto es editable.
          </p>
        </div>
        <Button
          variant="secondary"
          size="md"
          leftIcon={<Edit className="w-4 h-4 shrink-0" />}
          onClick={openModal}
          disabled={!perfil}
        >
          Actualizar teléfono
        </Button>
      </div>

      {loadError && (
        <div className="p-4 rounded border border-red-200 bg-red-50 text-red-800 text-xs flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {loadError}
          </span>
          <Button variant="secondary" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadPerfil}>
            Reintentar
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="border border-border shadow-sm p-6 space-y-4 lg:col-span-1">
          <div className="text-center space-y-3 pb-4 border-b border-border-subtle">
            <div className="w-20 h-20 rounded-lg bg-primary/10 border-2 border-primary/20 flex items-center justify-center text-primary font-bold text-2xl mx-auto font-mono">
              {getInitials(nombre)}
            </div>
            <div>
              <h3 className="text-base font-bold text-secondary">{nombre}</h3>
              <Badge variant="info" className="mt-2 text-[10px] font-semibold">
                JEFE DE CARRERA
              </Badge>
            </div>
          </div>

          <div className="space-y-3 text-xs" data-testid="jefe-perfil-contacto">
            <div className="flex items-center gap-2.5 text-secondary-slate">
              <Mail className="w-4 h-4 text-primary shrink-0" />
              <span className="truncate">{perfil?.correo ?? user.correo}</span>
            </div>
            <div className="flex items-center gap-2.5 text-secondary-slate">
              <Phone className="w-4 h-4 text-primary shrink-0" />
              <span className="font-mono">{isLoading ? 'Cargando...' : perfil?.telefono || 'Sin teléfono registrado'}</span>
            </div>
            <div className="flex items-center gap-2.5 text-secondary-slate">
              <Calendar className="w-4 h-4 text-primary shrink-0" />
              <span>
                Periodo activo:{' '}
                {perfil?.periodoActivo
                  ? `${perfil.periodoActivo.codigo} (${perfil.periodoActivo.fechaInicio} a ${perfil.periodoActivo.fechaFin})`
                  : isLoading
                  ? 'Cargando...'
                  : 'Sin periodo activo'}
              </span>
            </div>
          </div>
        </Card>

        <div className="space-y-6 lg:col-span-2">
          <Card className="border border-border shadow-sm">
            <div className="p-5 border-b border-border-subtle flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-primary" />
              <h3 className="text-sm font-bold text-secondary">Ámbito de gestión (carreras a su cargo)</h3>
            </div>
            <div className="p-5 divide-y divide-border-subtle text-xs">
              {isLoading && !perfil ? (
                <span className="text-secondary-slate">Cargando...</span>
              ) : (perfil?.carreras.length ?? 0) === 0 ? (
                <span className="text-secondary-slate">Sin carreras asignadas.</span>
              ) : (
                perfil!.carreras.map((c) => (
                  <div key={c.carreraId} className="py-2 first:pt-0 last:pb-0 flex items-center gap-3">
                    <span className="font-mono text-primary font-bold bg-primary/10 px-2 py-0.5 rounded text-[11px]">
                      {c.codigo}
                    </span>
                    <span className="text-secondary font-medium">{c.nombre}</span>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="border border-border shadow-sm">
            <div className="p-5 border-b border-border-subtle flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-bold text-secondary">Permisos efectivos del rol</h3>
              </div>
              <Badge variant="success" className="text-[11px]">
                {permisos.length} PERMISOS
              </Badge>
            </div>
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {permisos.map((p) => (
                <div key={p} className="flex items-start gap-2">
                  <span className="font-mono text-[10px] text-secondary-slate bg-surface-canvas px-1.5 py-0.5 rounded border border-border-subtle shrink-0">
                    {p}
                  </span>
                  <span className="text-secondary">{PERMISO_LABELS[p]}</span>
                </div>
              ))}
            </div>
            <p className="px-5 pb-4 text-[11px] text-secondary-slate">
              Estos permisos provienen de su sesión. El servidor los vuelve a verificar en cada operación.
            </p>
          </Card>
        </div>
      </div>

      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title="Actualizar teléfono de contacto">
        <form onSubmit={handleSave} className="space-y-4">
          <Input
            label="Teléfono de contacto"
            type="tel"
            value={editPhone}
            onChange={(e) => setEditPhone(e.target.value)}
            helperText="Entre 7 y 30 caracteres: dígitos, espacios, +, -, ( ) y punto."
            required
          />
          {saveError && (
            <p className="text-xs text-red-700 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" />
              {saveError}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2 border-t border-border-subtle">
            <Button variant="ghost" type="button" onClick={() => setIsModalOpen(false)}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={isSaving}>
              {isSaving ? 'Guardando...' : 'Guardar'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
