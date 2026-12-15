// Traslados de mercancía entre almacenes.
//
// Un traslado NO es una venta: no lleva precio, no entra a la caja y no afecta la ganancia.
// (Facturar a cero pesos sería peor: el almacén que envía quedaría con el costo de esa
// mercancía como pérdida y el que recibe con ganancia inflada.)
//
// Lo que sí hace, en dos pasos: el que envía despacha (descuenta de su inventario y la
// mercancía queda «en camino»); el que recibe cuenta y confirma lo que llegó, y eso se suma a
// su inventario. Si llega menos, la diferencia queda anotada en el traslado y en la bitácora. El precio de costo viaja con el producto, así que
// cuando el almacén de destino venda, la ganancia le sale bien sin que nadie toque nada.

const { hoyISO } = require('./fecha');
const { buscarPorNombre, limpiarNombre } = require('./productos');

async function siguienteNumero(client, origenId) {
  // Bloquea el almacén para que dos traslados simultáneos no tomen el mismo consecutivo.
  await client.query('SELECT id FROM almacenes WHERE id = $1 FOR UPDATE', [origenId]);
  const { rows } = await client.query('SELECT COALESCE(MAX(numero),0) + 1 AS n FROM traslados WHERE origen_id = $1', [
    origenId,
  ]);
  return rows[0].n;
}

