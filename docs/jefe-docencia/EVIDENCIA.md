# Evidencia final — Módulo Jefe de Docencia (rol `JEFE_CARRERA`)

Fase 6: pruebas y evidencia del punto 4 de `Division_trabajo_SecureCampus.md`, más la lista de grupo descargable (Fase 7).
Corrida final: 5 de diciembre de 2026, rama `Jefe-Docencia`, BD local en Docker con la semilla de desarrollo.
Las salidas completas están en [`evidencia/`](evidencia/).

## 1. Resumen de resultados

| Control | Herramienta | Resultado | Archivo |
|---|---|---|---|
| Pruebas unitarias (todo el proyecto) | Vitest | **31 archivos, 538/538** (217 son del módulo Jefe) | comando en la sección 7 |
| Tipos del backend | `tsc -p backend/tsconfig.json --noEmit` | Sin errores | — |
| Build del frontend | `npm run build` (`tsc -b && vite build`) | Correcto. Solo hay un aviso de tamaño de chunk, que es de rendimiento y no de seguridad | — |
| E2E contra la API y la BD reales | `scripts/e2e/jefe-docencia.e2e.sh` | **165 OK, 0 fallas**. Repetible: dos corridas seguidas dan lo mismo y la BD queda igual | [`e2e-jefe-docencia-final.txt`](evidencia/e2e-jefe-docencia-final.txt) |
| Pruebas de mutación | Script con errores sembrados a propósito | Fase 4: **18/18**. Fase 5: **20/20**. Lista de grupo: **20/20** | sección 3, [`mutacion-lista-grupo.txt`](evidencia/mutacion-lista-grupo.txt) |
| SAST | Semgrep con reglas locales (`.semgrep/`) | Reglas **7/7** probadas. 1 hallazgo, revisado: falso positivo | [`semgrep-test-reglas.txt`](evidencia/semgrep-test-reglas.txt), [`semgrep-escaneo.txt`](evidencia/semgrep-escaneo.txt) |
| Dependencias con CVE | `npm audit --omit=dev` | **6 vulnerabilidades (4 altas, 2 moderadas)**. Son hallazgos reales; ver la sección 5 | [`npm-audit-produccion.txt`](evidencia/npm-audit-produccion.txt) |

> "Verde" no significa "seguro". Significa que estos controles no encontraron nada de lo que buscan.

## 2. Matriz de trazabilidad (requisito → implementación → prueba)

