/* Material pendiente por entregar.

   Una factura puede quedar con material por entregar: el cliente pagó, pero se lleva todo
   o una parte después. La venta descuenta del inventario DISPONIBLE al facturar (como
   siempre); lo que falta por entregar sigue físicamente en el almacén:

     disponible   = productos.existencias           (lo que se puede vender)
     por entregar = documento_items.pendiente        (vendido, todavía en el almacén)
     físico       = disponible + por entregar        (lo que hay que encontrar al contar)

   Cada entrega (total o parcial) queda numerada, con quién recibió, y baja lo pendiente.
   Las entregas no mueven el disponible: eso ya se descontó al facturar. */

const ZONA = process.env.ZONA_HORARIA || 'America/Bogota';

// Por entregar de cada producto (de facturas vigentes). Map producto_id -> cantidad.
async function pendientePorProducto(db, productoIds) {
  if (!productoIds || productoIds.length === 0) return new Map();
  const { rows } = await db.query(
    `SELECT i.producto_id, SUM(i.pendiente)::float8 AS pendiente
       FROM documento_items i JOIN documentos d ON d.id = i.documento_id
      WHERE i.producto_id = ANY($1::int[]) AND i.pendiente > 0
        AND d.tipo = 'factura' AND d.anulada = false
      GROUP BY i.producto_id`,
    [productoIds]
  );
  return new Map(rows.map((r) => [r.producto_id, r.pendiente]));
}

// Facturas de un almacén que todavía tienen material por entregar.
async function facturasPendientes(pool, { almacenId, buscar }) {
  const params = [almacenId];
  let cond = '';
  const q = String(buscar || '').trim().slice(0, 60);
  if (q) {
    params.push(q);
    cond = ` AND (d.numero::text = $2 OR d.cliente ILIKE '%' || $2 || '%')`;
  }
  const { rows } = await pool.query(
    `SELECT d.id, d.almacen_id, d.numero, d.fecha, d.cliente, d.total,
            SUM(i.pendiente)::float8 AS pendiente,
            COUNT(*) FILTER (WHERE i.pendiente > 0)::int AS lineas,
            string_agg(CASE WHEN i.pendiente > 0 THEN i.descripcion || COALESCE(' · ' || i.color, '') || ' (' || rtrim(rtrim(i.pendiente::text, '0'), '.') || ')' END,
                       ', ' ORDER BY i.id) AS resumen,
            (SELECT COUNT(*) FROM entregas e WHERE e.documento_id = d.id AND e.anulada = false)::int AS entregas
       FROM documentos d JOIN documento_items i ON i.documento_id = d.id
      WHERE d.almacen_id = $1 AND d.tipo = 'factura' AND d.anulada = false ${cond}
      GROUP BY d.id
     HAVING SUM(i.pendiente) > 0
      ORDER BY d.fecha, d.numero
      LIMIT 500`,
    params
  );
  return rows;
}

// Estado de entrega de una factura, para mostrarla y para el formulario de entrega.
async function cargarFactura(pool, { almacenId, documentoId }) {
  const { rows } = await pool.query(
    `SELECT d.*, u.nombre AS vendedor FROM documentos d LEFT JOIN usuarios u ON u.id = d.registrado_por
      WHERE d.id = $1 AND d.almacen_id = $2 AND d.tipo = 'factura'`,
    [documentoId, almacenId]
  );
  if (!rows.length) return null;
  const [items, entregas] = await Promise.all([
    pool.query(
      `SELECT i.id, i.producto_id, i.descripcion, i.detalle, i.color, i.cantidad::float8 AS cantidad,
              i.pendiente::float8 AS pendiente, COALESCE(p.unidad, 'unidad') AS unidad,
              COALESCE(p.controla_stock, false) AS controla_stock,
              COALESCE((SELECT SUM(el.cantidad) FROM entrega_lineas el JOIN entregas e ON e.id = el.entrega_id
                         WHERE el.item_id = i.id AND e.anulada = false), 0)::float8 AS entregado_despues
         FROM documento_items i LEFT JOIN productos p ON p.id = i.producto_id
        WHERE i.documento_id = $1 ORDER BY i.id`,
      [documentoId]
    ),
    listarEntregas(pool, { almacenIds: [almacenId], documentoId }),
  ]);
  return { doc: rows[0], items: items.rows, entregas };
}

