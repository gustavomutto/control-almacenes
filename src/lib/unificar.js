/* Productos repetidos: juntar en el producto de verdad los que se crearon aparte para
   vender una unidad con defecto («TUBO 1/2 DEFECTO», «TEJA RAYADA»…).

   Qué hace la unificación, por cada repetido:
   1. Sus ventas pasan al producto de verdad. Las facturas NO cambian para el cliente:
      conservan descripción, cantidad, precio y total. Solo cambia a qué producto apuntan.
   2. (Opcional) Esas ventas toman el costo del producto de verdad. Como el repetido no
      tenía costo, la ganancia de esas facturas salía inflada; así queda la real.
   3. (Opcional) Esas ventas quedan marcadas «con defecto», para verlas en el reporte.
   4. (Opcional) Las unidades vendidas como repetido se descuentan del producto de verdad:
      la unidad dañada salió de ese inventario, pero nunca se le descontó.
   5. Botones rápidos, traslados y cotizaciones que usaban el repetido pasan al de verdad.
   6. El repetido se DESACTIVA (no se borra) y queda registro en `unificaciones`.

   Como en «Reparar», primero se muestra lo que va a pasar: el trabajo se hace dentro de
   una transacción y, si es solo para revisar, se deshace al final. */

// Palabras que indican que el producto se creó para una unidad con defecto, o que no
// distinguen un producto de otro. No cuentan al comparar nombres.
const PALABRAS_RUIDO = new Set([
  'defecto', 'defectos', 'defectuoso', 'defectuosa', 'danado', 'danada', 'rayado', 'rayada', 'rayados', 'rayadas',
  'golpeado', 'golpeada', 'averiado', 'averiada', 'partido', 'partida', 'roto', 'rota', 'saldo', 'saldos',
  'imperfecto', 'imperfecta', 'segunda', 'oferta', 'promo', 'promocion', 'especial', 'remate', 'dano',
  'con', 'sin', 'de', 'del', 'la', 'el', 'los', 'las', 'y', 'x', 'por', 'para', 'un', 'una',
]);

function palabras(nombre) {
  return String(nombre || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9/.]+/g, ' ')
    .split(' ')
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t && !PALABRAS_RUIDO.has(t));
}

// Sugerencias: productos SIN costo cuyo nombre contiene todas las palabras de un producto
// CON costo del mismo almacén. Es solo una ayuda: nada se junta sin que alguien lo revise.
async function sugerirRepetidos(pool, almacenId) {
  const { rows } = await pool.query(
    `SELECT p.id, p.nombre, p.unidad, p.precio_venta::float8 AS precio_venta,
            p.precio_costo::float8 AS precio_costo, p.existencias::float8 AS existencias,
            COALESCE(v.lineas, 0)::int AS lineas, COALESCE(v.unidades, 0)::float8 AS unidades
       FROM productos p
       LEFT JOIN (
         SELECT i.producto_id, COUNT(*) AS lineas, SUM(i.cantidad) AS unidades
           FROM documento_items i JOIN documentos d ON d.id = i.documento_id
          WHERE d.tipo = 'factura' AND d.anulada = false
          GROUP BY i.producto_id
       ) v ON v.producto_id = p.id
      WHERE p.almacen_id = $1 AND p.activo = true
      ORDER BY p.nombre`,
    [almacenId]
  );

  const conCosto = rows.filter((p) => p.precio_costo > 0).map((p) => ({ ...p, claves: palabras(p.nombre) }));
  const grupos = new Map();

  for (const d of rows) {
    if (d.precio_costo > 0) continue;
    const suyas = new Set(palabras(d.nombre));
    if (suyas.size === 0) continue;

    // El candidato más específico: el que comparte más palabras.
    let mejor = null;
    for (const r of conCosto) {
      if (r.id === d.id || r.claves.length === 0) continue;
      if (!r.claves.every((t) => suyas.has(t))) continue;
      if (!mejor || r.claves.length > mejor.claves.length) mejor = r;
    }
    if (!mejor) continue;

    if (!grupos.has(mejor.id)) grupos.set(mejor.id, { real: mejor, repetidos: [] });
    grupos.get(mejor.id).repetidos.push(d);
  }

  return {
    productos: rows,
    sugerencias: [...grupos.values()].sort((a, b) => a.real.nombre.localeCompare(b.real.nombre, 'es')),
  };
}

