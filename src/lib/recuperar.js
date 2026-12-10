/* Recuperar la clave (o el usuario) con aprobación del administrador.
   1. Desde el login, la persona escribe su usuario (o el nombre de su almacén) y cómo
      contactarla. Se crea una solicitud y al administrador le llega un correo.
   2. El administrador abre el correo, revisa y aprueba (o rechaza). Al aprobar se crea un
      link de un solo uso que dura 24 horas; se ve en pantalla y también le llega por correo,
      para que se lo pase a la persona (por WhatsApp, por ejemplo).
   3. Con el link, la persona ve cuál es su usuario y pone una clave nueva. */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const correo = require('./correo');

const CLAVE_MINIMA = 6;
const HORAS_LINK = 24;
const HORAS_SOLICITUD = 72; // después de esto el correo de aprobar ya no sirve
const POR_IP_HORA = 5;

const nuevoToken = () => crypto.randomBytes(32).toString('base64url');
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const tokenValido = (t) => /^[A-Za-z0-9_-]{40,60}$/.test(String(t || ''));

// La dirección de los links sale de la configuración y no de la petición, para que nadie
// pueda hacer que el correo apunte a otra página cambiando el encabezado Host.
function urlBase(req) {
  if (process.env.URL_PUBLICA) return process.env.URL_PUBLICA.replace(/\/+$/, '');
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN;
  return `${req.protocol}://${req.get('host')}`;
}

const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// A quién se refiere lo que escribió: su usuario exacto o, si escribió el nombre del
// almacén y ese almacén tiene una sola caja, esa caja. Si no se sabe, el administrador
// escoge al aprobar.
async function identificar(pool, escrito) {
  const texto = String(escrito || '').trim().toLowerCase();
  if (!texto) return null;
  const { rows } = await pool.query('SELECT id FROM usuarios WHERE usuario = $1 AND activo = true', [texto]);
  if (rows.length) return rows[0].id;
  const { rows: almacenes } = await pool.query('SELECT id, nombre FROM almacenes WHERE activo = true');
  const alm = almacenes.filter((a) => sinTildes(a.nombre) === sinTildes(escrito));
  if (alm.length !== 1) return null;
  const { rows: cajas } = await pool.query("SELECT id FROM usuarios WHERE almacen_id = $1 AND rol = 'almacen' AND activo = true", [alm[0].id]);
  return cajas.length === 1 ? cajas[0].id : null;
}

const SELECT = `SELECT r.*, u.usuario, u.nombre, u.rol, a.nombre AS almacen,
                       (r.creado_en < now() - interval '${HORAS_SOLICITUD} hours') AS vencida_solicitud,
                       (r.link_vence IS NOT NULL AND r.link_vence < now()) AS vencido_link
                  FROM recuperaciones r
                  LEFT JOIN usuarios u ON u.id = r.usuario_id
                  LEFT JOIN almacenes a ON a.id = u.almacen_id`;

