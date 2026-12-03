// Casos de prueba de .semgrep/securecampus.yml (semgrep --test).
// Este archivo NO forma parte de la aplicación: contiene ejemplos vulnerables a propósito para
// demostrar que cada regla los detecta, y ejemplos seguros que NO deben reportarse.
/* eslint-disable */
declare const db: any, query: any, res: any, client: any, alumnoId: string, carreraIds: string[];
const ALUMNO_SELECT = 'SELECT a.alumno_id FROM academico.alumnos a';

// ruleid: sc-sql-interpolacion-variable
db.query(`SELECT * FROM academico.alumnos WHERE alumno_id = '${alumnoId}'`);
// ruleid: sc-sql-interpolacion-variable
query<{ n: number }>(`SELECT count(*) FROM academico.grupos WHERE carrera_id = '${carreraIds[0]}'`, []);
// ok: sc-sql-interpolacion-variable
client.query('SELECT * FROM academico.alumnos WHERE alumno_id = $1', [alumnoId]);
// ok: sc-sql-interpolacion-variable
query(`${ALUMNO_SELECT} WHERE a.alumno_id = $1`, [alumnoId]);

// ruleid: sc-sql-delete-politica
client.query('DELETE FROM academico.inscripciones WHERE inscripcion_id = $1', [alumnoId]);
// ok: sc-sql-delete-politica
client.query("UPDATE academico.inscripciones SET estado = 'CANCELADA' WHERE inscripcion_id = $1", [alumnoId]);

// ruleid: sc-react-html-crudo
const props = { dangerouslySetInnerHTML: { __html: alumnoId } };

// ruleid: sc-almacenamiento-navegador
localStorage.setItem('token', alumnoId);
// ruleid: sc-almacenamiento-navegador
window.sessionStorage.setItem('sesion', alumnoId);

// ruleid: sc-eval
eval(alumnoId);
// ruleid: sc-eval
const f = new Function('return 1');

// ruleid: sc-cookie-sin-httponly
res.cookie('sid', alumnoId, { secure: true, sameSite: 'strict' });
// ok: sc-cookie-sin-httponly
res.cookie('sid', alumnoId, { httpOnly: true, secure: true, sameSite: 'strict' });
// ruleid: sc-cookie-sin-httponly
res.cookie('sid', alumnoId);
declare function getSessionCookieOptions(): object;
// ok: sc-cookie-sin-httponly
res.cookie('sid', alumnoId, getSessionCookieOptions());

// ruleid: sc-password-en-frontend
const cfg = { password: 'JefeSecure2026!' };
// ok: sc-password-en-frontend
const form = { password: '' };
