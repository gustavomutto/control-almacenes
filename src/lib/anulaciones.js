/* Anular facturas con control.
   - Siempre con motivo.
   - La caja anula solo las facturas del día. Para una de otro día pide la anulación y la
     jefa o el administrador la aprueba (o la rechaza).
   - Una factura con material ya entregado no se anula hasta anular esas entregas. */
const bitacora = require('./bitacora');
const { hoyISO } = require('./fecha');

const MOTIVO_MINIMO = 5;

function limpiarMotivo(motivo) {
  const m = String(motivo || '').trim().slice(0, 300);
  if (m.length < MOTIVO_MINIMO) throw new Error('Escribe el motivo de la anulación (por qué se anula).');
  return m;
}

const diaDe = (fecha) =>
  fecha instanceof Date
    ? `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`
    : String(fecha).slice(0, 10);

async function anularEnTransaccion(client, { documentoId, almacenId, motivo, usuarioId }) {
  const { rows } = await client.query(
    `SELECT * FROM documentos WHERE id = $1 AND tipo = 'factura' AND anulada = false
       ${almacenId ? 'AND almacen_id = $2' : ''} FOR UPDATE`,
    almacenId ? [documentoId, almacenId] : [documentoId]
  );
  if (rows.length === 0) throw new Error('Factura no encontrada o ya anulada.');
  const doc = rows[0];
  const { rows: entregadas } = await client.query(
    'SELECT numero FROM entregas WHERE documento_id = $1 AND anulada = false ORDER BY numero',
    [doc.id]
  );
  if (entregadas.length) {
    throw new Error(
      `La factura ${doc.numero} ya tiene material entregado (entrega N° ${entregadas.map((e) => e.numero).join(', ')}). ` +
        'Primero hay que anular esas entregas.'
    );
  }
  // Devolver al inventario lo que se había descontado.
  const { rows: items } = await client.query(
    'SELECT producto_id, cantidad FROM documento_items WHERE documento_id = $1 AND producto_id IS NOT NULL',
    [doc.id]
  );
  for (const i of items) {
    const { rowCount } = await client.query(
      'UPDATE productos SET existencias = existencias + $1 WHERE id = $2 AND controla_stock = true',
      [i.cantidad, i.producto_id]
    );
    if (rowCount) {
      await client.query(
        `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, documento_id, nota, registrado_por)
         VALUES ($1,'anulacion',$2,$3,$4,$5)`,
        [i.producto_id, i.cantidad, doc.id, `Factura ${doc.numero} anulada: ${motivo}`, usuarioId]
      );
    }
  }
  await client.query(
    `UPDATE documentos SET anulada = true, margen = 0, costo_total = 0,
            anulada_motivo = $2, anulada_por = $3, anulada_en = now()
      WHERE id = $1`,
    [doc.id, motivo, usuarioId]
  );
  await bitacora.anotar(client, {
    usuarioId,
    tipo: 'factura_anulada',
    tabla: 'documentos',
    registroId: doc.id,
    almacenId: doc.almacen_id,
    etiqueta: `Factura ${doc.numero}`,
    cambios: { texto: `Total $ ${Number(doc.total).toLocaleString('es-CO')}. Motivo: ${motivo}` },
  });
  return doc;
}

