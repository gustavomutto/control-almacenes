/* Inventario: existencias, kardex, entradas, salidas, conteos y traslados. Sin dinero.
   Entran el rol «inventario» (todos los almacenes, o solo el suyo si tiene uno asignado),
   la jefa y el administrador. */
const express = require('express');
const pool = require('../db/pool');
const { hoyISO } = require('../lib/fecha');
const { fechaTexto, horaTexto, papelCss, papelEfectivo } = require('../lib/impresion');
const historial = require('../lib/historial');
const kardex = require('../lib/kardex');
const ventasCantidad = require('../lib/ventas_cantidad');
const { crearTraslado, cargarTraslado, listarTraslados } = require('../lib/traslados');

const router = express.Router();

// Los almacenes que esta persona puede ver (bodegas incluidas: también guardan mercancía).
async function sedesPermitidas(req) {
  const u = req.session.usuario;
  const soloUno = u.rol === 'inventario' && u.almacenId;
  const { rows } = await pool.query(
    `SELECT id, nombre, es_bodega FROM almacenes
      WHERE activo = true ${soloUno ? 'AND id = $1' : ''}
      ORDER BY es_bodega, nombre`,
    soloUno ? [u.almacenId] : []
  );
  return rows;
}

// El almacén escogido en la pantalla. `permitirTodos` deja ver todos a la vez (consultas).
function escoger(sedes, valor, permitirTodos) {
  if (permitirTodos && (valor === undefined || valor === '' || valor === 'todos') && sedes.length > 1) {
    return { elegido: 'todos', ids: sedes.map((s) => s.id), nombre: 'Todos los almacenes' };
  }
  const s = sedes.find((x) => String(x.id) === String(valor)) || sedes[0];
  return s ? { elegido: String(s.id), ids: [s.id], nombre: s.nombre } : { elegido: '', ids: [], nombre: '' };
}

function rango(req) {
  const hoy = hoyISO();
  const r = historial.leerRango(req.query, hoy);
  return {
    hoy,
    ...r,
    atajos: historial.atajos(hoy),
    rangoTexto: r.desde === r.hasta ? fechaTexto(r.desde) : `${fechaTexto(r.desde)} al ${fechaTexto(r.hasta)}`,
  };
}

function enlace(base, valores) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(valores)) if (v !== undefined && v !== null && v !== '') qs.set(k, v);
  const s = qs.toString();
  return base + (s ? '?' + s : '');
}

function excel(res, nombre, buffer) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}.xlsx"`);
  res.send(buffer);
}

const comun = (req, sedes, extra) => ({
  sedes,
  mensaje: req.query.ok || null,
  error: req.query.error || null,
  ...extra,
});

// ======================= EXISTENCIAS (stock de hoy) =======================

async function datosExistencias(req) {
  const sedes = await sedesPermitidas(req);
  const sel = escoger(sedes, req.query.almacen, true);
  const filtro = ['cero', 'negativos', 'con'].includes(req.query.filtro) ? req.query.filtro : '';
  const buscar = String(req.query.buscar || '').trim().slice(0, 80);
  const conQuitados = req.query.quitados === '1';
  const datos = sel.ids.length
    ? await kardex.existencias(pool, { almacenIds: sel.ids, buscar, filtro, conQuitados })
    : { productos: [], totales: { productos: 0, con: 0, cero: 0, negativos: 0, unidades: 0 } };
  return { sedes, sel, filtro, buscar, conQuitados, datos };
}

router.get('/', async (req, res) => {
  const { sedes, sel, filtro, buscar, conQuitados, datos } = await datosExistencias(req);
  const actual = { almacen: sel.elegido, filtro, buscar, quitados: conQuitados ? '1' : '' };
  res.render('inventario/existencias', comun(req, sedes, {
    sel,
    filtro,
    buscar,
    conQuitados,
    ...datos,
    hoy: hoyISO(),
    enlace: (c) => enlace('/inventario', { ...actual, ...c }),
    enlaceExcel: enlace('/inventario/existencias.xlsx', actual),
    activo: 'inv-existencias',
  }));
});

router.get('/existencias.xlsx', async (req, res) => {
  const { sel, datos } = await datosExistencias(req);
  excel(res, `existencias_${sel.nombre.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()}_${hoyISO()}`, kardex.existenciasExcel(datos.productos));
});

