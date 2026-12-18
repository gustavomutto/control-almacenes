'use strict';
const { ErrorUsuario, fechaLocal, pesos, entero, texto, validarDia } = require('../util');

const EFECTIVO = 'efectivo';
const esEfectivo = (forma) => String(forma || '').trim().toLowerCase() === EFECTIVO;

const DENOMINACIONES = {
  billetes: [100000, 50000, 20000, 10000, 5000, 2000, 1000],
  monedas: [1000, 500, 200, 100, 50],
};

function abierta(db) {
  return db.get("SELECT * FROM cajas WHERE estado = 'abierta' ORDER BY id DESC LIMIT 1") || null;
}

function abrir(db, { base }, ctx) {
  if (abierta(db)) throw new ErrorUsuario('Ya hay una caja abierta.');
  base = pesos(base);
  if (base < 0) throw new ErrorUsuario('La base no puede ser negativa.');
  const id = db.run('INSERT INTO cajas (apertura, base, usuario_apertura) VALUES (?, ?, ?)', [fechaLocal(), base, ctx.usuario.id]).id;
  return estado(db, {}, ctx, id);
}

function resumen(db, cajaId) {
  const caja = db.get(`SELECT c.*, ua.nombre AS abrio, uc.nombre AS cerro FROM cajas c
    LEFT JOIN usuarios ua ON ua.id = c.usuario_apertura LEFT JOIN usuarios uc ON uc.id = c.usuario_cierre
    WHERE c.id = ?`, [cajaId]);
  if (!caja) throw new ErrorUsuario('Esa caja no existe.');
  const ventas = db.get(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total, COALESCE(SUM(descuento),0) AS descuentos
    FROM ventas WHERE caja_id = ? AND estado = 'activa'`, [cajaId]);
  const anuladas = db.get(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM ventas WHERE caja_id = ? AND estado = 'anulada'`, [cajaId]);
  const porForma = db.all(`SELECT p.forma, SUM(p.valor) AS valor, COUNT(DISTINCT p.venta_id) AS n
    FROM venta_pagos p JOIN ventas v ON v.id = p.venta_id
    WHERE v.caja_id = ? AND v.estado = 'activa' GROUP BY p.forma ORDER BY valor DESC`, [cajaId]);
  const devoluciones = db.all(`SELECT forma, SUM(valor) AS valor, COUNT(*) AS n FROM devoluciones WHERE caja_id = ? GROUP BY forma`, [cajaId]);
  const movimientos = db.all(`SELECT m.*, u.nombre AS usuario FROM caja_movimientos m LEFT JOIN usuarios u ON u.id = m.usuario_id
    WHERE m.caja_id = ? ORDER BY m.fecha`, [cajaId]);
  const suma = (tipo) => movimientos.filter((m) => m.tipo === tipo).reduce((s, m) => s + m.valor, 0);
  const gastos = suma('gasto');
  const ingresos = suma('ingreso');
  const retiros = suma('retiro');
  const ventasEfectivo = porForma.filter((f) => esEfectivo(f.forma)).reduce((s, f) => s + f.valor, 0);
  const devEfectivo = devoluciones.filter((d) => esEfectivo(d.forma)).reduce((s, d) => s + d.valor, 0);
  const devTotal = devoluciones.reduce((s, d) => s + d.valor, 0);
  const efectivoEsperado = pesos(caja.base + ventasEfectivo + ingresos - gastos - retiros - devEfectivo);
  let conteo = null;
  try { conteo = caja.conteo ? JSON.parse(caja.conteo) : null; } catch (_) { conteo = null; }
  return {
    caja: { ...caja, conteo },
    ventas: { n: ventas.n, total: pesos(ventas.total), descuentos: pesos(ventas.descuentos) },
    anuladas,
    porForma,
    devoluciones: { porForma: devoluciones, total: pesos(devTotal), efectivo: pesos(devEfectivo) },
    movimientos,
    gastos: pesos(gastos),
    ingresos: pesos(ingresos),
    retiros: pesos(retiros),
    ventasEfectivo: pesos(ventasEfectivo),
    ventasOtros: pesos(ventas.total - ventasEfectivo),
    netoVendido: pesos(ventas.total - devTotal),
    efectivoEsperado,
  };
}

