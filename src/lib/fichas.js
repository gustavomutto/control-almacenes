/* «Almacenes»: la ficha de cada almacén para la administración.
   Lo vendido en un día (por defecto hoy) y en el mes, la caja de ese día, cuánto vale lo que
   tiene a precio de costo y a precio de venta, lo más vendido, lo que falta y lo que viene
   en camino. Solo cuentan facturas vigentes. */
const { resumenCajas } = require('./cajas');

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

// Valor del inventario de cada almacén (lo negativo no suma) y sus alertas.
const SQL_INVENTARIO = `
  SELECT p.almacen_id,
         COUNT(*)::int AS productos,
         COUNT(*) FILTER (WHERE p.controla_stock AND p.existencias > 0)::int AS con_existencias,
         COUNT(*) FILTER (WHERE p.controla_stock AND p.existencias = 0)::int AS en_cero,
         COUNT(*) FILTER (WHERE p.controla_stock AND p.existencias < 0)::int AS negativos,
         COUNT(*) FILTER (WHERE p.controla_stock AND p.stock_minimo > 0 AND p.existencias <= p.stock_minimo)::int AS bajo_minimo,
         COUNT(*) FILTER (WHERE p.controla_stock AND p.existencias > 0 AND p.precio_costo <= 0)::int AS sin_costo,
         COALESCE(SUM(GREATEST(p.existencias, 0)) FILTER (WHERE p.controla_stock), 0)::float8 AS unidades,
         COALESCE(SUM(GREATEST(p.existencias, 0) * p.precio_costo) FILTER (WHERE p.controla_stock), 0)::float8 AS valor_costo,
         COALESCE(SUM(GREATEST(p.existencias, 0) * p.precio_venta) FILTER (WHERE p.controla_stock), 0)::float8 AS valor_venta
    FROM productos p
   WHERE p.activo AND p.almacen_id = ANY($1::int[])
   GROUP BY p.almacen_id`;

const SQL_VENTAS = `
  SELECT d.almacen_id,
         COUNT(*) FILTER (WHERE d.fecha = $2::date)::int AS facturas_dia,
         COALESCE(SUM(d.total) FILTER (WHERE d.fecha = $2::date), 0)::float8 AS venta_dia,
         COUNT(*)::int AS facturas_mes,
         COALESCE(SUM(d.total), 0)::float8 AS venta_mes
    FROM documentos d
   WHERE d.tipo = 'factura' AND d.anulada = false AND d.almacen_id = ANY($1::int[])
     AND d.fecha BETWEEN $3::date AND $2::date
   GROUP BY d.almacen_id`;

async function almacenesConDatos(pool) {
  const { rows } = await pool.query(
    `SELECT a.id, a.nombre, a.es_bodega, a.bodega_de, a.papel, a.permite_negativos, r.nombre AS region,
            b.nombre AS bodega_de_nombre
       FROM almacenes a
       LEFT JOIN regiones r ON r.id = a.region_id
       LEFT JOIN almacenes b ON b.id = a.bodega_de
      WHERE a.activo
      ORDER BY a.es_bodega, r.nombre NULLS LAST, a.nombre`
  );
  return rows;
}

// La lista: cada almacén con lo vendido en el día y el valor de su inventario.
async function lista(pool, { dia }) {
  const almacenes = await almacenesConDatos(pool);
  const ids = almacenes.map((a) => a.id);
  const inicioMes = dia.slice(0, 8) + '01';
  const [inv, ven] = await Promise.all([pool.query(SQL_INVENTARIO, [ids]), pool.query(SQL_VENTAS, [ids, dia, inicioMes])]);
  const porInv = new Map(inv.rows.map((x) => [x.almacen_id, x]));
  const porVen = new Map(ven.rows.map((x) => [x.almacen_id, x]));
  const filas = almacenes.map((a) => ({
    ...a,
    inv: porInv.get(a.id) || { productos: 0, valor_costo: 0, valor_venta: 0, negativos: 0, bajo_minimo: 0, unidades: 0, sin_costo: 0 },
    ven: porVen.get(a.id) || { facturas_dia: 0, venta_dia: 0, facturas_mes: 0, venta_mes: 0 },
  }));
  const total = filas.reduce(
    (t, f) => ({
      venta_dia: t.venta_dia + f.ven.venta_dia,
      facturas_dia: t.facturas_dia + f.ven.facturas_dia,
      venta_mes: t.venta_mes + f.ven.venta_mes,
      valor_costo: t.valor_costo + f.inv.valor_costo,
      valor_venta: t.valor_venta + f.inv.valor_venta,
    }),
    { venta_dia: 0, facturas_dia: 0, venta_mes: 0, valor_costo: 0, valor_venta: 0 }
  );
  return { filas, total };
}