// ======================= MOVIMIENTOS ENTRE DOS FECHAS =======================

async function datosMovimientos(req) {
  const sedes = await sedesPermitidas(req);
  const sel = escoger(sedes, req.query.almacen, true);
  const r = rango(req);
  const buscar = String(req.query.buscar || '').trim().slice(0, 80);
  const clase = ['entrada', 'venta', 'devolucion', 'traslado', 'salida', 'ajuste'].includes(req.query.clase)
    ? req.query.clase
    : '';
  const vista = req.query.vista === 'detalle' ? 'detalle' : 'resumen';
  const params = { almacenIds: sel.ids, desde: r.desde, hasta: r.hasta, buscar };
  const [resumen, detalle] = await Promise.all([
    vista === 'resumen' || req.path.endsWith('.xlsx')
      ? kardex.resumenPorProducto(pool, params)
      : { filas: [], totales: {} },
    vista === 'detalle' || req.path.endsWith('.xlsx')
      ? kardex.detalleMovimientos(pool, { ...params, clase })
      : [],
  ]);
  return { sedes, sel, r, buscar, clase, vista, resumen, detalle };
}

router.get('/movimientos', async (req, res) => {
  const d = await datosMovimientos(req);
  const actual = {
    almacen: d.sel.elegido,
    desde: d.r.desde,
    hasta: d.r.hasta,
    buscar: d.buscar,
    vista: d.vista,
    clase: d.clase,
  };
  res.render('inventario/movimientos', comun(req, d.sedes, {
    ...d,
    ...d.r,
    enlace: (c) => enlace('/inventario/movimientos', { ...actual, ...c }),
    enlaceKardex: (id) => enlace(`/inventario/producto/${id}`, { desde: d.r.desde, hasta: d.r.hasta }),
    enlaceExcel: enlace('/inventario/movimientos.xlsx', actual),
    activo: 'inv-movimientos',
  }));
});

router.get('/movimientos.xlsx', async (req, res) => {
  const d = await datosMovimientos(req);
  excel(res, `movimientos_${d.r.desde}_a_${d.r.hasta}`, kardex.movimientosExcel(d.resumen, d.detalle));
});

// ======================= VENTAS EN CANTIDADES =======================
// Cuánto se vendió de cada producto (sin plata): hoy, esta semana, el mes o cualquier rango.

async function datosVentas(req) {
  const sedes = (await sedesPermitidas(req)).filter((s) => !s.es_bodega);
  const sel = escoger(sedes, req.query.almacen, true);
  const r = rango(req);
  const buscar = String(req.query.buscar || '').trim().slice(0, 80);
  const vista = req.query.vista === 'dias' ? 'dias' : 'productos';
  const datos = sel.ids.length
    ? await ventasCantidad.consultar(pool, { almacenIds: sel.ids, desde: r.desde, hasta: r.hasta, buscar })
    : { productos: [], dias: [], totales: { cantidad: 0, productos: 0, facturas: 0, dias: 0 } };
  return { sedes, sel, r, buscar, vista, datos };
}

router.get('/ventas', async (req, res) => {
  const d = await datosVentas(req);
  const actual = { almacen: d.sel.elegido, desde: d.r.desde, hasta: d.r.hasta, buscar: d.buscar, vista: d.vista };
  res.render('inventario/ventas', comun(req, d.sedes, {
    ...d,
    ...d.r,
    enlace: (c) => enlace('/inventario/ventas', { ...actual, ...c }),
    enlaceExcel: enlace('/inventario/ventas.xlsx', actual),
    activo: 'inv-ventas',
  }));
});

router.get('/ventas.xlsx', async (req, res) => {
  const d = await datosVentas(req);
  excel(res, `ventas_cantidades_${d.r.desde}_a_${d.r.hasta}`, ventasCantidad.excel(d.datos, { desde: d.r.desde, hasta: d.r.hasta, nombre: d.sel.nombre }));
});

// ======================= KARDEX DE UN PRODUCTO =======================

async function datosKardex(req) {
  const sedes = await sedesPermitidas(req);
  const r = rango(req);
  const k = await kardex.kardexProducto(pool, { productoId: Number(req.params.id), desde: r.desde, hasta: r.hasta });
  if (!k || !sedes.some((s) => s.id === k.producto.almacen_id)) return { sedes, r, k: null };
  return { sedes, r, k };
}

