/* Cuentas por pagar: lo que se les debe a los proveedores por compras a crédito.
   La deuda de una compra es el total de la factura del proveedor menos los pagos vigentes.
   Los pagos los registra la administración y NO salen de la caja de los almacenes: no
   cambian el cierre, el arqueo ni el «efectivo a entregar». */
const bitacora = require('./bitacora');
const { hoyISO } = require('./fecha');
const { sumarDias } = require('./historial');

const MOTIVO_COMPRA = 'Compra a proveedor';
const METODOS = ['Transferencia', 'Efectivo', 'Cheque', 'Tarjeta', 'Otro'];
const FORMAS = { pendiente: 'Por definir', contado: 'De contado', credito: 'A crédito' };
const ESTADOS = {
  por_definir: 'Falta decir si es a crédito',
  sin_valor: 'Valor pendiente',
  vencida: 'Vencida',
  semana: 'Vence esta semana',
  al_dia: 'Al día',
  pagada: 'Pagada',
};

const limpio = (v, n) => String(v || '').trim().slice(0, n) || null;
const pesos = (v) => '$ ' + Number(v).toLocaleString('es-CO', { maximumFractionDigits: 2 });
const centavos = (v) => Math.round(Number(v) * 100) / 100;

function leerFecha(v, mensaje) {
  const t = String(v || '');
  const d = /^\d{4}-\d{2}-\d{2}$/.test(t) ? new Date(t + 'T00:00:00Z') : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) throw new Error(mensaje);
  return t;
}

// Cómo se paga una compra, tal como llega del formulario.
function leerCondiciones({ forma, vence, total }) {
  const f = FORMAS[forma] ? forma : 'pendiente';
  let t = null;
  if (total !== undefined && total !== null && String(total).trim() !== '') {
    t = centavos(total);
    if (!(t > 0)) throw new Error('El total de la factura tiene que ser un número mayor que cero.');
  }
  return {
    forma: f,
    vence: f === 'credito' ? leerFecha(vence, 'Una compra a crédito necesita la fecha de vencimiento.') : null,
    total: t,
  };
}

const SELECT_FACTURA = `
  SELECT d.id, d.numero, d.almacen_id, a.nombre AS almacen, d.proveedor_id, pr.nombre AS proveedor,
         d.factura_proveedor, to_char(d.fecha_factura, 'YYYY-MM-DD') AS fecha_factura, d.creado_en,
         d.forma_compra, to_char(d.vence, 'YYYY-MM-DD') AS vence, d.costos_completos,
         d.costo_total::float8 AS costo_total, d.total_factura::float8 AS total,
         COALESCE((SELECT SUM(x.valor) FROM pagos_proveedor_facturas x
                     JOIN pagos_proveedor p ON p.id = x.pago_id
                    WHERE x.doc_id = d.id AND p.anulado = false), 0)::float8 AS pagado
    FROM inventario_docs d
    JOIN almacenes a ON a.id = d.almacen_id
    JOIN proveedores pr ON pr.id = d.proveedor_id
   WHERE d.motivo = '${MOTIVO_COMPRA}' AND d.anulado = false`;

function conEstado(f, hoy = hoyISO()) {
  const saldo = f.forma_compra === 'credito' && f.total !== null ? centavos(f.total - f.pagado) : 0;
  let estado;
  if (f.forma_compra === 'pendiente') estado = 'por_definir';
  else if (f.total === null) estado = 'sin_valor';
  else if (saldo <= 0) estado = 'pagada';
  else if (f.vence < hoy) estado = 'vencida';
  else if (f.vence <= sumarDias(hoy, 7)) estado = 'semana';
  else estado = 'al_dia';
  return { ...f, saldo, estado, estadoTexto: ESTADOS[estado] };
}

// Facturas a crédito (y las que falta definir), primero las que vencen antes.
async function facturas(db, { proveedorId = null, docIds = null } = {}) {
  const params = [];
  let cond = " AND d.forma_compra IN ('credito','pendiente')";
  if (proveedorId) cond += ` AND d.proveedor_id = $${params.push(Number(proveedorId))}`;
  if (docIds) cond += ` AND d.id = ANY($${params.push(docIds)}::int[])`;
  const { rows } = await db.query(`${SELECT_FACTURA}${cond} ORDER BY d.vence NULLS FIRST, d.id`, params);
  const hoy = hoyISO();
  return rows.map((f) => conEstado(f, hoy));
}

function resumir(lista) {
  const r = { total: 0, vencido: 0, vencidas: 0, semana: 0, vencenSemana: 0, sinValor: 0, porDefinir: 0 };
  for (const f of lista) {
    r.total += f.saldo;
    if (f.estado === 'vencida') { r.vencido += f.saldo; r.vencidas += 1; }
    if (f.estado === 'semana') { r.semana += f.saldo; r.vencenSemana += 1; }
    if (f.estado === 'sin_valor') r.sinValor += 1;
    if (f.estado === 'por_definir') r.porDefinir += 1;
  }
  return r;
}

