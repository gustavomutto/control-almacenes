/* Inventario: existencias, kardex, entradas, salidas, conteos y traslados. Sin dinero.
   Entran el rol «inventario» (todos los almacenes, o solo el suyo si tiene uno asignado),
   la jefa y el administrador. */
const express = require('express');
const pool = require('../db/pool');
const { hoyISO } = require('../lib/fecha');
const { fechaTexto, horaTexto, papelCss, papelEfectivo } = require('../lib/impresion');
const historial = require('../lib/historial');
const kardex = require('../lib/kardex');
const entregas = require('../lib/entregas');
const ventasCantidad = require('../lib/ventas_cantidad');
const compras = require('../lib/compras');
const porPagar = require('../lib/porpagar');
const { crearTraslado, cargarTraslado, listarTraslados, recibirTraslado, porRecibir } = require('../lib/traslados');

const router = express.Router();

// La caja (rol almacén) no hace entradas grandes: anota lo que entra producto por producto en
// «Productos». Aquí solo puede ver los documentos de inventario de su almacén.
router.use((req, res, next) => {
  if (req.session.usuario.rol !== 'almacen') return next();
  if (req.method === 'GET' && /^\/documentos\/\d+$/.test(req.path)) return next();
  return res.redirect('/almacen/productos');
});

// Los almacenes que esta persona puede ver (bodegas incluidas: también guardan mercancía).
async function sedesPermitidas(req) {
  const u = req.session.usuario;
  if (u.rol === 'almacen') {
    // La caja registra entradas de su almacén y de la bodega de su sede.
    const { rows } = await pool.query(
      `SELECT id, nombre, es_bodega FROM almacenes
        WHERE activo = true AND (id = $1 OR (es_bodega AND bodega_de = $1))
        ORDER BY es_bodega, nombre`,
      [u.almacenId]
    );
    return rows;
  }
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
  const filtro = ['cero', 'negativos', 'con', 'bajo', 'entregar'].includes(req.query.filtro) ? req.query.filtro : '';
  const buscar = String(req.query.buscar || '').trim().slice(0, 80);
  const conQuitados = req.query.quitados === '1';
  const categoria = /^(\d+|sin)$/.test(String(req.query.categoria || '')) ? String(req.query.categoria) : '';
  const { rows: categorias } = await pool.query('SELECT id, nombre FROM categorias ORDER BY nombre');
  const datos = sel.ids.length
    ? await kardex.existencias(pool, { almacenIds: sel.ids, buscar, filtro, conQuitados, categoria })
    : { productos: [], totales: { productos: 0, con: 0, cero: 0, negativos: 0, unidades: 0 } };
  return { sedes, sel, filtro, buscar, conQuitados, datos, categoria, categorias };
}

