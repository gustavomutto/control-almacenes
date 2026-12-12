/* Facturación rápida: botones que cargan de una vez los productos que más se venden.
   Son de cada almacén —cada sede arma los suyos, con sus productos y sus precios—, así que
   todas las consultas van amarradas al almacen_id de quien está en pantalla. */

const COLORES = ['azul', 'verde', 'naranja', 'morado', 'rojo', 'gris'];

function colorValido(color) {
  return COLORES.includes(String(color)) ? String(color) : 'azul';
}

// Los botones con sus productos, listos para pintar en la pantalla de venta.
async function listarRapidos(pool, almacenId) {
  const { rows } = await pool.query(
    `SELECT b.id, b.etiqueta, b.color, b.orden, b.activo,
            COALESCE(
              json_agg(
                json_build_object(
                  'producto_id', i.producto_id,
                  'cantidad', i.cantidad::float8,
                  'nombre', p.nombre,
                  'unidad', p.unidad,
                  'precio', p.precio_venta::float8,
                  'activo', p.activo
                ) ORDER BY i.orden, i.id
              ) FILTER (WHERE i.id IS NOT NULL),
              '[]'
            ) AS items
       FROM botones_rapidos b
       LEFT JOIN boton_rapido_items i ON i.boton_id = b.id
       LEFT JOIN productos p ON p.id = i.producto_id
      WHERE b.almacen_id = $1
      GROUP BY b.id
      ORDER BY b.orden, b.id`,
    [almacenId]
  );
  return rows.map((b) => ({
    ...b,
    items: b.items || [],
    // Un botón sirve si todos sus productos siguen en el catálogo.
    completo: (b.items || []).length > 0 && (b.items || []).every((i) => i.activo),
  }));
}

// Lo que la pantalla de venta necesita: solo los botones usables.
async function rapidosParaVender(pool, almacenId) {
  const todos = await listarRapidos(pool, almacenId);
  return todos
    .filter((b) => b.activo && b.completo)
    .map((b) => ({
      id: b.id,
      etiqueta: b.etiqueta,
      color: b.color,
      items: b.items.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad })),
      // Para la ayuda del botón: «2 × Lámina, 1 × Omega».
      resumen: b.items.map((i) => (Number(i.cantidad) > 0 ? `${Number(i.cantidad)} × ` : '') + i.nombre).join(', '),
    }));
}

function limpiarItems(items) {
  const limpio = [];
  for (const it of items || []) {
    const producto_id = Number(it.producto_id);
    const cantidad = Number(it.cantidad);
    // Cantidad 0: el botón pone el producto y la cantidad se escribe al facturar.
    if (!producto_id || !Number.isFinite(cantidad) || cantidad < 0) continue;
    const ya = limpio.find((x) => x.producto_id === producto_id);
    if (ya) ya.cantidad += cantidad;
    else limpio.push({ producto_id, cantidad });
  }
  return limpio.slice(0, 20);
}

// Crear o corregir un botón. Los productos tienen que ser de ESTE almacén: así una sede
// nunca puede meter en su botón un producto de otra.
async function guardarRapido(pool, { almacenId, id, etiqueta, color, items, activo }) {
  const nombre = String(etiqueta || '').trim().slice(0, 40);
  if (!nombre) throw new Error('El botón necesita un nombre.');

  const lineas = limpiarItems(items);
  if (lineas.length === 0) throw new Error('Agrégale al menos un producto al botón.');

  const { rows: validos } = await pool.query(
    'SELECT id FROM productos WHERE almacen_id = $1 AND activo = true AND id = ANY($2::int[])',
    [almacenId, lineas.map((l) => l.producto_id)]
  );
  const permitidos = new Set(validos.map((p) => p.id));
  const finales = lineas.filter((l) => permitidos.has(l.producto_id));
  if (finales.length === 0) throw new Error('Esos productos no son de este almacén.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let botonId = Number(id) || null;
    if (botonId) {
      const { rowCount } = await client.query(
        'UPDATE botones_rapidos SET etiqueta = $1, color = $2, activo = $3 WHERE id = $4 AND almacen_id = $5',
        [nombre, colorValido(color), activo !== false, botonId, almacenId]
      );
      if (rowCount === 0) throw new Error('Ese botón no existe.');
      await client.query('DELETE FROM boton_rapido_items WHERE boton_id = $1', [botonId]);
    } else {
      const { rows } = await client.query(
        `INSERT INTO botones_rapidos (almacen_id, etiqueta, color, orden, activo)
         VALUES ($1,$2,$3,(SELECT COALESCE(MAX(orden),0) + 1 FROM botones_rapidos WHERE almacen_id = $1),$4)
         RETURNING id`,
        [almacenId, nombre, colorValido(color), activo !== false]
      );
      botonId = rows[0].id;
    }

    for (let i = 0; i < finales.length; i++) {
      await client.query(
        'INSERT INTO boton_rapido_items (boton_id, producto_id, cantidad, orden) VALUES ($1,$2,$3,$4)',
        [botonId, finales[i].producto_id, finales[i].cantidad, i]
      );
    }

    await client.query('COMMIT');
    return botonId;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function borrarRapido(pool, { almacenId, id }) {
  const { rowCount } = await pool.query('DELETE FROM botones_rapidos WHERE id = $1 AND almacen_id = $2', [
    id,
    almacenId,
  ]);
  if (rowCount === 0) throw new Error('Ese botón no existe.');
}

// Subir o bajar un botón intercambiando el orden con su vecino.
async function moverRapido(pool, { almacenId, id, direccion }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT id, orden FROM botones_rapidos WHERE almacen_id = $1 ORDER BY orden, id',
      [almacenId]
    );
    const i = rows.findIndex((b) => b.id === Number(id));
    if (i === -1) throw new Error('Ese botón no existe.');
    const j = direccion === 'arriba' ? i - 1 : i + 1;
    if (j < 0 || j >= rows.length) {
      await client.query('COMMIT');
      return;
    }
    // Se reescribe todo el orden: así quedan siempre 1..n aunque antes estuviera desordenado.
    const lista = rows.slice();
    [lista[i], lista[j]] = [lista[j], lista[i]];
    for (let k = 0; k < lista.length; k++) {
      await client.query('UPDATE botones_rapidos SET orden = $1 WHERE id = $2', [k + 1, lista[k].id]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { COLORES, listarRapidos, rapidosParaVender, guardarRapido, borrarRapido, moverRapido };
