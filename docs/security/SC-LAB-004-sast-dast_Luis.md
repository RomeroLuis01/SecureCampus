# SC-LAB-004 — Análisis de Seguridad Estático y Dinámico (SAST + DAST)
## Proyecto: SecureCampus

**Integrante:** Luis Carlos Romero Corral
**Fecha:** 13/10/2026

---

## 1. Objetivo

Analizar el código TypeScript del backend Express y del frontend React de SecureCampus con Semgrep (SAST), y evaluar la API en ejecución con OWASP ZAP (DAST). Se busca documentar hallazgos verificables y distinguir entre resultados limpios, alertas pendientes de validación y límites de cobertura de las pruebas.

## 2. Entorno

| Componente | Detalle |
|---|---|
| Sistema | Windows, PowerShell y VS Code |
| Proyecto analizado | SecureCampus — backend Node.js/Express/TypeScript y frontend React/TypeScript |
| Base de datos | PostgreSQL en Docker Compose, puerto 5433 |
| Gestor de paquetes | npm |
| Herramienta SAST | Semgrep Community en Docker |
| Herramienta DAST | OWASP ZAP estable en Docker |
| Objetivo DAST | API del backend: `http://host.docker.internal:4000` |
| Puertos previstos | API: 4000; frontend Vite: 5173 (el frontend no fue objetivo de ZAP) |

**Alcance:** Se analizaron los directorios del proyecto real (`backend/src` y `src`), sin introducir deliberadamente una vulnerabilidad ni modificar código de la aplicación. La ejecución dinámica se realizó contra la API en el puerto 4000 y tuvo cobertura limitada: el spider descubrió solo 3 URLs en el baseline y 4 en el full scan, la raíz de la API responde 404 y los comandos no incluyeron autenticación. Por tanto, los resultados de ZAP no permiten concluir que SecureCampus esté libre de vulnerabilidades; solo describen lo observado en las URLs alcanzadas. No hay evidencia de un escaneo dinámico del frontend (puerto 5173).

## 3. Preparación

Se ejecutó `npm run dev`. El orquestador inició PostgreSQL en el puerto 5433 y aplicó correctamente estas migraciones:

```text
20261011000000_autenticacion_local.sql
20261012000000_parciales_y_solicitudes_activas.sql
20261012120000_auditoria_concurrencia_y_parciales.sql
```

El backend quedó disponible en el puerto 4000 y respondió a las solicitudes de ZAP ejecutado desde Docker mediante `host.docker.internal`. Las respuestas observadas fueron HTTP 404 en `/` y en `/robots.txt`, lo que confirma que el servidor Express estaba escuchando (la API no define una ruta en la raíz). Los reportes de ZAP se escribieron en el directorio montado `docs/security/zap`. En la inspección inicial, `git status --short` no mostró cambios.

## 4. Parte A · SAST con Semgrep

### 4.1 Análisis humano previo

Se revisó `backend/src/academic/grade.service.ts`, que procesa y consulta calificaciones.

| Pregunta | Respuesta |
|---|---|
| ¿Qué dato controla el usuario? | En la ruta de captura, `inscripcionId`, `numeroParcial` y `valorCalificacion` llegan en el cuerpo de la petición; `grupoId` está en la ruta. |
| ¿A dónde llega ese dato? | El route valida el cuerpo con Zod y pasa los datos a `capturePartialGrade`; el servicio consulta y actualiza PostgreSQL. La ruta de lectura pasa `grupoId` a `getGroupGrades`. |
| ¿Qué riesgo observas o descartas? | En el código revisado, las consultas usan parámetros de PostgreSQL (`$1`, `$2`, etc.) y separan los valores SQL de los datos. No se observó concatenación de entrada del usuario en la sentencia SQL, por lo que no se identificó el patrón clásico de SQLi en este flujo. |
| ¿Qué control ya existe o propondrías? | El endpoint de captura valida UUID, parcial de 1 a 6 y calificación de 0 a 100 con Zod; además usa `requireAuth`, `requireRoles('PROFESOR')` y `requirePermissions`. El servicio comprueba la inscripción, el estado y el número de parciales configurados. Conviene verificar por separado la autorización del profesor sobre el grupo/inscripción concreta. |

### 4.2 Ejecución de Semgrep

**Comandos ejecutados:**

```powershell
docker run --rm -v "${PWD}:/src" semgrep/semgrep semgrep scan --config auto /src/backend/src
docker run --rm -v "${PWD}:/src" semgrep/semgrep semgrep scan --config auto /src/src
```