| Req. | Qué pide | Implementación (endpoints / pantallas) | Pruebas unitarias | E2E |
|---|---|---|---|---|
| **4.A** | Dashboard y perfil con datos reales, sin mocks | `GET /jefe/perfil`, `PATCH /jefe/perfil` (solo su teléfono), `GET /jefe/resumen`, `GET /jefe/catalogos`. Pantallas Dashboard y Perfil | `jefe.portal.security` (17), `jefe.frontend` (8) | Fase 2: 19 |
| **4.B** | Consultar y administrar grupos; crear y editar; cupo | `POST /grupos`, `GET /grupos/:id`, `PATCH /grupos/:id` (cupo, parciales, estado), `GET /jefe/grupos`, `GET /jefe/grupos/:id`. Pantalla Oferta curricular | `jefe.groups.security` (19), `jefe.scope` (13), `jefe.gestion.security` (40), `jefe.gestion.frontend` (13) | Fase 1: 19, Fase 4: 36 |
| **4.B** | Profesor, aula y horario; choques de horario; asignaciones | `POST /jefe/grupos/:id/profesor`, `DELETE /jefe/grupos/:id/profesor/:asignacionId` (revoca con fecha, no borra), `POST` y `PATCH /jefe/grupos/:id/sesiones`. Consulta `GET /jefe/profesores` (Planta docente) | `jefe.gestion.security`, `jefe.gestion.frontend` | Fase 4 |
| **4.B** | Catálogos sin duplicar Administración | `GET /jefe/catalogos`, `POST /jefe/materias` (solo en su carrera). El alta de profesores sigue en Administración | `jefe.gestion.security`, `jefe.portal.security` | Fases 2 y 4 |
| **4.B** | Alumnos e inscripciones; duplicidad, periodo y cupo | `GET /jefe/alumnos`, `GET /jefe/alumnos/:id`, `GET`, `POST` y `DELETE /jefe/grupos/:id/inscripciones` (el DELETE marca CANCELADA, no borra). Pantalla Alumnos e inscripciones | `jefe.inscripciones.security` (28), `jefe.inscripciones.frontend` (10) | Fase 5: 40 |
| **4.B** | Descargar la lista de cada grupo (alumnos, profesor, calificaciones) | `GET /jefe/grupos/:id/lista` (CSV). Permiso nuevo de solo lectura `calificaciones.leer.carrera` (migración `20261205120000`). Botón "Lista" en Oferta curricular y "Descargar lista (CSV)" en Gestionar | `jefe.lista.security` (20), `jefe.lista.frontend` (7) | Lista de grupo: 21 |
| **4.C** | Solicitudes: listar, filtrar, detalle, aprobar o rechazar con motivo, historial | `GET /jefe/solicitudes`, `GET /jefe/solicitudes/:id`, `PATCH /jefe/solicitudes/:id`. Pantalla Solicitudes | `jefe.solicitudes.security` (29), `jefe.solicitudes.frontend` (9) | Fase 3: 21 |
| **4.D** | Ámbito en el backend; no confiar en IDs del frontend; permisos; permitido y denegado; reglas de negocio; estados y persistencia | `requireAuth` → `requireRoles('JEFE_CARRERA')` → `requirePermissions` → `resolveJefeCarreraIds(req.user)`. Esquemas `.strict()`. Transacciones con `FOR UPDATE`. La BD no permite DELETE | Todas las anteriores y `jefe.seed.security` (4) | Transversal: 7, FIN: 2 |

Total del módulo: **217 pruebas unitarias en 13 archivos** y **165 verificaciones E2E**.

### Qué demuestra cada tipo de prueba
- **Unitarias.** Ejecutan la cadena real de middlewares de cada ruta, con la BD simulada. Así se prueba la autorización sin depender de datos. Si una prueba intenta llegar a la BD real, falla.
- **E2E.** Inician sesión de verdad con cookie HttpOnly y mandan peticiones con curl contra la API y PostgreSQL. Comprueban los códigos esperados:
  - **401**: sin sesión.
  - **403**: rol incorrecto, CSRF por un Origin externo, o IDOR al pedir un grupo de otra carrera.
  - **404**: alumno o profesor de otra carrera; no se revela que existe.
  - **400**: dato inválido o campo extra.
  - **409**: choque de horario, cupo, duplicidad o estado final.
  
  También revisan en la BD que nada se borró y que el historial quedó registrado.

## 3. Pruebas de mutación
Para comprobar que las pruebas detectan errores reales, se metieron errores a propósito en el código. Por ejemplo: quitar el filtro de carrera, cambiar un 403 por 200 o saltarse la validación de cupo. Después se corrieron las pruebas y se restauró el código.

| Fase | Mutantes detectados | Nota |
|---|---|---|
| 4: Gestión académica | **18/18** | — |
| 5: Alumnos e inscripciones | **20/20** | En la primera corrida salió 16/19. Una prueba llegaba a la BD real y obtenía el 404 esperado por casualidad. Se corrigió: ahora las pruebas unitarias bloquean la BD real y verifican el SQL que filtra por grupo y por carrera |
| Lista de grupo descargable | **20/20** | Incluye quitar el permiso nuevo, aceptar `?carreraId=`, quitar el filtro de carrera, no neutralizar fórmulas en el CSV, auditoría que falla abierta y datos personales en la bitácora |

