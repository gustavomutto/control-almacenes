'use strict';
const { pesos, validarDia } = require('../util');

// Resumen de ventas y ganancia entre dos fechas. La ganancia se calcula sin IVA
// (el IVA no es de la tienda) y descontando las devoluciones.
function resumen(db, { desde, hasta }) {
  validarDia(desde, 'inicial'); validarDia(hasta, 'final');
  const rango = [desde + ' 00:00:00', hasta + ' 23:59:59'];
  const enRango = 'v.fecha >= ? AND v.fecha <= ?';

  const v = db.get(`SELECT COUNT(*) AS facturas, COALESCE(SUM(total),0) AS total, COALESCE(SUM(base_iva),0) AS base,
      COALESCE(SUM(iva),0) AS iva, COALESCE(SUM(costo_total),0) AS costo, COALESCE(SUM(descuento),0) AS descuento_general,
      (SELECT COALESCE(SUM(i.descuento),0) FROM venta_items i JOIN ventas v2 ON v2.id = i.venta_id
        WHERE v2.estado = 'activa' AND v2.fecha >= ? AND v2.fecha <= ?) AS descuento_lineas,
      (SELECT COALESCE(SUM(i.cantidad),0) FROM venta_items i JOIN ventas v2 ON v2.id = i.venta_id
        WHERE v2.estado = 'activa' AND v2.fecha >= ? AND v2.fecha <= ?) AS unidades
    FROM ventas v WHERE v.estado = 'activa' AND ${enRango}`, [...rango, ...rango, ...rango]);
  const anuladas = db.get(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM ventas v WHERE v.estado = 'anulada' AND ${enRango}`, rango);
  const d = db.get(`SELECT COUNT(*) AS n, COALESCE(SUM(d.valor),0) AS valor, COALESCE(SUM(d.costo),0) AS costo,
      COALESCE(SUM(CASE WHEN v.total > 0 THEN d.valor * v.base_iva / v.total ELSE 0 END),0) AS base,
      (SELECT COALESCE(SUM(di.cantidad),0) FROM devolucion_items di JOIN devoluciones d2 ON d2.id = di.devolucion_id
        WHERE d2.fecha >= ? AND d2.fecha <= ?) AS unidades
    FROM devoluciones d JOIN ventas v ON v.id = d.venta_id WHERE d.fecha >= ? AND d.fecha <= ?`, [...rango, ...rango]);
  const gastos = db.all(`SELECT m.concepto, SUM(m.valor) AS valor, COUNT(*) AS n FROM caja_movimientos m
    WHERE m.tipo = 'gasto' AND m.fecha >= ? AND m.fecha <= ? GROUP BY m.concepto ORDER BY valor DESC`, rango);
  const totalGastos = gastos.reduce((s, g) => s + g.valor, 0);

  const ventasNetas = v.total - d.valor;
  const baseNeta = v.base - d.base;
  const costoNeto = v.costo - d.costo;
  const ganancia = baseNeta - costoNeto;

  const porDia = db.all(`SELECT substr(v.fecha,1,10) AS dia, COUNT(*) AS facturas, SUM(v.total) AS total, SUM(v.costo_total) AS costo,
      SUM(v.base_iva) AS base
    FROM ventas v WHERE v.estado = 'activa' AND ${enRango} GROUP BY dia ORDER BY dia`, rango);
  const devPorDia = db.all(`SELECT substr(d.fecha,1,10) AS dia, SUM(d.valor) AS valor FROM devoluciones d WHERE d.fecha >= ? AND d.fecha <= ? GROUP BY dia`, rango);
  const devDia = Object.fromEntries(devPorDia.map((x) => [x.dia, x.valor]));
  // Todos los días del rango, también los que no tuvieron ventas.
  const dias = [];
  const porDiaMapa = Object.fromEntries(porDia.map((x) => [x.dia, x]));
  const ini = new Date(desde + 'T12:00:00');
  const fin = new Date(hasta + 'T12:00:00');
  for (let f = new Date(ini), n = 0; f <= fin && n < 400; f.setDate(f.getDate() + 1), n++) {
    const dia = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
    const x = porDiaMapa[dia] || { facturas: 0, total: 0 };
    dias.push({ dia, facturas: x.facturas, total: pesos((x.total || 0) - (devDia[dia] || 0)) });
  }

  const porForma = db.all(`SELECT p.forma, SUM(p.valor) AS valor, COUNT(DISTINCT p.venta_id) AS facturas FROM venta_pagos p
    JOIN ventas v ON v.id = p.venta_id WHERE v.estado = 'activa' AND ${enRango} GROUP BY p.forma ORDER BY valor DESC`, rango);

  // Lo vendido por línea se reparte con el descuento general y el IVA de su factura.
  const factor = 'CASE WHEN v.subtotal > 0 THEN v.total * 1.0 / v.subtotal ELSE 0 END';
  const porCategoria = db.all(`SELECT COALESCE(c.nombre, 'Sin categoría') AS categoria,
      SUM(i.cantidad - i.devuelto) AS unidades, SUM(i.total * (i.cantidad - i.devuelto) * 1.0 / i.cantidad * ${factor}) AS valor
    FROM venta_items i JOIN ventas v ON v.id = i.venta_id
    LEFT JOIN productos p ON p.id = i.producto_id LEFT JOIN categorias c ON c.id = p.categoria_id
    WHERE v.estado = 'activa' AND ${enRango} GROUP BY categoria ORDER BY valor DESC`, rango);
  const top = db.all(`SELECT i.producto_id, MAX(i.descripcion) AS nombre, MAX(i.referencia) AS referencia,
      COALESCE(MAX(p.imagen), MAX(i.imagen)) AS imagen,
      SUM(i.cantidad - i.devuelto) AS unidades, SUM(i.total * (i.cantidad - i.devuelto) * 1.0 / i.cantidad * ${factor}) AS valor,
      SUM(i.costo * (i.cantidad - i.devuelto)) AS costo,
      (SELECT COALESCE(SUM(stock),0) FROM variantes x WHERE x.producto_id = i.producto_id AND x.activo = 1) AS stock
    FROM venta_items i JOIN ventas v ON v.id = i.venta_id LEFT JOIN productos p ON p.id = i.producto_id
    WHERE v.estado = 'activa' AND ${enRango} GROUP BY COALESCE(i.producto_id, i.descripcion)
    HAVING unidades > 0 ORDER BY unidades DESC, valor DESC LIMIT 12`, rango);
  const porTalla = db.all(`SELECT CASE WHEN i.talla = '' THEN 'Sin talla' ELSE i.talla END AS talla, SUM(i.cantidad - i.devuelto) AS unidades
    FROM venta_items i JOIN ventas v ON v.id = i.venta_id WHERE v.estado = 'activa' AND ${enRango}
    GROUP BY talla HAVING unidades > 0 ORDER BY unidades DESC`, rango);
  const porColor = db.all(`SELECT i.color, SUM(i.cantidad - i.devuelto) AS unidades
    FROM venta_items i JOIN ventas v ON v.id = i.venta_id WHERE v.estado = 'activa' AND i.color <> '' AND ${enRango}
    GROUP BY i.color HAVING unidades > 0 ORDER BY unidades DESC LIMIT 10`, rango);
  const porVendedor = db.all(`SELECT COALESCE(u.nombre, '—') AS vendedor, COUNT(*) AS facturas, SUM(v.total) AS total
    FROM ventas v LEFT JOIN usuarios u ON u.id = v.usuario_id WHERE v.estado = 'activa' AND ${enRango}
    GROUP BY v.usuario_id ORDER BY total DESC`, rango);
  const porHora = db.all(`SELECT CAST(substr(v.fecha,12,2) AS INTEGER) AS hora, COUNT(*) AS facturas, SUM(v.total) AS total
    FROM ventas v WHERE v.estado = 'activa' AND ${enRango} GROUP BY hora ORDER BY hora`, rango);

  const inv = db.get(`SELECT COALESCE(SUM(CASE WHEN v.stock > 0 THEN v.stock END),0) AS unidades,
      COALESCE(SUM(CASE WHEN v.stock > 0 THEN v.stock * p.costo END),0) AS costo,
      COALESCE(SUM(CASE WHEN v.stock > 0 THEN v.stock * COALESCE(v.precio, p.precio) END),0) AS venta,
      COUNT(DISTINCT p.id) AS productos
    FROM variantes v JOIN productos p ON p.id = v.producto_id WHERE v.activo = 1 AND p.activo = 1`);
  const agotados = db.valor('SELECT COUNT(*) FROM variantes v JOIN productos p ON p.id = v.producto_id WHERE v.activo = 1 AND p.activo = 1 AND v.stock <= 0');

  return {
    desde, hasta,
    kpi: {
      facturas: v.facturas,
      ventasBrutas: pesos(v.total),
      devoluciones: pesos(d.valor),
      devolucionesN: d.n,
      ventasNetas: pesos(ventasNetas),
      iva: pesos(v.iva - (d.valor - d.base)),
      costo: pesos(costoNeto),
      ganancia: pesos(ganancia),
      margen: baseNeta > 0 ? ganancia / baseNeta : 0,
      ticketPromedio: v.facturas ? pesos(v.total / v.facturas) : 0,
      unidades: v.unidades - d.unidades,
      descuentos: pesos(v.descuento_general + v.descuento_lineas),
      gastos: pesos(totalGastos),
      gananciaMenosGastos: pesos(ganancia - totalGastos),
      anuladas: anuladas.n,
      anuladasValor: pesos(anuladas.total),
    },
    dias,
    porForma: porForma.map((x) => ({ ...x, valor: pesos(x.valor) })),
    porCategoria: porCategoria.map((x) => ({ ...x, valor: pesos(x.valor) })),
    top: top.map((x) => ({ ...x, valor: pesos(x.valor), costo: pesos(x.costo) })),
    porTalla,
    porColor,
    porVendedor,
    porHora,
    gastos,
    inventario: { unidades: inv.unidades, costo: pesos(inv.costo), venta: pesos(inv.venta), productos: inv.productos, agotados },
  };
}

module.exports = { resumen };
