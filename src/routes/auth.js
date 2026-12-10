const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../db/pool');

const router = express.Router();

router.get('/login', (req, res) => {
  if (req.session.usuario) return res.redirect('/');
  const cambio = req.query.ok === 'clave';
  res.render('login', {
    error: null,
    aviso: cambio ? 'Listo, tu clave quedó cambiada. Entra con tu usuario y la clave nueva.' : null,
    usuarioPrevio: cambio ? String(req.query.u || '').slice(0, 60) : '',
  });
});

// Frenar a quien prueba claves: 5 intentos fallidos seguidos con un usuario lo bloquean 15
// minutos; 30 fallidos desde el mismo lugar, también.
const MAX_FALLIDOS = 5;
const MAX_POR_IP = 30;
const MINUTOS = 15;

async function bloqueado(nombre, ip) {
  const { rows } = await pool.query(
    `SELECT
       (SELECT COUNT(*)::int FROM intentos_ingreso
         WHERE usuario = $1 AND ok = false AND creado_en > now() - make_interval(mins => $3)
           AND creado_en > COALESCE((SELECT MAX(creado_en) FROM intentos_ingreso WHERE usuario = $1 AND ok), '-infinity')) AS por_usuario,
       (SELECT COUNT(*)::int FROM intentos_ingreso
         WHERE ip = $2 AND ok = false AND creado_en > now() - make_interval(mins => $3)) AS por_ip`,
    [nombre, ip, MINUTOS]
  );
  return rows[0].por_usuario >= MAX_FALLIDOS || rows[0].por_ip >= MAX_POR_IP;
}

router.post('/login', async (req, res) => {
  const { usuario, password } = req.body;
  const nombre = String(usuario || '').trim().toLowerCase().slice(0, 60);
  const ip = req.ip;
  try {
    if (await bloqueado(nombre, ip)) {
      return res.status(429).render('login', {
        error: `Demasiados intentos fallidos. Espera ${MINUTOS} minutos o usa «¿Olvidaste tu clave o tu usuario?».`,
        usuarioPrevio: nombre,
      });
    }
    const { rows } = await pool.query(
      `SELECT u.id, u.usuario, u.password_hash, u.nombre, u.rol, u.almacen_id, u.papel,
              a.nombre AS almacen_nombre
       FROM usuarios u
       LEFT JOIN almacenes a ON a.id = u.almacen_id
       WHERE u.usuario = $1 AND u.activo = true`,
      [(usuario || '').trim().toLowerCase()]
    );

    const fila = rows[0];
    const ok = fila && (await bcrypt.compare(password || '', fila.password_hash));
    await pool.query('INSERT INTO intentos_ingreso (usuario, ip, ok) VALUES ($1,$2,$3)', [nombre, ip, Boolean(ok)]);
    if (!ok) {
      if (await bloqueado(nombre, ip)) {
        await pool.query(
          `INSERT INTO bitacora (usuario_id, tipo, etiqueta, cambios) VALUES (NULL, 'ingreso_bloqueado', $1, $2)`,
          [`Usuario «${nombre}»`, JSON.stringify({ texto: `${MAX_FALLIDOS} claves equivocadas seguidas desde ${ip}. Queda bloqueado ${MINUTOS} minutos.` })]
        );
      }
      return res.status(401).render('login', { error: 'Usuario o clave incorrectos.', usuarioPrevio: String(usuario || '').trim().slice(0, 60) });
    }

    req.session.usuario = {
      id: fila.id,
      usuario: fila.usuario,
      nombre: fila.nombre,
      rol: fila.rol,
      almacenId: fila.almacen_id,
      almacenNombre: fila.almacen_nombre,
      papel: fila.papel || null, // papel propio de esta caja; si está vacío, el del almacén
    };
    res.redirect('/');
  } catch (err) {
    console.error(err);
    res.status(500).render('login', { error: 'Ocurrió un error. Intenta de nuevo.' });
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/login'));
});

module.exports = router;
