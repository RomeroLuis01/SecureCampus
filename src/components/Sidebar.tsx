import React, { useEffect } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Shield,
  LogOut,
  RefreshCw,
  X,
} from 'lucide-react'
import { cn } from '../utils'
import { Badge } from './Badge'

export interface NavItem {
  label: string
  to: string
  icon: React.ReactNode
  exact?: boolean
  badge?: string | number
  badgeVariant?: 'success' | 'warning' | 'danger' | 'info'
}

export interface SidebarProps {
  roleName?: string
  roleTitle?: string
  navItems: NavItem[]
  isCollapsed?: boolean
  onToggleCollapse?: () => void
  isMobileOpen?: boolean
  onCloseMobile?: () => void
  footerAction?: React.ReactNode
  onLogout?: () => void
  isLoggingOut?: boolean
}

export const Sidebar: React.FC<SidebarProps> = ({
  roleName = 'ESTUDIANTE',
  roleTitle = 'Portal Académico',
  navItems,
  isCollapsed = false,
  onToggleCollapse,
  isMobileOpen = false,
  onCloseMobile,
  footerAction,
  onLogout,
  isLoggingOut = false,
}) => {
  const location = useLocation()
  const effectiveCollapsed = isCollapsed && !isMobileOpen

  useEffect(() => {
    if (!isMobileOpen || !onCloseMobile) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseMobile()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isMobileOpen, onCloseMobile])

  return (
    <>
      {isMobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-secondary/45 backdrop-blur-[1px] md:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Menú principal de navegación"
        className={cn(
          'bg-surface-lowest border-r border-border flex-col transition-all duration-300 select-none font-sans shadow-layer-1',
          isMobileOpen
            ? 'fixed inset-y-0 left-0 z-50 flex w-64 max-w-[85vw] h-screen'
            : 'hidden md:flex h-screen sticky top-0 z-30',
          !isMobileOpen && (effectiveCollapsed ? 'md:w-16' : 'md:w-60')
        )}
      >
        {/* Cabecera del Sidebar con Marca Institucional */}
        <div className="h-16 border-b border-border-subtle flex items-center px-4 justify-between bg-surface-lowest">
          {!effectiveCollapsed ? (
            <div className="flex items-center space-x-2.5 overflow-hidden">
              <div className="w-8 h-8 rounded bg-primary text-white flex items-center justify-center font-bold text-xs tracking-wider shrink-0 shadow-sm">
                SC
              </div>
              <div className="truncate">
                <h2 className="text-sm font-bold text-secondary tracking-tight leading-tight">
                  SecureCampus
                </h2>
                <p className="text-[10px] text-secondary-slate uppercase font-medium tracking-wider">
                  {roleTitle}
                </p>
              </div>
            </div>
          ) : (
            <div className="w-8 h-8 mx-auto rounded bg-primary text-white flex items-center justify-center font-bold text-xs">
              SC
            </div>
          )}

          {isMobileOpen && onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="md:hidden p-1.5 rounded flex items-center justify-center text-secondary-muted hover:text-secondary hover:bg-surface-low focus:outline-none focus:ring-2 focus:ring-tertiary transition-colors shrink-0"
              title="Cerrar menú"
              aria-label="Cerrar menú de navegación"
            >
              <X className="w-4 h-4 shrink-0" />
            </button>
          )}

          {!isMobileOpen && onToggleCollapse && !effectiveCollapsed && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="hidden md:flex p-1 rounded items-center justify-center text-secondary-muted hover:text-secondary hover:bg-surface-low focus:outline-none focus:ring-2 focus:ring-tertiary transition-colors shrink-0"
              title="Colapsar menú"
              aria-label="Colapsar menú"
            >
              <ChevronLeft className="w-4 h-4 shrink-0" />
            </button>
          )}
        </div>

        {/* Indicador de Rol */}
        {!effectiveCollapsed && (
          <div className="px-4 py-2.5 bg-surface-canvas border-b border-border-subtle flex items-center justify-between">
            <span className="text-[10px] uppercase font-bold text-secondary-slate tracking-wider flex items-center gap-1.5 leading-none">
              <Shield className="w-3 h-3 text-primary shrink-0" />
              Rol Activo
            </span>
            <Badge variant="info" size="sm" className="shrink-0">
              {roleName}
            </Badge>
          </div>
        )}

        {/* Navegación Principal */}
        <nav className="flex-1 py-3 px-2 overflow-y-auto space-y-1">
          {navItems.map((item) => {
            const hasMoreSpecificChild = navItems.some(
            (other) => other.to !== item.to && other.to.startsWith(`${item.to}/`)
          )
            const isActive = hasMoreSpecificChild
              ? location.pathname === item.to
              : location.pathname === item.to || location.pathname.startsWith(`${item.to}/`)

            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.exact}
                onClick={() => onCloseMobile?.()}
                title={effectiveCollapsed ? item.label : undefined}
                className={cn(
                  'group flex items-center gap-3 px-3 py-2 text-xs rounded transition-all font-medium leading-none focus:outline-none focus:ring-2 focus:ring-tertiary',
                  isActive
                    ? 'bg-blue-50 text-primary border-l-2 border-primary font-semibold'
                    : 'text-secondary-slate hover:bg-surface-canvas hover:text-secondary'
                )}
              >
                <span
                  className={cn(
                    'shrink-0 flex items-center justify-center w-4 h-4 transition-colors',
                    isActive ? 'text-primary' : 'text-secondary-muted group-hover:text-secondary'
                  )}
                >
                  {item.icon}
                </span>

                {!effectiveCollapsed && (
                  <>
                    <span className="truncate flex-1 leading-normal">{item.label}</span>
                    {item.badge !== undefined && (
                      <Badge variant={item.badgeVariant || 'info'} size="sm" className="shrink-0">
                        {item.badge}
                      </Badge>
                    )}
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        {/* Pie del Sidebar: Botón de Cierre de Sesión, Acción Footer y Expansión */}
        <div className="p-3 border-t border-border-subtle bg-surface-lowest space-y-2">
          {/* Botón Global de Cierre de Sesión Accesible */}
          {onLogout && (
            <div>
              {!effectiveCollapsed ? (
                <button
                  type="button"
                  onClick={() => {
                    onCloseMobile?.()
                    onLogout()
                  }}
                  disabled={isLoggingOut}
                  aria-label="Cerrar sesión institucional"
                  title="Cerrar sesión"
                  className={cn(
                    'w-full flex items-center gap-2.5 px-3 py-2 text-xs rounded transition-all font-medium',
                    'text-academic-danger hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-academic-danger/30',
                    isLoggingOut && 'opacity-60 cursor-not-allowed'
                  )}
                >
                  {isLoggingOut ? (
                    <RefreshCw className="w-4 h-4 animate-spin shrink-0 text-academic-danger" />
                  ) : (
                    <LogOut className="w-4 h-4 shrink-0 text-academic-danger" />
                  )}
                  <span className="truncate leading-none">
                    {isLoggingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onLogout}
                  disabled={isLoggingOut}
                  aria-label="Cerrar sesión institucional"
                  title="Cerrar sesión"
                  className={cn(
                    'w-full py-2 flex items-center justify-center text-academic-danger hover:bg-red-50 rounded transition-colors focus:outline-none focus:ring-2 focus:ring-academic-danger/30',
                    isLoggingOut && 'opacity-60 cursor-not-allowed'
                  )}
                >
                  {isLoggingOut ? (
                    <RefreshCw className="w-4 h-4 animate-spin shrink-0 text-academic-danger" />
                  ) : (
                    <LogOut className="w-4 h-4 shrink-0 text-academic-danger" />
                  )}
                </button>
              )}
            </div>
          )}

          {!isMobileOpen && effectiveCollapsed && onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="hidden md:flex w-full py-2 items-center justify-center text-secondary-muted hover:text-secondary hover:bg-surface-low focus:outline-none focus:ring-2 focus:ring-tertiary rounded transition-colors"
              title="Expandir menú"
              aria-label="Expandir menú"
            >
              <ChevronRight className="w-4 h-4 shrink-0" />
            </button>
          )}

          {footerAction && !effectiveCollapsed && (
            <div className="pt-1">{footerAction}</div>
          )}
        </div>
      </aside>
    </>
  )
}