function textoCant(n) {
  return Number(n).toLocaleString('es-CO', { maximumFractionDigits: 3 });
}

// Registrar una entrega: { item_id: cantidad }. Todo o nada.
async function registrarEntrega(pool, { almacenId, documentoId, lineas, recibe, nota, usuarioId }) {
  const pedidas = new Map();
  for (const l of lineas || []) {
    const id = Number(l.item_id);
    const c = Number(l.cantidad);
    if (!id || !c) continue;
    if (!(c > 0)) throw new Error('Las cantidades a entregar tienen que ser mayores que cero.');
    pedidas.set(id, (pedidas.get(id) || 0) + c);
  }
  if (pedidas.size === 0) throw new Error('Escribe cuánto se entrega de al menos un producto.');
  const quien = String(recibe || '').trim().slice(0, 120);
  if (!quien) throw new Error('Escribe quién recibe el material.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: docs } = await client.query(
      `SELECT * FROM documentos WHERE id = $1 AND almacen_id = $2 AND tipo = 'factura' FOR UPDATE`,
      [documentoId, almacenId]
    );
    if (!docs.length) throw new Error('Factura no encontrada.');
    const doc = docs[0];
    if (doc.anulada) throw new Error('Esa factura está anulada.');

    const { rows: items } = await client.query(
      `SELECT i.id, i.producto_id, i.descripcion || COALESCE(' · ' || i.color, '') AS descripcion,
              i.pendiente::float8 AS pendiente, COALESCE(p.unidad,'unidad') AS unidad
         FROM documento_items i LEFT JOIN productos p ON p.id = i.producto_id
        WHERE i.documento_id = $1 AND i.id = ANY($2::int[]) FOR UPDATE OF i`,
      [documentoId, [...pedidas.keys()]]
    );
    const porId = new Map(items.map((i) => [i.id, i]));
    for (const [id, c] of pedidas) {
      const i = porId.get(id);
      if (!i) throw new Error('Uno de los productos no es de esta factura.');
      if (c > i.pendiente + 1e-9) {
        throw new Error(`De «${i.descripcion}» solo quedan ${textoCant(i.pendiente)} por entregar.`);
      }
    }

    await client.query('SELECT id FROM almacenes WHERE id = $1 FOR UPDATE', [almacenId]);
    const { rows: n } = await client.query(
      'SELECT COALESCE(MAX(numero),0) + 1 AS n FROM entregas WHERE almacen_id = $1',
      [almacenId]
    );
    const { rows: ent } = await client.query(
      `INSERT INTO entregas (almacen_id, documento_id, numero, recibe, nota, registrado_por)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [almacenId, documentoId, n[0].n, quien, String(nota || '').trim().slice(0, 300) || null, usuarioId]
    );
    for (const [id, c] of pedidas) {
      const i = porId.get(id);
      await client.query(
        `INSERT INTO entrega_lineas (entrega_id, item_id, producto_id, descripcion, unidad, cantidad)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [ent[0].id, id, i.producto_id, i.descripcion, i.unidad, c]
      );
      await client.query('UPDATE documento_items SET pendiente = GREATEST(pendiente - $1, 0) WHERE id = $2', [c, id]);
    }
    const { rows: queda } = await client.query(
      'SELECT COALESCE(SUM(pendiente),0)::float8 AS q FROM documento_items WHERE documento_id = $1',
      [documentoId]
    );
    await client.query('COMMIT');
    return { id: ent[0].id, numero: n[0].n, facturaNumero: doc.numero, completa: queda[0].q === 0 };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Anular una entrega (solo administración): lo entregado vuelve a quedar pendiente.
