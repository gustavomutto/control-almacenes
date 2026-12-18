'use strict';
const { ErrorUsuario, fechaLocal, pesos, entero, texto, coincide } = require('../util');
const { moverStock } = require('./inventario');
const imagenes = require('./imagenes');

const esAdmin = (ctx) => !!(ctx && ctx.usuario && ctx.usuario.rol === 'admin');

function armar(db, productos, ctx, { variantesInactivas = false } = {}) {
  if (!productos.length) return [];
  const ids = productos.map((p) => p.id);
  const variantes = db.all(
    `SELECT * FROM variantes WHERE producto_id IN (${ids.map(() => '?').join(',')})
      ${variantesInactivas ? '' : 'AND activo = 1'} ORDER BY id`, ids);
  const porProducto = {};
  for (const v of variantes) (porProducto[v.producto_id] = porProducto[v.producto_id] || []).push(v);
  const admin = esAdmin(ctx);
  return productos.map((p) => {
    const vs = (porProducto[p.id] || []).map((v) => ({
      id: v.id, talla: v.talla, color: v.color, codigo: v.codigo || '', stock: v.stock,
      precio_propio: v.precio, precio: v.precio == null ? p.precio : v.precio, imagen: v.imagen || '', activo: !!v.activo,
    }));
    const out = {
      id: p.id, referencia: p.referencia || '', nombre: p.nombre, categoria_id: p.categoria_id, categoria: p.categoria || '',
      marca: p.marca, descripcion: p.descripcion, precio: p.precio, imagen: p.imagen || '', stock_minimo: p.stock_minimo,
      activo: !!p.activo, creado: p.creado, actualizado: p.actualizado,
      stock: vs.filter((v) => v.activo).reduce((s, v) => s + v.stock, 0),
      variantes: vs,
    };
    if (admin) out.costo = p.costo;
    return out;
  });
}

const SQL_PRODUCTO = `SELECT p.*, c.nombre AS categoria FROM productos p LEFT JOIN categorias c ON c.id = p.categoria_id`;

function listar(db, { texto: buscar = '', categoria_id, inactivos = false, conStock = false } = {}, ctx) {
  let filas = db.all(`${SQL_PRODUCTO} ${inactivos ? '' : 'WHERE p.activo = 1'} ORDER BY p.actualizado DESC, p.id DESC`);
  if (categoria_id) filas = filas.filter((p) => p.categoria_id === Number(categoria_id));
  let lista = armar(db, filas, ctx);
  if (buscar) {
    lista = lista.filter((p) => coincide(buscar, p.nombre, p.referencia, p.marca, p.categoria, p.descripcion,
      ...p.variantes.map((v) => `${v.talla} ${v.color} ${v.codigo}`)));
  }
  if (conStock) lista = lista.filter((p) => p.stock > 0);
  return lista;
}

function obtener(db, { id }, ctx) {
  const p = db.get(`${SQL_PRODUCTO} WHERE p.id = ?`, [id]);
  if (!p) throw new ErrorUsuario('Ese producto no existe.');
  return armar(db, [p], ctx)[0];
}

// Lector de código de barras: devuelve la talla/color exacta.
function porCodigo(db, { codigo }, ctx) {
  codigo = texto(codigo, 60);
  if (!codigo) return null;
  let v = db.get('SELECT v.id, v.producto_id FROM variantes v JOIN productos p ON p.id = v.producto_id WHERE v.codigo = ? AND v.activo = 1 AND p.activo = 1', [codigo]);
  if (!v) {
    // Si escanean la referencia del producto y solo tiene una talla, también sirve.
    const p = db.get('SELECT id FROM productos WHERE referencia = ? COLLATE NOCASE AND activo = 1', [codigo]);
    if (!p) return null;
    const vs = db.all('SELECT id, producto_id FROM variantes WHERE producto_id = ? AND activo = 1', [p.id]);
    if (vs.length !== 1) return { producto: obtener(db, { id: p.id }, ctx), variante_id: null };
    v = vs[0];
  }
  return { producto: obtener(db, { id: v.producto_id }, ctx), variante_id: v.id };
}

