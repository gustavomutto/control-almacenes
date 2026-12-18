'use strict';
const { ErrorUsuario, fechaLocal, pesos, entero, texto, validarDia, coincide } = require('../util');
const config = require('./config');
const caja = require('./caja');
const { moverStock } = require('./inventario');

const esAdmin = (ctx) => !!(ctx && ctx.usuario && ctx.usuario.rol === 'admin');
const numeroFactura = (v) => `${v.prefijo ? v.prefijo + '-' : ''}${v.numero}`;

function crear(db, d, ctx) {
  const cfg = config.obtenerTodo(db);
  const cajaAbierta = caja.abierta(db);
  if (!cajaAbierta) throw new ErrorUsuario('La caja está cerrada. Ábrela para poder vender.', 'CAJA_CERRADA');
  const items = Array.isArray(d.items) ? d.items : [];
  if (!items.length) throw new ErrorUsuario('La factura no tiene productos.');
  const admin = esAdmin(ctx);

  // Arma las líneas con los datos del catálogo de este momento.
  const lineas = [];
  const pedido = {};
  for (const it of items) {
    const cantidad = entero(it.cantidad);
    if (cantidad <= 0) throw new ErrorUsuario('Las cantidades deben ser mayores que cero.');
    const v = db.get(`SELECT v.*, p.nombre, p.referencia, p.precio AS precio_producto, p.costo, p.imagen AS imagen_producto, p.activo AS producto_activo
      FROM variantes v JOIN productos p ON p.id = v.producto_id WHERE v.id = ?`, [it.variante_id]);
    if (!v || !v.activo || !v.producto_activo) throw new ErrorUsuario('Uno de los productos ya no está en el catálogo.');
    const precioCatalogo = v.precio == null ? v.precio_producto : v.precio;
    let precio = it.precio == null || it.precio === '' ? precioCatalogo : pesos(it.precio);
    if (!admin && !cfg.vendedor_cambia_precio) precio = precioCatalogo;
    if (precio < 0) throw new ErrorUsuario('El precio no puede ser negativo.');
    let descuento = pesos(it.descuento);
    if (!admin && !cfg.vendedor_descuento) descuento = 0;
    if (descuento < 0 || descuento > precio * cantidad) throw new ErrorUsuario(`El descuento de «${v.nombre}» no es válido.`);
    lineas.push({
      variante_id: v.id, producto_id: v.producto_id, descripcion: v.nombre, referencia: v.referencia || '',
      talla: v.talla, color: v.color, imagen: v.imagen || v.imagen_producto || null,
      cantidad, precio, descuento, total: pesos(precio * cantidad - descuento), costo: v.costo,
    });
    pedido[v.id] = (pedido[v.id] || { cantidad: 0, stock: v.stock, nombre: `${v.nombre} ${[v.talla, v.color].filter(Boolean).join(' ')}` });
    pedido[v.id].cantidad += cantidad;
  }
  if (!cfg.vender_sin_stock) {
    const faltan = Object.values(pedido).filter((p) => p.cantidad > p.stock);
    if (faltan.length) {
      throw new ErrorUsuario('No hay suficientes unidades de: ' + faltan.map((f) => `${f.nombre.trim()} (hay ${f.stock})`).join(', ') + '.');
    }
  }

  const subtotal = lineas.reduce((s, l) => s + l.total, 0);
  let descuento = pesos(d.descuento);
  if (!admin && !cfg.vendedor_descuento) descuento = 0;
  if (descuento < 0 || descuento > subtotal) throw new ErrorUsuario('El descuento general no es válido.');
  const neto = subtotal - descuento;
  const tasa = cfg.iva_porcentaje / 100;
  let base; let iva; let total;
  if (cfg.iva_incluido) {
    total = neto; base = pesos(total / (1 + tasa)); iva = total - base;
  } else {
    base = neto; iva = pesos(neto * tasa); total = neto + iva;
  }

  // Pagos: la suma puede pasarse del total solo con efectivo (eso es el cambio).
  const pagos = (Array.isArray(d.pagos) ? d.pagos : [])
    .map((p) => ({ forma: texto(p.forma, 40), valor: pesos(p.valor) }))
    .filter((p) => p.forma && p.valor > 0);
  const recibido = pagos.reduce((s, p) => s + p.valor, 0);
  if (recibido < total) throw new ErrorUsuario(`Falta por pagar $ ${(total - recibido).toLocaleString('es-CO')}.`);
  const efectivo = pagos.filter((p) => caja.esEfectivo(p.forma)).reduce((s, p) => s + p.valor, 0);
  const cambio = recibido - total;
  if (cambio > efectivo) throw new ErrorUsuario('Los pagos con tarjeta o transferencia suman más que el total de la factura.');
  // Se guarda lo que de verdad queda en caja: el efectivo menos el cambio.
  const pagosNetos = [];
  let porDescontar = cambio;
  for (const p of pagos) {
    if (caja.esEfectivo(p.forma) && porDescontar > 0) {
      const quita = Math.min(porDescontar, p.valor);
      porDescontar -= quita;
      if (p.valor - quita > 0) pagosNetos.push({ forma: p.forma, valor: p.valor - quita });
    } else pagosNetos.push(p);
  }

  return db.transaccion(() => {
    // Cliente
    let cliente_id = entero(d.cliente_id) || null;
    let cli = { nombre: '', documento: '', telefono: '' };
    if (cliente_id) {
      const c = db.get('SELECT * FROM clientes WHERE id = ?', [cliente_id]);
      if (!c) throw new ErrorUsuario('Ese cliente ya no existe.');
      cli = { nombre: c.nombre, documento: c.documento, telefono: c.telefono };
    } else if (d.cliente && texto(d.cliente.nombre)) {
      cli = { nombre: texto(d.cliente.nombre, 100), documento: texto(d.cliente.documento, 30), telefono: texto(d.cliente.telefono, 30) };
      if (d.cliente.guardar) {
        cliente_id = db.run('INSERT INTO clientes (documento, nombre, telefono, creado) VALUES (?, ?, ?, ?)',
          [cli.documento, cli.nombre, cli.telefono, fechaLocal()]).id;
      }
    }

    let numero = cfg.factura_consecutivo;
    const maximo = db.valor('SELECT MAX(numero) FROM ventas') || 0;
    if (numero <= maximo) numero = maximo + 1;
    const fecha = fechaLocal();
    const costoTotal = pesos(lineas.reduce((s, l) => s + l.costo * l.cantidad, 0));
    const ventaId = db.run(`INSERT INTO ventas (numero, prefijo, fecha, caja_id, usuario_id, cliente_id, cliente_nombre, cliente_documento,
        cliente_telefono, subtotal, descuento, base_iva, iva, total, costo_total, recibido, cambio, nota)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [numero, cfg.factura_prefijo || '', fecha, cajaAbierta.id, ctx.usuario.id, cliente_id, cli.nombre, cli.documento, cli.telefono,
      subtotal, descuento, base, iva, total, costoTotal, recibido, cambio, texto(d.nota, 300)]).id;
    const ref = numeroFactura({ prefijo: cfg.factura_prefijo, numero });
    for (const l of lineas) {
      db.run(`INSERT INTO venta_items (venta_id, variante_id, producto_id, descripcion, referencia, talla, color, imagen, cantidad, precio, descuento, total, costo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [ventaId, l.variante_id, l.producto_id, l.descripcion, l.referencia, l.talla, l.color, l.imagen, l.cantidad, l.precio, l.descuento, l.total, l.costo]);
      moverStock(db, { variante_id: l.variante_id, cantidad: -l.cantidad, tipo: 'venta', referencia: ref, usuario_id: ctx.usuario.id, fecha });
    }
    for (const p of pagosNetos) db.run('INSERT INTO venta_pagos (venta_id, forma, valor) VALUES (?, ?, ?)', [ventaId, p.forma, p.valor]);
    db.run("UPDATE config SET valor = ? WHERE clave = 'factura_consecutivo'", [String(numero + 1)]);
    return obtener(db, { id: ventaId }, ctx);
  });
}

