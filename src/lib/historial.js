/* Historial de ventas por producto, entre dos fechas cualquiera (un día, una semana, un
   mes o lo que sea), de todos los almacenes o de uno solo.

   Cómo se cuenta cada línea vendida:
   · «Vendido» es su parte del total de la factura. Si la factura tuvo un descuento general o
     IVA, se reparte entre sus líneas en proporción a lo que pesa cada una. Así la suma de
     todos los productos da exactamente lo mismo que el Reporte mensual y que las Cajas.
   · «Ganancia» es su parte de lo cobrado sin IVA, menos su costo (la foto del costo que se
     guardó al facturar). Es la misma cuenta de la ganancia de cada factura.
   · Solo cuentan facturas no anuladas. Las bodegas no venden, así que no aparecen.
   · Un producto se reconoce por su nombre: el mismo producto en dos sedes suma junto. */

const XLSX = require('xlsx');
const { claveSql } = require('./productos');

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function sumarDias(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function diasEntre(desde, hasta) {
  return Math.round((new Date(hasta + 'T12:00:00Z') - new Date(desde + 'T12:00:00Z')) / 86400000) + 1;
}

// Lunes de la semana de una fecha.
function lunes(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  const dia = (d.getUTCDay() + 6) % 7; // 0 = lunes
  return sumarDias(iso, -dia);
}

// Atajos para no escribir fechas: hoy, ayer, esta semana, el mes pasado…
function atajos(hoy) {
  const inicioMes = hoy.slice(0, 8) + '01';
  const finMesPasado = sumarDias(inicioMes, -1);
  const lun = lunes(hoy);
  return [
    { nombre: 'Hoy', desde: hoy, hasta: hoy },
    { nombre: 'Ayer', desde: sumarDias(hoy, -1), hasta: sumarDias(hoy, -1) },
    { nombre: 'Esta semana', desde: lun, hasta: hoy },
    { nombre: 'Semana pasada', desde: sumarDias(lun, -7), hasta: sumarDias(lun, -1) },
    { nombre: 'Últimos 7 días', desde: sumarDias(hoy, -6), hasta: hoy },
    { nombre: 'Este mes', desde: inicioMes, hasta: hoy },
    { nombre: 'Mes pasado', desde: finMesPasado.slice(0, 8) + '01', hasta: finMesPasado },
    { nombre: 'Últimos 30 días', desde: sumarDias(hoy, -29), hasta: hoy },
  ];
}

// Filtro de las listas de traslados: fechas (por defecto los últimos 30 días) y un texto.
// «Todo» = desde el primer traslado.
function filtroTraslados(query, hoy) {
  const todo = query.todo === '1';
  const r = todo
    ? { desde: '2000-01-01', hasta: hoy }
    : leerRango({ desde: query.desde || sumarDias(hoy, -29), hasta: query.hasta }, hoy);
  const buscar = String(query.buscar || '').trim().slice(0, 60);
  return {
    desde: r.desde,
    hasta: r.hasta,
    todo,
    buscar,
    hoy,
    atajos: [...atajos(hoy).filter((a) => a.nombre !== 'Ayer' && a.nombre !== 'Semana pasada'),
      { nombre: 'Últimos 3 meses', desde: sumarDias(hoy, -89), hasta: hoy },
      { nombre: 'Este año', desde: hoy.slice(0, 4) + '-01-01', hasta: hoy }],
  };
}

// Fechas que llegan en la dirección: válidas, en orden, y por defecto «este mes».
function leerRango(query, hoy) {
  let desde = FECHA.test(query.desde || '') ? query.desde : hoy.slice(0, 8) + '01';
  let hasta = FECHA.test(query.hasta || '') ? query.hasta : hoy;
  if (desde > hasta) [desde, hasta] = [hasta, desde];
  return { desde, hasta, dias: diasEntre(desde, hasta) };
}

// Cómo agrupar el detalle: por día si el rango es corto, por semana o por mes si es largo.
function agrupacionPorDefecto(dias) {
  if (dias <= 45) return 'dia';
  if (dias <= 200) return 'semana';
  return 'mes';
}

// Las partes que repiten todas las consultas.
const LINEAS = `
  FROM documento_items i
  JOIN documentos d ON d.id = i.documento_id
  JOIN almacenes a ON a.id = d.almacen_id
  LEFT JOIN productos p ON p.id = i.producto_id
 WHERE d.tipo = 'factura' AND d.anulada = false
   AND d.fecha BETWEEN $1::date AND $2::date
   AND d.almacen_id = ANY($3::int[])`;

const NOMBRE = 'COALESCE(p.nombre, i.descripcion)';
// Un producto se reconoce sin mayúsculas, tildes ni espacios de sobra: «Tubo 1/2» y
// «TUBO 1/2» suman juntos, en una sede o en varias.
const CLAVE = `COALESCE(p.nombre_clave, ${claveSql('i.descripcion')})`;
const VENDIDO = 'i.total * d.total / NULLIF(d.subtotal, 0)';
const BASE = 'i.total * (d.subtotal - d.descuento) / NULLIF(d.subtotal, 0)';
const COSTO = 'i.costo_unit * i.cantidad';

const ORDENES = {
  unidades: 'unidades DESC, producto',
  vendido: 'vendido DESC, producto',
  ganancia: 'ganancia DESC, producto',
  nombre: 'producto',
};

function numeros(f) {
  return {
    ...f,
    unidades: Number(f.unidades) || 0,
    vendido: Number(f.vendido) || 0,
    costo: Number(f.costo) || 0,
    ganancia: Number(f.ganancia) || 0,
    facturas: Number(f.facturas) || 0,
    con_defecto: Number(f.con_defecto) || 0,
  };
}

// Todos los productos vendidos en el rango, con sus totales.
async function ventasPorProducto(pool, { desde, hasta, almacenes, buscar, orden, categoria = '' }) {
  const params = [desde, hasta, almacenes];
  let filtro = '';
  if (buscar) {
    params.push('%' + buscar + '%');
    filtro = ` AND ${NOMBRE} ILIKE $${params.length}`;
  }
  // categoria: '' todas, 'sin' las que no tienen, o el id de la categoría.
  if (categoria === 'sin') {
    filtro += ` AND NOT EXISTS (SELECT 1 FROM catalogo c WHERE c.id = p.catalogo_id AND c.categoria_id IS NOT NULL)`;
  } else if (categoria) {
    params.push(Number(categoria));
    filtro += ` AND EXISTS (SELECT 1 FROM catalogo c WHERE c.id = p.catalogo_id AND c.categoria_id = $${params.length})`;
  }
  const { rows } = await pool.query(
    `SELECT MIN(${NOMBRE}) AS producto,
            MIN(COALESCE(p.unidad, 'unidad')) AS unidad,
            SUM(i.cantidad) AS unidades,
            COALESCE(SUM(${VENDIDO}), 0) AS vendido,
            SUM(${COSTO}) AS costo,
            COALESCE(SUM(${BASE}), 0) - SUM(${COSTO}) AS ganancia,
            COUNT(DISTINCT d.id) AS facturas,
            COUNT(DISTINCT d.almacen_id) AS sedes,
            COALESCE(SUM(i.cantidad) FILTER (WHERE i.defecto IS NOT NULL), 0) AS con_defecto,
            MAX(d.fecha) AS ultima_venta
       ${LINEAS} ${filtro}
      GROUP BY ${CLAVE}
      ORDER BY ${ORDENES[orden] || ORDENES.unidades}`,
    params
  );
  const filas = rows.map(numeros);
  const totales = filas.reduce(
    (t, f) => ({
      unidades: t.unidades + f.unidades,
      vendido: t.vendido + f.vendido,
      costo: t.costo + f.costo,
      ganancia: t.ganancia + f.ganancia,
    }),
    { unidades: 0, vendido: 0, costo: 0, ganancia: 0 }
  );
  return { filas, totales };
}

// Toda la historia de UN producto en el rango.
async function detalleProducto(pool, { desde, hasta, almacenes, nombre, agrupar }) {
  const params = [desde, hasta, almacenes, nombre];
  const esEste = ` AND ${CLAVE} = ${claveSql('$4::text')}`;

  const unidadTiempo = { dia: 'day', semana: 'week', mes: 'month' }[agrupar] || 'day';

  const [resumen, porSede, porPeriodo, facturas, existencias, movimientos] = await Promise.all([
    pool.query(
      `SELECT SUM(i.cantidad) AS unidades, COALESCE(SUM(${VENDIDO}),0) AS vendido, SUM(${COSTO}) AS costo,
              COALESCE(SUM(${BASE}),0) - SUM(${COSTO}) AS ganancia, COUNT(DISTINCT d.id) AS facturas,
              COALESCE(SUM(i.cantidad) FILTER (WHERE i.defecto IS NOT NULL),0) AS con_defecto,
              MIN(d.fecha) AS primera, MAX(d.fecha) AS ultima,
              MIN(i.precio_unit) AS precio_min, MAX(i.precio_unit) AS precio_max
         ${LINEAS} ${esEste}`,
      params
    ),
    pool.query(
      `SELECT a.id, a.nombre AS sede, SUM(i.cantidad) AS unidades, COALESCE(SUM(${VENDIDO}),0) AS vendido,
              COALESCE(SUM(${BASE}),0) - SUM(${COSTO}) AS ganancia, COUNT(DISTINCT d.id) AS facturas
         ${LINEAS} ${esEste}
        GROUP BY a.id, a.nombre ORDER BY unidades DESC`,
      params
    ),
    // Los días (o semanas, o meses) sin ventas también salen, en cero: así se ve cuándo
    // NO se vendió, que es la mitad de la historia.
    pool.query(
      `WITH periodos AS (
         SELECT generate_series(date_trunc('${unidadTiempo}', $1::date), date_trunc('${unidadTiempo}', $2::date),
                                interval '1 ${unidadTiempo}')::date AS periodo
       ), ventas AS (
         SELECT date_trunc('${unidadTiempo}', d.fecha)::date AS periodo,
                SUM(i.cantidad) AS unidades, COALESCE(SUM(${VENDIDO}),0) AS vendido, COUNT(DISTINCT d.id) AS facturas
           ${LINEAS} ${esEste}
          GROUP BY 1
       )
       SELECT p.periodo, COALESCE(v.unidades,0) AS unidades, COALESCE(v.vendido,0) AS vendido,
              COALESCE(v.facturas,0) AS facturas
         FROM periodos p LEFT JOIN ventas v ON v.periodo = p.periodo
        ORDER BY p.periodo DESC`,
      params
    ),
    pool.query(
      `SELECT d.id, d.numero, d.fecha, d.cliente, a.nombre AS sede, u.nombre AS vendedor,
              i.cantidad, i.precio_unit, i.precio_lista, i.total, i.defecto, i.detalle
         ${LINEAS.replace('LEFT JOIN productos p', 'LEFT JOIN usuarios u ON u.id = d.registrado_por\n  LEFT JOIN productos p')}
         ${esEste}
        ORDER BY d.fecha DESC, d.numero DESC
        LIMIT 2000`,
      params
    ),
    // Cuánto hay hoy de este producto en cada sede.
    pool.query(
      `SELECT a.nombre AS sede, p.existencias, p.controla_stock, p.precio_venta, p.activo
         FROM productos p JOIN almacenes a ON a.id = p.almacen_id
        WHERE p.nombre_clave = ${claveSql('$2::text')} AND p.almacen_id = ANY($1::int[])
        ORDER BY a.nombre`,
      [almacenes, nombre]
    ),
    // Lo que entró y salió del inventario en el rango, además de las ventas.
    pool.query(
      `SELECT m.tipo, SUM(m.cantidad) AS cantidad, COUNT(*) AS veces
         FROM movimientos_inventario m JOIN productos p ON p.id = m.producto_id
        WHERE p.nombre_clave = ${claveSql('$4::text')} AND p.almacen_id = ANY($3::int[])
          AND (m.creado_en AT TIME ZONE 'America/Bogota')::date BETWEEN $1::date AND $2::date
        GROUP BY m.tipo ORDER BY m.tipo`,
      params
    ),
  ]);

  const r = resumen.rows[0];
  return {
    nombre,
    resumen: {
      unidades: Number(r.unidades) || 0,
      vendido: Number(r.vendido) || 0,
      costo: Number(r.costo) || 0,
      ganancia: Number(r.ganancia) || 0,
      facturas: Number(r.facturas) || 0,
      con_defecto: Number(r.con_defecto) || 0,
      primera: r.primera,
      ultima: r.ultima,
      precioMin: r.precio_min === null ? null : Number(r.precio_min),
      precioMax: r.precio_max === null ? null : Number(r.precio_max),
    },
    porSede: porSede.rows.map(numeros),
    porPeriodo: porPeriodo.rows.map((p) => ({
      periodo: p.periodo,
      unidades: Number(p.unidades),
      vendido: Number(p.vendido),
      facturas: Number(p.facturas),
    })),
    facturas: facturas.rows.map((f) => ({
      ...f,
      cantidad: Number(f.cantidad),
      precio_unit: Number(f.precio_unit),
      total: Number(f.total),
    })),
    existencias: existencias.rows.map((e) => ({ ...e, existencias: Number(e.existencias) })),
    movimientos: movimientos.rows.map((m) => ({ tipo: m.tipo, cantidad: Number(m.cantidad), veces: Number(m.veces) })),
  };
}

// ---------- Excel ----------
function libroExcel(hojas) {
  const libro = XLSX.utils.book_new();
  for (const { nombre, filas, anchos } of hojas) {
    const hoja = XLSX.utils.json_to_sheet(filas.length ? filas : [{ '': 'Sin ventas en estas fechas' }]);
    if (anchos) hoja['!cols'] = anchos.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(libro, hoja, nombre.slice(0, 31));
  }
  return XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
}

const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));

