# División de trabajo — SecureCampus
## Desarrollo por perfiles y módulos

---

## 1. Estado 

### Componentes que se consideran existentes
- Inicio de sesión local.
- Validación de sesión y endpoint de sesión actual.
- Cookies y manejo de sesión.
- Protección de rutas del frontend.
- Cierre de sesión.
- Backend y conexión con PostgreSQL.
- Estructura general de roles/perfiles.

Antes de implementar, cada integrante debe confirmar en el repositorio qué partes de su módulo existen realmente, cuáles son demostraciones/mock y cuáles ya están conectadas al backend. No duplicar funcionalidad que ya esté terminada.

---

# 2. Integrante Emma — Perfil Estudiante + Administración de usuarios y cuentas

**Responsable principal:** Perfil Estudiante y administración de cuentas/usuarios.  

## A. Perfil Estudiante

### Funcionalidades
- Dashboard del estudiante con información real del usuario autenticado.
- Mostrar datos personales y académicos disponibles en la base de datos.
- Consultar carrera, matrícula, estatus y periodo actual, cuando existan esos datos.
- Consultar materias inscritas del periodo.
- Consultar grupos/horarios asociados, si el modelo de datos lo permite.
- Consultar calificaciones disponibles por materia y parcial.
- Mostrar promedio únicamente si la regla de cálculo institucional está definida y se valida con el equipo.
- Mostrar estados claros cuando no existan inscripciones, calificaciones o información para el periodo.
- Corregir inconsistencias entre los datos mostrados en encabezado, perfil y dashboard.
- Eliminar datos mock del módulo Estudiante y conectar el flujo completo con la API y PostgreSQL.

### Seguridad y validaciones
- Obtener el estudiante a partir de la sesión autenticada; no confiar en un ID enviado por el cliente para consultar su propia información.
- Impedir que un estudiante consulte datos de otro estudiante.
- Validar que los registros consultados correspondan al usuario autenticado.
- Aplicar autorización también en los endpoints, no solo en las rutas visuales.

## B. Administrador — Gestión de usuarios y cuentas

### Funcionalidades
- Listado de usuarios con paginación o búsqueda, según el volumen y las capacidades actuales.
- Búsqueda y filtros por nombre, identificador institucional, rol y estado.
- Consultar detalle de un usuario.
- Crear usuarios, si el flujo institucional y las tablas existentes lo permiten.
- Activar, suspender, desactivar o reactivar cuentas, respetando los estados existentes.
- Asignar y retirar roles mediante las relaciones existentes.
- Validar duplicidad de matrícula, número de empleado o correo, según corresponda.
- Validar cambios de estado y evitar transiciones inválidas.
- Mostrar confirmación para operaciones sensibles y mensajes de resultado claros.
- Conectar el módulo a datos reales; eliminar mocks.

### Seguridad
- Solo usuarios con permisos administrativos pueden ejecutar operaciones.
- No exponer hashes, tokens, datos de sesión ni información sensible de credenciales.
- Evitar que el administrador se quite accidentalmente el acceso o desactive la última cuenta administrativa válida, si aplica al modelo.
- Registrar las operaciones administrativas relevantes en auditoría cuando la infraestructura existente lo permita.

## Entregables
- Perfil Estudiante funcional conectado a datos reales.
- Módulo de administración de usuarios/cuentas funcional.
- Endpoints, servicios, validaciones y autorización.
- Pruebas de los casos exitosos, errores y acceso no autorizado.
- Evidencia breve de pruebas y guion de exposición.

---

# 3. Integrante Luich — Perfil Profesor

**Responsable principal:** todas las funcionalidades académicas del profesor.  

## A. Dashboard y perfil
- Dashboard del profesor con información real.
- Mostrar datos personales y número de empleado, si están disponibles.
- Mostrar materias, grupos y actividades relevantes del periodo.
- Eliminar información mock del dashboard y perfil.

## B. Grupos asignados
- Consultar únicamente los grupos asignados al profesor autenticado.
- Mostrar materia, grupo, periodo, carrera y datos relevantes disponibles.
- Evitar que el cliente envíe un identificador de profesor que permita consultar grupos ajenos.
- Validar autorización en backend.

## C. Alumnos por grupo
- Consultar lista real de alumnos inscritos en los grupos asignados.
- Mostrar información académica necesaria, evitando datos personales innecesarios.
- Validar que el profesor solo pueda consultar alumnos de grupos a los que está asignado.

## D. Captura y consulta de calificaciones
- Consultar calificaciones por grupo, materia, parcial y periodo, según el esquema actual.
- Capturar y actualizar calificaciones.
- Validar rangos permitidos y reglas institucionales antes de guardar.
- Evitar inconsistencias entre la escala utilizada por frontend, backend y base de datos.
- Manejar captura incompleta y estados de guardado.
- Implementar persistencia real y transacciones cuando una operación involucre varios registros.
- Evitar que el profesor modifique calificaciones de grupos que no le pertenecen.
- Mostrar mensajes claros al guardar, al detectar errores y al no tener permisos.