async function anularEntrega(pool, { entregaId, usuarioId }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT e.*, d.anulada AS factura_anulada FROM entregas e JOIN documentos d ON d.id = e.documento_id
        WHERE e.id = $1 FOR UPDATE OF e`,
      [entregaId]
    );
    if (!rows.length) throw new Error('Entrega no encontrada.');
    const e = rows[0];
    if (e.anulada) throw new Error('Esa entrega ya estaba anulada.');
    if (e.factura_anulada) throw new Error('La factura de esa entrega está anulada.');
    const { rows: lineas } = await client.query('SELECT item_id, cantidad FROM entrega_lineas WHERE entrega_id = $1', [
      entregaId,
    ]);
    for (const l of lineas) {
      if (!l.item_id) continue;
      await client.query('UPDATE documento_items SET pendiente = LEAST(pendiente + $1, cantidad) WHERE id = $2', [
        l.cantidad,
        l.item_id,
      ]);
    }
    await client.query('UPDATE entregas SET anulada = true, anulada_por = $1, anulada_en = now() WHERE id = $2', [
      usuarioId,
      entregaId,
    ]);
    await client.query('COMMIT');
    return e;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function listarEntregas(pool, { almacenIds, documentoId, desde, hasta, limite = 300 }) {
  const params = [almacenIds];
  let cond = '';
  if (documentoId) {
    params.push(documentoId);
    cond += ` AND e.documento_id = $${params.length}`;
  }
  if (desde && hasta) {
    params.push(desde, hasta);
    cond += ` AND (e.creado_en AT TIME ZONE '${ZONA}')::date BETWEEN $${params.length - 1} AND $${params.length}`;
  }
  const { rows } = await pool.query(
    `SELECT e.*, a.nombre AS almacen, d.numero AS factura_numero, d.fecha AS factura_fecha, d.cliente,
            u.nombre AS quien, ua.nombre AS anulada_quien,
            (SELECT COALESCE(SUM(cantidad),0) FROM entrega_lineas l WHERE l.entrega_id = e.id)::float8 AS unidades,
            (SELECT string_agg(l.descripcion || ' (' || rtrim(rtrim(l.cantidad::text, '0'), '.') || ')', ', ' ORDER BY l.id)
               FROM entrega_lineas l WHERE l.entrega_id = e.id) AS resumen
       FROM entregas e
       JOIN almacenes a ON a.id = e.almacen_id
       JOIN documentos d ON d.id = e.documento_id
       LEFT JOIN usuarios u ON u.id = e.registrado_por
       LEFT JOIN usuarios ua ON ua.id = e.anulada_por
      WHERE e.almacen_id = ANY($1::int[]) ${cond}
      ORDER BY e.creado_en DESC
      LIMIT ${Number(limite) || 300}`,
    params
  );
  return rows;
}

async function cargarEntrega(pool, { entregaId, almacenIds }) {
  const lista = await pool.query(
    `SELECT e.*, a.nombre AS almacen, a.encabezado, a.direccion, a.telefono, a.nit,
            d.numero AS factura_numero, d.fecha AS factura_fecha, d.cliente,
            u.nombre AS quien, ua.nombre AS anulada_quien
       FROM entregas e JOIN almacenes a ON a.id = e.almacen_id JOIN documentos d ON d.id = e.documento_id
       LEFT JOIN usuarios u ON u.id = e.registrado_por LEFT JOIN usuarios ua ON ua.id = e.anulada_por
      WHERE e.id = $1 AND e.almacen_id = ANY($2::int[])`,
    [entregaId, almacenIds]
  );
  if (!lista.rows.length) return null;
  const e = lista.rows[0];
  const [lineas, quedan] = await Promise.all([
    pool.query('SELECT *, cantidad::float8 AS cantidad FROM entrega_lineas WHERE entrega_id = $1 ORDER BY id', [entregaId]),
    pool.query(
      `SELECT descripcion || COALESCE(' · ' || color, '') AS descripcion, pendiente::float8 AS pendiente FROM documento_items
        WHERE documento_id = $1 AND pendiente > 0 ORDER BY id`,
      [e.documento_id]
    ),
  ]);
  return { entrega: e, lineas: lineas.rows, quedan: quedan.rows };
}

// Resumen para administración: cuánto material hay por entregar en cada almacén.
async function resumenPendientes(pool) {
  const { rows } = await pool.query(
    `SELECT a.id, a.nombre, COUNT(DISTINCT d.id)::int AS facturas, COALESCE(SUM(i.pendiente),0)::float8 AS unidades,
            MIN(d.fecha) AS mas_vieja
       FROM documento_items i JOIN documentos d ON d.id = i.documento_id JOIN almacenes a ON a.id = d.almacen_id
      WHERE i.pendiente > 0 AND d.tipo = 'factura' AND d.anulada = false
      GROUP BY a.id, a.nombre ORDER BY a.nombre`
  );
  return rows;
}

module.exports = {
  pendientePorProducto,
  facturasPendientes,
  cargarFactura,
  registrarEntrega,
  anularEntrega,
  listarEntregas,
  cargarEntrega,
  resumenPendientes,
};
