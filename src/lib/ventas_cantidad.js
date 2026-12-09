/* Cuánto se vendió, en cantidades (sin plata): para el rol inventario.
   Por producto o por día, en cualquier rango de fechas, de un almacén o de todos.
   Cuenta las facturas vigentes (las anuladas no) por su fecha. */
const XLSX = require('xlsx');

function filtros({ almacenIds, desde, hasta, buscar }) {
  const params = [almacenIds, desde, hasta];
  let cond = '';
  const partes = String(buscar || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
  for (const t of partes) {
    params.push('%' + t + '%');
    cond += ` AND translate(lower(COALESCE(p.nombre, i.descripcion)), 'áéíóúü', 'aeiouu') LIKE $${params.length}`;
  }
  return { params, cond };
}

const BASE = `FROM documento_items i
  JOIN documentos d ON d.id = i.documento_id
  JOIN almacenes a ON a.id = d.almacen_id
  LEFT JOIN productos p ON p.id = i.producto_id
 WHERE d.tipo = 'factura' AND d.anulada = false
   AND d.almacen_id = ANY($1::int[]) AND d.fecha BETWEEN $2 AND $3`;

async function porProducto(pool, opciones) {
  const { params, cond } = filtros(opciones);
  const juntos = opciones.almacenIds.length > 1;
  const { rows } = await pool.query(
    `SELECT COALESCE(p.nombre, i.descripcion) AS producto, COALESCE(p.unidad, 'unidad') AS unidad,
            SUM(i.cantidad)::float8 AS cantidad, COUNT(DISTINCT d.id)::int AS facturas,
            COUNT(DISTINCT d.fecha)::int AS dias,
            ${juntos ? `string_agg(DISTINCT a.nombre, ', ')` : 'MIN(a.nombre)'} AS almacenes
       ${BASE} ${cond}
      GROUP BY 1, 2
      ORDER BY cantidad DESC, producto`,
    params
  );
  if (juntos && rows.length) {
    // Cuánto de cada producto en cada almacén, para mostrarlo debajo del total.
    const { rows: det } = await pool.query(
      `SELECT COALESCE(p.nombre, i.descripcion) AS producto, a.nombre AS almacen, SUM(i.cantidad)::float8 AS cantidad
         ${BASE} ${cond}
        GROUP BY 1, 2 ORDER BY 1, 3 DESC`,
      params
    );
    const mapa = new Map();
    for (const d of det) {
      if (!mapa.has(d.producto)) mapa.set(d.producto, []);
      mapa.get(d.producto).push({ almacen: d.almacen, cantidad: d.cantidad });
    }
    rows.forEach((r) => (r.porAlmacen = mapa.get(r.producto) || []));
  }
  return rows;
}

async function porDia(pool, opciones) {
  const { params, cond } = filtros(opciones);
  const { rows } = await pool.query(
    `SELECT to_char(d.fecha, 'YYYY-MM-DD') AS fecha, SUM(i.cantidad)::float8 AS cantidad,
            COUNT(DISTINCT d.id)::int AS facturas, COUNT(DISTINCT COALESCE(p.nombre, i.descripcion))::int AS productos
       ${BASE} ${cond}
      GROUP BY 1 ORDER BY 1 DESC`,
    params
  );
  return rows;
}

async function consultar(pool, opciones) {
  const [productos, dias] = await Promise.all([porProducto(pool, opciones), porDia(pool, opciones)]);
  return {
    productos,
    dias,
    totales: {
      cantidad: productos.reduce((t, p) => t + p.cantidad, 0),
      productos: productos.length,
      facturas: dias.reduce((t, d) => t + d.facturas, 0),
      dias: dias.length,
    },
  };
}

function excel(datos, { desde, hasta, nombre }) {
  const l = XLSX.utils.book_new();
  const hoja = (filas, anchos) => {
    const h = XLSX.utils.json_to_sheet(filas.length ? filas : [{ '': 'Sin ventas en esas fechas' }]);
    h['!cols'] = anchos.map((wch) => ({ wch }));
    return h;
  };
  XLSX.utils.book_append_sheet(
    l,
    hoja(
      datos.productos.map((p) => ({
        producto: p.producto,
        unidad: p.unidad,
        cantidad_vendida: p.cantidad,
        facturas: p.facturas,
        dias_con_venta: p.dias,
        almacenes: p.porAlmacen ? p.porAlmacen.map((x) => `${x.almacen}: ${x.cantidad}`).join(' · ') : p.almacenes,
      })),
      [40, 10, 16, 10, 14, 50]
    ),
    'Por producto'
  );
  XLSX.utils.book_append_sheet(
    l,
    hoja(datos.dias.map((d) => ({ fecha: d.fecha, cantidad_vendida: d.cantidad, facturas: d.facturas, productos: d.productos })), [12, 16, 10, 10]),
    'Por dia'
  );
  XLSX.utils.book_append_sheet(
    l,
    XLSX.utils.aoa_to_sheet([['Ventas en cantidades'], ['Almacén', nombre], ['Desde', desde], ['Hasta', hasta]]),
    'Datos'
  );
  return XLSX.write(l, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = { consultar, excel };
