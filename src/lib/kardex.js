/* Manejo de inventario: existencias, kardex, entradas, salidas y conteos físicos.

   Todo movimiento de mercancía queda en `movimientos_inventario` (ventas, devoluciones por
   facturas anuladas o corregidas, traslados, entradas, salidas, ajustes y conteos). Con eso:
   · el saldo de un producto en cualquier fecha = existencias de hoy − lo que se movió después;
   · lo que pasó entre dos fechas = la suma de sus movimientos, separada por clase.

   Aquí no hay dinero: ni precios, ni costos, ni totales. Lo usa el rol «inventario». */

const XLSX = require('xlsx');
const { pendientePorProducto } = require('./entregas');

const ZONA = process.env.ZONA_HORARIA || 'America/Bogota';
const DIA = `(m.creado_en AT TIME ZONE '${ZONA}')::date`;

const MOTIVOS = {
  entrada: ['Compra a proveedor', 'Devolución de cliente', 'Producción o armado', 'Sobrante encontrado', 'Otro'],
  salida: [
    'Dañado o defectuoso',
    'Consumo interno',
    'Pérdida o robo',
    'Devolución a proveedor',
    'Muestra o regalo',
    'Vencido',
    'Otro',
  ],
};

const NOMBRE_DOC = { entrada: 'Entrada', salida: 'Salida', conteo: 'Conteo' };
const MOTIVO_COMPRA = 'Compra a proveedor';

// Salida que hace el propio almacén: mercancía de una factura que se cobró antes y hoy se
// entrega. Siempre lleva la factura de referencia (número y fecha) escrita a mano.
const MOTIVO_ENTREGA = 'Entrega de factura';

// «Factura N° 1234 del 20/11/2026»
function fechaCorta(fecha) {
  const f = iso(fecha);
  return f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '';
}
function textoFactura(numero, fecha) {
  if (!numero) return '';
  const f = fechaCorta(fecha);
  return `Factura N° ${numero}` + (f ? ` del ${f}` : '');
}

// ---------------------------------------------------------------- consultas base
const SQL_MOVIMIENTO = `
  SELECT m.id, m.producto_id, m.tipo, m.cantidad::float8 AS cantidad, m.nota, m.creado_en, m.costo_unit::float8 AS costo_unit,
         ${DIA} AS dia,
         p.nombre AS producto, p.unidad, p.almacen_id, a.nombre AS almacen,
         u.nombre AS quien,
         d.numero AS factura_numero, d.anulada AS factura_anulada,
         t.numero AS traslado_numero, o.nombre AS traslado_origen, de.nombre AS traslado_destino,
         i.tipo AS doc_tipo, i.numero AS doc_numero, i.motivo AS doc_motivo, i.id AS doc_id,
         i.factura_numero AS doc_factura_numero, i.factura_fecha AS doc_factura_fecha
    FROM movimientos_inventario m
    JOIN productos p ON p.id = m.producto_id
    JOIN almacenes a ON a.id = p.almacen_id
    LEFT JOIN usuarios u ON u.id = m.registrado_por
    LEFT JOIN documentos d ON d.id = m.documento_id
    LEFT JOIN traslados t ON t.id = m.traslado_id
    LEFT JOIN almacenes o ON o.id = t.origen_id
    LEFT JOIN almacenes de ON de.id = t.destino_id
    LEFT JOIN inventario_docs i ON i.id = m.inventario_doc_id`;

// Qué fue cada movimiento, dicho en palabras.
function describir(m) {
  const nota = m.nota || '';
  switch (m.tipo) {
    case 'venta':
      return { clase: 'venta', que: 'Venta', ref: m.factura_numero ? `Factura N° ${m.factura_numero}` : nota };
    case 'anulacion':
      return {
        clase: 'devolucion',
        que: /corregida/i.test(nota) ? 'Factura corregida (vuelve)' : 'Factura anulada (vuelve)',
        ref: m.factura_numero ? `Factura N° ${m.factura_numero}` : nota,
      };
    case 'devolucion':
      return { clase: 'devolucion', que: 'Devolución de cliente', ref: m.factura_numero ? `Factura N° ${m.factura_numero} · ${nota}` : nota };
    case 'traslado':
      if (/anulado/i.test(nota)) {
        return { clase: 'traslado', que: 'Traslado anulado', ref: m.traslado_numero ? `Traslado N° ${m.traslado_numero}` : nota };
      }
      return m.cantidad > 0
        ? { clase: 'traslado_entra', que: 'Traslado recibido', ref: `N° ${m.traslado_numero || '?'} desde ${m.traslado_origen || '?'}` }
        : { clase: 'traslado_sale', que: 'Traslado enviado', ref: `N° ${m.traslado_numero || '?'} a ${m.traslado_destino || '?'}` };
    case 'entrada':
      return {
        clase: 'entrada',
        que: 'Entrada',
        ref: m.doc_numero ? `Entrada N° ${m.doc_numero} · ${m.doc_motivo}` : nota || 'Entrada de mercancía',
      };
    case 'salida':
      return {
        clase: 'salida',
        que: m.doc_factura_numero ? 'Entrega de factura' : 'Salida',
        ref: m.doc_numero
          ? `Salida N° ${m.doc_numero} · ` +
            (m.doc_factura_numero ? textoFactura(m.doc_factura_numero, m.doc_factura_fecha) : m.doc_motivo)
          : nota,
      };
    default:
      if (m.doc_tipo === 'conteo' && !/anulaci/i.test(nota)) {
        return { clase: 'ajuste', que: 'Conteo físico', ref: `Conteo N° ${m.doc_numero}` };
      }
      return { clase: 'ajuste', que: 'Ajuste', ref: nota };
  }
}

