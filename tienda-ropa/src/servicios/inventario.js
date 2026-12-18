'use strict';
const { ErrorUsuario, fechaLocal, entero, pesos, texto, coincide, validarDia } = require('../util');

// Único camino para cambiar existencias: deja el movimiento con el saldo resultante.
function moverStock(db, { variante_id, cantidad, tipo, referencia = '', nota = '', costo = null, usuario_id = null, fecha }) {
  cantidad = entero(cantidad);
  if (!cantidad) return null;
  const v = db.get('SELECT id, stock FROM variantes WHERE id = ?', [variante_id]);
  if (!v) throw new ErrorUsuario('Una de las tallas o colores ya no existe.');
  const saldo = v.stock + cantidad;
  db.run('UPDATE variantes SET stock = ? WHERE id = ?', [saldo, variante_id]);
  db.run(`INSERT INTO movimientos (fecha, variante_id, tipo, cantidad, saldo, costo, referencia, nota, usuario_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [fecha || fechaLocal(), variante_id, tipo, cantidad, saldo, costo, referencia, nota, usuario_id]);
  return saldo;
}

const SQL_VARIANTE = `
  SELECT v.id, v.producto_id, v.talla, v.color, v.codigo, v.stock, v.imagen AS imagen_variante,
    COALESCE(v.precio, p.precio) AS precio, p.costo, p.nombre, p.referencia, p.marca, p.imagen AS imagen_producto,
    COALESCE(v.imagen, p.imagen) AS imagen, p.stock_minimo, p.categoria_id, c.nombre AS categoria
  FROM variantes v
  JOIN productos p ON p.id = v.producto_id
  LEFT JOIN categorias c ON c.id = p.categoria_id`;

function existencias(db, { texto: buscar = '', categoria_id, filtro } = {}, ctx = {}) {
  let filas = db.all(`${SQL_VARIANTE} WHERE v.activo = 1 AND p.activo = 1 ORDER BY p.nombre, v.talla, v.color`);
  if (categoria_id) filas = filas.filter((f) => f.categoria_id === Number(categoria_id));
  if (buscar) filas = filas.filter((f) => coincide(buscar, f.nombre, f.referencia, f.marca, f.talla, f.color, f.codigo, f.categoria));
  if (filtro === 'cero') filas = filas.filter((f) => f.stock === 0);
  if (filtro === 'negativo') filas = filas.filter((f) => f.stock < 0);
  if (filtro === 'bajo') {
    // Bajo: el total del producto está en o por debajo del mínimo, o la talla quedó en cero.
    const totales = {};
    for (const f of filas) totales[f.producto_id] = (totales[f.producto_id] || 0) + f.stock;
    filas = filas.filter((f) => f.stock <= 0 || (f.stock_minimo > 0 && totales[f.producto_id] <= f.stock_minimo));
  }
  const esAdmin = ctx.usuario && ctx.usuario.rol === 'admin';
  let unidades = 0; let valorCosto = 0; let valorVenta = 0;
  for (const f of filas) {
    const u = Math.max(f.stock, 0);
    unidades += f.stock;
    valorCosto += u * f.costo;
    valorVenta += u * f.precio;
    if (!esAdmin) delete f.costo;
  }
  return {
    filas,
    totales: { unidades, referencias: filas.length, valorVenta: pesos(valorVenta), ...(esAdmin ? { valorCosto: pesos(valorCosto) } : {}) },
  };
}

function lineas(items) {
  if (!Array.isArray(items) || !items.length) throw new ErrorUsuario('Agrega al menos un producto.');
  return items;
}

// Mercancía que llega (compra a proveedor, producción propia…). Si trae costo,
// el costo del producto queda en el promedio ponderado.
function entrada(db, { items, nota = '', proveedor = '' }, ctx) {
  const ref = texto(proveedor, 80);
  return db.transaccion(() => {
    let unidades = 0;
    for (const it of lineas(items)) {
      const cantidad = entero(it.cantidad);
      if (cantidad <= 0) throw new ErrorUsuario('Las cantidades que entran deben ser mayores que cero.');
      const v = db.get('SELECT v.producto_id, p.costo FROM variantes v JOIN productos p ON p.id = v.producto_id WHERE v.id = ?', [it.variante_id]);
      if (!v) throw new ErrorUsuario('Uno de los productos ya no existe.');
      const costo = it.costo === '' || it.costo == null ? null : pesos(it.costo);
      if (costo != null && costo >= 0) {
        const antes = Math.max(db.valor('SELECT COALESCE(SUM(stock),0) FROM variantes WHERE producto_id = ? AND activo = 1', [v.producto_id]), 0);
        const nuevo = antes + cantidad > 0 ? pesos((antes * v.costo + cantidad * costo) / (antes + cantidad)) : costo;
        db.run('UPDATE productos SET costo = ?, actualizado = ? WHERE id = ?', [nuevo, fechaLocal(), v.producto_id]);
      }
      moverStock(db, { variante_id: it.variante_id, cantidad, tipo: 'entrada', referencia: ref, nota: texto(nota), costo, usuario_id: ctx.usuario.id });
      unidades += cantidad;
    }
    return { unidades };
  });
}

// Conteo físico: el sistema queda con lo contado y la diferencia queda en el kardex.
function ajuste(db, { items, nota = '' }, ctx) {
  return db.transaccion(() => {
    let cambios = 0;
    for (const it of lineas(items)) {
      const v = db.get('SELECT stock FROM variantes WHERE id = ?', [it.variante_id]);
      if (!v) throw new ErrorUsuario('Uno de los productos ya no existe.');
      const contado = entero(it.contado);
      if (contado < 0) throw new ErrorUsuario('Lo contado no puede ser negativo.');
      if (contado !== v.stock) {
        moverStock(db, { variante_id: it.variante_id, cantidad: contado - v.stock, tipo: 'ajuste', nota: texto(nota) || 'Conteo físico', usuario_id: ctx.usuario.id });
        cambios++;
      }
    }
    return { cambios };
  });
}

// Mercancía que sale sin venderse: dañada, perdida, devuelta al proveedor, regalo…
function salida(db, { items, motivo = '' }, ctx) {
  motivo = texto(motivo);
  if (!motivo) throw new ErrorUsuario('Escribe el motivo de la salida.');
  return db.transaccion(() => {
    let unidades = 0;
    for (const it of lineas(items)) {
      const cantidad = entero(it.cantidad);
      if (cantidad <= 0) throw new ErrorUsuario('Las cantidades que salen deben ser mayores que cero.');
      moverStock(db, { variante_id: it.variante_id, cantidad: -cantidad, tipo: 'salida', nota: motivo, usuario_id: ctx.usuario.id });
      unidades += cantidad;
    }
    return { unidades };
  });
}

function movimientos(db, { desde, hasta, producto_id, variante_id, tipo } = {}) {
  validarDia(desde, 'inicial'); validarDia(hasta, 'final');
  const cond = ['m.fecha >= ?', 'm.fecha <= ?'];
  const params = [desde + ' 00:00:00', hasta + ' 23:59:59'];
  if (producto_id) { cond.push('v.producto_id = ?'); params.push(producto_id); }
  if (variante_id) { cond.push('m.variante_id = ?'); params.push(variante_id); }
  if (tipo) { cond.push('m.tipo = ?'); params.push(tipo); }
  return db.all(`SELECT m.*, v.talla, v.color, v.producto_id, p.nombre, p.referencia AS producto_referencia,
      COALESCE(v.imagen, p.imagen) AS imagen, u.nombre AS usuario
    FROM movimientos m
    JOIN variantes v ON v.id = m.variante_id
    JOIN productos p ON p.id = v.producto_id
    LEFT JOIN usuarios u ON u.id = m.usuario_id
    WHERE ${cond.join(' AND ')}
    ORDER BY m.fecha DESC, m.id DESC LIMIT 3000`, params);
}

module.exports = { moverStock, existencias, entrada, ajuste, salida, movimientos, SQL_VARIANTE };
