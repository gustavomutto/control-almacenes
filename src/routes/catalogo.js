/* Pantallas del catálogo general (administración y jefa). */
const express = require('express');
const multer = require('multer');
const pool = require('../db/pool');
const cat = require('../lib/catalogo');

const router = express.Router();
const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const POR_PAGINA = 60;

function volver(res, ruta, { ok, error }) {
  const sep = ruta.includes('?') ? '&' : '?';
  res.redirect(ruta + sep + (error ? 'error=' : 'ok=') + encodeURIComponent(error || ok));
}

function descargar(res, nombre, buffer) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send(buffer);
}

const hoy = () => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------- pantalla principal

router.get('/', async (req, res) => {
  const ver = ['productos', 'emparejar', 'activar'].includes(req.query.ver) ? req.query.ver : 'productos';
  const [est, sit] = await Promise.all([cat.estado(pool), cat.situacion(pool)]);
  const datos = {
    estado: est,
    sit,
    ver,
    activo: 'catalogo',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
    PARECIDO_SEGURO: cat.PARECIDO_SEGURO,
    simulacion: req.session.catalogoSimulacion || null,
  };
  datos.categorias = await cat.listarCategorias(pool);
  if (ver === 'productos') {
    const buscar = String(req.query.q || '');
    const verQuitados = req.query.quitados === '1';
    const categoria = String(req.query.categoria || '');
    const lista = await cat.listar(pool, { buscar, verQuitados, categoria });
    Object.assign(datos, { lista, buscar, verQuitados, categoria });
  }
  if (ver === 'emparejar') {
    const filtro = ['todos', 'sugerencia', 'sin'].includes(req.query.filtro) ? req.query.filtro : 'todos';
    let lista = sit.pendientes;
    if (filtro === 'sugerencia') lista = lista.filter((p) => p.sugerencias.length);
    if (filtro === 'sin') lista = lista.filter((p) => !p.sugerencias.length);
    const t = String(req.query.q || '').trim().toLowerCase();
    if (t) lista = lista.filter((p) => p.nombre.toLowerCase().includes(t));
    Object.assign(datos, { filtro, buscar: req.query.q || '', pagina: lista.slice(0, POR_PAGINA), totalFiltro: lista.length });
  }
  res.render('jefa/catalogo', datos);
});

// ---------------------------------------------------------------- Excel

router.get('/excel', async (req, res) => descargar(res, `catalogo_general_${hoy()}.xlsx`, await cat.libroCatalogo(pool)));
router.get('/excel/inicial', async (req, res) =>
  descargar(res, `productos_actuales_${hoy()}.xlsx`, await cat.libroInicial(pool))
);
router.get('/excel/pendientes', async (req, res) =>
  descargar(res, `catalogo_pendientes_${hoy()}.xlsx`, await cat.libroPendientes(pool))
);

router.post('/subir', subida.single('archivo'), async (req, res) => {
  const desde = req.body.desde === 'emparejar' ? '/jefa/catalogo?ver=emparejar' : '/jefa/catalogo';
  if (!req.file) return volver(res, desde, { error: 'Elige el archivo de Excel.' });
  let revision;
  try {
    revision = await cat.revisarArchivo(pool, req.file.buffer);
  } catch (err) {
    console.error('Catálogo, leer Excel:', err);
    return volver(res, desde, { error: 'No pude leer el archivo. ¿Es un Excel (.xlsx)?' });
  }
  // La revisión se guarda en la sesión (el archivo puede tener cientos de filas).
  req.session.catalogoArchivo = {
    tipo: revision.tipo,
    nombre: req.file.originalname,
    filas: revision.filas || null,
    quitar: revision.quitar || null,
    decisiones: revision.decisiones || null,
  };
  res.render('jefa/catalogo_revisar', { revision, archivo: req.file.originalname, activo: 'catalogo', estado: await cat.estado(pool) });
});

