/* Clientes y crédito.

   · Los clientes son de toda la empresa: el mismo cliente puede comprar en cualquier almacén.
   · El almacén crea clientes y puede PEDIR crédito para uno; solo un administrador lo
     AUTORIZA, con un cupo y un plazo. También lo puede suspender.
   · Vender a crédito es pagar con la forma de pago «Crédito». No entra a la caja.
   · Los abonos bajan la deuda y sí entran a la caja del día, por su forma de pago.

   Deuda (saldo) = lo vendido a crédito en facturas vigentes − abonos vigentes.
   Disponible     = cupo − saldo. */

const { iso } = require('./kardex');

const ES_CREDITO = /cr[eé]dito/i;
const esCredito = (metodo) => ES_CREDITO.test(String(metodo || ''));
const ESTADOS = { no: 'Sin crédito', solicitado: 'Crédito solicitado', autorizado: 'Crédito autorizado', suspendido: 'Crédito suspendido' };

function limpio(v, max) {
  return String(v == null ? '' : v).trim().replace(/\s+/g, ' ').slice(0, max);
}

const SQL_SALDO = `
  COALESCE((SELECT SUM(p.valor) FROM documento_pagos p JOIN documentos d ON d.id = p.documento_id
             WHERE d.cliente_id = c.id AND d.tipo = 'factura' AND d.anulada = false
               AND p.metodo ~* 'cr[eé]dito'), 0)
  - COALESCE((SELECT SUM(a.valor) FROM abonos a WHERE a.cliente_id = c.id AND a.anulado = false), 0)
  - COALESCE((SELECT SUM(dv.total) FROM devoluciones dv JOIN documentos dd ON dd.id = dv.documento_id
               WHERE dd.cliente_id = c.id AND dv.metodo = 'Crédito' AND dv.anulada = false), 0)`;

const SELECT_CLIENTE = `
  SELECT c.*, c.cupo::float8 AS cupo, c.cupo_solicitado::float8 AS cupo_solicitado,
         (${SQL_SALDO})::float8 AS saldo,
         ua.nombre AS autorizado_quien, us.nombre AS solicitado_quien, al.nombre AS almacen_nombre
    FROM clientes c
    LEFT JOIN usuarios ua ON ua.id = c.autorizado_por
    LEFT JOIN usuarios us ON us.id = c.solicitado_por
    LEFT JOIN almacenes al ON al.id = c.almacen_id`;

function conCalculos(c) {
  if (!c) return c;
  const saldo = Math.round(Number(c.saldo) || 0);
  const disponible = c.credito === 'autorizado' ? Math.max(0, Number(c.cupo) - saldo) : 0;
  return { ...c, saldo, disponible, estadoTexto: ESTADOS[c.credito] || c.credito };
}

async function buscar(pool, { q, limite = 12, soloActivos = true }) {
  const texto = limpio(q, 60);
  if (!texto) return [];
  const { rows } = await pool.query(
    `${SELECT_CLIENTE}
      WHERE (${soloActivos ? 'c.activo AND ' : ''}(c.nombre ILIKE '%' || $1 || '%' OR c.documento ILIKE $1 || '%' OR c.telefono ILIKE '%' || $1 || '%'))
      ORDER BY (c.documento ILIKE $1) DESC, c.nombre LIMIT $2`,
    [texto, limite]
  );
  return rows.map(conCalculos);
}

async function cargar(db, id) {
  const { rows } = await db.query(`${SELECT_CLIENTE} WHERE c.id = $1`, [id]);
  return conCalculos(rows[0]);
}

async function listar(pool, { filtro, q }) {
  const params = [];
  let cond = 'WHERE c.activo';
  if (q) {
    params.push(limpio(q, 60));
    cond += ` AND (c.nombre ILIKE '%' || $1 || '%' OR c.documento ILIKE $1 || '%')`;
  }
  if (filtro === 'solicitudes') cond += " AND c.credito = 'solicitado'";
  if (filtro === 'credito') cond += " AND c.credito IN ('autorizado','suspendido')";
  const { rows } = await pool.query(`${SELECT_CLIENTE} ${cond} ORDER BY c.nombre LIMIT 1000`, params);
  let lista = rows.map(conCalculos);
  if (filtro === 'deben') lista = lista.filter((c) => c.saldo > 0);
  return lista;
}