function conTexto(filas) {
  return filas.map((m) => ({ ...m, ...describir(m) }));
}

// Mínimo efectivo de un producto: el propio del almacén o, si no tiene, el general del catálogo.
// (Las consultas que lo usan unen `catalogo c ON c.id = p.catalogo_id`.)
const MINIMO = 'COALESCE(p.stock_minimo, c.stock_minimo)';
// Lo vendido que falta por entregar de un producto `p` (sigue físicamente en el almacén).
const SQL_POR_ENTREGAR = `
  SELECT SUM(i.pendiente) AS pendiente FROM documento_items i JOIN documentos d ON d.id = i.documento_id
   WHERE i.producto_id = p.id AND i.pendiente > 0 AND d.tipo = 'factura' AND d.anulada = false`;

// Productos en o por debajo de su mínimo, por almacén (para las alertas).
async function bajoMinimo(pool, { almacenIds, limite = 500 }) {
  const { rows } = await pool.query(
    `SELECT p.id, p.nombre, p.unidad, p.existencias::float8 AS existencias, ${MINIMO}::float8 AS minimo,
            a.id AS almacen_id, a.nombre AS almacen
       FROM productos p JOIN almacenes a ON a.id = p.almacen_id LEFT JOIN catalogo c ON c.id = p.catalogo_id
      WHERE p.almacen_id = ANY($1::int[]) AND p.activo AND p.controla_stock AND a.activo
        AND ${MINIMO} > 0 AND p.existencias <= ${MINIMO}
      ORDER BY a.nombre, (p.existencias / NULLIF(${MINIMO}, 0)), p.nombre
      LIMIT ${Number(limite) || 500}`,
    [almacenIds]
  );
  return rows;
}

async function conteoBajoMinimo(pool, almacenIds) {
  const { rows } = await pool.query(
    `SELECT p.almacen_id, a.nombre AS almacen, COUNT(*)::int AS cuantos,
            COUNT(*) FILTER (WHERE p.existencias <= 0)::int AS agotados
       FROM productos p JOIN almacenes a ON a.id = p.almacen_id LEFT JOIN catalogo c ON c.id = p.catalogo_id
      WHERE ${almacenIds ? 'p.almacen_id = ANY($1::int[]) AND' : ''} p.activo AND p.controla_stock AND a.activo
        AND ${MINIMO} > 0 AND p.existencias <= ${MINIMO}
      GROUP BY p.almacen_id, a.nombre ORDER BY a.nombre`,
    almacenIds ? [almacenIds] : []
  );
  return rows;
}

// ---------------------------------------------------------------- existencias de hoy
async function existencias(pool, { almacenIds, buscar, filtro, conQuitados, categoria = '' }) {
  const params = [almacenIds];
  let cond = '';
  if (categoria === 'sin') cond += ' AND g.id IS NULL';
  else if (categoria) {
    params.push(Number(categoria));
    cond += ` AND g.id = $${params.length}`;
  }
  if (buscar) {
    params.push('%' + buscar + '%');
    cond += ` AND p.nombre ILIKE $${params.length}`;
  }
  if (!conQuitados) cond += ' AND p.activo = true';
  if (filtro === 'cero') cond += ' AND p.controla_stock AND p.existencias = 0';
  if (filtro === 'negativos') cond += ' AND p.controla_stock AND p.existencias < 0';
  if (filtro === 'con') cond += ' AND p.existencias > 0';
  if (filtro === 'bajo') cond += ` AND p.controla_stock AND ${MINIMO} > 0 AND p.existencias <= ${MINIMO}`;
  if (filtro === 'entregar') cond += ' AND pe.pendiente > 0';

  const { rows } = await pool.query(
    `SELECT p.id, p.nombre, p.unidad, p.existencias::float8 AS existencias, p.controla_stock, p.activo,
            COALESCE(pe.pendiente, 0)::float8 AS por_entregar, ${MINIMO}::float8 AS minimo,
            a.id AS almacen_id, a.nombre AS almacen, g.nombre AS categoria,
            u.creado_en AS ultimo_en, u.tipo AS ultimo_tipo, u.cantidad::float8 AS ultimo_cantidad
       FROM productos p
       JOIN almacenes a ON a.id = p.almacen_id
       LEFT JOIN catalogo c ON c.id = p.catalogo_id
       LEFT JOIN categorias g ON g.id = c.categoria_id
       LEFT JOIN LATERAL (
         SELECT creado_en, tipo, cantidad FROM movimientos_inventario m
          WHERE m.producto_id = p.id ORDER BY m.creado_en DESC, m.id DESC LIMIT 1
       ) u ON true
       LEFT JOIN LATERAL (${SQL_POR_ENTREGAR}) pe ON true
      WHERE p.almacen_id = ANY($1::int[]) ${cond}
      ORDER BY a.nombre, g.nombre NULLS LAST, p.nombre
      LIMIT 3000`,
    params
  );

  const { rows: tot } = await pool.query(
    `SELECT COUNT(*)::int AS productos,
            COUNT(*) FILTER (WHERE p.existencias > 0)::int AS con,
            COUNT(*) FILTER (WHERE p.controla_stock AND p.existencias = 0)::int AS cero,
            COUNT(*) FILTER (WHERE p.controla_stock AND p.existencias < 0)::int AS negativos,
            COUNT(*) FILTER (WHERE p.controla_stock AND ${MINIMO} > 0 AND p.existencias <= ${MINIMO})::int AS bajo,
            COUNT(*) FILTER (WHERE pe.pendiente > 0)::int AS entregar,
            COALESCE(SUM(p.existencias) FILTER (WHERE p.existencias > 0), 0)::float8 AS unidades
       FROM productos p LEFT JOIN catalogo c ON c.id = p.catalogo_id
       LEFT JOIN LATERAL (${SQL_POR_ENTREGAR}) pe ON true
      WHERE p.almacen_id = ANY($1::int[]) AND p.activo = true`,
    [almacenIds]
  );
  return { productos: rows, totales: tot[0] };
}