async function crearSolicitud(pool, { escrito, contacto, ip, base }) {
  escrito = String(escrito || '').trim().slice(0, 80);
  contacto = String(contacto || '').trim().slice(0, 120);
  if (!escrito) return { error: 'Escribe tu usuario o el nombre de tu almacén.' };
  if (!contacto) return { error: 'Escribe tu nombre y un celular, para que te puedan pasar el link.' };

  const { rows: recientes } = await pool.query(
    "SELECT COUNT(*)::int AS n FROM recuperaciones WHERE ip = $1 AND creado_en > now() - interval '1 hour'",
    [ip]
  );
  if (recientes[0].n >= POR_IP_HORA) return { error: 'Ya se enviaron varias solicitudes desde aquí. Espera un rato y vuelve a intentar.' };

  const usuarioId = await identificar(pool, escrito);
  // Si la misma persona ya pidió hace poco, no se le vuelve a escribir al administrador.
  if (usuarioId) {
    const { rows: previa } = await pool.query(
      "SELECT 1 FROM recuperaciones WHERE usuario_id = $1 AND estado = 'pendiente' AND creado_en > now() - interval '15 minutes'",
      [usuarioId]
    );
    if (previa.length) return { ok: true, repetida: true };
  }

  const token = nuevoToken();
  const { rows } = await pool.query(
    `INSERT INTO recuperaciones (usuario_id, escrito, contacto, aprobar_hash, ip)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [usuarioId, escrito, contacto, hash(token), ip]
  );
  const s = (await pool.query(`${SELECT} WHERE r.id = $1`, [rows[0].id])).rows[0];

  const quien = s.usuario_id
    ? `<b>${correo.esc(s.nombre)}</b> (usuario <b>${correo.esc(s.usuario)}</b>${s.almacen ? ', ' + correo.esc(s.almacen) : ''})`
    : `alguien que escribió <b>${correo.esc(escrito)}</b> (no se encontró ese usuario; al aprobar escoges cuál es)`;
  const r = await correo.enviar({
    para: correo.CORREO_ADMIN,
    asunto: `Solicitud de clave: ${s.usuario || escrito}`,
    html: correo.plantilla({
      titulo: 'Alguien olvidó su clave',
      parrafos: [
        `Pidió recuperar el acceso ${quien}.`,
        `Contacto que dejó: <b>${correo.esc(contacto)}</b>`,
        'Si fue esa persona, apruébalo y te llegará el link para que ella ponga su clave nueva.',
      ],
      boton: { texto: 'Revisar y aprobar', url: `${base}/recuperar/aprobar/${token}` },
      pie: `Si no reconoces esta solicitud, recházala o no hagas nada: sin tu aprobación no pasa nada. Este enlace sirve por ${HORAS_SOLICITUD} horas.`,
    }),
    texto: `Pidió recuperar el acceso: ${s.usuario || escrito}. Contacto: ${contacto}. Para aprobar: ${base}/recuperar/aprobar/${token}`,
  });
  if (r.enviado) await pool.query('UPDATE recuperaciones SET correo_enviado = true WHERE id = $1', [s.id]);
  return { ok: true, id: s.id, correoEnviado: r.enviado };
}

async function porTokenAprobar(pool, token) {
  if (!tokenValido(token)) return null;
  const { rows } = await pool.query(`${SELECT} WHERE r.aprobar_hash = $1`, [hash(token)]);
  return rows[0] || null;
}

async function porId(pool, id) {
  const { rows } = await pool.query(`${SELECT} WHERE r.id = $1`, [Number(id) || 0]);
  return rows[0] || null;
}

async function usuariosParaEscoger(pool) {
  const { rows } = await pool.query(
    `SELECT u.id, u.usuario, u.nombre, u.rol, a.nombre AS almacen
       FROM usuarios u LEFT JOIN almacenes a ON a.id = u.almacen_id
      WHERE u.activo = true ORDER BY a.nombre NULLS FIRST, u.usuario`
  );
  return rows;
}

// Aprueba y devuelve el link. Solo una solicitud pendiente y vigente se puede aprobar.
async function aprobar(pool, { id, usuarioId, decididoPor, base, porCorreo }) {
  const s = await porId(pool, id);
  if (!s) return { error: 'Esa solicitud no existe.' };
  if (s.estado !== 'pendiente') return { error: 'Esa solicitud ya se había decidido.' };
  if (porCorreo && s.vencida_solicitud) return { error: 'Este enlace ya venció. Apruébala desde «Almacenes y usuarios».' };
  const elegido = Number(s.usuario_id || usuarioId) || null;
  if (!elegido) return { error: 'Escoge de quién es la cuenta.' };
  const { rows: u } = await pool.query('SELECT id, usuario, nombre FROM usuarios WHERE id = $1 AND activo = true', [elegido]);
  if (!u.length) return { error: 'Ese usuario no existe o está desactivado.' };

  const token = nuevoToken();
  const { rowCount } = await pool.query(
    `UPDATE recuperaciones
        SET estado = 'aprobada', usuario_id = $2, clave_hash = $3, decidido_en = now(), decidido_por = $4,
            link_vence = now() + interval '${HORAS_LINK} hours'
      WHERE id = $1 AND estado = 'pendiente'`,
    [s.id, elegido, hash(token), decididoPor || null]
  );
  if (!rowCount) return { error: 'Esa solicitud ya se había decidido.' };
  const link = `${base}/recuperar/clave/${token}`;
  await correo.enviar({
    para: correo.CORREO_ADMIN,
    asunto: `Link para ${u[0].usuario}: nueva clave`,
    html: correo.plantilla({
      titulo: `Link de ${u[0].nombre}`,
      parrafos: [
        `Aprobaste la solicitud de <b>${correo.esc(u[0].nombre)}</b> (usuario <b>${correo.esc(u[0].usuario)}</b>).`,
        `Pásale este link${s.contacto ? ' a <b>' + correo.esc(s.contacto) + '</b>' : ''}. Con él verá su usuario y pondrá su clave nueva.`,
      ],
      boton: { texto: 'Link para la clave nueva', url: link },
      pie: `Sirve una sola vez y vence en ${HORAS_LINK} horas.`,
    }),
    texto: `Link para que ${u[0].nombre} (${u[0].usuario}) ponga su clave nueva: ${link} (vence en ${HORAS_LINK} horas)`,
  });
  return { ok: true, link, usuario: u[0], contacto: s.contacto };
}

async function rechazar(pool, { id, decididoPor }) {
  const { rowCount } = await pool.query(
    "UPDATE recuperaciones SET estado = 'rechazada', decidido_en = now(), decidido_por = $2 WHERE id = $1 AND estado = 'pendiente'",
    [Number(id) || 0, decididoPor || null]
  );
  return rowCount ? { ok: true } : { error: 'Esa solicitud ya se había decidido.' };
}

async function porTokenClave(pool, token) {
  if (!tokenValido(token)) return null;
  const { rows } = await pool.query(`${SELECT} WHERE r.clave_hash = $1`, [hash(token)]);
  const s = rows[0];
  if (!s || s.estado !== 'aprobada' || s.vencido_link) return null;
  return s;
}

async function cambiarClave(pool, { token, clave, repetir }) {
  const s = await porTokenClave(pool, token);
  if (!s) return { error: 'vencido' };
  clave = String(clave || '');
  if (clave.length < CLAVE_MINIMA) return { error: `La clave debe tener al menos ${CLAVE_MINIMA} caracteres.`, s };
  if (clave !== String(repetir || '')) return { error: 'Las dos claves no son iguales.', s };
  const nueva = await bcrypt.hash(clave, 10);
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const { rowCount } = await cliente.query(
      "UPDATE recuperaciones SET estado = 'usada', usado_en = now() WHERE id = $1 AND estado = 'aprobada'",
      [s.id]
    );
    if (!rowCount) {
      await cliente.query('ROLLBACK');
      return { error: 'vencido' };
    }
    await cliente.query('UPDATE usuarios SET password_hash = $1 WHERE id = $2', [nueva, s.usuario_id]);
    // Las demás solicitudes de esa persona quedan sin efecto…
    await cliente.query(
      "UPDATE recuperaciones SET estado = 'rechazada', decidido_en = COALESCE(decidido_en, now()) WHERE usuario_id = $1 AND id <> $2 AND estado IN ('pendiente','aprobada')",
      [s.usuario_id, s.id]
    );
    await cliente.query('COMMIT');
  } catch (err) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    cliente.release();
  }
  // …y se cierran las sesiones abiertas con la clave vieja.
  await pool
    .query("DELETE FROM session WHERE (sess::jsonb -> 'usuario' ->> 'id') = $1", [String(s.usuario_id)])
    .catch((err) => console.error('No se pudieron cerrar las sesiones viejas:', err.message));
  return { ok: true, usuario: s.usuario };
}

async function listar(pool) {
  const { rows } = await pool.query(
    `${SELECT} WHERE r.estado = 'pendiente' OR r.creado_en > now() - interval '30 days'
      ORDER BY (r.estado = 'pendiente') DESC, r.creado_en DESC LIMIT 200`
  );
  return rows;
}

async function contarPendientes(pool) {
  const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM recuperaciones WHERE estado = 'pendiente'");
  return rows[0].n;
}

module.exports = {
  CLAVE_MINIMA,
  HORAS_LINK,
  urlBase,
  identificar,
  crearSolicitud,
  porTokenAprobar,
  porId,
  usuariosParaEscoger,
  aprobar,
  rechazar,
  porTokenClave,
  cambiarClave,
  listar,
  contarPendientes,
};