function porProveedor(lista) {
  const m = new Map();
  for (const f of lista) {
    if (f.estado === 'pagada') continue;
    if (!m.has(f.proveedor_id)) m.set(f.proveedor_id, { id: f.proveedor_id, nombre: f.proveedor, facturas: [] });
    m.get(f.proveedor_id).facturas.push(f);
  }
  return [...m.values()]
    .map((p) => ({ ...p, cuantas: p.facturas.length, ...resumir(p.facturas) }))
    .sort((a, b) => b.vencido - a.vencido || b.total - a.total || a.nombre.localeCompare(b.nombre, 'es'));
}

async function resumen(db) {
  return resumir(await facturas(db));
}

async function pagos(db, { proveedorId, docId = null }) {
  const { rows } = await db.query(
    `SELECT p.*, p.valor::float8 AS valor, u.nombre AS quien,
            (SELECT string_agg(COALESCE(d.factura_proveedor, 'Entrada ' || d.numero), ', ' ORDER BY x.id)
               FROM pagos_proveedor_facturas x JOIN inventario_docs d ON d.id = x.doc_id WHERE x.pago_id = p.id) AS facturas
            ${docId ? ', (SELECT x.valor::float8 FROM pagos_proveedor_facturas x WHERE x.pago_id = p.id AND x.doc_id = $2) AS a_esta' : ''}
       FROM pagos_proveedor p LEFT JOIN usuarios u ON u.id = p.registrado_por
      WHERE p.proveedor_id = $1
        ${docId ? 'AND EXISTS (SELECT 1 FROM pagos_proveedor_facturas x WHERE x.pago_id = p.id AND x.doc_id = $2)' : ''}
      ORDER BY p.fecha DESC, p.id DESC`,
    docId ? [proveedorId, docId] : [proveedorId]
  );
  return rows;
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

// La administración dice (o corrige) si una compra fue de contado o a crédito.
async function ponerCondiciones(pool, { docId, forma, vence, total, usuarioId }) {
  if (!['contado', 'credito'].includes(forma)) throw new Error('Escoge si la compra fue de contado o a crédito.');
  const c = leerCondiciones({ forma, vence, total });
  return enTransaccion(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM inventario_docs WHERE id = $1 AND motivo = $2 FOR UPDATE', [docId, MOTIVO_COMPRA]);
    if (!rows.length) throw new Error('Esa compra no existe.');
    const doc = rows[0];
    if (doc.anulado) throw new Error('Esa compra está anulada.');
    if (!doc.proveedor_id) throw new Error('Esa compra no tiene proveedor.');
    const pagado = await pagadoDe(client, docId);
    if (pagado > 0) {
      if (c.forma !== 'credito') throw new Error(`Esta compra ya tiene pagos por ${pesos(pagado)}. Anúlalos antes de pasarla a contado.`);
      if (c.total === null || c.total < pagado) throw new Error(`El total no puede ser menor que lo ya pagado (${pesos(pagado)}).`);
    }
    await client.query('UPDATE inventario_docs SET forma_compra = $2, vence = $3, total_factura = $4 WHERE id = $1', [docId, c.forma, c.vence, c.total]);
    await bitacora.anotar(client, {
      usuarioId,
      tipo: 'compra_pago',
      tabla: 'inventario_docs',
      registroId: docId,
      almacenId: doc.almacen_id,
      etiqueta: `Factura ${doc.factura_proveedor || doc.numero}`,
      cambios: {
        texto: `${FORMAS[c.forma]}${c.vence ? ', vence ' + c.vence : ''}${c.total !== null ? ', total ' + pesos(c.total) : ', sin total'}` +
          (doc.forma_compra ? ` (antes: ${FORMAS[doc.forma_compra]}${doc.total_factura !== null ? ', ' + pesos(doc.total_factura) : ''})` : ''),
      },
    });
    return c;
  });
}