async function resumenFacturas(client, ids) {
  if (ids.length === 0) return { venta: 0, costo: 0, margen: 0 };
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(total),0)::float8 AS venta, COALESCE(SUM(costo_total),0)::float8 AS costo,
            COALESCE(SUM(margen),0)::float8 AS margen
       FROM documentos WHERE id = ANY($1::int[])`,
    [ids]
  );
  return rows[0];
}

async function unificarProductos(
  pool,
  { almacenId, realId, repetidoIds, recalcularCosto = true, marcarDefecto = true, descontarInventario = true, usuarioId, aplicar }
) {
  const ids = [...new Set((repetidoIds || []).map(Number))].filter((n) => n > 0 && n !== Number(realId));
  if (!Number(realId)) throw new Error('Escoge el producto que se queda.');
  if (ids.length === 0) throw new Error('Marca al menos un producto repetido para juntar.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: reales } = await client.query(
      'SELECT * FROM productos WHERE id = $1 AND almacen_id = $2 FOR UPDATE',
      [realId, almacenId]
    );
    if (reales.length === 0) throw new Error('El producto que se queda no es de este almacén.');
    const real = reales[0];
    const existenciasAntes = Number(real.existencias);

    // Las facturas que se van a tocar, para mostrar la ganancia antes y después.
    const { rows: docs } = await client.query(
      `SELECT DISTINCT i.documento_id AS id
         FROM documento_items i JOIN documentos d ON d.id = i.documento_id
        WHERE i.producto_id = ANY($1::int[]) AND d.almacen_id = $2 AND d.tipo = 'factura' AND d.anulada = false`,
      [ids, almacenId]
    );
    const facturas = docs.map((d) => d.id);
    const antes = await resumenFacturas(client, facturas);

    const detalle = [];
    for (const id of ids) {
      const { rows } = await client.query(
        'SELECT * FROM productos WHERE id = $1 AND almacen_id = $2 FOR UPDATE',
        [id, almacenId]
      );
      if (rows.length === 0) continue; // de otro almacén o ya no existe: no se toca
      const rep = rows[0];

      const { rows: vend } = await client.query(
        `SELECT COUNT(*)::int AS lineas, COALESCE(SUM(i.cantidad),0)::float8 AS unidades,
                COUNT(DISTINCT i.documento_id)::int AS facturas
           FROM documento_items i JOIN documentos d ON d.id = i.documento_id
          WHERE i.producto_id = $1 AND d.tipo = 'factura' AND d.anulada = false`,
        [rep.id]
      );
      const vendidas = vend[0];

      const nota = `vendido como «${rep.nombre}»`.slice(0, 80);
      const { rowCount: lineasMovidas } = await client.query(
        `UPDATE documento_items i
            SET producto_id = $1,
                costo_unit = CASE WHEN $3 AND i.costo_unit = 0 THEN $4 ELSE i.costo_unit END,
                defecto = CASE
                  WHEN $5 AND i.defecto IS NULL
                   AND EXISTS (SELECT 1 FROM documentos d WHERE d.id = i.documento_id AND d.tipo = 'factura')
                  THEN $6 ELSE i.defecto END,
                precio_lista = COALESCE(i.precio_lista, $7)
          WHERE i.producto_id = $2`,
        [real.id, rep.id, recalcularCosto, Number(real.precio_costo), marcarDefecto, nota, Number(real.precio_venta)]
      );

      await client.query('UPDATE boton_rapido_items SET producto_id = $1 WHERE producto_id = $2', [real.id, rep.id]);
      await client.query('UPDATE traslado_items SET producto_id = $1 WHERE producto_id = $2', [real.id, rep.id]);
      await client.query('UPDATE traslado_items SET destino_producto_id = $1 WHERE destino_producto_id = $2', [
        real.id,
        rep.id,
      ]);

      let descontadas = 0;
      if (descontarInventario && real.controla_stock && vendidas.unidades > 0) {
        descontadas = vendidas.unidades;
        await client.query('UPDATE productos SET existencias = existencias - $1, actualizado_en = now() WHERE id = $2', [
          descontadas,
          real.id,
        ]);
        await client.query(
          `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, nota, registrado_por)
           VALUES ($1, 'ajuste', $2, $3, $4)`,
          [real.id, -descontadas, `Unificado: unidades vendidas como «${rep.nombre}»`.slice(0, 200), usuarioId || null]
        );
      }

      await client.query('UPDATE productos SET activo = false, actualizado_en = now() WHERE id = $1', [rep.id]);
      await client.query(
        `INSERT INTO unificaciones
           (almacen_id, producto_id, repetido_id, repetido_nombre, lineas_movidas, unidades_vendidas,
            unidades_descontadas, costo_recalculado, registrado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [almacenId, real.id, rep.id, rep.nombre, lineasMovidas, vendidas.unidades, descontadas, recalcularCosto, usuarioId || null]
      );

      detalle.push({
        id: rep.id,
        nombre: rep.nombre,
        precioVenta: Number(rep.precio_venta),
        precioCosto: Number(rep.precio_costo),
        existencias: Number(rep.existencias),
        lineas: lineasMovidas,
        facturas: vendidas.facturas,
        unidades: vendidas.unidades,
        descontadas,
      });
    }

    if (detalle.length === 0) throw new Error('Esos productos no son de este almacén.');

    // La ganancia de las facturas tocadas se vuelve a calcular con los costos nuevos.
    if (recalcularCosto && facturas.length) {
      await client.query(
        `UPDATE documentos d
            SET costo_total = s.costo, margen = (d.subtotal - d.descuento) - s.costo
           FROM (SELECT documento_id, SUM(costo_unit * cantidad) AS costo
                   FROM documento_items WHERE documento_id = ANY($1::int[]) GROUP BY documento_id) s
          WHERE d.id = s.documento_id`,
        [facturas]
      );
    }

    const despues = await resumenFacturas(client, facturas);
    const { rows: fin } = await client.query('SELECT existencias::float8 AS e FROM productos WHERE id = $1', [real.id]);

    if (aplicar) await client.query('COMMIT');
    else await client.query('ROLLBACK');

    return {
      aplicado: Boolean(aplicar),
      real: {
        id: real.id,
        nombre: real.nombre,
        precioVenta: Number(real.precio_venta),
        precioCosto: Number(real.precio_costo),
        controlaStock: real.controla_stock,
        existenciasAntes,
        existenciasDespues: fin[0].e,
      },
      repetidos: detalle,
      facturas: facturas.length,
      antes,
      despues,
      opciones: { recalcularCosto, marcarDefecto, descontarInventario },
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { palabras, sugerirRepetidos, unificarProductos };