function codigoLibre(db, variante_id) {
  let base = '2' + String(variante_id).padStart(7, '0');
  let n = 0;
  let codigo = base;
  while (db.valor('SELECT 1 FROM variantes WHERE codigo = ? AND id <> ?', [codigo, variante_id])) {
    n++;
    codigo = `${base}${n}`;
  }
  return codigo;
}

function revisarCodigo(db, codigo, varianteId) {
  if (!codigo) return;
  const otra = db.get(`SELECT p.nombre, v.talla, v.color FROM variantes v JOIN productos p ON p.id = v.producto_id
    WHERE v.codigo = ? AND v.id <> ?`, [codigo, varianteId || 0]);
  if (otra) throw new ErrorUsuario(`El código ${codigo} ya lo tiene «${otra.nombre} ${[otra.talla, otra.color].filter(Boolean).join(' ')}».`);
}

function guardar(db, datos, ctx, carpetaImagenes) {
  const nombre = texto(datos.nombre, 120);
  if (!nombre) throw new ErrorUsuario('Escribe el nombre del producto.');
  const precio = pesos(datos.precio);
  if (precio < 0) throw new ErrorUsuario('El precio no puede ser negativo.');
  const costo = pesos(datos.costo);
  const referencia = texto(datos.referencia, 40) || null;
  const imagen = texto(datos.imagen, 40) || null;
  if (imagen && !imagenes.NOMBRE_VALIDO.test(imagen)) throw new ErrorUsuario('La foto no es válida.');
  const categoria_id = entero(datos.categoria_id) || null;
  let variantes = Array.isArray(datos.variantes) ? datos.variantes : [];
  if (!variantes.length) variantes = [{ talla: '', color: '' }];

  // Combinaciones repetidas dentro del mismo formulario.
  const vistas = new Set();
  for (const v of variantes) {
    const clave = `${texto(v.talla).toLowerCase()}|${texto(v.color).toLowerCase()}`;
    if (vistas.has(clave)) throw new ErrorUsuario(`La combinación ${[v.talla, v.color].filter(Boolean).join(' / ') || 'sin talla'} está repetida.`);
    vistas.add(clave);
  }
  if (referencia) {
    const otro = db.get('SELECT nombre FROM productos WHERE referencia = ? COLLATE NOCASE AND id <> ?', [referencia, datos.id || 0]);
    if (otro) throw new ErrorUsuario(`La referencia ${referencia} ya la tiene «${otro.nombre}».`);
  }

  const fotosViejas = [];
  const ahora = fechaLocal();
  const id = db.transaccion(() => {
    let id = entero(datos.id);
    if (id) {
      const antes = db.get('SELECT * FROM productos WHERE id = ?', [id]);
      if (!antes) throw new ErrorUsuario('Ese producto ya no existe.');
      if (antes.imagen && antes.imagen !== imagen) fotosViejas.push(antes.imagen);
      db.run(`UPDATE productos SET referencia = ?, nombre = ?, categoria_id = ?, marca = ?, descripcion = ?, precio = ?,
        costo = ?, imagen = ?, stock_minimo = ?, actualizado = ? WHERE id = ?`,
      [referencia, nombre, categoria_id, texto(datos.marca, 60), texto(datos.descripcion, 1000), precio, costo, imagen,
        Math.max(entero(datos.stock_minimo), 0), ahora, id]);
    } else {
      id = db.run(`INSERT INTO productos (referencia, nombre, categoria_id, marca, descripcion, precio, costo, imagen, stock_minimo, creado, actualizado)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [referencia, nombre, categoria_id, texto(datos.marca, 60), texto(datos.descripcion, 1000), precio, costo, imagen,
        Math.max(entero(datos.stock_minimo), 0), ahora, ahora]).id;
    }

    const actuales = db.all('SELECT * FROM variantes WHERE producto_id = ?', [id]);
    const quedan = new Set();
    for (const v of variantes) {
      const talla = texto(v.talla, 20);
      const color = texto(v.color, 30);
      const codigo = texto(v.codigo, 60) || null;
      const precioPropio = v.precio_propio === '' || v.precio_propio == null ? null : pesos(v.precio_propio);
      const img = texto(v.imagen, 40) || null;
      if (img && !imagenes.NOMBRE_VALIDO.test(img)) throw new ErrorUsuario('La foto de una variante no es válida.');
      let existente = v.id ? actuales.find((a) => a.id === entero(v.id)) : null;
      if (!existente) {
        // Si esa talla y color ya existió y se había quitado, se revive con su historial.
        existente = actuales.find((a) => a.talla.toLowerCase() === talla.toLowerCase() && a.color.toLowerCase() === color.toLowerCase());
      }
      revisarCodigo(db, codigo, existente && existente.id);
      let vid;
      if (existente) {
        vid = existente.id;
        if (existente.imagen && existente.imagen !== img) fotosViejas.push(existente.imagen);
        try {
          db.run('UPDATE variantes SET talla = ?, color = ?, codigo = ?, precio = ?, imagen = ?, activo = 1 WHERE id = ?',
            [talla, color, codigo, precioPropio, img, vid]);
        } catch (e) {
          if (/UNIQUE/.test(e.message)) throw new ErrorUsuario(`La combinación ${[talla, color].filter(Boolean).join(' / ')} está repetida.`);
          throw e;
        }
        const inicial = entero(v.stock_inicial);
        if (!existente.activo && inicial) moverStock(db, { variante_id: vid, cantidad: inicial, tipo: 'inicial', nota: 'Existencia inicial', usuario_id: ctx.usuario.id });
      } else {
        vid = db.run('INSERT INTO variantes (producto_id, talla, color, codigo, precio, imagen) VALUES (?, ?, ?, ?, ?, ?)',
          [id, talla, color, codigo, precioPropio, img]).id;
        const inicial = entero(v.stock_inicial);
        if (inicial) moverStock(db, { variante_id: vid, cantidad: inicial, tipo: 'inicial', nota: 'Existencia inicial', usuario_id: ctx.usuario.id });
      }
      if (!codigo) db.run('UPDATE variantes SET codigo = ? WHERE id = ?', [codigoLibre(db, vid), vid]);
      quedan.add(vid);
    }
    // Las tallas/colores que quitaron del formulario se desactivan (no se borran: tienen historial).
    for (const a of actuales) {
      if (quedan.has(a.id) || !a.activo) continue;
      if (a.stock !== 0) {
        moverStock(db, { variante_id: a.id, cantidad: -a.stock, tipo: 'ajuste', nota: 'Talla/color quitado del producto', usuario_id: ctx.usuario.id });
      }
      db.run('UPDATE variantes SET activo = 0 WHERE id = ?', [a.id]);
    }
    return id;
  });
  for (const f of fotosViejas) imagenes.borrarSiHuerfana(db, carpetaImagenes, f);
  return obtener(db, { id }, ctx);
}

// «Quitar» no borra: el producto desaparece del catálogo pero sus facturas quedan intactas.
function activar(db, { id, activo }, ctx) {
  db.run('UPDATE productos SET activo = ?, actualizado = ? WHERE id = ?', [activo ? 1 : 0, fechaLocal(), id]);
  return obtener(db, { id }, ctx);
}

function historial(db, { id }) {
  return db.all(`SELECT v.fecha, v.prefijo, v.numero, i.talla, i.color, i.cantidad, i.total, v.estado, v.cliente_nombre
    FROM venta_items i JOIN ventas v ON v.id = i.venta_id
    WHERE i.producto_id = ? ORDER BY v.fecha DESC LIMIT 200`, [id]);
}

module.exports = { listar, obtener, porCodigo, guardar, activar, historial };
