import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Users,
  UserCheck,
  UserX,
  ShieldAlert,
  Search,
  Plus,
  RefreshCw,
  Check,
  X,
  AlertCircle,
  Eye,
  Trash2,
  Shield,
  ChevronLeft,
  ChevronRight,
  Server,
  Database,
  Clock,
  ArrowRight,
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
  Select,
  Modal,
  Table,
} from '../../components'
import type { Column } from '../../components'
import {
  assignAdminUserRole,
  createAdminUser,
  getAdminCatalogs,
  getAdminUserDetail,
  getSystemHealth,
  listAdminAuditLogs,
  listAdminUsers,
  revokeAdminUserRole,
  updateAdminUserStatus,
  type AdminAuditItem,
  type AdminCatalogsResponse,
  type AdminUserDetailResponse,
  type AdminUserListItem,
  type SystemHealthStatus,
  type SystemRoleCode,
  type UserAccountStatus,
} from '../../services/academicClient'
import { AuthApiError } from '../../services/authClient'
import { useAuth } from '../../context/AuthContext'

export type AdminViewSection = 'resumen' | 'usuarios' | 'auditoria' | 'sistema'

export interface AdminDashboardProps {
  view?: AdminViewSection
}

type ConfirmActionState =
  | {
      type: 'STATUS'
      usuarioId: string
      nombreCompleto: string
      estadoActual: UserAccountStatus
      estadoNuevo: UserAccountStatus
    }
  | {
      type: 'REVOKE_ROLE'
      usuarioId: string
      nombreCompleto: string
      usuarioRolId: string
      rolLabel: string
    }

const ROLE_LABELS: Record<string, string> = {
  ALUMNO: 'Estudiante',
  PROFESOR: 'Profesor',
  JEFE_CARRERA: 'Jefe de Carrera',
  ADMINISTRADOR: 'Administrador',
}

const VIEW_META: Record<AdminViewSection, { eyebrow: string; title: string; subtitle: string }> = {
  resumen: {
    eyebrow: 'Panel Administrativo & RBAC',
    title: 'Resumen General del Sistema',
    subtitle: 'Indicadores reales de cuentas registradas, actividad reciente y accesos de administración.',
  },
  usuarios: {
    eyebrow: 'Gestión de Identidades',
    title: 'Padrón y Gestión de Usuarios',
    subtitle: 'Alta de cuentas locales con Argon2id, control de estados y administración de roles.',
  },
  auditoria: {
    eyebrow: 'Cumplimiento y Trazabilidad',
    title: 'Bitácora de Auditoría',
    subtitle: 'Registro real en auditoria.bitacora de operaciones de seguridad y administración.',
  },
  sistema: {
    eyebrow: 'Infraestructura y Salud',
    title: 'Estado del Sistema',
    subtitle: 'Verificación en vivo de la API de SecureCampus y conectividad con PostgreSQL.',
  },
}

function getRoleBadgeVariant(codigo: string): 'info' | 'success' | 'warning' {
  if (codigo === 'PROFESOR') return 'success'
  if (codigo === 'ADMINISTRADOR') return 'warning'
  return 'info'
}

function getStatusBadgeVariant(estado: UserAccountStatus): 'success' | 'warning' | 'danger' {
  if (estado === 'ACTIVO') return 'success'
  if (estado === 'SUSPENDIDO') return 'warning'
  return 'danger'
}

function getAllowedNextStatuses(estado: UserAccountStatus): UserAccountStatus[] {
  if (estado === 'ACTIVO') return ['SUSPENDIDO', 'DESHABILITADO']
  if (estado === 'SUSPENDIDO') return ['ACTIVO', 'DESHABILITADO']
  return ['ACTIVO']
}