async function enTransaccion(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// La caja: si es del día la anula; si no, deja la solicitud.
async function anularOSolicitar(pool, { documentoId, almacenId, motivo, usuario }) {
  motivo = limpiarMotivo(motivo);
  const { rows } = await pool.query(
    "SELECT id, numero, fecha, almacen_id, total FROM documentos WHERE id = $1 AND almacen_id = $2 AND tipo = 'factura' AND anulada = false",
    [documentoId, almacenId]
  );
  if (!rows.length) throw new Error('Factura no encontrada o ya anulada.');
  const doc = rows[0];
  if (usuario.rol !== 'almacen' || diaDe(doc.fecha) === hoyISO()) {
    await enTransaccion(pool, (c) => anularEnTransaccion(c, { documentoId: doc.id, almacenId, motivo, usuarioId: usuario.id }));
    return { anulada: true, numero: doc.numero };
  }
  try {
    await pool.query(
      'INSERT INTO solicitudes_anulacion (documento_id, motivo, solicitado_por) VALUES ($1,$2,$3)',
      [doc.id, motivo, usuario.id]
    );
  } catch (err) {
    if (err.code === '23505') throw new Error(`Ya se pidió anular la factura ${doc.numero}; está esperando aprobación.`);
    throw err;
  }
  await bitacora.anotar(pool, {
    usuarioId: usuario.id,
    tipo: 'anulacion_solicitada',
    tabla: 'documentos',
    registroId: doc.id,
    almacenId: doc.almacen_id,
    etiqueta: `Factura ${doc.numero}`,
    cambios: { texto: `Del ${diaDe(doc.fecha)}, total $ ${Number(doc.total).toLocaleString('es-CO')}. Motivo: ${motivo}` },
  });
  return { solicitada: true, numero: doc.numero };
}

async function listarSolicitudes(pool, { estado = 'pendiente', limite = 200 } = {}) {
  const { rows } = await pool.query(
    `SELECT s.*, d.numero, d.fecha, d.total, d.cliente, d.almacen_id, a.nombre AS almacen,
            u.nombre AS solicito, ud.nombre AS decidio
       FROM solicitudes_anulacion s
       JOIN documentos d ON d.id = s.documento_id
       JOIN almacenes a ON a.id = d.almacen_id
       LEFT JOIN usuarios u ON u.id = s.solicitado_por
       LEFT JOIN usuarios ud ON ud.id = s.decidido_por
      WHERE ($1 = 'todas' OR s.estado = $1)
      ORDER BY s.creado_en DESC LIMIT $2`,
    [estado, limite]
  );
  return rows;
}

async function contarPendientes(pool) {
  const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM solicitudes_anulacion WHERE estado = 'pendiente'");
  return rows[0].n;
}

async function aprobar(pool, { id, usuarioId }) {
  return enTransaccion(pool, async (c) => {
    const { rows } = await c.query("SELECT * FROM solicitudes_anulacion WHERE id = $1 AND estado = 'pendiente' FOR UPDATE", [id]);
    if (!rows.length) throw new Error('Esa solicitud ya se había decidido.');
    const s = rows[0];
    const doc = await anularEnTransaccion(c, { documentoId: s.documento_id, motivo: s.motivo, usuarioId });
    await c.query(
      "UPDATE solicitudes_anulacion SET estado = 'aprobada', decidido_por = $2, decidido_en = now() WHERE id = $1",
      [id, usuarioId]
    );
    return doc;
  });
}

async function rechazar(pool, { id, usuarioId, respuesta }) {
  const { rows } = await pool.query(
    `UPDATE solicitudes_anulacion SET estado = 'rechazada', decidido_por = $2, decidido_en = now(), respuesta = $3
      WHERE id = $1 AND estado = 'pendiente' RETURNING documento_id`,
    [id, usuarioId, String(respuesta || '').trim().slice(0, 300) || null]
  );
  if (!rows.length) throw new Error('Esa solicitud ya se había decidido.');
  const { rows: d } = await pool.query('SELECT numero, almacen_id FROM documentos WHERE id = $1', [rows[0].documento_id]);
  await bitacora.anotar(pool, {
    usuarioId,
    tipo: 'anulacion_rechazada',
    tabla: 'documentos',
    registroId: rows[0].documento_id,
    almacenId: d[0].almacen_id,
    etiqueta: `Factura ${d[0].numero}`,
    cambios: { texto: respuesta ? `Respuesta: ${respuesta}` : '' },
  });
}

// Facturas anuladas en un rango, con quién vendió, quién anuló y por qué; y el resumen por caja.
async function anuladas(pool, { desde, hasta, almacenId }) {
  const params = [desde, hasta];
  let cond = '';
  if (almacenId) {
    params.push(Number(almacenId));
    cond = `AND d.almacen_id = $${params.length}`;
  }
  const { rows } = await pool.query(
    `SELECT d.id, d.numero, d.fecha, d.total, d.cliente, d.anulada_motivo, d.anulada_en,
            a.nombre AS almacen, uv.nombre AS vendio, ua.nombre AS anulo
       FROM documentos d
       JOIN almacenes a ON a.id = d.almacen_id
       LEFT JOIN usuarios uv ON uv.id = d.registrado_por
       LEFT JOIN usuarios ua ON ua.id = d.anulada_por
      WHERE d.tipo = 'factura' AND d.anulada = true AND d.fecha BETWEEN $1 AND $2 ${cond}
      ORDER BY d.fecha DESC, d.numero DESC`,
    params
  );
  const porCaja = new Map();
  for (const r of rows) {
    const k = `${r.almacen} · ${r.vendio || '—'}`;
    const p = porCaja.get(k) || { caja: k, cantidad: 0, total: 0 };
    p.cantidad += 1;
    p.total += Number(r.total);
    porCaja.set(k, p);
  }
  return { filas: rows, porCaja: [...porCaja.values()].sort((a, b) => b.total - a.total) };
}

module.exports = { anularOSolicitar, anularEnTransaccion, listarSolicitudes, contarPendientes, aprobar, rechazar, anuladas, limpiarMotivo, diaDe };
