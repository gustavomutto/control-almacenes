const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const pool = require('../db/pool');
const { hoyISO } = require('../lib/fecha');
const { plantillaExcel, inventarioExcel, valorizacionExcel, cajasExcel } = require('../lib/importar');
const { revisarInventario, aplicarInventario, filasParaFormulario } = require('../lib/inventario');
const { detectarInvertidos, repararInvertidos, repararCostos } = require('../lib/reparar');
const { crearTraslado, anularTraslado, cargarTraslado, listarTraslados } = require('../lib/traslados');
const { resumenCajas } = require('../lib/cajas');
const { sugerirRepetidos, unificarProductos } = require('../lib/unificar');
const { contarRepetidos } = require('../lib/productos');
const catalogo = require('../lib/catalogo');
const historial = require('../lib/historial');
const clientes = require('../lib/clientes');
const entregas = require('../lib/entregas');
const kardex = require('../lib/kardex');
const rec = require('../lib/recuperar');
const anulaciones = require('../lib/anulaciones');
const bitacora = require('../lib/bitacora');
const compras = require('../lib/compras');
const porPagar = require('../lib/porpagar');
const permisos = require('../lib/permisos');
const analisis = require('../lib/analisis');
const { papelCss, fechaTexto, horaTexto, papelEfectivo } = require('../lib/impresion');

const router = express.Router();

// El archivo se lee en memoria y se descarta; nunca se guarda en el servidor.
const subida = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
});

const SQL_ALMACENES = `SELECT a.*, r.nombre AS region_nombre FROM almacenes a
  LEFT JOIN regiones r ON r.id = a.region_id
  ORDER BY r.nombre NULLS LAST, a.nombre`;

function agruparPorRegion(almacenes, filas) {
  const porId = Object.fromEntries(filas.map((f) => [f.almacen.id, f]));
  const regiones = [];
  const sinRegion = [];
  for (const a of almacenes) {
    const fila = porId[a.id];
    if (!fila) continue;
    if (a.region_id) {
      let g = regiones.find((r) => r.id === a.region_id);
      if (!g) {
        g = { id: a.region_id, nombre: a.region_nombre, filas: [] };
        regiones.push(g);
      }
      g.filas.push(fila);
    } else sinRegion.push(fila);
  }
  return { regiones, sinRegion };
}

function sumar(filas) {
  return filas.reduce(
    (acc, f) => ({
      venta: acc.venta + f.venta,
      costo: acc.costo + f.costo,
      margen: acc.margen + f.margen,
      gastos: acc.gastos + f.gastos,
      unidades: acc.unidades + (f.unidades || 0),
    }),
    { venta: 0, costo: 0, margen: 0, gastos: 0, unidades: 0 }
  );
}

// ======================= HOY =======================

router.get('/', async (req, res) => {
  const fecha = req.query.fecha || hoyISO();

  const [almacenes, ventas, gastos, unidades] = await Promise.all([
    pool.query(SQL_ALMACENES.replace('ORDER BY', 'WHERE a.activo = true AND a.es_bodega = false ORDER BY')),
    pool.query(
      `SELECT almacen_id, COALESCE(SUM(total),0) AS venta, COALESCE(SUM(costo_total),0) AS costo,
              COALESCE(SUM(margen),0) AS margen, COUNT(*) AS facturas
       FROM documentos WHERE fecha = $1 AND tipo = 'factura' AND anulada = false
       GROUP BY almacen_id`,
      [fecha]
    ),
    pool.query(`SELECT almacen_id, COALESCE(SUM(valor),0) AS total FROM gastos WHERE fecha = $1 AND anulado = false GROUP BY almacen_id`, [
      fecha,
    ]),
    pool.query(
      `SELECT d.almacen_id, a.nombre AS almacen_nombre, i.descripcion AS material,
              SUM(i.cantidad) AS cantidad, SUM(i.total) AS venta
       FROM documento_items i
       JOIN documentos d ON d.id = i.documento_id
       JOIN almacenes a ON a.id = d.almacen_id
       WHERE d.fecha = $1 AND d.tipo = 'factura' AND d.anulada = false
       GROUP BY d.almacen_id, a.nombre, i.descripcion
       ORDER BY a.nombre, cantidad DESC`,
      [fecha]
    ),
  ]);

  const vMap = Object.fromEntries(ventas.rows.map((r) => [r.almacen_id, r]));
  const gMap = Object.fromEntries(gastos.rows.map((r) => [r.almacen_id, r.total]));

  const filas = almacenes.rows.map((a) => ({
    almacen: a,
    venta: Number(vMap[a.id]?.venta || 0),
    costo: Number(vMap[a.id]?.costo || 0),
    margen: Number(vMap[a.id]?.margen || 0),
    facturas: Number(vMap[a.id]?.facturas || 0),
    gastos: Number(gMap[a.id] || 0),
  }));

  const { regiones, sinRegion } = agruparPorRegion(almacenes.rows, filas);
  const totalUnidades = unidades.rows.reduce((a, r) => a + Number(r.cantidad), 0);

  // Alertas: productos bajo el mínimo, material por entregar y solicitudes de crédito.
  const [bajoMinimo, porEntregar, cartera, negativos, enCamino, sinCosto, deudas] = await Promise.all([
    kardex.conteoBajoMinimo(pool),
    entregas.resumenPendientes(pool),
    clientes.resumenCartera(pool),
    // Productos en negativo por almacén: casi siempre falta registrar una entrada.
    pool.query(
      `SELECT a.id AS almacen_id, a.nombre AS almacen, COUNT(*)::int AS cuantos
         FROM productos p JOIN almacenes a ON a.id = p.almacen_id
        WHERE p.activo AND p.controla_stock AND p.existencias < 0 AND a.activo
        GROUP BY a.id, a.nombre ORDER BY a.nombre`
    ),
    pool.query("SELECT COUNT(*)::int AS n FROM traslados WHERE estado = 'en_camino' AND anulado = false"),
    pool.query("SELECT COUNT(*)::int AS n FROM inventario_docs WHERE motivo = 'Compra a proveedor' AND costos_completos = false AND anulado = false"),
    porPagar.resumen(pool),
  ]);

  res.render('jefa/panel', {
    alertas: { bajoMinimo, porEntregar, cartera, negativos: negativos.rows, enCamino: enCamino.rows[0].n, sinCosto: sinCosto.rows[0].n, deudas },
    regiones,
    sinRegion,
    totales: sumar(filas),
    fecha,
    hoy: hoyISO(),
    unidadesHoy: unidades.rows,
    totalUnidadesHoy: totalUnidades,
    activo: 'panel',
  });
});

// ======================= CLIENTES Y CARTERA =======================
// La jefa y el administrador ven la cartera. Solo el ADMINISTRADOR autoriza, cambia o
// suspende un crédito y anula abonos.

function soloAdminCredito(req, res, next) {
  if (req.session.usuario.rol !== 'admin') {
    let volver = '/jefa/clientes';
    try {
      const ruta = new URL(req.get('Referrer') || '', 'http://x').pathname;
      if (ruta.startsWith('/jefa/clientes')) volver = ruta;
    } catch (err) {}
    return res.redirect(volver + '?error=' + encodeURIComponent('Solo un administrador puede autorizar créditos o anular abonos.'));
  }
  next();
}