function estado(db, _datos, _ctx, id) {
  const c = id ? { id } : abierta(db);
  return { abierta: !!c, denominaciones: DENOMINACIONES, resumen: c ? resumen(db, c.id) : null };
}

function movimiento(db, { tipo, concepto, valor }, ctx) {
  const c = abierta(db);
  if (!c) throw new ErrorUsuario('Primero abre la caja.', 'CAJA_CERRADA');
  if (!['gasto', 'ingreso', 'retiro'].includes(tipo)) throw new ErrorUsuario('Tipo de movimiento no válido.');
  concepto = texto(concepto, 120);
  if (!concepto) throw new ErrorUsuario('Escribe el concepto.');
  valor = pesos(valor);
  if (valor <= 0) throw new ErrorUsuario('El valor debe ser mayor que cero.');
  db.run('INSERT INTO caja_movimientos (caja_id, fecha, tipo, concepto, valor, usuario_id) VALUES (?, ?, ?, ?, ?, ?)',
    [c.id, fechaLocal(), tipo, concepto, valor, ctx.usuario.id]);
  return estado(db, {}, ctx);
}

function borrarMovimiento(db, { id }, ctx) {
  const m = db.get('SELECT m.*, c.estado FROM caja_movimientos m JOIN cajas c ON c.id = m.caja_id WHERE m.id = ?', [id]);
  if (!m) throw new ErrorUsuario('Ese movimiento no existe.');
  if (m.estado !== 'abierta') throw new ErrorUsuario('La caja ya se cerró; ese movimiento no se puede borrar.');
  if (ctx.usuario.rol !== 'admin' && m.usuario_id !== ctx.usuario.id) throw new ErrorUsuario('Solo quien lo anotó o un administrador puede borrarlo.');
  db.run('DELETE FROM caja_movimientos WHERE id = ?', [id]);
  return estado(db, {}, ctx);
}

function cerrar(db, { conteo = {}, nota = '' }, ctx) {
  const c = abierta(db);
  if (!c) throw new ErrorUsuario('No hay una caja abierta.');
  const limpio = {};
  let contado = 0;
  for (const tipo of ['billetes', 'monedas']) {
    for (const d of DENOMINACIONES[tipo]) {
      const n = Math.max(entero(conteo[`${tipo}_${d}`]), 0);
      if (n) { limpio[`${tipo}_${d}`] = n; contado += n * d; }
    }
  }
  const r = resumen(db, c.id);
  db.run(`UPDATE cajas SET estado = 'cerrada', cierre = ?, usuario_cierre = ?, efectivo_esperado = ?, efectivo_contado = ?,
    diferencia = ?, conteo = ?, nota = ? WHERE id = ?`,
  [fechaLocal(), ctx.usuario.id, r.efectivoEsperado, contado, contado - r.efectivoEsperado, JSON.stringify(limpio), texto(nota, 500), c.id]);
  return resumen(db, c.id);
}

function historial(db, { desde, hasta }) {
  validarDia(desde, 'inicial'); validarDia(hasta, 'final');
  const filas = db.all(`SELECT c.*, ua.nombre AS abrio, uc.nombre AS cerro,
      (SELECT COALESCE(SUM(total),0) FROM ventas v WHERE v.caja_id = c.id AND v.estado = 'activa') AS vendido,
      (SELECT COUNT(*) FROM ventas v WHERE v.caja_id = c.id AND v.estado = 'activa') AS facturas
    FROM cajas c LEFT JOIN usuarios ua ON ua.id = c.usuario_apertura LEFT JOIN usuarios uc ON uc.id = c.usuario_cierre
    WHERE c.apertura >= ? AND c.apertura <= ? ORDER BY c.id DESC`, [desde + ' 00:00:00', hasta + ' 23:59:59']);
  return filas;
}

function obtener(db, { id }) {
  return resumen(db, id);
}

module.exports = { abierta, abrir, resumen, estado, movimiento, borrarMovimiento, cerrar, historial, obtener, esEfectivo, DENOMINACIONES };