router.get('/', async (req, res) => {
  const { sedes, sel, filtro, buscar, conQuitados, datos, categoria, categorias } = await datosExistencias(req);
  const actual = { almacen: sel.elegido, filtro, buscar, quitados: conQuitados ? '1' : '', categoria };
  res.render('inventario/existencias', comun(req, sedes, {
    sel,
    filtro,
    buscar,
    conQuitados,
    categoria,
    categorias,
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

async function productosPara(almacenId, conCosto = false) {
  const { rows } = await pool.query(
    `SELECT p.id, p.nombre, p.unidad, p.existencias::float8 AS existencias, g.nombre AS categoria,
            ${conCosto ? 'p.precio_costo::float8 AS costo,' : ''}
            COALESCE((SELECT SUM(i.pendiente) FROM documento_items i JOIN documentos d ON d.id = i.documento_id
                       WHERE i.producto_id = p.id AND i.pendiente > 0 AND d.tipo = 'factura' AND d.anulada = false), 0)::float8
              AS por_entregar
       FROM productos p
       LEFT JOIN catalogo c ON c.id = p.catalogo_id LEFT JOIN categorias g ON g.id = c.categoria_id
      WHERE p.almacen_id = $1 AND p.activo = true AND p.controla_stock = true
      ORDER BY g.nombre NULLS LAST, p.nombre`,
    [almacenId]
  );
  return rows;
}

router.get(['/entrada', '/salida'], async (req, res) => {
  const tipo = req.path === '/entrada' ? 'entrada' : 'salida';
  const sedes = await sedesPermitidas(req);
  const sel = escoger(sedes, req.query.almacen, false);
  const puedeCosto = ['jefa', 'admin'].includes(req.session.usuario.rol);
  res.render('inventario/registrar', comun(req, sedes, {
    tipo,
    sel,
    puedeCosto,
    motivoCompra: kardex.MOTIVO_COMPRA,
    proveedores: tipo === 'entrada' ? await compras.listarProveedores(pool, { soloActivos: true }) : [],
    motivos: kardex.MOTIVOS[tipo],
    hoy: hoyISO(),
    productos: sel.ids.length ? await productosPara(sel.ids[0], puedeCosto) : [],
    activo: 'inv-' + tipo,
  }));
});

router.post(['/entrada', '/salida'], express.json({ limit: '256kb' }), async (req, res) => {
  const tipo = req.path === '/entrada' ? 'entrada' : 'salida';
  try {
    const sedes = await sedesPermitidas(req);
    const almacenId = Number(req.body.almacen_id);
    if (!sedes.some((s) => s.id === almacenId)) throw new Error('No puedes registrar en ese almacén.');
    if (req.session.usuario.rol === 'almacen' && tipo !== 'entrada') throw new Error('La caja solo registra entradas.');
    const administra = ['jefa', 'admin'].includes(req.session.usuario.rol);
    let compra = null;
    let lineas = req.body.lineas;
    if (tipo === 'entrada' && req.body.motivo === kardex.MOTIVO_COMPRA) {
      // Solo la administración dice cómo se paga; lo demás queda «por definir».
      const condiciones = administra
        ? porPagar.leerCondiciones({ forma: req.body.forma_compra, vence: req.body.vence, total: req.body.total_factura })
        : null;
      const pr = await compras.proveedorDeLaCompra(pool, {
        proveedorId: req.body.proveedor_id,
        proveedorNuevo: req.body.proveedor_nuevo,
      });
      compra = {
        proveedorId: pr ? pr.id : null,
        proveedorNombre: pr ? pr.nombre : null,
        factura: req.body.factura_proveedor,
        fecha: req.body.fecha_factura,
        condiciones,
      };
      // Solo la administración pone costos; los demás reciben cantidades.
      if (!administra && Array.isArray(lineas)) {
        lineas = lineas.map((l) => ({ producto_id: l.producto_id, cantidad: l.cantidad }));
      }
    }
    const r = await kardex.registrarMovimiento(pool, {
      almacenId,
      tipo,
      motivo: req.body.motivo,
      nota: req.body.nota,
      lineas,
      compra,
      usuarioId: req.session.usuario.id,
      confirmado: req.body.confirmado === true,
    });
    res.json({ ok: true, id: r.id, numero: r.numero, ver: `/inventario/documentos/${r.id}` });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message, aviso: Boolean(err.aviso) });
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
    const porRevisar =
      doc.costosPorRevisar.length && ['jefa', 'admin'].includes(req.session.usuario.rol)
        ? ` Revisa en «Costos» el costo de: ${doc.costosPorRevisar.join(', ')}. No se devolvió solo porque cambió después o no había uno anterior.`
        : '';
    res.redirect(
      `/inventario/documentos/${req.params.id}?ok=` +
        encodeURIComponent(`${kardex.NOMBRE_DOC[doc.tipo]} N° ${doc.numero} anulada: el inventario volvió a como estaba.${porRevisar}`)
    );
  } catch (err) {
    res.redirect(`/inventario/documentos/${req.params.id}?error=` + encodeURIComponent(err.message));
  }
});

// ======================= MATERIAL POR ENTREGAR =======================
// Lo vendido que sigue en los almacenes. Solo jefa y administrador anulan una entrega.

router.get('/entregas', async (req, res) => {
  const sedes = await sedesPermitidas(req);
  const sel = escoger(sedes, req.query.almacen, true);
  const r = rango(req);
  const [pendientes, hechas] = await Promise.all([
    Promise.all(sel.ids.map((id) => entregas.facturasPendientes(pool, { almacenId: id }))).then((l) =>
      l.flat().map((f) => ({ ...f, almacen: (sedes.find((s) => s.id === f.almacen_id) || {}).nombre }))
    ),
    sel.ids.length ? entregas.listarEntregas(pool, { almacenIds: sel.ids, desde: r.desde, hasta: r.hasta }) : [],
  ]);
  const actual = { almacen: sel.elegido, desde: r.desde, hasta: r.hasta };
  res.render('inventario/entregas', comun(req, sedes, {
    ...r,
    sel,
    pendientes,
    hechas,
    puedeAnular: ['jefa', 'admin'].includes(req.session.usuario.rol),
    enlace: (c) => enlace('/inventario/entregas', { ...actual, ...c }),
    activo: 'inv-entregas',
  }));
});

router.post('/entregas/:id(\\d+)/anular', async (req, res) => {
  try {
    if (!['jefa', 'admin'].includes(req.session.usuario.rol)) throw new Error('Solo la jefa o un administrador anulan entregas.');
    const e = await entregas.anularEntrega(pool, { entregaId: Number(req.params.id), usuarioId: req.session.usuario.id });
    res.redirect('/inventario/entregas?ok=' + encodeURIComponent(`Entrega N° ${e.numero} anulada: ese material vuelve a quedar por entregar.`));
  } catch (err) {
    res.redirect('/inventario/entregas?error=' + encodeURIComponent(err.message));
  }
});

// ======================= STOCK MÍNIMO =======================
// Mínimo general (catálogo: vale para todos los almacenes) o propio de un almacén.

router.get('/minimos', async (req, res) => {
  const sedes = await sedesPermitidas(req);
  const { rows: cat } = await pool.query('SELECT COUNT(*)::int AS n FROM catalogo WHERE activo');
  const soloSuyo = req.session.usuario.rol === 'inventario' && req.session.usuario.almacenId;
  const general = cat[0].n > 0 && !soloSuyo && (req.query.almacen === 'general' || req.query.almacen === undefined);
  const sel = general ? { elegido: 'general', ids: [], nombre: 'General (todos los almacenes)' } : escoger(sedes, req.query.almacen, false);
  const buscar = String(req.query.buscar || '').trim().slice(0, 80);
  let filas = [];
  if (general) {
    const { rows } = await pool.query(
      `SELECT c.id, c.nombre, c.unidad, c.stock_minimo::float8 AS minimo, g.nombre AS categoria
         FROM catalogo c LEFT JOIN categorias g ON g.id = c.categoria_id
        WHERE c.activo ${buscar ? "AND c.nombre ILIKE '%' || $1 || '%'" : ''}
        ORDER BY g.nombre NULLS LAST, c.nombre`,
      buscar ? [buscar] : []
    );
    filas = rows;
  } else if (sel.ids.length) {
    const { rows } = await pool.query(
      `SELECT p.id, p.nombre, p.unidad, p.existencias::float8 AS existencias, p.stock_minimo::float8 AS propio,
              c.stock_minimo::float8 AS general, ${kardex.MINIMO}::float8 AS minimo, g.nombre AS categoria
         FROM productos p LEFT JOIN catalogo c ON c.id = p.catalogo_id LEFT JOIN categorias g ON g.id = c.categoria_id
        WHERE p.almacen_id = $1 AND p.activo AND p.controla_stock ${buscar ? "AND p.nombre ILIKE '%' || $2 || '%'" : ''}
        ORDER BY g.nombre NULLS LAST, p.nombre`,
      buscar ? [sel.ids[0], buscar] : [sel.ids[0]]
    );
    filas = rows;
  }
  res.render('inventario/minimos', comun(req, sedes, {
    sel,
    general,
    buscar,
    filas,
    hayCatalogo: cat[0].n > 0 && !soloSuyo,
    activo: 'inv-minimos',
  }));
});

router.post('/minimos', async (req, res) => {
  const general = req.body.almacen === 'general';
  const volver = '/inventario/minimos?almacen=' + encodeURIComponent(req.body.almacen || '') +
    (req.body.buscar ? '&buscar=' + encodeURIComponent(req.body.buscar) : '');
  const client = await pool.connect();
  try {
    const sedes = await sedesPermitidas(req);
    const almacenId = Number(req.body.almacen);
    if (!general && !sedes.some((s) => s.id === almacenId)) throw new Error('No puedes cambiar ese almacén.');
    if (general && req.session.usuario.rol === 'inventario' && req.session.usuario.almacenId) {
      throw new Error('El mínimo general lo cambia la administración o el inventario general.');
    }
    const valor = (v) => {
      const t = String(v ?? '').trim().replace(',', '.');
      if (t === '') return null;
      const n = Number(t);
      if (!Number.isFinite(n) || n < 0) throw new Error('Los mínimos no pueden ser negativos.');
      return n;
    };
    let cambios = 0;
    await client.query('BEGIN');
    for (const k of Object.keys(req.body)) {
      const m = k.match(/^min_(\d+)$/);
      if (!m) continue;
      const v = valor(req.body[k]);
      const r = general
        ? await client.query('UPDATE catalogo SET stock_minimo = $1 WHERE id = $2 AND stock_minimo IS DISTINCT FROM $1', [v, Number(m[1])])
        : await client.query(
            'UPDATE productos SET stock_minimo = $1 WHERE id = $2 AND almacen_id = $3 AND stock_minimo IS DISTINCT FROM $1',
            [v, Number(m[1]), almacenId]
          );
      cambios += r.rowCount;
    }
    await client.query('COMMIT');
    res.redirect(volver + '&ok=' + encodeURIComponent(cambios ? `${cambios} mínimo(s) guardado(s).` : 'No había cambios.'));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    res.redirect(volver + '&error=' + encodeURIComponent(err.message));
  } finally {
    client.release();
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
  const llegando = await porRecibir(pool, sedes.map((s) => s.id));
  res.render('inventario/traslados', comun(req, sedes, {
    porRecibir: llegando,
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

router.get('/traslados/:id(\\d+)/recibir', async (req, res) => {
  const ids = (await sedesPermitidas(req)).map((s) => s.id);
  const datos = await cargarTraslado(pool, Number(req.params.id), ids);
  if (!datos || !ids.includes(datos.traslado.destino_id)) return res.status(404).render('404');
  res.render('traslado_recibir', {
    ...datos,
    accion: `/inventario/traslados/${req.params.id}/recibir`,
    volver: '/inventario/traslados',
    error: req.query.error || null,
    activo: 'inv-traslados',
  });
});

router.post('/traslados/:id(\\d+)/recibir', async (req, res) => {
  const ids = (await sedesPermitidas(req)).map((s) => s.id);
  const recibidos = {};
  for (const [k, v] of Object.entries(req.body)) if (/^recibido_\d+$/.test(k)) recibidos[k.slice(9)] = v;
  try {
    const r = await recibirTraslado(pool, { trasladoId: Number(req.params.id), almacenIds: ids, recibidos, nota: req.body.nota, usuarioId: req.session.usuario.id });
    res.redirect('/inventario/traslados?ok=' + encodeURIComponent(r.faltas.length ? `Traslado ${r.numero} recibido con diferencias: ${r.faltas.join('; ')}.` : `Traslado ${r.numero} recibido completo.`));
  } catch (err) {
    res.redirect(`/inventario/traslados/${req.params.id}/recibir?error=` + encodeURIComponent(err.message));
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
