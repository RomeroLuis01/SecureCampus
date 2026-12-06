-- migrate:up
-- ---------------------------------------------------------------------------
-- SecureCampus - Lista de grupo descargable para el Jefe de Carrera (Docencia)
-- ---------------------------------------------------------------------------
-- El Jefe de Carrera necesita descargar la lista de cada grupo de su carrera con
-- alumnos inscritos, profesor titular y calificaciones. El catálogo solo tenía
-- permisos de calificaciones para ALUMNO (propias) y PROFESOR (asignadas), así que
-- el jefe no podía leer calificaciones.
--
-- Mínimo privilegio: se crea un permiso propio, de SOLO LECTURA, en lugar de
-- reutilizar calificaciones.leer.asignadas (que pertenece al profesor). El ámbito
-- (solo grupos de las carreras del jefe) lo aplica el backend con usuarios_roles.carrera_id.
-- Ningún permiso de escritura de calificaciones se otorga al jefe.

INSERT INTO seguridad.permisos (codigo, nombre, descripcion)
VALUES (
    'calificaciones.leer.carrera',
    'Consultar calificaciones de la carrera',
    'Consultar (solo lectura) las calificaciones de los grupos de las carreras a su cargo.'
)
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO seguridad.roles_permisos (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM seguridad.roles r
  JOIN seguridad.permisos p ON p.codigo = 'calificaciones.leer.carrera'
 WHERE r.codigo = 'JEFE_CARRERA'
ON CONFLICT DO NOTHING;

-- migrate:down
DELETE FROM seguridad.roles_permisos rp
 USING seguridad.permisos p
 WHERE rp.permiso_id = p.permiso_id
   AND p.codigo = 'calificaciones.leer.carrera';

DELETE FROM seguridad.permisos WHERE codigo = 'calificaciones.leer.carrera';