router.post('/subir/aplicar', async (req, res) => {
  const a = req.session.catalogoArchivo;
  if (!a) return volver(res, '/jefa/catalogo', { error: 'Se perdió la revisión. Sube el archivo otra vez.' });
  try {
    if (a.tipo === 'pendientes') {
      const r = await cat.guardarDecisiones(pool, a.decisiones, { usuarioId: req.session.usuario.id });
      delete req.session.catalogoArchivo;
      return volver(res, '/jefa/catalogo?ver=emparejar', {
        ok:
          `Listo: ${r.es} emparejado(s), ${r.nuevo} agregado(s) al catálogo, ${r.quitar} para quitar.` +
          (r.errores.length ? ` No se pudieron: ${r.errores.slice(0, 5).join(' · ')}` : ''),
      });
    }
    const r = await cat.aplicarCatalogo(pool, {
      filas: a.filas,
      quitar: a.quitar,
      quitarNoVienen: req.body.quitar_no_vienen === '1',
      usuarioId: req.session.usuario.id,
    });
    delete req.session.catalogoArchivo;
    volver(res, '/jefa/catalogo', {
      ok:
        `Catálogo guardado: ${r.creados} nuevo(s), ${r.actualizados} actualizado(s)` +
        (r.quitadosCatalogo ? `, ${r.quitadosCatalogo} quitado(s)` : '') +
        (r.precios ? `, ${r.precios} precio(s) propio(s)` : '') +
        (r.quitar ? `, ${r.quitar} nombre(s) para quitar` : '') +
        '.',
    });
  } catch (err) {
    console.error('Catálogo, aplicar Excel:', err);
    volver(res, '/jefa/catalogo', { error: 'No se guardó nada: ' + err.message });
  }
});

// ---------------------------------------------------------------- productos del catálogo

router.post('/item', async (req, res) => {
  const datos = { ...req.body, categoria: req.body.categoria === 'nueva' ? req.body.categoria_nueva : req.body.categoria };
  const desde = req.body.desde && /^\/jefa\/catalogo\/item\/\d+$/.test(req.body.desde) ? req.body.desde : '/jefa/catalogo';
  try {
    const id = await cat.crearItem(pool, datos, { usuarioId: req.session.usuario.id });
    const { rows } = await pool.query('SELECT nombre FROM catalogo WHERE id = $1', [id]);
    volver(res, `/jefa/catalogo/item/${id}`, { ok: `«${rows[0].nombre}» agregado al catálogo.` });
  } catch (err) {
    volver(res, desde, { error: err.message });
  }
});

// ---------------------------------------------------------------- categorías

router.post('/categorias', async (req, res) => {
  try {
    await cat.crearCategoria(pool, req.body.nombre);
    volver(res, '/jefa/catalogo', { ok: `Categoría «${req.body.nombre}» creada.` });
  } catch (err) {
    volver(res, '/jefa/catalogo', { error: err.message });
  }
});

router.post('/categorias/:id', async (req, res) => {
  try {
    if (req.body.accion === 'borrar') {
      await cat.borrarCategoria(pool, Number(req.params.id));
      return volver(res, '/jefa/catalogo', { ok: 'Categoría borrada. Sus productos quedaron sin categoría.' });
    }
    await cat.renombrarCategoria(pool, Number(req.params.id), req.body.nombre);
    volver(res, '/jefa/catalogo', { ok: 'Categoría guardada.' });
  } catch (err) {
    volver(res, '/jefa/catalogo', { error: err.message });
  }
});

// Varios productos marcados en la lista → a una categoría.
router.post('/mover', async (req, res) => {
  const ids = [].concat(req.body.ids || []);
  const destino = req.body.volver && String(req.body.volver).startsWith('/jefa/catalogo') ? req.body.volver : '/jefa/catalogo';
  try {
    const valor = req.body.categoria === 'nueva' ? req.body.nueva : req.body.categoria === 'sin' ? '' : req.body.categoria;
    const n = await cat.moverACategoria(pool, ids, valor);
    volver(res, destino, { ok: `${n} producto(s) movido(s).` });
  } catch (err) {
    volver(res, destino, { error: err.message });
  }
});