// ---------------------------------------------------------------- lo que pasó entre dos fechas
async function resumenPorProducto(pool, { almacenIds, desde, hasta, buscar, todos }) {
  const params = [almacenIds, desde, hasta];
  let cond = '';
  if (buscar) {
    params.push('%' + buscar + '%');
    cond = ` AND p.nombre ILIKE $${params.length}`;
  }
  const enRango = (extra = '') => `COALESCE(SUM(m.cantidad) FILTER (WHERE m.dia BETWEEN $2 AND $3 ${extra}), 0)::float8`;
  const { rows } = await pool.query(
    `WITH m AS (
       SELECT m.producto_id, m.tipo, m.cantidad, m.nota, ${DIA} AS dia
         FROM movimientos_inventario m JOIN productos p ON p.id = m.producto_id
        WHERE p.almacen_id = ANY($1::int[])
     )
     SELECT p.id, p.nombre, p.unidad, a.nombre AS almacen, p.existencias::float8 AS existencias,
            p.controla_stock, p.activo,
            COALESCE(SUM(m.cantidad) FILTER (WHERE m.dia > $3), 0)::float8 AS despues,
            ${enRango()} AS neto,
            ${enRango("AND m.tipo = 'entrada'")} AS entradas,
            ${enRango("AND m.tipo = 'venta'")} AS ventas,
            ${enRango("AND m.tipo IN ('anulacion','devolucion')")} AS devueltas,
            ${enRango("AND m.tipo = 'traslado' AND m.cantidad > 0")} AS traslados_entran,
            ${enRango("AND m.tipo = 'traslado' AND m.cantidad < 0")} AS traslados_salen,
            ${enRango("AND m.tipo = 'salida'")} AS salidas,
            ${enRango("AND m.tipo = 'ajuste'")} AS ajustes,
            COUNT(m.*) FILTER (WHERE m.dia BETWEEN $2 AND $3)::int AS movimientos
       FROM productos p
       JOIN almacenes a ON a.id = p.almacen_id
       LEFT JOIN m ON m.producto_id = p.id
      WHERE p.almacen_id = ANY($1::int[]) ${cond}
      GROUP BY p.id, a.nombre
      ${todos ? 'HAVING p.activo OR COUNT(m.*) FILTER (WHERE m.dia BETWEEN $2 AND $3) > 0' : 'HAVING COUNT(m.*) FILTER (WHERE m.dia BETWEEN $2 AND $3) > 0'}
      ORDER BY a.nombre, p.nombre`,
    params
  );

  const filas = rows.map((r) => {
    const final = r.existencias - r.despues;
    return {
      ...r,
      saldo_final: final,
      saldo_inicial: final - r.neto,
      // En positivo para leer fácil: lo que salió por cada camino.
      vendido: -(r.ventas + r.devueltas),
      enviado: -r.traslados_salen,
      salido: -r.salidas,
    };
  });
  const suma = (k) => filas.reduce((t, f) => t + f[k], 0);
  return {
    filas,
    totales: {
      entradas: suma('entradas'),
      vendido: suma('vendido'),
      traslados_entran: suma('traslados_entran'),
      enviado: suma('enviado'),
      salido: suma('salido'),
      ajustes: suma('ajustes'),
      movimientos: suma('movimientos'),
    },
  };
}

// Cada movimiento, uno por uno.
async function detalleMovimientos(pool, { almacenIds, desde, hasta, buscar, clase }) {
  const params = [almacenIds, desde, hasta];
  let cond = '';
  if (buscar) {
    params.push('%' + buscar + '%');
    cond += ` AND p.nombre ILIKE $${params.length}`;
  }
  const { rows } = await pool.query(
    `${SQL_MOVIMIENTO}
      WHERE p.almacen_id = ANY($1::int[]) AND ${DIA} BETWEEN $2 AND $3 ${cond}
      ORDER BY m.creado_en DESC, m.id DESC
      LIMIT 3000`,
    params
  );
  const filas = conTexto(rows);
  return clase ? filas.filter((f) => f.clase === clase || (clase === 'traslado' && f.clase.startsWith('traslado'))) : filas;
}

