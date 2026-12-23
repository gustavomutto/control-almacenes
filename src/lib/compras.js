/* Proveedores y compras.
   Una compra es una entrada de inventario con motivo «Compra a proveedor», el proveedor,
   el número y la fecha de la factura del proveedor y el costo de cada línea. Quien recibe
   pone las cantidades; la administración completa los costos (si no los puso al recibir) y
   con eso se recalcula el costo promedio de cada producto. */
const { aplicarCostoPromedio, MOTIVO_COMPRA } = require('./kardex');

const limpio = (v, n) => String(v || '').trim().slice(0, n) || null;

async function listarProveedores(pool, { soloActivos = false } = {}) {
  const { rows } = await pool.query(
    `SELECT p.*,
            (SELECT COUNT(*)::int FROM inventario_docs d WHERE d.proveedor_id = p.id AND d.anulado = false) AS compras,
            (SELECT MAX(d.creado_en) FROM inventario_docs d WHERE d.proveedor_id = p.id AND d.anulado = false) AS ultima
       FROM proveedores p ${soloActivos ? 'WHERE p.activo' : ''}
      ORDER BY p.activo DESC, lower(p.nombre)`
  );
  return rows;
}

async function crearProveedor(pool, datos) {
  const nombre = limpio(datos.nombre, 120);
  if (!nombre) throw new Error('Escribe el nombre del proveedor.');
  try {
    const { rows } = await pool.query(
      `INSERT INTO proveedores (nombre, nit, telefono, contacto, nota) VALUES ($1,$2,$3,$4,$5) RETURNING id, nombre`,
      [nombre, limpio(datos.nit, 30), limpio(datos.telefono, 40), limpio(datos.contacto, 80), limpio(datos.nota, 300)]
    );
    return rows[0];
  } catch (err) {
    if (err.code === '23505') throw new Error(`Ya existe el proveedor «${nombre}».`);
    throw err;
  }
}

async function editarProveedor(pool, id, datos) {
  const nombre = limpio(datos.nombre, 120);
  if (!nombre) throw new Error('Escribe el nombre del proveedor.');
  try {
    await pool.query(
      `UPDATE proveedores SET nombre = $2, nit = $3, telefono = $4, contacto = $5, nota = $6, activo = $7 WHERE id = $1`,
      [id, nombre, limpio(datos.nit, 30), limpio(datos.telefono, 40), limpio(datos.contacto, 80), limpio(datos.nota, 300), datos.activo !== '0']
    );
  } catch (err) {
    if (err.code === '23505') throw new Error(`Ya existe el proveedor «${nombre}».`);
    throw err;
  }
}

// El proveedor de una compra: el escogido de la lista o uno nuevo escrito al recibir.
async function proveedorDeLaCompra(pool, { proveedorId, proveedorNuevo }) {
  if (Number(proveedorId)) {
    const { rows } = await pool.query('SELECT id, nombre FROM proveedores WHERE id = $1 AND activo', [Number(proveedorId)]);
    if (!rows.length) throw new Error('Ese proveedor no existe o está desactivado.');
    return rows[0];
  }
  const nombre = limpio(proveedorNuevo, 120);
  if (!nombre) return null;
  const { rows } = await pool.query('SELECT id, nombre FROM proveedores WHERE lower(btrim(nombre)) = lower(btrim($1))', [nombre]);
  if (rows.length) return rows[0];
  return crearProveedor(pool, { nombre });
}

const SELECT_COMPRA = `
  SELECT d.*, a.nombre AS almacen, pr.nombre AS proveedor, u.nombre AS recibio, uc.nombre AS costeo,
         (SELECT COUNT(*)::int FROM inventario_doc_lineas l WHERE l.doc_id = d.id) AS lineas,
         (SELECT COALESCE(SUM(l.cantidad),0)::float8 FROM inventario_doc_lineas l WHERE l.doc_id = d.id) AS unidades
    FROM inventario_docs d
    JOIN almacenes a ON a.id = d.almacen_id
    LEFT JOIN proveedores pr ON pr.id = d.proveedor_id
    LEFT JOIN usuarios u ON u.id = d.registrado_por
    LEFT JOIN usuarios uc ON uc.id = d.costos_por`;