## 4. SAST con Semgrep
- **Error de configuración, no hallazgo.** Desde el contenedor de Semgrep no se pudo descargar el registro (`--config auto`) por `CERTIFICATE_VERIFY_FAILED`, un problema de certificados SSL en la red. Por eso se escribieron **reglas locales** en `.semgrep/securecampus.yml`, que no necesitan Internet.
- **Las reglas están probadas.** `.semgrep/securecampus.ts` tiene un caso vulnerable (`ruleid`) y uno seguro (`ok`) para cada regla. Resultado: **7/7 ✓**.

| Regla | Qué detecta | CWE |
|---|---|---|
| `sc-sql-interpolacion-variable` | SQL armado con `${variable}` en lugar de `$1` | CWE-89 |
| `sc-sql-delete-politica` | `DELETE FROM` en la aplicación, en contra de la política de no borrar | CWE-778 |
| `sc-react-html-crudo` | `dangerouslySetInnerHTML` | CWE-79 |
| `sc-almacenamiento-navegador` | `localStorage` / `sessionStorage` | CWE-922 |
| `sc-eval` | `eval` / `new Function` | CWE-95 |
| `sc-cookie-sin-httponly` | Cookie sin `httpOnly: true` | CWE-1004 |
| `sc-password-en-frontend` | Contraseña escrita en el código | CWE-798 |

- **Escaneo de `backend/src` y `src`:** 87 archivos (incluye el servicio y la ruta de la lista de grupo, sin hallazgos) y **1 hallazgo, revisado como falso positivo.**
  - Dónde: `src/utils/authSync.ts:99`, que usa `localStorage.setItem`.
  - Por qué es falso positivo: solo guarda `{ type, timestamp }`, un aviso entre pestañas para cerrar sesión en todas. No guarda tokens ni datos personales; la sesión sigue en la cookie HttpOnly.
  - El archivo es de otro integrante del equipo y no se modificó.
- **Otro falso positivo ya corregido en la regla.** `auth.route.ts` crea la cookie con `getSessionCookieOptions()`, que define `httpOnly: true`, `sameSite: 'lax'` y `secure` en producción. Semgrep no puede ver el contenido de esa función, así que la regla ahora solo revisa opciones escritas en la misma llamada. La función se revisó a mano.

## 5. Dependencias (`npm audit --omit=dev`): hallazgos reales
Son vulnerabilidades reales en dependencias del proyecto completo; no las introdujo este módulo. Todas tienen corrección con `npm audit fix`.

| Paquete | Severidad | Problema | ¿Aplica a SecureCampus? |
|---|---|---|---|
| body-parser 2.3.0 | Alta | DoS con bytes extra tras un cuerpo comprimido | **Sí.** `express.json()` descomprime gzip por defecto |
| zod 4.6.5 (< 4.6.6) | Alta | Agota memoria al validar colecciones muy grandes con restricciones | Baja: el backend no usa `z.array`/`z.record` y `express.json` limita el cuerpo a 100 kb |
| react-router 7.18.4 | Alta (2 avisos) | DoS al renderizar en servidor (SSR) y contaminación de prototipo en el deserializador turbo-stream | No: es una SPA con `BrowserRouter`, sin SSR ni loaders de datos |
| ip-address 10.7.3 (vía express-rate-limit) | Moderada | Tiempo cuadrático con cadenas largas | Posible |
| qs 6.16.0 | Moderada | Excepción en `stringify` con `arrayFormat: 'comma'` | No: no se usa `qs.stringify` |

**Recomendación para el equipo:** correr `npm audit fix` en una rama aparte y después las pruebas completas. No se aplicó aquí porque modifica `package.json` y `package-lock.json`, que son compartidos por todos. Por eso debe decidirlo el equipo.