function obtener(db, { id }, ctx) {
  const v = db.get(`SELECT v.*, u.nombre AS vendedor, ua.nombre AS anulada_por_nombre FROM ventas v
    LEFT JOIN usuarios u ON u.id = v.usuario_id LEFT JOIN usuarios ua ON ua.id = v.anulada_por WHERE v.id = ?`, [id]);
  if (!v) throw new ErrorUsuario('Esa factura no existe.');
  v.items = db.all('SELECT * FROM venta_items WHERE venta_id = ? ORDER BY id', [id]);
  v.pagos = db.all('SELECT forma, valor FROM venta_pagos WHERE venta_id = ? ORDER BY id', [id]);
  v.devoluciones = db.all(`SELECT d.*, u.nombre AS usuario FROM devoluciones d LEFT JOIN usuarios u ON u.id = d.usuario_id
    WHERE d.venta_id = ? ORDER BY d.id`, [id]);
  for (const dev of v.devoluciones) {
    dev.items = db.all(`SELECT di.cantidad, di.valor, i.descripcion, i.talla, i.color FROM devolucion_items di
      JOIN venta_items i ON i.id = di.venta_item_id WHERE di.devolucion_id = ?`, [dev.id]);
  }
  v.numero_texto = numeroFactura(v);
  const c = caja.abierta(db);
  v.en_caja_abierta = !!(c && c.id === v.caja_id);
  if (!esAdmin(ctx)) {
    delete v.costo_total;
    for (const i of v.items) delete i.costo;
    for (const dev of v.devoluciones) delete dev.costo;
  }
  return v;
}