router.get('/clientes', async (req, res) => {
  const filtro = ['solicitudes', 'credito', 'deben'].includes(req.query.filtro) ? req.query.filtro : '';
  const q = String(req.query.q || '').trim().slice(0, 60);
  const [lista, resumen] = await Promise.all([clientes.listar(pool, { filtro, q }), clientes.resumenCartera(pool)]);
  res.render('jefa/clientes', {
    lista,
    resumen,
    filtro,
    q,
    activo: 'clientes',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.get('/clientes/:id(\\d+)', async (req, res) => {
  const cuenta = await clientes.estadoDeCuenta(pool, req.params.id);
  if (!cuenta) return res.status(404).render('404');
  res.render('jefa/cliente', {
    ...cuenta,
    activo: 'clientes',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.post('/clientes/:id(\\d+)/credito', soloAdminCredito, async (req, res) => {
  const volver = `/jefa/clientes/${req.params.id}`;
  try {
    const texto = await clientes.decidirCredito(pool, {
      clienteId: Number(req.params.id),
      accion: req.body.accion,
      cupo: req.body.cupo,
      plazo: req.body.plazo,
      usuarioId: req.session.usuario.id,
    });
    res.redirect(volver + '?ok=' + encodeURIComponent(texto));
  } catch (err) {
    res.redirect(volver + '?error=' + encodeURIComponent(err.message));
  }
});

router.post('/clientes/:id(\\d+)/editar', async (req, res) => {
  const volver = `/jefa/clientes/${req.params.id}`;
  try {
    await clientes.editar(pool, Number(req.params.id), req.body);
    res.redirect(volver + '?ok=' + encodeURIComponent('Datos del cliente guardados.'));
  } catch (err) {
    res.redirect(volver + '?error=' + encodeURIComponent(err.message));
  }
});

router.post('/abonos/:id(\\d+)/anular', soloAdminCredito, async (req, res) => {
  try {
    const a = await clientes.anularAbono(pool, { abonoId: Number(req.params.id), usuarioId: req.session.usuario.id });
    res.redirect(`/jefa/clientes/${a.cliente_id}?ok=` + encodeURIComponent(`Abono N° ${a.numero} anulado: la deuda volvió a subir.`));
  } catch (err) {
    res.redirect('/jefa/clientes?error=' + encodeURIComponent(err.message));
  }
});

// ======================= CAJAS DE TODOS LOS ALMACENES =======================
// Lo mismo que cada almacén ve en su pantalla «Caja», pero de todos a la vez y caja por caja.
// Solo entra aquí quien administra (este router ya no deja entrar al personal del almacén).

function rangoCajas(req) {
  const hoy = hoyISO();
  const desde = (req.query.desde || req.query.fecha || hoy).slice(0, 10);
  const hasta = (req.query.hasta || req.query.fecha || desde).slice(0, 10);
  return desde <= hasta ? { desde, hasta } : { desde: hasta, hasta: desde };
}

router.get('/cajas', async (req, res) => {
  const { desde, hasta } = rangoCajas(req);
  const resumen = await resumenCajas(pool, { desde, hasta, region: String(req.query.region || '').slice(0, 10) });
  res.render('jefa/cajas', {
    resumen,
    desde,
    hasta,
    hoy: hoyISO(),
    activo: 'cajas',
  });
});

router.get('/cajas/excel', async (req, res) => {
  const { desde, hasta } = rangoCajas(req);
  const resumen = await resumenCajas(pool, { desde, hasta, region: String(req.query.region || '').slice(0, 10) });
  const nombreRegion = resumen.region ? (resumen.regiones[0] ? resumen.regiones[0].nombre : 'region') : '';
  const archivo = `cajas_${nombreRegion ? nombreRegion.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase() + '_' : ''}${desde}${desde === hasta ? '' : '_a_' + hasta}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${archivo}"`);
  res.send(cajasExcel(resumen, { desde, hasta }));
});

// ======================= REPORTE MENSUAL =======================

router.get('/reporte', async (req, res) => {
  const mes = req.query.mes || hoyISO().slice(0, 7);
  const almacenFiltro = req.query.almacen || 'todos';
  const regionFiltro = req.query.region || 'todas';

  const [almacenes, regiones] = await Promise.all([
    pool.query(SQL_ALMACENES),
    pool.query('SELECT * FROM regiones WHERE activo = true ORDER BY nombre'),
  ]);

  // Las bodegas no venden, así que no entran en el reporte de ventas.
  let filtrados = almacenes.rows.filter((a) => !a.es_bodega);
  if (almacenFiltro !== 'todos') filtrados = filtrados.filter((a) => String(a.id) === String(almacenFiltro));
  else if (regionFiltro !== 'todas') filtrados = filtrados.filter((a) => String(a.region_id) === String(regionFiltro));
  const ids = filtrados.map((a) => a.id);

  const cond = ids.length ? 'AND almacen_id = ANY($2::int[])' : '';
  const primerDia = `${mes}-01`;
  const params = ids.length ? [primerDia, ids] : [primerDia];

  const [porAlmacen, porDia, gastos, unidades, unidadesAlmacen, defectos] = await Promise.all([
    pool.query(
      `SELECT almacen_id, COALESCE(SUM(total),0) AS venta, COALESCE(SUM(costo_total),0) AS costo,
              COALESCE(SUM(margen),0) AS margen, COUNT(*) AS facturas
       FROM documentos WHERE fecha >= $1::date AND fecha < ($1::date + INTERVAL '1 month') AND tipo = 'factura' AND anulada = false ${cond}
       GROUP BY almacen_id`,
      params
    ),
    pool.query(
      `SELECT fecha, COALESCE(SUM(total),0) AS venta, COALESCE(SUM(costo_total),0) AS costo,
              COALESCE(SUM(margen),0) AS margen,
              -- Unidades del día (antes esta columna no se calculaba y salía siempre en cero).
              COALESCE(SUM((SELECT SUM(i.cantidad) FROM documento_items i WHERE i.documento_id = documentos.id)),0)
                AS unidades
       FROM documentos WHERE fecha >= $1::date AND fecha < ($1::date + INTERVAL '1 month') AND tipo = 'factura' AND anulada = false ${cond}
       GROUP BY fecha ORDER BY fecha`,
      params
    ),
    pool.query(
      `SELECT almacen_id, COALESCE(SUM(valor),0) AS total FROM gastos
       WHERE anulado = false AND fecha >= $1::date AND fecha < ($1::date + INTERVAL '1 month') ${cond} GROUP BY almacen_id`,
      params
    ),
    pool.query(
      `SELECT i.descripcion AS material, SUM(i.cantidad) AS cantidad, SUM(i.total) AS venta
       FROM documento_items i JOIN documentos d ON d.id = i.documento_id
       WHERE d.fecha >= $1::date AND d.fecha < ($1::date + INTERVAL '1 month') AND d.tipo = 'factura' AND d.anulada = false
             ${ids.length ? 'AND d.almacen_id = ANY($2::int[])' : ''}
       GROUP BY i.descripcion ORDER BY cantidad DESC LIMIT 50`,
      params
    ),
    pool.query(
      `SELECT d.almacen_id, COALESCE(SUM(i.cantidad),0) AS unidades
       FROM documento_items i JOIN documentos d ON d.id = i.documento_id
       WHERE d.fecha >= $1::date AND d.fecha < ($1::date + INTERVAL '1 month') AND d.tipo = 'factura' AND d.anulada = false
             ${ids.length ? 'AND d.almacen_id = ANY($2::int[])' : ''}
       GROUP BY d.almacen_id`,
      params
    ),
    // Unidades vendidas con defecto: qué, por qué, a cuánto y cuánto se dejó de ganar.
    pool.query(
      `SELECT d.id AS documento_id, d.numero, d.fecha, a.nombre AS almacen, u.nombre AS vendedor,
              i.descripcion, i.defecto, i.cantidad, i.precio_unit, i.precio_lista, i.costo_unit
         FROM documento_items i
         JOIN documentos d ON d.id = i.documento_id
         JOIN almacenes a ON a.id = d.almacen_id
         LEFT JOIN usuarios u ON u.id = d.registrado_por
        WHERE i.defecto IS NOT NULL AND d.tipo = 'factura' AND d.anulada = false
          AND d.fecha >= $1::date AND d.fecha < ($1::date + INTERVAL '1 month')
          ${ids.length ? 'AND d.almacen_id = ANY($2::int[])' : ''}
        ORDER BY d.fecha DESC, d.numero DESC`,
      params
    ),
  ]);

  const ventasDefecto = defectos.rows.map((r) => {
    const cantidad = Number(r.cantidad);
    const precio = Number(r.precio_unit);
    const lista = r.precio_lista === null ? null : Number(r.precio_lista);
    const costo = Number(r.costo_unit);
    return {
      ...r,
      cantidad,
      precio,
      lista,
      costo,
      total: cantidad * precio,
      // Lo que se rebajó frente al precio del catálogo.
      rebaja: lista === null ? 0 : Math.max(0, lista - precio) * cantidad,
      // Lo que se perdió frente al costo (si se vendió por debajo de lo que costó).
      perdida: Math.max(0, costo - precio) * cantidad,
    };
  });

  const vMap = Object.fromEntries(porAlmacen.rows.map((r) => [r.almacen_id, r]));
  const gMap = Object.fromEntries(gastos.rows.map((r) => [r.almacen_id, r.total]));
  const uMap = Object.fromEntries(unidadesAlmacen.rows.map((r) => [r.almacen_id, Number(r.unidades)]));

  const filasAlmacen = filtrados.map((a) => ({
    almacen: a,
    venta: Number(vMap[a.id]?.venta || 0),
    costo: Number(vMap[a.id]?.costo || 0),
    margen: Number(vMap[a.id]?.margen || 0),
    facturas: Number(vMap[a.id]?.facturas || 0),
    gastos: Number(gMap[a.id] || 0),
    unidades: uMap[a.id] || 0,
  }));

  res.render('jefa/reporte', {
    mes,
    almacenes: almacenes.rows.filter((a) => !a.es_bodega),
    regiones: regiones.rows,
    almacenFiltro,
    regionFiltro,
    filasAlmacen,
    porDia: porDia.rows,
    totalGeneral: sumar(filasAlmacen),
    unidadesMaterial: unidades.rows.map((u) => ({ material: u.material, cantidad: Number(u.cantidad) })),
    ventasDefecto,
    totalDefecto: ventasDefecto.reduce(
      (acc, v) => ({
        unidades: acc.unidades + v.cantidad,
        total: acc.total + v.total,
        rebaja: acc.rebaja + v.rebaja,
        perdida: acc.perdida + v.perdida,
      }),
      { unidades: 0, total: 0, rebaja: 0, perdida: 0 }
    ),
    activo: 'reporte',
  });
});

// ======================= VENTAS POR PRODUCTO (cualquier rango de fechas) =======================
// El Reporte mensual cuenta por mes. Aquí se escoge desde y hasta —un día, una semana, lo que
// sea— y se ve qué se vendió de cada producto, de todas las sedes o de una; y al entrar a un
// producto, su historia completa: día por día, sede por sede y factura por factura.

async function alcanceSedes(req) {
  const [almacenes, regiones] = await Promise.all([
    pool.query(SQL_ALMACENES),
    pool.query('SELECT * FROM regiones WHERE activo = true ORDER BY nombre'),
  ]);
  const venden = almacenes.rows.filter((a) => !a.es_bodega);
  const almacenFiltro = req.query.almacen || 'todos';
  const regionFiltro = req.query.region || 'todas';

  let filtrados = venden;
  let alcance = 'Todos los almacenes';
  if (almacenFiltro !== 'todos') {
    filtrados = venden.filter((a) => String(a.id) === String(almacenFiltro));
    alcance = filtrados[0] ? filtrados[0].nombre : 'Almacén';
  } else if (regionFiltro !== 'todas') {
    filtrados = venden.filter((a) => String(a.region_id) === String(regionFiltro));
    const r = regiones.rows.find((x) => String(x.id) === String(regionFiltro));
    alcance = r ? 'Región ' + r.nombre : 'Región';
  }
  return {
    almacenes: venden,
    regiones: regiones.rows,
    almacenFiltro,
    regionFiltro,
    ids: filtrados.map((a) => a.id),
    alcance,
  };
}

function consultaProductos(req, extra = {}) {
  const hoy = hoyISO();
  const rango = historial.leerRango(req.query, hoy);
  return {
    hoy,
    ...rango,
    rangoTexto:
      rango.desde === rango.hasta
        ? fechaTexto(rango.desde)
        : `${fechaTexto(rango.desde)} al ${fechaTexto(rango.hasta)}`,
    buscar: String(req.query.buscar || '').trim().slice(0, 80),
    orden: ['unidades', 'vendido', 'ganancia', 'nombre'].includes(req.query.orden) ? req.query.orden : 'unidades',
    categoria: /^(\d+|sin)$/.test(String(req.query.categoria || '')) ? String(req.query.categoria) : '',
    ...extra,
  };
}

// Arma la dirección conservando los filtros, cambiando solo lo que se pida.
function enlaceProductos(base, actual, cambios = {}) {
  const v = { ...actual, ...cambios };
  const qs = new URLSearchParams();
  for (const k of ['desde', 'hasta', 'almacen', 'region', 'buscar', 'orden', 'nombre', 'agrupar', 'categoria']) {
    if (v[k] !== undefined && v[k] !== null && v[k] !== '' && v[k] !== 'todos' && v[k] !== 'todas') qs.set(k, v[k]);
  }
  const s = qs.toString();
  return base + (s ? '?' + s : '');
}

router.get('/productos', async (req, res) => {
  const sedes = await alcanceSedes(req);
  const c = consultaProductos(req);
  const datos = await historial.ventasPorProducto(pool, {
    desde: c.desde,
    hasta: c.hasta,
    almacenes: sedes.ids,
    buscar: c.buscar,
    orden: c.orden,
    categoria: c.categoria,
  });
  const actual = { ...c, almacen: sedes.almacenFiltro, region: sedes.regionFiltro };
  const { rows: categorias } = await pool.query('SELECT id, nombre FROM categorias ORDER BY nombre');
  res.render('jefa/productos', {
    ...sedes,
    ...c,
    ...datos,
    categorias,
    atajos: historial.atajos(c.hoy),
    enlace: (cambios) => enlaceProductos('/jefa/productos', actual, cambios),
    enlaceProducto: (nombre) =>
      enlaceProductos('/jefa/productos/ver', { ...actual, buscar: '', orden: '' }, { nombre }),
    enlaceExcel: enlaceProductos('/jefa/productos/excel', actual),
    activo: 'productos',
  });
});

// ======================= POR CATEGORÍA =======================

async function datosCategorias(req) {
  const sedes = await alcanceSedes(req);
  const c = consultaProductos(req);
  const datos = await historial.ventasPorCategoria(pool, { desde: c.desde, hasta: c.hasta, almacenes: sedes.ids });
  return { sedes, c, datos };
}

router.get('/categorias', async (req, res) => {
  const { sedes, c, datos } = await datosCategorias(req);
  const actual = { ...c, almacen: sedes.almacenFiltro, region: sedes.regionFiltro, buscar: '', orden: '', categoria: '' };
  const { rows: activo } = await pool.query("SELECT valor FROM ajustes WHERE clave = 'catalogo_activo'");
  res.render('jefa/categorias', {
    ...sedes,
    ...c,
    ...datos,
    catalogoActivo: activo.length && activo[0].valor === 'si',
    atajos: historial.atajos(c.hoy),
    enlace: (cambios) => enlaceProductos('/jefa/categorias', actual, cambios),
    enlaceCategoria: (id) => enlaceProductos('/jefa/productos', actual, { categoria: id === null ? 'sin' : id }),
    enlaceExcel: enlaceProductos('/jefa/categorias/excel', actual),
    activo: 'productos',
  });
});

router.get('/categorias/excel', async (req, res) => {
  const { sedes, c, datos } = await datosCategorias(req);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="ventas_por_categoria_${c.desde}_a_${c.hasta}.xlsx"`);
  res.send(historial.categoriasExcel(datos, { desde: c.desde, hasta: c.hasta, alcance: sedes.alcance }));
});

router.get('/productos/excel', async (req, res) => {
  const sedes = await alcanceSedes(req);
  const c = consultaProductos(req);
  const datos = await historial.ventasPorProducto(pool, {
    desde: c.desde,
    hasta: c.hasta,
    almacenes: sedes.ids,
    buscar: c.buscar,
    orden: c.orden,
    categoria: c.categoria,
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="ventas_por_producto_${c.desde}_a_${c.hasta}.xlsx"`);
  res.send(historial.ventasExcel(datos, { desde: c.desde, hasta: c.hasta, alcance: sedes.alcance }));
});

async function datosDetalle(req) {
  const sedes = await alcanceSedes(req);
  const c = consultaProductos(req);
  const nombre = String(req.query.nombre || '').trim();
  const agrupar = ['dia', 'semana', 'mes'].includes(req.query.agrupar)
    ? req.query.agrupar
    : historial.agrupacionPorDefecto(c.dias);
  const det = nombre
    ? await historial.detalleProducto(pool, { desde: c.desde, hasta: c.hasta, almacenes: sedes.ids, nombre, agrupar })
    : null;
  return { sedes, c: { ...c, agrupar }, nombre, det };
}

router.get('/productos/ver', async (req, res) => {
  const { sedes, c, nombre, det } = await datosDetalle(req);
  if (!nombre) return res.redirect('/jefa/productos');
  const actual = { ...c, almacen: sedes.almacenFiltro, region: sedes.regionFiltro, nombre, buscar: '', orden: '' };
  res.render('jefa/producto', {
    ...sedes,
    ...c,
    nombre,
    det,
    atajos: historial.atajos(c.hoy),
    enlace: (cambios) => enlaceProductos('/jefa/productos/ver', actual, cambios),
    volver: enlaceProductos('/jefa/productos', { ...actual, nombre: '', agrupar: '' }),
    enlaceExcel: enlaceProductos('/jefa/productos/ver/excel', actual),
    activo: 'productos',
  });
});

router.get('/productos/ver/excel', async (req, res) => {
  const { c, nombre, det } = await datosDetalle(req);
  if (!det) return res.redirect('/jefa/productos');
  const archivo = nombre.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40).toLowerCase();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${archivo}_${c.desde}_a_${c.hasta}.xlsx"`);
  res.send(historial.detalleExcel(det, c));
});

// ======================= INFORME DE GASTOS =======================

router.get('/gastos', async (req, res) => {
  const mes = req.query.mes || hoyISO().slice(0, 7);
  const almacenFiltro = req.query.almacen || 'todos';
  const regionFiltro = req.query.region || 'todas';

  const [almacenes, regiones] = await Promise.all([
    pool.query(SQL_ALMACENES),
    pool.query('SELECT * FROM regiones WHERE activo = true ORDER BY nombre'),
  ]);

  let filtrados = almacenes.rows;
  if (almacenFiltro !== 'todos') filtrados = filtrados.filter((a) => String(a.id) === String(almacenFiltro));
  else if (regionFiltro !== 'todas') filtrados = filtrados.filter((a) => String(a.region_id) === String(regionFiltro));
  const ids = filtrados.map((a) => a.id);

  const cond = ids.length ? 'AND g.almacen_id = ANY($2::int[])' : '';
  const primerDia = `${mes}-01`;
  const params = ids.length ? [primerDia, ids] : [primerDia];

  const detalle = await pool.query(
    `SELECT g.*, a.nombre AS almacen_nombre, r.nombre AS region_nombre
     FROM gastos g JOIN almacenes a ON a.id = g.almacen_id
     LEFT JOIN regiones r ON r.id = a.region_id
     WHERE g.fecha >= $1::date AND g.fecha < ($1::date + INTERVAL '1 month') ${cond}
     ORDER BY g.fecha DESC, a.nombre, g.creado_en DESC`,
    params
  );

  const porAlmacen = new Map();
  for (const g of detalle.rows) {
    if (g.anulado) continue; // los anulados se ven en la lista, tachados, pero no suman
    const act = porAlmacen.get(g.almacen_id) || { nombre: g.almacen_nombre, region: g.region_nombre, total: 0 };
    act.total += Number(g.valor);
    porAlmacen.set(g.almacen_id, act);
  }
  const subtotalesAlmacen = [...porAlmacen.values()].sort((a, b) => b.total - a.total);

  const porRegion = new Map();
  for (const f of subtotalesAlmacen) {
    const k = f.region || 'Sin región';
    porRegion.set(k, (porRegion.get(k) || 0) + f.total);
  }

  res.render('jefa/gastos', {
    mes,
    almacenes: almacenes.rows.filter((a) => !a.es_bodega),
    regiones: regiones.rows,
    almacenFiltro,
    regionFiltro,
    detalle: detalle.rows,
    subtotalesAlmacen,
    subtotalesRegion: [...porRegion.entries()].map(([region, total]) => ({ region, total })),
    totalGeneral: detalle.rows.filter((g) => !g.anulado).reduce((a, g) => a + Number(g.valor), 0),
    activo: 'gastos',
  });
});

// ======================= COSTOS (solo admin/jefa) =======================
// Aquí es donde se define el precio de costo. El personal del almacén nunca lo ve.

router.get('/costos', async (req, res) => {
  const almacenes = await pool.query(SQL_ALMACENES);
  const almacenFiltro = req.query.almacen || (almacenes.rows[0] ? String(almacenes.rows[0].id) : '');
  const busqueda = String(req.query.q || '').trim();
  const soloSinCosto = req.query.sin === '1';

  // El resumen cuenta sobre TODO el almacén; la tabla muestra solo lo filtrado.
  const [conteos, productos] = await Promise.all([
    almacenFiltro
      ? pool.query(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE precio_costo = 0)::int AS sin_costo,
                  COUNT(*) FILTER (WHERE precio_costo > precio_venta AND precio_venta > 0)::int AS invertidos
           FROM productos WHERE almacen_id = $1 AND activo = true`,
          [almacenFiltro]
        )
      : { rows: [{ total: 0, sin_costo: 0, invertidos: 0 }] },
    almacenFiltro
      ? pool.query(
          `SELECT p.*, (p.precio_venta - p.precio_costo) AS margen_unit
           FROM productos p
           WHERE p.almacen_id = $1 AND p.activo = true
                 AND ($2 = '' OR p.nombre ILIKE '%' || $2 || '%')
                 AND ($3::boolean = false OR p.precio_costo = 0)
           ORDER BY p.nombre
           LIMIT 400`,
          [almacenFiltro, busqueda, soloSinCosto]
        )
      : { rows: [] },
  ]);

  res.render('jefa/costos', {
    almacenes: almacenes.rows,
    almacenFiltro,
    busqueda,
    soloSinCosto,
    productos: productos.rows,
    sinCosto: conteos.rows[0].sin_costo,
    invertidos: conteos.rows[0].invertidos,
    totalProductos: conteos.rows[0].total,
    mensaje: req.query.ok || null,
    activo: 'costos',
  });
});

router.post('/costos', async (req, res) => {
  const { almacen_id } = req.body;
  // Los campos llegan como costo_<idDelProducto> para que cada valor quede atado a su producto.
  const entradas = Object.entries(req.body)
    .filter(([clave]) => clave.startsWith('costo_'))
    .map(([clave, valor]) => [Number(clave.slice(6)), Number(valor)])
    .filter(([id, valor]) => Number.isInteger(id) && id > 0 && !Number.isNaN(valor) && valor >= 0);

  for (const [id, valor] of entradas) {
    await pool.query('UPDATE productos SET precio_costo = $1 WHERE id = $2 AND almacen_id = $3', [
      valor,
      id,
      almacen_id,
    ]);
  }
  const vuelta = new URLSearchParams({ almacen: String(almacen_id) });
  if (req.body.q) vuelta.set('q', req.body.q);
  if (req.body.sin === '1') vuelta.set('sin', '1');
  vuelta.set(
    'ok',
    `${entradas.length} precio(s) de costo guardados. Si ya habías vendido esos productos, entra a «Reparar» para` +
      ' actualizar la ganancia de esas facturas.'
  );
  res.redirect('/jefa/costos?' + vuelta.toString());
});

// ======================= PRODUCTOS REPETIDOS =======================
// Para juntar los productos que se crearon aparte solo para vender una unidad con defecto.
// Desde ahora eso se hace en la caja con «defecto» sobre el producto normal; esto limpia lo
// que ya quedó repetido. Siempre se revisa antes de aplicar.

function datosUnificar(req) {
  const repetidos = [].concat(req.body.repetidos || []).map(Number).filter(Boolean);
  return {
    almacenId: Number(req.body.almacen_id) || null,
    realId: Number(req.body.real) || null,
    repetidoIds: repetidos,
    // Las casillas que no se marcan no llegan en el formulario.
    recalcularCosto: req.body.recalcular_costo === '1',
    marcarDefecto: req.body.marcar_defecto === '1',
    descontarInventario: req.body.descontar === '1',
    // Mismo nombre escrito distinto: las existencias se juntan (o se ponen las contadas).
    sumarExistencias: req.body.sumar === '1',
    // Si son el mismo producto escrito distinto, no fueron ventas con defecto.
    ...(req.body.sumar === '1' ? { marcarDefecto: false } : {}),
    existenciasFinal:
      req.body.existencias_final === undefined || req.body.existencias_final === ''
        ? null
        : Number(req.body.existencias_final),
  };
}

async function pantallaRepetidos(req, res, extra = {}) {
  const almacenes = (await pool.query(SQL_ALMACENES)).rows.filter((a) => a.activo);
  const elegido = Number(req.query.almacen || req.body.almacen_id) || (almacenes[0] && almacenes[0].id) || null;
  const almacen = almacenes.find((a) => a.id === elegido) || null;
  const [datos, conteo] = await Promise.all([
    almacen ? sugerirRepetidos(pool, almacen.id) : { productos: [], mismoNombre: [], sugerencias: [] },
    contarRepetidos(pool),
  ]);
  // Resumen de todas las sedes, para saber de una dónde hay repetidos.
  const resumenSedes = almacenes.map((a) => ({
    almacen: a,
    grupos: conteo.get(a.id) ? conteo.get(a.id).grupos : 0,
    productos: conteo.get(a.id) ? conteo.get(a.id).productos : 0,
  }));
  const { rows: historial } = almacen
    ? await pool.query(
        `SELECT u.*, p.nombre AS producto_nombre, us.nombre AS quien
           FROM unificaciones u
           LEFT JOIN productos p ON p.id = u.producto_id
           LEFT JOIN usuarios us ON us.id = u.registrado_por
          WHERE u.almacen_id = $1 ORDER BY u.id DESC LIMIT 30`,
        [almacen.id]
      )
    : { rows: [] };

  res.render('jefa/repetidos', {
    almacenes,
    almacen,
    productos: datos.productos,
    mismoNombre: datos.mismoNombre,
    sugerencias: datos.sugerencias,
    resumenSedes,
    historial,
    previo: null,
    mensaje: req.query.ok || null,
    error: req.query.error || null,
    activo: 'reparar',
    ...extra,
  });
}

router.get('/repetidos', soloAdmin, (req, res) => pantallaRepetidos(req, res));

router.post('/repetidos/revisar', soloAdmin, async (req, res) => {
  const datos = datosUnificar(req);
  try {
    const previo = await unificarProductos(pool, { ...datos, usuarioId: req.session.usuario.id, aplicar: false });
    await pantallaRepetidos(req, res, { previo, pedido: datos });
  } catch (err) {
    res.redirect(`/jefa/repetidos?almacen=${datos.almacenId || ''}&error=` + encodeURIComponent(err.message));
  }
});

router.post('/repetidos/aplicar', soloAdmin, async (req, res) => {
  const datos = datosUnificar(req);
  try {
    const r = await unificarProductos(pool, { ...datos, usuarioId: req.session.usuario.id, aplicar: true });
    const nombres = r.repetidos.map((x) => `«${x.nombre}»`).join(', ');
    res.redirect(
      `/jefa/repetidos?almacen=${datos.almacenId}&ok=` +
        encodeURIComponent(`Listo: ${nombres} quedó junto con «${r.real.nombre}». ${r.facturas} factura(s) actualizada(s).`)
    );
  } catch (err) {
    res.redirect(`/jefa/repetidos?almacen=${datos.almacenId || ''}&error=` + encodeURIComponent(err.message));
  }
});

// ======================= REPARAR (precios invertidos y ganancia vieja) =======================
// Dos arreglos que no se pueden hacer desde las pantallas normales porque tocan facturas
// ya emitidas: cambiar venta por costo cuando el Excel vino al revés, y volver a calcular
// la ganancia de facturas hechas cuando el producto todavía no tenía costo.

function datosReparar(req) {
  return {
    almacenId: req.body.almacen_id || req.query.almacen || null,
    desde: (req.body.desde || req.query.desde || '').trim() || null,
  };
}

async function pantallaReparar(req, res, extra = {}) {
  const { almacenId, desde } = datosReparar(req);
  const almacenes = await pool.query(SQL_ALMACENES);
  const invertidos = await detectarInvertidos(pool, almacenId);

  res.render('jefa/reparar', {
    almacenes: almacenes.rows,
    almacenFiltro: almacenId ? String(almacenId) : '',
    desde: desde || '',
    invertidos,
    previo: null,
    mensaje: req.query.ok || null,
    error: req.query.error || null,
    activo: 'reparar',
    ...extra,
  });
}

router.get('/reparar', soloAdmin, (req, res) => pantallaReparar(req, res));

router.post('/reparar/invertidos', soloAdmin, async (req, res) => {
  const { almacenId, desde } = datosReparar(req);
  const aplicar = req.body.aplicar === '1';

  const ids = req.body.ids
    ? String(req.body.ids).split(',')
    : Object.keys(req.body)
        .filter((k) => k.startsWith('prod_'))
        .map((k) => k.slice(5));

  try {
    const previo = await repararInvertidos(pool, { almacenId, ids, desde, aplicar });
    if (aplicar) {
      return res.redirect(
        '/jefa/reparar?' +
          new URLSearchParams({
            almacen: almacenId || '',
            ok:
              `Listo: ${previo.cambiados} producto(s) corregidos, ${previo.lineas} línea(s) de factura y ` +
              `${previo.documentos} factura(s) recalculadas.`,
          }).toString()
      );
    }
    await pantallaReparar(req, res, { previo: { ...previo, tipo: 'invertidos', ids: ids.join(',') } });
  } catch (err) {
    console.error('Error reparando precios invertidos:', err);
    res.redirect('/jefa/reparar?error=' + encodeURIComponent(err.message));
  }
});

router.post('/reparar/costos', soloAdmin, async (req, res) => {
  const { almacenId, desde } = datosReparar(req);
  const aplicar = req.body.aplicar === '1';

  try {
    const previo = await repararCostos(pool, { almacenId, desde, aplicar });
    if (aplicar) {
      return res.redirect(
        '/jefa/reparar?' +
          new URLSearchParams({
            almacen: almacenId || '',
            ok: `Listo: ${previo.lineas} línea(s) y ${previo.documentos} factura(s) recalculadas con los costos de hoy.`,
          }).toString()
      );
    }
    await pantallaReparar(req, res, { previo: { ...previo, tipo: 'costos', ids: '' } });
  } catch (err) {
    console.error('Error recalculando facturas:', err);
    res.redirect('/jefa/reparar?error=' + encodeURIComponent(err.message));
  }
});

// ======================= TRASLADOS ENTRE ALMACENES =======================
// Admin/jefa puede mandar mercancía de cualquier almacén a cualquier otro, y ve el historial
// completo. El traslado no es una venta: no entra a la caja ni afecta la ganancia.

router.get('/traslados', async (req, res) => {
  const almacenFiltro = req.query.almacen || '';
  const desde = (req.query.desde || '').trim() || null;
  const hasta = (req.query.hasta || '').trim() || null;
  const origen = req.query.origen || almacenFiltro || '';

  const [almacenes, historial, productos] = await Promise.all([
    pool.query(SQL_ALMACENES),
    listarTraslados(pool, { almacenId: almacenFiltro || null, desde, hasta, limite: 500 }),
    origen
      ? pool.query(
          `SELECT id, nombre, unidad, existencias, controla_stock
           FROM productos WHERE almacen_id = $1 AND activo = true ORDER BY nombre`,
          [origen]
        )
      : { rows: [] },
  ]);

  res.render('jefa/traslados', {
    almacenes: almacenes.rows,
    almacenFiltro,
    origen: origen ? String(origen) : '',
    desde: desde || '',
    hasta: hasta || '',
    productos: productos.rows,
    historial,
    hoy: hoyISO(),
    activo: 'traslados',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.post('/traslados', express.json({ limit: '256kb' }), async (req, res) => {
  try {
    const t = await crearTraslado(pool, {
      origenId: req.body.origen_id,
      destinoId: req.body.destino_id,
      usuarioId: req.session.usuario.id,
      cuerpo: req.body,
    });
    res.json({ ok: true, id: t.id, numero: t.numero, imprimir: `/jefa/traslados/imprimir/${t.id}` });
  } catch (err) {
    console.error('Error al trasladar:', err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/traslados/:id/anular', soloAdmin, async (req, res) => {
  try {
    await anularTraslado(pool, { trasladoId: req.params.id, usuarioId: req.session.usuario.id });
    res.redirect('/jefa/traslados?ok=' + encodeURIComponent('Traslado anulado; la mercancía volvió a su almacén.'));
  } catch (err) {
    res.redirect('/jefa/traslados?error=' + encodeURIComponent(err.message));
  }
});

router.get('/traslados/imprimir/:id', async (req, res) => {
  const datos = await cargarTraslado(pool, req.params.id, null);
  if (!datos) return res.status(404).render('404');

  const { rows } = await pool.query('SELECT * FROM almacenes WHERE id = $1', [datos.traslado.origen_id]);
  res.render('imprimir_traslado', {
    almacen: rows[0],
    traslado: datos.traslado,
    items: datos.items,
    papelCss: papelCss(papelEfectivo(null, rows[0])),
    hora: horaTexto(datos.traslado.creado_en),
    fechaTexto: fechaTexto(datos.traslado.fecha),
    volver: '/jefa/traslados',
    auto: req.query.auto !== '0',
  });
});

// ======================= CUÁNTO VALE LA BODEGA =======================
// La mercancía guardada es plata quieta. Aquí se ve a precio de costo y con el porcentaje
// que se le quiera cargar encima (editable por bodega). Solo admin/jefa: es información de
// costos, que el personal no ve nunca.

const SQL_BODEGAS = `SELECT b.*, a.nombre AS almacen_nombre
  FROM almacenes b LEFT JOIN almacenes a ON a.id = b.bodega_de
  WHERE b.es_bodega = true AND b.activo = true ORDER BY b.nombre`;

async function valorizarBodega(bodegaId, porcentaje) {
  const { rows } = await pool.query(
    `SELECT nombre, unidad, existencias, precio_costo,
            (existencias * precio_costo) AS valor_costo
     FROM productos
     WHERE almacen_id = $1 AND activo = true AND existencias <> 0
     ORDER BY (existencias * precio_costo) DESC, nombre`,
    [bodegaId]
  );

  const factor = 1 + (Number(porcentaje) || 0) / 100;
  const lineas = rows.map((p) => {
    const valorCosto = Number(p.valor_costo);
    return {
      ...p,
      existencias: Number(p.existencias),
      precio_costo: Number(p.precio_costo),
      valor_costo: valorCosto,
      valor_con_margen: valorCosto * factor,
    };
  });

  const costo = lineas.reduce((a, l) => a + l.valor_costo, 0);
  const { rows: sinCosto } = await pool.query(
    'SELECT COUNT(*)::int AS n FROM productos WHERE almacen_id = $1 AND activo = true AND existencias <> 0 AND precio_costo = 0',
    [bodegaId]
  );

  return {
    lineas,
    sinCosto: sinCosto[0].n,
    totales: {
      productos: lineas.length,
      unidades: lineas.reduce((a, l) => a + l.existencias, 0),
      costo,
      margen: costo * factor - costo,
      conMargen: costo * factor,
    },
  };
}

router.get('/bodegas', async (req, res) => {
  const bodegas = await pool.query(SQL_BODEGAS);
  if (bodegas.rows.length === 0) {
    return res.render('jefa/bodegas', {
      bodegas: [],
      bodega: null,
      valor: null,
      activo: 'bodegas',
      mensaje: req.query.ok || null,
    });
  }

  const elegida =
    bodegas.rows.find((b) => String(b.id) === String(req.query.bodega)) || bodegas.rows[0];
  const porcentaje =
    req.query.porcentaje !== undefined && req.query.porcentaje !== ''
      ? Number(req.query.porcentaje)
      : Number(elegida.margen_valoracion);

  res.render('jefa/bodegas', {
    bodegas: bodegas.rows,
    bodega: elegida,
    porcentaje,
    valor: await valorizarBodega(elegida.id, porcentaje),
    activo: 'bodegas',
    mensaje: req.query.ok || null,
  });
});

// Guardar el porcentaje con el que se valora esa bodega de aquí en adelante.
router.post('/bodegas/:id/porcentaje', soloAdmin, async (req, res) => {
  const porcentaje = Math.max(0, Math.min(500, Number(req.body.porcentaje) || 0));
  await pool.query('UPDATE almacenes SET margen_valoracion = $1 WHERE id = $2 AND es_bodega = true', [
    porcentaje,
    req.params.id,
  ]);
  res.redirect(
    `/jefa/bodegas?bodega=${req.params.id}&ok=` + encodeURIComponent(`Valorización guardada en ${porcentaje}%.`)
  );
});

router.get('/bodegas/:id/excel', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM almacenes WHERE id = $1 AND es_bodega = true', [req.params.id]);
  if (rows.length === 0) return res.redirect('/jefa/bodegas');

  const porcentaje =
    req.query.porcentaje !== undefined && req.query.porcentaje !== ''
      ? Number(req.query.porcentaje)
      : Number(rows[0].margen_valoracion);
  const valor = await valorizarBodega(rows[0].id, porcentaje);

  const archivo = `valor_${rows[0].nombre.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${archivo}"`);
  res.send(valorizacionExcel(valor, { nombre: rows[0].nombre, porcentaje }));
});

// ======================= IMPORTAR INVENTARIO DESDE EXCEL =======================

router.get('/importar', async (req, res) => {
  const almacenes = await pool.query(SQL_ALMACENES);
  res.render('jefa/importar', {
    almacenes: almacenes.rows,
    almacenFiltro: req.query.almacen || (almacenes.rows[0] ? String(almacenes.rows[0].id) : ''),
    previo: null,
    mensaje: req.query.ok || null,
    error: req.query.error || null,
    activo: 'importar',
  });
});

router.get('/importar/plantilla', (req, res) => {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="plantilla_inventario.xlsx"');
  res.send(plantillaExcel());
});

// Descargar el inventario que ya tiene un almacén, con costos, para editarlo y volverlo a subir.
router.get('/importar/inventario', async (req, res) => {
  const almacenId = req.query.almacen;
  if (!almacenId) return res.redirect('/jefa/importar?error=' + encodeURIComponent('Elige primero el almacén.'));

  const [almacen, productos] = await Promise.all([
    pool.query('SELECT nombre FROM almacenes WHERE id = $1', [almacenId]),
    pool.query(
      `SELECT nombre, unidad, precio_venta, precio_costo, existencias, controla_stock,
              COALESCE((SELECT SUM(i.pendiente) FROM documento_items i JOIN documentos d ON d.id = i.documento_id
                         WHERE i.producto_id = productos.id AND i.pendiente > 0 AND d.tipo = 'factura' AND d.anulada = false), 0)
                AS por_entregar
       FROM productos WHERE almacen_id = $1 AND activo = true ORDER BY nombre`,
      [almacenId]
    ),
  ]);
  if (almacen.rows.length === 0) {
    return res.redirect('/jefa/importar?error=' + encodeURIComponent('Almacén no encontrado.'));
  }

  const archivo = `inventario_${almacen.rows[0].nombre.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${archivo}"`);
  res.send(inventarioExcel(productos.rows, { conCosto: true }));
});

// Paso 1: leer el archivo y mostrar qué va a pasar, sin tocar la base de datos.
router.post('/importar/revisar', subida.single('archivo'), async (req, res) => {
  const almacenId = req.body.almacen_id;
  if (!req.file || !almacenId) {
    return res.redirect('/jefa/importar?error=' + encodeURIComponent('Elige el almacén y el archivo.'));
  }

  let revision;
  try {
    revision = await revisarInventario(pool, almacenId, req.file.buffer, { soloExistentes: await catalogo.catalogoActivo(pool) });
  } catch (err) {
    return res.redirect(
      '/jefa/importar?error=' + encodeURIComponent('No pude leer el archivo. ¿Es un Excel (.xlsx) o un CSV?')
    );
  }

  if (revision.filas.length === 0) {
    return res.redirect(
      '/jefa/importar?error=' + encodeURIComponent(revision.errores[0] || 'El archivo no tiene productos.')
    );
  }

  const almacenes = await pool.query(SQL_ALMACENES);
  res.render('jefa/importar', {
    almacenes: almacenes.rows,
    almacenFiltro: String(almacenId),
    previo: {
      ...revision,
      modoExistencias: req.body.modo_existencias === 'sumar' ? 'sumar' : 'reemplazar',
      nombreArchivo: req.file.originalname,
    },
    mensaje: null,
    error: null,
    activo: 'importar',
  });
});

// Paso 2: aplicar lo revisado.
router.post('/importar/aplicar', async (req, res) => {
  const almacenId = req.body.almacen_id;

  let filas;
  try {
    filas = JSON.parse(req.body.filas || '[]');
  } catch (err) {
    return res.redirect('/jefa/importar?error=' + encodeURIComponent('Se perdió la vista previa. Sube el archivo otra vez.'));
  }

  try {
    const { creados, actualizados, omitidos } = await aplicarInventario(pool, {
      soloExistentes: await catalogo.catalogoActivo(pool),
      usuarioId: req.session.usuario.id,
      almacenId,
      filas,
      modo: req.body.modo_existencias,
      invertir: req.body.invertir === '1',
      conCosto: true, // admin/jefa sí manejan el precio de costo
    });
    res.redirect(
      `/jefa/importar?almacen=${almacenId}&ok=` +
        encodeURIComponent(
          `Listo: ${creados} producto(s) nuevo(s) y ${actualizados} actualizado(s).` +
            (omitidos ? ` ${omitidos} no están en el catálogo general y se omitieron.` : '')
        )
    );
  } catch (err) {
    console.error('Error importando inventario:', err);
    res.redirect('/jefa/importar?error=' + encodeURIComponent('No se pudo guardar: ' + err.message));
  }
});

// ======================= ANULACIONES =======================
// Las facturas que la caja pidió anular (las de días pasados) y el historial de anuladas.

router.get('/anulaciones', async (req, res) => {
  const hoy = hoyISO();
  const r = historial.leerRango(req.query, hoy);
  const almacenes = await pool.query(SQL_ALMACENES);
  const almacenFiltro = /^\d+$/.test(String(req.query.almacen || '')) ? req.query.almacen : '';
  const [pendientes, decididas, hist] = await Promise.all([
    anulaciones.listarSolicitudes(pool, { estado: 'pendiente' }),
    anulaciones.listarSolicitudes(pool, { estado: 'todas', limite: 60 }),
    anulaciones.anuladas(pool, { desde: r.desde, hasta: r.hasta, almacenId: almacenFiltro }),
  ]);
  res.render('jefa/anulaciones', {
    pendientes,
    decididas: decididas.filter((x) => x.estado !== 'pendiente'),
    hist,
    desde: r.desde,
    hasta: r.hasta,
    hoy,
    atajos: historial.atajos(hoy),
    almacenes: almacenes.rows.filter((a) => !a.es_bodega),
    almacenFiltro,
    mensaje: req.query.ok || null,
    error: req.query.error || null,
    activo: 'anulaciones',
  });
});

router.post('/anulaciones/:id(\\d+)/aprobar', async (req, res) => {
  try {
    const doc = await anulaciones.aprobar(pool, { id: Number(req.params.id), usuarioId: req.session.usuario.id });
    req.app.locals.olvidarPendientesAnulacion && req.app.locals.olvidarPendientesAnulacion();
    res.redirect('/jefa/anulaciones?ok=' + encodeURIComponent(`Factura ${doc.numero} anulada; el inventario se devolvió.`));
  } catch (err) {
    res.redirect('/jefa/anulaciones?error=' + encodeURIComponent(err.message));
  }
});

router.post('/anulaciones/:id(\\d+)/rechazar', async (req, res) => {
  try {
    await anulaciones.rechazar(pool, { id: Number(req.params.id), usuarioId: req.session.usuario.id, respuesta: req.body.respuesta });
    req.app.locals.olvidarPendientesAnulacion && req.app.locals.olvidarPendientesAnulacion();
    res.redirect('/jefa/anulaciones?ok=' + encodeURIComponent('Solicitud rechazada: la factura sigue vigente.'));
  } catch (err) {
    res.redirect('/jefa/anulaciones?error=' + encodeURIComponent(err.message));
  }
});

// ======================= ANÁLISIS DE INVENTARIO =======================

router.get('/analisis', async (req, res) => {
  const { rows: almacenes } = await pool.query("SELECT id, nombre FROM almacenes WHERE activo AND NOT es_bodega ORDER BY nombre");
  const vista = ['rotacion', 'quieto', 'abc'].includes(req.query.vista) ? req.query.vista : 'rotacion';
  const dias = [30, 60, 90, 180].includes(Number(req.query.dias)) ? Number(req.query.dias) : 90;
  const almacenId = /^\d+$/.test(String(req.query.almacen || '')) ? Number(req.query.almacen) : '';
  const ids = almacenId ? [almacenId] : almacenes.map((a) => a.id);
  const opciones = { almacenIds: ids, dias };
  let datos;
  if (vista === 'rotacion') datos = { lista: await analisis.rotacion(pool, opciones) };
  else if (vista === 'quieto') datos = await analisis.quieto(pool, opciones);
  else datos = await analisis.abc(pool, opciones);
  res.render('jefa/analisis', { vista, dias, almacenId, almacenes, ...datos, activo: 'analisis' });
});

// ======================= COMPRAS Y PROVEEDORES =======================

router.get('/compras', async (req, res) => {
  const hoy = hoyISO();
  const r = historial.leerRango(req.query, hoy);
  const estado = req.query.estado === 'pendientes' ? 'pendientes' : '';
  const proveedorId = /^\d+$/.test(String(req.query.proveedor || '')) ? req.query.proveedor : '';
  const almacenId = /^\d+$/.test(String(req.query.almacen || '')) ? req.query.almacen : '';
  const [lista, proveedores, almacenes, pendientes] = await Promise.all([
    compras.listarCompras(pool, { desde: r.desde, hasta: r.hasta, proveedorId, almacenId, estado }),
    compras.listarProveedores(pool),
    pool.query(SQL_ALMACENES),
    pool.query("SELECT COUNT(*)::int AS n FROM inventario_docs WHERE motivo = 'Compra a proveedor' AND costos_completos = false AND anulado = false"),
  ]);
  res.render('jefa/compras', {
    lista,
    porProveedor: compras.resumenPorProveedor(lista),
    proveedores,
    almacenes: almacenes.rows,
    desde: r.desde,
    hasta: r.hasta,
    hoy,
    atajos: historial.atajos(hoy),
    estado,
    proveedorId,
    almacenId,
    pendientes: pendientes.rows[0].n,
    mensaje: req.query.ok || null,
    error: req.query.error || null,
    activo: 'compras',
  });
});

router.get('/compras/:id(\\d+)', async (req, res) => {
  const datos = await compras.cargarCompra(pool, Number(req.params.id));
  if (!datos) return res.status(404).render('404');
  const { compra } = datos;
  const pagosCompra = compra.proveedor_id ? await porPagar.pagos(pool, { proveedorId: compra.proveedor_id, docId: compra.id }) : [];
  const [factura] = ['credito', 'pendiente'].includes(compra.forma_compra) ? await porPagar.facturas(pool, { docIds: [compra.id] }) : [];
  res.render('jefa/compra', {
    ...datos,
    factura: factura || null,
    pagosCompra,
    formas: porPagar.FORMAS,
    error: req.query.error || null,
    mensaje: req.query.ok || null,
    activo: 'compras',
  });
});

router.post('/compras/:id(\\d+)/costos', async (req, res) => {
  const costos = {};
  for (const [k, v] of Object.entries(req.body)) if (/^costo_\d+$/.test(k)) costos[k.slice(6)] = String(v).replace(/\./g, '').replace(',', '.');
  try {
    const r = await compras.ponerCostos(pool, { docId: Number(req.params.id), costos, usuarioId: req.session.usuario.id });
    res.redirect(`/jefa/compras/${req.params.id}?ok=` + encodeURIComponent(`Costos guardados: total $ ${r.total.toLocaleString('es-CO')}. El costo promedio de cada producto quedó actualizado.`));
  } catch (err) {
    res.redirect(`/jefa/compras/${req.params.id}?error=` + encodeURIComponent(err.message));
  }
});

router.post('/compras/:id(\\d+)/condiciones', async (req, res) => {
  const ir = (clave, texto) => res.redirect(`/jefa/compras/${req.params.id}?${clave}=` + encodeURIComponent(texto));
  try {
    const c = await porPagar.ponerCondiciones(pool, {
      docId: Number(req.params.id),
      forma: req.body.forma_compra,
      vence: req.body.vence,
      total: req.body.total_factura,
      usuarioId: req.session.usuario.id,
    });
    ir('ok', c.forma === 'contado' ? 'Quedó como pagada de contado.'
      : c.total === null ? 'Quedó a crédito, pero falta el total de la factura para saber cuánto se debe.'
        : 'Quedó a crédito en «Por pagar».');
  } catch (err) {
    ir('error', err.message);
  }
});

// ======================= CUENTAS POR PAGAR =======================

router.get('/por-pagar', async (req, res) => {
  const lista = await porPagar.facturas(pool);
  const estado = ['vencida', 'semana', 'al_dia', 'sin_valor', 'por_definir', 'pagada'].includes(req.query.estado) ? req.query.estado : '';
  res.render('jefa/por_pagar', {
    lista: lista.filter((f) => (estado ? f.estado === estado : f.estado !== 'pagada')),
    proveedores: porPagar.porProveedor(lista),
    resumen: porPagar.resumir(lista),
    estados: porPagar.ESTADOS,
    estado,
    mensaje: req.query.ok || null,
    error: req.query.error || null,
    activo: 'porpagar',
  });
});

router.get('/por-pagar/proveedor/:id(\\d+)', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM proveedores WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).render('404');
  const lista = await porPagar.facturas(pool, { proveedorId: rows[0].id });
  res.render('jefa/por_pagar_proveedor', {
    proveedor: rows[0],
    lista,
    resumen: porPagar.resumir(lista),
    pagos: await porPagar.pagos(pool, { proveedorId: rows[0].id }),
    metodos: porPagar.METODOS,
    facturaSel: String(req.query.factura || ''),
    hoy: hoyISO(),
    mensaje: req.query.ok || null,
    error: req.query.error || null,
    activo: 'porpagar',
  });
});

router.post('/por-pagar/proveedor/:id(\\d+)/pagos', async (req, res) => {
  try {
    const r = await porPagar.registrarPago(pool, {
      proveedorId: Number(req.params.id),
      docId: /^\d+$/.test(String(req.body.factura || '')) ? Number(req.body.factura) : null,
      valor: req.body.valor,
      metodo: req.body.metodo,
      referencia: req.body.referencia,
      nota: req.body.nota,
      fecha: req.body.fecha,
      usuarioId: req.session.usuario.id,
    });
    res.redirect(`/jefa/pagos-proveedor/${r.id}?nuevo=1`);
  } catch (err) {
    res.redirect(`/jefa/por-pagar/proveedor/${req.params.id}?error=` + encodeURIComponent(err.message));
  }
});

router.get('/pagos-proveedor/:id(\\d+)', async (req, res) => {
  const datos = await porPagar.cargarPago(pool, Number(req.params.id));
  if (!datos) return res.status(404).render('404');
  res.render('jefa/pago_proveedor', {
    ...datos,
    saldo: porPagar.resumir(await porPagar.facturas(pool, { proveedorId: datos.pago.proveedor_id })).total,
    nuevo: req.query.nuevo === '1',
    error: req.query.error || null,
    mensaje: req.query.ok || null,
    activo: 'porpagar',
  });
});

router.post('/pagos-proveedor/:id(\\d+)/anular', async (req, res) => {
  const ir = (clave, texto) => res.redirect(`/jefa/pagos-proveedor/${req.params.id}?${clave}=` + encodeURIComponent(texto));
  try {
    await porPagar.anularPago(pool, { pagoId: Number(req.params.id), usuarioId: req.session.usuario.id });
    ir('ok', 'Pago anulado: la deuda volvió a las facturas que cubría.');
  } catch (err) {
    ir('error', err.message);
  }
});

router.get('/proveedores', async (req, res) => {
  res.render('jefa/proveedores', {
    proveedores: await compras.listarProveedores(pool),
    mensaje: req.query.ok || null,
    error: req.query.error || null,
    activo: 'proveedores',
  });
});

router.post('/proveedores', async (req, res) => {
  try {
    const p = await compras.crearProveedor(pool, req.body);
    res.redirect('/jefa/proveedores?ok=' + encodeURIComponent(`Proveedor «${p.nombre}» creado.`));
  } catch (err) {
    res.redirect('/jefa/proveedores?error=' + encodeURIComponent(err.message));
  }
});

router.post('/proveedores/:id(\\d+)', async (req, res) => {
  try {
    await compras.editarProveedor(pool, Number(req.params.id), req.body);
    res.redirect('/jefa/proveedores?ok=' + encodeURIComponent('Proveedor guardado.'));
  } catch (err) {
    res.redirect('/jefa/proveedores?error=' + encodeURIComponent(err.message));
  }
});

// ======================= BITÁCORA =======================
// Quién cambió qué: precios, costos, usuarios, gastos, anulaciones, correcciones.

router.get('/bitacora', async (req, res) => {
  const hoy = hoyISO();
  const r = historial.leerRango(
    { desde: req.query.desde || historial.sumarDias(hoy, -6), hasta: req.query.hasta || hoy },
    hoy
  );
  const grupo = bitacora.GRUPOS[req.query.grupo] ? req.query.grupo : '';
  const usuarioId = /^\d+$/.test(String(req.query.usuario || '')) ? req.query.usuario : '';
  const almacenId = /^\d+$/.test(String(req.query.almacen || '')) ? req.query.almacen : '';
  const [filas, usuarios, almacenes] = await Promise.all([
    bitacora.listar(pool, { desde: r.desde, hasta: r.hasta, grupo, usuarioId, almacenId }),
    pool.query('SELECT id, nombre, usuario FROM usuarios ORDER BY nombre'),
    pool.query(SQL_ALMACENES),
  ]);
  res.render('jefa/bitacora', {
    filas,
    desde: r.desde,
    hasta: r.hasta,
    hoy,
    atajos: historial.atajos(hoy),
    grupo,
    grupos: bitacora.GRUPO_TEXTO,
    usuarioId,
    almacenId,
    usuarios: usuarios.rows,
    almacenes: almacenes.rows,
    activo: 'bitacora',
  });
});

// ======================= ADMINISTRACIÓN =======================

function soloAdmin(req, res, next) {
  if (req.session.usuario.rol !== 'admin' && req.session.usuario.rol !== 'jefa') {
    return res.status(403).render('403');
  }
  next();
}

router.get('/admin', soloAdmin, async (req, res) => {
  const [almacenes, usuarios, regiones] = await Promise.all([
    pool.query(`SELECT a.*, r.nombre AS region_nombre,
                  (SELECT count(*) FROM documentos d WHERE d.almacen_id = a.id) AS documentos
                FROM almacenes a LEFT JOIN regiones r ON r.id = a.region_id
                ORDER BY r.nombre NULLS LAST, a.nombre`),
    pool.query(
      `SELECT u.*, a.nombre AS almacen_nombre FROM usuarios u
       LEFT JOIN almacenes a ON a.id = u.almacen_id ORDER BY u.rol, u.usuario`
    ),
    pool.query('SELECT * FROM regiones ORDER BY nombre'),
  ]);
  res.render('jefa/admin', {
    almacenesCrean: await permisos.almacenesCrean(pool),
    almacenes: almacenes.rows,
    usuarios: usuarios.rows,
    regiones: regiones.rows,
    mensaje: req.query.ok || null,
    error: req.query.error || null,
    tempPassword: req.query.pass || null,
    tempUsuario: req.query.u || null,
    activo: 'admin',
  });
});

// Encender o apagar «Los almacenes pueden crear productos».
router.post('/admin/permisos/crear-productos', soloAdmin, async (req, res) => {
  const si = req.body.valor === 'si';
  await permisos.ponerAlmacenesCrean(pool, si, req.session.usuario.id);
  res.redirect('/jefa/admin?ok=' + encodeURIComponent(si
    ? 'Listo: los almacenes ya pueden crear productos en «Productos». Recuerda apagarlo cuando terminen.'
    : 'Listo: los almacenes ya no pueden crear productos.'));
});

// ---------- Solicitudes de clave (solo el administrador) ----------
// Lo mismo que se aprueba desde el correo, por si el correo no llegó.
function soloAdministrador(req, res, next) {
  if (req.session.usuario.rol !== 'admin') return res.status(403).render('403');
  next();
}

router.get('/recuperaciones', soloAdministrador, async (req, res) => {
  const [lista, usuarios] = await Promise.all([rec.listar(pool), rec.usuariosParaEscoger(pool)]);
  res.render('jefa/recuperaciones', {
    lista,
    usuarios,
    correoListo: require('../lib/correo').configurado(),
    correoAdmin: require('../lib/correo').CORREO_ADMIN,
    mensaje: req.query.ok || null,
    error: req.query.error || null,
    activo: 'admin',
  });
});

router.post('/recuperaciones/:id(\\d+)/aprobar', soloAdministrador, async (req, res) => {
  const r = await rec.aprobar(pool, {
    id: req.params.id,
    usuarioId: req.body.usuario_id,
    decididoPor: req.session.usuario.id,
    base: rec.urlBase(req),
  });
  req.app.locals.olvidarPendientesClave();
  if (r.error) return res.redirect('/jefa/recuperaciones?error=' + encodeURIComponent(r.error));
  res.set('Cache-Control', 'no-store');
  res.render('recuperar/link', { r, horas: rec.HORAS_LINK, conBarra: true });
});

router.post('/recuperaciones/:id(\\d+)/rechazar', soloAdministrador, async (req, res) => {
  const r = await rec.rechazar(pool, { id: req.params.id, decididoPor: req.session.usuario.id });
  req.app.locals.olvidarPendientesClave();
  res.redirect('/jefa/recuperaciones?' + (r.error ? 'error=' + encodeURIComponent(r.error) : 'ok=' + encodeURIComponent('Solicitud rechazada.')));
});

router.post('/admin/regiones', soloAdmin, async (req, res) => {
  const { nombre } = req.body;
  if (!nombre || !nombre.trim()) return res.redirect('/jefa/admin');
  await pool.query('INSERT INTO regiones (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING', [nombre.trim()]);
  res.redirect('/jefa/admin?ok=' + encodeURIComponent('Región creada.'));
});

router.post('/admin/regiones/:id/eliminar', soloAdmin, async (req, res) => {
  const { rows } = await pool.query('SELECT count(*) AS n FROM almacenes WHERE region_id = $1', [req.params.id]);
  if (Number(rows[0].n) > 0) {
    return res.redirect(
      '/jefa/admin?error=' + encodeURIComponent('Esa región todavía tiene almacenes. Muévelos o bórralos primero.')
    );
  }
  await pool.query('DELETE FROM regiones WHERE id = $1', [req.params.id]);
  res.redirect('/jefa/admin?ok=' + encodeURIComponent('Región eliminada.'));
});

router.post('/admin/almacenes', soloAdmin, async (req, res) => {
  const { nombre, region_id, papel, bodega_de } = req.body;
  if (!nombre || !nombre.trim()) return res.redirect('/jefa/admin');

  // Una bodega no vende: se crea enlazada al almacén que la maneja.
  const esBodega = Boolean(bodega_de);
  await pool.query(
    `INSERT INTO almacenes (nombre, region_id, papel, encabezado, es_bodega, bodega_de)
     VALUES ($1,$2,$3,$1,$4,$5)
     ON CONFLICT (nombre) DO UPDATE SET region_id = EXCLUDED.region_id, papel = EXCLUDED.papel,
       es_bodega = EXCLUDED.es_bodega, bodega_de = EXCLUDED.bodega_de`,
    [nombre.trim(), region_id || null, papelValido(papel), esBodega, esBodega ? Number(bodega_de) : null]
  );
  // Con el catálogo general activo, el almacén nuevo nace con todos los productos (en cero).
  try {
    const { rows } = await pool.query('SELECT id FROM almacenes WHERE nombre = $1', [nombre.trim()]);
    if (rows.length) await catalogo.prepararAlmacen(pool, rows[0].id, { usuarioId: req.session.usuario.id });
  } catch (err) {
    console.error('Catálogo para el almacén nuevo:', err);
  }
  res.redirect(
    '/jefa/admin?ok=' +
      encodeURIComponent(esBodega ? 'Bodega creada y enlazada. Su almacén ya la ve en su pestaña «Bodega».' : 'Almacén guardado.')
  );
});

router.post('/admin/almacenes/:id/actualizar', soloAdmin, async (req, res) => {
  const { region_id, papel, bodega_de } = req.body;
  const esBodega = Boolean(bodega_de) && String(bodega_de) !== String(req.params.id);
  const { rows: antes } = await pool.query('SELECT nombre, encabezado FROM almacenes WHERE id = $1', [req.params.id]);
  if (antes.length === 0) return res.redirect('/jefa/admin?error=' + encodeURIComponent('Almacén no encontrado.'));
  const viejo = antes[0].nombre;
  const nombre = String(req.body.nombre === undefined ? viejo : req.body.nombre).replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!nombre) return res.redirect('/jefa/admin?error=' + encodeURIComponent('El almacén necesita un nombre.'));
  const { rows: otro } = await pool.query('SELECT 1 FROM almacenes WHERE lower(nombre) = lower($1) AND id <> $2', [nombre, req.params.id]);
  if (otro.length) return res.redirect('/jefa/admin?error=' + encodeURIComponent(`Ya hay otro almacén que se llama «${nombre}».`));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE almacenes SET nombre = $1, region_id = $2, papel = $3, es_bodega = $4, bodega_de = $5,
              -- El encabezado de la factura cambia con el nombre si era el mismo nombre.
              encabezado = CASE WHEN encabezado = '' OR encabezado = $7 THEN $1 ELSE encabezado END,
              permite_negativos = $8
        WHERE id = $6`,
      [nombre, region_id || null, papelValido(papel), esBodega, esBodega ? Number(bodega_de) : null, req.params.id, viejo, req.body.negativos !== 'no']
    );
    // El usuario de la caja se muestra con el nombre del almacén.
    await client.query(
      `UPDATE usuarios SET nombre = $1 WHERE almacen_id = $2 AND rol = 'almacen' AND nombre = $3`,
      [nombre, req.params.id, viejo]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    return res.redirect('/jefa/admin?error=' + encodeURIComponent('No se pudo guardar: ' + err.message));
  } finally {
    client.release();
  }
  res.redirect(
    '/jefa/admin?ok=' +
      encodeURIComponent(
        viejo === nombre
          ? 'Almacén actualizado.'
          : `«${viejo}» ahora se llama «${nombre}». Sus facturas, productos y usuarios no cambian (el usuario para entrar sigue siendo el mismo).`
      )
  );
});

// Borrar un almacén elimina TODO lo suyo (productos, facturas, gastos, usuarios).
// Por eso pide confirmación escribiendo el nombre exacto.
router.post('/admin/almacenes/:id/eliminar', soloAdmin, async (req, res) => {
  const { rows } = await pool.query('SELECT nombre FROM almacenes WHERE id = $1', [req.params.id]);
  if (rows.length === 0) return res.redirect('/jefa/admin?error=' + encodeURIComponent('Almacén no encontrado.'));

  if ((req.body.confirmacion || '').trim().toLowerCase() !== rows[0].nombre.trim().toLowerCase()) {
    return res.redirect(
      '/jefa/admin?error=' +
        encodeURIComponent(`Para borrar «${rows[0].nombre}» debes escribir su nombre exacto en la confirmación.`)
    );
  }

  await pool.query('DELETE FROM almacenes WHERE id = $1', [req.params.id]);
  res.redirect('/jefa/admin?ok=' + encodeURIComponent(`Almacén «${rows[0].nombre}» eliminado con todos sus datos.`));
});

const PAPELES_VALIDOS = ['media', 'carta', '80mm', '58mm'];
const papelValido = (v, porDefecto = 'carta') => (PAPELES_VALIDOS.includes(v) ? v : porDefecto);

const CLAVE_MINIMA = 6;

router.post('/admin/usuarios', soloAdmin, async (req, res) => {
  const { nombre, usuario, rol, almacen_id, password } = req.body;
  if (!nombre || !usuario || !rol) return res.redirect('/jefa/admin');
  if (rol === 'almacen' && !almacen_id) {
    return res.redirect('/jefa/admin?error=' + encodeURIComponent('Elige un almacén para este usuario.'));
  }

  // La clave la escribe quien administra; no se genera sola.
  const clave = String(password || '');
  if (clave.length < CLAVE_MINIMA) {
    return res.redirect(
      '/jefa/admin?error=' + encodeURIComponent(`La clave debe tener al menos ${CLAVE_MINIMA} caracteres.`)
    );
  }

  const hash = await bcrypt.hash(clave, 10);
  const limpio = usuario.trim().toLowerCase();

  try {
    await pool.query(
      `INSERT INTO usuarios (almacen_id, usuario, password_hash, nombre, rol) VALUES ($1,$2,$3,$4,$5)`,
      // Inventario puede tener un almacén (solo ve ese) o ninguno (ve todos).
      [rol === 'almacen' || (rol === 'inventario' && almacen_id) ? almacen_id : null, limpio, hash, nombre.trim(), rol]
    );
  } catch (err) {
    return res.redirect('/jefa/admin?error=' + encodeURIComponent('Ese nombre de usuario ya existe.'));
  }

  res.redirect(`/jefa/admin?ok=` + encodeURIComponent(`Usuario «${limpio}» creado con la clave que escribiste.`));
});

// Cambiar el usuario de inicio de sesión, el nombre visible y el almacén.
router.post('/admin/usuarios/:id/editar', soloAdmin, async (req, res) => {
  const { usuario, nombre, almacen_id } = req.body;
  // Vacío = esta caja imprime con el papel del almacén.
  const papel = PAPELES_VALIDOS.includes(req.body.papel) ? req.body.papel : null;
  const limpio = (usuario || '').trim().toLowerCase();

  if (!limpio || !nombre || !nombre.trim()) {
    return res.redirect('/jefa/admin?error=' + encodeURIComponent('El usuario y el nombre no pueden quedar vacíos.'));
  }
  if (!/^[a-z0-9._-]+$/.test(limpio)) {
    return res.redirect(
      '/jefa/admin?error=' +
        encodeURIComponent('El usuario solo puede tener letras sin tildes, números, punto, guion o guion bajo.')
    );
  }

  const { rows } = await pool.query('SELECT rol, almacen_id FROM usuarios WHERE id = $1', [req.params.id]);
  if (rows.length === 0) return res.redirect('/jefa/admin?error=' + encodeURIComponent('Usuario no encontrado.'));

  // El personal de almacén siempre tiene almacén; inventario puede tener uno o ninguno (todos);
  // jefa y admin no.
  const nuevoAlmacen =
    rows[0].rol === 'almacen'
      ? almacen_id || rows[0].almacen_id
      : rows[0].rol === 'inventario'
      ? almacen_id || null
      : null;

  try {
    await pool.query('UPDATE usuarios SET usuario = $1, nombre = $2, almacen_id = $3, papel = $4 WHERE id = $5', [
      limpio,
      nombre.trim(),
      nuevoAlmacen,
      rows[0].rol === 'almacen' ? papel : null,
      req.params.id,
    ]);
  } catch (err) {
    return res.redirect('/jefa/admin?error=' + encodeURIComponent(`El usuario «${limpio}» ya está en uso.`));
  }

  // Si se cambió a sí mismo, refrescamos lo que quedó guardado en su sesión.
  if (Number(req.params.id) === req.session.usuario.id) {
    req.session.usuario.usuario = limpio;
    req.session.usuario.nombre = nombre.trim();
    req.session.usuario.papel = rows[0].rol === 'almacen' ? papel : null;
  }

  res.redirect('/jefa/admin?ok=' + encodeURIComponent('Usuario actualizado.'));
});

// Poner una clave nueva escrita por quien administra (no generada al azar).
router.post('/admin/usuarios/:id/clave', soloAdmin, async (req, res) => {
  const clave = String(req.body.password || '');
  if (clave.length < CLAVE_MINIMA) {
    return res.redirect(
      '/jefa/admin?error=' + encodeURIComponent(`La clave debe tener al menos ${CLAVE_MINIMA} caracteres.`)
    );
  }

  const hash = await bcrypt.hash(clave, 10);
  const { rows } = await pool.query('UPDATE usuarios SET password_hash = $1 WHERE id = $2 RETURNING usuario', [
    hash,
    req.params.id,
  ]);
  if (rows.length === 0) return res.redirect('/jefa/admin?error=' + encodeURIComponent('Usuario no encontrado.'));

  res.redirect('/jefa/admin?ok=' + encodeURIComponent(`Clave de «${rows[0].usuario}» cambiada.`));
});

// Atajo del mostrador: crear una caja en un almacén. El nombre es el que sale impreso
// como «Lo atendió», y el usuario de inicio de sesión se arma solo a partir del almacén.
router.post('/admin/cajas', soloAdmin, async (req, res) => {
  const { almacen_id, nombre, password } = req.body;
  const papel = PAPELES_VALIDOS.includes(req.body.papel) ? req.body.papel : null;

  if (!almacen_id || !nombre || !nombre.trim()) {
    return res.redirect('/jefa/admin?error=' + encodeURIComponent('Elige el almacén y ponle nombre a la caja.'));
  }
  if (String(password || '').length < CLAVE_MINIMA) {
    return res.redirect(
      '/jefa/admin?error=' + encodeURIComponent(`La clave debe tener al menos ${CLAVE_MINIMA} caracteres.`)
    );
  }

  const { rows: alm } = await pool.query('SELECT nombre FROM almacenes WHERE id = $1', [almacen_id]);
  if (alm.length === 0) return res.redirect('/jefa/admin?error=' + encodeURIComponent('Almacén no encontrado.'));

  const limpiar = (t) =>
    String(t)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '');

  const base = `${limpiar(alm[0].nombre)}-${limpiar(nombre)}`.slice(0, 40);
  let login = base;
  for (let i = 2; i < 30; i++) {
    const { rows } = await pool.query('SELECT 1 FROM usuarios WHERE usuario = $1', [login]);
    if (rows.length === 0) break;
    login = `${base}${i}`;
  }

  const hash = await bcrypt.hash(String(password), 10);
  try {
    await pool.query(
      `INSERT INTO usuarios (almacen_id, usuario, password_hash, nombre, rol, papel)
       VALUES ($1,$2,$3,$4,'almacen',$5)`,
      [almacen_id, login, hash, nombre.trim(), papel]
    );
  } catch (err) {
    return res.redirect('/jefa/admin?error=' + encodeURIComponent('No se pudo crear la caja: ' + err.message));
  }

  res.redirect(
    '/jefa/admin?ok=' +
      encodeURIComponent(
        `Caja «${nombre.trim()}» creada en ${alm[0].nombre}. Entra con el usuario «${login}» y la clave que escribiste.`
      )
  );
});

router.post('/admin/usuarios/:id/desactivar', soloAdmin, async (req, res) => {
  await pool.query('UPDATE usuarios SET activo = NOT activo WHERE id = $1', [req.params.id]);
  res.redirect('/jefa/admin?ok=' + encodeURIComponent('Usuario actualizado.'));
});

module.exports = router;