function getStatusActionLabel(next: UserAccountStatus): string {
  if (next === 'ACTIVO') return 'Reactivar'
  if (next === 'SUSPENDIDO') return 'Suspender'
  return 'Deshabilitar'
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function formatUptime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return 'No disponible'
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`
  if (mins > 0) return `${mins}m ${secs}s`
  return `${secs}s`
}

const EMPTY_CREATE_FORM = {
  nombres: '',
  apellidoPaterno: '',
  apellidoMaterno: '',
  correo: '',
  telefono: '',
  password: '',
  rolCodigo: 'ALUMNO' as SystemRoleCode,
  carreraId: '',
  matricula: '',
  numeroEmpleado: '',
}

const EMPTY_ASSIGN_ROLE_FORM = {
  rolCodigo: 'PROFESOR' as SystemRoleCode,
  carreraId: '',
  matricula: '',
  numeroEmpleado: '',
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ view = 'resumen' }) => {
  const { user } = useAuth()

  // Filtros y paginación de usuarios
  const [searchInput, setSearchInput] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [selectedRole, setSelectedRole] = useState<string>('ALL')
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL')
  const [page, setPage] = useState(1)
  const limit = 10

  // Filtro de auditoría
  const [auditResultFilter, setAuditResultFilter] = useState<string>('ALL')

  // Datos reales desde PostgreSQL
  const [catalogs, setCatalogs] = useState<AdminCatalogsResponse>({ roles: [], carreras: [] })
  const [users, setUsers] = useState<AdminUserListItem[]>([])
  const [paginacion, setPaginacion] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 })
  const [resumen, setResumen] = useState({ total: 0, activos: 0, suspendidos: 0, deshabilitados: 0 })
  const [loadingUsers, setLoadingUsers] = useState(true)
  const [usersError, setUsersError] = useState<string | null>(null)

  const [auditLogs, setAuditLogs] = useState<AdminAuditItem[]>([])
  const [loadingAudit, setLoadingAudit] = useState(true)
  const [auditError, setAuditError] = useState<string | null>(null)

  const [systemHealth, setSystemHealth] = useState<SystemHealthStatus | null>(null)
  const [loadingHealth, setLoadingHealth] = useState(false)
  const [healthError, setHealthError] = useState<string | null>(null)

  // Mensajes globales
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  )

  // Modal crear usuario
  const [isNewUserModalOpen, setIsNewUserModalOpen] = useState(false)
  const [newUserForm, setNewUserForm] = useState(EMPTY_CREATE_FORM)
  const [createError, setCreateError] = useState<string | null>(null)
  const [creatingUser, setCreatingUser] = useState(false)

  // Modal detalle de usuario y roles
  const [detailModalOpen, setDetailModalOpen] = useState(false)
  const [detailUser, setDetailUser] = useState<AdminUserDetailResponse | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [assignRoleForm, setAssignRoleForm] = useState(EMPTY_ASSIGN_ROLE_FORM)
  const [assigningRole, setAssigningRole] = useState(false)
  const [roleActionError, setRoleActionError] = useState<string | null>(null)

  // Modal de confirmación para acciones sensibles
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState | null>(null)
  const [confirmMotivo, setConfirmMotivo] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [confirmError, setConfirmError] = useState<string | null>(null)

  const listRequestIdRef = useRef(0)
  const detailRequestIdRef = useRef(0)

  const isCurrentAdminAccount = useCallback(
    (correo: string) =>
      Boolean(user?.correo && correo.toLowerCase() === user.correo.toLowerCase()),
    [user?.correo]
  )

  const loadCatalogs = useCallback(async () => {
    try {
      const data = await getAdminCatalogs()
      setCatalogs(data)
    } catch {
      // Conserva opciones base si falla
    }
  }, [])

  const loadUsers = useCallback(async () => {
    const reqId = ++listRequestIdRef.current
    setLoadingUsers(true)
    setUsersError(null)

    try {
      const data = await listAdminUsers({
        q: view === 'usuarios' ? appliedSearch || undefined : undefined,
        rol:
          view === 'usuarios' && selectedRole !== 'ALL'
            ? (selectedRole as SystemRoleCode)
            : undefined,
        estado:
          view === 'usuarios' && selectedStatus !== 'ALL'
            ? (selectedStatus as UserAccountStatus)
            : undefined,
        page: view === 'usuarios' ? page : 1,
        limit: view === 'usuarios' ? limit : 5,
      })

      if (reqId !== listRequestIdRef.current) return
      setUsers(data.usuarios)
      setPaginacion(data.paginacion)
      setResumen(data.resumen)
    } catch (err) {
      if (reqId !== listRequestIdRef.current) return
      setUsersError(
        err instanceof AuthApiError
          ? err.message
          : 'No se pudo cargar el padrón de usuarios. Intenta nuevamente.'
      )
    } finally {
      if (reqId === listRequestIdRef.current) {
        setLoadingUsers(false)
      }
    }
  }, [view, appliedSearch, selectedRole, selectedStatus, page])

  const loadAudit = useCallback(async () => {
    setLoadingAudit(true)
    setAuditError(null)
    try {
      const auditLimit = view === 'auditoria' ? 50 : 6
      const data = await listAdminAuditLogs(auditLimit)
      setAuditLogs(data.eventos)
    } catch (err) {
      setAuditError(
        err instanceof AuthApiError
          ? err.message
          : 'No se pudo consultar la bitácora de auditoría.'
      )
    } finally {
      setLoadingAudit(false)
    }
  }, [view])

  const loadHealth = useCallback(async () => {
    setLoadingHealth(true)
    setHealthError(null)
    try {
      const status = await getSystemHealth()
      setSystemHealth(status)
    } catch {
      setHealthError('No fue posible contactar al servicio de salud del backend.')
      setSystemHealth(null)
    } finally {
      setLoadingHealth(false)
    }
  }, [])

  useEffect(() => {
    loadCatalogs()
  }, [loadCatalogs])

  useEffect(() => {
    if (view === 'resumen' || view === 'usuarios' || view === 'sistema') {
      loadUsers()
    }
    if (view === 'resumen' || view === 'auditoria') {
      loadAudit()
    }
    if (view === 'sistema' || view === 'resumen') {
      loadHealth()
    }
  }, [view, loadUsers, loadAudit, loadHealth])

  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedSearch(searchInput.trim())
      setPage(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const openUserDetail = async (usuarioId: string) => {
    const reqId = ++detailRequestIdRef.current
    setDetailModalOpen(true)
    setLoadingDetail(true)
    setDetailError(null)
    setRoleActionError(null)
    setDetailUser(null)
    setAssignRoleForm(EMPTY_ASSIGN_ROLE_FORM)

    try {
      const detail = await getAdminUserDetail(usuarioId)
      if (reqId !== detailRequestIdRef.current) return
      setDetailUser(detail)
    } catch (err) {
      if (reqId !== detailRequestIdRef.current) return
      setDetailError(
        err instanceof AuthApiError
          ? err.message
          : 'No se pudo cargar el detalle del usuario.'
      )
    } finally {
      if (reqId === detailRequestIdRef.current) {
        setLoadingDetail(false)
      }
    }
  }

  const handleCreateUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (creatingUser) return

    setCreateError(null)
    const nombres = newUserForm.nombres.trim()
    const apellidoPaterno = newUserForm.apellidoPaterno.trim()
    const correo = newUserForm.correo.trim().toLowerCase()
    const password = newUserForm.password

    if (!nombres || !apellidoPaterno || !correo) {
      setCreateError('Nombre, apellido paterno y correo institucional son obligatorios.')
      return
    }
    if (password.length < 10) {
      setCreateError('La contraseña inicial debe tener al menos 10 caracteres.')
      return
    }
    if (newUserForm.rolCodigo === 'ALUMNO' && !newUserForm.matricula.trim()) {
      setCreateError('La matrícula es obligatoria para crear un estudiante.')
      return
    }
    if (newUserForm.rolCodigo === 'PROFESOR' && !newUserForm.numeroEmpleado.trim()) {
      setCreateError('El número de empleado es obligatorio para crear un profesor.')
      return
    }
    if (newUserForm.rolCodigo === 'JEFE_CARRERA' && !newUserForm.carreraId) {
      setCreateError('Debes seleccionar una carrera para el rol Jefe de Carrera.')
      return
    }

    setCreatingUser(true)
    try {
      const created = await createAdminUser({
        nombres,
        apellidoPaterno,
        apellidoMaterno: newUserForm.apellidoMaterno.trim() || null,
        correo,
        telefono: newUserForm.telefono.trim() || null,
        password,
        rolCodigo: newUserForm.rolCodigo,
        carreraId:
          newUserForm.rolCodigo === 'ADMINISTRADOR' ? null : newUserForm.carreraId || null,
        matricula: newUserForm.rolCodigo === 'ALUMNO' ? newUserForm.matricula.trim() : null,
        numeroEmpleado:
          newUserForm.rolCodigo === 'PROFESOR' ? newUserForm.numeroEmpleado.trim() : null,
      })

      setIsNewUserModalOpen(false)
      setNewUserForm(EMPTY_CREATE_FORM)
      setFeedback({
        type: 'success',
        message: `Cuenta creada correctamente para ${created.nombreCompleto} (${created.correo}).`,
      })
      setPage(1)
      await Promise.all([loadUsers(), loadAudit()])
    } catch (err) {
      setCreateError(
        err instanceof AuthApiError ? err.message : 'No se pudo registrar el usuario.'
      )
    } finally {
      setCreatingUser(false)
    }
  }

  const handleAssignRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!detailUser || assigningRole) return

    setRoleActionError(null)
    if (assignRoleForm.rolCodigo === 'JEFE_CARRERA' && !assignRoleForm.carreraId) {
      setRoleActionError('Selecciona una carrera para asignar el rol de Jefe de Carrera.')
      return
    }
    if (
      assignRoleForm.rolCodigo === 'ALUMNO' &&
      !detailUser.alumno &&
      !assignRoleForm.matricula.trim()
    ) {
      setRoleActionError('Este usuario no tiene expediente de alumno; captura su matrícula.')
      return
    }
    if (
      assignRoleForm.rolCodigo === 'PROFESOR' &&
      !detailUser.profesor &&
      !assignRoleForm.numeroEmpleado.trim()
    ) {
      setRoleActionError(
        'Este usuario no tiene expediente docente; captura su número de empleado.'
      )
      return
    }

    setAssigningRole(true)
    try {
      const updated = await assignAdminUserRole(detailUser.usuarioId, {
        rolCodigo: assignRoleForm.rolCodigo,
        carreraId:
          assignRoleForm.rolCodigo === 'ADMINISTRADOR' ? null : assignRoleForm.carreraId || null,
        matricula:
          assignRoleForm.rolCodigo === 'ALUMNO' && !detailUser.alumno
            ? assignRoleForm.matricula.trim()
            : null,
        numeroEmpleado:
          assignRoleForm.rolCodigo === 'PROFESOR' && !detailUser.profesor
            ? assignRoleForm.numeroEmpleado.trim()
            : null,
      })

      setDetailUser(updated)
      setAssignRoleForm(EMPTY_ASSIGN_ROLE_FORM)
      setFeedback({
        type: 'success',
        message: `Rol asignado correctamente a ${updated.nombreCompleto}.`,
      })
      await Promise.all([loadUsers(), loadAudit()])
    } catch (err) {
      setRoleActionError(
        err instanceof AuthApiError ? err.message : 'No se pudo asignar el rol.'
      )
    } finally {
      setAssigningRole(false)
    }
  }

  const handleExecuteConfirm = async () => {
    if (!confirmAction || confirming) return

    setConfirming(true)
    setConfirmError(null)
    try {
      if (confirmAction.type === 'STATUS') {
        const updated = await updateAdminUserStatus(confirmAction.usuarioId, {
          estado: confirmAction.estadoNuevo,
          motivo: confirmMotivo.trim() || null,
        })
        if (detailUser?.usuarioId === updated.usuarioId) {
          setDetailUser(updated)
        }
        setFeedback({
          type: 'success',
          message: `La cuenta de ${updated.nombreCompleto} pasó a estado ${updated.estado}.`,
        })
      } else {
        const updated = await revokeAdminUserRole(
          confirmAction.usuarioId,
          confirmAction.usuarioRolId
        )
        if (detailUser?.usuarioId === updated.usuarioId) {
          setDetailUser(updated)
        }
        setFeedback({
          type: 'success',
          message: `Rol ${confirmAction.rolLabel} revocado correctamente de ${updated.nombreCompleto}.`,
        })
      }

      setConfirmAction(null)
      setConfirmMotivo('')
      await Promise.all([loadUsers(), loadAudit()])
    } catch (err) {
      setConfirmError(
        err instanceof AuthApiError
          ? err.message
          : 'No se pudo completar la operación solicitada.'
      )
    } finally {
      setConfirming(false)
    }
  }

  const handleRefreshView = () => {
    if (view === 'resumen') {
      loadUsers()
      loadAudit()
      loadHealth()
    } else if (view === 'usuarios') {
      loadUsers()
    } else if (view === 'auditoria') {
      loadAudit()
    } else if (view === 'sistema') {
      loadHealth()
      loadUsers()
    }
  }

  const careerOptions = [
    { value: '', label: 'Seleccionar carrera...' },
    ...catalogs.carreras.map((c) => ({
      value: c.carreraId,
      label: `${c.codigo} — ${c.nombre}`,
    })),
  ]

  const filteredAuditLogs =
    auditResultFilter === 'ALL'
      ? auditLogs
      : auditLogs.filter((log) => log.resultado === auditResultFilter)

  const columns: Column<AdminUserListItem>[] = [
    {
      key: 'identificador',
      title: 'Identificador',
      width: '140px',
      render: (u) => {
        const idText = u.matricula || u.numeroEmpleado || 'Cuenta interna'
        return (
          <span className="font-mono text-xs font-semibold text-secondary bg-surface-canvas px-2 py-0.5 rounded border border-border-subtle">
            {idText}
          </span>
        )
      },
    },
    {
      key: 'nombre',
      title: 'Usuario y Correo',
      render: (u) => (
        <div>
          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-secondary">{u.nombreCompleto}</span>
            {isCurrentAdminAccount(u.correo) && (
              <Badge variant="info" size="sm">
                Tú
              </Badge>
            )}
          </div>
          <span className="text-[11px] text-secondary-slate font-mono">{u.correo}</span>
        </div>
      ),
    },
    {
      key: 'roles',
      title: 'Roles Activos',
      render: (u) => (
        <div className="flex flex-wrap gap-1">
          {u.roles.length === 0 ? (
            <Badge variant="inactive" size="sm">
              Sin roles
            </Badge>
          ) : (
            u.roles.map((r) => (
              <Badge key={r.usuarioRolId} variant={getRoleBadgeVariant(r.codigo)} size="sm">
                {ROLE_LABELS[r.codigo] || r.nombre}
                {r.carreraCodigo ? ` (${r.carreraCodigo})` : ''}
              </Badge>
            ))
          )}
        </div>
      ),
    },
    {
      key: 'estado',
      title: 'Estatus',
      align: 'center',
      width: '130px',
      render: (u) => (
        <Badge variant={getStatusBadgeVariant(u.estado)} dot size="sm">
          {u.estado}
        </Badge>
      ),
    },
    {
      key: 'creadoEn',
      title: 'Registro',
      width: '150px',
      render: (u) => (
        <span className="text-[11px] text-secondary-slate">{formatDateTime(u.creadoEn)}</span>
      ),
    },
    {
      key: 'acciones',
      title: 'Acciones',
      align: 'right',
      width: '240px',
      render: (u) => {
        const isSelf = isCurrentAdminAccount(u.correo)
        const nextStatuses = getAllowedNextStatuses(u.estado)

        return (
          <div className="flex items-center justify-end gap-1.5 flex-wrap">
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<Eye className="w-3.5 h-3.5 shrink-0" />}
              onClick={() => openUserDetail(u.usuarioId)}
            >
              Detalle
            </Button>

            {!isSelf &&
              nextStatuses.map((nextEstado) => (
                <Button
                  key={nextEstado}
                  variant={nextEstado === 'ACTIVO' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => {
                    setConfirmError(null)
                    setConfirmMotivo('')
                    setConfirmAction({
                      type: 'STATUS',
                      usuarioId: u.usuarioId,
                      nombreCompleto: u.nombreCompleto,
                      estadoActual: u.estado,
                      estadoNuevo: nextEstado,
                    })
                  }}
                >
                  {getStatusActionLabel(nextEstado)}
                </Button>
              ))}
          </div>
        )
      },
    },
  ]

  const meta = VIEW_META[view]

  return (
    <div className="space-y-6">
      {/* Alerta global de éxito o error */}
      {feedback && (
        <div
          className={`p-4 rounded-lg border text-xs flex items-center justify-between ${
            feedback.type === 'success'
              ? 'bg-academic-success-bg border-academic-success-border text-academic-success-text'
              : 'bg-red-50 border-red-200 text-academic-danger'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <Check className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="font-semibold">{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="hover:opacity-75"
            aria-label="Cerrar notificación"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Encabezado contextual según pestaña del sidebar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="text-xs font-bold uppercase tracking-wider text-primary">
              {meta.eyebrow}
            </span>
            <span className="text-secondary-muted">•</span>
            <Badge variant="info" size="sm">
              Sesión: {user?.correo || 'Administrador'}
            </Badge>
          </div>
          <h1 className="text-xl font-bold text-secondary tracking-tight">
            {meta.title}
          </h1>
          <p className="text-xs text-secondary-slate mt-0.5">{meta.subtitle}</p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            leftIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
            onClick={handleRefreshView}
          >
            Actualizar
          </Button>
          {(view === 'resumen' || view === 'usuarios') && (
            <Button
              variant="primary"
              size="md"
              leftIcon={<Plus className="w-4 h-4 shrink-0" />}
              onClick={() => {
                setCreateError(null)
                setNewUserForm(EMPTY_CREATE_FORM)
                setIsNewUserModalOpen(true)
              }}
            >
              Alta de Usuario
            </Button>
          )}
        </div>
      </div>

      {/* KPIs reales en Resumen y Usuarios */}
      {(view === 'resumen' || view === 'usuarios') && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card>
            <CardBody className="p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-secondary-slate">Cuentas Registradas</p>
                <h3 className="text-2xl font-bold text-secondary mt-1 tabular-nums">
                  {resumen.total}
                </h3>
                <p className="text-[11px] text-primary font-medium mt-1">Padrón total en sistema</p>
              </div>
              <div className="w-10 h-10 rounded bg-blue-50 text-primary flex items-center justify-center border border-blue-100">
                <Users className="w-5 h-5" />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-secondary-slate">Cuentas Activas</p>
                <h3 className="text-2xl font-bold text-academic-success mt-1 tabular-nums">
                  {resumen.activos}
                </h3>
                <p className="text-[11px] text-academic-success-text font-medium mt-1">
                  Con acceso habilitado
                </p>
              </div>
              <div className="w-10 h-10 rounded bg-emerald-50 text-academic-success flex items-center justify-center border border-emerald-100">
                <UserCheck className="w-5 h-5" />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-secondary-slate">Cuentas Suspendidas</p>
                <h3 className="text-2xl font-bold text-secondary mt-1 tabular-nums">
                  {resumen.suspendidos}
                </h3>
                <p className="text-[11px] text-academic-warning-text font-medium mt-1">
                  Bloqueo temporal activo
                </p>
              </div>
              <div className="w-10 h-10 rounded bg-amber-50 text-academic-warning flex items-center justify-center border border-amber-100">
                <ShieldAlert className="w-5 h-5" />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-secondary-slate">Cuentas Deshabilitadas</p>
                <h3 className="text-2xl font-bold text-secondary mt-1 tabular-nums">
                  {resumen.deshabilitados}
                </h3>
                <p className="text-[11px] text-secondary-slate mt-1">Historial conservado</p>
              </div>
              <div className="w-10 h-10 rounded bg-surface-canvas text-secondary-muted flex items-center justify-center border border-border">
                <UserX className="w-5 h-5" />
              </div>
            </CardBody>
          </Card>
        </div>
      )}

      {/* VISTA 1: RESUMEN GENERAL (/admin) */}
      {view === 'resumen' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle>Usuarios Recientes</CardTitle>
                  <CardDescription>Últimas cuentas registradas en PostgreSQL</CardDescription>
                </div>
                <Link to="/admin/usuarios">
                  <Button
                    variant="ghost"
                    size="sm"
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  >
                    Ver padrón completo
                  </Button>
                </Link>
              </div>
            </CardHeader>
            <CardBody className="p-0">
              {usersError ? (
                <div className="p-5 text-xs text-academic-danger">{usersError}</div>
              ) : loadingUsers ? (
                <div className="p-6 text-center text-xs text-secondary-slate">
                  Cargando usuarios...
                </div>
              ) : users.length === 0 ? (
                <div className="p-6 text-center text-xs text-secondary-slate">
                  No hay usuarios registrados.
                </div>
              ) : (
                <div className="divide-y divide-border-subtle">
                  {users.map((u) => (
                    <div
                      key={u.usuarioId}
                      className="p-3.5 px-5 flex items-center justify-between gap-3 text-xs hover:bg-surface-canvas transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-secondary truncate">{u.nombreCompleto}</p>
                        <p className="text-[11px] text-secondary-slate font-mono truncate">
                          {u.correo}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge variant={getStatusBadgeVariant(u.estado)} dot size="sm">
                          {u.estado}
                        </Badge>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openUserDetail(u.usuarioId)}
                        >
                          Detalle
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle>Actividad Reciente de Auditoría</CardTitle>
                  <CardDescription>Últimos eventos en auditoria.bitacora</CardDescription>
                </div>
                <Link to="/admin/auditoria">
                  <Button
                    variant="ghost"
                    size="sm"
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  >
                    Ver bitácora completa
                  </Button>
                </Link>
              </div>
            </CardHeader>
            <CardBody className="p-0">
              {auditError ? (
                <div className="p-5 text-xs text-academic-danger">{auditError}</div>
              ) : loadingAudit ? (
                <div className="p-6 text-center text-xs text-secondary-slate">
                  Cargando eventos...
                </div>
              ) : auditLogs.length === 0 ? (
                <div className="p-6 text-center text-xs text-secondary-slate">
                  Sin eventos registrados todavía.
                </div>
              ) : (
                <div className="divide-y divide-border-subtle">
                  {auditLogs.map((log) => (
                    <div
                      key={log.bitacoraId}
                      className="p-3.5 px-5 flex items-center justify-between gap-2 text-xs hover:bg-surface-canvas transition-colors"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-secondary block truncate">
                          {log.codigoAccion}
                        </span>
                        <span className="text-[11px] text-secondary-slate">
                          {log.actorNombre || log.actorCorreo || 'Sistema'} •{' '}
                          {formatDateTime(log.ocurridoEn)}
                        </span>
                      </div>
                      <Badge
                        variant={
                          log.resultado === 'EXITO'
                            ? 'success'
                            : log.resultado === 'DENEGADO'
                            ? 'warning'
                            : 'danger'
                        }
                        size="sm"
                      >
                        {log.resultado}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      {/* VISTA 2: GESTIÓN DE USUARIOS (/admin/usuarios) */}
      {view === 'usuarios' && (
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-secondary">
              Padrón de Usuarios ({paginacion.total})
            </h2>

            <div className="flex flex-wrap items-center gap-3">
              <div className="w-64">
                <Input
                  placeholder="Buscar nombre, correo, matrícula..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  leftIcon={<Search className="w-4 h-4 text-secondary-muted" />}
                />
              </div>

              <div className="w-44">
                <Select
                  value={selectedRole}
                  onChange={(e) => {
                    setSelectedRole(e.target.value)
                    setPage(1)
                  }}
                  options={[
                    { value: 'ALL', label: 'Todos los roles' },
                    { value: 'ALUMNO', label: 'Estudiantes' },
                    { value: 'PROFESOR', label: 'Profesores' },
                    { value: 'JEFE_CARRERA', label: 'Jefes de Carrera' },
                    { value: 'ADMINISTRADOR', label: 'Administradores' },
                  ]}
                />
              </div>

              <div className="w-44">
                <Select
                  value={selectedStatus}
                  onChange={(e) => {
                    setSelectedStatus(e.target.value)
                    setPage(1)
                  }}
                  options={[
                    { value: 'ALL', label: 'Todos los estados' },
                    { value: 'ACTIVO', label: 'Activos' },
                    { value: 'SUSPENDIDO', label: 'Suspendidos' },
                    { value: 'DESHABILITADO', label: 'Deshabilitados' },
                  ]}
                />
              </div>
            </div>
          </div>

          {usersError ? (
            <Card>
              <CardBody className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3 text-xs text-secondary">
                  <AlertCircle className="w-5 h-5 text-academic-danger shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Error al consultar usuarios</p>
                    <p className="text-secondary-slate mt-0.5">{usersError}</p>
                  </div>
                </div>
                <Button variant="secondary" size="sm" onClick={loadUsers}>
                  Reintentar
                </Button>
              </CardBody>
            </Card>
          ) : loadingUsers ? (
            <Card>
              <CardBody className="p-8 text-center text-xs text-secondary-slate">
                Cargando usuarios desde PostgreSQL...
              </CardBody>
            </Card>
          ) : (
            <>
              <Table
                columns={columns}
                data={users}
                rowKey={(u) => u.usuarioId}
                emptyMessage="No se encontraron usuarios que coincidan con los filtros seleccionados."
              />

              {paginacion.totalPages > 1 && (
                <div className="flex items-center justify-between text-xs text-secondary-slate pt-1">
                  <span>
                    Página <strong className="text-secondary">{paginacion.page}</strong> de{' '}
                    <strong className="text-secondary">{paginacion.totalPages}</strong> (
                    {paginacion.total} registros)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={page <= 1}
                      leftIcon={<ChevronLeft className="w-3.5 h-3.5" />}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Anterior
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={page >= paginacion.totalPages}
                      rightIcon={<ChevronRight className="w-3.5 h-3.5" />}
                      onClick={() => setPage((p) => Math.min(paginacion.totalPages, p + 1))}
                    >
                      Siguiente
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* VISTA 3: BITÁCORA DE AUDITORÍA (/admin/auditoria) */}
      {view === 'auditoria' && (
        <Card>
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle>Registro de Eventos ({filteredAuditLogs.length})</CardTitle>
                <CardDescription>
                  Eventos recientes almacenados en auditoria.bitacora (sin contraseñas ni tokens)
                </CardDescription>
              </div>
              <div className="w-48">
                <Select
                  value={auditResultFilter}
                  onChange={(e) => setAuditResultFilter(e.target.value)}
                  options={[
                    { value: 'ALL', label: 'Todos los resultados' },
                    { value: 'EXITO', label: 'Solo EXITO' },
                    { value: 'DENEGADO', label: 'Solo DENEGADO' },
                    { value: 'ERROR', label: 'Solo ERROR' },
                  ]}
                />
              </div>
            </div>
          </CardHeader>
          <CardBody className="p-0">
            {auditError ? (
              <div className="p-5 text-xs text-academic-danger flex items-center justify-between gap-2">
                <span>{auditError}</span>
                <Button variant="secondary" size="sm" onClick={loadAudit}>
                  Reintentar
                </Button>
              </div>
            ) : loadingAudit ? (
              <div className="p-6 text-center text-xs text-secondary-slate">
                Cargando eventos de auditoría...
              </div>
            ) : filteredAuditLogs.length === 0 ? (
              <div className="p-6 text-center text-xs text-secondary-slate">
                No hay eventos que coincidan con el filtro seleccionado.
              </div>
            ) : (
              <div className="divide-y divide-border-subtle">
                {filteredAuditLogs.map((log) => (
                  <div
                    key={log.bitacoraId}
                    className="p-4 px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-surface-canvas transition-colors"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-2 h-2 rounded-full bg-primary mt-1.5 shrink-0" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-secondary">
                            {log.codigoAccion}
                          </span>
                          {log.tipoRecurso && (
                            <span className="text-[10px] font-mono bg-surface-canvas px-1.5 py-0.5 rounded border border-border-subtle text-secondary-slate">
                              {log.tipoRecurso}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-secondary-slate mt-0.5">
                          Actor:{' '}
                          <strong className="text-secondary">
                            {log.actorNombre || log.actorCorreo || 'Sistema'}
                          </strong>
                          {log.actorCorreo && log.actorNombre ? ` (${log.actorCorreo})` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-right shrink-0">
                      <span className="font-mono text-[11px] text-secondary-muted">
                        {formatDateTime(log.ocurridoEn)}
                      </span>
                      <Badge
                        variant={
                          log.resultado === 'EXITO'
                            ? 'success'
                            : log.resultado === 'DENEGADO'
                            ? 'warning'
                            : 'danger'
                        }
                        size="sm"
                      >
                        {log.resultado}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {/* VISTA 4: ESTADO DEL SISTEMA (/admin/sistema) */}
      {view === 'sistema' && (
        <div className="space-y-6">
          {healthError && (
            <Card>
              <CardBody className="p-5 flex items-center justify-between gap-4 text-xs text-academic-danger">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{healthError}</span>
                </div>
                <Button variant="secondary" size="sm" onClick={loadHealth}>
                  Reintentar
                </Button>
              </CardBody>
            </Card>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card>
              <CardBody className="p-5 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-secondary-slate">API Backend (Express)</p>
                  <div className="mt-2">
                    <Badge
                      variant={systemHealth?.apiOnline ? 'success' : 'danger'}
                      dot
                      size="sm"
                    >
                      {loadingHealth
                        ? 'Verificando...'
                        : systemHealth?.apiOnline
                        ? 'EN LÍNEA'
                        : 'NO DISPONIBLE'}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-secondary-slate mt-2 font-mono">
                    GET /api/v1/health
                  </p>
                </div>
                <div className="w-10 h-10 rounded bg-blue-50 text-primary flex items-center justify-center border border-blue-100">
                  <Server className="w-5 h-5" />
                </div>
              </CardBody>
            </Card>

            <Card>
              <CardBody className="p-5 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-secondary-slate">Base de Datos PostgreSQL</p>
                  <div className="mt-2">
                    <Badge
                      variant={systemHealth?.databaseConnected ? 'success' : 'danger'}
                      dot
                      size="sm"
                    >
                      {loadingHealth
                        ? 'Verificando...'
                        : systemHealth?.databaseConnected
                        ? 'CONECTADA'
                        : 'DESCONECTADA'}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-secondary-slate mt-2 font-mono">
                    GET /api/v1/health/ready
                  </p>
                </div>
                <div className="w-10 h-10 rounded bg-emerald-50 text-academic-success flex items-center justify-center border border-emerald-100">
                  <Database className="w-5 h-5" />
                </div>
              </CardBody>
            </Card>

            <Card>
              <CardBody className="p-5 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-secondary-slate">Tiempo Activo del Servidor</p>
                  <h3 className="text-xl font-bold text-secondary mt-1 font-mono tabular-nums">
                    {loadingHealth ? '...' : formatUptime(systemHealth?.uptimeSeconds ?? null)}
                  </h3>
                  <p className="text-[11px] text-secondary-slate mt-1">
                    Última consulta: {formatDateTime(systemHealth?.checkedAt)}
                  </p>
                </div>
                <div className="w-10 h-10 rounded bg-surface-canvas text-secondary-muted flex items-center justify-center border border-border">
                  <Clock className="w-5 h-5" />
                </div>
              </CardBody>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Diagnóstico de Catálogos y Cuentas</CardTitle>
              <CardDescription>
                Información real consultada directamente a los esquemas de PostgreSQL
              </CardDescription>
            </CardHeader>
            <CardBody className="p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div className="p-3 bg-surface-canvas rounded border border-border">
                <span className="text-[11px] text-secondary-slate block">Roles en Catálogo</span>
                <strong className="text-lg font-mono text-secondary">{catalogs.roles.length}</strong>
              </div>
              <div className="p-3 bg-surface-canvas rounded border border-border">
                <span className="text-[11px] text-secondary-slate block">Carreras Activas</span>
                <strong className="text-lg font-mono text-secondary">
                  {catalogs.carreras.length}
                </strong>
              </div>
              <div className="p-3 bg-surface-canvas rounded border border-border">
                <span className="text-[11px] text-secondary-slate block">Cuentas Totales</span>
                <strong className="text-lg font-mono text-secondary">{resumen.total}</strong>
              </div>
            </CardBody>
          </Card>
        </div>
      )}

      {/* Modal 1: Alta de Nuevo Usuario */}
      <Modal
        isOpen={isNewUserModalOpen}
        onClose={() => !creatingUser && setIsNewUserModalOpen(false)}
        title="Dar de Alta Nuevo Usuario"
        description="Se creará la persona, cuenta local con contraseña Argon2id, rol inicial y expediente académico si aplica."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={creatingUser}
              onClick={() => setIsNewUserModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button variant="primary" disabled={creatingUser} onClick={handleCreateUserSubmit}>
              {creatingUser ? 'Registrando...' : 'Registrar Usuario'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleCreateUserSubmit} className="space-y-3">
          {createError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-academic-danger flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{createError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Nombres *"
              placeholder="Ej. María Fernanda"
              value={newUserForm.nombres}
              onChange={(e) => setNewUserForm({ ...newUserForm, nombres: e.target.value })}
              disabled={creatingUser}
              required
            />
            <Input
              label="Apellido Paterno *"
              placeholder="Ej. López"
              value={newUserForm.apellidoPaterno}
              onChange={(e) =>
                setNewUserForm({ ...newUserForm, apellidoPaterno: e.target.value })
              }
              disabled={creatingUser}
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Apellido Materno"
              placeholder="Opcional"
              value={newUserForm.apellidoMaterno}
              onChange={(e) =>
                setNewUserForm({ ...newUserForm, apellidoMaterno: e.target.value })
              }
              disabled={creatingUser}
            />
            <Input
              label="Teléfono"
              placeholder="Ej. 722-123-4567"
              value={newUserForm.telefono}
              onChange={(e) => setNewUserForm({ ...newUserForm, telefono: e.target.value })}
              disabled={creatingUser}
            />
          </div>

          <Input
            label="Correo Institucional *"
            type="email"
            placeholder="usuario@securecampus.edu"
            value={newUserForm.correo}
            onChange={(e) => setNewUserForm({ ...newUserForm, correo: e.target.value })}
            disabled={creatingUser}
            required
          />

          <Input
            label="Contraseña Inicial * (mínimo 10 caracteres)"
            type="password"
            placeholder="Mínimo 10 caracteres"
            value={newUserForm.password}
            onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
            disabled={creatingUser}
            required
          />

          <Select
            label="Rol Inicial *"
            value={newUserForm.rolCodigo}
            onChange={(e) =>
              setNewUserForm({
                ...newUserForm,
                rolCodigo: e.target.value as SystemRoleCode,
                carreraId: '',
                matricula: '',
                numeroEmpleado: '',
              })
            }
            disabled={creatingUser}
            options={[
              { value: 'ALUMNO', label: 'Estudiante (ALUMNO)' },
              { value: 'PROFESOR', label: 'Profesor (PROFESOR)' },
              { value: 'JEFE_CARRERA', label: 'Jefe de Carrera (JEFE_CARRERA)' },
              { value: 'ADMINISTRADOR', label: 'Administrador (ADMINISTRADOR)' },
            ]}
          />

          {newUserForm.rolCodigo === 'ALUMNO' && (
            <Input
              label="Matrícula *"
              placeholder="Ej. 20260481"
              value={newUserForm.matricula}
              onChange={(e) => setNewUserForm({ ...newUserForm, matricula: e.target.value })}
              disabled={creatingUser}
              required
            />
          )}

          {newUserForm.rolCodigo === 'PROFESOR' && (
            <Input
              label="Número de Empleado *"
              placeholder="Ej. DOC-9921"
              value={newUserForm.numeroEmpleado}
              onChange={(e) =>
                setNewUserForm({ ...newUserForm, numeroEmpleado: e.target.value })
              }
              disabled={creatingUser}
              required
            />
          )}

          {newUserForm.rolCodigo !== 'ADMINISTRADOR' && (
            <Select
              label={
                newUserForm.rolCodigo === 'JEFE_CARRERA'
                  ? 'Carrera asignada *'
                  : 'Carrera inicial (opcional)'
              }
              value={newUserForm.carreraId}
              onChange={(e) => setNewUserForm({ ...newUserForm, carreraId: e.target.value })}
              disabled={creatingUser}
              options={careerOptions}
            />
          )}
        </form>
      </Modal>

      {/* Modal 2: Detalle de Usuario y Gestión de Roles */}
      <Modal
        isOpen={detailModalOpen}
        onClose={() => setDetailModalOpen(false)}
        title="Detalle de Cuenta y Roles"
        description={detailUser ? `${detailUser.nombreCompleto} • ${detailUser.correo}` : undefined}
        footer={
          <Button variant="secondary" onClick={() => setDetailModalOpen(false)}>
            Cerrar
          </Button>
        }
      >
        {loadingDetail ? (
          <p className="text-xs text-secondary-slate py-6 text-center">
            Cargando detalle desde PostgreSQL...
          </p>
        ) : detailError || !detailUser ? (
          <p className="text-xs text-academic-danger py-4">
            {detailError || 'No se encontró la información del usuario.'}
          </p>
        ) : (
          <div className="space-y-5 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3 bg-surface-canvas rounded border border-border">
              <div>
                <span className="text-[11px] text-secondary-slate block">Estado de Cuenta</span>
                <Badge variant={getStatusBadgeVariant(detailUser.estado)} dot size="sm">
                  {detailUser.estado}
                </Badge>
              </div>
              <div>
                <span className="text-[11px] text-secondary-slate block">Sesiones Activas</span>
                <strong className="text-secondary font-mono">{detailUser.sesionesActivas}</strong>
              </div>
              <div>
                <span className="text-[11px] text-secondary-slate block">Teléfono</span>
                <strong className="text-secondary font-mono">
                  {detailUser.telefono || 'Sin registrar'}
                </strong>
              </div>
              <div>
                <span className="text-[11px] text-secondary-slate block">Credencial Local</span>
                <strong className="text-secondary font-mono">
                  {detailUser.credencial
                    ? `${detailUser.credencial.estado} (${detailUser.credencial.intentosFallidos} fallos)`
                    : 'Sin credencial local'}
                </strong>
              </div>
            </div>

            {detailUser.alumno && (
              <div className="p-3 bg-surface-canvas rounded border border-border space-y-1">
                <p className="font-semibold text-secondary">Expediente de Estudiante</p>
                <p className="text-secondary-slate">
                  Matrícula:{' '}
                  <strong className="text-secondary font-mono">
                    {detailUser.alumno.matricula}
                  </strong>{' '}
                  • Estado: <strong className="text-secondary">{detailUser.alumno.estado}</strong>
                </p>
                <p className="text-secondary-slate">
                  Carrera vigente:{' '}
                  <strong className="text-secondary">
                    {detailUser.alumno.carreraActual
                      ? `${detailUser.alumno.carreraActual.nombre} (${detailUser.alumno.carreraActual.codigo})`
                      : 'Sin carrera asignada'}
                  </strong>
                </p>
              </div>
            )}

            {detailUser.profesor && (
              <div className="p-3 bg-surface-canvas rounded border border-border space-y-1">
                <p className="font-semibold text-secondary">Expediente Docente</p>
                <p className="text-secondary-slate">
                  Nómina:{' '}
                  <strong className="text-secondary font-mono">
                    {detailUser.profesor.numeroEmpleado}
                  </strong>{' '}
                  • Estado:{' '}
                  <strong className="text-secondary">{detailUser.profesor.estado}</strong>
                </p>
                <p className="text-secondary-slate">
                  Carreras:{' '}
                  <strong className="text-secondary">
                    {detailUser.profesor.carreras.length > 0
                      ? detailUser.profesor.carreras.map((c) => c.codigo).join(', ')
                      : 'Sin adscripción'}
                  </strong>
                </p>
              </div>
            )}

            <div className="space-y-2">
              <h3 className="font-bold text-secondary flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-primary" />
                Roles Activos ({detailUser.rolesActivos.length})
              </h3>

              {detailUser.rolesActivos.length === 0 ? (
                <p className="text-secondary-slate italic">
                  Esta cuenta no tiene roles activos asignados.
                </p>
              ) : (
                <div className="space-y-2">
                  {detailUser.rolesActivos.map((r) => {
                    const isSelf = isCurrentAdminAccount(detailUser.correo)
                    const rolLabel = `${ROLE_LABELS[r.codigo] || r.nombre}${
                      r.carreraCodigo ? ` (${r.carreraCodigo})` : ''
                    }`
                    return (
                      <div
                        key={r.usuarioRolId}
                        className="flex items-center justify-between p-2.5 rounded border border-border bg-surface-lowest"
                      >
                        <div>
                          <Badge variant={getRoleBadgeVariant(r.codigo)} size="sm">
                            {rolLabel}
                          </Badge>
                          <p className="text-[10px] text-secondary-slate mt-1">
                            Asignado el {formatDateTime(r.asignadoEn)}
                          </p>
                        </div>

                        {!isSelf && (
                          <Button
                            variant="ghost"
                            size="sm"
                            leftIcon={<Trash2 className="w-3.5 h-3.5 text-academic-danger" />}
                            onClick={() => {
                              setConfirmError(null)
                              setConfirmAction({
                                type: 'REVOKE_ROLE',
                                usuarioId: detailUser.usuarioId,
                                nombreCompleto: detailUser.nombreCompleto,
                                usuarioRolId: r.usuarioRolId,
                                rolLabel,
                              })
                            }}
                          >
                            Revocar
                          </Button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {!isCurrentAdminAccount(detailUser.correo) ? (
              <form
                onSubmit={handleAssignRoleSubmit}
                className="pt-3 border-t border-border space-y-3"
              >
                <p className="font-bold text-secondary">Asignar Nuevo Rol</p>

                {roleActionError && (
                  <div className="p-2.5 bg-red-50 border border-red-200 rounded text-academic-danger">
                    {roleActionError}
                  </div>
                )}

                <Select
                  label="Rol a asignar"
                  value={assignRoleForm.rolCodigo}
                  onChange={(e) =>
                    setAssignRoleForm({
                      rolCodigo: e.target.value as SystemRoleCode,
                      carreraId: '',
                      matricula: '',
                      numeroEmpleado: '',
                    })
                  }
                  disabled={assigningRole}
                  options={[
                    { value: 'ALUMNO', label: 'Estudiante (ALUMNO)' },
                    { value: 'PROFESOR', label: 'Profesor (PROFESOR)' },
                    { value: 'JEFE_CARRERA', label: 'Jefe de Carrera (JEFE_CARRERA)' },
                    { value: 'ADMINISTRADOR', label: 'Administrador (ADMINISTRADOR)' },
                  ]}
                />

                {assignRoleForm.rolCodigo === 'ALUMNO' && !detailUser.alumno && (
                  <Input
                    label="Matrícula para nuevo expediente *"
                    placeholder="Ej. 20260482"
                    value={assignRoleForm.matricula}
                    onChange={(e) =>
                      setAssignRoleForm({ ...assignRoleForm, matricula: e.target.value })
                    }
                    disabled={assigningRole}
                  />
                )}

                {assignRoleForm.rolCodigo === 'PROFESOR' && !detailUser.profesor && (
                  <Input
                    label="Número de Empleado para nuevo expediente *"
                    placeholder="Ej. DOC-9922"
                    value={assignRoleForm.numeroEmpleado}
                    onChange={(e) =>
                      setAssignRoleForm({ ...assignRoleForm, numeroEmpleado: e.target.value })
                    }
                    disabled={assigningRole}
                  />
                )}

                {assignRoleForm.rolCodigo === 'JEFE_CARRERA' && (
                  <Select
                    label="Carrera de ámbito *"
                    value={assignRoleForm.carreraId}
                    onChange={(e) =>
                      setAssignRoleForm({ ...assignRoleForm, carreraId: e.target.value })
                    }
                    disabled={assigningRole}
                    options={careerOptions}
                  />
                )}

                <Button variant="primary" size="sm" type="submit" disabled={assigningRole}>
                  {assigningRole ? 'Asignando...' : 'Asignar Rol'}
                </Button>
              </form>
            ) : (
              <div className="p-3 bg-blue-50/60 border border-blue-100 rounded text-[11px] text-secondary-slate">
                Por separación de funciones, no puedes asignarte ni revocarte roles en tu propia
                cuenta administrativa.
              </div>
            )}

            {detailUser.historialRoles.length > 0 && (
              <div className="pt-3 border-t border-border space-y-1.5">
                <p className="font-semibold text-secondary-slate">
                  Historial de Roles Revocados ({detailUser.historialRoles.length})
                </p>
                {detailUser.historialRoles.map((r) => (
                  <div
                    key={r.usuarioRolId}
                    className="flex items-center justify-between text-[11px] text-secondary-slate"
                  >
                    <span>
                      {ROLE_LABELS[r.codigo] || r.nombre}
                      {r.carreraCodigo ? ` (${r.carreraCodigo})` : ''}
                    </span>
                    <span className="font-mono">Revocado: {formatDateTime(r.revocadoEn)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Modal 3: Confirmación de Operaciones Sensibles */}
      <Modal
        isOpen={Boolean(confirmAction)}
        onClose={() => !confirming && setConfirmAction(null)}
        title={
          confirmAction?.type === 'STATUS'
            ? `Confirmar cambio de estado a ${confirmAction.estadoNuevo}`
            : 'Confirmar revocación de rol'
        }
        description="Esta operación quedará registrada en la bitácora de auditoría."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={confirming}
              onClick={() => setConfirmAction(null)}
            >
              Cancelar
            </Button>
            <Button variant="primary" disabled={confirming} onClick={handleExecuteConfirm}>
              {confirming ? 'Procesando...' : 'Confirmar Operación'}
            </Button>
          </>
        }
      >
        {confirmAction && (
          <div className="space-y-3 text-xs">
            {confirmError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded text-academic-danger flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{confirmError}</span>
              </div>
            )}

            {confirmAction.type === 'STATUS' ? (
              <>
                <p className="text-secondary leading-relaxed">
                  Vas a cambiar el estado de la cuenta de{' '}
                  <strong>{confirmAction.nombreCompleto}</strong> de{' '}
                  <strong className="font-mono">{confirmAction.estadoActual}</strong> a{' '}
                  <strong className="font-mono">{confirmAction.estadoNuevo}</strong>.
                  {confirmAction.estadoNuevo !== 'ACTIVO' &&
                    ' Sus sesiones activas serán revocadas inmediatamente.'}
                </p>
                <Input
                  label="Motivo (opcional, se registra en auditoría)"
                  placeholder="Ej. Solicitud administrativa o baja temporal"
                  value={confirmMotivo}
                  onChange={(e) => setConfirmMotivo(e.target.value)}
                  disabled={confirming}
                />
              </>
            ) : (
              <p className="text-secondary leading-relaxed">
                ¿Seguro que deseas revocar el rol <strong>{confirmAction.rolLabel}</strong> a{' '}
                <strong>{confirmAction.nombreCompleto}</strong>? El historial de la asignación se
                conservará en base de datos.
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}