function listar(db, { desde, hasta, texto: buscar = '', forma = '', estado = '' } = {}, ctx) {
  let filas;
  const numeroBuscado = /^\s*[a-z]*-?\s*(\d+)\s*$/i.exec(buscar || '');
  if (buscar && numeroBuscado) {
    // Un número busca esa factura en todas las fechas.
    filas = db.all(`SELECT v.*, u.nombre AS vendedor FROM ventas v LEFT JOIN usuarios u ON u.id = v.usuario_id
      WHERE v.numero = ? ORDER BY v.id DESC`, [entero(numeroBuscado[1])]);
  } else {
    validarDia(desde, 'inicial'); validarDia(hasta, 'final');
    filas = db.all(`SELECT v.*, u.nombre AS vendedor FROM ventas v LEFT JOIN usuarios u ON u.id = v.usuario_id
      WHERE v.fecha >= ? AND v.fecha <= ? ORDER BY v.fecha DESC, v.id DESC`, [desde + ' 00:00:00', hasta + ' 23:59:59']);
  }
  const ids = filas.map((f) => f.id);
  const pagos = ids.length ? db.all(`SELECT venta_id, forma, valor FROM venta_pagos WHERE venta_id IN (${ids.map(() => '?').join(',')})`, ids) : [];
  const items = ids.length ? db.all(`SELECT venta_id, SUM(cantidad) AS unidades, SUM(devuelto) AS devueltas,
      (SELECT imagen FROM venta_items x WHERE x.venta_id = i.venta_id AND x.imagen IS NOT NULL ORDER BY x.id LIMIT 1) AS imagen,
      GROUP_CONCAT(descripcion, ' · ') AS productos
    FROM venta_items i WHERE venta_id IN (${ids.map(() => '?').join(',')}) GROUP BY venta_id`, ids) : [];
  const devs = ids.length ? db.all(`SELECT venta_id, SUM(valor) AS valor FROM devoluciones WHERE venta_id IN (${ids.map(() => '?').join(',')}) GROUP BY venta_id`, ids) : [];
  const porVenta = (lista) => Object.fromEntries(lista.map((x) => [x.venta_id, x]));
  const itemsPor = porVenta(items);
  const devPor = porVenta(devs);
  const pagosPor = {};
  for (const p of pagos) (pagosPor[p.venta_id] = pagosPor[p.venta_id] || []).push(p);

  let lista = filas.map((f) => ({
    id: f.id, numero: f.numero, numero_texto: numeroFactura(f), fecha: f.fecha, cliente: f.cliente_nombre, documento: f.cliente_documento,
    vendedor: f.vendedor || '', total: f.total, descuento: f.descuento, estado: f.estado,
    pagos: pagosPor[f.id] || [], unidades: (itemsPor[f.id] || {}).unidades || 0, devueltas: (itemsPor[f.id] || {}).devueltas || 0,
    productos: (itemsPor[f.id] || {}).productos || '', imagen: (itemsPor[f.id] || {}).imagen || '',
    devuelto: (devPor[f.id] || {}).valor || 0,
    ...(esAdmin(ctx) ? { costo_total: f.costo_total } : {}),
  }));
  if (buscar && !numeroBuscado) lista = lista.filter((v) => coincide(buscar, v.cliente, v.documento, v.productos, v.vendedor, v.numero_texto));
  if (forma) lista = lista.filter((v) => v.pagos.some((p) => p.forma === forma));
  if (estado) lista = lista.filter((v) => v.estado === estado);

  const activas = lista.filter((v) => v.estado === 'activa');
  const porForma = {};
  for (const v of activas) for (const p of v.pagos) porForma[p.forma] = (porForma[p.forma] || 0) + p.valor;
  const totales = {
    facturas: activas.length,
    anuladas: lista.length - activas.length,
    total: activas.reduce((s, v) => s + v.total, 0),
    unidades: activas.reduce((s, v) => s + v.unidades - v.devueltas, 0),
    devuelto: activas.reduce((s, v) => s + v.devuelto, 0),
    porForma,
  };
  totales.neto = totales.total - totales.devuelto;
  totales.promedio = activas.length ? pesos(totales.total / activas.length) : 0;
  if (esAdmin(ctx)) {
    totales.costo = activas.reduce((s, v) => s + (v.costo_total || 0), 0);
  }
  return { ventas: lista, totales };
}