async function crearTraslado(pool, { origenId, destinoId, usuarioId, cuerpo }) {
  const origen = Number(origenId);
  const destino = Number(destinoId || cuerpo.destino_id);
  const items = Array.isArray(cuerpo.items) ? cuerpo.items : [];

  if (!origen || !destino) throw new Error('Falta el almacén que envía o el que recibe.');
  if (origen === destino) throw new Error('El almacén que envía y el que recibe no pueden ser el mismo.');
  if (items.length === 0) throw new Error('No hay productos en el traslado.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: almacenes } = await client.query(
      'SELECT id, nombre, activo FROM almacenes WHERE id = ANY($1::int[])',
      [[origen, destino]]
    );
    if (almacenes.length !== 2) throw new Error('Alguno de los almacenes no existe.');

    const numero = await siguienteNumero(client, origen);

    // Se piden los productos del almacén de origen para validar cantidades y tomar el costo.
    const ids = items.map((i) => Number(i.producto_id)).filter((n) => Number.isInteger(n) && n > 0);
    const { rows: productos } = await client.query(
      'SELECT id, nombre, unidad, precio_venta, precio_costo, existencias, controla_stock, catalogo_id FROM productos WHERE almacen_id = $1 AND id = ANY($2::int[])',
      [origen, ids]
    );
    const porId = new Map(productos.map((p) => [p.id, p]));

    const preparados = [];
    for (const i of items) {
      const p = porId.get(Number(i.producto_id));
      if (!p) throw new Error('Un producto de la lista ya no está en el inventario de este almacén.');

      const cantidad = Number(i.cantidad) || 0;
      if (cantidad <= 0) throw new Error(`La cantidad de «${p.nombre}» debe ser mayor que cero.`);
      if (p.controla_stock && Number(p.existencias) < cantidad) {
        throw new Error(
          `No hay suficiente «${p.nombre}»: quedan ${Number(p.existencias)} ${p.unidad} y estás enviando ${cantidad}.`
        );
      }
      preparados.push({ producto: p, cantidad });
    }

    const { rows: cabecera } = await client.query(
      `INSERT INTO traslados (numero, origen_id, destino_id, fecha, responsable, nota, registrado_por, estado)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'en_camino') RETURNING id`,
      [
        numero,
        origen,
        destino,
        cuerpo.fecha || hoyISO(),
        String(cuerpo.responsable || '').slice(0, 120),
        String(cuerpo.nota || '').slice(0, 300),
        usuarioId,
      ]
    );
    const trasladoId = cabecera[0].id;

    for (const { producto, cantidad } of preparados) {
      // Sale de origen.
      if (producto.controla_stock) {
        await client.query('UPDATE productos SET existencias = existencias - $1 WHERE id = $2', [
          cantidad,
          producto.id,
        ]);
        await client.query(
          `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, traslado_id, nota, registrado_por)
           VALUES ($1,'traslado',$2,$3,$4,$5)`,
          [producto.id, -cantidad, trasladoId, `Traslado ${numero} despachado`, usuarioId]
        );
      }

      // Entra a destino. Si el producto ya existe allá —escrito como sea: «TUBO 1/2» o
      // «tubo 1/2»— se le suma la cantidad y se le completa el costo si estaba en 0. Solo si
      // no existe se crea, con el mismo nombre, unidad y costo. Antes se comparaba el nombre
      // exacto y un nombre escrito distinto creaba un producto repetido en la otra sede.
      // Con el catálogo general, el mismo producto del catálogo en el otro almacén.
      let yaExiste = null;
      if (producto.catalogo_id) {
        const { rows: mismo } = await client.query(
          'SELECT * FROM productos WHERE almacen_id = $1 AND catalogo_id = $2 FOR UPDATE',
          [destino, producto.catalogo_id]
        );
        yaExiste = mismo[0] || null;
      }
      if (!yaExiste) yaExiste = await buscarPorNombre(client, destino, producto.nombre, { bloquear: true });
      let destinoProducto;
      if (yaExiste) {
        // Todavía no suma: suma cuando el almacén de destino confirme lo que llegó.
        ({ rows: destinoProducto } = await client.query(
          `UPDATE productos SET
             precio_venta = CASE WHEN precio_venta = 0 THEN $2 ELSE precio_venta END,
             activo = true,
             actualizado_en = now()
           WHERE id = $1
           RETURNING id`,
          [yaExiste.id, producto.precio_venta]
        ));
      } else {
        ({ rows: destinoProducto } = await client.query(
          `INSERT INTO productos (almacen_id, nombre, unidad, precio_venta, precio_costo, existencias, controla_stock, catalogo_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id`,
          [
            destino,
            limpiarNombre(producto.nombre),
            producto.unidad,
            producto.precio_venta,
            producto.precio_costo,
            0,
            producto.controla_stock,
            producto.catalogo_id || null,
          ]
        ));
      }

      await client.query(
        `INSERT INTO traslado_items (traslado_id, producto_id, destino_producto_id, descripcion, unidad, cantidad, costo_unit)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          trasladoId,
          producto.id,
          destinoProducto[0].id,
          producto.nombre,
          producto.unidad,
          cantidad,
          producto.precio_costo,
        ]
      );
    }

    await client.query('COMMIT');
    return { id: trasladoId, numero };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Anular devuelve la mercancía a donde estaba. Se bloquea si el almacén de destino ya la vendió
// y quedaría en negativo, porque eso sería tapar un hueco con otro.
async function anularTraslado(pool, { trasladoId, almacenId, usuarioId }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query('SELECT * FROM traslados WHERE id = $1 AND anulado = false', [trasladoId]);
    if (rows.length === 0) throw new Error('Traslado no encontrado o ya anulado.');
    const t = rows[0];
    if (almacenId && Number(almacenId) !== t.origen_id) {
      throw new Error('Solo el almacén que envió la mercancía puede anular el traslado.');
    }

    const { rows: items } = await client.query('SELECT * FROM traslado_items WHERE traslado_id = $1', [trasladoId]);

    const enCamino = t.estado === 'en_camino';
    for (const i of items) {
      // Lo que de verdad entró al destino: lo recibido (o todo, en los traslados de antes).
      const llego = i.recibido === null || i.recibido === undefined ? Number(i.cantidad) : Number(i.recibido);
      if (!enCamino && i.destino_producto_id && llego > 0) {
        const { rows: dest } = await client.query(
          'SELECT nombre, existencias, controla_stock FROM productos WHERE id = $1',
          [i.destino_producto_id]
        );
        if (dest.length > 0 && dest[0].controla_stock && Number(dest[0].existencias) < llego) {
          throw new Error(
            `No se puede anular: en el almacén de destino ya solo quedan ${Number(dest[0].existencias)} de ` +
              `«${dest[0].nombre}» y el traslado movió ${llego}.`
          );
        }
        await client.query(
          'UPDATE productos SET existencias = existencias - $1 WHERE id = $2 AND controla_stock = true',
          [llego, i.destino_producto_id]
        );
        await client.query(
          `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, traslado_id, nota, registrado_por)
           VALUES ($1,'anulacion',$2,$3,$4,$5)`,
          [i.destino_producto_id, -llego, trasladoId, `Traslado ${t.numero} anulado`, usuarioId]
        );
      }
      if (i.producto_id) {
        await client.query(
          'UPDATE productos SET existencias = existencias + $1 WHERE id = $2 AND controla_stock = true',
          [i.cantidad, i.producto_id]
        );
        await client.query(
          `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, traslado_id, nota, registrado_por)
           VALUES ($1,'anulacion',$2,$3,$4,$5)`,
          [i.producto_id, i.cantidad, trasladoId, `Traslado ${t.numero} anulado`, usuarioId]
        );
      }
    }

    // Vuelve al origen lo que salió de allá (todo lo despachado; lo que se perdió en el camino también se devuelve,
    // porque anular deja todo como si el traslado nunca hubiera existido).
    await client.query('UPDATE traslados SET anulado = true WHERE id = $1', [trasladoId]);
    await client.query('COMMIT');
    return t;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// El almacén de destino confirma lo que llegó. `recibidos` = { itemId: cantidad }.
async function recibirTraslado(pool, { trasladoId, almacenIds, recibidos, nota, usuarioId }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM traslados WHERE id = $1 FOR UPDATE', [trasladoId]);
    const t = rows[0];
    if (!t || t.anulado) throw new Error('Ese traslado no existe o está anulado.');
    if (almacenIds && !almacenIds.map(Number).includes(t.destino_id)) throw new Error('Solo el almacén que recibe confirma el traslado.');
    if (t.estado !== 'en_camino') throw new Error('Ese traslado ya se había recibido.');
    const { rows: items } = await client.query('SELECT * FROM traslado_items WHERE traslado_id = $1 ORDER BY id', [trasladoId]);
    const faltas = [];
    const sobras = [];
    for (const i of items) {
      const v = recibidos[i.id];
      const r = v === undefined || v === '' ? NaN : Number(String(v).replace(',', '.'));
      if (!(r >= 0)) throw new Error(`Escribe cuánto llegó de «${i.descripcion}».`);
      const enviado = Number(i.cantidad);
      if (r > enviado) sobras.push(`${i.descripcion}: llegaron ${r} y se enviaron ${enviado}`);
      if (r < enviado) faltas.push(`${i.descripcion}: faltaron ${Math.round((enviado - r) * 1000) / 1000} de ${enviado}`);
      if (sobras.length) continue;
      await client.query('UPDATE traslado_items SET recibido = $2 WHERE id = $1', [i.id, r]);
      if (i.destino_producto_id && r > 0) {
        await client.query(
          `UPDATE productos SET existencias = existencias + $2,
                  precio_costo = CASE WHEN precio_costo = 0 THEN $3 ELSE precio_costo END, actualizado_en = now()
            WHERE id = $1 AND controla_stock = true`,
          [i.destino_producto_id, r, i.costo_unit]
        );
        await client.query(
          `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, traslado_id, nota, registrado_por, costo_unit)
           VALUES ($1,'traslado',$2,$3,$4,$5,$6)`,
          [i.destino_producto_id, r, trasladoId, `Traslado ${t.numero} recibido`, usuarioId, i.costo_unit]
        );
      }
    }
    if (sobras.length) throw new Error('No puede llegar más de lo que se envió. ' + sobras.join('; ') + '. Si llegó de más, regístralo como entrada.');
    const estado = faltas.length ? 'con_diferencia' : 'recibido';
    await client.query(
      'UPDATE traslados SET estado = $2, recibido_por = $3, recibido_en = now(), nota_recibo = $4 WHERE id = $1',
      [trasladoId, estado, usuarioId, String(nota || '').trim().slice(0, 300) || null]
    );
    const { rows: alm } = await client.query('SELECT nombre FROM almacenes WHERE id = $1', [t.origen_id]);
    await client.query(
      `INSERT INTO bitacora (usuario_id, tipo, tabla, registro_id, almacen_id, etiqueta, cambios)
       VALUES ($1, 'traslado_recibido', 'traslados', $2, $3, $4, $5)`,
      [
        usuarioId,
        trasladoId,
        t.destino_id,
        `Traslado ${t.numero} de ${alm[0].nombre}`,
        JSON.stringify({ texto: faltas.length ? 'Llegó con diferencias: ' + faltas.join('; ') + '.' : 'Llegó completo.' }),
      ]
    );
    await client.query('COMMIT');
    return { estado, faltas, numero: t.numero };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Traslados que le falta confirmar a un almacén (o a varios).
async function porRecibir(pool, almacenIds) {
  const { rows } = await pool.query(
    `SELECT t.*, o.nombre AS origen_nombre, d.nombre AS destino_nombre,
            (SELECT COUNT(*)::int FROM traslado_items i WHERE i.traslado_id = t.id) AS lineas,
            (SELECT COALESCE(SUM(i.cantidad),0)::float8 FROM traslado_items i WHERE i.traslado_id = t.id) AS unidades
       FROM traslados t JOIN almacenes o ON o.id = t.origen_id JOIN almacenes d ON d.id = t.destino_id
      WHERE t.estado = 'en_camino' AND t.anulado = false AND t.destino_id = ANY($1::int[])
      ORDER BY t.creado_en`,
    [almacenIds]
  );
  return rows;
}

const ESTADO_TRASLADO = { en_camino: 'En camino', recibido: 'Recibido', con_diferencia: 'Llegó con diferencias' };

const SQL_TRASLADO = `
  SELECT t.*, o.nombre AS origen_nombre, d.nombre AS destino_nombre, u.nombre AS registrado_nombre
  FROM traslados t
  JOIN almacenes o ON o.id = t.origen_id
  JOIN almacenes d ON d.id = t.destino_id
  LEFT JOIN usuarios u ON u.id = t.registrado_por`;

// Un traslado lo puede ver (e imprimir) el almacén que envía y el que recibe.
// `almacenId` puede ser un número o una lista (una caja y su bodega, por ejemplo).
async function cargarTraslado(pool, id, almacenId) {
  const ids = almacenId == null ? null : [].concat(almacenId).map(Number).filter(Boolean);
  const { rows } = await pool.query(
    `${SQL_TRASLADO} WHERE t.id = $1 ${ids && ids.length ? 'AND (t.origen_id = ANY($2::int[]) OR t.destino_id = ANY($2::int[]))' : ''}`,
    ids && ids.length ? [id, ids] : [id]
  );
  if (rows.length === 0) return null;

  const { rows: items } = await pool.query(
    'SELECT * FROM traslado_items WHERE traslado_id = $1 ORDER BY id',
    [id]
  );
  return { traslado: rows[0], items };
}

async function listarTraslados(pool, { almacenId, desde, hasta, buscar = '', limite = 5000 }) {
  const cond = [];
  const params = [];
  if (almacenId) {
    params.push([].concat(almacenId).map(Number).filter(Boolean));
    cond.push(`(t.origen_id = ANY($${params.length}::int[]) OR t.destino_id = ANY($${params.length}::int[]))`);
  }
  if (desde) {
    params.push(desde);
    cond.push(`t.fecha >= $${params.length}::date`);
  }
  if (hasta) {
    params.push(hasta);
    cond.push(`t.fecha <= $${params.length}::date`);
  }
  // Buscar por número de hoja, quién lo llevó o un producto que vaya en ella.
  const b = String(buscar || '').trim();
  if (b) {
    if (/^\d+$/.test(b)) {
      params.push(Number(b));
      cond.push(`t.numero = $${params.length}`);
    } else {
      params.push('%' + b.replace(/[%_\\]/g, '') + '%');
      cond.push(`(t.responsable ILIKE $${params.length} OR EXISTS (SELECT 1 FROM traslado_items ti WHERE ti.traslado_id = t.id AND ti.descripcion ILIKE $${params.length}))`);
    }
  }
  params.push(limite);

  const { rows } = await pool.query(
    `${SQL_TRASLADO}
     ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
     ORDER BY t.fecha DESC, t.id DESC LIMIT $${params.length}`,
    params
  );

  if (rows.length === 0) return [];

  // Resumen de cada hoja: cuántos productos y cuántas unidades lleva.
  const { rows: resumen } = await pool.query(
    `SELECT traslado_id, COUNT(*)::int AS lineas, COALESCE(SUM(cantidad),0) AS unidades
     FROM traslado_items WHERE traslado_id = ANY($1::int[]) GROUP BY traslado_id`,
    [rows.map((r) => r.id)]
  );
  const porId = new Map(resumen.map((r) => [r.traslado_id, r]));

  return rows.map((t) => ({
    ...t,
    lineas: porId.get(t.id)?.lineas || 0,
    unidades: Number(porId.get(t.id)?.unidades || 0),
  }));
}

module.exports = { crearTraslado, anularTraslado, cargarTraslado, listarTraslados, recibirTraslado, porRecibir, ESTADO_TRASLADO };
