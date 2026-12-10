/* Devoluciones de venta (nota crédito).
   Salen de una factura vigente: por cada línea se devuelve hasta lo que se vendió menos lo
   que ya se devolvió. El valor de cada línea respeta el descuento y el IVA de la factura
   (se reparte con la proporción total / suma de líneas). Lo que vuelve en buen estado entra
   al inventario; lo dañado no. El dinero sale de la caja del día (efectivo o transferencia)
   o, si la factura fue a crédito, se descuenta de la deuda del cliente. */
const bitacora = require('./bitacora');

const METODOS = ['Efectivo', 'Transferencia', 'Crédito'];
const METODO_TEXTO = { Efectivo: 'Efectivo', Transferencia: 'Transferencia', 'Crédito': 'Se descuenta de la deuda' };

async function cargarFactura(db, { almacenId, documentoId }) {
  const { rows } = await db.query(
    `SELECT d.*, EXISTS (SELECT 1 FROM documento_pagos p WHERE p.documento_id = d.id AND p.metodo ~* 'cr[eé]dito') AS a_credito
       FROM documentos d WHERE d.id = $1 AND d.almacen_id = $2 AND d.tipo = 'factura'`,
    [documentoId, almacenId]
  );
  if (!rows.length) return null;
  const doc = rows[0];
  const { rows: items } = await db.query(
    `SELECT i.*, i.cantidad::float8 AS cantidad, i.total::float8 AS total, i.precio_unit::float8 AS precio_unit,
            COALESCE((SELECT SUM(l.cantidad) FROM devolucion_lineas l JOIN devoluciones dv ON dv.id = l.devolucion_id
                       WHERE l.item_id = i.id AND dv.anulada = false), 0)::float8 AS devuelto
       FROM documento_items i WHERE i.documento_id = $1 ORDER BY i.id`,
    [documentoId]
  );
  const suma = items.reduce((t, i) => t + i.total, 0);
  const factor = suma > 0 ? Number(doc.total) / suma : 1;
  return {
    doc,
    factor,
    items: items.map((i) => ({ ...i, disponible: Math.max(0, i.cantidad - i.devuelto), valorUnit: i.precio_unit * factor })),
  };
}

