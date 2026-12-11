/* Interruptores que maneja el administrador.
   «Los almacenes pueden crear productos»: apagado por defecto. Cuando el administrador lo
   enciende, la caja vuelve a tener el formulario para agregar productos a su almacén. */
const bitacora = require('./bitacora');

const CLAVE = 'almacenes_crean_productos';
let cache = { valor: null, hasta: 0 };

async function almacenesCrean(db) {
  if (Date.now() < cache.hasta) return cache.valor;
  const { rows } = await db.query('SELECT valor FROM ajustes WHERE clave = $1', [CLAVE]);
  cache = { valor: Boolean(rows[0] && rows[0].valor === 'si'), hasta: Date.now() + 3000 };
  return cache.valor;
}

async function ponerAlmacenesCrean(db, si, usuarioId) {
  await db.query(
    `INSERT INTO ajustes (clave, valor, actualizado_en) VALUES ($1,$2,now())
     ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_en = now()`,
    [CLAVE, si ? 'si' : 'no']
  );
  cache = { valor: null, hasta: 0 };
  await bitacora.anotar(db, {
    usuarioId,
    tipo: 'permiso',
    cambios: { texto: si ? 'Permitió que los almacenes creen productos' : 'Quitó el permiso de crear productos a los almacenes' },
  });
}

module.exports = { almacenesCrean, ponerAlmacenesCrean };
