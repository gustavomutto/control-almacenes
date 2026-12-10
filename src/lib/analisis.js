/* Análisis de inventario para la administración.
   - Rotación: cuánto se vende de cada producto al día y para cuántos días alcanza lo que hay.
   - Inventario quieto: lo que hay en existencia y no se ha vendido en el período (plata parada).
   - Clasificación ABC: los productos que hacen el 80 % de la venta (A), el siguiente 15 % (B) y el resto (C).
   Todo por almacén (cada almacén tiene sus existencias) y sobre facturas vigentes. */

async function datosBase(pool, { almacenIds, dias }) {
  const { rows } = await pool.query(
    `WITH ventas AS (
       SELECT i.producto_id, SUM(i.cantidad)::float8 AS vendido, SUM(i.total)::float8 AS venta,
              SUM(i.cantidad * i.costo_unit)::float8 AS costo_vendido, MAX(d.fecha) AS ultima
         FROM documento_items i JOIN documentos d ON d.id = i.documento_id
        WHERE d.tipo = 'factura' AND d.anulada = false AND i.producto_id IS NOT NULL
          AND d.almacen_id = ANY($1::int[]) AND d.fecha > CURRENT_DATE - $2::int
        GROUP BY i.producto_id
     ), ultima AS (
       SELECT i.producto_id, MAX(d.fecha) AS fecha
         FROM documento_items i JOIN documentos d ON d.id = i.documento_id
        WHERE d.tipo = 'factura' AND d.anulada = false AND i.producto_id IS NOT NULL AND d.almacen_id = ANY($1::int[])
        GROUP BY i.producto_id
     )
     SELECT p.id, p.nombre, p.unidad, a.nombre AS almacen, p.existencias::float8 AS existencias,
            p.precio_costo::float8 AS costo, COALESCE(v.vendido, 0) AS vendido, COALESCE(v.venta, 0) AS venta,
            COALESCE(v.costo_vendido, 0) AS costo_vendido, u.fecha AS ultima_venta
       FROM productos p
       JOIN almacenes a ON a.id = p.almacen_id
       LEFT JOIN ventas v ON v.producto_id = p.id
       LEFT JOIN ultima u ON u.producto_id = p.id
      WHERE p.almacen_id = ANY($1::int[]) AND p.activo AND p.controla_stock`,
    [almacenIds, dias]
  );
  return rows;
}

const r2 = (n) => Math.round(n * 100) / 100;

async function rotacion(pool, opciones) {
  const filas = (await datosBase(pool, opciones)).filter((f) => f.existencias > 0 || f.vendido > 0);
  return filas
    .map((f) => {
      const diario = f.vendido / opciones.dias;
      const valor = Math.max(f.existencias, 0) * f.costo;
      return {
        ...f,
        diario: r2(diario),
        valor,
        // Días para los que alcanza lo que hay, vendiendo al mismo ritmo. Sin ventas: no se acaba.
        diasInventario: diario > 0 ? Math.round(Math.max(f.existencias, 0) / diario) : null,
        // Veces que el inventario se vende al año, al ritmo del período.
        vecesAlAno: valor > 0 ? r2((f.costo_vendido / valor) * (365 / opciones.dias)) : null,
      };
    })
    .sort((a, b) => (b.diasInventario ?? 1e9) - (a.diasInventario ?? 1e9) || b.valor - a.valor);
}

async function quieto(pool, opciones) {
  const filas = await datosBase(pool, opciones);
  const lista = filas
    .filter((f) => f.existencias > 0 && f.vendido === 0)
    .map((f) => ({ ...f, valor: f.existencias * f.costo }))
    .sort((a, b) => b.valor - a.valor);
  return { lista, total: lista.reduce((t, f) => t + f.valor, 0) };
}

async function abc(pool, opciones) {
  const filas = (await datosBase(pool, opciones)).filter((f) => f.venta > 0).sort((a, b) => b.venta - a.venta);
  const total = filas.reduce((t, f) => t + f.venta, 0);
  let acumulado = 0;
  const clases = { A: { productos: 0, venta: 0 }, B: { productos: 0, venta: 0 }, C: { productos: 0, venta: 0 } };
  const lista = filas.map((f) => {
    const antes = acumulado;
    acumulado += f.venta;
    // La clase se decide por dónde empieza el producto: el que cruza el 80 % todavía es A.
    const clase = antes / total < 0.8 ? 'A' : antes / total < 0.95 ? 'B' : 'C';
    clases[clase].productos += 1;
    clases[clase].venta += f.venta;
    return { ...f, participacion: r2((f.venta / total) * 100), acumulado: r2((acumulado / total) * 100), clase };
  });
  return { lista, total, clases };
}

module.exports = { rotacion, quieto, abc };