// El Excel va primero: si no, «/producto/12.xlsx» caería en la ruta de la pantalla.
router.get('/producto/:id.xlsx', async (req, res) => {
  const { r, k } = await datosKardex(req);
  if (!k) return res.status(404).render('404');
  const nombre = k.producto.nombre.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40).toLowerCase();
  excel(res, `kardex_${nombre}_${r.desde}_a_${r.hasta}`, kardex.kardexExcel(k));
});

router.get('/producto/:id', async (req, res) => {
  const { sedes, r, k } = await datosKardex(req);
  if (!k) return res.status(404).render('404');
  res.render('inventario/kardex', comun(req, sedes, {
    ...r,
    k,
    enlace: (c) => enlace(`/inventario/producto/${k.producto.id}`, { desde: r.desde, hasta: r.hasta, ...c }),
    enlaceExcel: enlace(`/inventario/producto/${k.producto.id}.xlsx`, { desde: r.desde, hasta: r.hasta }),
    activo: 'inv-movimientos',
  }));
});

// ======================= REGISTRAR ENTRADA / SALIDA =======================

async function productosPara(almacenId) {
  const { rows } = await pool.query(
    `SELECT id, nombre, unidad, existencias::float8 AS existencias
       FROM productos WHERE almacen_id = $1 AND activo = true AND controla_stock = true ORDER BY nombre`,
    [almacenId]
  );
  return rows;
}

router.get(['/entrada', '/salida'], async (req, res) => {
  const tipo = req.path === '/entrada' ? 'entrada' : 'salida';
  const sedes = await sedesPermitidas(req);
  const sel = escoger(sedes, req.query.almacen, false);
  res.render('inventario/registrar', comun(req, sedes, {
    tipo,
    sel,
    motivos: kardex.MOTIVOS[tipo],
    productos: sel.ids.length ? await productosPara(sel.ids[0]) : [],
    activo: 'inv-' + tipo,
  }));
});

