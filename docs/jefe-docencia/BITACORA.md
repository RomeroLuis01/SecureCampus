# Bitácora — Módulo Jefe de Docencia (rol `JEFE_CARRERA`)

Registro de lo desarrollado por fase, para la presentación final.
Rama de trabajo única: `Jefe-Docencia`. Se integra a `main` mediante pull request.

## Decisiones generales
- **"Jefe de Docencia" usa el rol existente `JEFE_CARRERA`.** No se creó un rol nuevo, y el alcance se limita por `usuarios_roles.carrera_id`.
- **El ámbito se toma de la sesión.**
  - `resolveJefeCarreraIds(req.user)` obtiene las carreras de la cookie de sesión, nunca de lo que envía el navegador.
  - El cliente no manda `carreraId`, `usuarioId` ni `personaId`.
- **Cadena de seguridad en cada ruta:**
  1. `requireAuth`: cookie HttpOnly y CSRF por Origin en POST/PATCH/DELETE.
  2. `requireRoles('JEFE_CARRERA')`.
  3. `requirePermissions(...)`.
  4. Ámbito de carrera.
- **Códigos de respuesta:**
  - 401: no hay sesión.
  - 403: hay sesión pero no tiene permiso, o el recurso es de otra carrera.
  - 400: dato inválido.
  - 404: no existe, o no se revela que exista.
  - 409: conflicto con el estado actual.
- **Nada se borra.** La BD le revoca DELETE a la aplicación (política del proyecto). Se corrige con UPDATE o se revoca con fecha, y el historial se conserva.

## Fase 0–1 — Ámbito por carrera en `/grupos` y semilla (commit `67e7d26`, PR #1)
- Se agregó `jefe.scope.ts`, que resuelve las carreras del jefe a partir de su sesión.
- `/grupos` quedó filtrado por carrera. Un jefe no puede ver ni editar grupos de otra carrera; si lo intenta, recibe 403. Esto corrige un riesgo de IDOR/BOLA.
- Se agregó la semilla de desarrollo `scripts/seed-jefe-dev.ts`, que crea la carrera IGE y datos de prueba. Tiene protecciones para correr solo en desarrollo.
- Pruebas: `jefe.scope.test.ts`, `jefe.groups.security.test.ts` y `jefe.seed.security.test.ts`.

## Fase 2 — Dashboard y perfil con datos reales (commit `112d134`, PR #2)
- Endpoints de lectura:
  - `/jefe/perfil`
  - `/jefe/resumen`
  - `/jefe/grupos`
  - `/jefe/profesores`
  - `/jefe/catalogos`
- El jefe solo puede editar su propio teléfono (PATCH `/jefe/perfil`).
- Dashboard y Perfil dejaron de usar datos simulados.
- Pruebas: `jefe.portal.security.test.ts` y `jefe.frontend.test.ts`.

## Fase 3 — Solicitudes académicas (commit `5a559f1`, PR #3)
- El jefe puede listar y revisar las solicitudes de los alumnos de su carrera, y aprobarlas o rechazarlas.
- **Transiciones válidas:** PENDIENTE → EN_REVISION → APROBADA o RECHAZADA. Los estados finales no se pueden cambiar; intentarlo da 409.
- Rechazar exige un motivo de al menos 10 caracteres.
- Se registra quién resolvió, y ese dato lo toma el servidor de la sesión.
- Se agregó la migración `observaciones_solicitud`. Se ajustó `request.service.ts` del módulo de Emma, con aviso en el PR.
- El texto que escribe el alumno se muestra como texto y no como HTML, para evitar XSS.
- Pruebas: `jefe.solicitudes.security.test.ts` y `jefe.solicitudes.frontend.test.ts`.

## Fase 4 — Gestión académica (commit `832067e`, PR #5)
**Funcionalidad**
- **Grupos:**
  - Crear grupos.
  - Editar cupo y parciales.
  - Cambiar el estado: PLANEADO → ABIERTO o CANCELADO, y ABIERTO → CERRADO o CANCELADO. CERRADO y CANCELADO son finales.
- **Profesor titular:**
  - Hay uno solo por grupo; para cambiarlo, primero se revoca el actual.
  - Revocar no borra: guarda `revocado_en` y quién revocó, y deja historial.
- **Horario y aulas:** agregar y editar sesiones con día (1–6), hora (07:00–22:00) y aula.
- **Materias:** alta de materias en el plan de estudios de su carrera.
- **Planta docente:** solo consulta, con la carga de cada profesor (grupos y horas por semana). El alta de profesores corresponde a Administración.

**Reglas que valida el servidor**
- Choques que se rechazan con 409:
  - con otra sesión del mismo grupo;
  - con el mismo aula de otro grupo en el periodo (sin distinguir mayúsculas ni espacios);
  - con el horario del profesor titular.
- Un profesor de otra carrera da 404, para no revelar que existe. Un profesor INACTIVO da 409.
- No se modifican grupos CERRADOS/CANCELADOS ni periodos que no estén PLANEADO/ACTIVO.
- El cupo no puede quedar por debajo de los inscritos, y no se puede cancelar un grupo que tiene inscritos.
- Las operaciones corren en transacción con `SELECT … FOR UPDATE`, que bloquea la fila mientras se valida, y el ámbito se revalida dentro de ella.
- Los esquemas son `.strict()`: si llegan campos no permitidos, la respuesta es 400.

**Problema encontrado y cómo se resolvió**
- **Qué pasó:** el endpoint para borrar sesiones respondía 500 con "permission denied for table sesiones_grupo".
- **Causa:** la política del proyecto. La BD no permite DELETE a la aplicación.
- **Decisión:** no se otorgó el permiso. Se cambió a corregir la sesión con PATCH.

**Pruebas y evidencia**
- 40 pruebas nuevas de seguridad del backend (`jefe.gestion.security.test.ts`) y 13 del frontend (`jefe.gestion.frontend.test.ts`).
- Suite completa: 27 archivos y 473 pruebas en verde.
- `tsc` sin errores y `npm run build` correcto.
- **Pruebas de mutación: 18/18.** Se introdujeron errores a propósito en el código y las pruebas detectaron los 18.
- **E2E contra la BD real con curl: 72/72.** Cubrió:
  - permisos;
  - IDOR (otra carrera);
  - choques de aula, de grupo y de profesor;
  - cupo menor que los inscritos;
  - transiciones de estado;
  - CSRF.
- La semilla agrega 3 profesores sin acceso al sistema (uno INACTIVO y uno de IGE) y una alumna inscrita en G-603A.

## Pendiente
- Fase 5: consulta de alumnos e inscripciones (solo lectura).
- Fase 6: pruebas y evidencia final.
- Presentación: el contenido y los puntos solicitados se definirán después.
- Semgrep sigue pendiente por un problema de SSL. Es un error de configuración, no un hallazgo de seguridad.