// ---------------------------------------------------------------- kardex de un producto
async function kardexProducto(pool, { productoId, desde, hasta }) {
  const { rows: prod } = await pool.query(
    `SELECT p.id, p.nombre, p.unidad, p.existencias::float8 AS existencias, p.controla_stock, p.activo,
            p.almacen_id, a.nombre AS almacen, p.precio_costo::float8 AS costo
       FROM productos p JOIN almacenes a ON a.id = p.almacen_id WHERE p.id = $1`,
    [productoId]
  );
  if (prod.length === 0) return null;
  const p = prod[0];

  const [{ rows: despues }, { rows: movs }] = await Promise.all([
    pool.query(
      `SELECT COALESCE(SUM(m.cantidad), 0)::float8 AS s FROM movimientos_inventario m
        WHERE m.producto_id = $1 AND ${DIA} > $2`,
      [productoId, hasta]
    ),
    pool.query(`${SQL_MOVIMIENTO} WHERE m.producto_id = $1 AND ${DIA} BETWEEN $2 AND $3 ORDER BY m.creado_en, m.id`, [
      productoId,
      desde,
      hasta,
    ]),
  ]);

  const saldoFinal = p.existencias - despues[0].s;
  const neto = movs.reduce((t, m) => t + m.cantidad, 0);
  let saldo = saldoFinal - neto;
  const saldoInicial = saldo;
  const lineas = conTexto(movs).map((m) => {
    saldo += m.cantidad;
    return { ...m, saldo };
  });

  const suma = (fn) => lineas.filter(fn).reduce((t, m) => t + m.cantidad, 0);
  return {
    producto: p,
    saldoInicial,
    saldoFinal,
    lineas,
    resumen: {
      entradas: suma((m) => m.clase === 'entrada'),
      vendido: -suma((m) => m.clase === 'venta' || m.clase === 'devolucion'),
      recibido: suma((m) => m.clase === 'traslado_entra'),
      enviado: -suma((m) => m.clase === 'traslado_sale'),
      salidas: -suma((m) => m.clase === 'salida'),
      ajustes: suma((m) => m.clase === 'ajuste' || m.clase === 'traslado'),
    },
  };
}

// ---------------------------------------------------------------- documentos de inventario
async function siguienteNumero(client, almacenId, tipo) {
  await client.query('SELECT id FROM almacenes WHERE id = $1 FOR UPDATE', [almacenId]);
  const { rows } = await client.query(
    'SELECT COALESCE(MAX(numero), 0) + 1 AS n FROM inventario_docs WHERE almacen_id = $1 AND tipo = $2',
    [almacenId, tipo]
  );
  return rows[0].n;
}

async function productosDelAlmacen(client, almacenId, ids) {
  const { rows } = await client.query(
    `SELECT id, nombre, unidad, existencias::float8 AS existencias, controla_stock
       FROM productos WHERE almacen_id = $1 AND id = ANY($2::int[]) FOR UPDATE`,
    [almacenId, ids]
  );
  return new Map(rows.map((p) => [p.id, p]));
}

// La factura de referencia de una entrega: número y fecha, escritos a mano. Obligatorios.
function leerFactura(f) {
  const numero = String((f && f.numero) || '')
    .trim()
    .replace(/^(n[°ºo.]*|#)\s*/i, '')
    .replace(/\s+/g, ' ')
    .toUpperCase()
    .slice(0, 40);
  const fecha = String((f && f.fecha) || '').trim();
  if (!numero) throw new Error('Escribe el número de la factura que se está entregando.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha + 'T12:00:00Z'))) {
    throw new Error('Escribe la fecha de la factura que se está entregando.');
  }
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: ZONA });
  if (fecha > hoy) throw new Error('La fecha de la factura no puede ser después de hoy.');
  if (fecha < '2000-01-01') throw new Error('Revisa la fecha de la factura.');
  return { numero, fecha };
}

async function revisarFactura(client, almacenId, fac) {
  const avisos = [];
  let docId = null;
  if (/^\d{1,9}$/.test(fac.numero)) {
    const { rows } = await client.query(
      `SELECT id, numero, fecha, anulada, cliente FROM documentos
        WHERE almacen_id = $1 AND tipo = 'factura' AND numero = $2`,
      [almacenId, Number(fac.numero)]
    );
    if (rows.length) {
      const d = rows[0];
      docId = d.id;
      const cliente = d.cliente ? ` (cliente: ${d.cliente})` : '';
      const { rows: pend } = await client.query(
        'SELECT COALESCE(SUM(pendiente),0)::float8 AS p FROM documento_items WHERE documento_id = $1',
        [d.id]
      );
      if (!d.anulada && pend[0].p > 0) {
        throw new Error(
          `La factura N° ${d.numero} tiene material marcado «por entregar» en el sistema. ` +
            'Entrégala desde Entregas → «Facturas por entregar», no por aquí.'
        );
      }
      if (d.anulada) {
        avisos.push(`La factura N° ${d.numero} del sistema${cliente} está ANULADA.`);
      } else {
        avisos.push(
          `La factura N° ${d.numero} del ${fechaCorta(d.fecha)} está en el sistema${cliente}` +
            ' y ya descontó esos productos del inventario cuando se facturó.' +
            ' Solo registra esta salida si esa mercancía todavía estaba contada en el inventario.'
        );
      }
      if (iso(d.fecha) !== fac.fecha) {
        avisos.push(`Ojo: en el sistema esa factura tiene otra fecha (${fechaCorta(d.fecha)}).`);
      }
    }
  }
  const { rows: antes } = await client.query(
    `SELECT numero, creado_en FROM inventario_docs
      WHERE almacen_id = $1 AND tipo = 'salida' AND anulado = false AND lower(factura_numero) = lower($2)
      ORDER BY numero`,
    [almacenId, fac.numero]
  );
  if (antes.length) {
    avisos.push(
      `Ya se registró ${antes.length === 1 ? 'la salida' : 'las salidas'} N° ${antes.map((a) => a.numero).join(', ')}` +
        ` para la factura ${fac.numero}. Sigue solo si es otra parte de la mercancía.`
    );
  }
  return { avisos, docId };
}