## 6. Capturas sugeridas para la presentación
1. Salida del E2E con el resumen de **165 OK / 0 fallas**.
2. Vitest con **31 archivos / 538 pruebas** en verde.
3. `semgrep --test` con **7/7 ✓** y el escaneo con el hallazgo revisado.
4. `npm audit --omit=dev` con las 6 vulnerabilidades y la tabla de aplicabilidad.
5. En el navegador, con la sesión del jefe ISC:
   - Dashboard con datos reales.
   - Oferta curricular → Gestionar: titular, horario e inscritos.
   - Alumnos e inscripciones: inscribir y retirar.
   - Solicitudes: rechazo con motivo e historial.
   - Oferta curricular → **Lista**: el CSV abierto en Excel (grupo, profesor, horario, alumnos, parciales y final).
6. DevTools → Application → Cookies: la cookie de sesión con **HttpOnly**, y `localStorage` sin tokens.
7. IDOR: cambiar el ID por un grupo de IGE da **403** (DevTools → Network o la línea del E2E).
8. CSRF: un POST con un Origin externo da **403** (línea del E2E).
9. BD: `DELETE` negado a `securecampus_app` (sección Transversal del E2E).
10. Lista de grupo: `auditoria.bitacora` con la descarga (EXITO) y el intento IDOR (DENEGADO), sin datos personales:
    `select codigo_accion, resultado, recurso_id, metadatos, ocurrido_en from auditoria.bitacora where codigo_accion='JEFE_LISTA_GRUPO_DESCARGA' order by ocurrido_en desc;`

## 7. Cómo reproducir
Desde la raíz del repositorio, con la BD en Docker (`docker compose up -d db`), la semilla cargada y la API corriendo (`npm run dev`).

```powershell
# Pruebas unitarias (PowerShell, desde D:\ con mayúscula). --maxWorkers=2 evita que Vitest
# se quede sin memoria en equipos con poca RAM libre (ver la nota de la sección 8).
npx vitest run --config vitest.config.unit.ts --maxWorkers=2

# Tipos del backend y build
npx tsc -p backend/tsconfig.json --noEmit
npm run build
```

```bash
# E2E (Git Bash). Solo acepta una API en localhost y se niega a correr si NODE_ENV=production.
bash scripts/e2e/jefe-docencia.e2e.sh

# Semgrep con reglas locales
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W):/src" -w /src semgrep/semgrep \
  semgrep --test --metrics=off --disable-version-check --config .semgrep/securecampus.yml .semgrep/securecampus.ts
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W):/src" -w /src semgrep/semgrep \
  semgrep scan --config .semgrep/securecampus.yml --metrics=off --disable-version-check backend/src src

# Dependencias
npm audit --omit=dev
```

## 8. Incidencias de entorno (no son hallazgos de seguridad)
- **Vitest: "Worker exited unexpectedly".**
  - Qué pasó: con los 4 procesos por defecto, a veces 2 de ellos se caen al arrancar. Quedan 27/29 archivos sin ninguna prueba fallida.
  - Causa: la máquina tenía solo ~1.5 GB de RAM libre de 12 GB.
  - Solución: con `--maxWorkers=2` pasa 29/29. Cada archivo que se había caído también pasa al correrlo solo.
- **Semgrep sin acceso al registro** por SSL (sección 4).
- **Docker y la API se caían con "cannot allocate memory" (5 dic).**
  - Causa: la memoria virtual (commit) del equipo estaba agotada: unos 50 MB libres de 21 GB. El mayor consumidor era el servicio `OracleServiceORCLDB21C` (≈3 GB), ajeno a SecureCampus.
  - Solución: con autorización de la integrante se detuvo ese servicio (sin desinstalar ni borrar datos) y se reinició Docker Desktop. La memoria libre subió a ~3 GB y todo corrió normal.
- **Los scripts E2E por fase (1–3) no eran repetibles,** porque dejaban datos o resolvían solicitudes existentes. Los sustituye la suite única `jefe-docencia.e2e.sh`, que crea sus propios datos `E2E-` y los limpia al terminar.
