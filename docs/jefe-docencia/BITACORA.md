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

## Fase 5 — Alumnos e inscripciones
Cubre el punto 4.B del documento de división de trabajo: "Consultar alumnos e inscripciones dentro del ámbito autorizado. Validar duplicidad de inscripciones y reglas de periodo/cupo".

**Funcionalidad**
- **Nueva página "Alumnos e inscripciones":**
  - Lista los alumnos con carrera vigente en su jefatura, con búsqueda por matrícula, nombre o correo y filtro por estado.
  - Muestra el detalle de cada alumno: sus inscripciones y el historial de cada una (quién hizo el cambio y cuándo).
  - Permite inscribir a un alumno en un grupo ABIERTO del periodo y retirarlo.
- **Oferta curricular → Gestionar:** ahora muestra los inscritos del grupo, solo como consulta.

**Endpoints y permisos.** Los permisos ya existían en el catálogo: `inscripciones.crear` e `inscripciones.eliminar`.
- `GET /jefe/alumnos`, `GET /jefe/alumnos/:id` y `GET /jefe/grupos/:id/inscripciones`: usan `grupos.leer`, igual que la consulta de profesores.
- `POST /jefe/grupos/:id/inscripciones`: usa `inscripciones.crear`. Solo acepta `{ alumnoId }`.
- `DELETE /jefe/grupos/:id/inscripciones/:inscripcionId`: usa `inscripciones.eliminar`. Internamente es un **UPDATE a CANCELADA**, no un borrado.

**Reglas al inscribir.** Se revisan en este orden; todas responden 409 salvo las indicadas.
1. El grupo debe ser de su carrera; si no, **403** (IDOR).
2. El periodo debe estar PLANEADO o ACTIVO.
3. El grupo debe estar ABIERTO.
4. El alumno debe ser de su carrera; si no, **404**, para no revelar que existe. Además debe ser de la misma carrera que el grupo.
5. El alumno debe estar ACTIVO.
6. **Duplicidad:** no puede tener ya la misma materia en el mismo periodo, ni en ese grupo ni en otro.
7. **Cupo:** no puede quedar por encima del cupo del grupo.
8. **Choque de horario del alumno** con sus otros grupos del periodo.

Grupo y alumno se bloquean con `FOR UPDATE`. Así, dos inscripciones al mismo tiempo no pueden rebasar el cupo ni crear un choque.

**Reglas que la BD NO tenía y se agregaron en el servidor (hallazgos)**
1. **Periodo cerrado.** Un grupo puede seguir ABIERTO aunque su periodo ya esté CERRADO; es el caso de G-602A en 2026-A. El trigger de la BD solo revisaba el estado del grupo, así que habría aceptado inscripciones en un periodo terminado.
2. **Choque de horario del alumno.** La BD no impedía inscribir a un alumno en dos grupos a la misma hora.

**Reglas al retirar**
- La inscripción debe pertenecer al grupo de la URL; si no, 404. Esto evita retirar de otro grupo cambiando IDs.
- No se puede retirar si:
  - la inscripción ya está COMPLETADA o CANCELADA (estado final);
  - ya tiene calificaciones capturadas;
  - el grupo está cerrado o cancelado, o su periodo está cerrado.
- El retiro queda en `historial_estado_inscripcion` con el usuario de la sesión. Lo registra el trigger de la BD.

**Pruebas y evidencia**
- 28 pruebas nuevas de seguridad del backend (`jefe.inscripciones.security.test.ts`) y 10 del frontend (`jefe.inscripciones.frontend.test.ts`).
- Suite completa: 29 archivos y 511 pruebas en verde. `tsc` y `npm run build` sin errores.
- **Pruebas de mutación: 20/20.**
  - En la primera corrida hubo 16/19.
  - Una mutación sobrevivía porque la prueba llegaba a la BD real y obtenía el 404 esperado por casualidad. Se corrigió: ahora las pruebas unitarias bloquean la BD real.
  - Además se reforzaron las verificaciones del SQL que filtra por grupo y por carrera.
- **E2E contra la BD real: 63/63.** Cubrió:
  - 401, 403 por rol y CSRF por Origin externo;
  - ámbito por sesión (IGE no ve ISC y viceversa);
  - búsqueda con `%` tratado como texto literal;
  - duplicidad, INACTIVO, periodo cerrado, choque de horario y cupo lleno;
  - retiro con calificación capturada (409);
  - retiro correcto: la fila queda como CANCELADA con su historial;
  - reinscripción después de un retiro;
  - comprobación de que ninguna fila se borró.
- La semilla agrega a Andrés Luna, alumno INACTIVO de ISC sin cuenta de acceso. Sirve para probar el rechazo.
- Para limpiar los datos `E2E-` de la BD local, el script usa `session_replication_role=replica`. Es necesario porque el historial de inscripciones es de solo inserción. Esto se usa únicamente para datos de prueba y en local.

## Fase 6 — Pruebas y evidencia final
Cubre el punto 4.D y el entregable "Pruebas y evidencia de demostración". El detalle completo está en [`EVIDENCIA.md`](EVIDENCIA.md).

**Qué se agregó**
- **`scripts/e2e/jefe-docencia.e2e.sh`:** una sola suite E2E para las fases 1–5. Sustituye a los scripts por fase, que no eran repetibles.
  - Solo acepta una API en `localhost`; si se apunta a otra dirección, aborta. Tampoco corre con `NODE_ENV=production`.
  - Las cookies se guardan en una carpeta temporal que se borra al terminar.
  - Crea sus propios datos `E2E-` y los limpia; además restaura el teléfono del jefe y el cupo que modifica.
  - Resultado: **144 OK, 0 fallas**. Dos corridas seguidas dan lo mismo y la BD queda idéntica.
  - Prueba negativa: con una contraseña incorrecta, el script sale con código 1. Así se comprueba que de verdad detecta fallas.
