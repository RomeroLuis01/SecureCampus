import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles, requirePermissions } from '../auth/auth.middleware.js';
import { resolveJefeCarreraIds } from '../academic/jefe.scope.js';
import {
  getJefeListaGrupo,
  listaGrupoToCsv,
  nombreArchivoLista,
  registrarAuditoriaLista,
} from '../academic/jefe.lista.service.js';
import { AppClientError } from '../middleware/errorHandler.js';

/**
 * Lista de grupo descargable (CSV) del Jefe de Carrera.
 *
 * Cadena: requireAuth (cookie HttpOnly) → rol JEFE_CARRERA → permisos grupos.leer +
 * calificaciones.leer.carrera (solo lectura, migración 20261205120000) → ámbito de la sesión.
 *
 * Es un GET sin efectos sobre datos académicos (solo escribe la bitácora), por lo que no
 * requiere token CSRF; aun así un sitio externo no puede LEER la respuesta (CORS/SOP).
 */
export const jefeListaRouter = Router();

const uuid = z.string().uuid();

jefeListaRouter.get(
  '/jefe/grupos/:grupoId/lista',
  requireAuth,
  requireRoles('JEFE_CARRERA'),
  requirePermissions('grupos.leer', 'calificaciones.leer.carrera'),
  async (req: Request, res: Response, next: NextFunction) => {
    const raw = req.params?.grupoId;
    const parsed = uuid.safeParse(Array.isArray(raw) ? raw[0] : raw);
    if (!parsed.success) {
      return next(new AppClientError('ID de grupo inválido', 400));
    }
    const grupoId = parsed.data;
    const usuarioId = req.user?.usuarioId ?? null;
    const auditoria = {
      usuarioId,
      grupoId,
      direccionIp: req.ip,
      agenteUsuario: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    };

    try {
      if (Object.keys(req.query ?? {}).length > 0) {
        throw new AppClientError('La solicitud contiene parámetros no permitidos', 400);
      }
      const carreraIds = resolveJefeCarreraIds(req.user);
      const lista = await getJefeListaGrupo(carreraIds, grupoId);
      const csv = listaGrupoToCsv(lista, {
        generadoPor: req.user?.nombreCompleto ?? 'Jefe de Carrera',
        generadoEn: new Date(),
      });

      // Falla cerrada: si no se puede auditar la exportación de datos personales, no se entrega.
      await registrarAuditoriaLista({
        ...auditoria,
        resultado: 'EXITO',
        metadatos: { formato: 'csv', alumnos: lista.alumnos.length },
      });

      res.status(200);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivoLista(lista)}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(csv);
    } catch (error) {
      // Intento de leer un grupo de otra carrera (IDOR): se deja rastro. Si la bitácora falla,
      // se conserva la respuesta 403 original.
      if (error instanceof AppClientError && error.statusCode === 403) {
        await registrarAuditoriaLista({
          ...auditoria,
          resultado: 'DENEGADO',
          metadatos: { motivo: 'fuera_de_ambito' },
        }).catch(() => undefined);
      }
      next(error);
    }
  }
);