| Evidencia SAST | Resultado |
|---|---|
| Regla/hallazgo | 0 findings en ambos análisis; 0 findings bloqueantes. No se reportó una regla o vulnerabilidad específica. |
| Archivos analizados | Backend: 24 archivos; frontend: 47 archivos. |
| Reglas ejecutadas | 210 en cada análisis. Semgrep indicó una configuración de 1074 reglas disponibles y que el análisis se limitó a archivos rastreados por Git. |
| Líneas interpretadas | Aproximadamente 100.0 % del backend y 99.9 % del frontend. |
| ¿Qué evidencia aporta? | En los archivos rastreados y bajo las reglas ejecutadas, Semgrep no detectó patrones que reportar. Esto no prueba ausencia de fallas; tampoco cubre reglas no ejecutadas, archivos no rastreados ni autorización de negocio. |
| ¿Coincide con el análisis humano? | Sí: el flujo revisado usa consultas parametrizadas y Semgrep no reportó SQLi en el backend. El resultado no equivale a una validación exhaustiva de todos los riesgos. |

### 4.3 Corrección y reanálisis

No se corrigió código porque estos análisis no reportaron hallazgos. Los dos comandos anteriores son los resultados obtenidos sobre el código existente; no hubo una corrección seguida de un reanálisis independiente ni se introdujo una vulnerabilidad de laboratorio.

## 5. Parte B · DAST con OWASP ZAP

### 5.1 Verificación de acceso

La API respondió a ZAP: el baseline contra `http://host.docker.internal:4000` se conectó, descubrió URLs y ejecutó sus reglas pasivas. Las respuestas observadas fueron HTTP 404 en la raíz y en `/robots.txt`. El único aviso del spider no fue de conectividad, sino de código de estado (esperaba 200 y recibió 404):

```text
docker run --rm -v "${PWD}/docs/security/zap:/zap/wrk/:rw" -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t http://host.docker.internal:4000 -r baseline-backend.html -J baseline-backend.json

Total of 3 URLs
...
WARN-NEW: Storable and Cacheable Content [10049] x 2
        http://host.docker.internal:4000 (404 Not Found)
        http://host.docker.internal:4000/robots.txt (404 Not Found)
FAIL-NEW: 0     FAIL-INPROG: 0  WARN-NEW: 1     WARN-INPROG: 0  INFO: 0 IGNORE: 0       PASS: 66
Automation plan warnings:
        Job spider error accessing URL http://host.docker.internal:4000 status code returned : 404 expected 200
```

No se compartió una ejecución independiente de `curl`; por lo tanto, no se registra una respuesta de `curl` como evidencia. Tampoco hay evidencia de que el frontend (puerto 5173) estuviera levantado ni se escaneó.

### 5.2 Baseline — observación pasiva

| Resultado baseline | ¿Qué observa? | ¿Requiere análisis? | Interpretación |
|---|---|---|---|
| 66 reglas PASS, 0 FAIL, 1 WARN. Total de 3 URLs. | Cabeceras de seguridad (CSP, HSTS, anti-clickjacking, X-Content-Type-Options), cookies (HttpOnly, Secure, SameSite), divulgación de información (X-Powered-By, errores de depuración, comentarios, PII) y librerías JS vulnerables. | No para los PASS, salvo para tener presente su alcance. | PASS significa que ZAP no generó alerta en las URLs observadas. Como esas respuestas fueron 404 y solo se vieron 3 URLs, no describe el comportamiento de los endpoints autenticados. No es evidencia de ausencia de vulnerabilidades. |
| WARN-NEW: **Storable and Cacheable Content [10049]** x 2, en `/` y `/robots.txt` (ambas 404). | Las respuestas 404 pueden ser almacenadas en caché por navegadores o proxies (cabeceras `Cache-Control`/`Pragma`/`Expires` ausentes o permisivas). | Sí: reproducir y revisar las cabeceras de la respuesta, y confirmar si los endpoints con datos sensibles (p. ej. calificaciones) también son cacheables. | Es una alerta de endurecimiento de severidad baja, no una vulnerabilidad explotable por sí misma. Se registra como pendiente de validación; no se declara vulnerabilidad hasta comprobar el impacto en respuestas con datos sensibles. |
| Aviso del spider: `status code returned : 404 expected 200` en `http://host.docker.internal:4000`. | La raíz de la API no devuelve contenido, por lo que el spider tuvo poco que recorrer. | Sí: para ampliar cobertura habría que indicar rutas de la API (p. ej. una especificación OpenAPI) o autenticar el escaneo. | Es una limitación de cobertura, no un hallazgo de seguridad ni un fallo de conexión. |

### 5.3 Active Scan — interacción deliberada

Se ejecutó `zap-full-scan.py` contra la misma API:

```text
docker run --rm -v "${PWD}/docs/security/zap:/zap/wrk/:rw" -t ghcr.io/zaproxy/zaproxy:stable zap-full-scan.py -t http://host.docker.internal:4000 -r full.html

Total of 4 URLs
...
FAIL-NEW: 0     FAIL-INPROG: 0  WARN-NEW: 0     WARN-INPROG: 0  INFO: 0 IGNORE: 0       PASS: 142
```