router.get('/item/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT id FROM catalogo WHERE id = $1', [req.params.id]);
  if (!rows.length) return volver(res, '/jefa/catalogo', { error: 'Producto no encontrado.' });
  const lista = await cat.listar(pool, { verQuitados: true });
  const item = lista.items.find((i) => i.id === Number(req.params.id));
  // Las otras variantes del mismo producto base.
  const hermanas = item && item.base ? lista.items.filter((i) => i.base === item.base && i.id !== item.id && i.activo) : [];
  res.render('jefa/catalogo_item', {
    item,
    hermanas,
    categorias: await cat.listarCategorias(pool),
    almacenes: lista.almacenes,
    estado: await cat.estado(pool),
    activo: 'catalogo',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.post('/item/:id', async (req, res) => {
  const id = Number(req.params.id);
  const destino = `/jefa/catalogo/item/${id}`;
  try {
    await cat.editarItem(
      pool,
      id,
      {
        ...req.body,
        categoria: req.body.categoria === 'nueva' ? req.body.categoria_nueva : req.body.categoria,
        controla_stock: req.body.controla_stock ? 'si' : 'no',
        usa_color: req.body.usa_color ? 'si' : 'no',
        colores: req.body.colores === undefined ? undefined : req.body.colores,
      },
      { usuarioId: req.session.usuario.id }
    );
    // Precios propios por almacén (vacío = precio general).
    const precios = req.body.precio_almacen || {};
    // Las claves llegan como «a12» (no como número: si no, el formulario las vuelve una lista).
    for (const [clave, valor] of Object.entries(precios)) {
      const almacenId = Number(String(clave).replace(/^a/, ''));
      if (almacenId) await cat.precioPropio(pool, id, almacenId, valor, { usuarioId: req.session.usuario.id });
    }
    volver(res, destino, { ok: 'Guardado. Los almacenes ya lo ven así.' });
  } catch (err) {
    volver(res, destino, { error: err.message });
  }
});

// Las variantes que solo son colores pasan a ser un producto que se vende por color.
router.post('/item/:id/juntar-colores', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT base FROM catalogo WHERE id = $1', [req.params.id]);
    if (!rows.length || !rows[0].base) throw new Error('Ese producto no tiene variantes.');
    const r = await cat.juntarEnColores(pool, { base: rows[0].base, usuarioId: req.session.usuario.id });
    volver(res, `/jefa/catalogo/item/${r.id}`, {
      ok: `Listo: «${r.nombre}» es un solo producto, con colores ${r.colores.join(', ')}. Se juntaron ${r.juntadas + 1} variantes y sus existencias.`,
    });
  } catch (err) {
    volver(res, `/jefa/catalogo/item/${req.params.id}`, { error: err.message });
  }
});

router.post('/item/:id/quitar', async (req, res) => {
  const id = Number(req.params.id);
  try {
    // «Solo de algunos almacenes»: sigue en el catálogo y en los demás.
    if (req.body.donde === 'algunos') {
      const ids = [].concat(req.body.almacenes || []);
      const n = await cat.quitarDeAlmacenes(pool, id, ids, { usuarioId: req.session.usuario.id });
      const { rows } = await pool.query('SELECT string_agg(nombre, \', \' ORDER BY nombre) AS n FROM almacenes WHERE id = ANY($1::int[])', [ids.map(Number)]);
      return volver(res, `/jefa/catalogo/item/${id}`, { ok: `Quitado de ${rows[0].n}${n ? '' : ' (no lo tenía activo)'}. En los demás almacenes sigue igual.` });
    }
    const n = await cat.quitarItem(pool, id);
    volver(res, '/jefa/catalogo', { ok: `Quitado del catálogo${n ? ` y de ${n} almacén(es)` : ''}. Sus ventas viejas no se tocan.` });
  } catch (err) {
    volver(res, '/jefa/catalogo', { error: err.message });
  }
});

router.post('/item/:id/almacen/:almacen/devolver', async (req, res) => {
  const id = Number(req.params.id);
  try {
    await cat.devolverAAlmacen(pool, id, Number(req.params.almacen), { usuarioId: req.session.usuario.id });
    volver(res, `/jefa/catalogo/item/${id}`, { ok: 'Puesto de nuevo en ese almacén.' });
  } catch (err) {
    volver(res, `/jefa/catalogo/item/${id}`, { error: err.message });
  }
});

router.post('/item/:id/devolver', async (req, res) => {
  try {
    await cat.devolverItem(pool, Number(req.params.id), { usuarioId: req.session.usuario.id });
    volver(res, `/jefa/catalogo/item/${req.params.id}`, { ok: 'De vuelta en el catálogo.' });
  } catch (err) {
    volver(res, '/jefa/catalogo?quitados=1', { error: err.message });
  }
});

router.post('/alias/borrar', async (req, res) => {
  await cat.borrarAlias(pool, String(req.body.clave || ''));
  volver(res, req.body.volver || '/jefa/catalogo', { ok: 'Ese nombre ya no se toma como este producto.' });
});

// ---------------------------------------------------------------- emparejar