router.post(['/entrada', '/salida'], express.json({ limit: '256kb' }), async (req, res) => {
  const tipo = req.path === '/entrada' ? 'entrada' : 'salida';
  try {
    const sedes = await sedesPermitidas(req);
    const almacenId = Number(req.body.almacen_id);
    if (!sedes.some((s) => s.id === almacenId)) throw new Error('No puedes registrar en ese almacén.');
    const r = await kardex.registrarMovimiento(pool, {
      almacenId,
      tipo,
      motivo: req.body.motivo,
      nota: req.body.nota,
      lineas: req.body.lineas,
      usuarioId: req.session.usuario.id,
    });
    res.json({ ok: true, id: r.id, numero: r.numero, ver: `/inventario/documentos/${r.id}` });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ======================= CONTEO FÍSICO =======================

router.get('/conteo', async (req, res) => {
  const sedes = await sedesPermitidas(req);
  const sel = escoger(sedes, req.query.almacen, false);
  res.render('inventario/conteo', comun(req, sedes, {
    sel,
    productos: sel.ids.length ? await productosPara(sel.ids[0]) : [],
    activo: 'inv-conteo',
  }));
});

router.post('/conteo', express.json({ limit: '1mb' }), async (req, res) => {
  try {
    const sedes = await sedesPermitidas(req);
    const almacenId = Number(req.body.almacen_id);
    if (!sedes.some((s) => s.id === almacenId)) throw new Error('No puedes contar en ese almacén.');
    const r = await kardex.registrarConteo(pool, {
      almacenId,
      nota: req.body.nota,
      lineas: req.body.lineas,
      usuarioId: req.session.usuario.id,
    });
    res.json({ ok: true, ...r, ver: `/inventario/documentos/${r.id}` });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ======================= DOCUMENTOS (entradas, salidas y conteos hechos) =======================

router.get('/documentos', async (req, res) => {
  const sedes = await sedesPermitidas(req);
  const sel = escoger(sedes, req.query.almacen, true);
  const r = rango(req);
  const tipo = ['entrada', 'salida', 'conteo'].includes(req.query.tipo) ? req.query.tipo : '';
  const docs = sel.ids.length
    ? await kardex.listarDocumentos(pool, { almacenIds: sel.ids, desde: r.desde, hasta: r.hasta, tipo })
    : [];
  const actual = { almacen: sel.elegido, desde: r.desde, hasta: r.hasta, tipo };
  res.render('inventario/documentos', comun(req, sedes, {
    ...r,
    sel,
    tipo,
    docs,
    nombres: kardex.NOMBRE_DOC,
    textoFactura: kardex.textoFactura,
    enlace: (c) => enlace('/inventario/documentos', { ...actual, ...c }),
    activo: 'inv-documentos',
  }));
});

router.get('/documentos/:id', async (req, res) => {
  const sedes = await sedesPermitidas(req);
  const datos = await kardex.cargarDocumento(pool, { docId: req.params.id, almacenIds: sedes.map((s) => s.id) });
  if (!datos) return res.status(404).render('404');
  res.render('inventario/documento', comun(req, sedes, {
    ...datos,
    nombres: kardex.NOMBRE_DOC,
    textoFactura: kardex.textoFactura,
    hora: horaTexto(datos.doc.creado_en),
    fecha: fechaTexto(kardex.iso(datos.doc.creado_en)),
    activo: 'inv-documentos',
  }));
});

router.post('/documentos/:id/anular', async (req, res) => {
  try {
    const sedes = await sedesPermitidas(req);
    const doc = await kardex.anularDocumento(pool, {
      docId: req.params.id,
      almacenIds: sedes.map((s) => s.id),
      usuarioId: req.session.usuario.id,
    });
    res.redirect(
      `/inventario/documentos/${req.params.id}?ok=` +
        encodeURIComponent(`${kardex.NOMBRE_DOC[doc.tipo]} N° ${doc.numero} anulada: el inventario volvió a como estaba.`)
    );
  } catch (err) {
    res.redirect(`/inventario/documentos/${req.params.id}?error=` + encodeURIComponent(err.message));
  }
});

// ======================= TRASLADOS =======================
// La misma hoja de traslado del resto del sistema, sin precios.

router.get('/traslados', async (req, res) => {
  const sedes = await sedesPermitidas(req);
  const sel = escoger(sedes, req.query.origen, false);
  const { rows: destinos } = await pool.query(
    'SELECT id, nombre FROM almacenes WHERE activo = true AND id <> $1 ORDER BY nombre',
    [sel.ids[0] || 0]
  );
  const { rows: productos } = sel.ids.length
    ? await pool.query(
        `SELECT id, nombre, unidad, existencias, controla_stock
           FROM productos WHERE almacen_id = $1 AND activo = true ORDER BY nombre`,
        [sel.ids[0]]
      )
    : { rows: [] };
  const recientes = await listarTraslados(pool, { almacenId: sedes.map((s) => s.id), limite: 300 });
  res.render('inventario/traslados', comun(req, sedes, {
    sel,
    destinos,
    productos,
    recientes,
    hoy: hoyISO(),
    activo: 'inv-traslados',
  }));
});

router.post('/traslados', express.json({ limit: '256kb' }), async (req, res) => {
  try {
    const sedes = await sedesPermitidas(req);
    if (!sedes.some((s) => s.id === Number(req.body.origen_id))) {
      throw new Error('No puedes enviar mercancía desde ese almacén.');
    }
    const t = await crearTraslado(pool, {
      origenId: req.body.origen_id,
      destinoId: req.body.destino_id,
      usuarioId: req.session.usuario.id,
      cuerpo: req.body,
    });
    res.json({ ok: true, id: t.id, numero: t.numero, imprimir: `/inventario/traslados/imprimir/${t.id}` });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/traslados/imprimir/:id', async (req, res) => {
  const sedes = await sedesPermitidas(req);
  const datos = await cargarTraslado(pool, req.params.id, sedes.map((s) => s.id));
  if (!datos) return res.status(404).render('404');
  const { rows } = await pool.query('SELECT * FROM almacenes WHERE id = $1', [datos.traslado.origen_id]);
  res.render('imprimir_traslado', {
    almacen: rows[0],
    traslado: datos.traslado,
    items: datos.items,
    papelCss: papelCss(papelEfectivo(null, rows[0])),
    hora: horaTexto(datos.traslado.creado_en),
    fechaTexto: fechaTexto(datos.traslado.fecha),
    volver: '/inventario/traslados',
    auto: req.query.auto !== '0',
  });
});

module.exports = router;