// Anular devuelve las prendas al inventario y saca la venta de la caja y los reportes.
function anular(db, { id, motivo }, ctx) {
  motivo = texto(motivo, 200);
  if (!motivo) throw new ErrorUsuario('Escribe el motivo de la anulación.');
  const v = db.get('SELECT * FROM ventas WHERE id = ?', [id]);
  if (!v) throw new ErrorUsuario('Esa factura no existe.');
  if (v.estado === 'anulada') throw new ErrorUsuario('Esa factura ya estaba anulada.');
  const c = caja.abierta(db);
  if (!esAdmin(ctx) && !(c && c.id === v.caja_id)) {
    throw new ErrorUsuario('Solo un administrador puede anular facturas de una caja ya cerrada.');
  }
  if (db.valor('SELECT COUNT(*) FROM devoluciones WHERE venta_id = ?', [id])) {
    throw new ErrorUsuario('Esta factura ya tiene devoluciones; para lo que queda, haz otra devolución.');
  }
  db.transaccion(() => {
    db.run("UPDATE ventas SET estado = 'anulada', anulada_fecha = ?, anulada_motivo = ?, anulada_por = ? WHERE id = ?",
      [fechaLocal(), motivo, ctx.usuario.id, id]);
    const ref = numeroFactura(v);
    for (const i of db.all('SELECT * FROM venta_items WHERE venta_id = ?', [id])) {
      if (i.variante_id && db.valor('SELECT 1 FROM variantes WHERE id = ?', [i.variante_id])) {
        moverStock(db, { variante_id: i.variante_id, cantidad: i.cantidad - i.devuelto, tipo: 'anulación', referencia: ref, nota: motivo, usuario_id: ctx.usuario.id });
      }
    }
  });
  return obtener(db, { id }, ctx);
}

// Devolución de algunas prendas: vuelven al inventario y se le reembolsa al cliente.
function devolver(db, { venta_id, items, forma, motivo }, ctx) {
  const c = caja.abierta(db);
  if (!c) throw new ErrorUsuario('Abre la caja para registrar la devolución.', 'CAJA_CERRADA');
  const v = db.get('SELECT * FROM ventas WHERE id = ?', [venta_id]);
  if (!v) throw new ErrorUsuario('Esa factura no existe.');
  if (v.estado !== 'activa') throw new ErrorUsuario('La factura está anulada.');
  forma = texto(forma, 40) || 'Efectivo';
  motivo = texto(motivo, 200);
  const pedidas = (Array.isArray(items) ? items : []).map((x) => ({ id: entero(x.venta_item_id), cantidad: entero(x.cantidad) })).filter((x) => x.cantidad > 0);
  if (!pedidas.length) throw new ErrorUsuario('Escoge qué prendas devuelven y cuántas.');
  // El descuento general y el IVA se reparten en proporción a cada línea.
  const factor = v.subtotal > 0 ? v.total / v.subtotal : 0;
  return db.transaccion(() => {
    const devId = db.run('INSERT INTO devoluciones (venta_id, fecha, caja_id, usuario_id, forma, valor, costo, motivo) VALUES (?, ?, ?, ?, ?, 0, 0, ?)',
      [venta_id, fechaLocal(), c.id, ctx.usuario.id, forma, motivo]).id;
    let valor = 0; let costo = 0;
    const ref = numeroFactura(v);
    for (const p of pedidas) {
      const i = db.get('SELECT * FROM venta_items WHERE id = ? AND venta_id = ?', [p.id, venta_id]);
      if (!i) throw new ErrorUsuario('Una de las líneas no es de esta factura.');
      if (p.cantidad > i.cantidad - i.devuelto) throw new ErrorUsuario(`De «${i.descripcion}» solo se pueden devolver ${i.cantidad - i.devuelto}.`);
      const val = pesos((i.total / i.cantidad) * p.cantidad * factor);
      valor += val; costo += i.costo * p.cantidad;
      db.run('INSERT INTO devolucion_items (devolucion_id, venta_item_id, cantidad, valor) VALUES (?, ?, ?, ?)', [devId, i.id, p.cantidad, val]);
      db.run('UPDATE venta_items SET devuelto = devuelto + ? WHERE id = ?', [p.cantidad, i.id]);
      if (i.variante_id && db.valor('SELECT 1 FROM variantes WHERE id = ?', [i.variante_id])) {
        moverStock(db, { variante_id: i.variante_id, cantidad: p.cantidad, tipo: 'devolución', referencia: ref, nota: motivo, usuario_id: ctx.usuario.id });
      }
    }
    db.run('UPDATE devoluciones SET valor = ?, costo = ? WHERE id = ?', [valor, pesos(costo), devId]);
    return obtener(db, { id: venta_id }, ctx);
  });
}

module.exports = { crear, obtener, listar, anular, devolver, numeroFactura };
