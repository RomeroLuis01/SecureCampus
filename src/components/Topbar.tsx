import React, { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import {
  Bell,
  Search,
  LogOut,
  User as UserIcon,
  Calendar,
  Check,
  RefreshCw,
  Menu,
} from 'lucide-react'
import { cn } from '../utils'
import { Badge } from './Badge'

export interface NotificationItem {
  id: string
  title: string
  message: string
  time: string
  read: boolean
  type?: 'info' | 'warning' | 'success'
}

export interface TopbarProps {
  userName?: string
  userEmail?: string
  userRole?: string
  portalTitle?: string
  profilePath?: string
  userAvatar?: string
  term?: string
  notifications?: NotificationItem[]
  onSearch?: (query: string) => void
  onLogout?: () => void
  isLoggingOut?: boolean
  onMarkNotificationAsRead?: (id: string) => void
  onOpenMobileMenu?: () => void
}

export const Topbar: React.FC<TopbarProps> = ({
  userName = 'Usuario Institucional',
  userEmail = 'usuario@securecampus.edu',
  userRole = 'Estudiante',
  portalTitle,
  profilePath,
  userAvatar,
  term,
  notifications,
  onSearch,
  onLogout,
  isLoggingOut = false,
  onMarkNotificationAsRead,
  onOpenMobileMenu,
}) => {
  const [searchQuery, setSearchQuery] = useState('')
  const [showNotifications, setShowNotifications] = useState(false)
  const [showUserMenu, setShowUserMenu] = useState(false)
  const menusRef = useRef<HTMLDivElement>(null)

  const unreadCount = notifications ? notifications.filter((n) => !n.read).length : 0

  useEffect(() => {
    if (!showNotifications && !showUserMenu) return

    const handleClickOutside = (e: MouseEvent) => {
      if (menusRef.current && !menusRef.current.contains(e.target as Node)) {
        setShowNotifications(false)
        setShowUserMenu(false)
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowNotifications(false)
        setShowUserMenu(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [showNotifications, showUserMenu])

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (onSearch) onSearch(searchQuery)
  }

  return (
    <header className="h-16 bg-surface-lowest border-b border-border px-4 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-20 font-sans shadow-sm">
      {/* Lado Izquierdo: Botón Móvil + Buscador (si está habilitado) o Título de Portal */}
      <div className="flex items-center gap-2.5 flex-1 min-w-0">
        {onOpenMobileMenu && (
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Abrir menú de navegación"
            title="Abrir menú"
            className="md:hidden p-2 -ml-1 rounded text-secondary-slate hover:text-secondary hover:bg-surface-canvas focus:outline-none focus:ring-2 focus:ring-tertiary transition-colors shrink-0"
          >
            <Menu className="w-5 h-5 shrink-0" />
          </button>
        )}

        {onSearch ? (
          <div className="flex-1 max-w-md min-w-0">
            <form onSubmit={handleSearchSubmit} className="relative flex items-center">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-secondary-muted pointer-events-none shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Buscar en el portal"
                placeholder="Buscar matrículas, asignaturas, actas o expedientes..."
                className="w-full h-9 pl-9 pr-3 text-xs bg-surface-canvas text-secondary border border-border rounded placeholder:text-secondary-muted/70 focus:outline-none focus:ring-1 focus:ring-tertiary focus:border-tertiary transition-colors"
              />
            </form>
          </div>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            <div className="md:hidden w-7 h-7 rounded bg-primary text-white flex items-center justify-center font-bold text-[11px] tracking-wider shrink-0">
              SC
            </div>
            <span className="text-xs font-semibold text-secondary truncate">
              {portalTitle || 'SecureCampus'}
            </span>
          </div>
        )}
      </div>

      {/* Acciones Derechas */}
      <div ref={menusRef} className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Periodo Académico Activo (solo si se proporciona un dato real) */}
        {term && (
          <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 bg-surface-canvas border border-border rounded text-xs text-secondary-slate shrink-0 leading-none">
            <Calendar className="w-3.5 h-3.5 text-primary shrink-0" />
            <span className="font-semibold text-secondary">{term}</span>
          </div>
        )}

        {/* Notificaciones (solo si el rol provee notificaciones reales) */}
        {notifications !== undefined && (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowNotifications(!showNotifications)
                setShowUserMenu(false)
              }}
              className="p-2 rounded flex items-center justify-center text-secondary-slate hover:text-secondary hover:bg-surface-canvas focus:outline-none focus:ring-2 focus:ring-tertiary transition-colors relative"
              title="Notificaciones"
              aria-label="Ver notificaciones"
              aria-expanded={showNotifications}
            >
              <Bell className="w-4 h-4 shrink-0" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-academic-danger ring-2 ring-white shrink-0" />
              )}
            </button>

            {/* Menú de Notificaciones */}
            {showNotifications && (
              <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] bg-surface-lowest border border-border-strong rounded-lg shadow-layer-2 py-2 z-50 animate-in fade-in slide-in-from-top-2">
                <div className="px-4 py-2 border-b border-border-subtle flex items-center justify-between">
                  <span className="text-xs font-bold text-secondary uppercase tracking-wider">
                    Notificaciones
                  </span>
                  {unreadCount > 0 && (
                    <span className="text-[11px] font-semibold text-primary">
                      {unreadCount} nuevas
                    </span>
                  )}
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-border-subtle">
                  {notifications.length === 0 ? (
                    <div className="p-4 text-center text-xs text-secondary-slate">
                      Sin notificaciones pendientes
                    </div>
                  ) : (
                    notifications.map((notif) => (
                      <div
                        key={notif.id}
                        className={cn(
                          'p-3 hover:bg-surface-canvas transition-colors flex items-start justify-between gap-2',
                          !notif.read && 'bg-blue-50/40'
                        )}
                      >
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-secondary">
                            {notif.title}
                          </p>
                          <p className="text-[11px] text-secondary-slate mt-0.5 leading-snug">
                            {notif.message}
                          </p>
                          <span className="text-[10px] text-secondary-muted mt-1 block">
                            {notif.time}
                          </span>
                        </div>
                        {!notif.read && onMarkNotificationAsRead && (
                          <button
                            type="button"
                            onClick={() => onMarkNotificationAsRead(notif.id)}
                            className="text-secondary-muted hover:text-primary p-1 flex items-center justify-center shrink-0 rounded transition-colors"
                            title="Marcar como leída"
                            aria-label="Marcar notificación como leída"
                          >
                            <Check className="w-3.5 h-3.5 shrink-0" />
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Perfil de Usuario */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setShowUserMenu(!showUserMenu)
              setShowNotifications(false)
            }}
            className="flex items-center gap-2 p-1 rounded hover:bg-surface-canvas transition-colors text-left focus:outline-none focus:ring-2 focus:ring-tertiary"
            aria-label="Menú de usuario"
            aria-expanded={showUserMenu}
            aria-haspopup="menu"
          >
            {userAvatar ? (
              <img
                src={userAvatar}
                alt={userName}
                className="w-8 h-8 rounded-full border border-border-strong object-cover shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-primary text-white flex items-center justify-center text-xs font-bold shrink-0 shadow-sm">
                {userName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="hidden sm:block min-w-0">
              <p className="text-xs font-semibold text-secondary leading-tight truncate max-w-[140px]">
                {userName}
              </p>
              <Badge variant="info" size="sm" className="mt-0.5 text-[9px] py-0 px-1 shrink-0">
                {userRole}
              </Badge>
            </div>
          </button>

          {/* Menú de Usuario */}
          {showUserMenu && (
            <div
              role="menu"
              aria-label="Opciones de usuario"
              className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-2rem)] bg-surface-lowest border border-border-strong rounded-lg shadow-layer-2 py-1.5 z-50 animate-in fade-in slide-in-from-top-2"
            >
              <div className="px-3.5 py-2 border-b border-border-subtle">
                <p className="text-xs font-semibold text-secondary break-words">{userName}</p>
                <p className="text-[11px] text-secondary-slate break-all">{userEmail}</p>
              </div>

              {profilePath && (
                <div className="py-1">
                  <Link
                    to={profilePath}
                    role="menuitem"
                    onClick={() => setShowUserMenu(false)}
                    className="px-3.5 py-2 flex items-center gap-2 text-xs text-secondary-slate hover:text-secondary hover:bg-surface-canvas focus:outline-none focus:bg-surface-canvas transition-colors font-medium"
                  >
                    <UserIcon className="w-3.5 h-3.5 text-secondary-muted shrink-0" />
                    <span>Mi Expediente</span>
                  </Link>
                </div>
              )}

              {onLogout && (
                <div className={cn(profilePath && 'border-t border-border-subtle pt-1')}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowUserMenu(false)
                      onLogout()
                    }}
                    disabled={isLoggingOut}
                    aria-label="Cerrar sesión institucional"
                    className={cn(
                      'w-full px-3.5 py-2 flex items-center gap-2 text-xs text-academic-danger hover:bg-red-50 text-left transition-colors font-medium',
                      'focus:outline-none focus:bg-red-50',
                      isLoggingOut && 'opacity-60 cursor-not-allowed'
                    )}
                  >
                    {isLoggingOut ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0 text-academic-danger" />
                    ) : (
                      <LogOut className="w-3.5 h-3.5 shrink-0 text-academic-danger" />
                    )}
                    <span>{isLoggingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
