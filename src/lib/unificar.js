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
const { asegurarCandado } = require('./productos');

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

// Dos clases de repetidos, siempre dentro de UN almacén (el mismo producto en dos sedes no es
// un repetido: cada sede tiene el suyo):
//  · «mismoNombre»: el mismo nombre escrito distinto («Tubo 1/2» y «TUBO 1/2»). Salían del
//    Excel, de los traslados y del catálogo cuando solo se comparaba el nombre exacto.
//  · «sugerencias»: productos SIN costo cuyo nombre contiene todas las palabras de uno CON
//    costo («TUBO 1/2 DEFECTO» dentro de «TUBO 1/2»): los creados para vender con defecto.
// Es solo una ayuda: nada se junta sin que alguien lo revise.
async function sugerirRepetidos(pool, almacenId) {
  const { rows } = await pool.query(
    `SELECT p.id, p.nombre, p.nombre_clave, p.unidad, p.precio_venta::float8 AS precio_venta,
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

  // 1. El mismo nombre escrito distinto. Se queda el que tenga costo, más ventas y más
  //    existencias (en ese orden); los demás son los repetidos.
  const porClave = new Map();
  for (const p of rows) {
    if (!porClave.has(p.nombre_clave)) porClave.set(p.nombre_clave, []);
    porClave.get(p.nombre_clave).push(p);
  }
  const enMismoNombre = new Set();
  const mismoNombre = [];
  for (const lista of porClave.values()) {
    if (lista.length < 2) continue;
    const orden = lista
      .slice()
      .sort(
        (a, b) =>
          (b.precio_costo > 0) - (a.precio_costo > 0) || b.unidades - a.unidades || b.existencias - a.existencias || a.id - b.id
      );
    orden.forEach((p) => enMismoNombre.add(p.id));
    mismoNombre.push({
      real: orden[0],
      repetidos: orden.slice(1),
      existenciasJuntas: orden.reduce((t, p) => t + p.existencias, 0),
    });
  }
  mismoNombre.sort((a, b) => a.real.nombre.localeCompare(b.real.nombre, 'es'));

  // 2. Los creados para vender una unidad con defecto.
  const conCosto = rows
    .filter((p) => p.precio_costo > 0)
    .map((p) => ({ ...p, claves: palabras(p.nombre) }));
  const grupos = new Map();

  for (const d of rows) {
    if (d.precio_costo > 0 || enMismoNombre.has(d.id)) continue;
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
    mismoNombre,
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
  {
    almacenId,
    realId,
    repetidoIds,
    recalcularCosto = true,
    marcarDefecto = true,
    descontarInventario = true,
    // Para el «mismo nombre escrito distinto»: cada repetido tiene sus propias existencias
    // (de verdad), así que se suman al que se queda en vez de descontar ventas. Si alguien
    // contó y sabe cuántas hay, `existenciasFinal` manda.
    sumarExistencias = false,
    existenciasFinal = null,
    usuarioId,
    aplicar,
    // Si llega un cliente que ya está dentro de una transacción (el catálogo general activa
    // todo de una vez), se trabaja en ella: aquí no se abre ni se cierra nada.
    cliente = null,
  }
) {
  if (sumarExistencias) descontarInventario = false;
  const ids = [...new Set((repetidoIds || []).map(Number))].filter((n) => n > 0 && n !== Number(realId));
  if (!Number(realId)) throw new Error('Escoge el producto que se queda.');
  if (ids.length === 0) throw new Error('Marca al menos un producto repetido para juntar.');

  const propio = !cliente;
  const client = cliente || (await pool.connect());
  try {
    if (propio) await client.query('BEGIN');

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
    let sumaRepetidos = 0;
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

      if (sumarExistencias) {
        // Sus existencias pasan al que se queda (abajo) y este queda en cero.
        sumaRepetidos += Number(rep.existencias) || 0;
        if (Number(rep.existencias)) {
          await client.query(
            `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, nota, registrado_por)
             VALUES ($1, 'ajuste', $2, $3, $4)`,
            [rep.id, -Number(rep.existencias), `Unificado con «${real.nombre}»`.slice(0, 200), usuarioId || null]
          );
        }
        await client.query('UPDATE productos SET existencias = 0 WHERE id = $1', [rep.id]);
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

    // Mismo nombre escrito distinto: el que se queda se lleva las existencias de todos (o las
    // que alguien contó), con su movimiento de ajuste para que quede la huella.
    const existenciasSugeridas = existenciasAntes + sumaRepetidos;
    if (sumarExistencias && real.controla_stock) {
      const pedido = existenciasFinal === null || existenciasFinal === '' ? NaN : Number(existenciasFinal);
      const final = Number.isFinite(pedido) ? pedido : existenciasSugeridas;
      const { rows: act } = await client.query('SELECT existencias::float8 AS e FROM productos WHERE id = $1', [real.id]);
      const diferencia = final - act[0].e;
      if (diferencia) {
        await client.query('UPDATE productos SET existencias = $1, actualizado_en = now() WHERE id = $2', [final, real.id]);
        await client.query(
          `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, nota, registrado_por)
           VALUES ($1, 'ajuste', $2, $3, $4)`,
          [
            real.id,
            diferencia,
            `Unificado: existencias de ${detalle.map((d) => '«' + d.nombre + '»').join(', ')}`.slice(0, 200),
            usuarioId || null,
          ]
        );
      }
    }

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

    if (propio) {
      if (aplicar) await client.query('COMMIT');
      else await client.query('ROLLBACK');
      // Si ya no quedan repetidos, se pone el candado para que no vuelvan a aparecer.
      if (aplicar) await asegurarCandado(pool);
    }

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
      sumaRepetidos,
      existenciasSugeridas,
      opciones: { recalcularCosto, marcarDefecto, descontarInventario, sumarExistencias },
    };
  } catch (err) {
    if (propio) await client.query('ROLLBACK');
    throw err;
  } finally {
    if (propio) client.release();
  }
}

module.exports = { palabras, sugerirRepetidos, unificarProductos };