// Entrada o salida de mercancía con varias líneas. Todo o nada.
// Costo promedio ponderado. Se llama DESPUÉS de sumar lo recibido a las existencias:
// lo que hay ahora (S) incluye las q unidades que entraron a costo c; las demás venían
// con el costo de antes (a). Si no había costo, o ya se vendió casi todo, queda c.
async function aplicarCostoPromedio(client, productoId, q, c) {
  const { rows } = await client.query(
    'SELECT existencias::float8 AS s, precio_costo::float8 AS a FROM productos WHERE id = $1 FOR UPDATE',
    [productoId]
  );
  if (!rows.length) return null;
  const { s, a } = rows[0];
  const nuevo = a > 0 && s > q ? a + (q * (c - a)) / s : c;
  const redondo = Math.round(nuevo * 100) / 100;
  if (redondo !== a) await client.query('UPDATE productos SET precio_costo = $1 WHERE id = $2', [redondo, productoId]);
  return { antes: a, despues: redondo };
}

async function registrarMovimiento(pool, { almacenId, tipo, motivo, nota, lineas, usuarioId, factura, confirmado, compra }) {
  if (!['entrada', 'salida'].includes(tipo)) throw new Error('Tipo de movimiento no válido.');
  const esEntrega = tipo === 'salida' && motivo === MOTIVO_ENTREGA;
  if (!esEntrega && !MOTIVOS[tipo].includes(motivo)) throw new Error('Escoge el motivo.');
  if (motivo === 'Otro' && !String(nota || '').trim()) throw new Error('Si el motivo es «Otro», escribe en la nota qué pasó.');
  const fac = esEntrega ? leerFactura(factura) : null;

  // El mismo producto dos veces en la hoja se suma en una sola línea.
  const juntas = new Map();
  const costos = new Map();
  for (const l of lineas || []) {
    const id = Number(l.producto_id);
    const cant = Number(l.cantidad);
    if (!id) continue;
    if (!(cant > 0)) throw new Error('Todas las cantidades tienen que ser mayores que cero.');
    juntas.set(id, (juntas.get(id) || 0) + cant);
    if (compra && l.costo_unit !== undefined && l.costo_unit !== null && l.costo_unit !== '') {
      const c = Number(l.costo_unit);
      if (!(c >= 0)) throw new Error('Los costos tienen que ser números mayores o iguales a cero.');
      costos.set(id, c);
    }
  }
  if (juntas.size === 0) throw new Error('Agrega al menos un producto.');
  const esCompra = tipo === 'entrada' && motivo === MOTIVO_COMPRA;
  if (esCompra && !(compra && compra.proveedorId)) throw new Error('Una compra necesita el proveedor.');
  if (esCompra && !String(compra.factura || '').trim()) throw new Error('Escribe el número de la factura del proveedor.');
  const conCostos = esCompra && costos.size === juntas.size;
  // Cómo se paga la dice la administración; si recibe otra persona queda por definir.
  const cond = (compra && compra.condiciones) || { forma: 'pendiente', vence: null, total: null };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const numero = await siguienteNumero(client, almacenId, tipo);
    const productos = await productosDelAlmacen(client, almacenId, [...juntas.keys()]);

    for (const [id, cant] of juntas) {
      const p = productos.get(id);
      if (!p) throw new Error('Uno de los productos no es de este almacén.');
      if (!p.controla_stock) throw new Error(`«${p.nombre}» no lleva control de inventario.`);
      if (tipo === 'salida' && cant > p.existencias) {
        throw new Error(
          `No hay suficiente «${p.nombre}»: el sistema dice ${p.existencias} ${p.unidad} y estás sacando ${cant}. ` +
            (esEntrega
              ? 'Avisa a inventario para que haga un conteo de ese producto.'
              : 'Si el sistema está mal, haz primero un conteo físico.')
        );
      }
    }

    // Entrega de factura: si esa factura ya está en el sistema (ya descontó inventario al
    // facturarse) o ya se entregó antes, se avisa y la persona decide si sigue.
    let facturaDocId = null;
    if (fac) {
      const r = await revisarFactura(client, almacenId, fac);
      facturaDocId = r.docId;
      if (r.avisos.length && !confirmado) {
        const e = new Error(r.avisos.join(' '));
        e.aviso = true;
        throw e;
      }
    }

    // La misma factura del mismo proveedor dos veces casi siempre es un error: se avisa.
    if (esCompra && !confirmado) {
      const { rows: ya } = await client.query(
        `SELECT d.numero, a.nombre AS almacen FROM inventario_docs d JOIN almacenes a ON a.id = d.almacen_id
          WHERE d.proveedor_id = $1 AND lower(btrim(d.factura_proveedor)) = lower(btrim($2))
            AND d.motivo = $3 AND d.anulado = false ORDER BY d.id LIMIT 1`,
        [compra.proveedorId, String(compra.factura).trim().slice(0, 60), MOTIVO_COMPRA]
      );
      if (ya.length) {
        const e = new Error(
          `La factura ${String(compra.factura).trim()} de ese proveedor ya está registrada: entrada N° ${ya[0].numero} de ${ya[0].almacen}.`
        );
        e.aviso = true;
        throw e;
      }
    }

    const { rows: doc } = await client.query(
      `INSERT INTO inventario_docs (almacen_id, tipo, numero, motivo, nota, registrado_por,
                                    factura_numero, factura_fecha, factura_doc_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [
        almacenId,
        tipo,
        numero,
        motivo,
        String(nota || '').trim().slice(0, 300) || null,
        usuarioId,
        fac ? fac.numero : null,
        fac ? fac.fecha : null,
        facturaDocId,
      ]
    );
    const docId = doc[0].id;
    const signo = tipo === 'entrada' ? 1 : -1;
    if (esCompra) {
      await client.query(
        `UPDATE inventario_docs SET proveedor_id = $2, factura_proveedor = $3, fecha_factura = $4,
                costo_total = $5, costos_completos = $6, costos_por = $7, costos_en = CASE WHEN $6 THEN now() END,
                forma_compra = $8, vence = $9, total_factura = $10
          WHERE id = $1`,
        [
          docId,
          compra.proveedorId,
          String(compra.factura).trim().slice(0, 60),
          /^\d{4}-\d{2}-\d{2}$/.test(String(compra.fecha || '')) ? compra.fecha : null,
          conCostos ? [...juntas].reduce((t, [id, cant]) => t + cant * costos.get(id), 0) : null,
          conCostos,
          conCostos ? usuarioId : null,
          cond.forma,
          cond.vence,
          cond.total,
        ]
      );
    }

    for (const [id, cant] of juntas) {
      const p = productos.get(id);
      const costo = conCostos ? costos.get(id) : null;
      await client.query(
        `INSERT INTO inventario_doc_lineas (doc_id, producto_id, descripcion, unidad, cantidad, costo_unit) VALUES ($1,$2,$3,$4,$5,$6)`,
        [docId, id, p.nombre, p.unidad, signo * cant, costo]
      );
      await client.query('UPDATE productos SET existencias = existencias + $1, actualizado_en = now() WHERE id = $2', [
        signo * cant,
        id,
      ]);
      if (conCostos) {
        const r = await aplicarCostoPromedio(client, id, cant, costo);
        if (r) {
          await client.query('UPDATE inventario_doc_lineas SET costo_antes = $3, costo_despues = $4 WHERE doc_id = $1 AND producto_id = $2', [
            docId, id, r.antes, r.despues,
          ]);
        }
      }
      await client.query(
        `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, nota, registrado_por, inventario_doc_id, costo_unit)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          id,
          tipo,
          signo * cant,
          `${NOMBRE_DOC[tipo]} N° ${numero}: ` +
            (fac
              ? `${MOTIVO_ENTREGA} · ${textoFactura(fac.numero, fac.fecha)}`
              : esCompra
                ? `${motivo} · ${compra.proveedorNombre || 'proveedor'} · factura ${String(compra.factura).trim()}`
                : motivo),
          usuarioId,
          docId,
          costo,
        ]
      );
    }

    if (esCompra) {
      await client.query(
        `INSERT INTO bitacora (usuario_id, tipo, tabla, registro_id, almacen_id, etiqueta, cambios)
         VALUES ($1, 'compra', 'inventario_docs', $2, $3, $4, $5)`,
        [
          usuarioId,
          docId,
          almacenId,
          `Entrada N° ${numero}`,
          JSON.stringify({
            texto:
              `${compra.proveedorNombre || 'Proveedor'}, factura ${String(compra.factura).trim()}: ${juntas.size} producto(s)` +
              (conCostos ? `, total $ ${[...juntas].reduce((t, [id, cant]) => t + cant * costos.get(id), 0).toLocaleString('es-CO')}` : ', costos pendientes'),
          }),
        ]
      );
    }
    await client.query('COMMIT');
    return { id: docId, numero };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Conteo físico: lo contado manda. La diferencia con el sistema queda como ajuste.