async function listarCompras(pool, { desde, hasta, proveedorId, almacenId, estado }) {
  const params = [MOTIVO_COMPRA, desde, hasta];
  const cond = [];
  if (Number(proveedorId)) {
    params.push(Number(proveedorId));
    cond.push(`d.proveedor_id = $${params.length}`);
  }
  if (Number(almacenId)) {
    params.push(Number(almacenId));
    cond.push(`d.almacen_id = $${params.length}`);
  }
  if (estado === 'pendientes') cond.push('d.costos_completos = false AND d.anulado = false');
  const { rows } = await pool.query(
    `${SELECT_COMPRA}
      WHERE d.tipo = 'entrada' AND d.motivo = $1
        AND ((d.creado_en AT TIME ZONE 'America/Bogota')::date BETWEEN $2 AND $3 ${estado === 'pendientes' ? 'OR d.costos_completos = false' : ''})
        ${cond.length ? 'AND ' + cond.join(' AND ') : ''}
      ORDER BY d.creado_en DESC`,
    params
  );
  return rows;
}

function resumenPorProveedor(compras) {
  const m = new Map();
  for (const c of compras) {
    if (c.anulado) continue;
    const k = c.proveedor || 'Sin proveedor';
    const r = m.get(k) || { proveedor: k, compras: 0, unidades: 0, total: 0, pendientes: 0 };
    r.compras += 1;
    r.unidades += Number(c.unidades);
    if (c.costos_completos) r.total += Number(c.costo_total || 0);
    else r.pendientes += 1;
    m.set(k, r);
  }
  return [...m.values()].sort((a, b) => b.total - a.total);
}

async function cargarCompra(pool, id) {
  const { rows } = await pool.query(`${SELECT_COMPRA} WHERE d.id = $1 AND d.motivo = $2`, [id, MOTIVO_COMPRA]);
  if (!rows.length) return null;
  const { rows: lineas } = await pool.query(
    `SELECT l.*, p.precio_costo::float8 AS costo_actual, p.existencias::float8 AS existencias
       FROM inventario_doc_lineas l LEFT JOIN productos p ON p.id = l.producto_id
      WHERE l.doc_id = $1 ORDER BY l.id`,
    [id]
  );
  return { compra: rows[0], lineas };
}

// La administración completa los costos de una compra recibida sin ellos.
async function ponerCostos(pool, { docId, costos, usuarioId }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT * FROM inventario_docs WHERE id = $1 AND motivo = $2 FOR UPDATE',
      [docId, MOTIVO_COMPRA]
    );
    if (!rows.length) throw new Error('Esa compra no existe.');
    const doc = rows[0];
    if (doc.anulado) throw new Error('Esa compra está anulada.');
    if (doc.costos_completos) throw new Error('Los costos de esta compra ya estaban puestos. Para corregir un costo usa «Costos».');
    const { rows: lineas } = await client.query('SELECT * FROM inventario_doc_lineas WHERE doc_id = $1 ORDER BY id', [docId]);
    let total = 0;
    for (const l of lineas) {
      const c = Number(costos[l.id]);
      if (costos[l.id] === undefined || costos[l.id] === '' || !(c >= 0)) throw new Error(`Falta el costo de «${l.descripcion}».`);
      total += c * Number(l.cantidad);
      await client.query('UPDATE inventario_doc_lineas SET costo_unit = $2 WHERE id = $1', [l.id, c]);
      if (l.producto_id) {
        const r = await aplicarCostoPromedio(client, l.producto_id, Number(l.cantidad), c);
        if (r) await client.query('UPDATE inventario_doc_lineas SET costo_antes = $2, costo_despues = $3 WHERE id = $1', [l.id, r.antes, r.despues]);
        await client.query(
          'UPDATE movimientos_inventario SET costo_unit = $3 WHERE inventario_doc_id = $1 AND producto_id = $2',
          [docId, l.producto_id, c]
        );
      }
    }
    await client.query(
      'UPDATE inventario_docs SET costo_total = $2, costos_completos = true, costos_por = $3, costos_en = now() WHERE id = $1',
      [docId, total, usuarioId]
    );
    const { rows: pr } = await client.query('SELECT nombre FROM proveedores WHERE id = $1', [doc.proveedor_id]);
    await client.query(
      `INSERT INTO bitacora (usuario_id, tipo, tabla, registro_id, almacen_id, etiqueta, cambios)
       VALUES ($1, 'compra', 'inventario_docs', $2, $3, $4, $5)`,
      [
        usuarioId,
        docId,
        doc.almacen_id,
        `Entrada N° ${doc.numero}`,
        JSON.stringify({ texto: `Costos puestos: ${pr.length ? pr[0].nombre : 'proveedor'}, factura ${doc.factura_proveedor}, total $ ${total.toLocaleString('es-CO')}` }),
      ]
    );
    await client.query('COMMIT');
    return { total, numero: doc.numero };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  listarProveedores,
  crearProveedor,
  editarProveedor,
  proveedorDeLaCompra,
  listarCompras,
  resumenPorProveedor,
  cargarCompra,
  ponerCostos,
};
