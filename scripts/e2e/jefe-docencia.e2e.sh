#!/usr/bin/env bash
# =============================================================================
# Suite E2E de regresión — Módulo Jefe de Docencia (rol JEFE_CARRERA), fases 1 a 5 y lista de grupo.
#
# Ejecuta peticiones HTTP reales contra la API local y verifica el resultado en
# PostgreSQL (Docker). Es repetible: crea datos con prefijo E2E- y los limpia al
# inicio y al final; restaura el teléfono y el cupo que modifica.
#
# Requisitos (solo entorno de desarrollo local):
#   docker compose up -d && npm run db:migrate
#   ALLOW_DEV_SEEDS=true NODE_ENV=development npx tsx scripts/seed-dev-users.ts
#   ALLOW_DEV_SEEDS=true NODE_ENV=development npx tsx scripts/seed-jefe-dev.ts
#   npm run api:dev            (API en http://localhost:4000)
#
# Uso:   bash scripts/e2e/jefe-docencia.e2e.sh | tee evidencia-e2e.txt
# Salida: 0 si todo pasa; 1 si hay fallas (útil en un pipeline).
#
# Las contraseñas por defecto son las de las semillas de DESARROLLO (ya están en
# scripts/seed-*.ts); se pueden cambiar con E2E_PASS_JEFE, E2E_PASS_JEFE_IGE,
# E2E_PASS_PROF y E2E_PASS_ALU.
# =============================================================================
set -u

API="${E2E_API:-http://localhost:4000/api/v1}"
ORIGIN="${E2E_ORIGIN:-http://localhost:5173}"