Reglas activas relevantes ejecutadas (todas en PASS, es decir, sin alerta en las URLs analizadas):

| Regla ZAP | ID | Resultado |
|---|---|---|
| Cross Site Scripting (Reflected) | 40012 | PASS |
| Cross Site Scripting (Persistent) | 40014 | PASS |
| Cross Site Scripting (DOM Based) | 40026 | PASS |
| SQL Injection | 40018 | PASS |
| SQL Injection - PostgreSQL (Time Based) | 40022 | PASS |
| Path Traversal | 6 | PASS |
| Remote OS Command Injection | 90020 | PASS |
| Server Side Request Forgery | 40046 | PASS |
| Server Side Template Injection | 90035 | PASS |
| CORS Header | 40040 | PASS |
| Possible Username Enumeration | 40023 | PASS |

Interpretación: con 142 reglas, 0 FAIL y 0 WARN sobre 4 URLs, ZAP no encontró alertas en lo que alcanzó a probar. Este resultado es coherente con el SAST (consultas parametrizadas, sin SQLi reportado). Sin embargo, el active scan solo ataca las URLs y parámetros que el spider descubre; con la raíz respondiendo 404 y sin autenticación configurada, no hay evidencia de que se hayan ejercitado endpoints protegidos como la captura de calificaciones. Por eso no se afirma que XSS, SQLi u otras vulnerabilidades queden descartadas en toda la API. Además, aunque React escapa texto interpolado por defecto, el frontend no fue escaneado, por lo que esa propiedad no sustituye una prueba contra él en ejecución.

### 5.4 Validación manual

No se compartió una validación manual del WARN 10049 ni una ejecución de `curl` sobre la API; por lo tanto, no se registra evidencia manual. Para validarlo se propone inspeccionar las cabeceras de una respuesta (en PowerShell se usa `curl.exe` para evitar el alias de `Invoke-WebRequest`):

```powershell
curl.exe -i http://localhost:4000/robots.txt
```

Debe revisarse si la respuesta incluye `Cache-Control` (por ejemplo `no-store`) y repetir la comprobación en un endpoint autenticado que devuelva datos sensibles, que es donde la cacheabilidad sí tendría impacto. Esta prueba está pendiente.

Tampoco se realizó una prueba manual de autorización. Como siguiente prueba, autenticar un profesor y consultar o modificar un grupo no asignado, verificando la respuesta del backend. En el código revisado hay controles de autenticación, rol y permiso, pero se debe confirmar específicamente la autorización a nivel de grupo e inscripción con datos y respuestas reales.

### 5.5 Evidencia en Git de la línea base

La inspección inicial con `git status --short` no mostró cambios. No se modificó código fuente, por lo que no se ejecutaron `git add` ni `git commit`. Los reportes de ZAP (`baseline-backend.html`, `baseline-backend.json` y `full.html`) se generan en `docs/security/zap`; no se afirma que se hayan versionado ni que se haya creado un commit.

### 5.6 Corrección

No aplicó: Semgrep no reportó hallazgos y el full scan no generó alertas. El único WARN (10049, baseline) es una recomendación de endurecimiento sobre respuestas 404 que está pendiente de validación; no se modificó código de la aplicación. Si la validación manual mostrara que respuestas con datos sensibles son cacheables, la corrección sería enviar `Cache-Control: no-store` en esos endpoints.

### 5.7 Retesting

- **Prueba funcional normal:** no hay evidencia de un flujo funcional (login, captura de calificación). Solo se confirmó que la API estaba activa y respondía HTTP (404 en `/` y `/robots.txt`).
- **Repetición de una prueba que detectó un problema:** no aplica; no se identificó un hallazgo explotable. El baseline (que generó el WARN 10049) no se repitió.
- **Nueva ejecución de `zap-full-scan.py`:** ejecutada dos veces con el mismo comando y sin cambios de código; ambas dieron 4 URLs, 142 PASS, 0 WARN y 0 FAIL.
- **¿El hallazgo pasó de WARN/FAIL a PASS?:** en el full scan la regla 10049 aparece como PASS ("Content Cacheability"), pero no se modificó código ni cabeceras y el full scan es otro script con un conjunto de URLs distinto (4 frente a 3). Por eso no se interpreta como corrección ni como retest del WARN del baseline.
- **Advertencias que permanecieron:** el WARN 10049 del baseline (2 URLs, ambas 404) sigue pendiente de validación manual. El aviso del spider por el 404 en la raíz indica que la cobertura sigue limitada.

## 6. Comparación SAST vs DAST