- **`.semgrep/securecampus.yml`:** 7 reglas SAST locales, con casos de prueba en `.semgrep/securecampus.ts` (**7/7**).
- **`docs/jefe-docencia/evidencia/`:** salidas de la corrida final de E2E, Semgrep y `npm audit`.

**Resultados**
- Vitest: **29 archivos y 511/511 pruebas**; 190 son del módulo Jefe. `tsc` del backend y `npm run build` correctos.
- Mutación: Fase 4 **18/18**; Fase 5 **20/20**.
- Semgrep: 1 hallazgo, revisado como **falso positivo**. `authSync.ts` guarda en `localStorage` solo `{ type, timestamp }` para sincronizar el cierre de sesión entre pestañas; no guarda tokens.
- `npm audit --omit=dev`: **6 vulnerabilidades reales (4 altas, 2 moderadas)**. La que aplica directamente es body-parser, por un DoS con cuerpos comprimidos. Se recomienda `npm audit fix` como decisión del equipo, porque cambia `package.json` y `package-lock.json`, que son compartidos.

**Errores de configuración o entorno (no son hallazgos)**
- Semgrep no pudo descargar reglas del registro por `CERTIFICATE_VERIFY_FAILED`. Se resolvió con reglas locales.
- Vitest: "Worker exited unexpectedly" por falta de RAM libre (~1.5 GB de 12). Con `--maxWorkers=2` pasa 29/29, y cada archivo afectado también pasa al correrlo solo.

## Fase 7 — Lista de grupo descargable (CSV)
Nueva opción pedida para el Jefe de Docencia: descargar la lista de cada grupo de su carrera con su información (alumnos inscritos, profesor titular, horario y calificaciones).

**Qué se agregó**
- `GET /jefe/grupos/:id/lista`: devuelve un CSV que se abre en Excel (UTF-8 con BOM).
  - Encabezado: carrera, materia, créditos, grupo, periodo, estado, profesor titular, horario, inscritos/cupo, quién lo generó y cuándo.
  - Tabla: matrícula, nombre, correo, estado de inscripción, cada parcial, calificación final y su estado.
- Frontend: botón **"Lista"** en cada grupo de Oferta curricular y **"Descargar lista (CSV)"** dentro de "Gestionar". Solo aparecen si la sesión tiene el permiso; aun así, quien decide es el servidor.

**Decisiones de seguridad (para defender en clase)**
1. **Permiso nuevo, de solo lectura (mínimo privilegio).**
   - Qué había: `JEFE_CARRERA` no tenía ningún permiso de calificaciones.
   - Qué se hizo: la migración `20261205120000_lista_grupo_jefe.sql` crea `calificaciones.leer.carrera` y se lo da **solo** al jefe. No se reutilizó el del profesor ni se dio permiso de escritura.
   - La ruta exige `grupos.leer` **y** `calificaciones.leer.carrera`.
   - La migración tiene `down` y se probó el ciclo aplicar → revertir → aplicar.
2. **Ámbito por carrera (IDOR/BOLA).**
   - Un grupo de otra carrera da **403** antes de leer alumnos o calificaciones.
   - La consulta de alumnos vuelve a filtrar por las carreras de la sesión (defensa en profundidad).
   - Un `?carreraId=` u otro parámetro extra da **400**.
3. **Inyección de fórmulas en CSV (CWE-1236).** Si un nombre empieza con `=`, `+`, `-`, `@`, TAB o CR, Excel podría ejecutarlo como fórmula. Por eso se antepone `'`, todas las celdas van entre comillas y las comillas internas se duplican.
4. **Nombre de archivo seguro.** Solo admite `[A-Za-z0-9_-]`, así que no se pueden inyectar cabeceras ni rutas. El cliente también rechaza nombres raros.
5. **`Cache-Control: no-store`.** Son datos personales: no deben quedar en la caché del navegador ni de un proxy.
6. **Auditoría.**
   - Cada descarga se registra en `auditoria.bitacora` como EXITO, con el grupo y el número de alumnos. Los intentos IDOR se registran como DENEGADO.
   - Nunca se guardan nombres, correos ni calificaciones.
   - **Falla cerrada:** si no se puede auditar, no se entrega el archivo.

**Pruebas**
- 20 pruebas de seguridad del backend (`jefe.lista.security.test.ts`) y 7 del frontend (`jefe.lista.frontend.test.ts`).
- Mutación **20/20**.
- E2E contra la BD real: **21/21** (la suite completa da 165/165 y es repetible). El CSV se comparó contra la BD: profesor titular, matrícula y calificación final coinciden.
- Suite completa: 31 archivos, 538/538. `tsc` y `npm run build` correctos. Semgrep sin hallazgos nuevos.

**Incidencia de entorno (no es hallazgo de seguridad).** Docker y la API fallaban con "cannot allocate memory": la memoria virtual del equipo estaba agotada. El mayor consumidor era el servicio de Oracle, ajeno al proyecto. Con autorización se detuvo (sin borrar nada) y se reinició Docker.

## Pendiente
- Presentación: el contenido y los puntos solicitados se definirán después.
- Decisión del equipo sobre `npm audit fix`.