// La ficha completa de un almacén.
async function ficha(pool, { almacenId, dia }) {
  const almacenes = await almacenesConDatos(pool);
  const a = almacenes.find((x) => x.id === Number(almacenId));
  if (!a) return null;
  const inicioMes = dia.slice(0, 8) + '01';
  const id = a.id;

  const [inv, ven, caja, ganancia, topDia, topMes, porDia, faltan, enCamino, usuarios, valorCategoria, ultimas] = await Promise.all([
    pool.query(SQL_INVENTARIO, [[id]]),
    pool.query(SQL_VENTAS, [[id], dia, inicioMes]),
    a.es_bodega ? null : resumenCajas(pool, { desde: dia, hasta: dia }),
    // Ganancia del día y del mes: lo cobrado de cada línea menos su costo.
    pool.query(
      `SELECT COALESCE(SUM(i.total - i.cantidad * i.costo_unit) FILTER (WHERE d.fecha = $2::date), 0)::float8 AS dia,
              COALESCE(SUM(i.total - i.cantidad * i.costo_unit), 0)::float8 AS mes,
              COUNT(*) FILTER (WHERE i.costo_unit <= 0 AND i.producto_id IS NOT NULL)::int AS lineas_sin_costo
         FROM documento_items i JOIN documentos d ON d.id = i.documento_id
        WHERE d.tipo = 'factura' AND d.anulada = false AND d.almacen_id = $1 AND d.fecha BETWEEN $3::date AND $2::date`,
      [id, dia, inicioMes]
    ),
    topVendidos(pool, id, dia, dia),
    topVendidos(pool, id, inicioMes, dia),
    pool.query(
      `SELECT d.fecha::text AS fecha, COUNT(*)::int AS facturas, SUM(d.total)::float8 AS venta
         FROM documentos d
        WHERE d.tipo = 'factura' AND d.anulada = false AND d.almacen_id = $1
          AND d.fecha BETWEEN ($2::date - 13) AND $2::date
        GROUP BY d.fecha ORDER BY d.fecha DESC`,
      [id, dia]
    ),
    pool.query(
      `SELECT id, nombre, unidad, existencias::float8 AS existencias, stock_minimo::float8 AS minimo
         FROM productos
        WHERE almacen_id = $1 AND activo AND controla_stock
          AND (existencias < 0 OR (stock_minimo > 0 AND existencias <= stock_minimo))
        ORDER BY existencias < 0 DESC, existencias - COALESCE(stock_minimo, 0), nombre
        LIMIT 40`,
      [id]
    ),
    pool.query(
      `SELECT t.id, t.numero, t.fecha::text AS fecha, t.origen_id, o.nombre AS origen, de.nombre AS destino
         FROM traslados t JOIN almacenes o ON o.id = t.origen_id JOIN almacenes de ON de.id = t.destino_id
        WHERE t.anulado = false AND t.estado = 'en_camino' AND (t.origen_id = $1 OR t.destino_id = $1)
        ORDER BY t.fecha, t.id`,
      [id]
    ),
    pool.query(`SELECT nombre, usuario, rol, activo FROM usuarios WHERE almacen_id = $1 ORDER BY activo DESC, nombre`, [id]),
    pool.query(
      `SELECT COALESCE(g.nombre, 'Sin categoría') AS categoria, COUNT(*)::int AS productos,
              SUM(GREATEST(p.existencias, 0))::float8 AS unidades,
              SUM(GREATEST(p.existencias, 0) * p.precio_costo)::float8 AS valor
         FROM productos p
         LEFT JOIN catalogo c ON c.id = p.catalogo_id
         LEFT JOIN categorias g ON g.id = c.categoria_id
        WHERE p.almacen_id = $1 AND p.activo AND p.controla_stock AND p.existencias > 0
        GROUP BY 1 ORDER BY 4 DESC NULLS LAST`,
      [id]
    ),
    pool.query(
      `SELECT d.numero, d.creado_en, d.total::float8 AS total, COALESCE(NULLIF(d.cliente, ''), 'Consumidor final') AS cliente,
              u.nombre AS vendedor, d.anulada
         FROM documentos d LEFT JOIN usuarios u ON u.id = d.registrado_por
        WHERE d.tipo = 'factura' AND d.almacen_id = $1 AND d.fecha = $2::date
        ORDER BY d.creado_en DESC LIMIT 15`,
      [id, dia]
    ),
  ]);

  const fila = caja && caja.filas.find((f) => f.almacen.id === id);
  return {
    almacen: a,
    almacenes,
    dia,
    inicioMes,
    inv: inv.rows[0] || { productos: 0, con_existencias: 0, en_cero: 0, negativos: 0, bajo_minimo: 0, sin_costo: 0, unidades: 0, valor_costo: 0, valor_venta: 0 },
    ven: ven.rows[0] || { facturas_dia: 0, venta_dia: 0, facturas_mes: 0, venta_mes: 0 },
    caja: fila ? fila.total : null,
    cajas: fila ? fila.cajas : [],
    ganancia: { dia: r2(ganancia.rows[0].dia), mes: r2(ganancia.rows[0].mes), lineasSinCosto: ganancia.rows[0].lineas_sin_costo },
    topDia,
    topMes,
    porDia: porDia.rows,
    faltan: faltan.rows,
    enCamino: enCamino.rows,
    usuarios: usuarios.rows,
    valorCategoria: valorCategoria.rows,
    ultimas: ultimas.rows,
  };
}

async function topVendidos(pool, almacenId, desde, hasta) {
  const { rows } = await pool.query(
    `SELECT COALESCE(p.nombre, i.descripcion) AS nombre, SUM(i.cantidad)::float8 AS cantidad, SUM(i.total)::float8 AS total
       FROM documento_items i
       JOIN documentos d ON d.id = i.documento_id
       LEFT JOIN productos p ON p.id = i.producto_id
      WHERE d.tipo = 'factura' AND d.anulada = false AND d.almacen_id = $1 AND d.fecha BETWEEN $2::date AND $3::date
      GROUP BY 1 ORDER BY 3 DESC LIMIT 10`,
    [almacenId, desde, hasta]
  );
  return rows;
}

module.exports = { lista, ficha };