function ventasExcel({ filas, totales }, { desde, hasta, alcance }) {
  const datos = filas.map((f) => ({
    producto: f.producto,
    unidad: f.unidad,
    unidades: f.unidades,
    vendido: Math.round(f.vendido),
    costo: Math.round(f.costo),
    ganancia: Math.round(f.ganancia),
    facturas: f.facturas,
    con_defecto: f.con_defecto,
    ultima_venta: iso(f.ultima_venta),
  }));
  if (datos.length) {
    datos.push({});
    datos.push({
      producto: `TOTAL ${alcance} · ${desde} a ${hasta}`,
      unidades: totales.unidades,
      vendido: Math.round(totales.vendido),
      costo: Math.round(totales.costo),
      ganancia: Math.round(totales.ganancia),
    });
  }
  return libroExcel([{ nombre: 'Ventas por producto', filas: datos, anchos: [40, 10, 11, 14, 14, 14, 10, 12, 13] }]);
}

function detalleExcel(det, { desde, hasta }) {
  return libroExcel([
    {
      nombre: 'Por fecha',
      filas: det.porPeriodo.map((p) => ({
        desde: iso(p.periodo),
        unidades: p.unidades,
        vendido: Math.round(p.vendido),
        facturas: p.facturas,
      })),
      anchos: [12, 11, 14, 10],
    },
    {
      nombre: 'Facturas',
      filas: det.facturas.map((f) => ({
        fecha: iso(f.fecha),
        sede: f.sede,
        factura: f.numero,
        cliente: f.cliente || 'Consumidor final',
        vendedor: f.vendedor || '',
        cantidad: f.cantidad,
        precio: Math.round(f.precio_unit),
        total_linea: Math.round(f.total),
        defecto: f.defecto || '',
      })),
      anchos: [12, 20, 9, 26, 18, 10, 12, 13, 26],
    },
    {
      nombre: 'Por sede',
      filas: det.porSede.map((s) => ({
        sede: s.sede,
        unidades: s.unidades,
        vendido: Math.round(s.vendido),
        ganancia: Math.round(s.ganancia),
        facturas: s.facturas,
      })),
      anchos: [24, 11, 14, 14, 10],
    },
  ]);
}


