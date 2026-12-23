/* Bitácora de cambios sensibles.
   Los cambios de columnas (precios, costos, usuarios, gastos, almacenes) los anotan los
   disparadores de la base (schema.sql). Aquí se anotan los eventos que no son un cambio de
   columna (anular, corregir una factura, aprobar o rechazar) y se arma la lista para leerla. */

async function anotar(db, { usuarioId, tipo, tabla = null, registroId = null, almacenId = null, etiqueta = null, cambios = null }) {
  await db.query(
    `INSERT INTO bitacora (usuario_id, tipo, tabla, registro_id, almacen_id, etiqueta, cambios)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [usuarioId || null, tipo, tabla, registroId, almacenId, etiqueta, cambios ? JSON.stringify(cambios) : null]
  );
}

const GRUPOS = {
  precios: ['producto', 'catalogo', 'precio_almacen'],
  usuarios: ['usuario', 'usuario_nuevo', 'ingreso_bloqueado'],
  gastos: ['gasto', 'gasto_nuevo'],
  facturas: ['factura_anulada', 'factura_corregida', 'anulacion_solicitada', 'anulacion_rechazada'],
  inventario: ['compra', 'compra_anulada', 'compra_pago', 'pago_proveedor', 'pago_proveedor_anulado', 'traslado_recibido', 'devolucion', 'cierre_mes'],
  almacenes: ['almacen', 'permiso'],
};
const GRUPO_TEXTO = {
  precios: 'Precios y costos',
  usuarios: 'Usuarios y claves',
  gastos: 'Gastos',
  facturas: 'Facturas y anulaciones',
  inventario: 'Compras e inventario',
  almacenes: 'Almacenes',
};

const CAMPO = {
  precio_venta: 'precio de venta',
  precio_costo: 'costo',
  stock_minimo: 'mínimo',
  activo: 'activo',
  nombre: 'nombre',
  usuario: 'usuario',
  rol: 'rol',
  almacen_id: 'almacén',
  clave: 'clave',
  valor: 'valor',
  concepto: 'concepto',
  fecha: 'fecha',
  anulado: 'anulado',
  region_id: 'región',
  metodos_pago: 'formas de pago',
  permite_negativos: 'vende sin existencias',
};
const DINERO = new Set(['precio_venta', 'precio_costo', 'valor']);
const nf = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });

function valorTexto(campo, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'sí' : 'no';
  if (DINERO.has(campo)) return '$ ' + nf.format(Number(v));
  if (campo === 'stock_minimo') return nf.format(Number(v));
  return String(v);
}

const QUE = {
  producto: 'Producto',
  catalogo: 'Catálogo',
  precio_almacen: 'Precio del almacén',
  usuario: 'Usuario',
  usuario_nuevo: 'Usuario creado',
  gasto: 'Gasto',
  gasto_nuevo: 'Gasto registrado',
  almacen: 'Almacén',
  factura_anulada: 'Factura anulada',
  factura_corregida: 'Factura corregida',
  anulacion_solicitada: 'Pidió anular',
  anulacion_rechazada: 'Anulación rechazada',
  ingreso_bloqueado: 'Entrada bloqueada',
  compra: 'Compra registrada',
  compra_anulada: 'Compra anulada',
  compra_pago: 'Forma de pago de compra',
  pago_proveedor: 'Pago a proveedor',
  pago_proveedor_anulado: 'Pago a proveedor anulado',
  traslado_recibido: 'Traslado recibido',
  devolucion: 'Devolución de venta',
  cierre_mes: 'Cierre de mes',
  permiso: 'Permiso',
};

// Una línea legible por cada registro.
function describir(fila) {
  const c = fila.cambios || {};
  let detalle;
  if (fila.tipo.endsWith('_nuevo')) {
    detalle = Object.entries(c)
      .filter(([k]) => k !== 'clave')
      .map(([k, [, d]]) => `${CAMPO[k] || k}: ${valorTexto(k, d)}`)
      .join(' · ');
  } else if (['factura_anulada', 'anulacion_solicitada', 'anulacion_rechazada', 'factura_corregida', 'compra',
    'compra_anulada', 'compra_pago', 'pago_proveedor', 'pago_proveedor_anulado', 'traslado_recibido', 'devolucion', 'cierre_mes', 'ingreso_bloqueado', 'permiso'].includes(fila.tipo)) {
    detalle = c.texto || '';
  } else {
    detalle = Object.entries(c)
      .map(([k, par]) => {
        if (!Array.isArray(par)) return `${CAMPO[k] || k}: ${valorTexto(k, par)}`;
        if (k === 'clave') return 'cambió la clave';
        if (k === 'anulado' && par[1] === true) return 'lo anuló';
        return `${CAMPO[k] || k}: ${valorTexto(k, par[0])} → ${valorTexto(k, par[1])}`;
      })
      .join(' · ');
  }
  return { que: QUE[fila.tipo] || fila.tipo, detalle };
}

async function listar(pool, { desde, hasta, grupo, usuarioId, almacenId, limite = 3000 }) {
  const params = [desde, hasta];
  const cond = [];
  if (grupo && GRUPOS[grupo]) {
    params.push(GRUPOS[grupo]);
    cond.push(`b.tipo = ANY($${params.length}::text[])`);
  }
  if (usuarioId) {
    params.push(Number(usuarioId));
    cond.push(`b.usuario_id = $${params.length}`);
  }
  if (almacenId) {
    params.push(Number(almacenId));
    cond.push(`b.almacen_id = $${params.length}`);
  }
  const { rows } = await pool.query(
    `SELECT b.*, u.nombre AS quien, u.usuario AS quien_usuario, a.nombre AS almacen
       FROM bitacora b
       LEFT JOIN usuarios u ON u.id = b.usuario_id
       LEFT JOIN almacenes a ON a.id = b.almacen_id
      WHERE (b.creado_en AT TIME ZONE 'America/Bogota')::date BETWEEN $1 AND $2
        ${cond.length ? 'AND ' + cond.join(' AND ') : ''}
      ORDER BY b.creado_en DESC, b.id DESC
      LIMIT ${Number(limite) || 3000}`,
    params
  );
  return rows.map((f) => ({ ...f, ...describir(f) }));
}

module.exports = { anotar, listar, describir, GRUPOS, GRUPO_TEXTO };
