'use strict';
const { ErrorUsuario, fechaLocal, texto, coincide } = require('../util');

function listar(db, { texto: buscar = '' } = {}) {
  let filas = db.all(`SELECT c.*,
      (SELECT COUNT(*) FROM ventas v WHERE v.cliente_id = c.id AND v.estado = 'activa') AS compras,
      (SELECT COALESCE(SUM(total),0) FROM ventas v WHERE v.cliente_id = c.id AND v.estado = 'activa') AS total_comprado,
      (SELECT MAX(fecha) FROM ventas v WHERE v.cliente_id = c.id AND v.estado = 'activa') AS ultima_compra
    FROM clientes c ORDER BY c.nombre`);
  if (buscar) filas = filas.filter((c) => coincide(buscar, c.nombre, c.documento, c.telefono, c.email));
  return filas;
}

function guardar(db, d) {
  const nombre = texto(d.nombre, 100);
  if (!nombre) throw new ErrorUsuario('Escribe el nombre del cliente.');
  const documento = texto(d.documento, 30);
  if (documento) {
    const otro = db.get('SELECT nombre FROM clientes WHERE documento = ? AND id <> ?', [documento, d.id || 0]);
    if (otro) throw new ErrorUsuario(`El documento ${documento} ya es de ${otro.nombre}.`);
  }
  const campos = [documento, nombre, texto(d.telefono, 30), texto(d.email, 80), texto(d.direccion, 150), texto(d.nota, 300)];
  let id = d.id;
  if (id) db.run('UPDATE clientes SET documento = ?, nombre = ?, telefono = ?, email = ?, direccion = ?, nota = ? WHERE id = ?', [...campos, id]);
  else id = db.run('INSERT INTO clientes (documento, nombre, telefono, email, direccion, nota, creado) VALUES (?, ?, ?, ?, ?, ?, ?)', [...campos, fechaLocal()]).id;
  return db.get('SELECT * FROM clientes WHERE id = ?', [id]);
}

function obtener(db, { id }) {
  const c = db.get('SELECT * FROM clientes WHERE id = ?', [id]);
  if (!c) throw new ErrorUsuario('Ese cliente no existe.');
  c.compras = db.all(`SELECT v.id, v.prefijo, v.numero, v.fecha, v.total, v.estado,
      (SELECT GROUP_CONCAT(descripcion || CASE WHEN talla <> '' THEN ' T.' || talla ELSE '' END, ' · ') FROM venta_items i WHERE i.venta_id = v.id) AS productos
    FROM ventas v WHERE v.cliente_id = ? ORDER BY v.fecha DESC LIMIT 200`, [id]);
  // Tallas que más compra: útil para avisarle cuando llega mercancía.
  c.tallas = db.all(`SELECT i.talla, SUM(i.cantidad) AS unidades FROM venta_items i JOIN ventas v ON v.id = i.venta_id
    WHERE v.cliente_id = ? AND v.estado = 'activa' AND i.talla <> '' GROUP BY i.talla ORDER BY unidades DESC LIMIT 5`, [id]);
  return c;
}

function borrar(db, { id }) {
  if (db.valor('SELECT COUNT(*) FROM ventas WHERE cliente_id = ?', [id])) {
    throw new ErrorUsuario('Este cliente tiene facturas; no se puede borrar.');
  }
  db.run('DELETE FROM clientes WHERE id = ?', [id]);
  return true;
}

module.exports = { listar, guardar, obtener, borrar };