async function crear(pool, { nombre, documento, telefono, direccion, nota, almacenId, usuarioId }) {
  const n = limpio(nombre, 160);
  if (n.length < 3) throw new Error('Escribe el nombre del cliente.');
  const doc = limpio(documento, 30).replace(/[^\dA-Za-z-]/g, '');
  if (doc) {
    const { rows } = await pool.query('SELECT id, nombre FROM clientes WHERE lower(documento) = lower($1)', [doc]);
    if (rows.length) throw new Error(`Ya existe un cliente con el documento ${doc}: ${rows[0].nombre}.`);
  }
  const { rows } = await pool.query(
    `INSERT INTO clientes (nombre, documento, telefono, direccion, nota, almacen_id, creado_por)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [n, doc || null, limpio(telefono, 40) || null, limpio(direccion, 160) || null, limpio(nota, 300) || null, almacenId || null, usuarioId]
  );
  return rows[0].id;
}

async function editar(pool, id, { nombre, documento, telefono, direccion, nota }) {
  const n = limpio(nombre, 160);
  if (n.length < 3) throw new Error('Escribe el nombre del cliente.');
  const doc = limpio(documento, 30).replace(/[^\dA-Za-z-]/g, '');
  if (doc) {
    const { rows } = await pool.query('SELECT id, nombre FROM clientes WHERE lower(documento) = lower($1) AND id <> $2', [doc, id]);
    if (rows.length) throw new Error(`Ya existe un cliente con el documento ${doc}: ${rows[0].nombre}.`);
  }
  await pool.query(
    'UPDATE clientes SET nombre=$1, documento=$2, telefono=$3, direccion=$4, nota=$5 WHERE id=$6',
    [n, doc || null, limpio(telefono, 40) || null, limpio(direccion, 160) || null, limpio(nota, 300) || null, id]
  );
}

// El almacén pide crédito para un cliente. Lo autoriza un administrador.
async function solicitarCredito(pool, { clienteId, cupo, nota, usuarioId }) {
  const c = await cargar(pool, clienteId);
  if (!c) throw new Error('Cliente no encontrado.');
  if (!c.documento) throw new Error('Para pedir crédito, el cliente necesita su cédula o NIT. Edítalo y agrégalo.');
  if (!c.telefono) throw new Error('Para pedir crédito, el cliente necesita un teléfono. Edítalo y agrégalo.');
  if (c.credito === 'autorizado') throw new Error('Ese cliente ya tiene crédito autorizado.');
  const valor = Math.round(Number(cupo) || 0);
  if (!(valor > 0)) throw new Error('Escribe el cupo que pide el cliente.');
  await pool.query(
    `UPDATE clientes SET credito = 'solicitado', cupo_solicitado = $1, solicitud_nota = $2,
            solicitado_por = $3, solicitado_en = now() WHERE id = $4`,
    [valor, limpio(nota, 300) || null, usuarioId, clienteId]
  );
}

// Solo administrador: autorizar (o cambiar cupo y plazo), suspender o quitar el crédito.
async function decidirCredito(pool, { clienteId, accion, cupo, plazo, usuarioId }) {
  const c = await cargar(pool, clienteId);
  if (!c) throw new Error('Cliente no encontrado.');
  if (accion === 'autorizar') {
    const valor = Math.round(Number(cupo) || 0);
    if (!(valor > 0)) throw new Error('Escribe el cupo autorizado.');
    const dias = Math.round(Number(plazo) || 30);
    if (dias < 1 || dias > 365) throw new Error('El plazo debe estar entre 1 y 365 días.');
    await pool.query(
      `UPDATE clientes SET credito = 'autorizado', cupo = $1, plazo_dias = $2, autorizado_por = $3, autorizado_en = now()
        WHERE id = $4`,
      [valor, dias, usuarioId, clienteId]
    );
    return `Crédito de ${c.nombre} autorizado por ${valor.toLocaleString('es-CO')} a ${dias} días.`;
  }
  if (accion === 'suspender') {
    if (c.credito !== 'autorizado') throw new Error('Ese cliente no tiene crédito autorizado.');
    await pool.query(`UPDATE clientes SET credito = 'suspendido', autorizado_por = $1, autorizado_en = now() WHERE id = $2`, [
      usuarioId,
      clienteId,
    ]);
    return `Crédito de ${c.nombre} suspendido: ya no puede comprar a crédito, pero sus abonos se siguen recibiendo.`;
  }
  if (accion === 'negar') {
    await pool.query(
      `UPDATE clientes SET credito = 'no', cupo = 0, autorizado_por = $1, autorizado_en = now() WHERE id = $2`,
      [usuarioId, clienteId]
    );
    return c.credito === 'solicitado' ? `Solicitud de crédito de ${c.nombre} negada.` : `Crédito de ${c.nombre} quitado.`;
  }
  throw new Error('Acción no válida.');
}

// Revisa que una venta a crédito se pueda hacer. `excluirDocumento` es la factura que se
// está corrigiendo: lo que ya tenía a crédito no cuenta dos veces.
async function validarCredito(db, { clienteId, valor, excluirDocumento }) {
  if (!(valor > 0)) return null;
  if (!clienteId) throw new Error('Para vender a crédito, escoge un cliente registrado con crédito autorizado.');
  const c = await cargar(db, clienteId);
  if (!c || !c.activo) throw new Error('Cliente no encontrado.');
  if (c.credito !== 'autorizado') {
    throw new Error(`${c.nombre} no tiene crédito autorizado (${c.estadoTexto.toLowerCase()}). Solo un administrador lo autoriza.`);
  }
  let saldo = c.saldo;
  if (excluirDocumento) {
    const { rows } = await db.query(
      `SELECT COALESCE(SUM(p.valor),0)::float8 AS v FROM documento_pagos p JOIN documentos d ON d.id = p.documento_id
        WHERE d.id = $1 AND d.cliente_id = $2 AND d.anulada = false AND p.metodo ~* 'cr[eé]dito'`,
      [excluirDocumento, clienteId]
    );
    saldo -= rows[0].v;
  }
  const disponible = Number(c.cupo) - saldo;
  if (valor > disponible + 0.5) {
    throw new Error(
      `El crédito de ${c.nombre} no alcanza: cupo ${Number(c.cupo).toLocaleString('es-CO')}, debe ` +
        `${Math.round(saldo).toLocaleString('es-CO')}, disponible ${Math.max(0, Math.round(disponible)).toLocaleString('es-CO')}.`
    );
  }
  return c;
}

async function registrarAbono(pool, { clienteId, almacenId, valor, metodo, nota, fecha, usuarioId }) {
  const v = Math.round(Number(valor) || 0);
  if (!(v > 0)) throw new Error('Escribe el valor del abono.');
  const m = limpio(metodo, 40);
  if (!m) throw new Error('Escoge cómo pagó el abono.');
  if (esCredito(m)) throw new Error('Un abono no se puede pagar «a crédito».');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM clientes WHERE id = $1 FOR UPDATE', [clienteId]);
    const c = await cargar(client, clienteId);
    if (!c) throw new Error('Cliente no encontrado.');
    if (c.saldo <= 0) throw new Error(`${c.nombre} no tiene deuda.`);
    if (v > c.saldo) {
      throw new Error(`El abono (${v.toLocaleString('es-CO')}) es mayor que la deuda de ${c.nombre} (${c.saldo.toLocaleString('es-CO')}).`);
    }
    await client.query('SELECT id FROM almacenes WHERE id = $1 FOR UPDATE', [almacenId]);
    const { rows: n } = await client.query('SELECT COALESCE(MAX(numero),0) + 1 AS n FROM abonos WHERE almacen_id = $1', [
      almacenId,
    ]);
    const { rows } = await client.query(
      `INSERT INTO abonos (cliente_id, almacen_id, numero, fecha, valor, metodo, nota, registrado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [clienteId, almacenId, n[0].n, fecha, v, m, limpio(nota, 200) || null, usuarioId]
    );
    await client.query('COMMIT');
    return { id: rows[0].id, numero: n[0].n, saldo: c.saldo - v };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function anularAbono(pool, { abonoId, usuarioId }) {
  const { rows } = await pool.query(
    `UPDATE abonos SET anulado = true, anulado_por = $1, anulado_en = now()
      WHERE id = $2 AND anulado = false RETURNING *`,
    [usuarioId, abonoId]
  );
  if (!rows.length) throw new Error('Abono no encontrado o ya anulado.');
  return rows[0];
}

async function cargarAbono(pool, { abonoId, almacenIds }) {
  const { rows } = await pool.query(
    `SELECT a.*, a.valor::float8 AS valor, c.nombre AS cliente, c.documento, al.nombre AS almacen, al.encabezado,
            al.direccion, al.telefono, al.nit, u.nombre AS quien
       FROM abonos a JOIN clientes c ON c.id = a.cliente_id JOIN almacenes al ON al.id = a.almacen_id
       LEFT JOIN usuarios u ON u.id = a.registrado_por
      WHERE a.id = $1 ${almacenIds ? 'AND a.almacen_id = ANY($2::int[])' : ''}`,
    almacenIds ? [abonoId, almacenIds] : [abonoId]
  );
  return rows[0] || null;
}

// Estado de cuenta: compras a crédito y abonos, con el saldo después de cada uno. Los abonos
// cubren primero las compras más viejas; así se sabe desde cuándo debe (mora).
async function estadoDeCuenta(pool, clienteId) {
  const c = await cargar(pool, clienteId);
  if (!c) return null;
  const [compras, abonos, otras, devueltas] = await Promise.all([
    pool.query(
      `SELECT d.id, d.numero, d.fecha, d.creado_en, a.nombre AS almacen, d.almacen_id, d.total::float8 AS total,
              SUM(p.valor)::float8 AS credito
         FROM documentos d JOIN documento_pagos p ON p.documento_id = d.id JOIN almacenes a ON a.id = d.almacen_id
        WHERE d.cliente_id = $1 AND d.tipo = 'factura' AND d.anulada = false AND p.metodo ~* 'cr[eé]dito'
        GROUP BY d.id, a.nombre ORDER BY d.fecha, d.creado_en`,
      [clienteId]
    ),
    pool.query(
      `SELECT ab.*, ab.valor::float8 AS valor, a.nombre AS almacen, u.nombre AS quien, ua.nombre AS anulado_quien
         FROM abonos ab JOIN almacenes a ON a.id = ab.almacen_id
         LEFT JOIN usuarios u ON u.id = ab.registrado_por LEFT JOIN usuarios ua ON ua.id = ab.anulado_por
        WHERE ab.cliente_id = $1 ORDER BY ab.fecha, ab.creado_en`,
      [clienteId]
    ),
    pool.query(
      `SELECT d.id, d.numero, d.fecha, d.total::float8 AS total, a.nombre AS almacen
         FROM documentos d JOIN almacenes a ON a.id = d.almacen_id
        WHERE d.cliente_id = $1 AND d.tipo = 'factura' AND d.anulada = false
          AND NOT EXISTS (SELECT 1 FROM documento_pagos p WHERE p.documento_id = d.id AND p.metodo ~* 'cr[eé]dito')
        ORDER BY d.fecha DESC LIMIT 50`,
      [clienteId]
    ),
    // Devoluciones de facturas a crédito: bajan la deuda como un abono.
    pool.query(
      `SELECT dv.id, dv.numero, dv.fecha, dv.creado_en, dv.total::float8 AS valor, dv.almacen_id, a.nombre AS almacen,
              d.numero AS factura_numero, 'Devolución' AS metodo, false AS anulado
         FROM devoluciones dv JOIN documentos d ON d.id = dv.documento_id JOIN almacenes a ON a.id = dv.almacen_id
        WHERE d.cliente_id = $1 AND dv.metodo = 'Crédito' AND dv.anulada = false ORDER BY dv.fecha, dv.creado_en`,
      [clienteId]
    ),
  ]);

  const movimientos = [
    ...compras.rows.map((f) => ({ clase: 'compra', fecha: iso(f.fecha), orden: new Date(f.creado_en).getTime(), ...f, valor: f.credito })),
    ...abonos.rows.map((a) => ({ clase: 'abono', fecha: iso(a.fecha), orden: new Date(a.creado_en).getTime(), ...a })),
    ...devueltas.rows.map((d) => ({ clase: 'devolucion', fecha: iso(d.fecha), orden: new Date(d.creado_en).getTime(), ...d })),
  ].sort((x, y) => (x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : x.orden - y.orden));
  let saldo = 0;
  for (const m of movimientos) {
    if (m.clase === 'compra') saldo += m.valor;
    else if (!m.anulado) saldo -= m.valor;
    m.saldo = Math.round(saldo);
  }

  // Mora: la compra más vieja que los abonos todavía no alcanzan a cubrir.
  let abonado =
    abonos.rows.filter((a) => !a.anulado).reduce((t, a) => t + a.valor, 0) + devueltas.rows.reduce((t, d) => t + d.valor, 0);
  let debeDesde = null;
  for (const f of compras.rows) {
    if (abonado >= f.credito - 0.5) {
      abonado -= f.credito;
      continue;
    }
    debeDesde = iso(f.fecha);
    break;
  }
  let diasMora = 0;
  if (debeDesde) {
    const dias = Math.floor((Date.now() - Date.parse(debeDesde + 'T12:00:00Z')) / 86400000);
    diasMora = Math.max(0, dias - c.plazo_dias);
  }
  return { cliente: c, movimientos: movimientos.reverse(), debeDesde, diasMora, otras: otras.rows };
}

// Abonos recibidos en un almacén un día (para la caja). `usuarioId` filtra por caja.
async function abonosDelDia(pool, { almacenId, fecha, usuarioId }) {
  const params = [almacenId, fecha];
  if (usuarioId) params.push(usuarioId);
  const { rows } = await pool.query(
    `SELECT ab.*, ab.valor::float8 AS valor, c.nombre AS cliente
       FROM abonos ab JOIN clientes c ON c.id = ab.cliente_id
      WHERE ab.almacen_id = $1 AND ab.fecha = $2 AND ab.anulado = false ${usuarioId ? 'AND ab.registrado_por = $3' : ''}
      ORDER BY ab.creado_en`,
    params
  );
  return rows;
}

// Cartera para administración: cuánto deben, cuánto está vencido y solicitudes pendientes.
async function resumenCartera(pool) {
  const lista = await listar(pool, {});
  const conDeuda = lista.filter((c) => c.saldo > 0);
  return {
    clientes: lista.length,
    conCredito: lista.filter((c) => c.credito === 'autorizado').length,
    solicitudes: lista.filter((c) => c.credito === 'solicitado').length,
    deben: conDeuda.length,
    total: conDeuda.reduce((t, c) => t + c.saldo, 0),
  };
}

module.exports = {
  ESTADOS,
  esCredito,
  buscar,
  cargar,
  listar,
  crear,
  editar,
  solicitarCredito,
  decidirCredito,
  validarCredito,
  registrarAbono,
  anularAbono,
  cargarAbono,
  estadoDeCuenta,
  abonosDelDia,
  resumenCartera,
};