## E. Pruebas y seguridad
- Validar IDs y parámetros recibidos.
- Validar relación profesor–grupo–materia antes de cada operación.
- Probar acceso autorizado y no autorizado.
- Probar captura, actualización, consulta y validaciones de calificaciones.
- Corregir los mocks del módulo Profesor.

## Entregables
- Dashboard y perfil Profesor conectados a datos reales.
- Consulta de grupos y alumnos.
- Captura y consulta de calificaciones funcional.
- Endpoints, servicios, validaciones y autorización.
- Pruebas y evidencia de demostración.

---

# 4. Integrante Wowa — Perfil Jefe de Docencia + Administración académica

**Responsable principal:** gestión académica y operaciones del Jefe de Docencia.  

## A. Dashboard y perfil Jefe de Docencia
- Dashboard con información real y datos relevantes para su ámbito.
- Mostrar datos del usuario autenticado.
- Resumen de grupos, profesores, alumnos o solicitudes, de acuerdo con las consultas disponibles y el alcance autorizado.
- Eliminar mocks del perfil y dashboard.

## B. Gestión académica
Implementar las operaciones que correspondan al esquema existente y a las reglas institucionales:

- Consultar y administrar grupos.
- Crear y editar grupos cuando esté permitido.
- Asociar materia, periodo, profesor, aula y horario, de acuerdo con el modelo.
- Validar cupo y capacidad.
- Validar conflictos de horario y asignaciones incompatibles.
- Consultar asignaciones de profesores.
- Gestionar asignaciones profesor–grupo cuando el rol tenga autorización.
- Consultar alumnos e inscripciones dentro del ámbito autorizado.
- Validar duplicidad de inscripciones y reglas de periodo/cupo cuando existan en el modelo.
- Consultar catálogos académicos necesarios (carreras, materias, periodos, grupos), sin duplicar funciones de administración global que no correspondan a este perfil.

## C. Gestión de solicitudes académicas
- Listar solicitudes correspondientes al ámbito autorizado.
- Filtrar por estado y criterios disponibles.
- Consultar detalle y datos relacionados.
- Aprobar o rechazar solicitudes cuando el flujo y las reglas existentes lo permitan.
- Solicitar o registrar motivo de rechazo cuando corresponda.
- Mantener cambios de estado coherentes y persistidos.
- Evitar que el usuario revise o resuelva solicitudes fuera de su ámbito.
- Evitar autoaprobación si el proceso institucional lo requiere.
- Mostrar historial de estado si ya existe soporte en el modelo.
- Eliminar mocks y conectar a la API real.

## D. Seguridad y pruebas
- Validar alcance institucional/carrera/área en el backend.
- No confiar en IDs de carrera o usuario proporcionados por frontend.
- Validar permisos para crear, editar, asignar y resolver solicitudes.
- Probar operaciones permitidas y denegadas.
- Probar conflictos de horarios, cupos y reglas de negocio.
- Revisar consistencia de estados y persistencia.

## Entregables
- Dashboard y perfil Jefe de Docencia funcionales.
- Gestión académica implementada según alcance y modelo existente.
- Gestión de solicitudes conectada a datos reales.
- Endpoints, servicios, validaciones y autorización.
- Pruebas y evidencia de demostración.

---

# 5. Funciones compartidas y coordinación

Estas actividades no constituyen un cuarto módulo; se coordinan entre los tres integrantes.

## Seguridad transversal pendiente
- Revisar los hallazgos de seguridad existentes que afecten módulos o endpoints.
- Cada responsable corrige autorización y validaciones de su módulo.
- Las vulnerabilidades globales o que afecten varios módulos se asignan en reunión y se documentan.
- No rehacer login, sesiones o cookies si ya funcionan; solo corregir defectos confirmados y acordados.
- Revisar que las rutas del backend estén protegidas y que los controles de autorización sean del lado del servidor.

## Integración
- Definir contratos API y tipos compartidos antes de conectar frontend con backend.
- Coordinar las rutas y componentes comunes.
- Revisar cambios de base de datos en conjunto y aplicar migraciones de forma coordinada.
- Evitar que dos integrantes editen simultáneamente los mismos archivos centrales.
- Integrar los módulos progresivamente en lugar de esperar al final.

## Pruebas finales del equipo
- Probar login con cuentas de cada perfil (el sistema de login existente).
- Probar acceso a cada portal y restricciones entre perfiles.
- Probar los flujos principales de cada módulo.
- Verificar que los datos se guarden y recuperen desde PostgreSQL.
- Revisar errores de frontend y backend.
- Confirmar que no queden mocks en las funcionalidades presentadas como terminadas.
- Preparar una demostración por integrante y una demostración integrada.

# 8. Fuera de alcance de esta etapa

No asignar ni implementar por ahora:

- Subida de archivos reales.
- Almacenamiento de archivos.
- Adjuntos a solicitudes.
- Descarga de archivos o documentos.
- Generación de PDF.
- Generación de documentos institucionales.
- Gestión o versionado de documentos.

Estas funciones podrán planearse en una etapa futura independiente.

**Criterio de terminado:** una funcionalidad se considera completa cuando está conectada a datos reales, persiste correctamente, valida entradas y permisos en backend, maneja errores, cuenta con pruebas y puede demostrarse sin depender de datos mock.