async function registrar(pool, { almacenId, documentoId, lineas, metodo, motivo, usuarioId, fecha }) {
  motivo = String(motivo || '').trim().slice(0, 300);
  if (motivo.length < 3) throw new Error('Escribe el motivo de la devolución.');
  if (!METODOS.includes(metodo)) throw new Error('Escoge cómo se le devuelve el dinero.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM almacenes WHERE id = $1 FOR UPDATE', [almacenId]);
    const f = await cargarFactura(client, { almacenId, documentoId });
    if (!f) throw new Error('Factura no encontrada.');
    if (f.doc.anulada) throw new Error('Esa factura está anulada.');
    if (metodo === 'Crédito' && !(f.doc.a_credito && f.doc.cliente_id)) {
      throw new Error('«Descontar de la deuda» solo sirve para facturas vendidas a crédito a un cliente.');
    }
    const porId = new Map(f.items.map((i) => [i.id, i]));
    const elegidas = [];
    for (const l of lineas || []) {
      const cant = Number(String(l.cantidad).replace(',', '.'));
      if (!(cant > 0)) continue;
      const it = porId.get(Number(l.item_id));
      if (!it) throw new Error('Una línea no es de esta factura.');
      if (cant > it.disponible + 1e-9) {
        throw new Error(`De «${it.descripcion}» se pueden devolver máximo ${it.disponible} (se vendieron ${it.cantidad}${it.devuelto ? ', ya se devolvieron ' + it.devuelto : ''}).`);
      }
      // No se puede devolver lo que todavía no se ha entregado al cliente.
      if (Number(it.pendiente) > 0 && cant > it.disponible - Number(it.pendiente) + 1e-9) {
        throw new Error(`De «${it.descripcion}» quedan ${Number(it.pendiente)} sin entregar: eso no se devuelve, se corrige la factura o se anula.`);
      }
      elegidas.push({ it, cant, aInventario: l.a_inventario !== false && l.a_inventario !== 'no' });
    }
    if (!elegidas.length) throw new Error('Escribe cuánto se devuelve de al menos un producto.');
    const total = Math.round(elegidas.reduce((t, e) => t + e.cant * e.it.valorUnit, 0));
    if (metodo === 'Crédito') {
      // Solo se descuenta lo que el cliente debe; si ya pagó, se le devuelve en plata.
      const c = await require('./clientes').cargar(client, f.doc.cliente_id);
      if (!c || total > c.saldo + 0.5) {
        throw new Error(`El cliente debe $ ${(c ? c.saldo : 0).toLocaleString('es-CO')} y la devolución es de $ ${total.toLocaleString('es-CO')}: devuélvele en efectivo o transferencia.`);
      }
    }
    const { rows: n } = await client.query('SELECT COALESCE(MAX(numero),0) + 1 AS n FROM devoluciones WHERE almacen_id = $1', [almacenId]);
    const numero = n[0].n;
    const { rows: dv } = await client.query(
      `INSERT INTO devoluciones (almacen_id, numero, documento_id, fecha, motivo, total, metodo, registrado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [almacenId, numero, documentoId, fecha, motivo, total, metodo, usuarioId]
    );
    const devId = dv[0].id;
    for (const { it, cant, aInventario } of elegidas) {
      await client.query(
        `INSERT INTO devolucion_lineas (devolucion_id, item_id, producto_id, descripcion, cantidad, valor, costo_unit, a_inventario)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [devId, it.id, it.producto_id, it.descripcion, cant, Math.round(cant * it.valorUnit), Number(it.costo_unit) || 0, aInventario]
      );
      if (aInventario && it.producto_id) {
        const { rowCount } = await client.query(
          'UPDATE productos SET existencias = existencias + $1, actualizado_en = now() WHERE id = $2 AND controla_stock = true',
          [cant, it.producto_id]
        );
        if (rowCount) {
          await client.query(
            `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, documento_id, devolucion_id, nota, registrado_por, costo_unit)
             VALUES ($1,'devolucion',$2,$3,$4,$5,$6,$7)`,
            [it.producto_id, cant, documentoId, devId, `Devolución N° ${numero}: ${motivo}`, usuarioId, Number(it.costo_unit) || null]
          );
        }
      }
    }
    await bitacora.anotar(client, {
      usuarioId,
      tipo: 'devolucion',
      tabla: 'devoluciones',
      registroId: devId,
      almacenId,
      etiqueta: `Devolución N° ${numero} (factura ${f.doc.numero})`,
      cambios: {
        texto:
          `${elegidas.map((e) => `${e.cant} ${e.it.descripcion}${e.aInventario ? '' : ' (dañado, no vuelve)'}`).join(', ')}. ` +
          `$ ${total.toLocaleString('es-CO')} · ${METODO_TEXTO[metodo]}. Motivo: ${motivo}`,
      },
    });
    await client.query('COMMIT');
    return { id: devId, numero, total };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function cargar(pool, { id, almacenIds }) {
  const { rows } = await pool.query(
    `SELECT dv.*, d.numero AS factura_numero, d.fecha AS factura_fecha, d.cliente, a.nombre AS almacen, u.nombre AS quien
       FROM devoluciones dv JOIN documentos d ON d.id = dv.documento_id JOIN almacenes a ON a.id = dv.almacen_id
       LEFT JOIN usuarios u ON u.id = dv.registrado_por
      WHERE dv.id = $1 ${almacenIds ? 'AND dv.almacen_id = ANY($2::int[])' : ''}`,
    almacenIds ? [id, almacenIds] : [id]
  );
  if (!rows.length) return null;
  const { rows: lineas } = await pool.query('SELECT * FROM devolucion_lineas WHERE devolucion_id = $1 ORDER BY id', [id]);
  return { devolucion: rows[0], lineas };
}

async function listar(pool, { almacenIds, desde, hasta }) {
  const { rows } = await pool.query(
    `SELECT dv.*, dv.total::float8 AS total, d.numero AS factura_numero, a.nombre AS almacen, u.nombre AS quien
       FROM devoluciones dv JOIN documentos d ON d.id = dv.documento_id JOIN almacenes a ON a.id = dv.almacen_id
       LEFT JOIN usuarios u ON u.id = dv.registrado_por
      WHERE dv.almacen_id = ANY($1::int[]) AND dv.fecha BETWEEN $2 AND $3
      ORDER BY dv.fecha DESC, dv.numero DESC`,
    [almacenIds, desde, hasta]
  );
  return rows;
}

// Lo devuelto en un día por caja y forma de pago (para el cierre de caja).
async function delDia(pool, { almacenId, fecha, usuarioId }) {
  const { rows } = await pool.query(
    `SELECT metodo, SUM(total)::float8 AS valor, COUNT(*)::int AS cuantas FROM devoluciones
      WHERE almacen_id = $1 AND fecha = $2 AND anulada = false ${usuarioId ? 'AND registrado_por = $3' : ''}
      GROUP BY metodo`,
    usuarioId ? [almacenId, fecha, usuarioId] : [almacenId, fecha]
  );
  return rows;
}

module.exports = { METODOS, METODO_TEXTO, cargarFactura, registrar, cargar, listar, delDia };