// Ventas y ganancia por categoría en el rango, y lo que hay hoy de cada una (unidades y valor a costo).
async function ventasPorCategoria(pool, { desde, hasta, almacenes }) {
  const { rows } = await pool.query(
    `SELECT g.id, COALESCE(g.nombre, 'Sin categoría') AS categoria,
            SUM(i.cantidad) AS unidades,
            COALESCE(SUM(${VENDIDO}), 0) AS vendido,
            SUM(${COSTO}) AS costo,
            COALESCE(SUM(${BASE}), 0) - SUM(${COSTO}) AS ganancia,
            COUNT(DISTINCT d.id) AS facturas,
            COUNT(DISTINCT ${CLAVE}) AS productos
       ${LINEAS.replace('LEFT JOIN productos p ON p.id = i.producto_id', `LEFT JOIN productos p ON p.id = i.producto_id
  LEFT JOIN catalogo c ON c.id = p.catalogo_id
  LEFT JOIN categorias g ON g.id = c.categoria_id`)}
      GROUP BY g.id, g.nombre
      ORDER BY vendido DESC`,
    [desde, hasta, almacenes]
  );
  const { rows: stock } = await pool.query(
    `SELECT g.id, COUNT(*) FILTER (WHERE p.existencias > 0)::int AS con_stock,
            COALESCE(SUM(p.existencias) FILTER (WHERE p.controla_stock AND p.existencias > 0), 0)::float8 AS unidades_hoy,
            COALESCE(SUM(p.existencias * p.precio_costo) FILTER (WHERE p.controla_stock AND p.existencias > 0), 0)::float8 AS valor_costo
       FROM productos p
       LEFT JOIN catalogo c ON c.id = p.catalogo_id
       LEFT JOIN categorias g ON g.id = c.categoria_id
      WHERE p.activo AND p.almacen_id = ANY($1::int[])
      GROUP BY g.id`,
    [almacenes]
  );
  const hoy = new Map(stock.map((x) => [x.id ?? 'sin', x]));
  const filas = rows.map((f) => {
    const st = hoy.get(f.id ?? 'sin') || { unidades_hoy: 0, valor_costo: 0 };
    hoy.delete(f.id ?? 'sin');
    return { ...numeros(f), id: f.id, productos: Number(f.productos) || 0, unidadesHoy: st.unidades_hoy, valorCosto: st.valor_costo };
  });
  // Categorías sin ventas en el rango pero con mercancía.
  if (hoy.size) {
    const { rows: nombres } = await pool.query('SELECT id, nombre FROM categorias');
    for (const [id, st] of hoy) {
      const n = nombres.find((x) => x.id === id);
      filas.push({ id: id === 'sin' ? null : id, categoria: n ? n.nombre : 'Sin categoría', unidades: 0, vendido: 0, costo: 0, ganancia: 0,
        facturas: 0, productos: 0, unidadesHoy: st.unidades_hoy, valorCosto: st.valor_costo });
    }
  }
  const totales = filas.reduce(
    (t, f) => ({
      unidades: t.unidades + f.unidades,
      vendido: t.vendido + f.vendido,
      costo: t.costo + f.costo,
      ganancia: t.ganancia + f.ganancia,
      unidadesHoy: t.unidadesHoy + f.unidadesHoy,
      valorCosto: t.valorCosto + f.valorCosto,
    }),
    { unidades: 0, vendido: 0, costo: 0, ganancia: 0, unidadesHoy: 0, valorCosto: 0 }
  );
  return { filas, totales };
}

function categoriasExcel({ filas, totales }, { desde, hasta, alcance }) {
  const datos = filas.map((f) => ({
    Categoría: f.categoria,
    'Unidades vendidas': f.unidades,
    Vendido: Math.round(f.vendido),
    Costo: Math.round(f.costo),
    Ganancia: Math.round(f.ganancia),
    '% de la venta': totales.vendido ? Math.round((f.vendido / totales.vendido) * 1000) / 10 : 0,
    'Unidades hoy': f.unidadesHoy,
    'Valor a costo hoy': Math.round(f.valorCosto),
  }));
  const hoja = XLSX.utils.json_to_sheet(datos);
  XLSX.utils.sheet_add_aoa(hoja, [[`Ventas por categoría ${desde} a ${hasta} — ${alcance}`]], { origin: { r: datos.length + 2, c: 0 } });
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Por categoría');
  return XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = {
  filtroTraslados,
  ventasPorCategoria,
  categoriasExcel,
  atajos,
  leerRango,
  agrupacionPorDefecto,
  ventasPorProducto,
  detalleProducto,
  ventasExcel,
  detalleExcel,
  sumarDias,
};