async function registrarConteo(pool, { almacenId, nota, lineas, usuarioId }) {
  const contados = new Map();
  for (const l of lineas || []) {
    const id = Number(l.producto_id);
    if (!id || l.contado === '' || l.contado === null || l.contado === undefined) continue;
    const c = Number(l.contado);
    if (!Number.isFinite(c) || c < 0) throw new Error('Las cantidades contadas no pueden ser negativas.');
    contados.set(id, c);
  }
  if (contados.size === 0) throw new Error('Escribe lo contado de al menos un producto.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const numero = await siguienteNumero(client, almacenId, 'conteo');
    const productos = await productosDelAlmacen(client, almacenId, [...contados.keys()]);
    const { rows: doc } = await client.query(
      `INSERT INTO inventario_docs (almacen_id, tipo, numero, motivo, nota, registrado_por)
       VALUES ($1,'conteo',$2,'Conteo físico',$3,$4) RETURNING id`,
      [almacenId, numero, String(nota || '').trim().slice(0, 300) || null, usuarioId]
    );
    const docId = doc[0].id;

    // Lo vendido que todavía no se ha entregado sigue en el almacén: se cuenta. Por eso lo
    // contado se compara con el FÍSICO (disponible + por entregar) y el disponible queda en
    // contado − por entregar.
    const porEntregar = await pendientePorProducto(client, [...contados.keys()]);

    let diferencias = 0;
    for (const [id, contado] of contados) {
      const p = productos.get(id);
      if (!p) throw new Error('Uno de los productos no es de este almacén.');
      if (!p.controla_stock) throw new Error(`«${p.nombre}» no lleva control de inventario.`);
      const pend = porEntregar.get(id) || 0;
      const fisico = p.existencias + pend;
      const diferencia = Math.round((contado - fisico) * 1000) / 1000;
      await client.query(
        `INSERT INTO inventario_doc_lineas (doc_id, producto_id, descripcion, unidad, cantidad, sistema, contado)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [docId, id, p.nombre, p.unidad, diferencia, fisico, contado]
      );
      if (diferencia !== 0) {
        diferencias++;
        await client.query('UPDATE productos SET existencias = $1, actualizado_en = now() WHERE id = $2', [contado - pend, id]);
        await client.query(
          `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, nota, registrado_por, inventario_doc_id)
           VALUES ($1,'ajuste',$2,$3,$4,$5)`,
          [
            id,
            diferencia,
            `Conteo N° ${numero}: sistema ${fisico}${pend ? ` (con ${pend} por entregar)` : ''}, contado ${contado}`,
            usuarioId,
            docId,
          ]
        );
      }
    }
    await client.query('COMMIT');
    return { id: docId, numero, contados: contados.size, diferencias };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Al anular una compra, el costo promedio vuelve a ser el de antes de ella. Solo se puede con
// certeza si nadie lo cambió después (otra compra, un costo puesto a mano); si no, se deja
// como está y se devuelve el nombre del producto para que la administración lo revise.
async function devolverCostos(client, doc, lineas) {
  const revisar = [];
  if (doc.motivo !== MOTIVO_COMPRA || !doc.costos_completos) return revisar;
  for (const l of lineas) {
    const { rows } = await client.query(
      `SELECT p.precio_costo::float8 AS costo,
              EXISTS (SELECT 1 FROM inventario_doc_lineas x JOIN inventario_docs d ON d.id = x.doc_id
                       WHERE x.producto_id = p.id AND d.motivo = $2 AND d.costos_completos AND d.anulado = false
                         AND (d.costos_en, d.id) > (SELECT y.costos_en, y.id FROM inventario_docs y WHERE y.id = $3)) AS otra_despues
         FROM productos p WHERE p.id = $1 FOR UPDATE OF p`,
      [l.producto_id, MOTIVO_COMPRA, doc.id]
    );
    if (!rows.length) continue;
    // Compras de antes de esta versión: no se sabe qué costo había.
    if (l.costo_antes === null || l.costo_despues === null) {
      revisar.push(l.descripcion);
      continue;
    }
    const antes = Number(l.costo_antes);
    const despues = Number(l.costo_despues);
    if (antes === despues) continue;
    // Sin costo anterior, el de la compra sigue siendo mejor dato que cero.
    if (rows[0].otra_despues || rows[0].costo !== despues || !(antes > 0)) {
      revisar.push(l.descripcion);
      continue;
    }
    await client.query('UPDATE productos SET precio_costo = $1 WHERE id = $2', [antes, l.producto_id]);
  }
  return revisar;
}

// Anular un documento: se devuelve exactamente lo que movió, con su propio movimiento.
async function anularDocumento(pool, { docId, almacenIds, usuarioId }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT * FROM inventario_docs WHERE id = $1 AND almacen_id = ANY($2::int[]) FOR UPDATE',
      [docId, almacenIds]
    );
    if (rows.length === 0) throw new Error('Documento no encontrado.');
    const doc = rows[0];
    if (doc.anulado) throw new Error('Ese documento ya estaba anulado.');
    const { rows: conPagos } = await client.query(
      `SELECT 1 FROM pagos_proveedor_facturas x JOIN pagos_proveedor p ON p.id = x.pago_id
        WHERE x.doc_id = $1 AND p.anulado = false LIMIT 1`,
      [docId]
    );
    if (conPagos.length) {
      throw new Error('Esta compra tiene pagos al proveedor. La administración debe anular esos pagos primero.');
    }

    const { rows: lineas } = await client.query(
      'SELECT * FROM inventario_doc_lineas WHERE doc_id = $1 AND producto_id IS NOT NULL AND cantidad <> 0',
      [docId]
    );
    for (const l of lineas) {
      await client.query('UPDATE productos SET existencias = existencias - $1, actualizado_en = now() WHERE id = $2', [
        l.cantidad,
        l.producto_id,
      ]);
      await client.query(
        `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, nota, registrado_por, inventario_doc_id)
         VALUES ($1,'ajuste',$2,$3,$4,$5)`,
        [l.producto_id, -Number(l.cantidad), `Anulación de ${NOMBRE_DOC[doc.tipo]} N° ${doc.numero}`, usuarioId, docId]
      );
    }
    const costosPorRevisar = await devolverCostos(client, doc, lineas);
    await client.query('UPDATE inventario_docs SET anulado = true, anulado_por = $1, anulado_en = now() WHERE id = $2', [
      usuarioId,
      docId,
    ]);
    if (doc.motivo === MOTIVO_COMPRA) {
      await client.query(
        `INSERT INTO bitacora (usuario_id, tipo, tabla, registro_id, almacen_id, etiqueta, cambios)
         VALUES ($1, 'compra_anulada', 'inventario_docs', $2, $3, $4, $5)`,
        [
          usuarioId,
          docId,
          doc.almacen_id,
          `Entrada N° ${doc.numero}`,
          JSON.stringify({
            texto:
              `Factura ${doc.factura_proveedor || '—'} anulada` +
              (costosPorRevisar.length ? `. Costo por revisar: ${costosPorRevisar.join(', ')}` : ''),
          }),
        ]
      );
    }
    await client.query('COMMIT');
    return { ...doc, costosPorRevisar };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function listarDocumentos(pool, { almacenIds, desde, hasta, tipo }) {
  const params = [almacenIds, desde, hasta];
  let cond = '';
  if (tipo) {
    params.push(tipo);
    cond = ` AND d.tipo = $${params.length}`;
  }
  const { rows } = await pool.query(
    `SELECT d.*, a.nombre AS almacen, u.nombre AS quien, ua.nombre AS anulado_quien,
            (SELECT COUNT(*) FROM inventario_doc_lineas l WHERE l.doc_id = d.id)::int AS lineas,
            (SELECT COALESCE(SUM(ABS(l.cantidad)),0) FROM inventario_doc_lineas l WHERE l.doc_id = d.id)::float8 AS unidades
       FROM inventario_docs d
       JOIN almacenes a ON a.id = d.almacen_id
       LEFT JOIN usuarios u ON u.id = d.registrado_por
       LEFT JOIN usuarios ua ON ua.id = d.anulado_por
      WHERE d.almacen_id = ANY($1::int[])
        AND (d.creado_en AT TIME ZONE '${ZONA}')::date BETWEEN $2 AND $3 ${cond}
      ORDER BY d.creado_en DESC
      LIMIT 2000`,
    params
  );
  return rows;
}

async function cargarDocumento(pool, { docId, almacenIds }) {
  const { rows } = await pool.query(
    `SELECT d.*, a.nombre AS almacen, u.nombre AS quien, ua.nombre AS anulado_quien
       FROM inventario_docs d
       JOIN almacenes a ON a.id = d.almacen_id
       LEFT JOIN usuarios u ON u.id = d.registrado_por
       LEFT JOIN usuarios ua ON ua.id = d.anulado_por
      WHERE d.id = $1 AND d.almacen_id = ANY($2::int[])`,
    [docId, almacenIds]
  );
  if (rows.length === 0) return null;
  const { rows: lineas } = await pool.query(
    `SELECT l.*, l.cantidad::float8 AS cantidad, l.sistema::float8 AS sistema, l.contado::float8 AS contado
       FROM inventario_doc_lineas l WHERE l.doc_id = $1 ORDER BY l.descripcion`,
    [docId]
  );
  return { doc: rows[0], lineas };
}

// ---------------------------------------------------------------- Excel
const iso = (d) => {
  if (!d) return '';
  if (d instanceof Date) {
    const dos = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
  }
  return String(d).slice(0, 10);
};
const hora = (d) =>
  d ? new Date(d).toLocaleString('es-CO', { timeZone: ZONA, dateStyle: 'short', timeStyle: 'short' }) : '';

function libro(hojas) {
  const l = XLSX.utils.book_new();
  for (const { nombre, filas, anchos } of hojas) {
    const h = XLSX.utils.json_to_sheet(filas.length ? filas : [{ '': 'Sin datos' }]);
    if (anchos) h['!cols'] = anchos.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(l, h, nombre.slice(0, 31));
  }
  return XLSX.write(l, { type: 'buffer', bookType: 'xlsx' });
}

function existenciasExcel(productos) {
  return libro([
    {
      nombre: 'Existencias',
      filas: productos.map((p) => ({
        almacen: p.almacen,
        producto: p.nombre,
        unidad: p.unidad,
        existencias: p.controla_stock ? p.existencias : 'sin control',
        ultimo_movimiento: hora(p.ultimo_en),
      })),
      anchos: [20, 40, 10, 12, 18],
    },
  ]);
}

function movimientosExcel(resumen, detalle) {
  return libro([
    {
      nombre: 'Resumen por producto',
      filas: resumen.filas.map((f) => ({
        almacen: f.almacen,
        producto: f.nombre,
        unidad: f.unidad,
        saldo_inicial: f.saldo_inicial,
        entradas: f.entradas,
        traslados_recibidos: f.traslados_entran,
        vendido: f.vendido,
        traslados_enviados: f.enviado,
        salidas: f.salido,
        ajustes: f.ajustes,
        saldo_final: f.saldo_final,
      })),
      anchos: [18, 36, 9, 12, 10, 18, 10, 17, 10, 10, 12],
    },
    {
      nombre: 'Movimiento por movimiento',
      filas: detalle.map((m) => ({
        fecha: hora(m.creado_en),
        almacen: m.almacen,
        producto: m.producto,
        que_paso: m.que,
        referencia: m.ref,
        cantidad: m.cantidad,
        quien: m.quien || '',
      })),
      anchos: [16, 18, 36, 24, 34, 10, 18],
    },
  ]);
}

function kardexExcel(k) {
  const filas = [
    { fecha: '', que_paso: 'Saldo inicial', referencia: '', entra: '', sale: '', saldo: k.saldoInicial, quien: '' },
    ...k.lineas.map((m) => ({
      fecha: hora(m.creado_en),
      que_paso: m.que,
      referencia: m.ref,
      entra: m.cantidad > 0 ? m.cantidad : '',
      sale: m.cantidad < 0 ? -m.cantidad : '',
      saldo: m.saldo,
      quien: m.quien || '',
    })),
    { fecha: '', que_paso: 'Saldo final', referencia: '', entra: '', sale: '', saldo: k.saldoFinal, quien: '' },
  ];
  return libro([{ nombre: 'Kardex', filas, anchos: [16, 24, 36, 9, 9, 10, 18] }]);
}

module.exports = {
  MINIMO,
  bajoMinimo,
  conteoBajoMinimo,
  MOTIVOS,
  MOTIVO_ENTREGA,
  NOMBRE_DOC,
  textoFactura,
  describir,
  existencias,
  resumenPorProducto,
  detalleMovimientos,
  kardexProducto,
  registrarMovimiento,
  aplicarCostoPromedio,
  MOTIVO_COMPRA,
  registrarConteo,
  anularDocumento,
  listarDocumentos,
  cargarDocumento,
  existenciasExcel,
  movimientosExcel,
  kardexExcel,
  iso,
};
