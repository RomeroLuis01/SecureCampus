-- migrate:up
-- ---------------------------------------------------------------------------
-- SecureCampus - Separar el comentario del alumno de la resolución del jefe
-- ---------------------------------------------------------------------------
-- Problema: al crear una solicitud, el comentario del alumno se guardaba en
-- notas_resolucion, la misma columna donde el Jefe de Carrera registra el motivo
-- de aprobación/rechazo. Al resolver, el comentario original se perdía.
--
-- Solución: columna propia `observaciones` (escrita solo por el alumno al crear)
-- y notas_resolucion queda reservada para quien resuelve (y alimenta el historial).

ALTER TABLE solicitudes.solicitudes
    ADD COLUMN observaciones text;

ALTER TABLE solicitudes.solicitudes
    ADD CONSTRAINT ck_solicitudes_observaciones_longitud
    CHECK (observaciones IS NULL OR char_length(observaciones) <= 1000);

COMMENT ON COLUMN solicitudes.solicitudes.observaciones IS
'Comentario del alumno al crear la solicitud. notas_resolucion es exclusiva de quien resuelve.';

-- Mover el comentario de las solicitudes aún abiertas. Las ya resueltas (APROBADA,
-- RECHAZADA, CANCELADA) son inmutables por trg_solicitudes_resuelta_inmutable y se
-- dejan como están. El cambio no toca `estado`, así que no genera historial.
UPDATE solicitudes.solicitudes
   SET observaciones = notas_resolucion,
       notas_resolucion = NULL
 WHERE estado IN ('PENDIENTE', 'EN_REVISION')
   AND notas_resolucion IS NOT NULL;

-- migrate:down
UPDATE solicitudes.solicitudes
   SET notas_resolucion = observaciones
 WHERE estado IN ('PENDIENTE', 'EN_REVISION')
   AND observaciones IS NOT NULL
   AND notas_resolucion IS NULL;

ALTER TABLE solicitudes.solicitudes
    DROP CONSTRAINT IF EXISTS ck_solicitudes_observaciones_longitud;

ALTER TABLE solicitudes.solicitudes
    DROP COLUMN IF EXISTS observaciones;
