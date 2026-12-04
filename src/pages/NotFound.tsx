import React from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, Compass } from 'lucide-react'
import { Badge, Button, Card, CardBody } from '../components'
import { useAuth, type AuthStatus } from '../context/AuthContext'
import type { AuthUser } from '../services/authClient'
import { getDefaultRouteForUser } from '../utils/roles'

export interface NotFoundNavigationTarget {
  to: string
  label: string
}

const PORTAL_RETURN_LABELS: Record<string, string> = {
  '/admin': 'Ir al Portal de Administración',
  '/jefe_carrera': 'Ir al Portal de Jefatura',
  '/profesor': 'Ir al Portal Docente',
  '/estudiante': 'Ir al Portal del Alumno',
  '/login': 'Ir a Inicio de Sesión',
}

/**
 * Resolves the safe fallback route and action label for the 404 page
 * strictly from current authentication status and verified user roles.
 */
export function resolveNotFoundNavigation(
  status: AuthStatus,
  user: AuthUser | null
): NotFoundNavigationTarget {
  if (status === 'authenticated' && user) {
    const targetRoute = getDefaultRouteForUser(user)
    return {
      to: targetRoute,
      label: PORTAL_RETURN_LABELS[targetRoute] || 'Ir al Portal Institucional',
    }
  }

  return {
    to: '/login',
    label: 'Ir a Inicio de Sesión',
  }
}

export interface NotFoundProps {
  embedded?: boolean
}

export const NotFound: React.FC<NotFoundProps> = ({ embedded = false }) => {
  const { status, user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  const target = resolveNotFoundNavigation(status, user)
  const requestedPath = `${location.pathname}${location.search}`

  const cardContent = (
    <Card variant="elevated" className="w-full max-w-lg border-border-strong shadow-layer-2">
      <div className="p-6 sm:p-8 border-b border-border-subtle bg-surface-canvas text-center">
        <div className="w-12 h-12 rounded-lg bg-surface-container text-primary border border-border mx-auto flex items-center justify-center mb-4">
          <Compass className="w-6 h-6" aria-hidden="true" />
        </div>

        <div className="flex items-center justify-center gap-2 mb-2">
          <Badge variant="warning" size="sm">
            Error 404
          </Badge>
          <span className="font-mono text-xs font-bold tracking-wider text-secondary-slate tabular-nums">
            HTTP 404
          </span>
        </div>

        <p
          className="font-mono text-4xl sm:text-5xl font-bold text-primary tracking-tight tabular-nums leading-none my-2"
          aria-hidden="true"
        >
          404
        </p>

        <h1 className="text-xl sm:text-2xl font-bold text-secondary tracking-tight mt-2">
          Página no encontrada
        </h1>
        <p className="text-sm text-secondary-slate mt-2 leading-relaxed">
          La dirección solicitada no existe o no se encuentra disponible dentro de SecureCampus.
        </p>
      </div>

      <CardBody className="p-6 sm:p-8 space-y-5 bg-surface-lowest">
        <div className="p-3 bg-surface-canvas border border-border rounded text-xs text-secondary-slate min-w-0">
          <span className="font-semibold text-secondary block mb-1">Ruta solicitada:</span>
          <code className="font-mono text-xs text-secondary break-all block">
            {requestedPath}
          </code>
        </div>

        <div className="flex flex-col sm:flex-row sm:justify-center gap-3 pt-1">
          <Button
            type="button"
            variant="primary"
            size="lg"
            className="w-full sm:w-auto justify-center"
            onClick={() => navigate(target.to)}
            rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
            data-testid="not-found-home-action"
          >
            {target.label}
          </Button>
        </div>
      </CardBody>
    </Card>
  )

  if (embedded) {
    return (
      <div
        className="min-h-[60vh] flex items-center justify-center py-6 sm:py-10 px-1 sm:px-4 font-sans"
        data-testid="not-found-page"
      >
        {cardContent}
      </div>
    )
  }

  return (
    <div
      className="min-h-screen bg-surface-canvas flex flex-col justify-between font-sans"
      data-testid="not-found-page"
    >
      <header className="h-16 px-4 sm:px-8 flex items-center justify-between border-b border-border bg-surface-lowest">
        <Link to={target.to} className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded bg-primary text-white flex items-center justify-center font-bold text-xs shadow-sm shrink-0">
            SC
          </div>
          <div className="min-w-0">
            <span className="text-sm font-bold text-secondary tracking-tight block leading-none truncate">
              SecureCampus
            </span>
            <span className="text-[10px] text-secondary-slate uppercase tracking-wider font-semibold block truncate">
              Sistema de Gestión Institucional
            </span>
          </div>
        </Link>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        {cardContent}
      </main>

      <footer className="py-4 px-4 text-center text-xs text-secondary-slate border-t border-border bg-surface-lowest">
        <span>SecureCampus Platform • Entorno Académico Seguro</span>
      </footer>
    </div>
  )
}