async function pagadoDe(db, docId) {
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(x.valor), 0)::float8 AS n FROM pagos_proveedor_facturas x
       JOIN pagos_proveedor p ON p.id = x.pago_id WHERE x.doc_id = $1 AND p.anulado = false`,
    [docId]
  );
  return rows[0].n;
}

// Pago a un proveedor: a una factura, o repartido desde la que vence primero.
async function registrarPago(pool, { proveedorId, docId = null, valor, metodo, referencia, nota, fecha, usuarioId }) {
  const v = centavos(valor);
  if (!(v > 0)) throw new Error('Escribe el valor del pago.');
  if (!METODOS.includes(metodo)) throw new Error('Escoge cómo se pagó.');
  const f = leerFecha(fecha, 'Escribe la fecha del pago.');
  if (f > hoyISO()) throw new Error('La fecha del pago no puede ser futura.');
  return enTransaccion(pool, async (client) => {
    // Bloquea primero las facturas y después lee los saldos: dos pagos a la vez no se pasan.
    const { rows: pr } = await client.query('SELECT id, nombre FROM proveedores WHERE id = $1 FOR UPDATE', [proveedorId]);
    if (!pr.length) throw new Error('Ese proveedor no existe.');
    await client.query("SELECT id FROM inventario_docs WHERE proveedor_id = $1 AND forma_compra = 'credito' ORDER BY id FOR UPDATE", [proveedorId]);
    const deben = (await facturas(client, { proveedorId, docIds: docId ? [Number(docId)] : null })).filter((x) => x.saldo > 0);
    if (!deben.length) throw new Error(docId ? 'Esa factura no tiene saldo por pagar.' : `A ${pr[0].nombre} no se le debe nada.`);
    const saldo = centavos(deben.reduce((t, x) => t + x.saldo, 0));
    if (v > saldo) throw new Error(`El pago (${pesos(v)}) es mayor que el saldo (${pesos(saldo)}).`);

    await client.query("SELECT pg_advisory_xact_lock(hashtext('pagos_proveedor'))");
    const { rows: n } = await client.query('SELECT COALESCE(MAX(numero), 0) + 1 AS n FROM pagos_proveedor');
    const { rows } = await client.query(
      `INSERT INTO pagos_proveedor (numero, proveedor_id, fecha, valor, metodo, referencia, nota, registrado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [n[0].n, proveedorId, f, v, metodo, limpio(referencia, 80), limpio(nota, 200), usuarioId]
    );
    let resta = v;
    for (const x of deben) {
      if (resta <= 0) break;
      const parte = Math.min(resta, x.saldo);
      await client.query('INSERT INTO pagos_proveedor_facturas (pago_id, doc_id, valor) VALUES ($1,$2,$3)', [rows[0].id, x.id, parte]);
      resta = centavos(resta - parte);
    }
    await bitacora.anotar(client, {
      usuarioId,
      tipo: 'pago_proveedor',
      tabla: 'pagos_proveedor',
      registroId: rows[0].id,
      etiqueta: `Pago N° ${n[0].n}`,
      cambios: { texto: `${pr[0].nombre}: ${pesos(v)} por ${metodo.toLowerCase()}` },
    });
    return { id: rows[0].id, numero: n[0].n, saldo: centavos(saldo - v) };
  });
}

async function anularPago(pool, { pagoId, usuarioId }) {
  return enTransaccion(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE pagos_proveedor SET anulado = true, anulado_por = $1, anulado_en = now()
        WHERE id = $2 AND anulado = false RETURNING *`,
      [usuarioId, pagoId]
    );
    if (!rows.length) throw new Error('Pago no encontrado o ya anulado.');
    await bitacora.anotar(client, {
      usuarioId,
      tipo: 'pago_proveedor_anulado',
      tabla: 'pagos_proveedor',
      registroId: pagoId,
      etiqueta: `Pago N° ${rows[0].numero}`,
      cambios: { texto: `Anulado: ${pesos(rows[0].valor)}. La deuda volvió.` },
    });
    return rows[0];
  });
}

async function cargarPago(db, id) {
  const { rows } = await db.query(
    `SELECT p.*, p.valor::float8 AS valor, pr.nombre AS proveedor, pr.nit, u.nombre AS quien, ua.nombre AS anulado_quien
       FROM pagos_proveedor p JOIN proveedores pr ON pr.id = p.proveedor_id
       LEFT JOIN usuarios u ON u.id = p.registrado_por
       LEFT JOIN usuarios ua ON ua.id = p.anulado_por
      WHERE p.id = $1`,
    [id]
  );
  if (!rows.length) return null;
  const { rows: partes } = await db.query(
    `SELECT x.doc_id, x.valor::float8 AS valor, d.factura_proveedor, d.numero, a.nombre AS almacen
       FROM pagos_proveedor_facturas x JOIN inventario_docs d ON d.id = x.doc_id JOIN almacenes a ON a.id = d.almacen_id
      WHERE x.pago_id = $1 ORDER BY x.id`,
    [id]
  );
  return { pago: rows[0], partes };
}

module.exports = {
  METODOS,
  FORMAS,
  ESTADOS,
  leerCondiciones,
  facturas,
  resumir,
  porProveedor,
  resumen,
  pagos,
  ponerCondiciones,
  registrarPago,
  anularPago,
  cargarPago,
};