| Criterio | SAST | DAST |
|---|---|---|
| Objeto | Código fuente del backend y frontend | Aplicación en ejecución (en este lab, la API en el puerto 4000) |
| ¿Necesita ejecutar la app? | No | Sí |
| Perspectiva | Interna/estática | Externa/dinámica |
| Evidencia obtenida en este lab | 0 findings en 24 archivos de backend y 47 de frontend, con 210 reglas ejecutadas por análisis. | Baseline: 3 URLs, 66 PASS, 1 WARN (10049), 0 FAIL. Full scan: 4 URLs, 142 PASS, 0 WARN, 0 FAIL. |
| Fortaleza | Detecta patrones de riesgo en el código analizado. | Observa el comportamiento HTTP expuesto (cabeceras, cookies, respuestas) y prueba payloads reales en las URLs alcanzadas. |
| Límite | No garantiza la corrección de lógica de negocio, autorización ni configuración de ejecución. | No ve todo el código y solo prueba lo que descubre; aquí la cobertura fue limitada (raíz 404, sin autenticación, sin frontend). |

## 7. Reflexión

**1. ¿Por qué 0 findings en SAST no equivale a aplicación segura?**
Significa únicamente que las reglas ejecutadas no reportaron patrones en los archivos analizados. No demuestra que la lógica de negocio, la autorización por objeto, la configuración de producción o las dependencias estén libres de riesgo. En este laboratorio, el flujo revisado usa consultas parametrizadas, pero eso no cubre todos los controles.

**2. ¿Por qué un WARN de ZAP debe validarse antes de declararlo vulnerabilidad?**
Una alerta puede señalar una recomendación de endurecimiento o un comportamiento que no sea explotable en el contexto concreto. Hay que reproducirla, comprobar el endpoint, la respuesta y el impacto. En esta ejecución el baseline reportó un WARN (10049, contenido almacenable en caché) sobre dos respuestas 404 de `/` y `/robots.txt`. Una respuesta 404 vacía no expone datos, así que por sí sola no es una vulnerabilidad; solo importaría si endpoints con datos sensibles fueran cacheables, y eso aún no se verificó.

**3. ¿Qué diferencia observaste entre baseline y active scan?**
El baseline es pasivo: observa las respuestas que recibe el spider sin atacar. Aquí ejecutó 67 reglas (66 PASS y 1 WARN) sobre 3 URLs, y su resultado fue una alerta de cabeceras de caché. El active scan envía payloads (XSS, SQLi, path traversal, inyección de comandos, entre otros) y ejecutó 142 reglas sobre 4 URLs, sin alertas. Ambos quedaron limitados por la baja cobertura del spider.

**4. ¿Por qué 200 OK no descarta una vulnerabilidad?**
El estado 200 solo indica que la solicitud recibió una respuesta satisfactoria a nivel HTTP. La respuesta todavía podría contener datos expuestos o reflejar contenido peligroso; la vulnerabilidad se determina inspeccionando el contenido y el efecto, no solo el código de estado. De forma análoga, en este lab el 404 de la raíz tampoco dice nada sobre los endpoints que ZAP no visitó.

**5. ¿Qué aprendiste de tener que reiniciar el servidor antes del retest?**
El retest debe apuntar a la versión del código realmente cargada por el proceso. En este laboratorio no se corrigió código, así que no fue necesario reiniciar el backend y la repetición del full scan se hizo contra el backend sin cambios, con resultado idéntico. Si se aplicara una corrección (por ejemplo, la cabecera `Cache-Control`), habría que reiniciar el backend y repetir el baseline para comprobar que el WARN 10049 desaparece. Tampoco se comprobó si Vite aplicaría cambios con hot reload, porque el frontend no se escaneó.

**6. ¿Qué problema de autorización podría seguir existiendo aunque SAST y DAST no lo reporten?**
Podría existir un IDOR/BOLA si un profesor con rol y permiso válidos pudiera consultar o modificar una inscripción o un grupo que no tiene asignado. Los middlewares revisados comprueban rol y permiso, mientras que la relación del profesor con el objeto requiere validación específica. Los escaneos de ZAP se ejecutaron sin autenticación, por lo que no ejercitaron estos endpoints. Esta posible brecha no se probó en ejecución y debe verificarse manualmente o con pruebas de autorización.

## 8. Conclusión

Semgrep completó sus análisis de backend y frontend sin findings reportados; la revisión del servicio de calificaciones también observó consultas parametrizadas y validación de entrada. ZAP sí pudo conectarse a la API en el puerto 4000: el baseline arrojó 66 PASS y un WARN de endurecimiento (10049, contenido almacenable en caché, sobre respuestas 404 de `/` y `/robots.txt`), y el full scan (4 URLs) arrojó 142 PASS, 0 WARN y 0 FAIL, con el mismo resultado en dos ejecuciones. La cobertura fue limitada: la raíz de la API responde 404.