# --- Protecciones: nunca contra un servidor que no sea local --------------------
if ! [[ "$API" =~ ^http://(localhost|127\.0\.0\.1)(:[0-9]+)?/ ]]; then
  echo "ABORTADO: E2E_API debe ser http://localhost o http://127.0.0.1 (recibido: $API)"; exit 2
fi
if [ "${NODE_ENV:-}" = "production" ]; then echo "ABORTADO: NODE_ENV=production"; exit 2; fi

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$ROOT" || exit 2
PY=$(command -v python || command -v python3) || { echo "Se requiere python"; exit 2; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT   # cookies de sesión fuera del repo y borradas al salir
PSQL="docker compose exec -T db psql -U postgres -d securecampus -At -c"
q() { $PSQL "$1"; }

[ "$(q "select current_database()")" = "securecampus" ] || { echo "ABORTADO: no se pudo consultar la BD local (docker compose)"; exit 2; }
curl -s --retry 30 --retry-connrefused --retry-delay 1 -o /dev/null "$API/health" || { echo "ABORTADO: la API no responde en $API"; exit 2; }

# --- Utilidades ---------------------------------------------------------------
TOTAL_OK=0; TOTAL_FAIL=0; SEC_OK=0; SEC_FAIL=0; RESUMEN=""
seccion() { [ -n "${SEC_NOMBRE:-}" ] && RESUMEN+="$(printf '%-44s %3s OK  %2s fallas' "$SEC_NOMBRE" "$SEC_OK" "$SEC_FAIL")"$'\n'
  SEC_NOMBRE="$1"; SEC_OK=0; SEC_FAIL=0; echo; echo "================ $1"; }
ok()   { TOTAL_OK=$((TOTAL_OK+1)); SEC_OK=$((SEC_OK+1)); }
fail() { TOTAL_FAIL=$((TOTAL_FAIL+1)); SEC_FAIL=$((SEC_FAIL+1)); }
check() { local desc="$1" exp="$2"; shift 2; local out code
  out=$(curl -s -w "\n%{http_code}" "$@"); code=$(echo "$out" | tail -n1); LASTFULL=$(echo "$out" | head -n -1)
  if [ "$code" = "$exp" ]; then ok; r="OK   "; else fail; r="FALLA"; fi
  printf "%s [%s esperado %s] %s\n        %s\n" "$r" "$code" "$exp" "$desc" "$(echo "$LASTFULL" | cut -c1-160)"; }
# send <desc> <esperado> <MÉTODO> <cookiejar> <ruta> [json]  (cuerpo por archivo: UTF-8 real)
send() { local desc="$1" exp="$2" method="$3" jar="$4" path="$5" data="${6:-}"
  if [ -n "$data" ]; then printf '%s' "$data" > "$TMP/body.json"
    check "$desc" "$exp" -X "$method" -b "$jar" -H "Origin: $ORIGIN" -H "Content-Type: application/json; charset=utf-8" --data-binary "@$TMP/body.json" "$API$path"
  else check "$desc" "$exp" -X "$method" -b "$jar" -H "Origin: $ORIGIN" "$API$path"; fi; }
assert() { if eval "$2"; then ok; echo "OK    $1"; else fail; echo "FALLA $1"; fi; }
jget() { "$PY" -c "import sys,json; d=json.load(sys.stdin); print(eval('d'+sys.argv[1]))" "$1"; }
login() { curl -s -o /dev/null -w "%{http_code}" -c "$1" -H "Origin: $ORIGIN" -H "Content-Type: application/json" \
  -d "{\"identifier\":\"$2\",\"password\":\"$3\"}" "$API/auth/login"; }

# --- Limpieza de datos de prueba (solo prefijo E2E-) ---------------------------
# Los historiales son de solo inserción (triggers de auditoría). Para borrar ÚNICAMENTE
# datos E2E en la BD local se usa session_replication_role=replica como superusuario.
cleanup() {
  q "BEGIN; SET LOCAL session_replication_role = replica;
     DELETE FROM academico.calificaciones_parciales WHERE inscripcion_id IN (SELECT i.inscripcion_id FROM academico.inscripciones i JOIN academico.grupos g USING (grupo_id) WHERE g.clave_grupo LIKE 'E2E-%');
     DELETE FROM academico.historial_estado_inscripcion WHERE inscripcion_id IN (SELECT i.inscripcion_id FROM academico.inscripciones i JOIN academico.grupos g USING (grupo_id) WHERE g.clave_grupo LIKE 'E2E-%');
     DELETE FROM academico.inscripciones WHERE grupo_id IN (SELECT grupo_id FROM academico.grupos WHERE clave_grupo LIKE 'E2E-%');
     DELETE FROM academico.asignaciones_profesor_grupo WHERE grupo_id IN (SELECT grupo_id FROM academico.grupos WHERE clave_grupo LIKE 'E2E-%');
     DELETE FROM academico.sesiones_grupo WHERE grupo_id IN (SELECT grupo_id FROM academico.grupos WHERE clave_grupo LIKE 'E2E-%');
     DELETE FROM academico.grupos WHERE clave_grupo LIKE 'E2E-%';
     DELETE FROM academico.carreras_materias WHERE materia_id IN (SELECT materia_id FROM academico.materias WHERE codigo LIKE 'E2E-%');
     DELETE FROM academico.materias WHERE codigo LIKE 'E2E-%';
     DELETE FROM solicitudes.historial_estado_solicitud WHERE solicitud_id IN (SELECT solicitud_id FROM solicitudes.solicitudes WHERE observaciones LIKE 'E2E-%');
     DELETE FROM solicitudes.solicitudes WHERE observaciones LIKE 'E2E-%';
     COMMIT;" > /dev/null
}
cleanup

# --- Datos base de las semillas ------------------------------------------------
PER_A=$(q "select periodo_academico_id from academico.periodos_academicos where codigo='2026-A'")
PER_B=$(q "select periodo_academico_id from academico.periodos_academicos where codigo='2026-B'")
cm() { q "select cm.carrera_materia_id from academico.carreras_materias cm join academico.materias m using(materia_id) where m.codigo='$1'"; }
CM_602=$(cm CS-602); CM_IGE=$(cm GE-501)
grupo() { q "select grupo_id from academico.grupos where clave_grupo='$1'"; }
G601=$(grupo G-601A); G602=$(grupo G-602A); G603=$(grupo G-603A); G501=$(grupo G-501A)
prof() { q "select profesor_id from academico.profesores where numero_empleado='$1'"; }
P_MENDEZ=$(prof DOC-8821); P_ORTIZ=$(prof DOC-9102); P_PINEDA=$(prof DOC-6650); P_SALAS=$(prof DOC-7310)
alumno() { q "select alumno_id from academico.alumnos where matricula='$1'"; }
A_VAL=$(alumno 202301042); A_SOF=$(alumno 202301088); A_AND=$(alumno 202201015); A_DIE=$(alumno 202405077)
CAR_IGE=$(q "select carrera_id from nucleo.carreras where codigo='IGE'")
U_JEFE=$(q "select u.usuario_id from seguridad.usuarios u join nucleo.personas p using(persona_id) where p.correo='a.martinez@securecampus.edu'")
TEL_ORIGINAL=$(q "select coalesce(quote_literal(telefono),'NULL') from nucleo.personas where correo='a.martinez@securecampus.edu'")
CUPO_501=$(q "select coalesce(cupo_maximo::text,'NULL') from academico.grupos where grupo_id='$G501'")
for v in PER_A PER_B CM_602 CM_IGE G601 G602 G603 G501 P_MENDEZ P_ORTIZ P_PINEDA P_SALAS A_VAL A_SOF A_AND A_DIE CAR_IGE U_JEFE; do
  [ -n "${!v}" ] || { echo "ABORTADO: falta $v en la BD. Ejecuta las semillas de desarrollo."; exit 2; }
done
restaurar() {
  q "update nucleo.personas set telefono=$TEL_ORIGINAL where correo='a.martinez@securecampus.edu';
     update academico.grupos set cupo_maximo=$CUPO_501 where grupo_id='$G501';" > /dev/null
}

J1="$TMP/isc"; J2="$TMP/ige"; J3="$TMP/prof"; J4="$TMP/alu"
echo "Inicios de sesión: jefe ISC=$(login "$J1" a.martinez@securecampus.edu "${E2E_PASS_JEFE:-JefeSecure2026!}")" \
  "jefe IGE=$(login "$J2" l.herrera@securecampus.edu "${E2E_PASS_JEFE_IGE:-JefeGestion2026!}")" \
  "profesor=$(login "$J3" a.mendez@securecampus.edu "${E2E_PASS_PROF:-ProfesorSecure2026!}")" \
  "alumna=$(login "$J4" v.morales@securecampus.edu "${E2E_PASS_ALU:-EstudianteSecure2026!}")"

# =============================================================================
seccion "Fase 1 · Ámbito por carrera en /grupos"
check "GET grupo sin sesión" 401 "$API/grupos/$G601"
check "GET grupo propio (jefe ISC)" 200 -b "$J1" "$API/grupos/$G601"
check "GET grupo de IGE con sesión de ISC (IDOR)" 403 -b "$J1" "$API/grupos/$G501"
check "GET grupo propio (jefe IGE)" 200 -b "$J2" "$API/grupos/$G501"
check "GET /grupos/:id como PROFESOR" 403 -b "$J3" "$API/grupos/$G601"
check "GET ID mal formado" 400 -b "$J1" "$API/grupos/abc"
check "GET grupo inexistente" 404 -b "$J1" "$API/grupos/00000000-0000-4000-8000-000000000000"
send "PATCH cupo de grupo IGE con sesión ISC (IDOR)" 403 PATCH "$J1" "/grupos/$G501" '{"cupoMaximo":99}'
assert "cupo de G-501A sin cambios tras el IDOR" "[ \"\$(q \"select coalesce(cupo_maximo::text,'NULL') from academico.grupos where grupo_id='$G501'\")\" = '$CUPO_501' ]"
send "PATCH cupo propio (jefe IGE) a 26" 200 PATCH "$J2" "/grupos/$G501" '{"cupoMaximo":26}'
send "PATCH cupo 0 (dato inválido)" 400 PATCH "$J2" "/grupos/$G501" '{"cupoMaximo":0}'
check "PATCH sin cabecera Origin (CSRF)" 403 -X PATCH -b "$J2" -H "Content-Type: application/json" -d '{"cupoMaximo":30}' "$API/grupos/$G501"
check "PATCH desde sitio externo (CSRF)" 403 -X PATCH -b "$J2" -H "Origin: https://evil.example" -H "Content-Type: application/json" -d '{"cupoMaximo":30}' "$API/grupos/$G501"
restaurar
N0=$(q "select count(*) from academico.grupos")
send "POST grupo con materia de IGE (jefe ISC)" 403 POST "$J1" /grupos "{\"carreraMateriaId\":\"$CM_IGE\",\"periodoAcademicoId\":\"$PER_B\",\"claveGrupo\":\"E2E-HACK\",\"numeroParciales\":3}"
send "POST grupo con carreraId falso en el cuerpo (asignación masiva)" 400 POST "$J1" /grupos "{\"carreraMateriaId\":\"$CM_602\",\"periodoAcademicoId\":\"$PER_B\",\"claveGrupo\":\"E2E-HACK\",\"numeroParciales\":3,\"carreraId\":\"$CAR_IGE\"}"
send "POST parciales 7 (dato inválido)" 400 POST "$J1" /grupos "{\"carreraMateriaId\":\"$CM_602\",\"periodoAcademicoId\":\"$PER_B\",\"claveGrupo\":\"E2E-HACK\",\"numeroParciales\":7}"
assert "ningún grupo rechazado quedó guardado" "[ \"\$(q 'select count(*) from academico.grupos')\" = '$N0' ]"
send "POST grupo con materia propia (E2E-F1)" 201 POST "$J1" /grupos "{\"carreraMateriaId\":\"$CM_602\",\"periodoAcademicoId\":\"$PER_B\",\"claveGrupo\":\"E2E-F1\",\"cupoMaximo\":20,\"numeroParciales\":3}"
assert "la BD asignó la carrera ISC al grupo nuevo" "[ \"\$(q \"select c.codigo from academico.grupos g join nucleo.carreras c using(carrera_id) where clave_grupo='E2E-F1'\")\" = ISC ]"

# =============================================================================
seccion "Fase 2 · Portal: resumen, catálogos y perfil"
check "GET /jefe/resumen sin sesión" 401 "$API/jefe/resumen"
check "GET /jefe/resumen como PROFESOR" 403 -b "$J3" "$API/jefe/resumen"
check "GET /jefe/grupos como ALUMNO" 403 -b "$J4" "$API/jefe/grupos"
GI=$(curl -s -b "$J1" "$API/jefe/grupos"); GE=$(curl -s -b "$J2" "$API/jefe/grupos")
assert "jefe ISC no ve G-501A (IGE)" '! echo "$GI" | grep -q "G-501A"'
assert "jefe IGE no ve G-601A (ISC)" '! echo "$GE" | grep -q "G-601A"'
R_NORMAL=$(curl -s -b "$J1" "$API/jefe/resumen")
check "GET /jefe/resumen con ?carreraId de IGE (se ignora)" 200 -b "$J1" "$API/jefe/resumen?carreraId=$CAR_IGE"
assert "el resumen con carreraId falso es igual al de ISC" '[ "$LASTFULL" = "$R_NORMAL" ]'
PI=$(curl -s -b "$J2" "$API/jefe/profesores"); CI=$(curl -s -b "$J2" "$API/jefe/catalogos")
assert "jefe IGE no ve profesores de ISC" '! echo "$PI" | grep -q "DOC-8821"'
assert "catálogo de IGE solo con materias de IGE" 'echo "$CI" | grep -q "GE-501" && ! echo "$CI" | grep -q "CS-601"'
check "GET /jefe/grupos?periodoId=abc" 400 -b "$J1" "$API/jefe/grupos?periodoId=abc"
check "GET /jefe/grupos?periodoId repetido" 400 -b "$J1" "$API/jefe/grupos?periodoId=$PER_A&periodoId=$PER_A"
check "GET /jefe/grupos?periodoId inexistente" 404 -b "$J1" "$API/jefe/grupos?periodoId=00000000-0000-4000-8000-000000000000"
send "PATCH perfil con correo extra (asignación masiva)" 400 PATCH "$J1" /jefe/perfil '{"telefono":"6180000000","correo":"hack@evil.com"}'
send "PATCH perfil con teléfono '<script>'" 400 PATCH "$J1" /jefe/perfil '{"telefono":"<script>alert(1)</script>"}'
check "PATCH perfil desde sitio externo (CSRF)" 403 -X PATCH -b "$J1" -H "Origin: https://evil.example" -H "Content-Type: application/json" -d '{"telefono":"6180000000"}' "$API/jefe/perfil"
assert "teléfono sin cambios tras los intentos rechazados" "[ \"\$(q \"select coalesce(quote_literal(telefono),'NULL') from nucleo.personas where correo='a.martinez@securecampus.edu'\")\" = \"$TEL_ORIGINAL\" ]"
send "PATCH perfil válido" 200 PATCH "$J1" /jefe/perfil '{"telefono":"618 555 0101"}'
assert "teléfono guardado en PostgreSQL" "[ \"\$(q \"select telefono from nucleo.personas where correo='a.martinez@securecampus.edu'\")\" = '618 555 0101' ]"
assert "el correo no se modificó" "[ \"\$(q \"select count(*) from nucleo.personas where correo='hack@evil.com'\")\" = 0 ]"
restaurar

# =============================================================================
seccion "Fase 3 · Solicitudes académicas"
send "La alumna crea solicitud CONSTANCIA (servicio de alumnos)" 201 POST "$J4" /estudiante/solicitudes '{"tipoCodigo":"CONSTANCIA","observaciones":"E2E-constancia para beca"}'
send "La alumna crea solicitud SOBRECUPO" 201 POST "$J4" /estudiante/solicitudes '{"tipoCodigo":"SOBRECUPO","observaciones":"E2E-sobrecupo G-601A"}'
sol() { q "select solicitud_id from solicitudes.solicitudes where observaciones='$1' order by solicitada_en desc limit 1"; }
S_CONST=$(sol 'E2E-constancia para beca'); S_SOBRE=$(sol 'E2E-sobrecupo G-601A')
S_IGE=$(q "select s.solicitud_id from solicitudes.solicitudes s join seguridad.usuarios u on u.usuario_id=s.solicitante_usuario_id join nucleo.personas p using(persona_id) where p.correo='d.ramirez@securecampus.edu' limit 1")
patchsol() { send "$1" "$2" PATCH "$3" "/jefe/solicitudes/$4" "$5"; }
check "GET /jefe/solicitudes sin sesión" 401 "$API/jefe/solicitudes"
check "GET /jefe/solicitudes como PROFESOR" 403 -b "$J3" "$API/jefe/solicitudes"
patchsol "La alumna intenta aprobar su propia solicitud" 403 "$J4" "$S_CONST" '{"estado":"APROBADA"}'
LI=$(curl -s -b "$J1" "$API/jefe/solicitudes"); LE=$(curl -s -b "$J2" "$API/jefe/solicitudes")
assert "jefe ISC ve la solicitud de su alumna" 'echo "$LI" | grep -q "$S_CONST"'
assert "jefe ISC NO ve la de IGE" '[ -z "$S_IGE" ] || ! echo "$LI" | grep -q "$S_IGE"'
assert "jefe IGE NO ve la de ISC" '! echo "$LE" | grep -q "$S_CONST"'
check "jefe IGE consulta el detalle de una solicitud de ISC (IDOR)" 403 -b "$J2" "$API/jefe/solicitudes/$S_CONST"
patchsol "jefe IGE intenta aprobar una solicitud de ISC" 403 "$J2" "$S_CONST" '{"estado":"APROBADA","notas":"intento cruzado"}'
check "GET ?estado=HACK" 400 -b "$J1" "$API/jefe/solicitudes?estado=HACK"
patchsol "PATCH con resueltaPorUsuarioId (asignación masiva)" 400 "$J1" "$S_CONST" "{\"estado\":\"APROBADA\",\"resueltaPorUsuarioId\":\"$U_JEFE\"}"
patchsol "PATCH RECHAZADA sin motivo" 400 "$J1" "$S_CONST" '{"estado":"RECHAZADA"}'
assert "sigue PENDIENTE y sin historial extra" "[ \"\$(q \"select s.estado||count(h.*) from solicitudes.solicitudes s join solicitudes.historial_estado_solicitud h using(solicitud_id) where s.solicitud_id='$S_CONST' group by s.estado\")\" = PENDIENTE1 ]"
patchsol "PENDIENTE → EN_REVISION" 200 "$J1" "$S_CONST" '{"estado":"EN_REVISION","notas":"Verificando inscripción vigente"}'
patchsol "EN_REVISION → APROBADA" 200 "$J1" "$S_CONST" '{"estado":"APROBADA","notas":"Constancia lista en ventanilla"}'
assert "resuelta_por = jefe de la SESIÓN" "[ \"\$(q \"select resuelta_por_usuario_id from solicitudes.solicitudes where solicitud_id='$S_CONST'\")\" = '$U_JEFE' ]"
patchsol "APROBADA → RECHAZADA (estado final)" 409 "$J1" "$S_CONST" '{"estado":"RECHAZADA","notas":"cambio de opinión del jefe"}'
assert "la BD también bloquea el cambio directo (trigger)" "q \"update solicitudes.solicitudes set notas_resolucion='alterado' where solicitud_id='$S_CONST'\" 2>&1 | grep -q 'no puede modificarse'"
patchsol "SOBRECUPO → RECHAZADA con motivo" 200 "$J1" "$S_SOBRE" '{"estado":"RECHAZADA","notas":"El grupo alcanzó la capacidad del aula"}'
assert "acentos guardados en UTF-8" "[ \"\$(q \"select notas_resolucion from solicitudes.solicitudes where solicitud_id='$S_SOBRE'\")\" = 'El grupo alcanzó la capacidad del aula' ]"

# =============================================================================
seccion "Fase 4 · Grupos, profesor titular y horarios"
send "Crear E2E-A (CS-602, 2026-B)" 201 POST "$J1" /grupos "{\"carreraMateriaId\":\"$CM_602\",\"periodoAcademicoId\":\"$PER_B\",\"claveGrupo\":\"E2E-A\",\"cupoMaximo\":30,\"numeroParciales\":3}"
GA=$(echo "$LASTFULL" | jget "['grupoId']")
send "Crear E2E-B" 201 POST "$J1" /grupos "{\"carreraMateriaId\":\"$CM_602\",\"periodoAcademicoId\":\"$PER_B\",\"claveGrupo\":\"E2E-B\",\"cupoMaximo\":30,\"numeroParciales\":3}"
GB=$(echo "$LASTFULL" | jget "['grupoId']")
send "Clave duplicada" 409 POST "$J1" /grupos "{\"carreraMateriaId\":\"$CM_602\",\"periodoAcademicoId\":\"$PER_B\",\"claveGrupo\":\"E2E-A\",\"numeroParciales\":3}"
send "Grupo en periodo CERRADO (2026-A)" 409 POST "$J1" /grupos "{\"carreraMateriaId\":\"$CM_602\",\"periodoAcademicoId\":\"$PER_A\",\"claveGrupo\":\"E2E-Z\",\"numeroParciales\":3}"
check "Detalle de E2E-A con sesión de IGE" 403 -b "$J2" "$API/jefe/grupos/$GA"
send "Aula Lab Redes 3 ocupada (Lun 07-09 por G-601A)" 409 POST "$J1" "/jefe/grupos/$GA/sesiones" '{"diaSemana":1,"horaInicio":"08:00","horaFin":"10:00","aula":"Lab Redes 3"}'
send "La misma aula en minúsculas y con espacios" 409 POST "$J1" "/jefe/grupos/$GA/sesiones" '{"diaSemana":1,"horaInicio":"07:00","horaFin":"09:00","aula":"  lab   redes 3 "}'
send "Sesión válida E2E-A Lun 07-09 Aula 301" 201 POST "$J1" "/jefe/grupos/$GA/sesiones" '{"diaSemana":1,"horaInicio":"07:00","horaFin":"09:00","aula":"Aula 301"}'
SES_A=$(echo "$LASTFULL" | jget "['sesiones'][0]['sesionGrupoId']")
send "Traslape dentro del mismo grupo" 409 POST "$J1" "/jefe/grupos/$GA/sesiones" '{"diaSemana":1,"horaInicio":"08:00","horaFin":"10:00","aula":"Aula 302"}'
send "Fuera de la ventana 07:00-22:00" 400 POST "$J1" "/jefe/grupos/$GA/sesiones" '{"diaSemana":2,"horaInicio":"06:00","horaFin":"07:30"}'
send "Aula con <script>" 400 POST "$J1" "/jefe/grupos/$GA/sesiones" '{"diaSemana":2,"horaInicio":"10:00","horaFin":"11:00","aula":"<script>alert(1)</script>"}'
send "Sesión E2E-B Mar 07-09 Aula 305" 201 POST "$J1" "/jefe/grupos/$GB/sesiones" '{"diaSemana":2,"horaInicio":"07:00","horaFin":"09:00","aula":"Aula 305"}'
send "Méndez a E2E-A: choca con su G-601A" 409 POST "$J1" "/jefe/grupos/$GA/profesor" "{\"profesorId\":\"$P_MENDEZ\"}"
send "Profesor INACTIVO (Pineda)" 409 POST "$J1" "/jefe/grupos/$GA/profesor" "{\"profesorId\":\"$P_PINEDA\"}"
send "Profesor de IGE (Salas) en grupo de ISC" 404 POST "$J1" "/jefe/grupos/$GA/profesor" "{\"profesorId\":\"$P_SALAS\"}"
send "Asignar en G-602A (periodo cerrado)" 409 POST "$J1" "/jefe/grupos/$G602/profesor" "{\"profesorId\":\"$P_ORTIZ\"}"
send "Ortiz a E2E-A" 201 POST "$J1" "/jefe/grupos/$GA/profesor" "{\"profesorId\":\"$P_ORTIZ\"}"
ASIG_A=$(echo "$LASTFULL" | jget "['profesorVigente']['asignacionId']")
assert "asignado_por = jefe de la SESIÓN" "[ \"\$(q \"select asignado_por_usuario_id from academico.asignaciones_profesor_grupo where asignacion_profesor_grupo_id='$ASIG_A'\")\" = '$U_JEFE' ]"
send "Segundo titular con uno vigente" 409 POST "$J1" "/jefe/grupos/$GA/profesor" "{\"profesorId\":\"$P_MENDEZ\"}"
send "Ortiz a E2E-B (sin choque)" 201 POST "$J1" "/jefe/grupos/$GB/profesor" "{\"profesorId\":\"$P_ORTIZ\"}"
ASIG_B=$(echo "$LASTFULL" | jget "['profesorVigente']['asignacionId']")
send "Sesión en E2E-A que choca con el horario de su titular" 409 POST "$J1" "/jefe/grupos/$GA/sesiones" '{"diaSemana":2,"horaInicio":"08:00","horaFin":"10:00","aula":"Aula 306"}'
send "Revocar la asignación de E2E-B usando la URL de E2E-A" 404 DELETE "$J1" "/jefe/grupos/$GA/profesor/$ASIG_B"
send "Revocar Ortiz de E2E-A" 200 DELETE "$J1" "/jefe/grupos/$GA/profesor/$ASIG_A"
assert "revocación con historial (fila conservada)" "[ \"\$(q \"select (revocado_en is not null)::text||revocado_por_usuario_id from academico.asignaciones_profesor_grupo where asignacion_profesor_grupo_id='$ASIG_A'\")\" = 'true$U_JEFE' ]"
send "Mover la sesión al aula ocupada (PATCH)" 409 PATCH "$J1" "/jefe/grupos/$GA/sesiones/$SES_A" '{"diaSemana":1,"horaInicio":"08:00","horaFin":"10:00","aula":"Lab Redes 3"}'
send "Editar la sesión (se traslapa consigo misma: permitido)" 200 PATCH "$J1" "/jefe/grupos/$GA/sesiones/$SES_A" '{"diaSemana":1,"horaInicio":"08:00","horaFin":"10:00","aula":"Aula 301"}'
check "No existe ruta DELETE de sesiones" 404 -X DELETE -b "$J1" -H "Origin: $ORIGIN" "$API/jefe/grupos/$GA/sesiones/$SES_A"
send "G-603A: cupo 1 con 2 inscritos" 409 PATCH "$J1" "/grupos/$G603" '{"cupoMaximo":1}'
send "G-603A: cancelar con inscritos" 409 PATCH "$J1" "/grupos/$G603" '{"estado":"CANCELADO"}'
send "E2E-A ABIERTO → PLANEADO (transición inválida)" 409 PATCH "$J1" "/grupos/$GA" '{"estado":"PLANEADO"}'
send "E2E-A ABIERTO → CERRADO" 200 PATCH "$J1" "/grupos/$GA" '{"estado":"CERRADO"}'
send "Agregar sesión a grupo CERRADO" 409 POST "$J1" "/jefe/grupos/$GA/sesiones" '{"diaSemana":5,"horaInicio":"10:00","horaFin":"11:00"}'
send "Alta de materia E2E-M1 en ISC" 201 POST "$J1" /jefe/materias '{"codigo":"e2e-m1","nombre":"Seguridad en Aplicaciones Web","creditos":5,"semestre":7}'
send "Código de materia duplicado" 409 POST "$J1" /jefe/materias '{"codigo":"E2E-M1","nombre":"Duplicada","creditos":5}'
send "Alta en la carrera IGE desde ISC (carreraId)" 403 POST "$J1" /jefe/materias "{\"codigo\":\"E2E-M2\",\"nombre\":\"Fuera de ámbito\",\"creditos\":5,\"carreraId\":\"$CAR_IGE\"}"
check "Sesión desde sitio externo (CSRF)" 403 -X POST -b "$J1" -H "Origin: https://evil.example" -H "Content-Type: application/json" -d '{"diaSemana":5,"horaInicio":"10:00","horaFin":"11:00"}' "$API/jefe/grupos/$GB/sesiones"

# =============================================================================
seccion "Fase 5 · Alumnos e inscripciones"
INS_ANTES=$(q "select count(*) from academico.inscripciones")
INS_SOF_603=$(q "select inscripcion_id from academico.inscripciones where alumno_id='$A_SOF' and grupo_id='$G603'")
INS_VAL_602=$(q "select inscripcion_id from academico.inscripciones where alumno_id='$A_VAL' and grupo_id='$G602'")
check "GET /jefe/alumnos sin sesión" 401 "$API/jefe/alumnos"
check "GET /jefe/alumnos como PROFESOR" 403 -b "$J3" "$API/jefe/alumnos"
check "Lista de alumnos (jefe ISC)" 200 -b "$J1" "$API/jefe/alumnos"; L="$LASTFULL"
assert "ISC ve a sus 3 alumnos y NO a Diego (IGE)" 'echo "$L" | grep -q 202301042 && echo "$L" | grep -q 202301088 && echo "$L" | grep -q 202201015 && ! echo "$L" | grep -q 202405077'
check "Búsqueda q=% (comodín tratado como texto)" 200 -b "$J1" "$API/jefe/alumnos?q=%25"
assert "q=% devuelve 0 resultados" "[ \"\$(echo '$LASTFULL' | jget '.__len__()')\" = 0 ]"
check "Parámetro carreraId en la URL" 400 -b "$J1" "$API/jefe/alumnos?carreraId=x"
check "Alumno de IGE pedido por jefe ISC" 404 -b "$J1" "$API/jefe/alumnos/$A_DIE"
check "Alumna de ISC pedida por jefe IGE" 404 -b "$J2" "$API/jefe/alumnos/$A_VAL"
check "Inscritos de G-501A (IGE) con sesión ISC" 403 -b "$J1" "$API/jefe/grupos/$G501/inscripciones"
send "Crear E2E-C (cupo 5)" 201 POST "$J1" /grupos "{\"carreraMateriaId\":\"$CM_602\",\"periodoAcademicoId\":\"$PER_B\",\"claveGrupo\":\"E2E-C\",\"cupoMaximo\":5,\"numeroParciales\":3}"
GC=$(echo "$LASTFULL" | jget "['grupoId']")
send "Crear E2E-D (cupo 1)" 201 POST "$J1" /grupos "{\"carreraMateriaId\":\"$CM_602\",\"periodoAcademicoId\":\"$PER_B\",\"claveGrupo\":\"E2E-D\",\"cupoMaximo\":1,\"numeroParciales\":3}"
GD=$(echo "$LASTFULL" | jget "['grupoId']")
send "E2E-C: Mar 10-12 (choca con G-603A Mar 09-11)" 201 POST "$J1" "/jefe/grupos/$GC/sesiones" '{"diaSemana":2,"horaInicio":"10:00","horaFin":"12:00","aula":"E2E Aula 1"}'
send "E2E-D: Sáb 07-09" 201 POST "$J1" "/jefe/grupos/$GD/sesiones" '{"diaSemana":6,"horaInicio":"07:00","horaFin":"09:00","aula":"E2E Aula 2"}'
send "Inscribir en grupo PLANEADO" 409 POST "$J1" "/jefe/grupos/$GC/inscripciones" "{\"alumnoId\":\"$A_SOF\"}"
send "Abrir E2E-C" 200 PATCH "$J1" "/grupos/$GC" '{"estado":"ABIERTO"}'
send "Abrir E2E-D" 200 PATCH "$J1" "/grupos/$GD" '{"estado":"ABIERTO"}'
send "Inscribir como ALUMNO" 403 POST "$J4" "/jefe/grupos/$GD/inscripciones" "{\"alumnoId\":\"$A_VAL\"}"
printf '%s' "{\"alumnoId\":\"$A_SOF\"}" > "$TMP/body.json"
check "Inscribir desde sitio externo (CSRF)" 403 -X POST -b "$J1" -H "Origin: https://evil.example" -H "Content-Type: application/json" --data-binary "@$TMP/body.json" "$API/jefe/grupos/$GD/inscripciones"
send "Campo extra carreraId" 400 POST "$J1" "/jefe/grupos/$GD/inscripciones" "{\"alumnoId\":\"$A_SOF\",\"carreraId\":\"x\"}"
send "Duplicidad: Valentina ya está inscrita en G-601A" 409 POST "$J1" "/jefe/grupos/$G601/inscripciones" "{\"alumnoId\":\"$A_VAL\"}"
send "Alumno INACTIVO (Andrés)" 409 POST "$J1" "/jefe/grupos/$GD/inscripciones" "{\"alumnoId\":\"$A_AND\"}"
send "Alumno de IGE con sesión ISC" 404 POST "$J1" "/jefe/grupos/$GD/inscripciones" "{\"alumnoId\":\"$A_DIE\"}"
send "Grupo de ISC con sesión IGE (IDOR)" 403 POST "$J2" "/jefe/grupos/$GD/inscripciones" "{\"alumnoId\":\"$A_DIE\"}"
send "Periodo CERRADO aunque el grupo siga ABIERTO (G-602A)" 409 POST "$J1" "/jefe/grupos/$G602/inscripciones" "{\"alumnoId\":\"$A_SOF\"}"
send "Choque de horario del alumno" 409 POST "$J1" "/jefe/grupos/$GC/inscripciones" "{\"alumnoId\":\"$A_SOF\"}"
send "Inscribir a Sofía en E2E-D" 201 POST "$J1" "/jefe/grupos/$GD/inscripciones" "{\"alumnoId\":\"$A_SOF\"}"
INS_D=$(echo "$LASTFULL" | jget "['inscripciones'][0]['inscripcionId']")
assert "historial INSCRITO registrado con el jefe de la sesión" "[ \"\$(q \"select estado_nuevo||':'||cambiado_por_usuario_id from academico.historial_estado_inscripcion where inscripcion_id='$INS_D'\")\" = 'INSCRITO:$U_JEFE' ]"
send "Sofía en E2E-C (misma materia en el periodo)" 409 POST "$J1" "/jefe/grupos/$GC/inscripciones" "{\"alumnoId\":\"$A_SOF\"}"
send "Valentina en E2E-D: cupo lleno (1/1)" 409 POST "$J1" "/jefe/grupos/$GD/inscripciones" "{\"alumnoId\":\"$A_VAL\"}"
send "Retirar con sesión IGE" 403 DELETE "$J2" "/jefe/grupos/$GD/inscripciones/$INS_D"
send "Retirar una inscripción de G-603A usando la URL de E2E-D" 404 DELETE "$J1" "/jefe/grupos/$GD/inscripciones/$INS_SOF_603"
send "Retirar inscripción COMPLETADA de periodo cerrado" 409 DELETE "$J1" "/jefe/grupos/$G602/inscripciones/$INS_VAL_602"
send "Cancelar E2E-D con alumna inscrita" 409 PATCH "$J1" "/grupos/$GD" '{"estado":"CANCELADO"}'
q "INSERT INTO academico.calificaciones_parciales (inscripcion_id, numero_parcial, valor_calificacion, estado, capturada_por_usuario_id, capturada_en) VALUES ('$INS_D', 1, 90, 'CAPTURADA', '$U_JEFE', now())" > /dev/null 2>&1
send "Retirar con calificación capturada" 409 DELETE "$J1" "/jefe/grupos/$GD/inscripciones/$INS_D"
q "BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM academico.calificaciones_parciales WHERE inscripcion_id='$INS_D'; COMMIT;" > /dev/null
send "Retirar a Sofía de E2E-D" 200 DELETE "$J1" "/jefe/grupos/$GD/inscripciones/$INS_D"
assert "la fila sigue existiendo como CANCELADA (no se borró)" "[ \"\$(q \"select estado||':'||(cancelado_en is not null) from academico.inscripciones where inscripcion_id='$INS_D'\")\" = 'CANCELADA:true' ]"
send "Retirar otra vez (estado final)" 409 DELETE "$J1" "/jefe/grupos/$GD/inscripciones/$INS_D"
send "Reinscribir tras el retiro (la cancelada no cuenta)" 201 POST "$J1" "/jefe/grupos/$GD/inscripciones" "{\"alumnoId\":\"$A_SOF\"}"
assert "ninguna inscripción previa se borró" "[ \"\$(q 'select count(*) from academico.inscripciones')\" = \$((INS_ANTES + 2)) ]"

# =============================================================================
seccion "Lista de grupo descargable (CSV)"
BIT() { q "select count(*) from auditoria.bitacora where codigo_accion='JEFE_LISTA_GRUPO_DESCARGA' and recurso_id='$1' and resultado='$2'"; }
assert "permiso calificaciones.leer.carrera solo para JEFE_CARRERA" "[ \"\$(q \"select string_agg(r.codigo, ',') from seguridad.roles_permisos rp join seguridad.roles r using(rol_id) join seguridad.permisos p using(permiso_id) where p.codigo='calificaciones.leer.carrera'\")\" = JEFE_CARRERA ]"
check "lista sin sesión" 401 "$API/jefe/grupos/$G601/lista"
check "lista como PROFESOR" 403 -b "$J3" "$API/jefe/grupos/$G601/lista"
check "lista como ALUMNA" 403 -b "$J4" "$API/jefe/grupos/$G601/lista"
check "lista con ID mal formado" 400 -b "$J1" "$API/jefe/grupos/abc/lista"
check "lista de grupo inexistente" 404 -b "$J1" "$API/jefe/grupos/00000000-0000-4000-8000-000000000000/lista"
check "lista con ?carreraId= (el ámbito no viene del cliente)" 400 -b "$J1" "$API/jefe/grupos/$G501/lista?carreraId=$CAR_IGE"
DEN0=$(BIT "$G501" DENEGADO)
check "lista de grupo IGE con sesión ISC (IDOR)" 403 -b "$J1" "$API/jefe/grupos/$G501/lista"
assert "el intento IDOR quedó en la bitácora como DENEGADO" "[ \"\$(BIT '$G501' DENEGADO)\" = $((DEN0 + 1)) ]"
EXI0=$(BIT "$G601" EXITO)
curl -s -D "$TMP/lista.h" -o "$TMP/lista.csv" -b "$J1" "$API/jefe/grupos/$G601/lista"
assert "jefe ISC descarga su grupo: 200" "grep -q '^HTTP/1.1 200' '$TMP/lista.h'"
assert "Content-Type text/csv" "grep -qi '^content-type: text/csv; charset=utf-8' '$TMP/lista.h'"
assert "se descarga como adjunto con nombre seguro" "grep -qi '^content-disposition: attachment; filename=\"lista_G-601A_[A-Za-z0-9_-]*\.csv\"' '$TMP/lista.h'"
assert "Cache-Control: no-store" "grep -qi '^cache-control: no-store' '$TMP/lista.h'"
assert "UTF-8 con BOM (acentos correctos en Excel)" "[ \"\$(head -c 3 '$TMP/lista.csv' | od -An -tx1 | tr -d ' ')\" = efbbbf ]"
MAT_601=$(q "select a.matricula from academico.inscripciones i join academico.alumnos a using(alumno_id) join academico.grupos g using(grupo_id) where g.clave_grupo='G-601A' and i.estado<>'CANCELADA' order by 1 limit 1")
FIN_601=$(q "select coalesce(round(c.valor_calificacion)::int::text,'') from academico.inscripciones i join academico.alumnos a using(alumno_id) left join academico.calificaciones c using(inscripcion_id) where a.matricula='$MAT_601' and i.grupo_id='$G601' and c.estado='CAPTURADA'")
TIT_601=$(q "select pe.nombre_completo from academico.asignaciones_profesor_grupo apg join academico.profesores pr using(profesor_id) join nucleo.personas pe using(persona_id) where apg.grupo_id='$G601' and apg.revocado_en is null")
assert "el CSV trae el grupo y la materia" "grep -q '\"Grupo\",\"G-601A\"' '$TMP/lista.csv' && grep -q '\"Materia\",\"CS-601 ' '$TMP/lista.csv'"
assert "el CSV trae al profesor titular de la BD ($TIT_601)" "[ -z '$TIT_601' ] && grep -q 'Sin profesor titular' '$TMP/lista.csv' || grep -q \"\\\"Profesor titular\\\",\\\"$TIT_601 \" '$TMP/lista.csv'"
assert "el CSV trae al alumno inscrito ($MAT_601) con su calificación final de la BD ($FIN_601)" "grep '\"$MAT_601\"' '$TMP/lista.csv' | grep -q '\"$FIN_601\",\"CAPTURADA\"'"
assert "el CSV no contiene alumnos de otra carrera (solo matrículas inscritas en G-601A)" "[ \"\$(grep -c '^\"[0-9]*\",\"[0-9]\\{9\\}\"' '$TMP/lista.csv')\" = \"\$(q \"select count(*) from academico.inscripciones where grupo_id='$G601'\")\" ]"
assert "la descarga quedó en la bitácora como EXITO" "[ \"\$(BIT '$G601' EXITO)\" = $((EXI0 + 1)) ]"
assert "la bitácora no guarda datos personales (solo formato y conteo)" "[ \"\$(q \"select metadatos::text from auditoria.bitacora where codigo_accion='JEFE_LISTA_GRUPO_DESCARGA' and recurso_id='$G601' order by ocurrido_en desc limit 1\")\" = \"{\\\"alumnos\\\": \$(q \"select count(*) from academico.inscripciones where grupo_id='$G601'\"), \\\"formato\\\": \\\"csv\\\"}\" ]"
check "jefe IGE descarga su propio grupo" 200 -o /dev/null -b "$J2" "$API/jefe/grupos/$G501/lista"

# =============================================================================
seccion "Transversal · Privilegios de la BD"
for t in academico.grupos academico.inscripciones academico.sesiones_grupo academico.asignaciones_profesor_grupo solicitudes.solicitudes; do
  assert "la aplicación NO tiene DELETE sobre $t" "[ \"\$(q \"select has_table_privilege('securecampus_app','$t','DELETE')\")\" = f ]"
done
# Solo sobre la fila de historial de la inscripción de prueba E2E (nunca sobre datos reales).
assert "historial de inscripciones: UPDATE bloqueado por trigger" "q \"update academico.historial_estado_inscripcion set motivo='alterado' where inscripcion_id='$INS_D'\" 2>&1 | grep -qi 'error'"
assert "el historial de prueba no se alteró" "[ \"\$(q \"select count(*) from academico.historial_estado_inscripcion where inscripcion_id='$INS_D' and motivo='alterado'\")\" = 0 ]"

# =============================================================================
seccion "FIN"
cleanup; restaurar
assert "limpieza: sin grupos, materias ni solicitudes E2E-" "[ \"\$(q \"select (select count(*) from academico.grupos where clave_grupo like 'E2E-%') + (select count(*) from academico.materias where codigo like 'E2E-%') + (select count(*) from solicitudes.solicitudes where observaciones like 'E2E-%')\")\" = 0 ]"
assert "teléfono del jefe restaurado" "[ \"\$(q \"select coalesce(quote_literal(telefono),'NULL') from nucleo.personas where correo='a.martinez@securecampus.edu'\")\" = \"$TEL_ORIGINAL\" ]"
seccion ""

echo
echo "=============================== RESUMEN ==============================="
printf '%s' "$RESUMEN"
echo "-----------------------------------------------------------------------"
echo "TOTAL: $TOTAL_OK OK · $TOTAL_FAIL fallas"
[ "$TOTAL_FAIL" -eq 0 ]