router.post('/decisiones', async (req, res) => {
  const filas = Object.values(req.body.d || {});
  const decisiones = [];
  for (const f of filas) {
    const v = String(f.accion || '');
    if (!v) continue;
    if (v.startsWith('es:')) decisiones.push({ clave: f.clave, nombre: f.nombre, accion: 'es', destino: v.slice(3) });
    else if (v === 'otro') {
      if (String(f.otro || '').trim()) decisiones.push({ clave: f.clave, nombre: f.nombre, accion: 'es', destino: f.otro });
    } else if (v === 'nuevo' || v === 'quitar') decisiones.push({ clave: f.clave, nombre: f.nombre, accion: v });
  }
  const destino = '/jefa/catalogo?ver=emparejar' + (req.body.filtro ? '&filtro=' + encodeURIComponent(req.body.filtro) : '');
  if (!decisiones.length) return volver(res, destino, { error: 'No marcaste nada.' });
  try {
    const r = await cat.guardarDecisiones(pool, decisiones, { usuarioId: req.session.usuario.id });
    volver(res, destino, {
      ok:
        `Guardado: ${r.es} emparejado(s), ${r.nuevo} agregado(s) al catálogo, ${r.quitar} para quitar.` +
        (r.errores.length ? ` No se pudieron: ${r.errores.slice(0, 5).join(' · ')}` : ''),
    });
  } catch (err) {
    volver(res, destino, { error: err.message });
  }
});

// Todos los pendientes de una vez: al catálogo, o fuera de los almacenes.
router.post('/decisiones/todos', async (req, res) => {
  const accion = req.body.accion === 'quitar' ? 'quitar' : 'nuevo';
  const sit = await cat.situacion(pool);
  const decisiones = sit.pendientes.map((p) => ({ clave: p.clave, nombre: p.nombre, accion }));
  try {
    const r = await cat.guardarDecisiones(pool, decisiones, { usuarioId: req.session.usuario.id });
    volver(res, '/jefa/catalogo?ver=emparejar', {
      ok: accion === 'nuevo' ? `${r.nuevo} producto(s) agregado(s) al catálogo.` : `${r.quitar} nombre(s) marcados para quitar.`,
    });
  } catch (err) {
    volver(res, '/jefa/catalogo?ver=emparejar', { error: err.message });
  }
});

router.post('/quitar/deshacer', async (req, res) => {
  await cat.deshacerQuitar(pool, String(req.body.clave || ''));
  volver(res, '/jefa/catalogo?ver=emparejar', { ok: 'Vuelve a quedar pendiente.' });
});

// ---------------------------------------------------------------- activar

router.post('/simular', async (req, res) => {
  try {
    const r = await cat.activar(pool, { usuarioId: req.session.usuario.id, aplicar: false });
    req.session.catalogoSimulacion = { ...r, cuando: new Date().toISOString() };
    res.redirect('/jefa/catalogo?ver=activar');
  } catch (err) {
    volver(res, '/jefa/catalogo?ver=activar', { error: err.message });
  }
});

router.post('/activar', async (req, res) => {
  if (req.body.confirmar !== 'ACTIVAR') {
    return volver(res, '/jefa/catalogo?ver=activar', { error: 'Escribe ACTIVAR para confirmar.' });
  }
  try {
    const r = await cat.activar(pool, { usuarioId: req.session.usuario.id, aplicar: true, enCero: req.body.en_cero === '1' });
    delete req.session.catalogoSimulacion;
    volver(res, '/jefa/catalogo?ver=activar', {
      ok:
        `¡Catálogo general activo! Enlazados ${r.enlazados}, juntados ${r.juntados}, creados en cero ${r.creados}, quitados ${r.quitados}.` +
        (r.enCero !== undefined ? ` Todo quedó en 0 (${r.enCero} producto(s) ajustados): ya se pueden ingresar las cantidades.` : ''),
    });
  } catch (err) {
    console.error('Catálogo, activar:', err);
    volver(res, '/jefa/catalogo?ver=activar', { error: 'No se activó: ' + err.message });
  }
});

router.post('/sincronizar', async (req, res) => {
  try {
    const client = await pool.connect();
    let r;
    try {
      await client.query('BEGIN');
      r = await cat.sincronizar(client, { usuarioId: req.session.usuario.id });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    volver(res, '/jefa/catalogo?ver=activar', {
      ok: `Revisado: ${r.enlazados} enlazado(s), ${r.juntados} juntado(s), ${r.creados} creado(s), ${r.actualizados} actualizado(s), ${r.quitados} quitado(s).`,
    });
  } catch (err) {
    volver(res, '/jefa/catalogo?ver=activar', { error: err.message });
  }
});

router.post('/desactivar', async (req, res) => {
  if (req.session.usuario.rol !== 'admin') return volver(res, '/jefa/catalogo?ver=activar', { error: 'Solo un administrador.' });
  await cat.desactivar(pool);
  volver(res, '/jefa/catalogo?ver=activar', { ok: 'Catálogo general apagado: los almacenes vuelven a manejar sus propios productos.' });
});

module.exports = router;
